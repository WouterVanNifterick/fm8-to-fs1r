// FM8 to FS1R, by Wouter van Nifterick
import { afterEach, describe, expect, it, vi } from "vitest";

import { addressOf, rangeOf } from "../src/ui/count";

describe("what is counted", () => {
  it("is a number as a range", () => {
    expect([1, 2, 10, 11, 50, 200, 201, 1000, 1155].map(rangeOf)).toEqual(["1", "2 to 10", "2 to 10", "11 to 50", "11 to 50", "51 to 200", "201 to 1000", "201 to 1000", "over 1000"]);
  });

  it("is a visit with where it came from, or an event without", () => {
    const visit = new URL(addressOf("some-site", { referrer: "https://example.com/a?b", width: 1920 }));
    expect(visit.origin + visit.pathname).toBe("https://some-site.goatcounter.com/count");
    expect([visit.searchParams.get("p"), visit.searchParams.get("r"), visit.searchParams.get("s"), visit.searchParams.get("e")]).toEqual(["/", "https://example.com/a?b", "1920", null]);
    const event = new URL(addressOf("some-site", { event: "converted 2 to 10", referrer: "https://example.com", width: 1920 })).searchParams;
    expect([event.get("p"), event.get("e"), event.get("r")]).toEqual(["converted 2 to 10", "true", null]);
  });
});

describe("counting", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); });
  const kept = new Map<string, string>();
  /** What a page at an address sends for a visit and an event. */
  async function sends({ site = "some-site", hostname = "example.github.io", hash = "", webdriver = false } = {}): Promise<(string | null)[]> {
    const sent: (string | null)[] = [];
    vi.resetModules();
    vi.stubEnv("VITE_GOATCOUNTER", site);
    vi.stubGlobal("location", { hostname, hash });
    vi.stubGlobal("screen", { width: 1920 });
    vi.stubGlobal("document", { referrer: "" });
    vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) });
    vi.stubGlobal("navigator", { webdriver, sendBeacon: (address: string) => sent.push(new URL(address).searchParams.get("p")) > 0 });
    const { count } = await import("../src/ui/count");
    count();
    count("downloaded 1");
    return sent;
  }

  it("sends a visit and what was done", async () => expect(await sends()).toEqual(["/", "downloaded 1"]));
  it("sends nothing without a site name, from this computer or from an automatic browser", async () => {
    expect(await sends({ site: "" })).toEqual([]);
    expect(await sends({ hostname: "localhost" })).toEqual([]);
    expect(await sends({ webdriver: true })).toEqual([]);
  });
  it("leaves out whoever asked for it, also the next time", async () => {
    expect(await sends({ hash: "#not-me" })).toEqual([]);
    expect(await sends()).toEqual([]);
  });
});
