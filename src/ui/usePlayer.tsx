// FM8 to FS1R, by Wouter van Nifterick
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { Compared } from "../core/compare";
import { phraseOf } from "../core/phrase";
import { turned, type Knob } from "../engine/knobs";
import { Live } from "../engine/live";
import type { FromWorklet } from "../engine/live.worklet";

export interface Player {
  /** Whose phrase plays. */
  phrase: string | null;
  /** Something sounds. */
  sounds: boolean;
  /** Why nothing can. */
  failed: string | null;
  volume: number;
  setVolume(value: number): void;
  /** Gets a patch ready to play. */
  load(fs1: Uint8Array | null): void;
  /** Plays a phrase on a patch. */
  start(id: string, fs1: Uint8Array, category: string | null): void;
  stop(): void;
  /** Whose note plays on FM8 and then on the FS1R, and which of the two does; null while it is made. */
  compares: { id: string; side: "fm8" | "fs1r" | null } | null;
  compare(id: string, sounds: Promise<Compared>): void;
  /** A MIDI message for the patch that is loaded. */
  play(message: readonly number[]): void;
  turn(knob: Knob, value: number): void;
  /** Tells of the keys that go down and up, whatever plays them, and of the operators' levels. */
  listen(hear: (message: FromWorklet) => void): () => void;
  /** Has a key shown as down or up. */
  light(key: number, on: boolean): void;
}

const kept = (): number => { try { return Number(localStorage.getItem("volume") ?? 0.8); } catch { return 0.8; } };

export function usePlayer(): Player {
  const [phrase, setPhrase] = useState<string | null>(null);
  const [compares, setCompares] = useState<Player["compares"]>(null);
  const [sounds, setSounds] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [volume, setLevel] = useState(kept);
  const own = useRef({ starting: null as Promise<Live> | null, live: null as Live | null, wanted: null as Uint8Array | null, loaded: null as Uint8Array | null, volume, asked: 0 });
  const heard = useRef(new Set<(message: FromWorklet) => void>());

  /** The engine with the wanted patch in it. */
  const ready = useCallback(async (): Promise<Live> => {
    const { current: state } = own;
    state.starting ??= Live.start().then((live) => {
      live.setVolume(state.volume);
      live.onMessage = (message) => {
        if ("levels" in message) setSounds(message.levels !== null);
        if ("ended" in message && message.ended === state.asked) setPhrase(null);
        for (const hear of heard.current) hear(message);
      };
      return (state.live = live);
    });
    try {
      const live = await state.starting;
      if (state.loaded !== state.wanted) live.load((state.loaded = state.wanted));
      return live;
    } catch (error) {
      setFailed("This browser can't play sound here.");
      throw error;
    }
  }, []);

  // It takes a second or two to start, so that is done beforehand. A browser lets nothing sound before a click or a key.
  useEffect(() => {
    ready().catch(() => {});
    const start = (): void => {
      removeEventListener("pointerdown", start);
      removeEventListener("keydown", start);
      ready().then((live) => live.wake()).catch(() => {});
    };
    addEventListener("pointerdown", start);
    addEventListener("keydown", start);
    return () => {
      removeEventListener("pointerdown", start);
      removeEventListener("keydown", start);
    };
  }, [ready]);

  const load = useCallback((fs1: Uint8Array | null) => {
    own.current.wanted = fs1;
    if (own.current.live) ready().catch(() => {});
  }, [ready]);
  const quiet = useRef<() => void>(() => {});
  const compare = useCallback((id: string, sounds: Promise<Compared>) => {
    const asked = ++own.current.asked;
    setCompares({ id, side: null });
    Promise.all([ready(), sounds]).then(([live, { fm8, fs1r }]) => {
      if (own.current.asked !== asked) return;
      quiet.current = live.clips([fm8, fs1r], (which) => { if (own.current.asked === asked) setCompares(which === null ? null : { id, side: which === 0 ? "fm8" : "fs1r" }); });
    }).catch(() => { if (own.current.asked === asked) setCompares(null); });
  }, [ready]);
  const stop = useCallback(() => {
    own.current.asked++;
    quiet.current();
    setCompares(null);
    own.current.live?.phrase(null);
    setPhrase(null);
  }, []);
  const start = useCallback((id: string, fs1: Uint8Array, category: string | null) => {
    const asked = ++own.current.asked;
    own.current.wanted = fs1;
    setPhrase(id);
    ready().then((live) => { if (own.current.asked === asked) live.phrase(phraseOf(category), asked); }).catch(() => setPhrase(null));
  }, [ready]);
  const play = useCallback((message: readonly number[]) => {
    const { live } = own.current;
    if (live && own.current.loaded === own.current.wanted) live.play(message);
    else ready().then((then) => then.play(message)).catch(() => {});
  }, [ready]);
  const turn = useCallback((knob: Knob, value: number) => { for (const message of turned(knob, value)) play(message); }, [play]);
  const setVolume = useCallback((value: number) => {
    setLevel((own.current.volume = value));
    own.current.live?.setVolume(value);
    try { localStorage.setItem("volume", String(value)); } catch { /* a browser that keeps nothing */ }
  }, []);
  const listen = useCallback((hear: (message: FromWorklet) => void) => {
    heard.current.add(hear);
    return () => void heard.current.delete(hear);
  }, []);

  const light = useCallback((key: number, on: boolean) => { for (const hear of heard.current) hear({ key, on }); }, []);
  return useMemo(() => ({ phrase, sounds, failed, volume, setVolume, load, start, stop, compares, compare, play, turn, listen, light }), [phrase, sounds, failed, volume, setVolume, load, start, stop, compares, compare, play, turn, listen, light]);
}

export function PlayButton({ name, on, onToggle, text }: { name: string; on: boolean; onToggle: (() => void) | null; text?: string }): ReactNode {
  return (
    <button type="button" className={`play${on ? " lit" : ""}`} disabled={!onToggle} aria-label={`${on ? "Stop" : "Play"} ${name}`} onClick={() => onToggle!()}>
      <svg viewBox="0 0 20 20" aria-hidden="true">{on ? <path d="M5 5h10v10H5z" /> : <path d="M6 3.5v13l10.5-6.5z" />}</svg>
      {text && <span>{on ? "Stop" : text}</span>}
    </button>
  );
}
