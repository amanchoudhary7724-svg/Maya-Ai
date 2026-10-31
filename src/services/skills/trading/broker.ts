/**
 * Broker abstraction layer.
 * Maya talks to this interface; the concrete broker implementation handles
 * Zerodha Kite Connect, Upstox, Alpaca, or any REST brokerage.
 */

import type { BrokerConfig, OrderResult, Portfolio, Position, TradeSignal } from "./types";

export abstract class BrokerAdapter {
  abstract name: string;
  abstract config: BrokerConfig;
  abstract isConnected(): boolean;
  abstract connect(): Promise<boolean>;
  abstract disconnect(): void;
  abstract getPortfolio(): Promise<Portfolio | null>;
  abstract placeOrder(signal: TradeSignal): Promise<OrderResult | null>;
  abstract cancelOrder(orderId: string): Promise<boolean>;
  abstract getPositions(): Promise<Position[] | null>;
}

/**
 * Paper broker — simulates trading without real money. Safe for testing.
 */
export class PaperBroker extends BrokerAdapter {
  name = "paper";
  config: BrokerConfig;
  private portfolio: Portfolio = {
    totalValue: 100000,
    totalPnl: 0,
    totalPnlPercent: 0,
    availableCash: 100000,
    positions: [],
  };

  constructor() {
    super();
    this.config = {
      name: "alpaca",
      apiKey: "paper",
      apiSecret: "paper",
      baseUrl: "https://paper-api.alpaca.markets",
      mode: "paper",
    };
  }

  isConnected(): boolean {
    return true;
  }

  async connect(): Promise<boolean> {
    return true;
  }

  disconnect(): void {
    // no-op
  }

  async getPortfolio(): Promise<Portfolio | null> {
    return { ...this.portfolio };
  }

  async placeOrder(signal: TradeSignal): Promise<OrderResult | null> {
    const orderId = `paper_${Date.now()}`;
    const cost = signal.price * signal.quantity;
    if (cost > this.portfolio.availableCash) {
      return {
        orderId,
        symbol: signal.symbol,
        action: signal.action,
        quantity: signal.quantity,
        price: signal.price,
        status: "REJECTED",
        message: "Insufficient funds",
        timestamp: Date.now(),
      };
    }
    this.portfolio.availableCash -= cost;
    this.portfolio.positions.push({
      symbol: signal.symbol,
      quantity: signal.quantity,
      averagePrice: signal.price,
      currentPrice: signal.price,
      pnl: 0,
      pnlPercent: 0,
      dayChange: 0,
    });
    return {
      orderId,
      symbol: signal.symbol,
      action: signal.action,
      quantity: signal.quantity,
      price: signal.price,
      status: "FILLED",
      message: "Paper order filled",
      timestamp: Date.now(),
    };
  }

  async cancelOrder(orderId: string): Promise<boolean> {
    return true;
  }

  async getPositions(): Promise<Position[] | null> {
    return this.portfolio.positions;
  }
}

/**
 * Zerodha Kite Connect broker (India).
 */
export class ZerodhaBroker extends BrokerAdapter {
  name = "zerodha";
  config: BrokerConfig;

  constructor(config: BrokerConfig) {
    super();
    this.config = config;
  }

  isConnected(): boolean {
    return !!this.config.accessToken;
  }

  async connect(): Promise<boolean> {
    if (!this.config.apiKey || !this.config.accessToken) return false;
    try {
      const res = await fetch(`${this.config.baseUrl}/user/profile`, {
        headers: { "X-Kite-Version": "3", Authorization: `token ${this.config.apiKey}:${this.config.accessToken}` },
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  disconnect(): void {
    this.config.accessToken = undefined;
  }

  async getPortfolio(): Promise<Portfolio | null> {
    try {
      const [marginsRes, positionsRes] = await Promise.all([
        fetch(`${this.config.baseUrl}/user/margins`, {
          headers: { "X-Kite-Version": "3", Authorization: `token ${this.config.apiKey}:${this.config.accessToken}` },
        }),
        fetch(`${this.config.baseUrl}/portfolio/positions`, {
          headers: { "X-Kite-Version": "3", Authorization: `token ${this.config.apiKey}:${this.config.accessToken}` },
        }),
      ]);
      if (!marginsRes.ok || !positionsRes.ok) return null;
      const margins = await marginsRes.json();
      const positionsData = await positionsRes.json();
      return {
        totalValue: margins.equity?.net ?? 0,
        totalPnl: positionsData.day?.pnl ?? 0,
        totalPnlPercent: 0,
        availableCash: margins.equity?.available?.cash ?? 0,
        positions: positionsData.day?.map((p: any) => ({
          symbol: p.tradingsymbol,
          quantity: p.quantity,
          averagePrice: p.average_price,
          currentPrice: p.last_price,
          pnl: p.pnl,
          pnlPercent: 0,
          dayChange: p.change,
        })) ?? [],
      };
    } catch {
      return null;
    }
  }

  async placeOrder(signal: TradeSignal): Promise<OrderResult | null> {
    try {
      const res = await fetch(`${this.config.baseUrl}/orders/regular`, {
        method: "POST",
        headers: {
          "X-Kite-Version": "3",
          Authorization: `token ${this.config.apiKey}:${this.config.accessToken}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          tradingsymbol: signal.symbol,
          exchange: "NSE",
          transaction_type: signal.action,
          quantity: String(signal.quantity),
          order_type: "MARKET",
          product: "MIS",
          validity: "DAY",
          ...(signal.stopLoss ? { trigger_price: String(signal.stopLoss) } : {}),
          ...(signal.target ? { price: String(signal.target) } : {}),
        }),
      });
      if (!res.ok) {
        const err = await res.text();
        return { orderId: "", symbol: signal.symbol, action: signal.action, quantity: signal.quantity, price: signal.price, status: "REJECTED", message: err, timestamp: Date.now() };
      }
      const data = await res.json();
      return {
        orderId: data.data?.order_id ?? "",
        symbol: signal.symbol,
        action: signal.action,
        quantity: signal.quantity,
        price: signal.price,
        status: "PENDING",
        message: "Order placed",
        timestamp: Date.now(),
      };
    } catch (error) {
      return { orderId: "", symbol: signal.symbol, action: signal.action, quantity: signal.quantity, price: signal.price, status: "REJECTED", message: String(error), timestamp: Date.now() };
    }
  }

  async cancelOrder(orderId: string): Promise<boolean> {
    try {
      const res = await fetch(`${this.config.baseUrl}/orders/regular/${orderId}`, {
        method: "DELETE",
        headers: { "X-Kite-Version": "3", Authorization: `token ${this.config.apiKey}:${this.config.accessToken}` },
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async getPositions(): Promise<Position[] | null> {
    const portfolio = await this.getPortfolio();
    return portfolio?.positions ?? null;
  }
}
