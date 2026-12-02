import { afterEach, describe, expect, it, vi } from "vitest";
import { getMultipleQuotes, getQuote } from "./marketData";

const chartBody = {
  chart: {
    result: [
      {
        meta: {
          regularMarketPrice: 105,
          previousClose: 100,
          high: 106,
          low: 99,
          open: 101,
        },
        indicators: { quote: [{ close: [104, 105], volume: [10, 20] }] },
      },
    ],
  },
};

function stubFetch(impl: (url: string) => unknown) {
  const mock = vi.fn(async (url: string) => impl(url));
  vi.stubGlobal("fetch", mock);
  return mock;
}

const ok = (body: unknown) => ({ ok: true, json: async () => body });

afterEach(() => vi.unstubAllGlobals());

describe("getQuote", () => {
  it("defaults to the NSE listing and maps the Yahoo chart payload", async () => {
    const fetchMock = stubFetch(() => ok(chartBody));

    const quote = await getQuote("reliance");

    expect(fetchMock.mock.calls[0][0]).toContain("/reliance.NS?");
    expect(quote).toMatchObject({
      symbol: "reliance",
      price: 105,
      change: 5,
      changePercent: 5,
      volume: 20,
      high: 106,
      low: 99,
      open: 101,
      previousClose: 100,
    });
  });

  it("keeps an explicit .BO listing", async () => {
    const fetchMock = stubFetch(() => ok(chartBody));

    await getQuote("infy.BO");

    expect(fetchMock.mock.calls[0][0]).toContain("/infy.BO?");
  });

  it("returns null on a non-OK response or an empty chart", async () => {
    stubFetch(() => ({ ok: false, json: async () => ({}) }));
    expect(await getQuote("RELIANCE")).toBeNull();

    stubFetch(() => ok({ chart: { result: [] } }));
    expect(await getQuote("RELIANCE")).toBeNull();
  });

  it("returns null instead of throwing when the network fails", async () => {
    stubFetch(() => {
      throw new TypeError("network down");
    });
    await expect(getQuote("RELIANCE")).resolves.toBeNull();
  });
});

describe("getMultipleQuotes", () => {
  it("keeps only the symbols that resolved", async () => {
    stubFetch((url) =>
      url.includes("BAD.NS") ? { ok: false, json: async () => ({}) } : ok(chartBody)
    );

    const quotes = await getMultipleQuotes(["GOOD", "BAD"]);

    expect([...quotes.keys()]).toEqual(["GOOD"]);
    expect(quotes.get("GOOD")?.price).toBe(105);
  });
});
