// FM8 to FS1R, by Wouter van Nifterick
import type { ReactNode } from "react";

import { systemOf, type Place } from "./Find";

interface StartProps {
  quick: boolean;
  onQuick(quick: boolean): void;
  onFiles(): void;
  onFolder(): void;
  /** Shows the way to one of FM8's own folders. */
  onPlace(place: Place): void;
  /** Puts it away, where there is a list already. */
  onClose: (() => void) | null;
}

/** The first step: finding the presets on this computer. */
export function Start({ quick, onQuick, onFiles, onFolder, onPlace, onClose }: StartProps): ReactNode {
  const system = systemOf(navigator);
  return (
    <section className="start" aria-label="Find your FM8 presets">
      <header>
        <h2>Find your FM8 presets</h2>
        {onClose && <button type="button" className="quiet" onClick={onClose}>Close</button>}
      </header>
      {system ? (
        <div className="places">
          <button type="button" className="key main" onClick={() => onPlace("factory")}><b>Factory presets</b><span>Came with FM8</span></button>
          <button type="button" className="key main" onClick={() => onPlace("own")}><b>Your own presets</b><span>Saved by you</span></button>
        </div>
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
      <p className="small">Or drop files, folders or a zip anywhere on this page. Your presets stay on your computer.</p>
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
