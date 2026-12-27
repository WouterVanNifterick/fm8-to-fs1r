// FM8 to FS1R, by Wouter van Nifterick
import { memo, useDeferredValue, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";

import { doneOf, type Item } from "./useConversion";
import { PlayButton, type Player } from "./usePlayer";

/** What the converter's grades say to somebody who reads one for the first time. */
const GRADES: Readonly<Record<string, string>> = { close: "Close", approximate: "Approximate" };
/** The FS1R's categories, by the code its display shows. */
const CATEGORIES: Readonly<Record<string, string>> = {
  Pf: "Piano", Cp: "Chromatic", Or: "Organ", Gt: "Guitar", Ba: "Bass", St: "Strings", En: "Ensemble", Br: "Brass", Rd: "Reed", Pi: "Pipe", Ld: "Synth Lead",
  Pd: "Synth Pad", Fx: "Synth FX", Et: "Ethnic", Pc: "Percussive", Se: "Sound FX", Dr: "Drums", Sc: "Synth Comp", Vo: "Vocal", Co: "Combination", Wv: "Wave", Sq: "Sequence",
};
const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export const nameOf = (item: Item): string => item.info?.name ?? item.name;
const categoryOf = (item: Item): string => (item.info?.category ? (CATEGORIES[item.info.category] ?? "") : "");
const designerOf = (item: Item): string => item.info?.creators.join(", ") ?? "";
export const canShow = (item: Item): boolean => item.info !== null && (item.state !== "refused" || item.reason === "stopped");

const SORTS = {
  name: { title: "Name", by: nameOf },
  category: { title: "Category", by: categoryOf },
  designer: { title: "Designer", by: designerOf },
  match: { title: "Match", by: (item: Item) => (item.state === "done" ? (item.made.grade === "close" ? "0" : "1") : item.state === "converting" ? "2" : item.state === "waiting" ? "3" : "4") },
} as const;
type Sort = keyof typeof SORTS;
const SHOWS: Readonly<Record<string, (item: Item) => boolean>> = {
  "All presets": () => true,
  Converted: (item) => item.state === "done",
  Close: (item) => item.state === "done" && item.made.grade === "close",
  Approximate: (item) => item.state === "done" && item.made.grade !== "close",
  "To do": (item) => item.state === "waiting" || item.state === "converting",
  "Not converted": (item) => item.state === "refused",
};

export interface ResultsProps {
  items: readonly Item[];
  shown: number | null;
  onShow(id: number): void;
  player: Player;
  /** Sends one to the hardware, where there is one. */
  onSend: ((item: Item) => void) | null;
}

export function Results({ items, shown, onShow, player, onSend }: ResultsProps): ReactNode {
  const [text, setText] = useState("");
  const [category, setCategory] = useState("");
  const [designer, setDesigner] = useState("");
  const [show, setShow] = useState("All presets");
  const [sort, setSort] = useState<{ by: Sort; down: boolean }>({ by: "name", down: false });
  const words = useDeferredValue(text).toLowerCase().split(/\s+/).filter(Boolean);
  const choices = (of: (item: Item) => string[]): string[] => [...new Set(items.flatMap(of))].filter(Boolean).sort(natural.compare);
  const categories = useMemo(() => choices((item) => [categoryOf(item)]), [items]);
  const designers = useMemo(() => choices((item) => item.info?.creators ?? []), [items]);
  const wanted = words.join(" ");
  const listed = useMemo(() => {
    const { by } = SORTS[sort.by];
    return items
      .filter((item) => (!category || categoryOf(item) === category) && (!designer || (item.info?.creators.includes(designer) ?? false)) && SHOWS[show]!(item))
      .filter((item) => {
        if (words.length === 0) return true;
        const all = [nameOf(item), designerOf(item), categoryOf(item), item.path, ...(item.info?.tags ?? [])].join(" ").toLowerCase();
        return words.every((word) => all.includes(word));
      })
      .sort((a, b) => {
        const [x, y] = [by(a), by(b)];
        // What has none comes last either way.
        if (!x || !y) return x ? -1 : y ? 1 : natural.compare(nameOf(a), nameOf(b));
        return (sort.down ? -1 : 1) * natural.compare(x, y) || natural.compare(nameOf(a), nameOf(b)) || a.id - b.id;
      });
  }, [items, wanted, category, designer, show, sort]);
  const filtered = wanted !== "" || category !== "" || designer !== "" || show !== "All presets";
  const clear = (): void => { setText(""); setCategory(""); setDesigner(""); setShow("All presets"); };

  const step = (event: KeyboardEvent<HTMLElement>): void => {
    const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (by === 0) return;
    event.preventDefault();
    const own = Number((event.target as HTMLElement).closest<HTMLElement>("[data-id]")?.dataset.id ?? shown);
    const at = listed.findIndex(({ id }) => id === own);
    for (let i = at + by; i >= 0 && i < listed.length; i += by) {
      if (!canShow(listed[i]!)) continue;
      onShow(listed[i]!.id);
      event.currentTarget.querySelector<HTMLElement>(`[data-id="${listed[i]!.id}"] .what`)?.focus();
      return;
    }
  };

  return (
    <div className="browser">
      <div className="filters">
        <input type="search" id="search" placeholder="Search" aria-label="Search by name, designer or tag" value={text} onChange={({ target }) => setText(target.value)} />
        <select id="category" aria-label="Category" value={category} onChange={({ target }) => setCategory(target.value)}><option value="">All categories</option>{categories.map((one) => <option key={one}>{one}</option>)}</select>
        <select id="designer" aria-label="Designer" value={designer} onChange={({ target }) => setDesigner(target.value)}><option value="">All designers</option>{designers.map((one) => <option key={one}>{one}</option>)}</select>
        <select id="show" aria-label="Show" value={show} onChange={({ target }) => setShow(target.value)}>{Object.keys(SHOWS).map((one) => <option key={one}>{one}</option>)}</select>
        <span className="count">{filtered ? `${listed.length} of ${items.length}` : `${items.length} ${items.length === 1 ? "preset" : "presets"}`}</span>
        {filtered && <button type="button" className="link" onClick={clear}>Clear</button>}
      </div>
      <div className="heads" role="group" aria-label="Sort by">
        {(Object.keys(SORTS) as Sort[]).map((key) => (
          <button key={key} type="button" className={key} aria-pressed={sort.by === key} onClick={() => setSort({ by: key, down: sort.by === key && !sort.down })}>{SORTS[key].title}{sort.by === key && <svg viewBox="0 0 10 10" role="img" aria-label={sort.down ? "Z to A" : "A to Z"}><path d={sort.down ? "M1 3 5 8l4-5z" : "M1 7 5 2l4 5z"} /></svg>}</button>
        ))}
      </div>
      <ul className="results" onKeyDown={step}>
        {listed.map((item) => <Row key={item.id} item={item} shown={item.id === shown} onShow={onShow} player={player} own={player.heard?.id === String(item.id) ? player.heard.state : null} done={doneOf(item)} onSend={onSend} />)}
      </ul>
      {listed.length === 0 && <p className="empty">Nothing matches. <button type="button" className="link" onClick={clear}>Show all</button></p>}
    </div>
  );
}

interface RowProps extends Pick<ResultsProps, "onShow" | "player" | "onSend"> {
  item: Item;
  shown: boolean;
  own: "loading" | "playing" | null;
  done: number;
}

/** Thousands of rows with a few that change: one draws again only for what is its own. */
const Row = memo(function Row({ item, shown, onShow, player, done, onSend }: RowProps): ReactNode {
  const ready = item.state === "done";
  return (
    <li className={`${item.state}${shown ? " shown" : ""}`} data-id={item.id}>
      <PlayButton player={player} id={String(item.id)} name={nameOf(item)} fs1={ready ? item.made.fs1 : null} category={item.info?.category ?? null} onStart={() => onShow(item.id)} />
      <button type="button" className="what" disabled={!canShow(item)} aria-current={shown || undefined} onClick={() => onShow(item.id)}>
        <b>{nameOf(item)}</b>
        <small>{under(item)}</small>
      </button>
      <span className="category">{categoryOf(item)}</span>
      <span className="designer">{designerOf(item)}</span>
      <span className="state">{item.state === "waiting" ? "Waiting" : item.state === "converting" ? `${Math.floor(100 * done)}%` : ready ? (GRADES[item.made.grade] ?? item.made.grade) : item.reason === "stopped" ? "Stopped" : "Not converted"}</span>
      {onSend && <button type="button" className="key send" disabled={!ready} aria-label={`Send ${nameOf(item)} to the FS1R`} onClick={() => onSend(item)}>Send</button>}
      {item.state === "converting" && <i style={{ width: `${100 * done}%` }} />}
    </li>
  );
}, (a, b) => a.item === b.item && a.shown === b.shown && a.own === b.own && a.done === b.done && a.onShow === b.onShow && a.onSend === b.onSend && (b.own === null || a.player === b.player));

function under(item: Item): string {
  if (item.state === "refused" && item.reason !== "stopped") return why(item.reason);
  if (item.state === "done") {
    const differs = [...new Set(item.made.notes.filter(({ weight }) => weight === "major").map(({ item: about }) => about.replace(/^operator ([A-FXZ]) ?(.*)$/, (_, name: string, what: string) => (what ? `${what} of ${name}` : `operator ${name}`))))];
    if (differs.length > 0) return `Differs in ${differs.slice(0, 3).join(", ")}${differs.length > 3 ? ` and ${differs.length - 3} more` : ""}`;
  }
  if (item.info) return item.info.tags.map((tag) => tag.replace(/^\w+:/, "")).join(", ");
  return item.path.includes("/") ? item.path.slice(0, item.path.lastIndexOf("/")) : "";
}

/** The converter's reason, in the words of somebody who only dropped a file. */
function why(reason: string): string {
  if (/none of the operators|no operator/.test(reason)) return "An effect for outside sound, or a silent preset.";
  if (/^not a Native Instruments|not FM8's|no packed preset|no application chunk/.test(reason)) return "Not an FM8 preset.";
  return reason.charAt(0).toUpperCase() + reason.slice(1);
}
