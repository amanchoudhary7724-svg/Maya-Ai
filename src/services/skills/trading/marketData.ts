/**
 * Market data from Yahoo Finance (free, no API key required).
 * Falls back gracefully if Yahoo blocks the request.
 */
import { Capacitor, CapacitorHttp } from "@capacitor/core";
import type { MarketQuote } from "./types";

const YAHOO_BASE = "https://query1.finance.yahoo.com/v8/finance/chart";
const YAHOO_HEADERS = { "User-Agent": "Mozilla/5.0 (Maya Trading Assistant)" };

// Yahoo sends no CORS headers, so the native WebView must use Capacitor's native HTTP.
async function fetchChart(url: string): Promise<any> {
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.get({ url, headers: YAHOO_HEADERS });
    return res.status >= 200 && res.status < 300 ? res.data : null;
  }
  const res = await fetch(url, { headers: YAHOO_HEADERS });
  return res.ok ? res.json() : null;
}

export async function getQuote(symbol: string): Promise<MarketQuote | null> {
  try {
    const yahooSymbol = symbol.toUpperCase().includes(".NS") || symbol.toUpperCase().includes(".BO")
      ? symbol
      : `${symbol}.NS`;
    const url = `${YAHOO_BASE}/${encodeURIComponent(yahooSymbol)}?range=1d&interval=1m&includePrePost=true`;
    const data = await fetchChart(url);
    if (!data) return null;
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
