// FM8 to FS1R, by Wouter van Nifterick
import { useEffect, useRef, useState, type ReactNode } from "react";

import { FolderWindow } from "./FolderWindow";

export type System = "Windows" | "Mac";
export type Place = "factory" | "own";

/** Where FM8 keeps its presets. */
const PATHS: Readonly<Record<System, Readonly<Record<Place, string>>>> = {
  Windows: { factory: "C:\\Program Files (x86)\\Common Files\\Native Instruments\\FM8\\Sounds", own: "%USERPROFILE%\\Documents\\Native Instruments\\FM8\\Sounds" },
  Mac: { factory: "/Library/Application Support/Native Instruments/FM8/Sounds", own: "~/Documents/Native Instruments/FM8/Sounds" },
};

/** FM8 runs on two systems; a phone or tablet has none of its presets. */
export function systemOf({ userAgent, maxTouchPoints }: Pick<Navigator, "userAgent" | "maxTouchPoints">): System | null {
  if (/Android|iPhone|iPad|Mobile/.test(userAgent)) return null;
  // An iPad says it is a Mac.
  if (/Mac/.test(userAgent)) return maxTouchPoints > 1 ? null : "Mac";
  return "Windows";
}

interface FindProps {
  place: Place | null;
  /** Opens the system's window to choose a folder in. */
  onOpen(): void;
  onClose(): void;
}

/** A page can't open a folder by itself: this shows how to, before the window is there and behind it. */
export function Find({ place, onOpen, onClose }: FindProps): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const [system, setSystem] = useState<System>(() => systemOf(navigator) ?? "Windows");
  const [copied, setCopied] = useState(false);
  const path = place && PATHS[system][place];
  const copy = (): void => {
    if (!path) return;
    // Without the clipboard the path is there to copy by hand.
    if (!navigator.clipboard) return setCopied(false);
    navigator.clipboard.writeText(path).then(() => setCopied(true)).catch(() => setCopied(false));
  };
  useEffect(() => {
    if (!place) return void dialog.current!.close();
    if (!dialog.current!.open) {
      dialog.current!.showModal();
      dialog.current!.querySelector<HTMLElement>(".main")?.focus();
    }
    copy();
  }, [place, system]);
  const other = system === "Mac" ? "Windows" : "Mac";
  return (
    <dialog ref={dialog} className="ask find" aria-labelledby="find-title" onClose={onClose} onClick={({ target }) => { if (target === dialog.current) onClose(); }}>
      {path && (
        <form onSubmit={(event) => { event.preventDefault(); copy(); onOpen(); }}>
          <h2 id="find-title">{place === "factory" ? "Open the factory presets" : "Open your own presets"}</h2>
          <p>Your browser can't open the folder by itself, so you paste its location in a window.</p>
          <label className="path">
            <span>{copied ? "Copied for you" : "Copy this first"}</span>
            <input readOnly value={path} aria-label="Location of the folder" onFocus={({ target }) => target.select()} />
          </label>
          <section>
            <FolderWindow system={system} path={path} />
            <div>
              <ol>
                <li><i>1</i><span>Click <b>Open window</b> below.</span></li>
                {system === "Mac" && <li><i>2</i><span>Press <kbd>⇧</kbd> <kbd>⌘</kbd> <kbd>G</kbd> to get a field for the location.</span></li>}
                {system === "Mac"
                  ? <li><i>3</i><span>Press <kbd>⌘</kbd> <kbd>V</kbd> to paste, then <kbd>Return</kbd>.</span></li>
                  : <li><i>2</i><span>Press <kbd>Ctrl</kbd> <kbd>V</kbd> to paste.</span></li>}
                {system === "Mac"
                  ? <li><i>4</i><span>Click <b>Upload</b>. If the browser asks again, say yes.</span></li>
                  : <li><i>3</i><span>Press <kbd>Enter</kbd> twice. If the browser asks to upload, say yes.</span></li>}
              </ol>
              <p className="small">It says upload, but your presets stay on your computer. Can't find the folder? Look for one called Sounds in a folder called FM8, and choose that.</p>
            </div>
          </section>
          <footer>
            <button type="button" className="link" id="system" onClick={() => setSystem(other)}>{other === "Mac" ? "On a Mac?" : "On Windows?"}</button>
            <button type="button" className="key" onClick={onClose}>Cancel</button>
            <button className="key main">Open window</button>
          </footer>
        </form>
      )}
    </dialog>
  );
}
