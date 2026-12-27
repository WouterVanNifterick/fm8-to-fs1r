// FM8 to FS1R, by Wouter van Nifterick
import { useState, type ReactNode } from "react";

import type { Unit } from "../midi/link";

import type { Hardware } from "./useUnit";

const portOf = ({ output, device }: Unit): string => `${output.name ?? "MIDI port"}, device ${device + 1}`;

/** The strip for a hardware FS1R: finds it, says what it got, and what it is played from. */
export function UnitBar({ hardware }: { hardware: Hardware }): ReactNode {
  const { state, unit, units, inputs, sent, played } = hardware;
  const ready = state === "ready" && unit;
  return (
    <section className="unit" aria-label="Hardware FS1R">
      <i className={`lamp${ready ? " on" : state === "searching" ? " busy" : ""}`} key={ready ? played % 2 : "off"} />
      <div className="says" role="status">
        <b>{ready ? `FS1R on ${portOf(unit)}` : state === "searching" ? "Looking for your FS1R" : state === "missing" ? "No FS1R answered" : "Hardware FS1R"}</b>
        <span className={sent?.failed ? "bad" : ""}>{textOf(hardware)}</span>
        {sent && !sent.failed && sent.done < 1 && <i className="sending" style={{ width: `${100 * sent.done}%` }} />}
      </div>
      {ready && (
        <>
          {units.length > 1 && (
            <label>Unit <select value={units.indexOf(unit)} onChange={({ target }) => hardware.use(units[Number(target.value)]!)}>{units.map((one, i) => <option key={one.output.id} value={i}>{portOf(one)}</option>)}</select></label>
          )}
          <label>Play from <select id="play-from" value={hardware.from} onChange={({ target }) => hardware.playFrom(target.value)}>
            <option value="all">All MIDI inputs</option>
            {inputs.map((input) => <option key={input.id} value={input.id}>{input.name}</option>)}
            <option value="off">Off</option>
          </select></label>
          <label className="switch"><input type="checkbox" id="auto" checked={hardware.auto} onChange={({ target }) => hardware.setAuto(target.checked)} /><span />Send on select</label>
        </>
      )}
      {state === "missing" && <ByHand hardware={hardware} />}
      {state !== "none here" && <button type="button" className={ready ? "key" : "key main"} id="connect" disabled={state === "searching"} onClick={hardware.connect}>{state === "off" || state === "refused" ? "Connect FS1R" : "Search again"}</button>}
    </section>
  );
}

function textOf({ state, sent, auto, outputs }: Hardware): string {
  if (state === "none here") return "This browser can't use MIDI. Chrome, Edge and Firefox can.";
  if (state === "refused") return "The browser blocked MIDI. Allow it for this page and try again.";
  if (state === "searching") return `Asking ${outputs.length} MIDI ${outputs.length === 1 ? "output" : "outputs"}`;
  if (state === "missing") return "Its MIDI OUT has to be connected too, and SysEx receive switched on. Or choose the port yourself.";
  if (state === "off") return "Send patches to it from here, and play it from your keyboard.";
  if (sent?.failed) return `Couldn't send ${sent.name}. ${sent.failed}.`;
  if (sent) return sent.done < 1 ? `Sending ${sent.name}` : `Playing ${sent.name}`;
  return auto ? "Select a patch to send it" : "Press Send to send a patch";
}

/** For one whose answers don't get back to the computer. */
function ByHand({ hardware: { outputs, use } }: { hardware: Hardware }): ReactNode {
  const [device, setDevice] = useState(0);
  if (outputs.length === 0) return null;
  return (
    <>
      <label>Device <select value={device} onChange={({ target }) => setDevice(Number(target.value))}>{Array.from({ length: 16 }, (_, i) => <option key={i} value={i}>{i + 1}</option>)}</select></label>
      <label>Port <select value="" onChange={({ target }) => { const output = outputs.find(({ id }) => id === target.value); if (output) use({ output, input: null, device, channel: null }); }}>
        <option value="">Choose</option>
        {outputs.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></label>
    </>
  );
}
