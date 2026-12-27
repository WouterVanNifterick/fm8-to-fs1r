import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { filesOfDrop, filesOfInput, presetsOf } from "../core/dropped";
import { CONVERTED_BY, makePacks } from "../core/pack";

import { drawCover } from "./cover";
import { Results } from "./Results";
import { drawRings } from "./rings";
import { useConversion } from "./useConversion";

const SOURCE = "https://github.com/WouterVanNifterick/fm8-to-fs1r";
const DEFAULT_TITLE = "My FM8 presets";

export function App(): ReactNode {
  const conversion = useConversion();
  const { items, share, running, secondsLeft } = conversion;
  const [title, setTitle] = useState("");
  const [quick, setQuick] = useState(false);
  const [over, setOver] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [packing, setPacking] = useState<number | null>(null);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);

  const { add } = conversion;
  const take = useCallback(async (found: ReturnType<typeof filesOfDrop>) => {
    setNotice(null);
    try {
      const { presets, others, title: from } = await presetsOf(await found);
      if (from && presets.length > 0) setTitle((now) => now || from);
      add(presets, quick);
      const old = others.filter((name) => /\.(f7p|f7b|f7a|syx)$/i.test(name)).length;
      if (presets.length === 0) setNotice(old > 0 ? "FM7 and SysEx files can't be read yet. Open them in FM8 and save them as .nfm8 presets." : "There is no FM8 preset in that. FM8's presets end in .nfm8.");
      else if (others.length > 0) setNotice(`${others.length} other ${others.length === 1 ? "file was" : "files were"} left out: ${others.slice(0, 3).join(", ")}${others.length > 3 ? " and more" : ""}.`);
    } catch (error) {
      setNotice(`That could not be read: ${error instanceof Error ? error.message : String(error)}`);
    }
  }, [add, quick]);

  // The whole window takes a drop: one beside the target would open the file instead.
  useEffect(() => {
    let inside = 0;
    const holdsFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes("Files") ?? false;
    const enter = (event: DragEvent): void => { if (holdsFiles(event)) { inside++; setOver(true); } };
    const leave = (event: DragEvent): void => { if (holdsFiles(event) && --inside <= 0) { inside = 0; setOver(false); } };
    const hover = (event: DragEvent): void => { if (holdsFiles(event)) event.preventDefault(); };
    const drop = (event: DragEvent): void => {
      if (!event.dataTransfer || !holdsFiles(event)) return;
      event.preventDefault();
      inside = 0;
      setOver(false);
      void take(filesOfDrop(event.dataTransfer));
    };
    addEventListener("dragenter", enter);
    addEventListener("dragleave", leave);
    addEventListener("dragover", hover);
    addEventListener("drop", drop);
    return () => {
      removeEventListener("dragenter", enter);
      removeEventListener("dragleave", leave);
      removeEventListener("dragover", hover);
      removeEventListener("drop", drop);
    };
  }, [take]);

  const made = items.filter((item) => item.state === "done");
  const refused = items.filter((item) => item.state === "refused" && item.reason !== "stopped").length;
  const download = async (): Promise<void> => {
    setPacking(0);
    try {
      const packs = await makePacks(made.map((item) => ({ ...item.made, file: item.path })), { title: title.trim() || DEFAULT_TITLE, cover: drawCover, progress: setPacking });
      for (const [i, { name, bytes }] of packs.entries()) {
        // A browser takes several downloads in a row only with some time between them.
        if (i > 0) await new Promise((resolve) => setTimeout(resolve, 400));
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/zip" }));
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      }
    } catch (error) {
      setNotice(`The pack could not be made: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setPacking(null);
    }
  };

  const percent = Math.floor(100 * share);
  return (
    <>
      <header className={`hero${over ? " over" : ""}${items.length > 0 ? " busy" : ""}`}>
        <Rings share={items.length > 0 ? share : 0} />
        <div className="lead">
          <h1>FM8 to FS1R</h1>
          {items.length === 0 ? (
            <p>Drop your FM8 presets here and get Yamaha FS1R performances back, packed in one .synpack.</p>
          ) : (
            <div className="meter" role="progressbar" aria-label="Converted" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
              <strong>{percent}%</strong>
              <span>
                {made.length} of {items.length} converted
                {running ? (secondsLeft === null ? "" : `, about ${timeOf(secondsLeft)} left`) : refused > 0 ? `, ${refused} could not be` : ""}
              </span>
              <i style={{ width: `${100 * share}%` }} />
            </div>
          )}
          <div className="actions">
            <button type="button" className="main" onClick={() => files.current!.click()}>{items.length === 0 ? "Choose presets" : "Add presets"}</button>
            <button type="button" onClick={() => folder.current!.click()}>Choose a folder</button>
          </div>
          <fieldset>
            <legend>Conversion</legend>
            <label><input type="radio" name="quality" id="best" checked={!quick} onChange={() => setQuick(false)} /> Best, about half a minute a preset</label>
            <label><input type="radio" name="quality" id="quick" checked={quick} onChange={() => setQuick(true)} /> Quick, a few seconds, less close</label>
          </fieldset>
          <input ref={files} type="file" id="files" accept=".nfm8,.zip" multiple hidden onChange={({ target }) => { void take(Promise.resolve(filesOfInput(target.files!))); target.value = ""; }} />
          <input ref={folder} type="file" id="folder" multiple hidden {...{ webkitdirectory: "" }} onChange={({ target }) => { void take(Promise.resolve(filesOfInput(target.files!))); target.value = ""; }} />
          {notice && <p className="notice" role="status">{notice}</p>}
        </div>
      </header>

      {items.length > 0 && (
        <main>
          <form className="pack" onSubmit={(event) => { event.preventDefault(); void download(); }}>
            <label htmlFor="title">Name of the pack</label>
            <input id="title" value={title} placeholder={DEFAULT_TITLE} maxLength={60} onChange={({ target }) => setTitle(target.value)} />
            <button className="main" disabled={made.length === 0 || packing !== null}>
              {packing !== null ? `Packing ${Math.floor(100 * packing)}%` : running ? `Download the ${made.length} done so far` : "Download .synpack"}
            </button>
            {running ? <button type="button" onClick={conversion.stop}>Stop</button> : <button type="button" onClick={() => { conversion.clear(); setTitle(""); setNotice(null); }}>Start over</button>}
          </form>
          <Results items={items} play={conversion.play} />
        </main>
      )}

      <section className="about">
        <div>
          <h2>Your presets stay with you</h2>
          <p>Everything runs in this browser. Nothing you drop is uploaded, and the page has no counters or cookies.</p>
        </div>
        <div>
          <h2>What comes over</h2>
          <p>The operators and their matrix, waveforms, envelopes, key and velocity scaling, the noise and filter, LFOs, unison, controllers and effects. The FS1R does some of it differently; each patch says what.</p>
        </div>
        <div>
          <h2>Where to load the pack</h2>
          <p>Copy the .synpack as it is into the library folder of <a href="https://github.com/musicastudio/FSVR">FSVR</a>, the free FS1R plug-in. It is a zip: each patch in it is a patch.syx, plain FS1R SysEx.</p>
        </div>
      </section>
      <footer>
        <p>Made by {CONVERTED_BY}. <a href={SOURCE}>Source code</a>, GPL-3.0.</p>
        <p>Unofficial. FM8 is a trademark of Native Instruments, FS1R of Yamaha; neither has a part in this. Share a converted pack only if the presets are yours to share.</p>
      </footer>
    </>
  );
}

const timeOf = (seconds: number): string => (seconds < 50 ? `${Math.max(5, 5 * Math.ceil(seconds / 5))} seconds` : seconds < 5400 ? `${Math.ceil(seconds / 60)} min` : `${(seconds / 3600).toFixed(1)} hours`);

function Rings({ share }: { share: number }): ReactNode {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const own = canvas.current!;
    const draw = (): void => {
      const { clientWidth: width, clientHeight: height } = own;
      const scale = Math.min(2, devicePixelRatio);
      own.width = width * scale;
      own.height = height * scale;
      const g = own.getContext("2d")!;
      const style = getComputedStyle(own);
      g.scale(scale, scale);
      const wide = width > 860;
      const outer = wide ? Math.max(width * 0.42, height * 0.9) : width * 0.9;
      drawRings(g, wide ? width * 0.76 : width * 0.8, wide ? height * 0.52 : height * 0.12, outer * 0.05, outer, 40, share, { done: style.getPropertyValue("--ring-done"), rest: style.getPropertyValue("--ring-rest") });
    };
    draw();
    const sizes = new ResizeObserver(draw);
    sizes.observe(own);
    const dark = matchMedia("(prefers-color-scheme: dark)");
    dark.addEventListener("change", draw);
    return () => {
      sizes.disconnect();
      dark.removeEventListener("change", draw);
    };
  }, [share]);
  return <canvas ref={canvas} aria-hidden="true" />;
}
