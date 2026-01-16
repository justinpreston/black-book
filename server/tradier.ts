/**
 * Tradier API Integration for Options Data
 * 
 * Provides access to:
 * - Options chains (all available strikes/expirations)
 * - Options quotes (current prices, Greeks)
 * - Options expirations (available expiration dates)
 * - Historical options data
 * 
 * Requires TRADIER_API_KEY environment variable
 * Free tier: Delayed quotes (15 min), rate limited
 * Brokerage account: Real-time quotes
 */

const API_KEY = process.env.TRADIER_API_KEY;
const BASE_URL = process.env.TRADIER_SANDBOX === "true" 
  ? "https://sandbox.tradier.com/v1"
  : "https://api.tradier.com/v1";

// Types for Tradier API responses

export interface OptionExpiration {
  date: string;
  contract_size: number;
  expiration_type: string; // "standard", "weekly", "quarterly", etc.
  strikes: number[];
}

export interface OptionQuote {
  symbol: string;           // Option symbol (e.g., "AAPL230120C00150000")
  description: string;
  underlying: string;       // Underlying stock symbol
  strike: number;
  expiration_date: string;
  option_type: "call" | "put";
  last: number | null;
  bid: number | null;
  ask: number | null;
  change: number | null;
  change_percentage: number | null;
  volume: number;
  open_interest: number;
  // Greeks
  greeks?: {
    delta: number;
    gamma: number;
    theta: number;
    vega: number;
    rho: number;
    mid_iv: number;         // Implied volatility
  };
}

export interface OptionChain {
  underlying: string;
  expiration_date: string;
  options: OptionQuote[];
}

export interface HistoricalOption {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  open_interest: number;
}

// Cache for rate limiting
interface CachedData<T> {
  data: T;
  cachedAt: number;
}

const expirationCache = new Map<string, CachedData<OptionExpiration[]>>();
const chainCache = new Map<string, CachedData<OptionChain>>();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Make authenticated request to Tradier API
 */
async function tradierRequest<T>(endpoint: string, params: Record<string, string> = {}): Promise<T | null> {
  if (!API_KEY) {
    console.error("TRADIER_API_KEY not configured");
    return null;
  }

  const searchParams = new URLSearchParams(params);
  const url = `${BASE_URL}${endpoint}?${searchParams}`;

  try {
    const response = await fetch(url, {
      headers: {
        "Authorization": `Bearer ${API_KEY}`,
        "Accept": "application/json",
      },
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`Tradier API error (${response.status}):`, errorText);
      return null;
    }

    const data = await response.json();
    return data;
  } catch (error) {
    console.error("Error calling Tradier API:", error);
    return null;
  }
}

/**
 * Get available expiration dates for a symbol
 */
export async function getOptionExpirations(symbol: string): Promise<OptionExpiration[] | null> {
  const upperSymbol = symbol.toUpperCase();
  
  // Check cache
  const cached = expirationCache.get(upperSymbol);
  if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
    return cached.data;
  }

  const response = await tradierRequest<any>("/markets/options/expirations", {
    symbol: upperSymbol,
    includeAllRoots: "true",
    strikes: "true",
  });

  if (!response?.expirations?.expiration) {
    return null;
  }

  // Normalize response (can be array or single object)
  const expirations = Array.isArray(response.expirations.expiration)
    ? response.expirations.expiration
    : [response.expirations.expiration];

  const result: OptionExpiration[] = expirations.map((exp: any) => ({
    date: exp.date,
    contract_size: exp.contract_size || 100,
    expiration_type: exp.expiration_type || "standard",
    strikes: Array.isArray(exp.strikes?.strike) 
      ? exp.strikes.strike 
      : (exp.strikes?.strike ? [exp.strikes.strike] : []),
  }));

  // Cache result
  expirationCache.set(upperSymbol, { data: result, cachedAt: Date.now() });
  
  return result;
}

/**
 * Get options chain for a symbol and expiration date
 */
export async function getOptionChain(symbol: string, expiration: string): Promise<OptionChain | null> {
  const upperSymbol = symbol.toUpperCase();
  const cacheKey = `${upperSymbol}:${expiration}`;
  
  // Check cache
  const cached = chainCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < CACHE_TTL_MS) {
    return cached.data;
  }

  const response = await tradierRequest<any>("/markets/options/chains", {
    symbol: upperSymbol,
    expiration,
    greeks: "true",
  });

  if (!response?.options?.option) {
    return null;
  }

  // Normalize response
  const options = Array.isArray(response.options.option)
    ? response.options.option
    : [response.options.option];

  const result: OptionChain = {
    underlying: upperSymbol,
    expiration_date: expiration,
    options: options.map((opt: any) => ({
      symbol: opt.symbol,
      description: opt.description,
      underlying: opt.underlying,
      strike: opt.strike,
      expiration_date: opt.expiration_date,
      option_type: opt.option_type,
      last: opt.last,
      bid: opt.bid,
      ask: opt.ask,
      change: opt.change,
      change_percentage: opt.change_percentage,
      volume: opt.volume || 0,
      open_interest: opt.open_interest || 0,
      greeks: opt.greeks ? {
        delta: opt.greeks.delta,
        gamma: opt.greeks.gamma,
        theta: opt.greeks.theta,
        vega: opt.greeks.vega,
        rho: opt.greeks.rho,
        mid_iv: opt.greeks.mid_iv,
      } : undefined,
    })),
  };

  // Cache result
  chainCache.set(cacheKey, { data: result, cachedAt: Date.now() });
  
  return result;
}

/**
 * Get quote for specific option symbol(s)
 * Option symbol format: AAPL230120C00150000 (underlying + YYMMDD + C/P + strike*1000)
 */
export async function getOptionQuotes(optionSymbols: string[]): Promise<OptionQuote[] | null> {
  if (optionSymbols.length === 0) return [];

  const response = await tradierRequest<any>("/markets/quotes", {
    symbols: optionSymbols.join(","),
    greeks: "true",
  });

  if (!response?.quotes?.quote) {
    return null;
  }

  const quotes = Array.isArray(response.quotes.quote)
    ? response.quotes.quote
    : [response.quotes.quote];

  return quotes
    .filter((q: any) => q.type === "option")
    .map((opt: any) => ({
      symbol: opt.symbol,
      description: opt.description,
      underlying: opt.underlying,
      strike: opt.strike,
      expiration_date: opt.expiration_date,
      option_type: opt.option_type,
      last: opt.last,
      bid: opt.bid,
      ask: opt.ask,
      change: opt.change,
      change_percentage: opt.change_percentage,
      volume: opt.volume || 0,
      open_interest: opt.open_interest || 0,
      greeks: opt.greeks ? {
        delta: opt.greeks.delta,
        gamma: opt.greeks.gamma,
        theta: opt.greeks.theta,
        vega: opt.greeks.vega,
        rho: opt.greeks.rho,
        mid_iv: opt.greeks.mid_iv,
      } : undefined,
    }));
}

/**
 * Get historical data for an option symbol
 * Note: Historical options data is limited on free tier
 */
export async function getOptionHistory(
  optionSymbol: string,
  interval: "daily" | "weekly" | "monthly" = "daily",
  start?: string,
  end?: string
): Promise<HistoricalOption[] | null> {
  const params: Record<string, string> = {
    symbol: optionSymbol,
    interval,
  };
  
  if (start) params.start = start;
  if (end) params.end = end;

  const response = await tradierRequest<any>("/markets/history", params);

  if (!response?.history?.day) {
    return null;
  }

  const days = Array.isArray(response.history.day)
    ? response.history.day
    : [response.history.day];

  return days.map((day: any) => ({
    date: day.date,
    open: day.open,
    high: day.high,
    low: day.low,
    close: day.close,
    volume: day.volume || 0,
    open_interest: day.open_interest || 0,
  }));
}

/**
 * Build OCC option symbol from components
 * Format: AAPL230120C00150000
 * - Underlying: left-padded to 6 chars (or actual length if longer)
 * - Date: YYMMDD
 * - Type: C or P
 * - Strike: price * 1000, padded to 8 digits
 */
export function buildOptionSymbol(
  underlying: string,
  expiration: string, // YYYY-MM-DD format
  type: "call" | "put",
  strike: number
): string {
  const root = underlying.toUpperCase();
  const date = expiration.replace(/-/g, "").slice(2); // YYMMDD
  const typeChar = type === "call" ? "C" : "P";
  const strikeStr = Math.round(strike * 1000).toString().padStart(8, "0");
  
  return `${root}${date}${typeChar}${strikeStr}`;
}

/**
 * Parse OCC option symbol into components
 */
export function parseOptionSymbol(symbol: string): {
  underlying: string;
  expiration: string;
  type: "call" | "put";
  strike: number;
} | null {
  // OCC symbols: ROOT + YYMMDD + C/P + 8-digit strike
  const match = symbol.match(/^([A-Z]+)(\d{6})([CP])(\d{8})$/);
  if (!match) return null;

  const [, underlying, dateStr, typeChar, strikeStr] = match;
  const year = 2000 + parseInt(dateStr.slice(0, 2), 10);
  const month = dateStr.slice(2, 4);
  const day = dateStr.slice(4, 6);
  
  return {
    underlying,
    expiration: `${year}-${month}-${day}`,
    type: typeChar === "C" ? "call" : "put",
    strike: parseInt(strikeStr, 10) / 1000,
  };
}

/**
 * Get stock quote from Tradier (can be used as fallback to Alpha Vantage)
 */
export async function getStockQuote(symbol: string): Promise<{
  symbol: string;
  price: number;
  change: number;
  changePercent: number;
  high: number;
  low: number;
  volume: number;
} | null> {
  const response = await tradierRequest<any>("/markets/quotes", {
    symbols: symbol.toUpperCase(),
  });

  if (!response?.quotes?.quote) {
    return null;
  }

  const quote = response.quotes.quote;
  
  return {
    symbol: quote.symbol,
    price: quote.last || quote.close || 0,
    change: quote.change || 0,
    changePercent: quote.change_percentage || 0,
    high: quote.high || 0,
    low: quote.low || 0,
    volume: quote.volume || 0,
  };
}

/**
 * Clear all caches
 */
export function clearTradierCache(): void {
  expirationCache.clear();
  chainCache.clear();
}

/**
 * Check if Tradier API is configured
 */
export function isTradierConfigured(): boolean {
  return !!API_KEY;
}
