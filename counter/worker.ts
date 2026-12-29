// FM8 to FS1R, by Wouter van Nifterick
/**
 * Counts what the page is used for: a total a day of visits, conversions and downloads, and the sites visitors came from.
 * Nothing about a visitor is kept: no address, no browser, no cookie.
 *
 *   POST /add      {"what": "visit", "from": "https://…"} or {"what": "converted" | "downloaded", "presets": 12}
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
  what: What;
  /** The site a visitor came from, or empty. */
  source: string;
  times: number;
  presets: number;
}
const WHAT = ["visit", "converted", "downloaded"] as const;
export type What = (typeof WHAT)[number];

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
  const one = text.length > 2000 ? null : read(text, env.SITE);
  if (!one) return new Response("Not a count", { status: 400, headers });
  await env.DB.prepare("INSERT INTO totals (day, what, source, times, presets) VALUES (?, ?, ?, 1, ?) ON CONFLICT (day, what, source) DO UPDATE SET times = times + 1, presets = presets + excluded.presets")
    .bind(DAY.format(new Date()), one.what, one.source, one.presets)
    .run();
  return new Response(null, { status: 204, headers });
}

function read(text: string, own: string): Pick<Total, "what" | "source" | "presets"> | null {
  let one: { what?: unknown; from?: unknown; presets?: unknown } | null;
  try { one = JSON.parse(text); } catch { return null; }
  const what = WHAT.find((name) => name === one?.what);
  if (!what) return null;
  if (what === "visit") return { what, source: siteOf(one!.from, own), presets: 0 };
  const { presets } = one!;
  return typeof presets === "number" && Number.isInteger(presets) && presets >= 1 && presets <= MOST_PRESETS ? { what, source: "", presets } : null;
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
