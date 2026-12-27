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
  /** Selecting a patch sends it. */
  auto: boolean;
  sent: { name: string; id: string; done: number; failed?: string } | null;
  /** Grows with each message passed on. */
  played: number;
  connect(): void;
  use(unit: Unit): void;
  playFrom(id: string): void;
  setAuto(on: boolean): void;
  send(id: string, name: string, fs1: Uint8Array): void;
}

const kept = (key: string, otherwise: string): string => { try { return localStorage.getItem(key) ?? otherwise; } catch { return otherwise; } };
const keep = (key: string, value: string): void => { try { localStorage.setItem(key, value); } catch { /* a browser that keeps nothing */ } };

export function useUnit(): Hardware {
  const link = useRef<Link>(null);
  const [state, setState] = useState<Hardware["state"]>("requestMIDIAccess" in navigator ? "off" : "none here");
  const [units, setUnits] = useState<Unit[]>([]);
  const [unit, setUnit] = useState<Unit | null>(null);
  const [auto, setAutoOn] = useState(() => kept("send on select", "yes") === "yes");
  const [from, setFrom] = useState(() => kept("play from", "all"));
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
    // An input that is not there now plays as all of them do.
    const id = fromNow.current;
    const there = id === "off" || id === "all" || (next !== null && own.playable(next).some((input) => input.id === id));
    if (!there) setFrom((fromNow.current = "all"));
    own.playFrom(fromNow.current === "off" ? null : fromNow.current);
    setUnit(next);
    setState(next ? "ready" : "missing");
  }, []);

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

  const connect = useCallback(async () => {
    if (link.current) return find();
    let access: MIDIAccess;
    try {
      access = await navigator.requestMIDIAccess({ sysex: true });
    } catch {
      return setState("refused");
    }
    const own = new Link(access);
    own.onPlayed = () => setPlayed((n) => n + 1);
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
  }, [find]);

  // Where the visitor allowed it before, it connects by itself.
  useEffect(() => {
    if (state !== "off") return;
    navigator.permissions?.query({ name: "midi", sysex: true } as unknown as PermissionDescriptor).then((permission) => { if (permission.state === "granted" && !link.current && kept("connect", "no") === "yes") void connect(); }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (state === "ready") keep("connect", "yes"); }, [state]);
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
  const send = useCallback((id: string, name: string, fs1: Uint8Array) => {
    if (!inUse.current) return;
    const mine = { id, name };
    setSent({ ...mine, done: 0 });
    link.current!
      .send(fs1, (done) => setSent((now) => (now?.id === id ? { ...mine, done: Math.min(0.99, done) } : now)))
      .then((whole) => { if (whole) setSent({ ...mine, done: 1 }); })
      .catch((error: unknown) => setSent({ ...mine, done: 0, failed: error instanceof Error ? error.message : String(error) }));
  }, []);

  const outputs = link.current?.outputs() ?? [];
  const inputs = link.current && unit ? link.current.playable(unit) : [];
  return useMemo(() => ({ state, units, unit, outputs, inputs, from, auto, sent, played, connect: () => void connect(), use: take, playFrom, setAuto, send }), [state, units, unit, outputs.length, inputs.length, from, auto, sent, played, connect, take, playFrom, setAuto, send]);
}
