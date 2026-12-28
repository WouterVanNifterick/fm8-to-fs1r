// FM8 to FS1R, by Wouter van Nifterick
/** The FS1R as FSVR plays it, compiled for the browser (`engine/player.cpp`): a performance and some notes in, sound out. */

export interface Sound {
  left: Float32Array;
  right: Float32Array;
  rate: number;
}

/** A MIDI channel message, and the sample it comes at. */
export interface PlayedEvent {
  at: number;
  bytes: readonly number[];
}

export interface PlayRequest {
  /** The performance, as a `.fs1` file has it. */
  fs1: Uint8Array;
  events: readonly PlayedEvent[];
  samples: number;
  /** With the performance's effects and EQ, or as its parts leave them. */
  effects: boolean;
}

interface Exports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  input_at(bytes: number): number;
  load(rate: number, effects: number): void;
  midi(a: number, b: number, c: number): void;
  sysex(): void;
  play(samples: number): void;
  levels_at(): number;
  left_at(): number;
  right_at(): number;
}

export const RATE = 44100;

export class Fs1r {
  private constructor(private readonly wasm: Exports) {}

  static async from(module: WebAssembly.Module): Promise<Fs1r> {
    let wasm: Exports;
    const none = (): number => 0;
    const instance = await WebAssembly.instantiate(module, {
      env: { emscripten_notify_memory_growth: none },
      wasi_snapshot_preview1: {
        fd_write: none,
        fd_close: none,
        fd_seek: none,
        environ_get: none,
        environ_sizes_get: (count: number, size: number): number => {
          const view = new DataView(wasm.memory.buffer);
          view.setUint32(count, 0, true);
          view.setUint32(size, 0, true);
          return 0;
        },
      },
    });
    wasm = instance.exports as unknown as Exports;
    wasm._initialize();
    return new Fs1r(wasm);
  }

  /** A fresh machine with this performance. */
  load(fs1: Uint8Array, effects = true): void {
    this.input(fs1);
    this.wasm.load(RATE, effects ? 1 : 0);
  }
  private input(bytes: ArrayLike<number>): void {
    // Its address first: the memory can grow and move with it.
    const at = this.wasm.input_at(bytes.length);
    new Uint8Array(this.wasm.memory.buffer, at, bytes.length).set(bytes);
  }

  /** A MIDI message, SysEx too. */
  send(bytes: readonly number[]): void {
    if (bytes[0] !== 0xf0) return this.wasm.midi(bytes[0]!, bytes[1] ?? 0, bytes[2] ?? 0);
    this.input(bytes);
    this.wasm.sysex();
  }

  /** Plays on for as long as the two are. */
  render(left: Float32Array, right: Float32Array): void {
    const { wasm } = this;
    for (let now = 0; now < left.length; ) {
      const some = Math.min(4096, left.length - now);
      wasm.play(some);
      left.set(new Float32Array(wasm.memory.buffer, wasm.left_at(), some), now);
      right.set(new Float32Array(wasm.memory.buffer, wasm.right_at(), some), now);
      now += some;
    }
  }

  /** Each operator's level on the last note in dB: four parts of eight voiced and eight unvoiced ones. */
  levels(): Float32Array {
    const at = this.wasm.levels_at();
    return new Float32Array(this.wasm.memory.buffer, at, 64).slice();
  }

  play({ fs1, events, samples, effects }: PlayRequest): Sound {
    this.load(fs1, effects);
    const left = new Float32Array(samples);
    const right = new Float32Array(samples);
    let now = 0;
    const until = (to: number): void => {
      if (to <= now) return;
      this.render(left.subarray(now, to), right.subarray(now, to));
      now = to;
    };
    for (const { at, bytes } of [...events].sort((a, b) => a.at - b.at)) {
      until(Math.min(samples, at));
      this.send(bytes);
    }
    until(samples);
    return { left, right, rate: RATE };
  }
}
