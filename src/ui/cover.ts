/** A pack's cover. A browser of patches may show the whole square or a 16:9 strip across its middle: the words are in the strip. */

import { CONVERTED_BY } from "../core/pack";

import { drawRings } from "./rings";

const SIZE = 1000;
const STRIP = (SIZE * 9) / 16;

export async function drawCover(count: number, title: string): Promise<Uint8Array | null> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.fillStyle = "#ff5a3c";
  g.fillRect(0, 0, SIZE, SIZE);
  drawRings(g, SIZE * 0.74, SIZE / 2, 40, 720, 44, 0.45, { done: "#ffffff", rest: "#1d0d10" });
  const [left, top] = [48, (SIZE - STRIP) / 2];
  const width = 560;
  g.fillStyle = "#1d0d10";
  g.fillRect(0, top + 40, width + left * 2, STRIP - 80);
  g.textBaseline = "alphabetic";
  g.fillStyle = "#ffffff";
  const font = (weight: number, size: number): string => `${weight} ${size}px "Archivo Variable", "Segoe UI", sans-serif`;
  // The title as large as fits on three lines.
  let size = 104;
  let lines: string[] = [];
  for (; size > 40; size -= 6) {
    g.font = font(800, size);
    lines = [];
    for (const word of title.split(/\s+/)) {
      const longer = lines.length > 0 ? `${lines[lines.length - 1]} ${word}` : word;
      if (lines.length > 0 && g.measureText(longer).width <= width) lines[lines.length - 1] = longer;
      else lines.push(word);
    }
    if (lines.length <= 3 && lines.every((line) => g.measureText(line).width <= width)) break;
  }
  lines.slice(0, 3).forEach((line, i) => g.fillText(line, left, top + 40 + 54 + size * (0.75 + i * 1.02), width));
  g.font = font(600, 38);
  g.fillText(`${count.toLocaleString("en-US")} FM8 ${count === 1 ? "sound" : "sounds"} for the FS1R`, left, top + STRIP - 138, width);
  g.font = font(500, 31);
  g.fillText(`Converted by ${CONVERTED_BY}`, left, top + STRIP - 88, width);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
}
