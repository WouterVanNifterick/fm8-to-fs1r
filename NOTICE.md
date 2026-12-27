# Where this comes from

**Written for this project, GPL-3.0:** everything but what is listed below.

**FM8.** No code, preset, sample or table of FM8 is in this repository. The reader and the player in `src/converter` are
written from a study of the file format and of how the program sounds and works. The waveforms are computed from formulas
(`src/converter/fm8/fm8Waves.ts`).

**FSVR, GPL-3.0.** `src/engine/fs1r.wasm` is compiled from [FSVR](https://github.com/musicastudio/FSVR), an emulation of the
FS1R, at the commit in `engine/FSVR_COMMIT`; `engine/build.sh` rebuilds it. Its `NOTICE.md` lists its own sources.

**Tables of the Yamaha FS1R.** To say what an FS1R plays, the converter needs the instrument's own tables: its algorithms, its
envelope, LFO, detune and pan tables, the table for velocity and sequence speed, and the effects' parameter ranges and start
values. They are data of Yamaha's v1.20 firmware, not ours to license, and are public already in FSVR, whose notice says the
same. They are under `src/converter/fs1r`, `src/converter/play` and `src/converter/spectrum`, and inside `fs1r.wasm`. No
firmware program, preset or formant sequence of Yamaha's is here.

**synp, MIT.** `src/converter/synp` is from [synp](https://github.com/WouterVanNifterick/synp), the patch file format, by
Wouter van Nifterick.

**The front of the FS1R**, `src/ui/fs1r-front.svg`, is drawn by Wouter van Nifterick for MAME's FS1R driver, CC0. What its
display shows here is drawn by the page.

**Saira**, by Omnibus-Type, and **Doto**, by Oliver Lalan, the typefaces, SIL Open Font License 1.1, from the `@fontsource-variable`
packages. `src/ui/fsvr-browser.webp` is a picture of FSVR.
**React**, MIT.
