// FM8 to FS1R, by Wouter van Nifterick
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import type { Ridges } from "../core/view";

import type { Played } from "./useConversion";

export interface Player {
  /** What sounds, or is about to. */
  heard: { id: string; state: "loading" | "playing" } | null;
  toggle(id: string, fs1: Uint8Array, category: string | null): void;
  /** The last moments of what sounds, the newest first, as the drawings take them. */
  live(): Ridges;
}

const [ROWS, BANDS, EVERY_MS, DOWN_DB] = [30, 98, 45, 54];
const EDGES = Float64Array.from({ length: BANDS + 1 }, (_, i) => 50 * 2 ** (i / 12));

export function usePlayer(render: (fs1: Uint8Array, category: string | null) => Promise<Played>): Player {
  const [heard, setHeard] = useState<Player["heard"]>(null);
  const audio = useRef<AudioContext>(null);
  const analyser = useRef<AnalyserNode>(null);
  const source = useRef<AudioBufferSourceNode>(null);
  const asked = useRef(0);
  const rows = useRef<{ at: number; peak: number; list: Ridges }>({ at: 0, peak: -120, list: [] });
  useEffect(() => () => {
    void audio.current?.close();
    audio.current = null;
  }, []);

  const toggle = useCallback(async (id: string, fs1: Uint8Array, category: string | null) => {
    const mine = ++asked.current;
    source.current?.stop();
    source.current = null;
    if (heard?.id === id) return setHeard(null);
    setHeard({ id, state: "loading" });
    try {
      if (!audio.current) {
        audio.current = new AudioContext();
        analyser.current = new AnalyserNode(audio.current, { fftSize: 4096, smoothingTimeConstant: 0.3 });
        analyser.current.connect(audio.current.destination);
      }
      await audio.current.resume();
      const { left, right, rate } = await render(fs1, category);
      if (mine !== asked.current) return;
      const buffer = audio.current.createBuffer(2, left.length, rate);
      buffer.copyToChannel(left as Float32Array<ArrayBuffer>, 0);
      buffer.copyToChannel(right as Float32Array<ArrayBuffer>, 1);
      const node = new AudioBufferSourceNode(audio.current, { buffer });
      node.connect(analyser.current!);
      node.onended = () => { if (mine === asked.current) setHeard(null); };
      rows.current = { at: 0, peak: -70, list: Array.from({ length: ROWS }, () => new Array<number>(BANDS).fill(0)) };
      node.start();
      source.current = node;
      setHeard({ id, state: "playing" });
    } catch {
      if (mine === asked.current) setHeard(null);
    }
  }, [heard, render]);

  const live = useCallback((): Ridges => {
    const now = performance.now();
    const own = rows.current;
    if (analyser.current && now - own.at > EVERY_MS) {
      own.at = now;
      const bins = new Float32Array(analyser.current.frequencyBinCount);
      analyser.current.getFloatFrequencyData(bins);
      const width = analyser.current.context.sampleRate / analyser.current.fftSize;
      const levels = Array.from({ length: BANDS }, (_, band) => {
        let most = -200;
        for (let k = Math.max(1, Math.round(EDGES[band]! / width)); k <= Math.max(1, Math.round(EDGES[band + 1]! / width)); k++) most = Math.max(most, bins[k] ?? -200);
        // The drawings weigh a sound as the ear does; most of that is less low end.
        return most + 9 * Math.min(0, Math.log2(EDGES[band]! / 400));
      });
      own.peak = Math.max(own.peak, ...levels);
      own.list = [levels.map((level) => 255 * Math.max(0, 1 + (level - own.peak) / DOWN_DB)), ...own.list.slice(0, ROWS - 1)];
    }
    return own.list;
  }, []);
  return { heard, toggle, live };
}

export function PlayButton({ player, id, name, fs1, category, onStart, text }: { player: Player; id: string; name: string; fs1: Uint8Array | null; category: string | null; onStart?: () => void; text?: string }): ReactNode {
  const own = player.heard?.id === id ? player.heard.state : null;
  return (
    <button type="button" className={`play${own === "playing" ? " lit" : ""}`} disabled={!fs1} aria-label={`${own ? "Stop" : "Play"} ${name}`} onClick={() => { if (!own) onStart?.(); player.toggle(id, fs1!, category); }}>
      <svg viewBox="0 0 20 20" className={own === "loading" ? "loading" : ""} aria-hidden="true">{own ? <path d="M5 5h10v10H5z" /> : <path d="M6 3.5v13l10.5-6.5z" />}</svg>
      {text && <span>{own ? "Stop" : text}</span>}
    </button>
  );
}
