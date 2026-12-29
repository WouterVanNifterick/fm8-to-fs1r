// FM8 to FS1R, by Wouter van Nifterick
/** Tells our counter (`counter/`) of a visit, a conversion or a download: how many presets, and nothing else of them. */

const COUNTER = (import.meta.env.VITE_COUNTER ?? "").trim();
export const COUNTS = COUNTER !== "";

export type Count = { what: "visit"; from?: string } | { what: "converted" | "downloaded"; presets: number };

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

export function count(one: Count): void {
  if (!COUNTS || leftOut()) return;
  // As plain text the browser sends it at once, without asking the counter first. No network: then it isn't counted.
  void fetch(`${COUNTER}/add`, { method: "POST", body: JSON.stringify(one), headers: { "content-type": "text/plain" }, credentials: "omit", referrerPolicy: "no-referrer", keepalive: true }).catch(() => {});
}

/** A visit: once for as long as the tab is open, however often the page is loaded again in it. */
export function countVisit(): void {
  try {
    if (sessionStorage.getItem("counted")) return;
    sessionStorage.setItem("counted", "yes");
  } catch { /* counted each time then */ }
  count({ what: "visit", ...(document.referrer && { from: document.referrer }) });
}
