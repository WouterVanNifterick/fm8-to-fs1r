// FM8 to FS1R, by Wouter van Nifterick
/** The link to a hardware FS1R over WebMIDI: finds it, sends it patches and passes on what is played. */

import { answerOf, channelOf, dumpsOf, PERFORMANCE_CHANNEL, playedOn, PROBES, request } from "./messages";

export interface Unit {
  output: MIDIOutput;
  /** Where its answers come in, null when the output was picked by hand. */
  input: MIDIInput | null;
  device: number;
  /** The channel its performance listens on, null when it takes any or did not say. */
  channel: number | null;
}

/** A MIDI cable carries 31,250 bits a second, ten to a byte. */
const MS_A_BYTE = 0.32;
/** After a dump the FS1R needs a moment to take it in. */
const GAP_MS = 100;
const ANSWER_MS = 600;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

export class Link {
  private unit: Unit | null = null;
  private turn = 0;
  /** The channel the patch it was sent listens on: a part can have one of its own. */
  private channel: number | null = null;
  /** When the cable has carried what was sent. */
  private clear = 0;
  private from: string | null = "all";
  private readonly heard = new Map<MIDIInput, (event: MIDIMessageEvent) => void>();
  private readonly sounding = new Set<number>();
  /** Called for each message that is played. */
  onPlayed: () => void = () => {};
  /** Takes what the inputs play in the place of the FS1R. */
  private here: ((message: number[]) => void) | null = null;

  constructor(private readonly access: MIDIAccess) {}

  outputs = (): MIDIOutput[] => [...this.access.outputs.values()].filter(({ state }) => state === "connected");
  inputs = (): MIDIInput[] => [...this.access.inputs.values()].filter(({ state }) => state === "connected");

  /**
   * Asks every output for a system parameter of its own, under each device number, and listens on every input. The
   * parameter in an answer names the output that reaches the FS1R.
   */
  async find(): Promise<Unit[]> {
    const outputs = this.outputs();
    const found: Unit[] = [];
    let offset = 0;
    const stop = await this.listen((input, bytes) => {
      const answer = answerOf(bytes);
      const output = answer && answer.parameter >= PROBES.from && answer.parameter < PROBES.from + PROBES.count ? outputs[offset + answer.parameter - PROBES.from] : undefined;
      // One set to device number All answers sixteen times: the first counts.
      if (output && !found.some((unit) => unit.output === output)) found.push({ output, input, device: answer!.device, channel: null });
    });
    try {
      for (; offset < outputs.length; offset += PROBES.count) {
        const some = outputs.slice(offset, offset + PROBES.count);
        await Promise.all(some.map(async (output, i) => {
          for (let device = 0; device < 16; device++) if (!(await put(output, request(PROBES.from + i, device)))) return;
        }));
        await sleep(ANSWER_MS);
      }
    } finally {
      stop();
    }
    for (const unit of found) unit.channel = await this.performanceChannel(unit);
    return found;
  }

  /** The FS1R to send to and play. What was held on the one before is let go. */
  use(unit: Unit | null): void {
    this.turn++;
    this.release();
    this.unit = unit;
    this.channel = null;
    this.playFrom(this.from);
  }

  /** Which input is passed on: its id, "all", or null for none. The FS1R's own is never. */
  playFrom(id: string | null): void {
    this.from = id;
    this.release();
    for (const [input, listener] of this.heard) input.removeEventListener("midimessage", listener);
    this.heard.clear();
    const { unit } = this;
    if ((!unit && !this.here) || id === null) return;
    for (const input of this.playable(unit)) {
      if (id !== "all" && input.id !== id) continue;
      const listener = ({ data }: MIDIMessageEvent): void => {
        if (!data || data.length === 0) return;
        const here = this.here && playedOn(data, null);
        if (here) this.here!(here);
        if (here || (!this.here && this.play(data))) this.onPlayed();
      };
      input.addEventListener("midimessage", listener);
      input.open().catch(() => {});
      this.heard.set(input, listener);
    }
  }

  /** Plays one message on the FS1R. False for one that is not to be played. */
  play(message: Uint8Array): boolean {
    const played = playedOn(message, this.channel ?? this.unit?.channel ?? null);
    if (!played || !this.unit) return false;
    this.sounding.add(played[0]! & 15);
    void put(this.unit.output, played);
    return true;
  }
  /** Changes of parameters, as they are. */
  change(messages: readonly number[][]): void { if (this.unit) for (const message of messages) void put(this.unit.output, message); }

  /** With a function everything the inputs play goes to that; without one, to the FS1R. */
  playHere(here: ((message: number[]) => void) | null): void {
    this.release();
    this.here = here;
    this.playFrom(this.from);
  }

  /** The inputs that can be played from: a port that leads back to the FS1R would go round. */
  playable = (unit: Unit | null): MIDIInput[] => this.inputs().filter((input) => !unit || (input !== unit.input && input.name !== unit.output.name));

  /** Sends a patch to the edit buffers, no faster than the cable. False when a later one came in between. */
  async send(fs1: Uint8Array, progress: (done: number) => void = () => {}): Promise<boolean> {
    const mine = ++this.turn;
    const { unit } = this;
    if (!unit) return false;
    const dumps = dumpsOf(fs1, unit.device);
    this.channel = channelOf(fs1);
    const total = dumps.reduce((sum, { length }) => sum + length, 0);
    let done = 0;
    for (const dump of dumps) {
      await sleep(this.clear - performance.now());
      if (mine !== this.turn) return false;
      if (!(await put(unit.output, dump))) throw new Error(`${unit.output.name ?? "The MIDI port"} is in use by another program`);
      this.clear = performance.now() + dump.length * MS_A_BYTE + GAP_MS;
      done += dump.length;
      progress(done / total);
    }
    await sleep(this.clear - performance.now());
    return mine === this.turn;
  }

  private release(): void {
    if (this.unit) for (const channel of this.sounding) for (const controller of [64, 123]) void put(this.unit.output, [0xb0 | channel, controller, 0]);
    this.sounding.clear();
  }

  private async performanceChannel({ output, input, device }: Unit): Promise<number | null> {
    let channel: number | null = null;
    const stop = await this.listen((from, bytes) => {
      const answer = answerOf(bytes);
      if (from === input && answer?.parameter === PERFORMANCE_CHANNEL && answer.value < 16) channel = answer.value;
    });
    await put(output, request(PERFORMANCE_CHANNEL, device));
    await sleep(ANSWER_MS / 2);
    stop();
    return channel;
  }

  private async listen(hear: (input: MIDIInput, bytes: Uint8Array) => void): Promise<() => void> {
    const all = this.inputs().map((input) => ({ input, listener: ({ data }: MIDIMessageEvent): void => { if (data) hear(input, data); } }));
    for (const { input, listener } of all) input.addEventListener("midimessage", listener);
    // One that another program holds stays shut; the others still listen.
    await Promise.all(all.map(({ input }) => input.open().catch(() => {})));
    return () => { for (const { input, listener } of all) input.removeEventListener("midimessage", listener); };
  }
}

/** False when the port does not open: on Windows most take one program at a time. */
async function put(output: MIDIOutput, bytes: number[] | Uint8Array): Promise<boolean> {
  try {
    if (output.connection !== "open") await output.open();
    output.send(bytes);
    return true;
  } catch {
    return false;
  }
}
