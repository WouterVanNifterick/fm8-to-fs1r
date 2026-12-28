// FM8 to FS1R, by Wouter van Nifterick
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { phraseOf } from "../core/phrase";
import type { Ridges } from "../core/view";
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
  /** Plays a phrase on a patch, or stops it. */
  toggle(id: string, fs1: Uint8Array, category: string | null): void;
  /** A MIDI message for the patch that is loaded. */
  play(message: readonly number[]): void;
  turn(knob: Knob, value: number): void;
  /** Tells of the keys of a phrase and of the operators' levels. */
  listen(hear: (message: FromWorklet) => void): () => void;
  /** The last moments of what sounds, the newest first, as the drawings take them. */
  live(): Ridges;
}

const [ROWS, BANDS, EVERY_MS, DOWN_DB] = [30, 98, 45, 54];
const EDGES = Float64Array.from({ length: BANDS + 1 }, (_, i) => 50 * 2 ** (i / 12));
const START = { at: 0, peak: -70 };
const kept = (): number => { try { return Number(localStorage.getItem("volume") ?? 0.8); } catch { return 0.8; } };

export function usePlayer(): Player {
  const [phrase, setPhrase] = useState<string | null>(null);
  const [sounds, setSounds] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [volume, setLevel] = useState(kept);
  const own = useRef({ starting: null as Promise<Live> | null, live: null as Live | null, wanted: null as Uint8Array | null, loaded: null as Uint8Array | null, volume, asked: 0 });
  const heard = useRef(new Set<(message: FromWorklet) => void>());
  const rows = useRef<{ at: number; peak: number; list: Ridges }>({ ...START, list: [] });

  /** The engine with the wanted patch in it. */
  const ready = useCallback(async (): Promise<Live> => {
    const { current: state } = own;
    state.starting ??= Live.start().then((live) => {
      live.setVolume(state.volume);
      live.onMessage = (message) => {
        if ("levels" in message) {
          if (!message.levels) rows.current = { ...START, list: Array.from({ length: ROWS }, () => new Array<number>(BANDS).fill(0)) };
          setSounds(message.levels !== null);
        }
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
  const toggle = useCallback((id: string, fs1: Uint8Array, category: string | null) => {
    const asked = ++own.current.asked;
    if (phrase === id) {
      own.current.live?.phrase(null);
      return setPhrase(null);
    }
    own.current.wanted = fs1;
    setPhrase(id);
    ready().then((live) => { if (own.current.asked === asked) live.phrase(phraseOf(category), asked); }).catch(() => setPhrase(null));
  }, [phrase, ready]);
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

  const live = useCallback((): Ridges => {
    const now = performance.now();
    const { analyser } = own.current.live ?? {};
    const mine = rows.current;
    if (analyser && now - mine.at > EVERY_MS) {
      mine.at = now;
      const bins = new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(bins);
      const width = analyser.context.sampleRate / analyser.fftSize;
      const levels = Array.from({ length: BANDS }, (_, band) => {
        let most = -200;
        for (let k = Math.max(1, Math.round(EDGES[band]! / width)); k <= Math.max(1, Math.round(EDGES[band + 1]! / width)); k++) most = Math.max(most, bins[k] ?? -200);
        // The drawings weigh a sound as the ear does; most of that is less low end.
        return most + 9 * Math.min(0, Math.log2(EDGES[band]! / 400));
      });
      mine.peak = Math.max(mine.peak, ...levels);
      mine.list = [levels.map((level) => 255 * Math.max(0, 1 + (level - mine.peak) / DOWN_DB)), ...mine.list.slice(0, ROWS - 1)];
    }
    return mine.list;
  }, []);
  return useMemo(() => ({ phrase, sounds, failed, volume, setVolume, load, toggle, play, turn, listen, live }), [phrase, sounds, failed, volume, setVolume, load, toggle, play, turn, listen, live]);
}

export function PlayButton({ name, on, onToggle, text }: { name: string; on: boolean; onToggle: (() => void) | null; text?: string }): ReactNode {
  return (
    <button type="button" className={`play${on ? " lit" : ""}`} disabled={!onToggle} aria-label={`${on ? "Stop" : "Play"} ${name}`} onClick={() => onToggle!()}>
      <svg viewBox="0 0 20 20" aria-hidden="true">{on ? <path d="M5 5h10v10H5z" /> : <path d="M6 3.5v13l10.5-6.5z" />}</svg>
      {text && <span>{on ? "Stop" : text}</span>}
    </button>
  );
}
