// FM8 to FS1R, by Wouter van Nifterick
/** The FS1R engine on the browser's audio thread. */

import { Fs1r, type PlayedEvent } from "./fs1r";

export type ToWorklet =
  | { load: Uint8Array | null }
  /** A MIDI message, SysEx too. */
  | { play: readonly number[] }
  /** Notes to play by themselves, null to stop them. */
  | { phrase: { events: readonly PlayedEvent[]; id: number } | null };
export type FromWorklet =
  | { ready: true }
  /** A key of a phrase that went down or up. */
  | { key: number; on: boolean }
  /** Of each operator in dB, by part, voiced and unvoiced. Null once all is quiet. */
  | { levels: Float32Array | null }
  | { ended: number };

declare const sampleRate: number;
declare const registerProcessor: (name: string, processor: unknown) => void;
declare class AudioWorkletProcessor { readonly port: MessagePort; }

const SILENT = 1e-5;
/** So long it plays on into nothing before it rests, and so long a phrase rings before it is called over. */
const REST_SECONDS = 1;
const RING_SECONDS = 1.5;
const FADE = 256;

class Live extends AudioWorkletProcessor {
  private engine: Fs1r | null = null;
  private loaded = false;
  private next: { fs1: Uint8Array | null } | null = null;
  private fade = 0;
  /** What came while the last patch still faded. */
  private after: (readonly number[])[] = [];
  private readonly held = new Set<number>();
  private phrase: { events: PlayedEvent[]; id: number; at: number } | null = null;
  private quiet = Infinity;
  private since = 0;
  private meters = 0;

  constructor({ processorOptions: { wasm } }: { processorOptions: { wasm: ArrayBuffer } }) {
    super();
    this.port.onmessage = ({ data }: MessageEvent<ToWorklet>) => this.take(data);
    void WebAssembly.compile(wasm).then((module) => Fs1r.from(module)).then((engine) => {
      this.engine = engine;
      this.tell({ ready: true });
    });
  }

  private tell(message: FromWorklet): void { this.port.postMessage(message); }

  private take(message: ToWorklet): void {
    if ("load" in message) {
      this.stopPhrase();
      this.held.clear();
      this.next = { fs1: message.load };
      this.fade = this.quiet < Infinity ? FADE : 0;
    } else if ("phrase" in message) {
      this.stopPhrase();
      if (message.phrase) this.phrase = { events: [...message.phrase.events].sort((a, b) => a.at - b.at), id: message.phrase.id, at: 0 };
      this.since = 0;
    } else if (this.next) this.after.push(message.play);
    else this.midi(message.play);
  }

  private stopPhrase(): void {
    if (!this.phrase) return;
    const { id } = this.phrase;
    this.phrase = null;
    for (const key of [...this.held]) this.note(key, false);
    this.tell({ ended: id });
  }
  /** Of a phrase. */
  private note(key: number, on: boolean, velocity = 0): void {
    if (on) this.held.add(key);
    else this.held.delete(key);
    if (this.loaded && !this.next) this.midi([on ? 0x90 : 0x80, key, velocity]);
    this.tell({ key, on });
  }

  private midi(bytes: readonly number[]): void {
    if (!this.engine || !this.loaded) return;
    this.engine.send(bytes);
    this.quiet = 0;
  }

  process(_: unknown, [output]: Float32Array[][]): boolean {
    const [left, right] = [output![0]!, output![1] ?? output![0]!];
    if (!this.engine) return true;
    if (this.next && this.fade <= 0) {
      const { fs1 } = this.next;
      this.next = null;
      this.loaded = fs1 !== null;
      if (fs1) this.engine.load(fs1);
      this.quiet = Infinity;
      this.tell({ levels: null });
      for (const bytes of this.after.splice(0)) this.midi(bytes);
    }
    if (!this.loaded || (this.quiet === Infinity && !this.phrase)) return true;
    let at = 0;
    while (at < left.length) {
      let to = left.length;
      const { phrase } = this;
      if (phrase && !this.next) {
        while (phrase.events[0] && phrase.events[0].at <= phrase.at) {
          const { bytes: [status, key, velocity] } = phrase.events.shift()!;
          this.note(key!, (status! & 0xf0) === 0x90, velocity);
        }
        if (phrase.events[0]) to = Math.min(to, at + phrase.events[0].at - phrase.at);
        else if (this.since > sampleRate * RING_SECONDS) this.stopPhrase();
        phrase.at += to - at;
        this.since = phrase.events[0] ? 0 : this.since + to - at;
      }
      this.engine.render(left.subarray(at, to), right.subarray(at, to));
      at = to;
    }
    if (this.next) for (let i = 0; i < left.length; i++) {
      const by = Math.max(0, this.fade--) / FADE;
      left[i]! *= by;
      if (right !== left) right[i]! *= by;
    }
    let most = 0;
    for (const value of left) most = Math.max(most, Math.abs(value));
    for (const value of right) most = Math.max(most, Math.abs(value));
    this.quiet = most > SILENT || this.phrase ? 0 : this.quiet + left.length;
    if (this.quiet > REST_SECONDS * sampleRate) {
      this.quiet = Infinity;
      this.tell({ levels: null });
    } else if (++this.meters >= 12) {
      this.meters = 0;
      this.tell({ levels: this.engine.levels() });
    }
    return true;
  }
}
registerProcessor("fs1r", Live);
