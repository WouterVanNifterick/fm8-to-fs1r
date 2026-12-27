import { useEffect, useRef, useState, type ReactNode } from "react";

import { doneOf, type Conversion, type Item } from "./useConversion";

/** What the converter's grades say to somebody who reads one for the first time. */
const GRADES: Readonly<Record<string, string>> = { close: "Close", approximate: "Approximate" };

export function Results({ items, play }: { items: readonly Item[]; play: Conversion["play"] }): ReactNode {
  const [heard, setHeard] = useState<{ id: number; state: "loading" | "playing" } | null>(null);
  const audio = useRef<AudioContext>(null);
  const source = useRef<AudioBufferSourceNode>(null);
  const asked = useRef(0);
  useEffect(() => () => void audio.current?.close(), []);

  const listen = async (item: Item): Promise<void> => {
    const mine = ++asked.current;
    source.current?.stop();
    source.current = null;
    if (heard?.id === item.id) return setHeard(null);
    setHeard({ id: item.id, state: "loading" });
    try {
      audio.current ??= new AudioContext();
      await audio.current.resume();
      const { left, right, rate } = await play(item);
      if (mine !== asked.current) return;
      const buffer = audio.current.createBuffer(2, left.length, rate);
      buffer.copyToChannel(left as Float32Array<ArrayBuffer>, 0);
      buffer.copyToChannel(right as Float32Array<ArrayBuffer>, 1);
      const node = audio.current.createBufferSource();
      node.buffer = buffer;
      node.connect(audio.current.destination);
      node.onended = () => { if (mine === asked.current) setHeard(null); };
      node.start();
      source.current = node;
      setHeard({ id: item.id, state: "playing" });
    } catch {
      if (mine === asked.current) setHeard(null);
    }
  };

  return (
    <ul className="results">
      {items.map((item) => {
        const own = heard?.id === item.id ? heard.state : null;
        return (
          <li key={item.id} className={item.state}>
            <button type="button" className="play" disabled={item.state !== "done"} aria-label={`${own ? "Stop" : "Play"} ${item.name}`} onClick={() => void listen(item)}>
              <svg viewBox="0 0 20 20" className={own === "loading" ? "loading" : ""} aria-hidden="true">{own ? <path d="M5 5h10v10H5z" /> : <path d="M6 3.5v13l10.5-6.5z" />}</svg>
            </button>
            <div className="what">
              <b>{item.state === "done" ? item.made.info.name : item.name}</b>
              <small>{under(item)}</small>
            </div>
            <span className="state">{item.state === "waiting" ? "Waiting" : item.state === "converting" ? `${Math.floor(100 * doneOf(item))}%` : item.state === "done" ? (GRADES[item.made.grade] ?? item.made.grade) : item.reason === "stopped" ? "Stopped" : "Not converted"}</span>
            {item.state === "converting" && <i style={{ width: `${100 * doneOf(item)}%` }} />}
          </li>
        );
      })}
    </ul>
  );
}

function under(item: Item): string {
  if (item.state === "refused") return why(item.reason);
  if (item.state === "done") {
    const differs = [...new Set(item.made.notes.filter(({ weight }) => weight === "major").map(({ item: about }) => about.replace(/^operator ([A-FXZ]) ?(.*)$/, (_, name: string, what: string) => (what ? `${what} of ${name}` : `operator ${name}`))))];
    const by = item.made.info.creators.join(", ");
    return [by, differs.length > 0 ? `different on the FS1R: ${differs.slice(0, 3).join(", ")}${differs.length > 3 ? ` and ${differs.length - 3} more` : ""}` : ""].filter(Boolean).join(" · ");
  }
  return item.path.includes("/") ? item.path.slice(0, item.path.lastIndexOf("/")) : "";
}

/** The converter's reason, in the words of somebody who only dropped a file. */
function why(reason: string): string {
  if (/none of the operators|no operator/.test(reason)) return "No operator of it is heard: it is an effect for outside sound, or silent. There is nothing to convert.";
  if (/^not a Native Instruments|not FM8's|no packed preset|no application chunk/.test(reason)) return "This is not an FM8 preset.";
  return reason === "stopped" ? "Add it again to convert it." : reason.charAt(0).toUpperCase() + reason.slice(1);
}
