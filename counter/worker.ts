// FM8 to FS1R, by Wouter van Nifterick
/**
 * Counts what the page is used for, as totals a day: visits, conversions, downloads, and a few things about each.
 * Nothing about a visitor is kept: no address, no browser, no cookie. Each thing has a total of its own, so that they
 * can't be put together again: how many visits came from a country and how many from a Mac, not how many from both.
 *
 *   POST /add      one of `Count`
 *   GET  /numbers  the totals, for whoever has the key
 *   GET  /         the page that shows them
 */
import { PAGE } from "./page";

/** The part of Cloudflare's D1 this needs. */
interface Statement {
  bind(...values: (string | number)[]): Statement;
  run(): Promise<unknown>;
  all<T>(): Promise<{ results: T[] }>;
}
export interface Env {
  DB: { prepare(sql: string): Statement };
  /** The site that may count here. */
  SITE: string;
  KEY?: string;
}
export interface Total {
  day: string;
  what: string;
  /** Which of its kind: a site, a country, a quality. Empty for the whole. */
  source: string;
  times: number;
  presets: number;
}

/** What the page may tell, and the words it has for it. Nothing else is taken. */
const WORDS = {
  /** Which visit of this browser it is. */
  visits: ["first", "2 to 5", "more"],
  place: ["factory", "own", "folder", "files", "drop"],
  quality: ["best", "quick"],
  why: ["effect", "not FM8", "FM7", "error"],
  how: ["played", "sent"],
  answer: ["FS1R", "FSVR", "curious", "other"],
} as const;
type Word<K extends keyof typeof WORDS> = (typeof WORDS)[K][number];
export type Count =
  | { what: "visit"; from?: string; visits?: Word<"visits"> }
  | { what: "added"; presets: number; place: Word<"place"> }
  | { what: "converted"; presets: number; quality?: Word<"quality"> }
  | { what: "failed"; presets: number; why: Word<"why"> }
  | { what: "downloaded"; presets: number }
  | { what: "used"; how: Word<"how"> }
  | { what: "answer"; answer: Word<"answer"> };
type Row = Pick<Total, "what" | "source" | "presets">;

/** More than anybody has: a number over it is not from the page. */
const MOST_PRESETS = 20000;
const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" });
const ROBOT = /bot|crawl|spider|headless|lighthouse|preview|curl|wget|python/i;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    const what = `${request.method} ${pathname}`;
    if (what === "POST /add") return add(request, env);
    if (what === "GET /numbers") return numbers(request, env);
    if (what === "GET /") return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'", "referrer-policy": "no-referrer", "x-robots-tag": "noindex", "x-content-type-options": "nosniff" } });
    return new Response("Not here", { status: 404 });
  },
};

async function add(request: Request, env: Env): Promise<Response> {
  if (request.headers.get("origin") !== env.SITE) return new Response("Only from the page", { status: 403 });
  const headers = { "access-control-allow-origin": env.SITE };
  if (ROBOT.test(request.headers.get("user-agent") ?? "")) return new Response(null, { status: 204, headers });
  const text = await request.text();
  const rows = text.length > 2000 ? null : rowsOf(text, request, env.SITE);
  if (!rows) return new Response("Not a count", { status: 400, headers });
  const day = DAY.format(new Date());
  await env.DB.prepare(`INSERT INTO totals (day, what, source, times, presets) VALUES ${rows.map(() => "(?, ?, ?, 1, ?)").join(", ")} ON CONFLICT (day, what, source) DO UPDATE SET times = times + 1, presets = presets + excluded.presets`)
    .bind(...rows.flatMap(({ what, source, presets }) => [day, what, source, presets]))
    .run();
  return new Response(null, { status: 204, headers });
}

/** The totals one count adds to, or null for what is none. */
function rowsOf(text: string, request: Request, own: string): Row[] | null {
  let one: Record<string, unknown> | null;
  try { one = JSON.parse(text); } catch { return null; }
  if (typeof one !== "object" || one === null) return null;
  const word = (key: keyof typeof WORDS): string | null => WORDS[key].find((word) => word === one[key]) ?? null;
  const row = (what: string, source = "", presets = 0): Row => ({ what, source, presets });
  const presets = typeof one.presets === "number" && Number.isInteger(one.presets) && one.presets >= 1 && one.presets <= MOST_PRESETS ? one.presets : null;
  const [visits, place, quality, why, how, answer] = [word("visits"), word("place"), word("quality"), word("why"), word("how"), word("answer")];
  switch (one.what) {
    case "visit": return [row("visit", siteOf(one.from, own)), row("country", countryOf(request)), row("device", deviceOf(request)), ...(visits ? [row("visits", visits)] : [])];
    case "added": return presets && place ? [row("place", place, presets), row("batch", batchOf(presets), presets)] : null;
    case "converted": return presets ? [row("converted", "", presets), ...(quality ? [row("quality", quality, presets)] : [])] : null;
    case "failed": return presets && why ? [row("failed", why, presets)] : null;
    case "downloaded": return presets ? [row("downloaded", "", presets)] : null;
    case "used": return how ? [row("used", how)] : null;
    case "answer": return answer ? [row("answer", answer)] : null;
    default: return null;
  }
}

const batchOf = (presets: number): string => (presets === 1 ? "1" : presets <= 10 ? "2 to 10" : presets <= 100 ? "11 to 100" : "more than 100");

/** Cloudflare says which country a request came from; the address it knows that by stays there. */
function countryOf(request: Request): string {
  const { country } = (request as { cf?: { country?: unknown } }).cf ?? {};
  return typeof country === "string" && /^[A-Z]{2}$/.test(country) && country !== "XX" ? country : "";
}

/** The kind of computer, and nothing more of what the browser says of itself. */
function deviceOf(request: Request): string {
  const browser = request.headers.get("user-agent") ?? "";
  if (/Android|iPhone|iPad|Mobile/.test(browser)) return "Phone or tablet";
  return ["Windows", "Mac", "Linux"].find((name) => browser.includes(name)) ?? "Other";
}

/** Only the name of the site somebody came from, not the page there. */
function siteOf(from: unknown, own: string): string {
  if (typeof from !== "string" || !/^https?:/.test(from)) return "";
  try {
    const { origin, hostname } = new URL(from);
    return origin === own ? "" : hostname.replace(/^www\./, "").slice(0, 80);
  } catch {
    return "";
  }
}

async function numbers(request: Request, env: Env): Promise<Response> {
  const headers = { "cache-control": "no-store" };
  if (!env.KEY || !(await same(request.headers.get("authorization") ?? "", `Bearer ${env.KEY}`))) return new Response("Wrong key", { status: 401, headers });
  const { results } = await env.DB.prepare("SELECT day, what, source, times, presets FROM totals ORDER BY day").all<Total>();
  return Response.json({ today: DAY.format(new Date()), totals: results }, { headers });
}

/** Takes as long for a key that is nearly right as for any other. */
async function same(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map(async (text) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))));
  return x!.reduce((off, byte, i) => off | (byte ^ y![i]!), 0) === 0;
}
