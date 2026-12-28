// FM8 to FS1R, by Wouter van Nifterick
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Link, type Unit } from "../midi/link";

export interface Hardware {
  state: "off" | "none here" | "refused" | "searching" | "missing" | "ready";
  /** All that answered, and the one in use. */
  units: Unit[];
  unit: Unit | null;
  outputs: MIDIOutput[];
  /** What can be played from, and which is: an id, "all" or "off". */
  inputs: MIDIInput[];
  from: string;
  /** The hardware sounds when somebody plays: it is there, and nobody chose the page. */
  onUnit: boolean;
  /** Selecting a patch sends it. */
  auto: boolean;
  sent: { name: string; id: string; done: number; failed?: string } | null;
  /** Grows with each message passed on. */
  played: number;
  connect(): void;
  use(unit: Unit): void;
  setPlaysOn(where: "fs1r" | "page"): void;
  /** Plays one message on the hardware. */
  play(message: readonly number[]): void;
  change(messages: readonly number[][]): void;
  playFrom(id: string): void;
  setAuto(on: boolean): void;
  /** True once all of it is there; false when another came in between, or it failed. */
  send(id: string, name: string, fs1: Uint8Array): Promise<boolean>;
  /** This is the patch it has. */
  holds(id: string): boolean;
  /** The last try to send this one did not work. */
  failed(id: string): boolean;
}

const kept = (key: string, otherwise: string): string => { try { return localStorage.getItem(key) ?? otherwise; } catch { return otherwise; } };
const keep = (key: string, value: string): void => { try { localStorage.setItem(key, value); } catch { /* a browser that keeps nothing */ } };

/** It looks for the hardware by itself. `here` gets all that the inputs play. */
export function useUnit(here: (message: number[]) => void): Hardware {
  const link = useRef<Link>(null);
  const [state, setState] = useState<Hardware["state"]>("requestMIDIAccess" in navigator ? "off" : "none here");
  const [units, setUnits] = useState<Unit[]>([]);
  const [unit, setUnit] = useState<Unit | null>(null);
  const [auto, setAutoOn] = useState(() => kept("send on select", "yes") === "yes");
  const [from, setFrom] = useState(() => kept("play from", "all"));
  const [playsOn, setPlaysOn] = useState<"fs1r" | "page">("fs1r");
  /** What the hardware has, what is on its way there, and what did not get there. */
  const patch = useRef({ has: null as string | null, going: null as { id: string; whole: Promise<boolean> } | null, failed: null as string | null });
  const [sent, setSent] = useState<Hardware["sent"]>(null);
  const [played, setPlayed] = useState(0);
  const [, ports] = useState(0);
  const fromNow = useRef(from);
  const inUse = useRef<Unit | null>(null);
  const searching = useRef(false);

  const take = useCallback((next: Unit | null) => {
    const own = link.current!;
    inUse.current = next;
    own.use(next);
    patch.current = { has: null, going: null, failed: null };
    if (next) setSent(null);
    // An input that is not there now plays as all of them do.
    const id = fromNow.current;
    const there = id === "off" || id === "all" || own.playable(next).some((input) => input.id === id);
    if (!there) setFrom((fromNow.current = "all"));
    own.playFrom(fromNow.current === "off" ? null : fromNow.current);
    setUnit(next);
    setState(next ? "ready" : "missing");
  }, []);
  const play = useCallback((message: readonly number[]) => void link.current?.play(Uint8Array.from(message)), []);
  const change = useCallback((messages: readonly number[][]) => link.current?.change(messages), []);

  const find = useCallback(async () => {
    if (searching.current) return;
    searching.current = true;
    setState("searching");
    setSent(null);
    link.current!.use(null);
    try {
      const found = await link.current!.find();
      setUnits(found);
      take(found[0] ?? null);
    } finally {
      searching.current = false;
    }
  }, [take]);

  /** By itself it asks once: what is refused then is not an answer to anything the visitor did. */
  const connect = useCallback(async (byItself = false) => {
    if (link.current) return find();
    let access: MIDIAccess;
    try {
      access = await navigator.requestMIDIAccess({ sysex: true });
    } catch {
      return setState(byItself ? "off" : "refused");
    }
    if (link.current) return;
    const own = new Link(access);
    own.onPlayed = () => setPlayed((n) => n + 1);
    own.playHere(here);
    link.current = own;
    // Opening a port is a change of state too: only one that comes or goes is news.
    const names = (): string => [...own.inputs(), ...own.outputs()].map(({ id, type }) => type + id).sort().join();
    let [known, timer] = [names(), 0];
    access.onstatechange = () => {
      const now = names();
      if (now === known) return;
      known = now;
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        ports((n) => n + 1);
        const { current } = inUse;
        if (!current || !own.outputs().includes(current.output)) void find();
        else own.playFrom(fromNow.current === "off" ? null : fromNow.current);
      }, 800);
    };
    await find();
  }, [find, here]);

  useEffect(() => {
    if ("requestMIDIAccess" in navigator) void connect(true);
  }, [connect]);
  // One that was switched on later says nothing of it: back on the page, it is asked again, without a word.
  useEffect(() => {
    if (state !== "missing") return;
    let last = performance.now();
    const back = (): void => {
      if (searching.current || performance.now() - last < 5000) return;
      last = performance.now();
      searching.current = true;
      link.current!.find().then((found) => {
        if (found.length === 0 || inUse.current) return;
        setUnits(found);
        take(found[0]!);
      }).catch(() => {}).finally(() => { searching.current = false; });
    };
    addEventListener("focus", back);
    return () => removeEventListener("focus", back);
  }, [state, take]);
  // What is held when the page goes would sound on.
  useEffect(() => {
    const leave = (): void => link.current?.use(null);
    addEventListener("pagehide", leave);
    return () => removeEventListener("pagehide", leave);
  }, []);

  const playFrom = useCallback((id: string) => {
    setFrom((fromNow.current = id));
    keep("play from", id);
    link.current?.playFrom(id === "off" ? null : id);
  }, []);
  const setAuto = useCallback((on: boolean) => {
    setAutoOn(on);
    keep("send on select", on ? "yes" : "no");
  }, []);
  const send = useCallback((id: string, name: string, fs1: Uint8Array): Promise<boolean> => {
    if (!inUse.current) return Promise.resolve(false);
    const own = patch.current;
    if (own.going?.id === id) return own.going.whole;
    const mine = { id, name };
    own.has = own.failed = null;
    setSent({ ...mine, done: 0 });
    const whole = link.current!
      .send(fs1, (done) => setSent((now) => (now?.id === id ? { ...mine, done: Math.min(0.99, done) } : now)))
      .then((all) => {
        if (all) {
          own.has = id;
          setSent({ ...mine, done: 1 });
        }
        return all;
      })
      .catch((error: unknown) => {
        own.failed = id;
        setSent({ ...mine, done: 0, failed: error instanceof Error ? error.message : String(error) });
        return false;
      })
      .finally(() => { if (own.going?.whole === whole) own.going = null; });
    own.going = { id, whole };
    return whole;
  }, []);
  const holds = useCallback((id: string) => patch.current.has === id, []);
  const failed = useCallback((id: string) => patch.current.failed === id, []);

  const onUnit = state === "ready" && playsOn === "fs1r";
  const outputs = link.current?.outputs() ?? [];
  const inputs = link.current && (unit || state === "missing") ? link.current.playable(unit) : [];
  return useMemo(() => ({ state, units, unit, outputs, inputs, from, auto, onUnit, setPlaysOn, play, change, sent, played, connect: () => void connect(), use: take, playFrom, setAuto, send, holds, failed }), [state, units, unit, outputs.length, inputs.length, from, auto, onUnit, setPlaysOn, play, change, sent, played, connect, take, playFrom, setAuto, send, holds, failed]);
}
