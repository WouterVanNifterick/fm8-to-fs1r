// FM8 to FS1R, by Wouter van Nifterick
/** Both sounds in one drawing: FM8 as the orange ground, the FS1R as the green line over it. */
import { useEffect, useRef, useState, type ReactNode } from "react";

import { HELD, SECONDS, type Look, type View } from "../core/view";

const [WIDE, HIGH] = [400, 200];
const FLOOR = 60;
const lineOf = (values: readonly number[], top = 3): string => values.map((db, i) => `${i === 0 ? "M" : "L"}${((WIDE * i) / (values.length - 1)).toFixed(1)} ${((HIGH * (top - Math.max(-FLOOR, db))) / (FLOOR + top)).toFixed(1)}`).join("");
const groundOf = (values: readonly number[]): string => `${lineOf(values)}L${WIDE} ${HIGH}L0 ${HIGH}Z`;

const hzAt = (share: number): number => 50 * 2 ** ((share * 98) / 12);
const shareOf = (hz: number): number => (12 * Math.log2(hz / 50)) / 98;
const hzText = (hz: number): string => (hz < 1000 ? `${Math.round(hz)} Hz` : `${(hz / 1000).toFixed(hz < 10000 ? 1 : 0)} kHz`);
const dbText = (db: number | undefined): string => (db === undefined ? "" : db <= -FLOOR ? "silent" : `${db.toFixed(0)} dB`);

interface PlotProps {
  label: string;
  fm8: readonly number[];
  fs1r: readonly number[] | null;
  marks: readonly { at: number; text: string }[];
  where: (share: number) => string;
}

function Plot({ label, fm8, fs1r, marks, where }: PlotProps): ReactNode {
  const [at, setAt] = useState<number | null>(null);
  const point = at === null ? 0 : Math.round(at * (fm8.length - 1));
  return (
    <div className="plot" onPointerMove={(event) => { const box = event.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(1, (event.clientX - box.left) / box.width))); }} onPointerLeave={() => setAt(null)}>
      <svg viewBox={`0 0 ${WIDE} ${HIGH}`} preserveAspectRatio="none" role="img" aria-label={label}>
        {[-15, -30, -45].map((db) => <path key={db} className="grid" d={`M0 ${(HIGH * (3 - db)) / 63}H${WIDE}`} />)}
        {marks.map((mark) => <path key={mark.text} className="grid" d={`M${WIDE * mark.at} 0V${HIGH}`} />)}
        <path className="before" d={groundOf(fm8)} />
        <path className="before-line" d={lineOf(fm8)} />
        {fs1r && <path className="after-line" d={lineOf(fs1r)} />}
        {at !== null && <path className="cursor" d={`M${(WIDE * point) / (fm8.length - 1)} 0V${HIGH}`} />}
      </svg>
      {marks.map((mark) => <span key={mark.text} style={{ left: `${100 * mark.at}%` }}>{mark.text}</span>)}
      {at !== null && <output className={at > 0.5 ? "left" : ""}><b>{where(point / (fm8.length - 1))}</b> <i className="fm8-ink">FM8 {dbText(fm8[point])}</i>{fs1r && <i className="fs1r-ink">FS1R {dbText(fs1r[point])}</i>}</output>}
    </div>
  );
}

export const Spectrum = ({ curves: { fm8, fs1r } }: Pick<View, "curves">): ReactNode => (
  <Plot label="Level by frequency, FM8 and FS1R" fm8={fm8.bands} fs1r={fs1r?.bands ?? null} where={(share) => hzText(hzAt(share))} marks={[100, 1000, 10000].map((hz) => ({ at: shareOf(hz), text: hz < 1000 ? `${hz} Hz` : `${hz / 1000}k` }))} />
);
export const Loudness = ({ curves: { fm8, fs1r } }: Pick<View, "curves">): ReactNode => (
  <Plot label="Level over time, FM8 and FS1R" fm8={fm8.time} fs1r={fs1r?.time.slice(0, fm8.time.length) ?? null} where={(share) => `${(share * SECONDS).toFixed(2)} s`} marks={[{ at: 1 / SECONDS, text: "1 s" }, { at: HELD / SECONDS, text: "key up" }]} />
);

/** Where and when one has more than the other: time from left to right, low to high from the bottom up. */
export function Difference({ spectra: { fm8, fs1r }, offset }: Pick<View, "spectra" | "offset">): ReactNode {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const own = canvas.current!;
    const g = own.getContext("2d")!;
    const bands = fm8[0]!.length;
    own.width = fm8.length;
    own.height = bands;
    if (!fs1r) return;
    const image = g.createImageData(own.width, bands);
    const db = (value: number): number => (value / 255 - 1) * 54;
    const near = (row: readonly number[], band: number): number => (row[Math.max(0, band - 1)]! + row[band]! + row[Math.min(bands - 1, band + 1)]!) / 3;
    fm8.forEach((row, x) => {
      for (let band = 0; band < bands; band++) {
        const [a, b] = [db(near(row, band)), Math.max(-54, db(near(fs1r[x]!, band)) + offset)];
        const by = Math.max(a, b) < -50 ? 0 : a - b;
        const at = 4 * ((bands - 1 - band) * own.width + x);
        image.data.set([...(by > 0 ? [255, 166, 72] : [122, 240, 170]), Math.round(255 * Math.min(1, Math.max(0, Math.abs(by) - 2) / 20))], at);
      }
    });
    g.putImageData(image, 0, 0);
  }, [fm8, fs1r, offset]);
  return (
    <div className="plot">
      <canvas ref={canvas} role="img" aria-label="Where FM8 or the FS1R has more, over time and frequency" />
      <span style={{ left: `${(100 * HELD) / SECONDS}%` }}>key up</span>
    </div>
  );
}

/** An operator's envelope on both. */
export function Envelope({ fm8, fs1r }: { fm8: readonly number[]; fs1r: readonly (readonly number[])[] }): ReactNode {
  const line = (values: readonly number[]): string => values.map((level, i) => `${i === 0 ? "M" : "L"}${((120 * i) / (values.length - 1)).toFixed(1)} ${(52 - level / 2).toFixed(1)}`).join("");
  return (
    <svg viewBox="0 0 120 54" preserveAspectRatio="none" aria-hidden="true">
      <path className="grid" d={`M${(120 * HELD) / SECONDS} 0V54`} />
      {fm8.length > 0 && <><path className="before" d={`${line(fm8)}L120 54L0 54Z`} /><path className="before-line" d={line(fm8)} /></>}
      {fs1r.map((values, i) => <path key={i} className="after-line" d={line(values)} />)}
    </svg>
  );
}

/** The two spectra as small as a row of the list. */
export const Thumb = ({ look }: { look: Look }): ReactNode => (
  <svg className="thumb" viewBox={`0 0 ${WIDE} ${HIGH}`} preserveAspectRatio="none" aria-hidden="true">
    <path className="before" d={groundOf(look.fm8)} />
    <path className="after-line" d={lineOf(look.fs1r)} />
  </svg>
);
