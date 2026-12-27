// FM8 to FS1R, by Wouter van Nifterick
/** The FS1R's own messages: what the link asks, what comes back, and a patch as the messages that carry it. */

const YAMAHA = 0x43;
const FS1R = 0x5e;
const [PARAMETER_CHANGE, PARAMETER_REQUEST] = [0x10, 0x30];

/** 26 one-byte system parameters in a row, the receive switches and controller numbers: one for each output asked. */
export const PROBES = { from: 0x10, count: 26 } as const;
/** The system parameter with the performance's channel: 0 to 15, 16 for all, 127 for off. */
export const PERFORMANCE_CHANNEL = 0x09;

/** Asks for a system parameter. An FS1R only answers under its own device number, 0 to 15. */
export const request = (parameter: number, device: number): number[] => [0xf0, YAMAHA, PARAMETER_REQUEST | device, FS1R, 0, 0, parameter, 0xf7];

/** What an FS1R says of a system parameter, null for any other message. */
export function answerOf(bytes: Uint8Array): { parameter: number; device: number; value: number } | null {
  if (bytes.length !== 10 || bytes[0] !== 0xf0 || bytes[1] !== YAMAHA || (bytes[2]! & 0xf0) !== PARAMETER_CHANGE || bytes[3] !== FS1R || bytes[4] !== 0 || bytes[5] !== 0) return null;
  return { parameter: bytes[6]!, device: bytes[2]! & 15, value: (bytes[7]! << 7) | bytes[8]! };
}

/** A converted patch as separate bulk dumps for the edit buffers, under the device number of the FS1R they go to. */
export function dumpsOf(fs1: Uint8Array, device: number): Uint8Array[] {
  const dumps: Uint8Array[] = [];
  for (let from = 0; from < fs1.length; ) {
    const end = fs1.indexOf(0xf7, from) + 1;
    if (end === 0) break;
    const dump = fs1.slice(from, end);
    dump[2] = device;
    dumps.push(dump);
    from = end;
  }
  return dumps;
}

/** Where the parts start in a performance's dump, after its header, how long each is, and what is where in one. */
const PARTS = { from: 9 + 192, bytes: 52, bank: 1, channel: 4 } as const;

/** The channel a patch's parts listen on, 0 to 15. Null where they follow the performance's, or there is no performance. */
export function channelOf(fs1: Uint8Array): number | null {
  if (fs1[6] !== 0x10) return null;
  for (let part = 0; part < 4; part++) {
    const at = PARTS.from + part * PARTS.bytes;
    const channel = fs1[at + PARTS.channel] ?? 127;
    if (fs1[at + PARTS.bank] !== 0 && channel !== 127) return channel < 16 ? channel : null;
  }
  return null;
}

/** A played message as the FS1R should get it, on `channel` when there is one. Null for what would change its patch, and for clocks and SysEx. */
export function playedOn(bytes: Uint8Array, channel: number | null): number[] | null {
  const kind = bytes[0]! & 0xf0;
  if (kind < 0x80 || kind === 0xf0 || kind === 0xc0) return null;
  if (kind === 0xb0 && (bytes[1] === 0 || bytes[1] === 32)) return null;
  return [kind | (channel ?? bytes[0]! & 15), ...bytes.subarray(1)];
}
