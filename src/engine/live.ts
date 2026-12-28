// FM8 to FS1R, by Wouter van Nifterick
/** The FS1R engine to play on: one patch at a time, keys as they come. */

import { channelOf } from "../midi/messages";

import { RATE, type PlayedEvent } from "./fs1r";
import wasmUrl from "./fs1r.wasm?url";
import type { FromWorklet, ToWorklet } from "./live.worklet";
import workletUrl from "./live.worklet.ts?worker&url";

export class Live {
  onMessage: (message: FromWorklet) => void = () => {};
  private readonly volume: GainNode;
  private channel = 0;

  private constructor(private readonly context: AudioContext, private readonly node: AudioWorkletNode) {
    this.volume = new GainNode(context);
    node.connect(this.volume).connect(context.destination);
  }

  /** It makes no sound before `wake`, which has to come from a click or a key. */
  static async start(): Promise<Live> {
    const context = new AudioContext({ sampleRate: RATE, latencyHint: "interactive" });
    const [wasm] = await Promise.all([fetch(wasmUrl).then((response) => response.arrayBuffer()), context.audioWorklet.addModule(workletUrl)]);
    const node = new AudioWorkletNode(context, "fs1r", { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { wasm } });
    const live = new Live(context, node);
    await new Promise<void>((resolve, reject) => {
      node.onprocessorerror = () => reject(new Error("the FS1R engine did not start"));
      node.port.onmessage = ({ data }: MessageEvent<FromWorklet>) => {
        if ("ready" in data) resolve();
        else live.onMessage(data);
      };
    });
    return live;
  }

  private tell(message: ToWorklet): void { this.node.port.postMessage(message); }
  /** A browser also puts it to sleep by itself, for a phone call for one. */
  wake(): void { if (this.context.state !== "running") void this.context.resume(); }

  load(fs1: Uint8Array | null): void {
    this.channel = (fs1 && channelOf(fs1)) ?? 0;
    this.tell({ load: fs1 });
  }
  /** A message on any channel: it goes to the one the patch listens on. */
  play(bytes: readonly number[]): void {
    this.wake();
    this.tell({ play: bytes[0]! < 0xf0 ? [(bytes[0]! & 0xf0) | this.channel, ...bytes.slice(1)] : bytes });
  }
  phrase(events: readonly PlayedEvent[] | null, id = 0): void {
    this.wake();
    this.tell({ phrase: events && { events, id } });
  }
  /** Sounds as they are, one after the other; `at` says which has begun, and null when all are over. What it returns stops them. */
  clips(sounds: readonly { left: Float32Array; right: Float32Array }[], at: (which: number | null) => void): () => void {
    this.wake();
    let [which, stopped] = [0, false];
    let now: AudioBufferSourceNode | null = null;
    const next = (): void => {
      const sound = sounds[which];
      if (stopped || !sound) return void (stopped || at(null));
      const buffer = new AudioBuffer({ length: sound.left.length, numberOfChannels: 2, sampleRate: RATE });
      buffer.copyToChannel(sound.left as Float32Array<ArrayBuffer>, 0);
      buffer.copyToChannel(sound.right as Float32Array<ArrayBuffer>, 1);
      now = new AudioBufferSourceNode(this.context, { buffer });
      now.connect(this.volume);
      now.onended = next;
      now.start();
      at(which++);
    };
    next();
    return () => {
      stopped = true;
      now?.stop();
    };
  }
  setVolume(value: number): void { this.volume.gain.setTargetAtTime(value ** 2, this.context.currentTime, 0.01); }
  close(): void { void this.context.close(); }
}
