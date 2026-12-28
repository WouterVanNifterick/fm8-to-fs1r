// FM8 to FS1R, by Wouter van Nifterick
/** The workers: a preset each, the next one when it is done. */

import type { Compared } from "./compare";
import type { Outcome, PresetInfo } from "./convertPreset";
import type { View } from "./view";
import type { Asked, Told } from "./worker";

type Without<T> = T extends unknown ? Omit<T, "id"> : never;
interface Job {
  key?: number;
  ask: Without<Asked>;
  progress?: (done: number, info?: PresetInfo) => void;
  resolve: (told: Told) => void;
}

/** Half of the processor, so that the computer stays usable, and 8 at the most: each holds some 200 MB. */
export const poolSize = (): number => Math.max(1, Math.min(8, Math.floor((navigator.hardwareConcurrency || 4) / 2)));

export class Pool {
  private readonly waiting: Job[] = [];
  private readonly busy = new Map<Worker, Job>();
  private idle: Worker[] = [];
  private made = 0;
  private next = 1;

  constructor(private readonly size = poolSize()) {}

  async convert(key: number, name: string, bytes: Uint8Array, quick: boolean, progress: (done: number, info?: PresetInfo) => void): Promise<Outcome> {
    const told = await this.ask({ ask: "convert", name, bytes, quick }, { key, progress });
    return told.told === "converted" ? told.outcome : { ok: false, reason: told.told === "failed" ? told.reason : "it stopped" };
  }

  /** What each of these presets says of itself. */
  async read(presets: { name: string; bytes: Uint8Array }[]): Promise<(PresetInfo | null)[]> {
    const told = await this.ask({ ask: "read", presets });
    if (told.told !== "read") throw new Error(told.told === "failed" ? told.reason : "it stopped");
    return told.infos;
  }

  /** The conversion with this key goes before the others that wait. */
  hurry(key: number): void {
    const at = this.waiting.findIndex((job) => job.key === key);
    if (at > 0) this.waiting.unshift(...this.waiting.splice(at, 1));
  }

  /** These are not wanted any more. */
  forget(keys: ReadonlySet<number>): void {
    const gone = (job: Job): boolean => job.key !== undefined && keys.has(job.key);
    this.waiting.splice(0, this.waiting.length, ...this.waiting.filter((job) => !gone(job)));
    for (const [worker, job] of [...this.busy]) {
      if (!gone(job)) continue;
      worker.terminate();
      this.busy.delete(worker);
      this.made--;
    }
    this.go();
  }

  /** What the page draws of a preset. Comes before what waits. */
  async view(preset: Uint8Array, fs1: Uint8Array | null): Promise<View> {
    const told = await this.ask({ ask: "view", preset, fs1 }, { first: true });
    if (told.told !== "viewed") throw new Error(told.told === "failed" ? told.reason : "it stopped");
    return told.view;
  }

  /** One note of both to hear. Comes before what waits. */
  async compare(preset: Uint8Array, fs1: Uint8Array): Promise<Compared> {
    const told = await this.ask({ ask: "compare", preset, fs1 }, { first: true });
    if (told.told !== "compared") throw new Error(told.told === "failed" ? told.reason : "it stopped");
    return told.sounds;
  }

  /** Everything stops, also what is half done. */
  stop(): void {
    const jobs = [...this.busy.values(), ...this.waiting.splice(0)];
    for (const worker of [...this.busy.keys(), ...this.idle]) worker.terminate();
    this.busy.clear();
    this.idle = [];
    this.made = 0;
    for (const job of jobs) job.resolve({ id: 0, told: "failed", reason: "stopped" });
  }

  private ask(ask: Without<Asked>, { first = false, key, progress }: { first?: boolean; key?: number; progress?: (done: number, info?: PresetInfo) => void } = {}): Promise<Told> {
    return new Promise((resolve) => {
      const job = { ask, key, progress, resolve };
      if (first) this.waiting.unshift(job);
      else this.waiting.push(job);
      this.go();
    });
  }

  private go(): void {
    while (this.waiting.length > 0) {
      const worker = this.idle.pop() ?? (this.made < this.size ? this.make() : null);
      if (!worker) return;
      const job = this.waiting.shift()!;
      this.busy.set(worker, job);
      worker.postMessage({ ...job.ask, id: this.next++ });
    }
  }

  private make(): Worker {
    this.made++;
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Told>) => {
      const job = this.busy.get(worker);
      if (!job) return;
      if (data.told === "progress") {
        job.progress?.(data.done, data.info);
        return;
      }
      this.busy.delete(worker);
      this.idle.push(worker);
      job.resolve(data);
      this.go();
    };
    worker.onerror = (event) => {
      event.preventDefault();
      const job = this.busy.get(worker);
      worker.terminate();
      this.busy.delete(worker);
      this.idle = this.idle.filter((one) => one !== worker);
      this.made--;
      job?.resolve({ id: 0, told: "failed", reason: event.message || "the converter could not start in this browser" });
      this.go();
    };
    return worker;
  }
}
