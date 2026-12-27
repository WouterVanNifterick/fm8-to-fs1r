// FM8 to FS1R, by Wouter van Nifterick
import { memo, useDeferredValue, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";

import { Thumb } from "./Curves";
import { doneOf, type Item } from "./useConversion";
import { PlayButton, type Player } from "./usePlayer";

/** The FS1R's categories, by the code its display shows. */
const CATEGORIES: Readonly<Record<string, string>> = {
  Pf: "Piano", Cp: "Chromatic", Or: "Organ", Gt: "Guitar", Ba: "Bass", St: "Strings", En: "Ensemble", Br: "Brass", Rd: "Reed", Pi: "Pipe", Ld: "Synth Lead",
  Pd: "Synth Pad", Fx: "Synth FX", Et: "Ethnic", Pc: "Percussive", Se: "Sound FX", Dr: "Drums", Sc: "Synth Comp", Vo: "Vocal", Co: "Combination", Wv: "Wave", Sq: "Sequence",
};
const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export const nameOf = (item: Item): string => item.info?.name ?? item.name;
export const categoryOf = (item: Item): string => (item.info?.category ? (CATEGORIES[item.info.category] ?? "") : "");
export const designerOf = (item: Item): string => item.info?.creators.join(", ") ?? "";
/** dB from FM8: over all the notes that were compared, or over the one that is drawn. */
export const apartOf = ({ distance, look }: Extract<Item, { state: "done" }>["made"]): number => distance ?? look.apart;
export const canShow = (item: Item): boolean => item.info !== null && (item.state !== "refused" || item.reason === "stopped");

const SORTS = {
  name: { title: "Name", by: nameOf },
  category: { title: "Category", by: categoryOf },
  designer: { title: "Designer", by: designerOf },
  match: { title: "Match", by: (item: Item) => (item.state === "done" ? apartOf(item.made).toFixed(2) : item.state === "converting" ? "1000" : item.state === "waiting" ? "1001" : "1002") },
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
  /** Goes to the one before or after in the list as it is sorted and filtered. */
  steps: Ref<(by: number) => void>;
  /** What the list is of. */
  noun: string;
}

export function Results({ items, shown, onShow, player, steps, noun }: ResultsProps): ReactNode {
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

  const list = useRef<HTMLUListElement>(null);
  /** The row it goes to, which is shown and brought into view. */
  const go = (by: number, own = shown): HTMLElement | null => {
    const at = listed.findIndex(({ id }) => id === own);
    for (let i = at < 0 && by < 0 ? listed.length - 1 : at + by; i >= 0 && i < listed.length; i += by) {
      if (!canShow(listed[i]!)) continue;
      onShow(listed[i]!.id);
      const row = list.current!.querySelector<HTMLElement>(`[data-id="${listed[i]!.id}"]`);
      row?.scrollIntoView({ block: "nearest" });
      return row;
    }
    return null;
  };
  useImperativeHandle(steps, () => (by: number) => void go(by));
  const step = (event: KeyboardEvent<HTMLElement>): void => {
    const by = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (by === 0) return;
    event.preventDefault();
    const own = (event.target as HTMLElement).closest<HTMLElement>("[data-id]")?.dataset.id;
    go(by, own === undefined ? shown : Number(own))?.querySelector<HTMLElement>(".what")?.focus({ preventScroll: true });
  };

  return (
    <div className="browser">
      <div className="filters">
        <input type="search" id="search" placeholder={`Search ${items.length} ${noun}${items.length === 1 ? "" : "s"}`} aria-label="Search by name, designer or tag" value={text} onChange={({ target }) => setText(target.value)} />
        <select id="category" aria-label="Category" value={category} onChange={({ target }) => setCategory(target.value)}><option value="">Category</option>{categories.map((one) => <option key={one}>{one}</option>)}</select>
        <select id="designer" aria-label="Designer" value={designer} onChange={({ target }) => setDesigner(target.value)}><option value="">Designer</option>{designers.map((one) => <option key={one}>{one}</option>)}</select>
        <select id="show" aria-label="Show" value={show} onChange={({ target }) => setShow(target.value)}>{Object.keys(SHOWS).map((one) => <option key={one}>{one}</option>)}</select>
        {filtered && <span className="count">{listed.length} of {items.length}</span>}
        {filtered && <button type="button" className="link" onClick={clear}>Clear</button>}
      </div>
      <div className="scroll">
        <div className="heads" role="group" aria-label="Sort by">
          {(Object.keys(SORTS) as Sort[]).map((key) => (
            <button key={key} type="button" className={key} aria-pressed={sort.by === key} onClick={() => setSort({ by: key, down: sort.by === key && !sort.down })}>{SORTS[key].title}{sort.by === key && <svg viewBox="0 0 10 10" role="img" aria-label={sort.down ? "Z to A" : "A to Z"}><path d={sort.down ? "M1 3 5 8l4-5z" : "M1 7 5 2l4 5z"} /></svg>}</button>
          ))}
        </div>
        <ul className="results" ref={list} onKeyDown={step}>
          {listed.map((item) => <Row key={item.id} item={item} shown={item.id === shown} onShow={onShow} player={player} own={player.heard?.id === String(item.id) ? player.heard.state : null} done={doneOf(item)} />)}
        </ul>
        {listed.length === 0 && <p className="empty">Nothing matches. <button type="button" className="link" onClick={clear}>Show all</button></p>}
      </div>
    </div>
  );
}

interface RowProps extends Pick<ResultsProps, "onShow" | "player"> {
  item: Item;
  shown: boolean;
  own: "loading" | "playing" | null;
  done: number;
}

/** Thousands of rows with a few that change: one draws again only for what is its own. */
const Row = memo(function Row({ item, shown, onShow, player, done }: RowProps): ReactNode {
  const ready = item.state === "done";
  return (
    <li className={`${item.state}${shown ? " shown" : ""}`} data-id={item.id}>
      <PlayButton player={player} id={String(item.id)} name={nameOf(item)} fs1={ready ? item.made.fs1 : null} category={item.info?.category ?? null} onStart={() => onShow(item.id)} />
      <button type="button" className="what" disabled={!canShow(item)} aria-current={shown || undefined} onClick={() => onShow(item.id)}>
        <b>{nameOf(item)}</b>
        {item.state === "refused" && item.reason !== "stopped" && <small>{why(item.reason)}</small>}
      </button>
      <span className="category">{categoryOf(item)}</span>
      <span className="designer">{designerOf(item)}</span>
      <span className="state">{ready ? <><Thumb look={item.made.look} />{apartOf(item.made).toFixed(1)} dB</> : item.state === "waiting" ? "Waiting" : item.state === "converting" ? `${Math.floor(100 * done)}%` : item.reason === "stopped" ? "Stopped" : "Not converted"}</span>
      {item.state === "converting" && <i style={{ width: `${100 * done}%` }} />}
    </li>
  );
}, (a, b) => a.item === b.item && a.shown === b.shown && a.own === b.own && a.done === b.done && a.onShow === b.onShow && (b.own === null || a.player === b.player));

/** The converter's reason, in the words of somebody who only dropped a file. */
function why(reason: string): string {
  if (/none of the operators|no operator/.test(reason)) return "An effect for outside sound, or a silent preset.";
  if (/^not a Native Instruments|not FM8's|no packed preset|no application chunk/.test(reason)) return "Not an FM8 preset.";
  return reason.charAt(0).toUpperCase() + reason.slice(1);
}
