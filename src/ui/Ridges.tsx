// FM8 to FS1R, by Wouter van Nifterick
import { useEffect, useRef, type ReactNode } from "react";

import type { Ridges as Rows } from "../core/view";

export interface RidgeColours {
  /** The lines from the start of the note to its end, and what is behind them. */
  near: string;
  far: string;
  ground: string;
}

const RISE_MS = 700;
const still = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Spectra behind one another, the start of the note in front: low to high from left to right. `live` gives the rows instead while something plays. */
export function Ridges({ rows, live = null, colours, label }: { rows: Rows | null; live?: (() => Rows) | null; colours: RidgeColours; label: string }): ReactNode {
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = useRef<Rows | null>(null);
  useEffect(() => {
    const own = canvas.current!;
    let frame = 0;
    const from = performance.now();
    const before = shown.current;
    const step = (now: number): void => {
      const t = still() ? 1 : Math.min(1, (now - from) / RISE_MS);
      const eased = 1 - (1 - t) ** 3;
      let drawn = rows;
      if (live) drawn = live();
      else if (rows && t < 1) drawn = rows.map((row, i) => row.map((value, k) => (before?.[i]?.[k] ?? 0) * (1 - eased) + value * eased));
      shown.current = drawn;
      draw(own, drawn, colours);
      if (live || t < 1) frame = requestAnimationFrame(step);
    };
    step(from);
    frame = requestAnimationFrame(step);
    const sizes = new ResizeObserver(() => draw(own, shown.current, colours));
    sizes.observe(own);
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
    };
  }, [rows, live, colours]);
  return <canvas ref={canvas} role="img" aria-label={label} />;
}

function draw(canvas: HTMLCanvasElement, rows: Rows | null, { near, far, ground }: RidgeColours): void {
  const { clientWidth: width, clientHeight: height } = canvas;
  const scale = Math.min(2, devicePixelRatio);
  if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
  }
  const g = canvas.getContext("2d")!;
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.clearRect(0, 0, width, height);
  if (!rows || rows.length === 0) return;
  const [slantX, slantY, tall] = [width * 0.16, height * 0.56, height * 0.54];
  const wide = width - slantX - 12;
  g.lineJoin = "round";
  g.fillStyle = ground;
  for (let i = rows.length - 1; i >= 0; i--) {
    const back = i / Math.max(1, rows.length - 1);
    const [x, y] = [6 + slantX * back, height - 5 - slantY * back];
    const row = rows[i]!;
    const line = new Path2D();
    row.forEach((value, k) => line.lineTo(x + (wide * k) / (row.length - 1), y - (value / 255) ** 1.3 * tall * (1 - 0.25 * back)));
    const body = new Path2D(line);
    body.lineTo(x + wide, y + 6);
    body.lineTo(x, y + 6);
    g.fill(body);
    g.strokeStyle = `color-mix(in srgb, ${near} ${Math.round(100 * (1 - back) ** 0.8)}%, ${far})`;
    g.lineWidth = i === 0 ? 2 : 1.2;
    g.stroke(line);
  }
}
