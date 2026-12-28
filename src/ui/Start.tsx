// FM8 to FS1R, by Wouter van Nifterick
import { useState, type ReactNode } from "react";

type System = "Windows" | "Mac";

/** Where FM8 keeps its presets. */
const PLACES: Readonly<Record<System, readonly { what: string; path: string }[]>> = {
  Windows: [
    { what: "Factory presets", path: "C:\\Program Files (x86)\\Common Files\\Native Instruments\\FM8\\Sounds" },
    { what: "Your own presets", path: "%USERPROFILE%\\Documents\\Native Instruments\\FM8\\Sounds" },
  ],
  Mac: [
    { what: "Factory presets", path: "/Library/Application Support/Native Instruments/FM8/Sounds" },
    { what: "Your own presets", path: "~/Documents/Native Instruments/FM8/Sounds" },
  ],
};
/** What to do in the window a button opens: the folder is on the clipboard. */
const HOW: Readonly<Record<System, ReactNode>> = {
  Windows: <>Then paste at the bottom of that window: <kbd>Ctrl V</kbd> <kbd>Enter</kbd></>,
  Mac: <>Then press in that window: <kbd>⇧ ⌘ G</kbd> <kbd>⌘ V</kbd> <kbd>Return</kbd></>,
};

/** FM8 runs on two systems; a phone or tablet has none of its presets. */
export function systemOf({ userAgent, maxTouchPoints }: Pick<Navigator, "userAgent" | "maxTouchPoints">): System | null {
  if (/Android|iPhone|iPad|Mobile/.test(userAgent)) return null;
  // An iPad says it is a Mac.
  if (/Mac/.test(userAgent)) return maxTouchPoints > 1 ? null : "Mac";
  return "Windows";
}

interface StartProps {
  quick: boolean;
  onQuick(quick: boolean): void;
  onFiles(): void;
  onFolder(): void;
  /** Puts it away, where there is a list already. */
  onClose: (() => void) | null;
}

/** The first step: finding the presets on this computer. */
export function Start({ quick, onQuick, onFiles, onFolder, onClose }: StartProps): ReactNode {
  const [system, setSystem] = useState(() => systemOf(navigator));
  const other = system === "Mac" ? "Windows" : "Mac";
  /** One click: the folder is copied and the window to paste it in opens. */
  const open = (path: string): void => {
    navigator.clipboard?.writeText(path).catch(() => {});
    onFolder();
  };
  return (
    <section className="start" aria-label="Find your FM8 presets">
      <header>
        <h2>Find your FM8 presets</h2>
        {system && <button type="button" className="link" id="system" onClick={() => setSystem(other)}>{other === "Mac" ? "On a Mac?" : "On Windows?"}</button>}
        {onClose && <button type="button" className="quiet" onClick={onClose}>Close</button>}
      </header>
      {system ? (
        <>
          <div className="places">{PLACES[system].map(({ what, path }) => <button key={path} type="button" className="key main" title={path} onClick={() => open(path)}>{what}</button>)}</div>
          <p>{HOW[system]}</p>
        </>
      ) : <p>They are on the computer that has FM8. Open this page there, or choose .nfm8 files you have here.</p>}
      <div className="pick">
        {system && <button type="button" className="key" onClick={onFolder}>Other folder</button>}
        <button type="button" className={system ? "key" : "key main"} onClick={onFiles}>Files</button>
        <fieldset>
          <legend>Quality</legend>
          <label title="About half a minute a preset"><input type="radio" name="quality" id="best" checked={!quick} onChange={() => onQuick(false)} /><span>Best</span></label>
          <label title="A few seconds a preset"><input type="radio" name="quality" id="quick" checked={quick} onChange={() => onQuick(true)} /><span>Quick</span></label>
        </fieldset>
        <span>{quick ? "3 s each" : "30 s each"}</span>
      </div>
      <p className="small">Or drop them anywhere on this page. The browser may call it uploading, but your presets stay on your computer.</p>
    </section>
  );
}

const STEPS = ["Find", "Convert", "Listen", "Download"];

/** Where somebody is on the way from preset to pack. */
export const Steps = ({ at }: { at: number }): ReactNode => (
  <div className="steps">
    <ol>{STEPS.map((step, i) => <li key={step} className={i < at ? "past" : ""} aria-current={i === at ? "step" : undefined}><i>{i + 1}</i>{step}</li>)}</ol>
  </div>
);
