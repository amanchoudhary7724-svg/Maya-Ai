/**
 * Trading skill types for Maya.
 * Broker-agnostic: works with Zerodha, Upstox, Alpaca, or any REST brokerage.
 */
export type TradingMode = "paper" | "live";

export interface BrokerConfig {
  name: "zerodha" | "upstox" | "alpaca" | "custom";
  apiKey: string;
  apiSecret: string;
  baseUrl: string;
  accessToken?: string;
  mode: TradingMode;
}

export interface MarketQuote {
  symbol: string;
  price: number;
  change: number;
  changePercent: number;
  volume: number;
  high: number;
  low: number;
  open: number;
  previousClose: number;
  timestamp: number;
}

export interface TradeSignal {
  symbol: string;
  action: "BUY" | "SELL";
  price: number;
  quantity: number;
  stopLoss?: number;
  target?: number;
  reason: string;
}

export interface OrderResult {
  orderId: string;
  symbol: string;
  action: "BUY" | "SELL";
  quantity: number;
  price: number;
  status: "PENDING" | "FILLED" | "REJECTED" | "CANCELLED";
  message: string;
  timestamp: number;
}

export interface Position {
  symbol: string;
  quantity: number;
  averagePrice: number;
  currentPrice: number;
  pnl: number;
  pnlPercent: number;
  dayChange: number;
}

export interface Portfolio {
  totalValue: number;
  totalPnl: number;
  totalPnlPercent: number;
  availableCash: number;
  positions: Position[];
}

export interface TradingSkillState {
  broker: BrokerConfig | null;
  isConnected: boolean;
  lastError: string | null;
}
