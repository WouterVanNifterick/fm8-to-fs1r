import { useCallback, useEffect, useRef, useState } from "react";

import type { ConvertedPreset } from "../core/convertPreset";
import type { PresetFile } from "../core/dropped";
import { Pool } from "../core/pool";
import type { View } from "../core/view";

export type Item = {
  id: number;
  path: string;
  /** The file's name without its folders and extension. */
  name: string;
  /** The preset itself, to draw it when somebody looks. */
  bytes: Uint8Array;
} & ({ state: "waiting" } | { state: "converting"; done: number; since: number; quick: boolean } | { state: "done"; made: ConvertedPreset } | { state: "refused"; reason: string });

export interface Played {
  left: Float32Array;
  right: Float32Array;
  rate: number;
}

export interface Conversion {
  items: Item[];
  /** 0 to 1 over everything asked. */
  share: number;
  running: boolean;
  secondsLeft: number | null;
  add(files: readonly PresetFile[], quick: boolean): void;
  stop(): void;
  clear(): void;
  play(fs1: Uint8Array, category: string | null): Promise<Played>;
  view(item: Item): Promise<View>;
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

export function useConversion(): Conversion {
  const [items, setItems] = useState<Item[]>([]);
  const pool = useRef<Pool>(null);
  pool.current ??= new Pool();
  const next = useRef(1);
  /** When this run began, and how much was done by then. */
  const run = useRef({ at: 0, from: 0 });
  const [, tick] = useState(0);

  const put = useCallback((id: number, change: (item: Item) => Item) => setItems((all) => all.map((item) => (item.id === id ? change(item) : item))), []);

  const add = useCallback((files: readonly PresetFile[], quick: boolean) => {
    const fresh = files.map(({ path, bytes }) => ({ id: next.current++, path, bytes, name: path.slice(path.lastIndexOf("/") + 1).replace(/\.nfm8$/i, "") }));
    setItems((all) => {
      if (all.every(over)) run.current = { at: Date.now(), from: all.length };
      return [...all, ...fresh.map((one) => ({ ...one, state: "waiting" as const }))];
    });
    for (const { id, name, bytes } of fresh) {
      let said = 0;
      void pool.current!
        .convert(name, bytes, quick, (done) => {
          // A few steps an item are enough to see it move.
          if (done - said < 0.04 && said > 0) return;
          said = done;
          put(id, (item) => ({ id, path: item.path, name, bytes, state: "converting", done, since: Date.now(), quick }));
        })
        .then((outcome) => put(id, (item) => (outcome.ok ? { id, path: item.path, name, bytes, state: "done", made: outcome } : { id, path: item.path, name, bytes, state: "refused", reason: outcome.reason })));
    }
  }, [put]);

  const stop = useCallback(() => {
    pool.current!.stop();
  }, []);
  const clear = useCallback(() => {
    pool.current!.stop();
    // What was stopped still answers; its items are gone by then.
    setItems([]);
  }, []);
  const play = useCallback((fs1: Uint8Array, category: string | null) => pool.current!.play(fs1, category), []);
  const view = useCallback((item: Item) => (item.state === "done" ? pool.current!.view(item.bytes, item.made.fs1) : Promise.reject(new Error("not converted yet"))), []);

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
  return { items, share: items.length > 0 ? amount / items.length : 0, running, secondsLeft, add, stop, clear, play, view };
}
