// FM8 to FS1R, by Wouter van Nifterick
/** Tells our counter (`counter/`) what the page is used for. Never a name, of a preset or of anybody. */
import type { Count } from "../../counter/worker";

const COUNTER = (import.meta.env.VITE_COUNTER ?? "").trim();
const COUNTS = COUNTER !== "";

/** What this browser remembers, where it remembers anything. */
function kept(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function keep(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* a browser that keeps nothing */ }
}

/** From now on nothing is counted in this browser. The page's address with #not-me does the same. */
export function leaveOut(): void {
  keep("not me", "yes");
  try { localStorage.removeItem("visits"); } catch { /* nothing kept */ }
}
export function isCounted(): boolean {
  if (!COUNTS || /^(localhost|127\.|\[::1)/.test(location.hostname) || navigator.webdriver) return false;
  if (location.hash === "#not-me") leaveOut();
  return kept("not me") === null;
}

export function count(one: Count): void {
  if (!isCounted()) return;
  // As plain text the browser sends it at once, without asking the counter first. No network: then it isn't counted.
  void fetch(`${COUNTER}/add`, { method: "POST", body: JSON.stringify(one), headers: { "content-type": "text/plain" }, credentials: "omit", referrerPolicy: "no-referrer", keepalive: true }).catch(() => {});
}

/** A visit: once for as long as the tab is open, however often the page is loaded again in it. */
export function countVisit(): void {
  if (!isCounted()) return;
  try {
    if (sessionStorage.getItem("counted")) return;
    sessionStorage.setItem("counted", "yes");
  } catch { /* counted each time then */ }
  // The number itself stays in the browser.
  const visit = (Number(kept("visits")) || 0) + 1;
  keep("visits", String(visit));
  count({ what: "visit", visits: visit === 1 ? "first" : visit <= 5 ? "2 to 5" : "more", ...(document.referrer && { from: document.referrer }) });
}

const used = new Set<string>();
/** Something somebody did with the page: once, until it is loaded again. */
export function countUse(how: "played" | "sent"): void {
  if (used.has(how)) return;
  used.add(how);
  count({ what: "used", how });
}

type Failure = Extract<Count, { what: "failed" }>["why"];
/** The kind of a refusal; its own words may have a name in them. */
export function kindOf(reason: string): Failure {
  if (/none of the operators|no operator/.test(reason)) return "effect";
  if (/^not a Native Instruments|not FM8's|no packed preset|no application chunk/.test(reason)) return "not FM8";
  return "error";
}

/** The question what a pack is for is asked until a browser has answered or skipped it. */
export const mayAsk = (): boolean => isCounted() && kept("asked") === null;
export function answer(answer: Extract<Count, { what: "answer" }>["answer"] | null): void {
  keep("asked", "yes");
  if (answer) count({ what: "answer", answer });
}
