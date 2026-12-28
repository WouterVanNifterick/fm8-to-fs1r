// FM8 to FS1R, by Wouter van Nifterick
/** Counts visits, conversions and downloads at GoatCounter: how many, and nothing of the presets. */

const SITE = (import.meta.env.VITE_GOATCOUNTER ?? "").trim();
export const COUNTS = SITE !== "";

const SIZES = [1, 10, 50, 200, 1000];
/** A number as the range it is in: GoatCounter counts events and adds nothing up. */
export function rangeOf(amount: number): string {
  const at = SIZES.findIndex((size) => amount <= size);
  return at === 0 ? "1" : at < 0 ? `over ${SIZES.at(-1)}` : `${SIZES[at - 1]! + 1} to ${SIZES[at]}`;
}

/** The address that counts a visit, or with `event` something that was done. */
export function addressOf(site: string, { event, referrer = "", width }: { event?: string; referrer?: string; width: number }): string {
  const what: Record<string, string> = event ? { p: event, t: event, e: "true" } : { p: "/", t: "FM8 to FS1R", ...(referrer && { r: referrer }) };
  return `https://${site}.goatcounter.com/count?${new URLSearchParams({ ...what, s: String(width), rnd: Math.random().toString(36).slice(2, 7) })}`;
}

/** Whoever opens the page with #not-me once is left out in that browser from then on. */
function leftOut(): boolean {
  if (/^(localhost|127\.|\[::1)/.test(location.hostname) || navigator.webdriver) return true;
  try {
    if (location.hash === "#not-me") localStorage.setItem("not me", "yes");
    return localStorage.getItem("not me") !== null;
  } catch {
    return false;
  }
}

export function count(event?: string): void {
  if (!COUNTS || leftOut()) return;
  const address = addressOf(SITE, { event, referrer: document.referrer, width: screen.width });
  // A blocker or no network: then it isn't counted.
  try { if (!navigator.sendBeacon(address)) new Image().src = address; } catch { /* nothing to do */ }
}
