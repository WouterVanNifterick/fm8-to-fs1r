// FM8 to FS1R, by Wouter van Nifterick
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { Compared } from "../core/compare";
import { phraseOf } from "../core/phrase";
import { RATE } from "../engine/fs1r";
import { turned, type Knob } from "../engine/knobs";

import type { Player } from "./usePlayer";
import type { Hardware } from "./useUnit";

export interface Playable {
  id: string;
  name: string;
  fs1: Uint8Array;
  category: string | null;
}

export interface Sound {
  /** Whose phrase plays. */
  phrase: string | null;
  toggle(one: Playable): void;
  /** A MIDI message for the patch that is shown. */
  play(message: readonly number[]): void;
  /** The drawn note on FM8 and then on the FS1R, always on the page; or stops it. */
  compare(id: string, sounds: () => Promise<Compared>): void;
  knobs: Readonly<Record<Knob, number>>;
  turn(knob: Knob, value: number): void;
  send(one: Playable): Promise<boolean>;
}

const MIDDLE: Readonly<Record<Knob, number>> = { Attack: 64, Release: 64, Formant: 64, FM: 64 };
const RING_MS = 1500;

/** Plays the shown patch on the hardware FS1R where there is one, and on the page otherwise, and until the FS1R has got the patch. */
export function useSound(player: Player, hardware: Hardware, shown: Playable | null): Sound {
  const [knobs, setKnobs] = useState(MIDDLE);
  const [there, setThere] = useState<string | null>(null);
  const now = useRef({ player, hardware, shown, knobs });
  now.current = { player, hardware, shown, knobs };
  /** Where each key that is down sounds: it is let go there. */
  const held = useRef(new Map<number, "fs1r" | "page">());
  const own = useRef({ id: null as string | null, turn: 0, timers: [] as number[], down: new Set<number>() });

  const send = useCallback(async (one: Playable) => {
    const whole = await now.current.hardware.send(one.id, one.name, one.fs1);
    const { hardware: { unit, change }, shown: still, knobs: at } = now.current;
    // The patch comes with its knobs in the middle; those on the page may not be.
    if (whole && unit && still?.id === one.id) for (const knob of Object.keys(at) as Knob[]) if (at[knob] !== 64) change(turned(knob, at[knob], unit.device));
    return whole;
  }, []);

  const play = useCallback((message: readonly number[]) => {
    const { player: page, hardware: { onUnit, holds, failed, play: playThere }, shown: patch } = now.current;
    const [status = 0, key = 0, velocity = 0] = message;
    const kind = status & 0xf0;
    const on = kind === 0x90 && velocity > 0;
    let where: "fs1r" | "page" = onUnit && (!patch || holds(patch.id)) ? "fs1r" : "page";
    if (on) {
      held.current.set(key, where);
      if (onUnit && where === "page" && patch && !failed(patch.id)) void send(patch);
    } else if (kind === 0x80 || kind === 0x90) {
      where = held.current.get(key) ?? where;
      held.current.delete(key);
    }
    if (kind === 0x80 || kind === 0x90) page.light(key, on);
    if (where === "fs1r") playThere(message);
    else page.play(message);
  }, [send]);

  const stop = useCallback(() => {
    const { current: mine } = own;
    mine.turn++;
    mine.id = null;
    mine.timers.splice(0).forEach(clearTimeout);
    for (const key of mine.down) {
      now.current.hardware.play([0x80, key, 0]);
      now.current.player.light(key, false);
    }
    mine.down.clear();
    setThere(null);
    now.current.player.stop();
  }, []);

  const toggle = useCallback((one: Playable) => {
    const { current: mine } = own;
    const playing = mine.id === one.id || now.current.player.phrase === one.id;
    stop();
    if (playing) return;
    if (!now.current.hardware.onUnit) return now.current.player.start(one.id, one.fs1, one.category);
    const turn = mine.turn;
    mine.id = one.id;
    setThere(one.id);
    void (async () => {
      const ready = now.current.hardware.holds(one.id) || (await send(one));
      if (turn !== mine.turn) return;
      if (!ready) {
        const { failed } = now.current.hardware;
        stop();
        // A port that another program holds: then it sounds here.
        if (failed(one.id)) now.current.player.start(one.id, one.fs1, one.category);
        return;
      }
      const events = phraseOf(one.category);
      for (const { at, bytes } of events) mine.timers.push(window.setTimeout(() => {
        const [status, key] = [bytes[0]!, bytes[1]!];
        const on = (status & 0xf0) === 0x90;
        if (on) mine.down.add(key);
        else mine.down.delete(key);
        now.current.hardware.play(bytes);
        now.current.player.light(key, on);
      }, (1000 * at) / RATE));
      mine.timers.push(window.setTimeout(stop, (1000 * Math.max(...events.map(({ at }) => at))) / RATE + RING_MS));
    })();
  }, [send, stop]);

  const compare = useCallback((id: string, sounds: () => Promise<Compared>) => {
    const on = now.current.player.compares?.id === id;
    stop();
    if (!on) now.current.player.compare(id, sounds());
  }, [stop]);

  const { load } = player;
  const fs1 = shown?.fs1 ?? null;
  const id = shown?.id ?? null;
  useEffect(() => {
    const { compares } = now.current.player;
    if ((own.current.id !== null && own.current.id !== id) || (compares && compares.id !== id)) stop();
    load(fs1);
    setKnobs(MIDDLE);
  }, [id, fs1, load, stop]);

  const turn = useCallback((knob: Knob, value: number) => {
    const { player: page, hardware: { onUnit, holds, unit, change }, shown: patch } = now.current;
    setKnobs((all) => ({ ...all, [knob]: value }));
    page.turn(knob, value);
    if (onUnit && unit && patch && holds(patch.id)) change(turned(knob, value, unit.device));
  }, []);

  const phrase = there ?? player.phrase;
  return useMemo(() => ({ phrase, toggle, play, compare, knobs, turn, send }), [phrase, toggle, play, compare, knobs, turn, send]);
}
