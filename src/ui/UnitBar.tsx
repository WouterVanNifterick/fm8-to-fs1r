// FM8 to FS1R, by Wouter van Nifterick
import { useState, type ReactNode } from "react";

import type { Unit } from "../midi/link";

import type { Hardware } from "./useUnit";

const portOf = ({ output, device }: Unit): string => `${output.name ?? "MIDI port"}, device ${device + 1}`;

/** The strip for MIDI: what is played from, and the hardware FS1R where there is one. */
export function UnitBar({ hardware }: { hardware: Hardware }): ReactNode {
  const { state, unit, units, inputs, sent, played } = hardware;
  const [byHand, setByHand] = useState(false);
  const ready = state === "ready" && unit;
  const plays = ready || state === "missing";
  return (
    <section className={`unit${ready ? " ready" : ""}`} aria-label="MIDI">
      <i className={`lamp${plays && (ready || inputs.length > 0) ? " on" : state === "searching" ? " busy" : ""}`} key={plays ? played % 2 : "off"} />
      <p className="says" role="status">
        <b>{ready ? `FS1R on ${portOf(unit)}` : state === "missing" ? (inputs.length > 0 ? "MIDI keyboard ready" : "No MIDI keyboard found") : "MIDI"}</b>{" "}
        <span className={sent?.failed ? "bad" : ""}>{textOf(hardware)}</span>
      </p>
      {ready && units.length > 1 && <select aria-label="Which FS1R" value={units.indexOf(unit)} onChange={({ target }) => hardware.use(units[Number(target.value)]!)}>{units.map((one, i) => <option key={one.output.id} value={i}>{portOf(one)}</option>)}</select>}
      {plays && inputs.length > 0 && (
        <select id="play-from" aria-label="Play from" title="What you play from" value={hardware.from} onChange={({ target }) => hardware.playFrom(target.value)}>
          <option value="all">All MIDI inputs</option>
          {inputs.map((input) => <option key={input.id} value={input.id}>{input.name}</option>)}
          <option value="off">No MIDI input</option>
        </select>
      )}
      {ready && (
        <>
          <select id="plays-on" aria-label="Keys play" title="What your keys play" value={hardware.playsOn} onChange={({ target }) => hardware.setPlaysOn(target.value as Hardware["playsOn"])}>
            <option value="fs1r">Keys play the FS1R</option>
            <option value="page">Keys play this page</option>
          </select>
          <label className="switch"><input type="checkbox" id="auto" checked={hardware.auto} onChange={({ target }) => hardware.setAuto(target.checked)} /><span />Send on select</label>
        </>
      )}
      {state === "missing" && hardware.outputs.length > 0 && (byHand ? <ByHand hardware={hardware} /> : <button type="button" className="link" onClick={() => setByHand(true)}>Set FS1R port</button>)}
      {plays && <button type="button" className="again" aria-label="Search again" title="Search again" onClick={hardware.connect}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16 10a6 6 0 1 1-2-4.5M14.5 2v4h-4" /></svg></button>}
      {(state === "off" || state === "refused" || state === "searching") && <button type="button" className="key" id="connect" disabled={state === "searching"} onClick={hardware.connect}>Connect MIDI</button>}
    </section>
  );
}

function textOf({ state, sent, auto, outputs }: Hardware): string {
  if (state === "none here") return "This browser can't use MIDI. Chrome, Edge and Firefox can.";
  if (state === "refused") return "The browser blocked it. Allow it for this page and try again.";
  if (state === "searching") return `Asking ${outputs.length} ${outputs.length === 1 ? "output" : "outputs"} for an FS1R`;
  if (state === "missing") return "No FS1R answered. It needs both MIDI cables.";
  if (state === "off") return "For your keyboard and a hardware FS1R";
  if (sent?.failed) return `Couldn't send ${sent.name}. ${sent.failed}.`;
  if (sent) return sent.done < 1 ? `Sending ${sent.name}` : `Playing ${sent.name}`;
  return auto ? "Select a patch to send it" : "Press Send to send a patch";
}

/** For one whose answers don't get back to the computer. */
function ByHand({ hardware: { outputs, use } }: { hardware: Hardware }): ReactNode {
  const [device, setDevice] = useState(0);
  return (
    <>
      <select aria-label="Device number" value={device} onChange={({ target }) => setDevice(Number(target.value))}>{Array.from({ length: 16 }, (_, i) => <option key={i} value={i}>Device {i + 1}</option>)}</select>
      <select aria-label="Port of the FS1R" value="" onChange={({ target }) => { const output = outputs.find(({ id }) => id === target.value); if (output) use({ output, input: null, device, channel: null }); }}>
        <option value="">Choose port</option>
        {outputs.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select>
    </>
  );
}
