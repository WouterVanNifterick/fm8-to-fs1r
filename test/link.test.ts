// FM8 to FS1R, by Wouter van Nifterick
import { afterEach, describe, expect, it, vi } from "vitest";

import { EXAMPLES } from "../src/ui/examples";
import { systemOf } from "../src/ui/Start";
import { Link } from "../src/midi/link";
import { answerOf, channelOf, dumpsOf, playedOn } from "../src/midi/messages";

type Listener = (event: { data: Uint8Array }) => void;
class Input {
  type = "input"; state = "connected"; connection = "closed";
  readonly listeners = new Set<Listener>();
  constructor(readonly id: string, readonly name = id) {}
  addEventListener(_: string, listener: Listener): void { this.listeners.add(listener); }
  removeEventListener(_: string, listener: Listener): void { this.listeners.delete(listener); }
  open(): Promise<void> { return Promise.resolve(); }
  say(...bytes: number[]): void { for (const listener of this.listeners) listener({ data: Uint8Array.from(bytes) }); }
}
class Output {
  type = "output"; state = "connected"; connection = "closed";
  readonly got: number[][] = [];
  hears: (bytes: number[]) => void = () => {};
  constructor(readonly id: string, readonly name = id, private readonly busy = false) {}
  open(): Promise<void> { return this.busy ? Promise.reject(new Error("busy")) : Promise.resolve(void (this.connection = "open")); }
  send(bytes: Iterable<number>): void { this.got.push([...bytes]); this.hears([...bytes]); }
}

/** An FS1R behind `output`, answering into `input`, under one device number. */
function fs1r(output: Output, input: Input, device: number, channel: number): void {
  output.hears = (bytes) => {
    if (bytes[0] !== 0xf0 || bytes[3] !== 0x5e || bytes[2] !== (0x30 | device)) return;
    const value = bytes[6] === 9 ? channel : 1;
    setTimeout(() => input.say(0xf0, 0x43, 0x10 | device, 0x5e, 0, 0, bytes[6]!, 0, value, 0xf7), 3);
  };
}
function setup(outputs: Output[], inputs: Input[]): Link {
  return new Link({ outputs: new Map(outputs.map((one) => [one.id, one])), inputs: new Map(inputs.map((one) => [one.id, one])) } as unknown as MIDIAccess);
}
const played = (output: Output): number[][] => output.got.filter(([status]) => status !== 0xf0);

afterEach(() => { vi.useRealTimers(); });
async function run<T>(work: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(20_000);
  return work;
}

const sounds = EXAMPLES.flatMap((item) => (item.state === "done" ? [item.made.fs1] : []));

describe("Link", () => {
  it("finds the output, input, device number and channel among more ports than there are parameters", async () => {
    vi.useFakeTimers();
    const outputs = Array.from({ length: 30 }, (_, i) => new Output(`out ${i}`, `out ${i}`, i === 3));
    const inputs = [new Input("keys"), new Input("back")];
    fs1r(outputs[28]!, inputs[1]!, 4, 2);
    const found = await run(setup(outputs, inputs).find());
    expect(found.map(({ output, input, device, channel }) => [output.id, input!.id, device, channel])).toEqual([["out 28", "back", 4, 2]]);
  });
  it("is not fooled by a port that returns what is sent", async () => {
    vi.useFakeTimers();
    const [output, input] = [new Output("loop"), new Input("loop")];
    output.hears = (bytes) => input.say(...bytes);
    expect(await run(setup([output], [input]).find())).toEqual([]);
  });
  it("sends the dumps under the device number, and only the last of two patches to its end", async () => {
    vi.useFakeTimers();
    const output = new Output("out");
    const link = setup([output], []);
    link.use({ output: output as unknown as MIDIOutput, input: null, device: 4, channel: null });
    const patch = (n: number): Uint8Array => Uint8Array.from([0xf0, 0x43, 0, 0x5e, n, 1, 0xf7, 0xf0, 0x43, 0, 0x5e, n, 2, 0xf7]);
    const [first, second] = [link.send(patch(1)), link.send(patch(2))];
    expect(await run(Promise.all([first, second]))).toEqual([false, true]);
    expect(output.got).toEqual([[0xf0, 0x43, 4, 0x5e, 2, 1, 0xf7], [0xf0, 0x43, 4, 0x5e, 2, 2, 0xf7]]);
  });
  it("says so when the port is taken", async () => {
    const output = new Output("out", "M8U 2", true);
    const link = setup([output], []);
    link.use({ output: output as unknown as MIDIOutput, input: null, device: 0, channel: null });
    await expect(link.send(Uint8Array.of(0xf0, 0x43, 0, 0x5e, 0xf7))).rejects.toThrow("M8U 2 is in use");
  });
  it("passes on what is played, never what the FS1R itself sends, and lets go", async () => {
    const [output, keys, back] = [new Output("out"), new Input("keys"), new Input("back")];
    const link = setup([output], [keys, back]);
    link.use({ output, input: back, device: 0, channel: 5 } as never);
    keys.say(0x90, 60, 100);
    back.say(0x90, 61, 100);
    await Promise.resolve();
    link.use(null);
    keys.say(0x90, 62, 100);
    // A patch with a channel of its own is played on that.
    link.use({ output, input: back, device: 0, channel: 5 } as never);
    void link.send(sounds[0]!);
    keys.say(0x90, 63, 100);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(played(output)).toEqual([[0x95, 60, 100], [0xb5, 64, 0], [0xb5, 123, 0], [0x90, 63, 100]]);
  });
});

describe("playing here", () => {
  it("gives what is played to the page while there is no FS1R, or it is not wanted", async () => {
    const [output, keys, here] = [new Output("out"), new Input("keys"), [] as number[][]];
    const link = setup([output], [keys]);
    link.playHere((message) => here.push(message));
    keys.say(0x92, 60, 100);
    keys.say(0xc2, 5);
    link.use({ output, input: null, device: 0, channel: 5 } as never);
    keys.say(0x92, 61, 100);
    // What the page plays itself goes to the FS1R all the same.
    link.play(Uint8Array.of(0x90, 70, 100));
    await Promise.resolve();
    link.playHere(null);
    keys.say(0x92, 62, 100);
    expect(here).toEqual([[0x92, 60, 100], [0x92, 61, 100]]);
    await Promise.resolve();
    expect(played(output)).toEqual([[0x95, 70, 100], [0xb5, 64, 0], [0xb5, 123, 0], [0x95, 62, 100]]);
  });
});

describe("messages", () => {
  it("knows the channel a converted patch listens on", () => {
    for (const fs1 of sounds) expect(channelOf(fs1)).toBe(0);
    expect(channelOf(Uint8Array.of(0xf0, 0x43))).toBeNull();
  });
  it("leaves out what would change the patch", () => {
    expect(playedOn(Uint8Array.of(0xc0, 5), null)).toBeNull();
    expect(playedOn(Uint8Array.of(0xb0, 0, 63), null)).toBeNull();
    expect(playedOn(Uint8Array.of(0xf8), null)).toBeNull();
    expect(playedOn(Uint8Array.of(0xb2, 1, 90), null)).toEqual([0xb2, 1, 90]);
  });
  it("does not take a request for an answer", () => {
    expect(answerOf(Uint8Array.of(0xf0, 0x43, 0x30, 0x5e, 0, 0, 0x10, 0xf7))).toBeNull();
    expect(dumpsOf(Uint8Array.of(0xf0, 1), 0)).toEqual([]);
  });
});

describe("systemOf", () => {
  it("knows where FM8 can be", () => {
    const of = (userAgent: string, maxTouchPoints = 0) => systemOf({ userAgent, maxTouchPoints });
    expect(of("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140", 10)).toBe("Windows");
    expect(of("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605")).toBe("Mac");
    expect(of("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605", 5)).toBeNull();
    expect(of("Mozilla/5.0 (Linux; Android 16) Mobile Chrome/140")).toBeNull();
  });
});
