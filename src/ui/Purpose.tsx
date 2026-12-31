// FM8 to FS1R, by Wouter van Nifterick
import { useState, type ReactNode } from "react";

import { answer, mayAsk } from "./count";

const ANSWERS = [["FS1R", "A real FS1R"], ["FSVR", "FSVR"], ["curious", "Just curious"], ["other", "Something else"]] as const;

/** Asks once, after the first download, what the pack is for. */
export function Purpose(): ReactNode {
  const [state, setState] = useState<"asks" | "thanks" | "away">(() => (mayAsk() ? "asks" : "away"));
  const say = (what: (typeof ANSWERS)[number][0] | null): void => {
    answer(what);
    setState(what ? "thanks" : "away");
  };
  if (state === "away") return null;
  if (state === "thanks") return <p className="purpose" role="status">Thanks!</p>;
  return (
    <section className="purpose" aria-labelledby="purpose">
      <h2 id="purpose">What will you use it for?</h2>
      <button type="button" className="link" onClick={() => say(null)}>Skip</button>
      <div>{ANSWERS.map(([what, text]) => <button key={what} type="button" className="key" onClick={() => say(what)}>{text}</button>)}</div>
    </section>
  );
}
