import type { ReactNode } from "react";

import { doneOf, type Item } from "./useConversion";
import { PlayButton, type Player } from "./usePlayer";

/** What the converter's grades say to somebody who reads one for the first time. */
const GRADES: Readonly<Record<string, string>> = { close: "Close", approximate: "Approximate" };

export function Results({ items, shown, onShow, player }: { items: readonly Item[]; shown: number | null; onShow(id: number): void; player: Player }): ReactNode {
  return (
    <ul className="results">
      {items.map((item) => (
        <li key={item.id} className={`${item.state}${item.id === shown ? " shown" : ""}`}>
          <PlayButton player={player} id={String(item.id)} name={item.name} fs1={item.state === "done" ? item.made.fs1 : null} category={item.state === "done" ? item.made.info.category : null} onStart={() => onShow(item.id)} />
          <button type="button" className="what" disabled={item.state !== "done"} onClick={() => onShow(item.id)}>
            <b>{item.state === "done" ? item.made.info.name : item.name}</b>
            <small>{under(item)}</small>
          </button>
          <span className="state">{item.state === "waiting" ? "Waiting" : item.state === "converting" ? `${Math.floor(100 * doneOf(item))}%` : item.state === "done" ? (GRADES[item.made.grade] ?? item.made.grade) : item.reason === "stopped" ? "Stopped" : "Not converted"}</span>
          {item.state === "converting" && <i style={{ width: `${100 * doneOf(item)}%` }} />}
        </li>
      ))}
    </ul>
  );
}

function under(item: Item): string {
  if (item.state === "refused") return why(item.reason);
  if (item.state === "done") {
    const differs = [...new Set(item.made.notes.filter(({ weight }) => weight === "major").map(({ item: about }) => about.replace(/^operator ([A-FXZ]) ?(.*)$/, (_, name: string, what: string) => (what ? `${what} of ${name}` : `operator ${name}`))))];
    const by = item.made.info.creators.join(", ");
    return [by, differs.length > 0 ? `differs in ${differs.slice(0, 3).join(", ")}${differs.length > 3 ? ` and ${differs.length - 3} more` : ""}` : ""].filter(Boolean).join(" · ");
  }
  return item.path.includes("/") ? item.path.slice(0, item.path.lastIndexOf("/")) : "";
}

/** The converter's reason, in the words of somebody who only dropped a file. */
function why(reason: string): string {
  if (/none of the operators|no operator/.test(reason)) return "An effect for outside sound, or a silent preset.";
  if (/^not a Native Instruments|not FM8's|no packed preset|no application chunk/.test(reason)) return "Not an FM8 preset.";
  return reason === "stopped" ? "Add it again to convert it." : reason.charAt(0).toUpperCase() + reason.slice(1);
}
