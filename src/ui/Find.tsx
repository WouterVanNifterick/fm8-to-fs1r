// FM8 to FS1R, by Wouter van Nifterick
import { useEffect, useRef, useState, type ReactNode } from "react";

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
          <Picture system={system} path={path} />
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
          <div>
            <button type="button" className="link" id="system" onClick={() => setSystem(other)}>{other === "Mac" ? "On a Mac?" : "On Windows?"}</button>
            <button type="button" className="key" onClick={onClose}>Cancel</button>
            <button className="key main">Open window</button>
          </div>
        </form>
      )}
    </dialog>
  );
}

/** The window as it will look, with the steps where they happen. */
function Picture({ system, path }: { system: System; path: string }): ReactNode {
  const mac = system === "Mac";
  const end = path.split(/[\\/]/).slice(-3).join(mac ? "/" : "\\");
  return (
    <svg className="picture" viewBox="0 0 440 150" role="img" aria-label={mac ? "The window with the location pasted in the middle and Upload at the bottom right" : "The window with the location pasted at the bottom, next to Folder"}>
      <rect className="window" x="1" y="1" width="438" height="148" rx="8" />
      <path className="title" d="M1 24V9a8 8 0 0 1 8-8h422a8 8 0 0 1 8 8v15z" />
      {mac ? <g className="dots"><circle cx="15" cy="12.5" r="4" /><circle cx="28" cy="12.5" r="4" /><circle cx="41" cy="12.5" r="4" /></g> : <path className="cross" d="M418 8l9 9M427 8l-9 9" />}
      {!mac && <text x="12" y="17">Select folder to upload</text>}
      {[0, 1, 2].map((row) => (
        <g key={row} className="row" transform={`translate(0 ${34 + 20 * row})`}>
          <rect x="14" y="2" width={[58, 44, 52][row]} height="7" rx="3" />
          <path className="folder" d="M112 1h6l2 2h9v10h-17z" />
          <rect x="136" y="4" width={[92, 124, 76][row]} height="7" rx="3" />
        </g>
      ))}
      {mac ? (
        <>
          <rect className="field" x="70" y="42" width="300" height="34" rx="8" />
          <text className="pasted" x="84" y="64">{`…/${end}`}</text>
          <Badge x={70} y={42} n={3} />
          <rect className="button" x="352" y="118" width="74" height="22" rx="6" /><text className="on" x="389" y="133">Upload</text>
          <Badge x={352} y={118} n={4} />
        </>
      ) : (
        <>
          <path className="foot" d="M1 96h438v45a8 8 0 0 1-8 8H9a8 8 0 0 1-8-8z" />
          <text x="22" y="114">Folder:</text>
          <rect className="field" x="70" y="101" width="356" height="19" rx="3" />
          <text className="pasted" x="80" y="115">{`…\\${end}`}</text>
          <Badge x={70} y={101} n={2} />
          <rect className="button" x="352" y="125" width="74" height="19" rx="4" /><text className="on" x="389" y="138.5">Upload</text>
          <Badge x={352} y={127} n={3} />
        </>
      )}
    </svg>
  );
}
const Badge = ({ x, y, n }: { x: number; y: number; n: number }): ReactNode => <g className="badge"><circle cx={x} cy={y} r="9" /><text x={x} y={y + 4.2}>{n}</text></g>;
