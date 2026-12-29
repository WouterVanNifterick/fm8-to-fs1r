# FM8 to FS1R

Converts presets of Native Instruments' FM8 (`.nfm8`) into performances for the Yamaha FS1R, in the browser:

**https://woutervannifterick.github.io/fm8-to-fs1r/**

Drop presets, a folder or a zip on the page, and download them as one `.synpack`, which goes as it is into the library
folder of [FSVR](https://github.com/musicastudio/FSVR), or onto its window. Your presets stay on your computer.

The patches play in the page: FSVR's engine runs on the browser's audio thread (`src/engine/live.worklet.ts`), from the
mouse, the computer keyboard or a MIDI keyboard.

With a hardware FS1R on a MIDI interface, the page finds it over WebMIDI, sends it the patches you click and passes on what
you play on a MIDI keyboard (`src/midi`).

## How it works

1. `src/converter/fm8` reads the preset and works out FS1R settings from it: which operators go where in one of the
   FS1R's 88 algorithms, and their waveforms, envelopes, scaling, noise, filter, LFOs, unison, controllers and effects. A
   sound that needs more than eight operators, or that moves in ways an envelope cannot, uses more parts or a formant
   sequence.
2. `src/converter/judge` plays the FM8 preset with a player of our own, and `src/engine` plays the result with FSVR's
   FS1R engine, compiled to WebAssembly.
3. `src/core` makes several versions of a preset, keeps the one that measures nearest, brings the levels in line, and
   writes the pack. "Quick" on the page skips the choosing.

Each patch lists what the FS1R does differently. The page draws the two next to each other: FM8's matrix and the FS1R's
algorithm, spectrum, loudness and envelopes (`src/core/view.ts`).

## What it cannot do

- FM7's files (`.f7p`, `.f7b`, `.f7a`) and SysEx: open them in FM8 and save them as `.nfm8` first.
- Presets that only process outside sound. They have no operator to convert.
- FM8's arpeggiator.

## Working on it

```
npm install
npm run dev
npm test
npm run build
bash tools/publish.sh   # tests, builds and publishes the page
```

`src/converter` is generated from a larger project, so a change made there by hand is lost at the next update.
Open an issue for it instead. The page, `src/core`, `src/own` and `src/engine` are written here.

`counter/` counts visits, conversions and downloads as totals a day, on a Cloudflare Worker of our own. `tools/counter.sh`
puts it online; its address goes in `.env`.

`src/engine/fs1r.wasm` is built from FSVR at the commit in `engine/FSVR_COMMIT`, plus `engine/player.cpp`:

```
EMSDK=<emsdk folder> engine/build.sh
```

The tests make their own presets. Please add no presets or packs of others to this repository.

## Licence

GPL-3.0, see [LICENSE](LICENSE). [NOTICE.md](NOTICE.md) says where each part and table comes from.

This is unofficial. FM8 is a trademark of Native Instruments, and Yamaha and FS1R of Yamaha Corporation. Neither has a part
in it.

Made by Wouter van Nifterick.
