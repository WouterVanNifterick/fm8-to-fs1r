// FM8 to FS1R, by Wouter van Nifterick
import { useEffect, useState, type ReactNode } from "react";

import type { ConvertedPreset } from "../core/convertPreset";
import type { PartView, View } from "../core/view";

import { colourOf } from "./colours";
import { Difference, Envelope, Loudness, Spectrum } from "./Curves";
import { Matrix } from "./Fm8Panel";
import { Algorithm } from "./Fs1rPanel";
import type { Player } from "./usePlayer";

export type Page = "sound" | "patch" | "differs";
const PAGES: Readonly<Record<Page, string>> = { sound: "Sound", patch: "Patch", differs: "What differs" };

interface DetailsProps {
  page: Page;
  onPage(page: Page): void;
  name: string;
  view: View;
  /** They are of the patch before, the ones of this are on their way. */
  stale: boolean;
  made: ConvertedPreset | null;
  part: number;
  onPart: (part: number) => void;
  /** Something sounds. */
  live: boolean;
  listen: Player["listen"];
}

/** Everything there is to see of a preset and of what became of it. */
export function Details({ page, onPage, name, view, stale, made, part, onPart, live, listen }: DetailsProps): ReactNode {
  const parts = view.fs1r?.parts ?? [null, null, null, null];
  const own = parts[part];
  const plays = made?.plays[part] ?? [];
  const operators = view.fm8.operators.filter(({ on }) => on);
  const extra = own?.operators.map((operator, i) => ({ ...operator, i })).filter(({ i, envelope }) => envelope.length > 0 && !operators.some(({ name: letter }) => letter === plays[i])) ?? [];
  return (
    <>
    <div className="pages">
      <div role="group" aria-label="Show">{(Object.keys(PAGES) as Page[]).map((one) => <button key={one} type="button" aria-pressed={page === one} onClick={() => onPage(one)}>{PAGES[one]}</button>)}</div>
      <span className="legend"><i className="fm8-key">FM8</i><i className="fs1r-key">FS1R</i></span>
    </div>
    <div className={`details on-${page}${stale ? " stale" : ""}`} aria-busy={stale} tabIndex={0} role="region" aria-label={`Drawings of ${name}`}>
      <Tile title="Spectrum" className="half on-sound"><Spectrum curves={view.curves} /></Tile>
      <Tile title="FM8 matrix" className="half on-patch"><Matrix view={view.fm8} /></Tile>
      <Tile title={own ? `Algorithm ${own.algorithm}` : "Algorithm"} className="half on-patch" aside={(
        <div className="tabs" role="group" aria-label="Parts">
          {parts.map((one, i) => <button key={i} type="button" disabled={!one} aria-label={`Part ${i + 1}`} aria-pressed={i === part && one !== null} onClick={() => onPart(i)}>{i + 1}</button>)}
        </div>
      )}>
        {own ? <LiveAlgorithm view={own} part={part} plays={plays} listen={live ? listen : null} /> : <p className="none">Not converted yet</p>}
      </Tile>
      <Tile title="Loudness" className="half on-sound"><Loudness curves={view.curves} /></Tile>
      <Tile title="Difference" className="on-sound"><Difference spectra={view.spectra} offset={view.offset} /></Tile>
      <Tile title="What differs" className="whole text on-differs">{made ? <Notes made={made} sequence={view.fs1r?.sequence ?? false} /> : <p>Not converted yet.</p>}</Tile>
      <Tile title="Envelopes" className="whole on-patch">
        <div className="envelopes">
          {operators.map(({ name: letter, envelope }) => {
            const on = own?.operators.flatMap((operator, i) => (plays[i] === letter && operator.envelope.length > 0 ? [{ i, envelope: operator.envelope }] : [])) ?? [];
            return (
              <figure key={letter}>
                <Envelope fm8={envelope} fs1r={on.map(({ envelope: values }) => values)} />
                <figcaption><b style={{ background: colourOf(letter) }}>{letter}</b>{on.length > 0 && <span>on {on.map(({ i }) => i + 1).join(" and ")}</span>}</figcaption>
              </figure>
            );
          })}
          {extra.map(({ i, envelope }) => <figure key={i}><Envelope fm8={[]} fs1r={[envelope]} /><figcaption><b style={{ background: colourOf(null) }}>{i + 1}</b><span>added</span></figcaption></figure>)}
        </div>
      </Tile>
    </div>
    </>
  );
}

/** Its bars go with the sound while there is one. */
function LiveAlgorithm({ view, part, plays, listen }: { view: PartView; part: number; plays: readonly (string | null)[]; listen: Player["listen"] | null }): ReactNode {
  const [levels, setLevels] = useState<Float32Array | null>(null);
  useEffect(() => {
    if (!listen) return setLevels(null);
    return listen((message) => { if ("levels" in message) setLevels(message.levels); });
  }, [listen]);
  return <Algorithm part={view} plays={plays} live={levels?.subarray(16 * part, 16 * part + 16) ?? null} />;
}

const Tile = ({ title, className, aside, children }: { title: string; className: string; aside?: ReactNode; children: ReactNode }): ReactNode => (
  <section className={`tile ${className}`}>
    <header><h3>{title}</h3>{aside}</header>
    <div className="inside">{children}</div>
  </section>
);

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

function Notes({ made: { notes, effects }, sequence }: { made: ConvertedPreset; sequence: boolean }): ReactNode {
  // An operator that is on several parts has the same said of it for each.
  const own = [...new Map(notes.map((note) => [`${note.item} ${note.text}`, note])).values()];
  const [large, small] = [own.filter(({ weight }) => weight === "major"), own.filter(({ weight }) => weight !== "major")];
  const list = (some: typeof own): ReactNode => <ul>{some.map(({ item, text }) => <li key={item + text}><b>{capital(item)}</b> {text}</li>)}</ul>;
  return (
    <>
      {large.length === 0 && <p>{small.length > 0 ? "Only small things." : "Nothing worth mentioning."}</p>}
      {list(large)}
      {effects.length > 0 && <p><b>Effects</b> {effects.map(({ effect, place }) => `${effect}: ${place === "dropped" ? "left out" : capital(place)}`).join(". ")}.</p>}
      {sequence && <p><b>Formant sequence</b> Moves what an envelope can't.</p>}
      {small.length > 0 && <details><summary>{small.length} small {small.length === 1 ? "difference" : "differences"}</summary>{list(small)}</details>}
    </>
  );
}
