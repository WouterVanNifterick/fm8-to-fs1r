// FM8 to FS1R, by Wouter van Nifterick
/** A pack's cover. A browser of patches may show the whole square or a 16:9 strip across its middle: the words are in the strip. */

import { CONVERTED_BY } from "../core/pack";
import type { Ridges } from "../core/view";

const SIZE = 1000;
const STRIP = (SIZE * 9) / 16;

export function coverOf(rows: Ridges) {
  return async (count: number, title: string): Promise<Uint8Array | null> => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    const g = canvas.getContext("2d");
    if (!g) return null;
    await document.fonts.load('700 100px "Saira Variable"');
    const ground = g.createLinearGradient(0, 0, 0, SIZE);
    ground.addColorStop(0, "#3a4142");
    ground.addColorStop(1, "#15191a");
    g.fillStyle = ground;
    g.fillRect(0, 0, SIZE, SIZE);
    const across = g.createLinearGradient(0, 0, SIZE, 0);
    across.addColorStop(0, "#3f97e0");
    across.addColorStop(0.55, "#a9dcf2");
    across.addColorStop(1, "#8ff0b4");
    g.lineJoin = "round";
    // The first sound's spectrum, moment behind moment, over the whole square.
    for (let i = rows.length - 1; i >= 0; i--) {
      const back = i / (rows.length - 1);
      const y = 985 - 700 * back;
      const line = new Path2D();
      rows[i]!.forEach((value, k, row) => line.lineTo(-10 + (1020 * k) / (row.length - 1), y - (value / 255) ** 1.3 * 260));
      const body = new Path2D(line);
      body.lineTo(1010, y + 40);
      body.lineTo(-10, y + 40);
      g.fillStyle = "#1a1f20";
      g.fill(body);
      g.strokeStyle = across;
      g.globalAlpha = 1 - 0.6 * back;
      g.lineWidth = 3.4;
      g.stroke(line);
      g.globalAlpha = 1;
    }
    const [left, top, width] = [56, (SIZE - STRIP) / 2, SIZE - 112];
    const shade = g.createLinearGradient(0, top - 60, 0, top + STRIP);
    shade.addColorStop(0, "#15191a00");
    shade.addColorStop(0.18, "#15191aee");
    shade.addColorStop(0.72, "#15191aee");
    shade.addColorStop(1, "#15191a00");
    g.fillStyle = shade;
    g.fillRect(0, top - 60, SIZE, STRIP + 60);
    const font = (weight: number, size: number): string => `${weight} ${size}px "Saira Variable", "Segoe UI", sans-serif`;
    // The title as large as fits on two lines.
    let size = 132;
    let lines: string[] = [];
    for (; size > 48; size -= 6) {
      g.font = font(700, size);
      lines = [];
      for (const word of title.split(/\s+/)) {
        const longer = lines.length > 0 ? `${lines[lines.length - 1]} ${word}` : word;
        if (lines.length > 0 && g.measureText(longer).width <= width) lines[lines.length - 1] = longer;
        else lines.push(word);
      }
      if (lines.length <= 2 && lines.every((line) => g.measureText(line).width <= width)) break;
    }
    g.fillStyle = "#ffffff";
    lines.slice(0, 2).forEach((line, i) => g.fillText(line, left, top + 50 + size * (0.8 + i), width));
    const under = top + 50 + size * Math.min(2, lines.length) + 56;
    g.fillStyle = "#8ff0b4";
    g.font = font(600, 46);
    g.fillText(`${count.toLocaleString("en-US")} FM8 ${count === 1 ? "sound" : "sounds"} for the FS1R`, left, under, width);
    g.fillStyle = "#d5dfde";
    g.font = font(500, 36);
    g.fillText(`Converted by ${CONVERTED_BY}`, left, under + 58, width);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  };
}
