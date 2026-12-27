// FM8 to FS1R, by Wouter van Nifterick
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { filesOfDrop, filesOfInput, presetsOf } from "../core/dropped";
import { CONVERTED_BY, makePacks } from "../core/pack";
import type { View } from "../core/view";

import { coverOf } from "./cover";
import { Details } from "./Details";
import { EXAMPLES, exampleView } from "./examples";
import { FrontPanel } from "./FrontPanel";
import { Guide, SOURCE } from "./Guide";
import { apartOf, canShow, categoryOf, designerOf, nameOf, Results } from "./Results";
import { doneOf, useConversion, type Item } from "./useConversion";
import { PlayButton, usePlayer } from "./usePlayer";
import { useUnit } from "./useUnit";
import { UnitBar } from "./UnitBar";

const DEFAULT_TITLE = "My FM8 presets";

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

  const busy = items.length > 0;
  const listed = busy ? items : EXAMPLES;
  const stage = useStage(listed, conversion.newest, conversion.view);
  const { item, view } = stage;
  const steps = useRef<(by: number) => void>(null);
  const [partPicked, setPart] = useState(0);
  const hardware = useUnit();
  const { state: link, auto, send } = hardware;
  const sends = link === "ready";
  /** Picked while it was to be sent, and not sent yet: what still converts goes out when it is done. */
  const toSend = useRef<number | null>(null);
  const [, asked] = useState(0);
  const { show } = stage;
  const { hurry } = conversion;
  const pick = useCallback((id: number) => {
    show(id);
    hurry(id);
    toSend.current = sends && auto ? id : null;
    asked((n) => n + 1);
  }, [show, hurry, sends, auto]);
  useEffect(() => {
    const item = listed.find(({ id }) => id === toSend.current);
    if (item?.state !== "done") return;
    // Going through the list with the arrow keys, only the one it ends on is sent.
    const timer = setTimeout(() => {
      toSend.current = null;
      send(String(item.id), nameOf(item), item.made.fs1);
    }, 150);
    return () => clearTimeout(timer);
  });
  const stopped = items.some((item) => item.state === "refused" && item.reason === "stopped");
  const made = items.filter((item) => item.state === "done");
  const failed = items.filter((item) => item.state === "refused" && item.reason !== "stopped").length;
  const download = async (): Promise<void> => {
    setPacking(0);
    try {
      const packs = await makePacks(made.map((item) => ({ ...item.made, file: item.path })), { title: title.trim() || DEFAULT_TITLE, cover: coverOf(view.spectra.fs1r ?? view.spectra.fm8), progress: setPacking });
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
  const id = String(item.id);
  const name = nameOf(item);
  const done = item.state === "done" ? item.made : null;
  const playing = player.heard?.id === id && player.heard.state === "playing";
  const parts = view.fs1r?.parts ?? [];
  const part = parts[partPicked] ? partPicked : Math.max(0, parts.findIndex(Boolean));
  const own = parts[part] ?? null;
  const used = parts.flatMap((one, i) => (one ? [i] : []));
  const waits = item.state === "converting" ? `Converting ${Math.floor(100 * doneOf(item))}%` : item.state === "waiting" ? "Waiting" : item.state === "refused" ? "Stopped" : "";
  const sendThis = sends && done ? () => send(id, name, done.fs1) : null;
  return (
    <div className={over ? "app over" : "app"}>
      <header className="top">
        <div className="name">
          <h1><span>FM8</span> to <span>FS1R</span></h1>
          <p>by {CONVERTED_BY}</p>
        </div>
        <div className="lcd" role="status">
          <b>{over ? "Let go to convert" : !busy ? "Drop FM8 presets here" : running ? `Converting ${percent}%` : failed > 0 ? `${made.length} converted, ${failed} failed` : `${made.length} converted`}</b>
          <span>{!busy ? "Files, folders or a zip" : running ? `${made.length} of ${items.length} done${secondsLeft === null ? "" : `, ${timeOf(secondsLeft)} left`}` : made.length > 0 ? "Ready to download" : "Nothing to download"}</span>
          {running && <i role="progressbar" aria-label="Converted" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} style={{ width: `${100 * share}%` }} />}
        </div>
        <button type="button" className="key main" onClick={() => files.current!.click()}>{busy ? "Add files" : "Choose files"}</button>
        <button type="button" className="key" onClick={() => folder.current!.click()}>Choose folder</button>
        <fieldset>
          <legend>Quality</legend>
          <label title="About half a minute a preset"><input type="radio" name="quality" id="best" checked={!quick} onChange={() => setQuick(false)} /><span>Best</span></label>
          <label title="A few seconds a preset"><input type="radio" name="quality" id="quick" checked={quick} onChange={() => setQuick(true)} /><span>Quick</span></label>
        </fieldset>
        <nav>
          <button type="button" className="key" onClick={() => setGuide(true)}>Guide</button>
          <a className="key" href={SOURCE}>Source</a>
        </nav>
        <input ref={files} type="file" id="files" accept=".nfm8,.zip" multiple hidden onChange={({ target }) => { void take(Promise.resolve(filesOfInput(target.files!))); target.value = ""; }} />
        <input ref={folder} type="file" id="folder" multiple hidden {...{ webkitdirectory: "" }} onChange={({ target }) => { void take(Promise.resolve(filesOfInput(target.files!))); target.value = ""; }} />
        {notice && <p className="notice" role="status">{notice}</p>}
      </header>

      <main className="library" aria-label="Presets">
        <Results items={listed} shown={item.id} onShow={pick} player={player} steps={steps} noun={busy ? "preset" : "example"} />
        {busy && (
          <form className="pack" onSubmit={(event) => { event.preventDefault(); void download(); }}>
            <input id="title" aria-label="Pack name" value={title} placeholder={DEFAULT_TITLE} maxLength={60} onChange={({ target }) => setTitle(target.value)} />
            <button className="key main" disabled={made.length === 0 || packing !== null}>
              {packing !== null ? `Packing ${Math.floor(100 * packing)}%` : running ? `Download ${made.length} so far` : "Download .synpack"}
            </button>
            {running ? <button type="button" className="key" onClick={conversion.stop}>Stop</button> : <>{stopped && <button type="button" className="key" onClick={conversion.resume}>Continue</button>}<button type="button" className="key" onClick={() => { conversion.clear(); setTitle(""); setNotice(null); }}>Start over</button></>}
          </form>
        )}
      </main>

      <div className="patch">
        <FrontPanel
          name={name} waits={waits} number={listed.indexOf(item) + 1} part={own} partAt={part}
          lit={{ play: playing, search: link === "searching", perform: own !== null, effect: (done?.effects ?? []).some(({ place }) => place !== "dropped"), voice: used.length > 1 }}
          onPlay={done && (() => player.toggle(id, done.fs1, item.info?.category ?? null))}
          onSearch={link === "none here" || link === "searching" ? null : hardware.connect}
          onSend={sendThis}
          onPart={used.length > 1 ? (by) => setPart(used[(used.indexOf(part) + by + used.length) % used.length]!) : null}
          onValue={(by) => steps.current?.(by)}
        />
        <UnitBar hardware={hardware} />
        <header className="about">
          <div>
            <h2>{name}</h2>
            <p>{[categoryOf(item), designerOf(item)].filter(Boolean).join(", ")}</p>
          </div>
          {done ? <p className={`match ${done.grade}`}><b>{done.grade === "close" ? "Close" : "Approximate"}</b>{apartOf(done).toFixed(1)} dB from FM8</p> : <p className="match"><b>{waits}</b></p>}
          <PlayButton player={player} id={id} name={name} fs1={done?.fs1 ?? null} category={item.info?.category ?? null} text="Play" />
          {sends && <button type="button" className="key" id="send" disabled={!sendThis} onClick={() => sendThis!()}>Send</button>}
        </header>
        <Details name={name} view={view} made={done} part={part} onPart={setPart} live={playing ? player.live : null} />
      </div>
      <Guide open={guide} onClose={() => setGuide(false)} />
    </div>
  );
}

/** What is shown of the list, the newest conversion until somebody picks one, and what there is to draw of it. */
function useStage(items: readonly Item[], newest: number | null, load: (item: Item) => Promise<View>): { item: Item; view: View; show(id: number): void } {
  const [picked, setPicked] = useState<number | null>(null);
  const [shown, setShown] = useState<{ id: number; key: string; view: View }>({ id: EXAMPLES[0]!.id, key: "", view: exampleView(EXAMPLES[0]!.id) });
  const loading = useRef(false);
  const seen = useRef(new Map<string, View>());
  const [, again] = useState(0);
  const wanted = items.find(({ id }) => id === picked) ?? items.find(({ id }) => id === newest) ?? items.find(canShow);
  useEffect(() => {
    if (items === EXAMPLES) seen.current.clear();
    if (!wanted || !canShow(wanted)) return;
    const key = `${wanted.id} ${wanted.state === "done"}`;
    if (key === shown.key || loading.current) return;
    const have = wanted.id < 0 ? exampleView(wanted.id) : seen.current.get(key);
    if (have) return setShown({ id: wanted.id, key, view: have });
    // One at a time: while many get done, the newest at that moment is the next.
    loading.current = true;
    load(wanted)
      .then((view) => {
        seen.current.set(key, view);
        setShown({ id: wanted.id, key, view });
      })
      .catch(() => {})
      .finally(() => {
        loading.current = false;
        again((n) => n + 1);
      });
  });
  // Until the first of a new list is drawn, the last one stays.
  const item = [...items, ...EXAMPLES].find(({ id }) => id === shown.id);
  return item ? { item, view: shown.view, show: setPicked } : { item: EXAMPLES[0]!, view: exampleView(EXAMPLES[0]!.id), show: setPicked };
}

const timeOf = (seconds: number): string => (seconds < 50 ? `${Math.max(5, 5 * Math.ceil(seconds / 5))} s` : seconds < 5400 ? `${Math.ceil(seconds / 60)} min` : `${(seconds / 3600).toFixed(1)} h`);
