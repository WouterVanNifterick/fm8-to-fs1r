import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { filesOfDrop, filesOfInput, presetsOf } from "../core/dropped";
import { CONVERTED_BY, makePacks } from "../core/pack";
import type { View } from "../core/view";

import { coverOf } from "./cover";
import { EXAMPLES } from "./examples";
import { Matrix } from "./Fm8Panel";
import { Algorithm } from "./Fs1rPanel";
import { Guide, SOURCE } from "./Guide";
import { Results } from "./Results";
import { Ridges, type RidgeColours } from "./Ridges";
import { useConversion, type Item } from "./useConversion";
import { PlayButton, usePlayer } from "./usePlayer";

const DEFAULT_TITLE = "My FM8 presets";
const ORANGE: RidgeColours = { near: "#ffb35c", far: "#6b3d1c", ground: "#17191a" };
const GREEN: RidgeColours = { near: "#9af7be", far: "#1f5a43", ground: "#141a1b" };
const SEGMENTS = 40;

export function App(): ReactNode {
  const conversion = useConversion();
  const { items, share, running, secondsLeft, add } = conversion;
  const player = usePlayer(conversion.play);
  const [title, setTitle] = useState("");
  const [quick, setQuick] = useState(false);
  const [over, setOver] = useState(false);
  const [guide, setGuide] = useState(false);
  const [notice, setNotice] = useState<ReactNode>(null);
  const [packing, setPacking] = useState<number | null>(null);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);

  const take = useCallback(async (found: ReturnType<typeof filesOfDrop>) => {
    setNotice(null);
    try {
      const { presets, others, title: from } = await presetsOf(await found);
      if (from && presets.length > 0) setTitle((now) => now || from);
      add(presets, quick);
      const old = others.filter((name) => /\.(f7p|f7b|f7a|syx)$/i.test(name)).length;
      if (presets.length === 0) setNotice(old > 0 ? "FM7 and SysEx files can't be read. Open them in FM8 and save them as .nfm8." : "No FM8 presets found. They end in .nfm8.");
      else if (others.length > 0) setNotice(`Skipped ${others.length} other ${others.length === 1 ? "file" : "files"}: ${others.slice(0, 3).join(", ")}${others.length > 3 ? " and more" : ""}.`);
    } catch (error) {
      setNotice(`Couldn't read that: ${error instanceof Error ? error.message : String(error)}`);
    }
  }, [add, quick]);

  // The whole window takes a drop: one beside the target would open the file instead.
  useEffect(() => {
    let inside = 0;
    const holdsFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes("Files") ?? false;
    const enter = (event: DragEvent): void => { if (holdsFiles(event)) { inside++; setOver(true); } };
    const leave = (event: DragEvent): void => { if (holdsFiles(event) && --inside <= 0) { inside = 0; setOver(false); } };
    const hover = (event: DragEvent): void => { if (holdsFiles(event)) event.preventDefault(); };
    const drop = (event: DragEvent): void => {
      if (!event.dataTransfer || !holdsFiles(event)) return;
      event.preventDefault();
      inside = 0;
      setOver(false);
      setGuide(false);
      void take(filesOfDrop(event.dataTransfer));
    };
    addEventListener("dragenter", enter);
    addEventListener("dragleave", leave);
    addEventListener("dragover", hover);
    addEventListener("drop", drop);
    return () => {
      removeEventListener("dragenter", enter);
      removeEventListener("dragleave", leave);
      removeEventListener("dragover", hover);
      removeEventListener("drop", drop);
    };
  }, [take]);

  const stage = useStage(items, conversion.view);
  const made = items.filter((item) => item.state === "done");
  const failed = items.filter((item) => item.state === "refused" && item.reason !== "stopped").length;
  const download = async (): Promise<void> => {
    setPacking(0);
    try {
      const packs = await makePacks(made.map((item) => ({ ...item.made, file: item.path })), { title: title.trim() || DEFAULT_TITLE, cover: coverOf(stage.view.spectra.fs1r), progress: setPacking });
      for (const [i, { name, bytes }] of packs.entries()) {
        // A browser takes several downloads in a row only with some time between them.
        if (i > 0) await new Promise((resolve) => setTimeout(resolve, 400));
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/zip" }));
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      }
      setNotice(<>Now drag {packs.length === 1 ? "it" : "them"} onto FSVR. <button type="button" className="link" onClick={() => setGuide(true)}>Show me</button></>);
    } catch (error) {
      setNotice(`Couldn't make the pack: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setPacking(null);
    }
  };

  const percent = Math.floor(100 * share);
  const busy = items.length > 0;
  const live = player.heard?.state === "playing" && player.heard.id === stage.id ? player.live : null;
  return (
    <div className={over ? "app over" : "app"}>
      <header className="top">
        <h1><span>FM8</span> to <span>FS1R</span></h1>
        <p>by {CONVERTED_BY}</p>
        <nav>
          <button type="button" className="key" onClick={() => setGuide(true)}>Guide</button>
          <a className="key" href={SOURCE}>Source</a>
        </nav>
      </header>

      <section className="load" aria-label="Load presets">
        <div className="lcd">
          {busy ? (
            <div role="progressbar" aria-label="Converted" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
              <p className="big">{running ? `Converting ${percent}%` : failed > 0 ? `${made.length} converted, ${failed} failed` : `${made.length} converted`}</p>
              <p>{running ? `${made.length} of ${items.length} done${secondsLeft === null ? "" : `, ${timeOf(secondsLeft)} left`}` : made.length > 0 ? "Ready to download" : "Nothing to download"}</p>
            </div>
          ) : (
            <div>
              <p className="big">{over ? "Let go to convert" : "Drop FM8 presets here"}</p>
              <p>Files, folders or a zip. You get a pack for FSVR.</p>
            </div>
          )}
          <div className="segments" aria-hidden="true">{Array.from({ length: SEGMENTS }, (_, i) => <i key={i} className={busy && i < share * SEGMENTS ? "lit" : ""} />)}</div>
        </div>
        <div className="controls">
          <button type="button" className="key main" onClick={() => files.current!.click()}>{busy ? "Add files" : "Choose files"}</button>
          <button type="button" className="key" onClick={() => folder.current!.click()}>Choose folder</button>
          <fieldset>
            <legend>Quality</legend>
            <label><input type="radio" name="quality" id="best" checked={!quick} onChange={() => setQuick(false)} /><span>Best</span></label>
            <label><input type="radio" name="quality" id="quick" checked={quick} onChange={() => setQuick(true)} /><span>Quick</span></label>
          </fieldset>
          <small>{quick ? "A few seconds a preset" : "About half a minute a preset"}</small>
          <input ref={files} type="file" id="files" accept=".nfm8,.zip" multiple hidden onChange={({ target }) => { void take(Promise.resolve(filesOfInput(target.files!))); target.value = ""; }} />
          <input ref={folder} type="file" id="folder" multiple hidden {...{ webkitdirectory: "" }} onChange={({ target }) => { void take(Promise.resolve(filesOfInput(target.files!))); target.value = ""; }} />
        </div>
        {notice && <p className="notice" role="status">{notice}</p>}
      </section>

      <Stage stage={stage} player={player} live={live} />

      {busy && (
        <main>
          <form className="pack" onSubmit={(event) => { event.preventDefault(); void download(); }}>
            <label htmlFor="title">Pack name</label>
            <input id="title" value={title} placeholder={DEFAULT_TITLE} maxLength={60} onChange={({ target }) => setTitle(target.value)} />
            <button className="key main" disabled={made.length === 0 || packing !== null}>
              {packing !== null ? `Packing ${Math.floor(100 * packing)}%` : running ? `Download ${made.length} so far` : "Download .synpack"}
            </button>
            {running ? <button type="button" className="key" onClick={conversion.stop}>Stop</button> : <button type="button" className="key" onClick={() => { conversion.clear(); setTitle(""); setNotice(null); }}>Start over</button>}
          </form>
          <Results items={items} shown={stage.item} onShow={stage.show} player={player} />
        </main>
      )}
      <Guide open={guide} onClose={() => setGuide(false)} />
    </div>
  );
}

interface StageState {
  /** What the player knows it by. */
  id: string;
  /** The item of the list that is on the stage. */
  item: number | null;
  name: string;
  fs1: Uint8Array;
  category: string | null;
  view: View;
  show(id: number): void;
  /** Between the examples, before there is anything else. */
  step: ((by: number) => void) | null;
}

/** What the two panels show: an example, then the newest conversion, until somebody picks one. */
function useStage(items: readonly Item[], load: (item: Item) => Promise<View>): StageState {
  const [example, setExample] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [shown, setShown] = useState<{ item: Extract<Item, { state: "done" }>; view: View } | null>(null);
  const loading = useRef(false);
  const seen = useRef(new Map<number, View>());
  const finished = useRef<number[]>([]);
  for (const item of items) if (item.state === "done" && !finished.current.includes(item.id)) finished.current.push(item.id);
  if (items.length === 0) finished.current = [];
  const wanted = items.find(({ id }) => id === (picked ?? finished.current.at(-1)));
  const [, again] = useState(0);
  useEffect(() => {
    if (items.length === 0) {
      setPicked(null);
      setShown(null);
      seen.current.clear();
      return;
    }
    if (wanted?.state !== "done" || wanted.id === shown?.item.id || loading.current) return;
    const have = seen.current.get(wanted.id);
    if (have) return setShown({ item: wanted, view: have });
    // One at a time: while many get done, the newest at that moment is the next.
    loading.current = true;
    load(wanted)
      .then((view) => {
        seen.current.set(wanted.id, view);
        setShown({ item: wanted, view });
      })
      .catch(() => {})
      .finally(() => {
        loading.current = false;
        again((n) => n + 1);
      });
  });
  if (shown && items.length > 0) {
    const { item, view } = shown;
    return { id: String(item.id), item: item.id, name: item.made.info.name, fs1: item.made.fs1, category: item.made.info.category, view, show: setPicked, step: null };
  }
  const own = EXAMPLES[example]!;
  return { ...own, id: `example ${example}`, item: null, show: setPicked, step: (by) => setExample((example + by + EXAMPLES.length) % EXAMPLES.length) };
}

function Stage({ stage, player, live }: { stage: StageState; player: ReturnType<typeof usePlayer>; live: ReturnType<typeof usePlayer>["live"] | null }): ReactNode {
  const { view, name } = stage;
  const [part, setPart] = useState(0);
  const parts = view.fs1r.parts;
  const at = parts[part] ? part : Math.max(0, parts.findIndex(Boolean));
  const own = parts[at]!;
  return (
    <section className="stage" aria-label={`${name}, before and after`}>
      <div className="panel fm8">
        <header>
          <h2>FM8</h2>
          <span>{name}</span>
        </header>
        <div className="body">
          <Matrix view={view.fm8} />
          <figure>
            <Ridges rows={view.spectra.fm8} colours={ORANGE} label={`Spectrum of ${name} on FM8`} />
            <figcaption><span>50 Hz</span><span>15 kHz</span></figcaption>
          </figure>
        </div>
      </div>
      <div className="flow" aria-hidden="true"><i /><i /><i /></div>
      <div className="panel fs1r">
        <header>
          <h2>FS1R</h2>
          <div className="lcd small">
            <span>{name}</span>
            <span>Alg {own.algorithm}{view.fs1r.sequence ? " Fseq" : ""}{own.filter ? " Filter" : ""}</span>
          </div>
          {stage.step && (
            <div className="steps">
              <button type="button" aria-label="Previous example" onClick={() => stage.step!(-1)}><svg viewBox="0 0 10 10"><path d="M1 7 5 2l4 5z" /></svg></button>
              <button type="button" aria-label="Next example" onClick={() => stage.step!(1)}><svg viewBox="0 0 10 10"><path d="M1 3 5 8l4-5z" /></svg></button>
            </div>
          )}
          <PlayButton player={player} id={stage.id} name={name} fs1={stage.fs1} category={stage.category} text="Play" />
        </header>
        <div className="body">
          <div className="voice">
            <div className="tabs" role="group" aria-label="Parts">
              {parts.map((one, i) => <button key={i} type="button" disabled={!one} aria-pressed={i === at} onClick={() => setPart(i)}>Part {i + 1}</button>)}
            </div>
            <div className="card"><Algorithm part={own} /></div>
          </div>
          <figure>
            <Ridges rows={view.spectra.fs1r} live={live} colours={GREEN} label={`Spectrum of ${name} on the FS1R`} />
            <figcaption><span>50 Hz</span><span>15 kHz</span></figcaption>
          </figure>
        </div>
      </div>
    </section>
  );
}

const timeOf = (seconds: number): string => (seconds < 50 ? `${Math.max(5, 5 * Math.ceil(seconds / 5))} s` : seconds < 5400 ? `${Math.ceil(seconds / 60)} min` : `${(seconds / 3600).toFixed(1)} h`);
