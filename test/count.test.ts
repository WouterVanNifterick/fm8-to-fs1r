// FM8 to FS1R, by Wouter van Nifterick
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import worker, { type Env, type Total } from "../counter/worker";

const SITE = "https://example.github.io";

describe("the page", () => {
  const kept = new Map<string, string>();
  const tab = new Map<string, string>();
  const storage = (map: Map<string, string>) => ({ getItem: (key: string) => map.get(key) ?? null, setItem: (key: string, value: string) => map.set(key, value), removeItem: (key: string) => map.delete(key) });
  beforeEach(() => { kept.clear(); tab.clear(); });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });
  /** What it sends for a visit and a conversion. */
  async function sends({ counter = "https://counter.example", hostname = "example.github.io", hash = "", webdriver = false } = {}): Promise<unknown[]> {
    const sent: unknown[] = [];
    vi.resetModules();
    vi.stubEnv("VITE_COUNTER", counter);
    vi.stubGlobal("location", { hostname, hash });
    vi.stubGlobal("document", { referrer: "https://forum.example/a" });
    vi.stubGlobal("localStorage", storage(kept));
    vi.stubGlobal("sessionStorage", storage(tab));
    vi.stubGlobal("navigator", { webdriver });
    vi.stubGlobal("fetch", async (address: string, { body }: { body: string }) => { sent.push([address, JSON.parse(body)]); return new Response(); });
    const { count, countVisit } = await import("../src/ui/count");
    countVisit();
    count({ what: "converted", presets: 3 });
    return sent;
  }
  const converted = ["https://counter.example/add", { what: "converted", presets: 3 }];

  it("tells of a visit once a tab, and of what was done", async () => {
    expect(await sends()).toEqual([["https://counter.example/add", { what: "visit", visits: "first", from: "https://forum.example/a" }], converted]);
    expect(await sends()).toEqual([converted]);
  });
  it("tells only whether a browser came once, a few times or often", async () => {
    const seen: string[] = [];
    for (let i = 0; i < 7; i++) {
      tab.clear();
      seen.push((await sends() as [string, { visits: string }][])[0]![1].visits);
    }
    expect(seen).toEqual(["first", "2 to 5", "2 to 5", "2 to 5", "2 to 5", "more", "more"]);
  });
  it("tells the kind of a refusal, never its words", async () => {
    const { kindOf } = await import("../src/ui/count");
    expect(["none of the operators sounds", "not a Native Instruments file", "Secret Bass.nfm8 broke"].map(kindOf)).toEqual(["effect", "not FM8", "error"]);
  });
  it("sends nothing without a counter, from this computer or from an automatic browser", async () => {
    expect(await sends({ counter: "" })).toEqual([]);
    expect(await sends({ hostname: "localhost" })).toEqual([]);
    expect(await sends({ webdriver: true })).toEqual([]);
  });
  it("leaves out whoever asked for it, also the next time", async () => {
    expect(await sends({ hash: "#not-me" })).toEqual([]);
    expect(await sends()).toEqual([]);
    expect([...kept.keys()]).toEqual(["not me"]);
    expect(tab.size).toBe(0);
  });
});

describe("the counter", () => {
  let env: Env;
  beforeEach(() => {
    const db = new DatabaseSync(":memory:");
    db.exec(readFileSync(new URL("../counter/schema.sql", import.meta.url), "utf8"));
    const prepare = (sql: string) => {
      let bound: (string | number)[] = [];
      const statement = { bind: (...values: (string | number)[]) => { bound = values; return statement; }, run: async () => db.prepare(sql).run(...bound), all: async <T>() => ({ results: db.prepare(sql).all(...bound) as T[] }) };
      return statement;
    };
    env = { DB: { prepare }, SITE, KEY: "a key" };
  });
  const add = async (body: unknown, headers: Record<string, string> = {}): Promise<number> =>
    (await worker.fetch(new Request("https://counter.example/add", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { origin: SITE, "user-agent": "Mozilla/5.0 Firefox/140.0", ...headers } }), env)).status;
  const wholes = new Set(["visit", "converted", "downloaded"]);
  const numbers = (key?: string) => worker.fetch(new Request("https://counter.example/numbers", { headers: key ? { authorization: `Bearer ${key}` } : {} }), env);
  const totals = async () => ((await (await numbers("a key")).json()) as { totals: Total[] }).totals.map(({ what, source, times, presets }) => [what, source, times, presets]);

  it("adds up a day, by the site visitors came from", async () => {
    for (const from of ["https://www.forum.example/a?who=me", "https://forum.example/b", undefined, `${SITE}/fm8-to-fs1r/`, "javascript:1", 5]) expect(await add({ what: "visit", from })).toBe(204);
    await add({ what: "converted", presets: 12 });
    await add({ what: "converted", presets: 30 });
    await add({ what: "downloaded", presets: 30 });
    expect((await totals()).filter(([what]) => wholes.has(what as string))).toEqual([["converted", "", 2, 42], ["downloaded", "", 1, 30], ["visit", "", 4, 0], ["visit", "forum.example", 2, 0]]);
  });
  it("adds a total for each thing, not for them together", async () => {
    const from = new Request("https://counter.example/add", { method: "POST", body: '{"what":"visit","visits":"first"}', headers: { origin: SITE, "user-agent": "Mozilla/5.0 (Macintosh)" } });
    await worker.fetch(Object.assign(from, { cf: { country: "NL" } }), env);
    await add({ what: "visit", visits: "somebody" }, { "user-agent": "Mozilla/5.0 (iPhone; like Mac OS X) Mobile" });
    for (const one of [{ what: "added", presets: 1, place: "own" }, { what: "added", presets: 11, place: "own" }, { what: "converted", presets: 9, quality: "best" }, { what: "failed", presets: 3, why: "effect" }, { what: "used", how: "sent" }, { what: "answer", answer: "FS1R" }]) expect(await add(one)).toBe(204);
    expect(await totals()).toEqual([["answer", "FS1R", 1, 0], ["batch", "1", 1, 1], ["batch", "11 to 100", 1, 11], ["converted", "", 1, 9], ["country", "", 1, 0], ["country", "NL", 1, 0], ["device", "Mac", 1, 0], ["device", "Phone or tablet", 1, 0], ["failed", "effect", 1, 3], ["place", "own", 2, 12], ["quality", "best", 1, 9], ["used", "sent", 1, 0], ["visit", "", 2, 0], ["visits", "first", 1, 0]]);
  });
  it("takes nothing else", async () => {
    for (const wrong of ["", "null", "[]", "{", { what: "other" }, { what: "converted" }, { what: "converted", presets: 0 }, { what: "converted", presets: 1.5 }, { what: "converted", presets: "5" }, { what: "downloaded", presets: 1e9 }, { what: "visit", from: "x".repeat(3000) }, { what: "used", how: "Secret Bass" }, { what: "answer", answer: "my name" }, { what: "failed", presets: 1, why: "Secret Bass" }, { what: "added", presets: 1 }]) expect(await add(wrong)).toBe(400);
    expect(await add({ what: "visit" }, { origin: "https://elsewhere.example" })).toBe(403);
    expect(await add({ what: "visit" }, { "user-agent": "Googlebot/2.1" })).toBe(204);
    expect(await totals()).toEqual([]);
  });
  it("shows the numbers only for the key", async () => {
    for (const key of [undefined, "a kez", "a ke", "a keys"]) expect((await numbers(key)).status).toBe(401);
    env.KEY = undefined;
    expect((await numbers("undefined")).status).toBe(401);
  });
  it("lets the page's site send, and has a page of its own", async () => {
    const answer = await worker.fetch(new Request("https://counter.example/add", { method: "POST", body: '{"what":"visit"}', headers: { origin: SITE } }), env);
    expect(answer.headers.get("access-control-allow-origin")).toBe(SITE);
    expect((await worker.fetch(new Request("https://counter.example/"), env)).headers.get("content-type")).toContain("text/html");
    expect((await worker.fetch(new Request("https://counter.example/other"), env)).status).toBe(404);
  });
});
