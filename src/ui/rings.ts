/** Rings drawn by frequency modulation: a circle whose radius is a carrier bent by a modulator, its index growing outwards. */

export interface RingColours {
  /** A ring that is done, and one that is not. */
  done: string;
  rest: string;
}

/** `most` rings around a middle, the first `share` of them done. */
export function drawRings(g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, x: number, y: number, inner: number, outer: number, most: number, share: number, colours: RingColours): void {
  const lit = share * most;
  g.lineJoin = "round";
  for (let ring = 0; ring < most; ring++) {
    const t = ring / (most - 1);
    const index = 0.2 + 3.4 * t;
    const radius = inner + (outer - inner) * t ** 1.15;
    const swing = (outer - inner) * (0.012 + 0.05 * t);
    g.beginPath();
    for (let step = 0; step <= 900; step++) {
      const a = (step / 900) * 2 * Math.PI;
      const r = radius + swing * Math.sin(6 * a + index * Math.sin(5 * a + 2.2 * t) + 1.4 * t);
      const [px, py] = [x + r * Math.cos(a - Math.PI / 2), y + r * Math.sin(a - Math.PI / 2)];
      if (step === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.strokeStyle = ring < lit ? colours.done : colours.rest;
    g.lineWidth = ((outer - inner) / most) * (ring < lit ? 0.42 : 0.2);
    g.stroke();
  }
}
