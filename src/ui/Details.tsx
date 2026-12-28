// FM8 to FS1R, by Wouter van Nifterick
import { useEffect, useState, type ReactNode } from "react";

import type { ConvertedPreset } from "../core/convertPreset";
import type { PartView, View } from "../core/view";

import { colourOf } from "./colours";
import { Difference, Envelope, Loudness, Spectrum } from "./Curves";
import { Matrix } from "./Fm8Panel";
import { Algorithm } from "./Fs1rPanel";
import { Ridges, type RidgeColours } from "./Ridges";
import type { Player } from "./usePlayer";

const ORANGE: RidgeColours = { near: "#ffb35c", far: "#6b3d1c", ground: "#17191a" };
const GREEN: RidgeColours = { near: "#9af7be", far: "#1f5a43", ground: "#141a1b" };

interface DetailsProps {
  name: string;
  view: View;
  /** They are of the patch before, the ones of this are on their way. */
  stale: boolean;
  made: ConvertedPreset | null;
  part: number;
  onPart: (part: number) => void;
  live: Player["live"] | null;
  listen: Player["listen"];
}

/** Everything there is to see of a preset and of what became of it. */
export function Details({ name, view, stale, made, part, onPart, live, listen }: DetailsProps): ReactNode {
  const parts = view.fs1r?.parts ?? [null, null, null, null];
  const own = parts[part];
  const plays = made?.plays[part] ?? [];
  const both = <span className="legend"><i className="fm8-ink">FM8</i><i className="fs1r-ink">FS1R</i></span>;
  const operators = view.fm8.operators.filter(({ on }) => on);
  const extra = own?.operators.map((operator, i) => ({ ...operator, i })).filter(({ i, envelope }) => envelope.length > 0 && !operators.some(({ name: letter }) => letter === plays[i])) ?? [];
  return (
    <div className={stale ? "details stale" : "details"} aria-busy={stale} tabIndex={0} role="region" aria-label={`Drawings of ${name}`}>
      <Tile title="Spectrum" className="third" aside={both}><Spectrum curves={view.curves} /></Tile>
      <Tile title="FM8 matrix" className="third"><Matrix view={view.fm8} /></Tile>
      <Tile title={own ? `Algorithm ${own.algorithm}` : "Algorithm"} className="third" aside={(
        <div className="tabs" role="group" aria-label="Parts">
          {parts.map((one, i) => <button key={i} type="button" disabled={!one} aria-label={`Part ${i + 1}`} aria-pressed={i === part && one !== null} onClick={() => onPart(i)}>{i + 1}</button>)}
        </div>
      )}>
        {own ? <LiveAlgorithm view={own} part={part} plays={plays} listen={live ? listen : null} /> : <p className="none">Not converted yet</p>}
      </Tile>
      <Tile title="FM8 over time" className="half low"><Ridges rows={view.spectra.fm8} colours={ORANGE} label={`Spectrum of ${name} on FM8 over time`} /></Tile>
      <Tile title={live ? "FS1R, playing" : "FS1R over time"} className="half low"><Ridges rows={view.spectra.fs1r} live={live} colours={GREEN} label={`Spectrum of ${name} on the FS1R over time`} /></Tile>
      <Tile title="Loudness" className="half low" aside={both}><Loudness curves={view.curves} /></Tile>
      <Tile title="Difference" className="half low" aside={<span className="legend"><i className="fm8-ink">FM8 has more</i><i className="fs1r-ink">FS1R has more</i></span>}><Difference spectra={view.spectra} offset={view.offset} /></Tile>
      {made && <Tile title="What differs" className="whole text"><Notes made={made} sequence={view.fs1r?.sequence ?? false} /></Tile>}
      <Tile title="Envelopes" className="whole" aside={both}>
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
  const sorted = [...notes].sort((a, b) => Number(b.weight === "major") - Number(a.weight === "major"));
  return (
    <>
      {sorted.length === 0 && <p>Nothing worth mentioning.</p>}
      <ul>{sorted.map(({ item, weight, text }, i) => <li key={i} className={weight}><b>{capital(item)}</b> {text}</li>)}</ul>
      {effects.length > 0 && <p><b>Effects</b> {effects.map(({ effect, place }) => `${effect}: ${place === "dropped" ? "left out" : capital(place)}`).join(". ")}.</p>}
      {sequence && <p><b>Formant sequence</b> Moves what an envelope can't.</p>}
    </>
  );
}
