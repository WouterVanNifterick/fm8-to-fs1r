// FM8 to FS1R, by Wouter van Nifterick
import type { ReactNode } from "react";

import { doneOf, type Item } from "./useConversion";

/** Up to here every preset has a cell of its own. */
const CELLS = 48;

/** How the conversion goes: FM8's blue becomes the FS1R's green. */
export function Progress({ items, share, says, left, children }: { items: readonly Item[]; share: number; says: string; left: ReactNode; children: ReactNode }): ReactNode {
  const count = (state: Item["state"]): number => items.filter((item) => item.state === state).length;
  const busy = items.some(({ state }) => state === "waiting" || state === "converting" || state === "refused");
  return (
    <section className="progress" aria-label="Conversion">
      <p role="status"><b>{says}</b>{left && <span>{left}</span>}</p>
      <div className="acting">{children}</div>
      {busy && (
        <div className={`bar${items.length <= CELLS ? " cells" : ""}`} role="progressbar" aria-label="Converted" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.floor(100 * share)}>
          {items.length <= CELLS
            ? items.map((item) => <i key={item.id} className={item.state} title={item.info?.name ?? item.name}>{item.state === "converting" && <u style={{ width: `${100 * doneOf(item)}%` }} />}</i>)
            : <>
              <i className="done" style={{ width: `${(100 * count("done")) / items.length}%` }} />
              <i className="refused" style={{ width: `${(100 * count("refused")) / items.length}%` }} />
              <i className="under" style={{ width: `${(100 * items.reduce((sum, item) => sum + (item.state === "converting" ? doneOf(item) : 0), 0)) / items.length}%` }} />
            </>}
        </div>
      )}
    </section>
  );
}
