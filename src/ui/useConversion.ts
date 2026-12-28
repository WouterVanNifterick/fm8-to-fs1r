// FM8 to FS1R, by Wouter van Nifterick
import { useCallback, useEffect, useRef, useState } from "react";

import type { Compared } from "../core/compare";
import type { ConvertedPreset, PresetInfo } from "../core/convertPreset";
import type { PresetFile } from "../core/dropped";
import { Pool } from "../core/pool";
import type { View } from "../core/view";

export type Item = {
  id: number;
  path: string;
  /** The file's name without its folders and extension. */
  name: string;
  bytes: Uint8Array;
  quick: boolean;
  /** What the preset says of itself, as soon as it is read. */
  info: PresetInfo | null;
} & ({ state: "waiting" } | { state: "converting"; done: number; since: number } | { state: "done"; made: ConvertedPreset } | { state: "refused"; reason: string });
type State = Item extends infer T ? (T extends Item ? Omit<T, "id" | "path" | "name" | "bytes" | "quick" | "info"> : never) : never;

export interface Conversion {
  items: Item[];
  /** The last one that got done. */
  newest: number | null;
  /** 0 to 1 over everything asked. */
  share: number;
  running: boolean;
  secondsLeft: number | null;
  add(files: readonly PresetFile[], quick: boolean): void;
  /** Converts this one next. */
  hurry(id: number): void;
  stop(): void;
  /** Goes on with what was stopped. */
  resume(): void;
  /** Takes these off the list; what it returns puts them back. */
  remove(ids: readonly number[]): () => void;
  view(item: Item): Promise<View>;
  /** The drawn note on FM8 and on the FS1R. */
  compare(item: Item): Promise<Compared>;
}

/** The first stage of a conversion is one long step that says nothing until it is over: up to there the time tells, by how long it usually takes. */
const FIRST_STAGE = { from: 0.05, to: 0.4, seconds: 14, quickSeconds: 2.5 };
export function doneOf(item: Item): number {
  if (item.state !== "converting") return item.state === "waiting" ? 0 : 1;
  if (item.done > FIRST_STAGE.from + 0.01) return item.done;
  const passed = (Date.now() - item.since) / 1000 / (item.quick ? FIRST_STAGE.quickSeconds : FIRST_STAGE.seconds);
  return item.done + (FIRST_STAGE.to - FIRST_STAGE.from) * 0.95 * (1 - Math.exp(-passed));
}

const over = (item: Item): boolean => item.state === "done" || item.state === "refused";
/** So many presets are read at a time, that something else can come in between. */
const READ_AT_ONCE = 50;

export function useConversion(): Conversion {
  const [items, setItems] = useState<Item[]>([]);
  const [newest, setNewest] = useState<number | null>(null);
  const pool = useRef<Pool>(null);
  pool.current ??= new Pool();
  /** Reads and draws, so that none of it waits for a conversion to end. */
  const aside = useRef<Pool>(null);
  aside.current ??= new Pool(1);
  const next = useRef(1);
  /** When this run began, and how much was done by then. */
  const run = useRef({ at: 0, from: 0 });
  const [, tick] = useState(0);

  const put = useCallback((id: number, state: State, info?: PresetInfo) => setItems((all) => all.map((item) => (item.id === id ? ({ id, path: item.path, name: item.name, bytes: item.bytes, quick: item.quick, info: info ?? item.info, ...state } as Item) : item))), []);

  const convert = useCallback(({ id, name, bytes, quick }: Pick<Item, "id" | "name" | "bytes" | "quick">) => {
    let said = 0;
    void pool.current!
      .convert(id, name, bytes, quick, (done, info) => {
        // A few steps an item are enough to see it move.
        if (done - said < 0.04 && said > 0) return;
        said = done;
        put(id, { state: "converting", done, since: Date.now() }, info);
      })
      .then((outcome) => {
        if (outcome.ok) setNewest(id);
        put(id, outcome.ok ? { state: "done", made: outcome } : { state: "refused", reason: outcome.reason }, outcome.ok ? outcome.info : undefined);
      });
  }, [put]);

  const add = useCallback((files: readonly PresetFile[], quick: boolean) => {
    const fresh = files.map(({ path, bytes }) => ({ id: next.current++, path, bytes, quick, info: null, name: path.slice(path.lastIndexOf("/") + 1).replace(/\.nfm8$/i, "") }));
    setItems((all) => {
      if (all.every(over)) run.current = { at: Date.now(), from: all.length };
      return [...all, ...fresh.map((one) => ({ ...one, state: "waiting" as const }))];
    });
    for (let from = 0; from < fresh.length; from += READ_AT_ONCE) {
      const some = fresh.slice(from, from + READ_AT_ONCE);
      const read = (): Promise<(PresetInfo | null)[]> => aside.current!.read(some.map(({ name, bytes }) => ({ name, bytes })));
      read().catch(read).then((read) => {
        const by = new Map(some.map(({ id }, i) => [id, read[i]!]));
        setItems((all) => all.map((item) => (by.get(item.id) && !item.info ? { ...item, info: by.get(item.id)! } : item)));
      }).catch(() => {});
    }
    fresh.forEach(convert);
  }, [convert]);

  const hurry = useCallback((id: number) => pool.current!.hurry(id), []);
  const stop = useCallback(() => pool.current!.stop(), []);
  const resume = useCallback(() => {
    const stopped = items.filter((item) => item.state === "refused" && item.reason === "stopped");
    const ids = new Set(stopped.map(({ id }) => id));
    run.current = { at: Date.now(), from: items.length - stopped.length };
    setItems((all) => all.map((item) => (ids.has(item.id) ? { id: item.id, path: item.path, name: item.name, bytes: item.bytes, quick: item.quick, info: item.info, state: "waiting" } : item)));
    stopped.forEach(convert);
  }, [items, convert]);
  const remove = useCallback((ids: readonly number[]) => {
    const own = new Set(ids);
    const gone = items.filter(({ id }) => own.has(id));
    pool.current!.forget(own);
    const rest = items.filter(({ id }) => !own.has(id));
    run.current = { at: Date.now(), from: rest.reduce((sum, item) => sum + doneOf(item), 0) };
    setItems((all) => all.filter(({ id }) => !own.has(id)));
    return () => {
      const unfinished = gone.filter((item) => !over(item));
      setItems((all) => [...all, ...gone.map((item): Item => (over(item) ? item : { id: item.id, path: item.path, name: item.name, bytes: item.bytes, quick: item.quick, info: item.info, state: "waiting" }))].sort((a, b) => a.id - b.id));
      unfinished.forEach(convert);
    };
  }, [items, convert]);
  const view = useCallback((item: Item) => aside.current!.view(item.bytes, item.state === "done" ? item.made.fs1 : null), []);

  const compare = useCallback((item: Item) => (item.state === "done" ? aside.current!.compare(item.bytes, item.made.fs1) : Promise.reject(new Error("not converted yet"))), []);

  const amount = items.reduce((sum, item) => sum + doneOf(item), 0);
  const running = items.some((item) => !over(item));
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => tick((n) => n + 1), 1000);
    const leave = (event: BeforeUnloadEvent): void => event.preventDefault();
    addEventListener("beforeunload", leave);
    return () => {
      clearInterval(timer);
      removeEventListener("beforeunload", leave);
    };
  }, [running]);

  const { at, from } = run.current;
  const [since, made] = [(Date.now() - at) / 1000, amount - from];
  const secondsLeft = running && since > 8 && made > 0.5 ? ((items.length - amount) * since) / made : null;
  return { items, newest, share: items.length > 0 ? amount / items.length : 0, running, secondsLeft, add, hurry, stop, resume, remove, view, compare };
}
