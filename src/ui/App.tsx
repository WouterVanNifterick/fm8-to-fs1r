// FM8 to FS1R, by Wouter van Nifterick
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { filesOfDrop, filesOfInput, presetsOf } from "../core/dropped";
import { CONVERTED_BY, makePacks } from "../core/pack";
import type { View } from "../core/view";
import type { Count } from "../../counter/worker";

import { Ask, type Question } from "./Ask";
import { coverOf } from "./cover";
import { Find, type Place } from "./Find";
import { Details, type Page } from "./Details";
import { EXAMPLES, exampleView } from "./examples";
import { FrontPanel } from "./FrontPanel";
import { Guide, SOURCE } from "./Guide";
import { isTyping, Keys } from "./Keys";
import { Progress } from "./Progress";
import { apartText, canShow, categoryOf, designerOf, nameOf, Results } from "./Results";
import { Start, Steps } from "./Start";
import { doneOf, useConversion, type Item } from "./useConversion";
import { PlayButton, usePlayer } from "./usePlayer";
import { count, countUse, countVisit, kindOf } from "./count";
import { Purpose } from "./Purpose";
import { useSound, type Playable } from "./useSound";
import { useUnit } from "./useUnit";
import { UnitBar } from "./UnitBar";

const DEFAULT_TITLE = "My FM8 presets";

export function App(): ReactNode {
  const conversion = useConversion();
  const { items, share, running, secondsLeft, add } = conversion;
  const player = usePlayer();
  const [title, setTitle] = useState("");
  const [quick, setQuick] = useState(() => { try { return localStorage.getItem("quality") === "quick"; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem("quality", quick ? "quick" : "best"); } catch { /* a browser that keeps nothing */ } }, [quick]);
  const [over, setOver] = useState(false);
  const [guide, setGuide] = useState(false);
  /** The place to add presets is open though there is a list. */
  const [adding, setAdding] = useState(false);
  /** How many were in the last download. */
  const [downloaded, setDownloaded] = useState(0);
  const [place, setPlace] = useState<Place | null>(null);
  const [page, setPage] = useState<Page>("sound");
  const [question, setQuestion] = useState<Question | null>(null);
  const [notice, setNotice] = useState<ReactNode>(null);
  const [packing, setPacking] = useState<number | null>(null);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);

  const take = useCallback(async (found: ReturnType<typeof filesOfDrop>, from: Extract<Count, { what: "added" }>["place"]) => {
    setNotice(null);
    try {
      const { presets, others, title: own } = await presetsOf(await found);
      if (own && presets.length > 0) setTitle((now) => now || own);
      add(presets, quick);
      if (presets.length > 0) {
        setAdding(false);
        count({ what: "added", presets: presets.length, place: from });
      }
      const old = others.filter((name) => /\.(f7p|f7b|f7a|syx)$/i.test(name)).length;
      if (old > 0) count({ what: "failed", presets: old, why: "FM7" });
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
      void take(filesOfDrop(event.dataTransfer), "drop");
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
  const { item, view, drawn } = stage;
  const fresh = drawn === item;
  const steps = useRef<(by: number) => void>(null);
  const [partPicked, setPicked] = useState({ id: 0, part: 0 });
  const setPart = (part: number): void => setPicked({ id: item.id, part });
  const heard = useRef<(message: number[]) => void>(() => {});
  const hardware = useUnit(useCallback((message) => heard.current(message), []));
  const sound = useSound(player, hardware, playableOf(item));
  const { state: link, auto, sent } = hardware;
  const { send, toggle } = sound;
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
      void send(playableOf(item)!);
    }, 150);
    return () => clearTimeout(timer);
  });
  const sendItem = useCallback((one: Item) => {
    const patch = playableOf(one);
    if (!patch) return;
    toSend.current = null;
    show(one.id);
    void send(patch);
  }, [show, send]);
  const playItem = useCallback((one: Item) => {
    const patch = playableOf(one);
    if (!patch) return;
    toSend.current = null;
    show(one.id);
    toggle(patch);
  }, [show, toggle]);
  const takeOff = (ids: readonly number[], what: string): void => {
    const undo = conversion.remove(ids);
    setNotice(<>{what} <button type="button" className="link" onClick={() => { undo(); setNotice(null); }}>Undo</button></>);
  };
  const removeNow = useRef<(id: number, next: number | null) => void>(() => {});
  removeNow.current = (id, next) => {
    const what = nameOf(items.find((one) => one.id === id)!);
    setQuestion({ title: `Remove ${what}?`, text: "It goes off this list. Your FM8 file stays.", yes: "Remove", go: () => {
      if (id === item.id && next !== null) show(next);
      takeOff([id], `Removed ${what}.`);
      if (next !== null) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-id="${next}"] .what`)?.focus());
    } });
  };
  const removeItem = useCallback((id: number, next: number | null) => removeNow.current(id, next), []);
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
      setDownloaded(made.length);
      count({ what: "downloaded", presets: made.length });
    } catch (error) {
      setNotice(`Couldn't make the pack: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setPacking(null);
    }
  };

  const percent = Math.floor(100 * share);
  // A long run is left alone: its tab tells how it goes.
  useEffect(() => { document.title = running ? `${percent}% FM8 to FS1R` : made.length > 0 ? "Done: FM8 to FS1R" : "FM8 to FS1R"; }, [running, percent, made.length > 0]);
  useEffect(countVisit, []);
  const counted = useRef(new WeakSet<object>());
  useEffect(() => {
    if (running) return;
    const fresh = made.filter((item) => !counted.current.has(item.made));
    for (const item of fresh) counted.current.add(item.made);
    for (const quality of ["best", "quick"] as const) {
      const presets = fresh.filter((item) => item.quick === (quality === "quick")).length;
      if (presets > 0) count({ what: "converted", presets, quality });
    }
    const refused = items.filter((item) => item.state === "refused" && item.reason !== "stopped" && !counted.current.has(item.bytes));
    const kinds = refused.map((item) => (counted.current.add(item.bytes), kindOf(item.state === "refused" ? item.reason : "")));
    for (const why of new Set(kinds)) count({ what: "failed", presets: kinds.filter((kind) => kind === why).length, why });
  }, [running]);
  useEffect(() => { if (sound.phrase !== null) countUse("played"); }, [sound.phrase]);
  useEffect(() => { if (sent?.done === 1) countUse("sent"); }, [sent?.done]);
  const unsaved = made.length > 0 && downloaded < made.length;
  useEffect(() => {
    if (!unsaved) return;
    const leave = (event: BeforeUnloadEvent): void => event.preventDefault();
    addEventListener("beforeunload", leave);
    return () => removeEventListener("beforeunload", leave);
  }, [unsaved]);
  const name = nameOf(item);
  const done = item.state === "done" ? item.made : null;
  const patch = playableOf(item);
  const playing = patch !== null && sound.phrase === patch.id;
  const compares = patch !== null && player.compares?.id === patch.id ? player.compares : null;
  const playKey = (message: readonly number[]): void => {
    // What somebody plays stays: the next one to get converted does not take its place.
    if (item.id > 0 && (message[0]! & 0xf0) === 0x90) show(item.id);
    toSend.current = null;
    sound.play(message);
  };
  heard.current = playKey;
  const space = useRef<(() => void) | null>(null);
  space.current = patch && (() => playItem(item));
  useEffect(() => {
    // A button that has the focus keeps its space bar, but for the names in the list.
    const press = (event: KeyboardEvent): void => {
      const { target } = event;
      if (event.code !== "Space" || isTyping(target) || (target instanceof Element && target.closest("button:not(.what), a, label, input"))) return;
      event.preventDefault();
      if (event.type === "keydown" && !event.repeat) space.current?.();
    };
    addEventListener("keydown", press);
    addEventListener("keyup", press);
    return () => {
      removeEventListener("keydown", press);
      removeEventListener("keyup", press);
    };
  }, []);
  const parts = view.fs1r?.parts ?? [];
  const part = partPicked.id === drawn.id && parts[partPicked.part] ? partPicked.part : Math.max(0, parts.findIndex(parts.some((one) => one?.drawn) ? (one) => one?.drawn : Boolean));
  const own = fresh ? (parts[part] ?? null) : null;
  const used = parts.flatMap((one, i) => (one ? [i] : []));
  const waits = item.state === "converting" ? `Converting ${Math.floor(100 * doneOf(item))}%` : item.state === "waiting" ? "Waiting" : item.state === "refused" ? "Stopped" : "";
  const sendThis = sends && patch ? () => sendItem(item) : null;
  const step = !busy || adding ? 0 : running ? 1 : made.length > 0 && downloaded === made.length ? 3 : 2;
  return (
    <div className="app">
      <header className="top">
        <div className="name">
          <h1><span>FM8</span> to <span>FS1R</span></h1>
          <p>by {CONVERTED_BY}</p>
        </div>
        <nav>
          <button type="button" className="quiet" onClick={() => setGuide(true)}>Guide</button>
          <a className="quiet" href={SOURCE}>Source</a>
        </nav>
        <input ref={files} type="file" id="files" accept=".nfm8,.zip" multiple hidden onChange={({ target }) => { void take(Promise.resolve(filesOfInput(target.files!)), "files"); target.value = ""; }} />
        <input ref={folder} type="file" id="folder" multiple hidden {...{ webkitdirectory: "" }} onChange={({ target }) => { setPlace(null); void take(Promise.resolve(filesOfInput(target.files!)), place ?? "folder"); target.value = ""; }} />
        {notice && <p className="notice" role="status">{notice}</p>}
      </header>

      <main className="library" aria-label="Presets">
        {over && <div className="drop" role="status"><b>Let go to convert</b><span>Presets, folders or a zip</span></div>}
        <Steps at={step} />
        {step === 0 && <Start quick={quick} onQuick={setQuick} onFiles={() => files.current!.click()} onFolder={() => folder.current!.click()} onPlace={setPlace} onClose={busy ? () => setAdding(false) : null} />}
        {busy && !adding && (
          <Progress
            items={items} share={share}
            says={running ? `Converting ${percent}%` : `${made.length} converted${failed > 0 ? `, ${failed} failed` : ""}`}
            left={running ? `${made.length} of ${items.length}${secondsLeft === null ? "" : `, ${timeOf(secondsLeft)} left`}`
              : made.length === 0 ? "Add some others."
              : step === 3 ? <>Drag the pack onto FSVR. <button type="button" className="link" onClick={() => setGuide(true)}>Show me</button></>
              : "Listen to them, then download the pack."}
          >
            {running ? <button type="button" className="quiet" onClick={conversion.stop}>Stop</button> : stopped && <button type="button" className="quiet" onClick={conversion.resume}>Continue</button>}
            <button type="button" className="quiet" id="add" onClick={() => setAdding(true)}>Add</button>
            <button type="button" className="quiet" id="clear" onClick={() => {
              const all = `${items.length} ${items.length === 1 ? "preset" : "presets"}`;
              setQuestion({ title: "Clear the list?", text: `${all} will go off this list${made.length > 0 && downloaded < made.length ? ", and you haven't downloaded what is converted" : ""}. Your FM8 files stay.`, yes: "Clear list", go: () => takeOff(items.map((one) => one.id), `Cleared ${all}.`) });
            }}>Clear</button>
          </Progress>
        )}
        {!busy && <h2 className="hint">Examples to try</h2>}
        <Results items={listed} shown={item.id} onShow={pick} plays={sound.phrase === null ? null : Number(sound.phrase)} onPlay={playItem} onSend={sends ? sendItem : null} sent={sent && { id: Number(sent.id), done: sent.failed ? "failed" : sent.done }} onRemove={busy ? removeItem : null} steps={steps} quiet={auto} filters={items.length > 8} />
        {busy && (
          <form className="pack" onSubmit={(event) => { event.preventDefault(); void download(); }}>
            <label htmlFor="title">Pack name</label>
            <input id="title" value={title} placeholder={DEFAULT_TITLE} maxLength={60} onChange={({ target }) => setTitle(target.value)} />
            <button className={running ? "key" : "key main"} disabled={made.length === 0 || packing !== null}>
              {packing !== null ? `Packing ${Math.floor(100 * packing)}%` : running && made.length > 0 ? `Download ${made.length} so far` : "Download"}
            </button>
          </form>
        )}
        {busy && !adding && downloaded > 0 && <Purpose />}
      </main>

      <div className="patch">
        <FrontPanel
          name={name} waits={waits} number={listed.indexOf(item) + 1} part={own} partAt={part}
          lit={{ play: playing, search: link === "searching", perform: own !== null, effect: (done?.effects ?? []).some(({ place }) => place !== "dropped"), voice: used.length > 1 }}
          onPlay={space.current}
          knobs={sound.knobs} onTurn={sound.turn}
          onSearch={link === "none here" || link === "searching" ? null : () => hardware.connect()}
          onSend={sendThis}
          onPart={used.length > 1 ? (by) => setPart(used[(used.indexOf(part) + by + used.length) % used.length]!) : null}
          onValue={(by) => steps.current?.(by)}
        />
        <header className="about">
          <div>
            <h2>{name}</h2>
            <p>{[categoryOf(item), designerOf(item)].filter(Boolean).join(", ")}</p>
          </div>
          {done ? <button type="button" className="match" title="See what differs" onClick={() => setPage("differs")}><b>{done.grade === "close" ? "Close" : "Approximate"}</b>{apartText(done) && `${apartText(done)} from FM8`}</button> : <p className="match"><b>{waits}</b></p>}
          <label className="volume" title="Volume"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 8v4h3l4 3V5L6 8zM12.5 7a4 4 0 0 1 0 6M14.5 4.5a7.5 7.5 0 0 1 0 11" /></svg><input type="range" aria-label="Volume" min={0} max={1} step={0.01} value={player.volume} onChange={({ target }) => player.setVolume(Number(target.value))} /></label>
          <PlayButton name={name} on={playing} onToggle={space.current} text="Play" />
          <button type="button" className={`key compare${compares ? ` ${compares.side ?? "makes"}` : ""}`} id="compare" disabled={!patch} title="One note on FM8, then the same on the FS1R. On this page, without effects." onClick={() => sound.compare(patch!.id, () => conversion.compare(item))}>{!compares ? "Compare" : (compares.side === "fm8" ? "FM8" : compares.side === "fs1r" ? "FS1R" : "Wait")}</button>
          {sends && !auto && <button type="button" className="key" id="send" disabled={!sendThis} onClick={() => sendThis!()}>Send</button>}
        </header>
        <Keys play={done ? playKey : null} listen={player.listen} />
        {player.failed && <p className="notice" role="status">{player.failed}</p>}
        <Details page={page} onPage={setPage} name={nameOf(drawn)} view={view} stale={!fresh} made={drawn.state === "done" ? drawn.made : null} part={part} onPart={setPart} live={player.sounds} listen={player.listen} />
        <UnitBar hardware={hardware} />
      </div>
      <Find place={place} onOpen={() => folder.current!.click()} onClose={() => setPlace(null)} />
      <Ask question={question} onClose={() => setQuestion(null)} />
      <Guide open={guide} onClose={() => setGuide(false)} />
    </div>
  );
}

const playable = new WeakMap<object, Playable>();
/** The same one each time, for as long as the preset is as it is. */
function playableOf(item: Item): Playable | null {
  if (item.state !== "done") return null;
  const { id, made } = item;
  const own = playable.get(made) ?? { id: String(id), name: nameOf(item), fs1: made.fs1, category: item.info?.category ?? null };
  playable.set(made, own);
  return own;
}

/** What is shown of the list, the newest conversion until somebody picks one. Its drawings take a moment: until then those of the one before stay, `drawn`. */
function useStage(items: readonly Item[], newest: number | null, load: (item: Item) => Promise<View>): { item: Item; view: View; drawn: Item; show(id: number): void } {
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
  const item = wanted ?? items[0] ?? EXAMPLES[0]!;
  const drawn = [...items, ...EXAMPLES].find(({ id }) => id === shown.id);
  return drawn ? { item, view: shown.view, drawn, show: setPicked } : { item, view: exampleView(EXAMPLES[0]!.id), drawn: EXAMPLES[0]!, show: setPicked };
}

const timeOf = (seconds: number): string => (seconds < 50 ? `${Math.max(5, 5 * Math.ceil(seconds / 5))} s` : seconds < 5400 ? `${Math.ceil(seconds / 60)} min` : `${(seconds / 3600).toFixed(1)} h`);
