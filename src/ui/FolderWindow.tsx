// FM8 to FS1R, by Wouter van Nifterick
import type { ReactNode } from "react";

import type { System } from "./Find";

/** The system's own window to choose a folder in, as it will look, with the steps where they happen. */
export const FolderWindow = ({ system, path }: { system: System; path: string }): ReactNode => (system === "Mac" ? <Mac path={path} /> : <Windows path={path} />);

const Badge = ({ x, y, n }: { x: number; y: number; n: number }): ReactNode => <g className="badge"><circle cx={x} cy={y} r="10" /><text x={x} y={y + 4.5}>{n}</text></g>;
const Text = ({ x, y, children, is = "" }: { x: number; y: number; children: string; is?: string }): ReactNode => <text x={x} y={y} className={is}>{children}</text>;

const YellowFolder = ({ x, y }: { x: number; y: number }): ReactNode => (
  <g transform={`translate(${x} ${y})`}><path fill="#e8a33d" d="M0 2.5A1.5 1.5 0 0 1 1.5 1H5l1.8 1.8H14A1.5 1.5 0 0 1 15.5 4.3V11H0z" /><path fill="#ffd36b" d="M0 5h15.5v6.5A1.5 1.5 0 0 1 14 13H1.5A1.5 1.5 0 0 1 0 11.5z" /></g>
);
const BlueFolder = ({ x, y }: { x: number; y: number }): ReactNode => (
  <g transform={`translate(${x} ${y})`}><path fill="#3fa3dc" d="M0 2A1.5 1.5 0 0 1 1.5.500H5L6.5 2H13.5A1.5 1.5 0 0 1 15 3.5V10H0z" /><path fill="#6cc4f2" d="M0 4h15v6.5a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 0 10.5z" /></g>
);

/** Windows 11: the address above, folders in the middle, the field and the buttons below. */
function Windows({ path }: { path: string }): ReactNode {
  return (
    <svg className="picture windows" viewBox="0 0 480 292" role="img" aria-label="The folder window of Windows, with the location pasted in the Folder field at the bottom and Upload under it">
      <clipPath id="win"><rect x=".5" y=".5" width="479" height="291" rx="8" /></clipPath>
      <g clipPath="url(#win)">
        <rect className="frame" width="480" height="292" />
        <rect className="face" y="68" width="480" height="146" />
        <Text x={14} y={20}>Select Folder to Upload</Text>
        <path className="line" d="M456 11l9 9M465 11l-9 9" />
        <path className="line" d="M23 45h-9m4-4l-4 4 4 4M38 45h9m-4-4l4 4-4 4M69 50v-9m-4 4l4-4 4 4" />
        <rect className="box" x="86" y="33" width="250" height="24" rx="4" />
        <rect x="94" y="39" width="10" height="12" rx="1.5" fill="#5b9bd5" /><path stroke="#fff" d="M96.5 43h5M96.5 46h5" />
        <path className="line" d="M112 42l3 3-3 3" /><Text x={122} y={49}>Documents</Text>
        <rect className="box" x="344" y="33" width="122" height="24" rx="4" /><Text x={353} y={49} is="dim">Search Docum…</Text>
        <circle className="line" cx="453" cy="44" r="3.5" /><path className="line" d="M455.5 46.5l3 3" />
        <path className="rule" d="M0 68h480M130 68v146M0 214h480" />
        <path fill="none" stroke="#2f9bff" strokeWidth="1.5" d="M14 82h12v8H14zM18 93h4" /><Text x={36} y={92}>Desktop</Text>
        <path fill="none" stroke="#1fae7a" strokeWidth="1.5" d="M20 104v9m-4-4l4 4 4-4M15 116h10" /><Text x={36} y={115}>Downloads</Text>
        <rect className="chosen" x="5" y="123" width="120" height="22" rx="4" />
        <rect x="15" y="128" width="10" height="12" rx="1.5" fill="#5b9bd5" /><path stroke="#fff" d="M17.5 132h5M17.5 135h5" /><Text x={36} y={138}>Documents</Text>
        <rect x="14" y="152" width="12" height="10" rx="1.5" fill="#2f9bff" /><path fill="#fff" d="M15 161l3.5-4 2.5 2.5 1.5-1.5 2.5 3z" /><Text x={36} y={161}>Pictures</Text>
        <circle cx="20" cy="180" r="6" fill="#e0574f" /><path fill="none" stroke="#fff" d="M18.5 183v-5.5l4-1v5" /><Text x={36} y={184}>Music</Text>
        <Text x={148} y={86} is="dim">Name</Text><Text x={330} y={86} is="dim">Date modified</Text>
        <path className="rule" d="M318 74v18M136 94h336" />
        {[["Ableton", "08/06/2025"], ["Image-Line", "05/01/2026"], ["Native Instruments", "03/03/2026"], ["Recordings", "12/11/2026"], ["Steinberg", "28/07/2026"]].map(([name, date], i) => (
          <g key={name}><YellowFolder x={146} y={99 + 22 * i} /><Text x={170} y={110 + 22 * i}>{name!}</Text><Text x={330} y={110 + 22 * i} is="dim">{date!}</Text></g>
        ))}
        <Text x={16} y={238}>Folder:</Text>
        <rect className="box" x="62" y="223" width="404" height="24" rx="4" /><path className="accent" d="M64 246.5h400" />
        <Text x={71} y={239} is="pasted">{path}</Text>
        <rect className="button go" x="276" y="257" width="92" height="25" rx="4" /><Text x={322} y={274} is="mid on">Upload</Text>
        <rect className="button" x="375" y="257" width="91" height="25" rx="4" /><Text x={420.5} y={274} is="mid">Cancel</Text>
      </g>
      <rect className="edge" x=".5" y=".5" width="479" height="291" rx="8" />
      <Badge x={62} y={223} n={2} /><Badge x={276} y={257} n={3} />
    </svg>
  );
}

/** macOS: favourites on the left, and the panel ⇧⌘G brings over the folders. */
function Mac({ path }: { path: string }): ReactNode {
  return (
    <svg className="picture mac" viewBox="0 0 480 292" role="img" aria-label="The folder window of a Mac, with the location pasted in the panel in the middle and Upload at the bottom right">
      <clipPath id="mac"><rect x=".5" y=".5" width="479" height="291" rx="11" /></clipPath>
      <g clipPath="url(#mac)">
        <rect className="face" width="480" height="292" />
        <rect className="side" width="122" height="292" />
        <Text x={14} y={24} is="dim small">Favorites</Text>
        {["Applications", "Desktop", "Documents", "Downloads"].map((name, i) => (
          <g key={name}>
            {i === 2 && <rect className="chosen" x="7" y={76} width="108" height="22" rx="5" />}
            <path className="blue" transform={`translate(15 ${35 + 22 * i})`} d={["M2 11L6 1l4 10M1 8h10", "M.5 2h11v7H.5zM4 11.5h4", "M2 .5h5.5L10 3v8.5H2z", "M6 3v5M3.5 6L6 8.5 8.5 6M6 .5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11"][i]} />
            <Text x={35} y={46 + 22 * i}>{name}</Text>
          </g>
        ))}
        <path className="line" d="M143 18l-4 4.5 4 4.5M160 18l4 4.5-4 4.5" />
        <rect className="button" x="180" y="12" width="150" height="21" rx="5" /><BlueFolder x={187} y={16.5} /><Text x={208} y={27}>Documents</Text>
        <rect className="blueback" x="314" y="14" width="14" height="17" rx="4" /><path stroke="#fff" fill="none" d="M318.5 20.5l2.5-2.5 2.5 2.5M318.5 24.5l2.5 2.5 2.5-2.5" />
        <rect className="button" x="344" y="12" width="124" height="21" rx="5" /><circle className="line" cx="355" cy="21.5" r="3.5" /><path className="line" d="M357.5 24l3 3" /><Text x={365} y={27} is="dim">Search</Text>
        <path className="rule" d="M122 44h358M122 252h358M122 0v292" />
        <Text x={150} y={60} is="dim small">Name</Text>
        {["Ableton", "Image-Line", "Native Instruments", "Recordings", "Steinberg", "Templates", "Xfer"].map((name, i) => (
          <g key={name}>{i % 2 === 1 && <rect className="stripe" x="130" y={67 + 25 * i} width="342" height="25" rx="5" />}<BlueFolder x={150} y={73.5 + 25 * i} /><Text x={174} y={84 + 25 * i}>{name}</Text></g>
        ))}
        <rect className="button" x="328" y="261" width="66" height="22" rx="6" /><Text x={361} y={276} is="mid">Cancel</Text>
        <rect className="button go" x="402" y="261" width="66" height="22" rx="6" /><Text x={435} y={276} is="mid on">Upload</Text>
        <g className="panel">
          <rect x="36" y="104" width="408" height="82" rx="12" />
          <Text x={52} y={131} is="pasted">{path}</Text><circle className="dimmed" cx="424" cy="126.5" r="6.5" /><path className="clear" d="M421.5 124l5 5M426.5 124l-5 5" />
          <path className="rule" d="M36 145h408" />
          <rect className="blueback" x="42" y="151" width="396" height="28" rx="6" /><BlueFolder x={52} y={159} /><Text x={76} y={169.5} is="on">Sounds</Text>
        </g>
      </g>
      <rect className="edge" x=".5" y=".5" width="479" height="291" rx="11" />
      <Badge x={36} y={110} n={3} /><Badge x={402} y={261} n={4} />
    </svg>
  );
}
