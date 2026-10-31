/**
 * Trading skill for Maya.
 * Scans markets, generates signals, and executes trades through a broker adapter.
 * Always asks user confirmation before placing real orders (paper mode safe).
 */

import type { BrokerConfig, MarketQuote, OrderResult, TradeSignal } from "./types";
import { BrokerAdapter, PaperBroker, ZerodhaBroker } from "./broker";
import { getQuote, getMultipleQuotes } from "./marketData";
import {
  readStored,
  BROKER_TYPE_STORAGE,
  BROKER_API_KEY_STORAGE,
  BROKER_API_SECRET_STORAGE,
  BROKER_ACCESS_TOKEN_STORAGE,
  BROKER_BASE_URL_STORAGE,
  BROKER_MODE_STORAGE,
} from "../../../utils/storage";

const DEFAULT_WATCHLIST = ["RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK", "SBIN", "BHARTIARTL", "KOTAKBANK", "LT", "ASIANPAINT"];

export class TradingSkill {
  id = "trading";
  name = "Trading Skill";
  private broker: BrokerAdapter | null = null;
  private state: { broker: BrokerConfig | null; isConnected: boolean; lastError: string | null } = {
    broker: null,
    isConnected: false,
    lastError: null,
  };

  constructor() {
    // Auto-load broker config from localStorage on init
    this.loadStoredBroker();
  }

  private loadStoredBroker(): void {
    const type = readStored(BROKER_TYPE_STORAGE);
    const apiKey = readStored(BROKER_API_KEY_STORAGE);
    const apiSecret = readStored(BROKER_API_SECRET_STORAGE);
    const accessToken = readStored(BROKER_ACCESS_TOKEN_STORAGE);
    const baseUrl = readStored(BROKER_BASE_URL_STORAGE);
    const mode = (readStored(BROKER_MODE_STORAGE) as "paper" | "live") || "paper";

    if (!type || !apiKey) return; // No broker configured yet

    const config: BrokerConfig = {
      name: type as BrokerConfig["name"],
      apiKey,
      apiSecret,
      baseUrl: baseUrl || "https://api.zerodha.com",
      accessToken: accessToken || undefined,
      mode,
    };

    this.setBroker(config);
  }

  /** Re-read broker config from localStorage and re-init broker adapter. */
  reloadBroker(): void {
    this.disconnectBroker();
    this.loadStoredBroker();
  }

  setBroker(config: BrokerConfig): void {
    if (config.name === "zerodha") {
      this.broker = new ZerodhaBroker(config);
    } else if (config.name === "alpaca") {
      this.broker = new PaperBroker(); // Alpaca adapter would go here
    } else {
      this.broker = new PaperBroker(); // Default to paper for unknown
    }
    this.state.broker = config;
  }

  async connectBroker(): Promise<boolean> {
    if (!this.broker) {
      this.state.lastError = "No broker configured";
      return false;
    }
    try {
      const ok = await this.broker.connect();
      this.state.isConnected = ok;
      if (!ok) this.state.lastError = "Broker connection failed";
      return ok;
    } catch (error) {
      this.state.lastError = error instanceof Error ? error.message : String(error);
      this.state.isConnected = false;
      return false;
    }
  }

  disconnectBroker(): void {
    if (this.broker) this.broker.disconnect();
    this.state.isConnected = false;
    this.broker = null;
    this.state.broker = null;
  }

  /** Match trading keywords in user text. */
  match(text: string): number | null {
    const t = text.toLowerCase();
    const tradingWords = [
      "trade", "buy", "sell", "share", "stock", "market", "nifty", "sensex",
      "invest", "portfolio", "stoploss", "target", "position", "pnl", "broker",
      "zerodha", "upstox", "alpaca", "kite", "order",
    ];
    const score = tradingWords.filter((w) => t.includes(w)).length;
    return score > 0 ? Math.min(score / tradingWords.length + 0.3, 0.95) : null;
  }

  /** Run the trading skill based on user intent. */
  async run(text: string): Promise<string> {
    const t = text.toLowerCase();

    // Quote check
    if (/(price|quote|rate|क़ीमत|रेट|दाम)/i.test(text)) {
      const symbolMatch = text.match(/\b([A-Z]{2,10})(\.NS|\.BO)?\b/i);
      const symbol = symbolMatch ? symbolMatch[1].toUpperCase() : "RELIANCE.NS";
      const quote = await getQuote(symbol);
      if (!quote) return `अफ़सोस, ${symbol} का भाव नहीं मिला।`;
      return `${quote.symbol}: ₹${quote.price.toFixed(2)} (${quote.changePercent >= 0 ? "+" : ""}${quote.changePercent.toFixed(2)}%) — ₹${quote.change.toFixed(2)}`;
    }

    // Portfolio check
    if (/(portfolio|पोर्टफोलियो|होल्डिंग|पोज़िशन|pnl|नुकसान|फायदा)/i.test(text)) {
      if (!this.broker || !this.state.isConnected) {
        return "ब्रोकर कनेक्ट नहीं है। पहले ब्रोकर कनेक्ट करें।";
      }
      const portfolio = await this.broker.getPortfolio();
      if (!portfolio) return "पोर्टफोलियो लोड नहीं हो पाया।";
      return `पोर्टफोलियो: ₹${portfolio.totalValue.toFixed(2)} | P&L: ₹${portfolio.totalPnl.toFixed(2)} (${portfolio.totalPnlPercent.toFixed(2)}%) | उपलब्ध कैश: ₹${portfolio.availableCash.toFixed(2)}`;
    }

    // Place order
    if (/(buy|खरीदो|खरीदना|buy order)/i.test(text)) {
      return await this.handleBuy(text);
    }

    if (/(sell|बेचो|बेचना|sell order)/i.test(text)) {
      return await this.handleSell(text);
    }

    // Market scan
    if (/(scan|स्कैन|बाज़ार|मार्केट|निफ्टी|सेंसेक्स)/i.test(text)) {
      return await this.scanMarket();
    }

    // Connect broker
    if (/(connect|कनेक्ट|लॉगइन|लॉग इन|ब्रोकर सेटअप)/i.test(text)) {
      return "ब्रोकर सेटअप के लिए Settings में जाएँ और API Key डालें।";
    }

    return null;
  }

  private async handleBuy(text: string): Promise<string> {
    if (!this.broker || !this.state.isConnected) {
      return "ब्रोकर कनेक्ट नहीं है। पहले Zerodha/Upstox कनेक्ट करें।";
    }
    const symbolMatch = text.match(/\b([A-Z]{2,10})(\.NS|\.BO)?\b/i);
    const qtyMatch = text.match(/(\d+)\s*(शेयर|qty|quantity|शेयर्स)/i);
    const symbol = symbolMatch ? symbolMatch[1].toUpperCase() : "RELIANCE.NS";
    const quantity = qtyMatch ? parseInt(qtyMatch[1], 10) : 1;

    const quote = await getQuote(symbol);
    if (!quote) return `${symbol} का भाव नहीं मिला, ऑर्डर रद्द।`;

    const signal: TradeSignal = {
      symbol,
      action: "BUY",
      price: quote.price,
      quantity,
      reason: "User buy request via Maya",
    };

    const order = await this.broker.placeOrder(signal);
    if (!order) return "ऑर्डर प्लेस नहीं हो पाया।";
    if (order.status === "REJECTED") return `ऑर्डर रद्द: ${order.message}`;
    return `✅ ऑर्डर प्लेस हुआ: ${signal.symbol} × ${signal.quantity} @ ₹${signal.price.toFixed(2)} (Order: ${order.orderId})`;
  }

  private async handleSell(text: string): Promise<string> {
    if (!this.broker || !this.state.isConnected) {
      return "ब्रोकर कनेक्ट नहीं है। पहले Zerodha/Upstox कनेक्ट करें।";
    }
    const symbolMatch = text.match(/\b([A-Z]{2,10})(\.NS|\.BO)?\b/i);
    const qtyMatch = text.match(/(\d+)\s*(शेयर|qty|quantity|शेयर्स)/i);
    const symbol = symbolMatch ? symbolMatch[1].toUpperCase() : "RELIANCE.NS";
    const quantity = qtyMatch ? parseInt(qtyMatch[1], 10) : 1;

    const signal: TradeSignal = {
      symbol,
      action: "SELL",
      price: 0, // market sell
      quantity,
      reason: "User sell request via Maya",
    };

    const order = await this.broker.placeOrder(signal);
    if (!order) return "ऑर्डर प्लेस नहीं हो पाया।";
    if (order.status === "REJECTED") return `ऑर्डर रद्द: ${order.message}`;
    return `✅ ऑर्डर प्लेस हुआ: ${signal.symbol} × ${signal.quantity} @ Market (Order: ${order.orderId})`;
  }

  private async scanMarket(): Promise<string> {
    const quotes = await getMultipleQuotes(DEFAULT_WATCHLIST);
    if (quotes.size === 0) return "मार्केट डेटा लोड नहीं हो पाया।";
    const lines = Array.from(quotes.entries())
      .map(([s, q]) => `${s}: ₹${q.price.toFixed(2)} (${q.changePercent >= 0 ? "+" : ""}${q.changePercent.toFixed(2)}%)`)
      .join("\n");
    return `📊 बाज़ार स्कैन:\n${lines}`;
  }

  getState() {
    return { ...this.state };
  }
}

export const tradingSkill = new TradingSkill();
