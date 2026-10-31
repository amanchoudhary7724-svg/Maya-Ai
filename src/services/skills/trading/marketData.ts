/**
 * Market data from Yahoo Finance (free, no API key required).
 * Falls back gracefully if Yahoo blocks the request.
 */
import type { MarketQuote } from "./types";

const YAHOO_BASE = "https://query1.finance.yahoo.com/v8/finance/chart";

export async function getQuote(symbol: string): Promise<MarketQuote | null> {
  try {
    const yahooSymbol = symbol.toUpperCase().includes(".NS") || symbol.toUpperCase().includes(".BO")
      ? symbol
      : `${symbol}.NS`;
    const url = `${YAHOO_BASE}/${encodeURIComponent(yahooSymbol)}?range=1d&interval=1m&includePrePost=true`;
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (Maya Trading Assistant)" },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const result = data.chart?.result?.[0];
    if (!result) return null;
    const meta = result.meta;
    const indicators = result.indicators?.quote?.[0] || {};
    const closes = indicators.close || [];
    const currentPrice = closes[closes.length - 1] ?? meta.regularMarketPrice ?? 0;
    const previousClose = meta.previousClose ?? currentPrice;
    const change = currentPrice - previousClose;
    const changePercent = previousClose ? (change / previousClose) * 100 : 0;
    const volumes = indicators.volume || [];
    const volume = volumes[volumes.length - 1] ?? 0;
    return {
      symbol,
      price: currentPrice,
      change,
      changePercent,
      volume,
      high: meta.high ?? currentPrice,
      low: meta.low ?? currentPrice,
      open: meta.open ?? currentPrice,
      previousClose,
      timestamp: Date.now(),
    };
  } catch (error) {
    console.error("Market data fetch failed:", error);
    return null;
  }
}

export async function getMultipleQuotes(symbols: string[]): Promise<Map<string, MarketQuote>> {
  const results = new Map<string, MarketQuote>();
  await Promise.all(
    symbols.map(async (s) => {
      const q = await getQuote(s);
      if (q) results.set(s, q);
    })
  );
  return results;
}
