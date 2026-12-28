// FM8 to FS1R, by Wouter van Nifterick
import { useState, type ReactNode } from "react";

type System = "Windows" | "Mac";

/** Where FM8 keeps its presets. */
const PLACES: Readonly<Record<System, readonly { what: string; path: string }[]>> = {
  Windows: [
    { what: "Factory", path: "C:\\Program Files (x86)\\Common Files\\Native Instruments\\FM8\\Sounds" },
    { what: "Yours", path: "%USERPROFILE%\\Documents\\Native Instruments\\FM8\\Sounds" },
  ],
  Mac: [
    { what: "Factory", path: "/Library/Application Support/Native Instruments/FM8/Sounds" },
    { what: "Yours", path: "~/Documents/Native Instruments/FM8/Sounds" },
  ],
};
const HOW: Readonly<Record<System, ReactNode>> = {
  Windows: <>Copy a folder, click <b>Choose folder</b>, paste it at the bottom of that window with <kbd>Ctrl V</kbd> and press <kbd>Enter</kbd>.</>,
  Mac: <>Copy a folder, click <b>Choose folder</b>, press <kbd>⇧ ⌘ G</kbd> there, paste it with <kbd>⌘ V</kbd> and press <kbd>Return</kbd>.</>,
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
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (path: string): void => { navigator.clipboard.writeText(path).then(() => setCopied(path)).catch(() => setCopied(null)); };
  return (
    <section className="start" aria-label="Find your FM8 presets">
      <header>
        <h2>Find your FM8 presets</h2>
        {system && (
          <fieldset>
            <legend>System</legend>
            {(Object.keys(PLACES) as System[]).map((one) => <label key={one}><input type="radio" name="system" checked={system === one} onChange={() => setSystem(one)} /><span>{one}</span></label>)}
          </fieldset>
        )}
        {onClose && <button type="button" className="quiet" onClick={onClose}>Close</button>}
      </header>
      {system ? (
        <>
          <p>{HOW[system]}</p>
          <ul>
            {PLACES[system].map(({ what, path }) => (
              <li key={path}><b>{what}</b><code title={path}>{path}</code><button type="button" className="key" aria-label={`Copy the folder: ${what}`} onClick={() => copy(path)}>{copied === path ? "Copied" : "Copy"}</button></li>
            ))}
          </ul>
        </>
      ) : <p>They are on the computer that has FM8. Open this page there, or choose .nfm8 files you have here.</p>}
      <div className="pick">
        {system && <button type="button" className="key main" onClick={onFolder}>Choose folder</button>}
        <button type="button" className={system ? "key" : "key main"} onClick={onFiles}>Choose files</button>
        <fieldset>
          <legend>Quality</legend>
          <label title="About half a minute a preset"><input type="radio" name="quality" id="best" checked={!quick} onChange={() => onQuick(false)} /><span>Best</span></label>
          <label title="A few seconds a preset"><input type="radio" name="quality" id="quick" checked={quick} onChange={() => onQuick(true)} /><span>Quick</span></label>
        </fieldset>
        <span>{quick ? "± 3 s each" : "± 30 s each"}</span>
      </div>
      <p className="small"><b>Or drop files, folders or a zip anywhere on this page.</b> The browser may ask to upload a folder, but nothing leaves your computer.</p>
    </section>
  );
}

const STEPS = ["Find", "Convert", "Listen", "Download"];

/** Where somebody is on the way from preset to pack, and what there is to do. */
export const Steps = ({ at, children }: { at: number; children: ReactNode }): ReactNode => (
  <div className="steps">
    <ol>{STEPS.map((step, i) => <li key={step} className={i < at ? "past" : ""} aria-current={i === at ? "step" : undefined}><i>{i + 1}</i>{step}</li>)}</ol>
    {children && <p role="status">{children}</p>}
  </div>
);
