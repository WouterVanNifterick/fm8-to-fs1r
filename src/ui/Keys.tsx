// FM8 to FS1R, by Wouter van Nifterick
import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";

import type { Player } from "./usePlayer";

/** The keys of a computer keyboard as a piano has them, from C, by where they are and not by what is on them. */
const TYPED = ["KeyA", "KeyW", "KeyS", "KeyE", "KeyD", "KeyF", "KeyT", "KeyG", "KeyY", "KeyH", "KeyU", "KeyJ", "KeyK", "KeyO", "KeyL"];
const isBlack = (key: number): boolean => [1, 3, 6, 8, 10].includes(key % 12);
/** The least a white key is wide. */
const KEY_WIDTH = 23;

export const isTyping = (target: EventTarget | null): boolean => target instanceof HTMLElement && (target.closest("dialog, select, textarea, [contenteditable]") !== null || (target instanceof HTMLInputElement && !["radio", "checkbox"].includes(target.type)));

interface KeysProps {
  /** Plays a message; null while there is nothing to play. */
  play: ((message: readonly number[]) => void) | null;
  listen: Player["listen"];
}

/** A keyboard for the mouse, a finger or the computer's own keys. It shows what a phrase or a MIDI keyboard plays as well. */
export function Keys({ play, listen }: KeysProps): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const [octaves, setOctaves] = useState(4);
  /** Semitones it stands from where it starts out. */
  const [shift, setShift] = useState(0);
  const [typedFrom, setTypedFrom] = useState(60);
  /** What holds each key down: a pointer or a key of the computer. */
  const held = useRef(new Map<number | string, number>());
  const now = useRef(play);
  now.current = play;

  const from = shift + (octaves < 3 ? 48 : octaves < 5 ? 36 : 24);
  const last = from + 12 * octaves;
  const lit = useRef(new Set<number>());
  const range = useRef({ from, last });
  range.current = { from, last };
  const back = useRef(0);
  const show = useCallback((key: number, on: boolean) => {
    clearTimeout(back.current);
    if (on) lit.current.add(key);
    else lit.current.delete(key);
    box.current?.querySelector(`[data-key="${key}"]`)?.classList.toggle("down", on);
    if (lit.current.size === 0) back.current = window.setTimeout(() => setShift(0), 4000);
    // A larger keyboard reaches further than this one: it moves along.
    const { from: low, last: high } = range.current;
    if (on && (key < low || key > high)) setShift((by) => by + 12 * (key < low ? Math.floor((key - low) / 12) : Math.ceil((key - high) / 12)));
  }, []);
  useEffect(() => { for (const key of lit.current) box.current!.querySelector(`[data-key="${key}"]`)?.classList.add("down"); }, [from, last]);
  const up = useCallback((by: number | string) => {
    const key = held.current.get(by);
    if (key === undefined) return;
    held.current.delete(by);
    if ([...held.current.values()].includes(key)) return;
    now.current?.([0x80, key, 0]);
  }, []);
  const down = useCallback((by: number | string, key: number, velocity: number) => {
    if (held.current.get(by) === key) return;
    up(by);
    if (!now.current) return;
    held.current.set(by, key);
    now.current([0x90, key, velocity]);
  }, [up]);

  useEffect(() => listen((message) => { if ("key" in message) show(message.key, message.on); }), [listen, show]);
  useEffect(() => {
    const sizes = new ResizeObserver(([entry]) => setOctaves(Math.max(1, Math.min(6, Math.floor((entry!.contentRect.width / KEY_WIDTH - 1) / 7)))));
    sizes.observe(box.current!);
    return () => sizes.disconnect();
  }, []);
  useEffect(() => {
    const press = (event: KeyboardEvent): void => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      if (event.code === "KeyZ" || event.code === "KeyX") return setTypedFrom((from) => Math.max(24, Math.min(96, from + (event.code === "KeyX" ? 12 : -12))));
      const at = TYPED.indexOf(event.code);
      if (at >= 0) down(event.code, typedFrom + at, 100);
    };
    const release = ({ code }: KeyboardEvent): void => up(code);
    const all = (): void => { for (const by of [...held.current.keys()]) up(by); };
    addEventListener("keydown", press);
    addEventListener("keyup", release);
    addEventListener("blur", all);
    return () => {
      removeEventListener("keydown", press);
      removeEventListener("keyup", release);
      removeEventListener("blur", all);
    };
  }, [down, up, typedFrom]);

  const at = (event: PointerEvent): void => {
    const key = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-key]");
    if (!key) return up(event.pointerId);
    const { top, height } = key.getBoundingClientRect();
    // Nearer the front is harder.
    down(event.pointerId, Number(key.dataset.key), Math.round(40 + 87 * Math.min(1, (event.clientY - top) / height)));
  };
  const whites = 7 * octaves + 1;
  let white = 0;
  return (
    <div
      className={play ? "keys" : "keys off"} ref={box} role="group" aria-label="Keyboard"
      onPointerDown={(event) => { event.preventDefault(); (event.target as HTMLElement).releasePointerCapture?.(event.pointerId); at(event); }}
      onPointerMove={(event) => { if (held.current.has(event.pointerId) || event.buttons === 1) at(event); }}
      onPointerUp={({ pointerId }) => up(pointerId)} onPointerCancel={({ pointerId }) => up(pointerId)} onPointerLeave={({ pointerId }) => up(pointerId)}
    >
      {Array.from({ length: 12 * octaves + 1 }, (_, i) => {
        const key = from + i;
        const black = isBlack(key);
        const left = black ? white - 0.31 : white++;
        const letter = TYPED[key - typedFrom]?.slice(3);
        return <i key={key} data-key={key} className={black ? "black" : ""} style={{ left: `${(100 * left) / whites}%`, width: `${(100 * (black ? 0.62 : 1)) / whites}%` }}>{letter ?? (key % 12 === 0 ? <small>C{key / 12 - 1}</small> : "")}</i>;
      })}
    </div>
  );
}
