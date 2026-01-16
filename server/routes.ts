import type { Express, Request, Response, NextFunction } from "express";
import { createServer, type Server } from "http";
import { z } from "zod";
import { storage } from "./storage";
import { insertTradeSchema, insertCommentSchema, type FeedFilter } from "@shared/schema";
import { getStockQuote, getMultipleQuotes } from "./alpha-vantage";
import { 
  getOptionExpirations, 
  getOptionChain, 
  getOptionQuotes, 
  getOptionHistory,
  buildOptionSymbol,
  parseOptionSymbol,
  isTradierConfigured,
  getStockQuote as getTradierStockQuote,
} from "./tradier";
import { SQLiteStorage } from "./sqlite-storage";

const SESSION_COOKIE = "blackbook_session";

// Extend Request type for session user
declare global {
  namespace Express {
    interface Request {
      sessionUser?: { id: string; username: string; displayName: string };
    }
  }
}

// Middleware to load session user from cookie
async function loadSession(req: Request, res: Response, next: NextFunction) {
  const sessionId = req.cookies?.[SESSION_COOKIE];
  if (sessionId) {
    const sqliteStorage = storage as SQLiteStorage;
    const session = await sqliteStorage.getSession(sessionId);
    if (session) {
      const user = await sqliteStorage.getUser(session.userId);
      if (user) {
        req.sessionUser = user;
      }
    }
  }
  next();
}

// Get current user ID (authenticated or guest fallback)
function getCurrentUserId(req: Request): string {
  return req.sessionUser?.id || "guest";
}

// Registration schema
const registerSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  username: z.string().min(3, "Username must be at least 3 characters").max(50),
  displayName: z.string().min(1, "Display name is required").max(100),
});

// Login schema
const loginSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: z.string().min(1, "Password is required"),
});

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {
  
  // Apply session middleware to all routes
  app.use(loadSession);
  
  // ==================== AUTHENTICATION ====================
  
  // Check auth status
  app.get("/api/auth/status", (req, res) => {
    res.json({
      enabled: true, // Always enabled with SQLite
      authenticated: !!req.sessionUser,
    });
  });

  // Register new user
  app.post("/api/auth/register", async (req, res) => {
    try {
      const data = registerSchema.parse(req.body);
      const sqliteStorage = storage as SQLiteStorage;
      
      // Check if email already exists
      const existingEmail = await sqliteStorage.getUserByEmail(data.email);
      if (existingEmail) {
        return res.status(400).json({ error: "Email already registered" });
      }

      // Create user
      const user = await sqliteStorage.createUser(
        data.email,
        data.password,
        data.username,
        data.displayName
      );

      // Create session and set cookie
      const sessionId = await sqliteStorage.createSession(user.id);
      res.cookie(SESSION_COOKIE, sessionId, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      });

      res.status(201).json(user);
    } catch (error: any) {
      if (error.errors) {
        return res.status(400).json({ error: error.errors[0]?.message || "Validation error" });
      }
      console.error("Registration error:", error);
      res.status(400).json({ error: error.message || "Registration failed" });
    }
  });

  // Login
  app.post("/api/auth/login", async (req, res) => {
    try {
      const data = loginSchema.parse(req.body);
      const sqliteStorage = storage as SQLiteStorage;
      
      const user = await sqliteStorage.getUserByEmail(data.email);
      if (!user) {
        return res.status(401).json({ error: "Invalid email or password" });
      }

      const validPassword = await sqliteStorage.verifyPassword(data.password, user.passwordHash);
      if (!validPassword) {
        return res.status(401).json({ error: "Invalid email or password" });
      }

      // Create session and set cookie
      const sessionId = await sqliteStorage.createSession(user.id);
      res.cookie(SESSION_COOKIE, sessionId, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      });

      res.json({ id: user.id, username: user.username, displayName: user.displayName });
    } catch (error: any) {
      if (error.errors) {
        return res.status(400).json({ error: error.errors[0]?.message || "Validation error" });
      }
      console.error("Login error:", error);
      res.status(401).json({ error: "Invalid credentials" });
    }
  });

  // Logout
  app.post("/api/auth/logout", async (req, res) => {
    const sessionId = req.cookies?.[SESSION_COOKIE];
    if (sessionId) {
      const sqliteStorage = storage as SQLiteStorage;
      await sqliteStorage.deleteSession(sessionId);
    }
    res.clearCookie(SESSION_COOKIE);
    res.json({ success: true });
  });

  // Get current authenticated user
  app.get("/api/auth/me", (req, res) => {
    if (!req.sessionUser) {
      return res.status(401).json({ error: "Not authenticated" });
    }
    res.json(req.sessionUser);
  });

  // ==================== USERS ====================

  // Get current user (supports both auth and guest mode)
  app.get("/api/users/me", async (req, res) => {
    if (req.sessionUser) {
      return res.json(req.sessionUser);
    }
    // Fallback to guest for demo mode
    const user = await storage.getUser("guest");
    if (!user) {
      // Create default guest user if none exists
      return res.json({ id: "guest", username: "guest", displayName: "Guest Trader" });
    }
    res.json(user);
  });

  // Get all users
  app.get("/api/users", async (req, res) => {
    const users = await storage.getUsers();
    res.json(users);
  });

  // Get user stats (for current user if authenticated)
  app.get("/api/stats", async (req, res) => {
    const userId = getCurrentUserId(req);
    const stats = await storage.getUserStats(userId !== "guest" ? userId : undefined);
    res.json(stats);
  });

  // Get all shared trades (for home feed)
  app.get("/api/trades/shared", async (req, res) => {
    const filter = (req.query.filter as FeedFilter) || "all";
    const trades = await storage.getSharedTrades(filter);
    res.json(trades);
  });

  // Get current user's trades (for My Trades tab)
  app.get("/api/trades/mine", async (req, res) => {
    const userId = getCurrentUserId(req);
    const filter = (req.query.filter as FeedFilter) || "all";
    const trades = await storage.getUserTrades(userId, filter);
    res.json(trades);
  });

  // Get trades with optional filter (legacy)
  app.get("/api/trades", async (req, res) => {
    const filter = (req.query.filter as FeedFilter) || "all";
    const trades = await storage.getTrades(filter);
    res.json(trades);
  });

  // Get single trade
  app.get("/api/trades/:id", async (req, res) => {
    const trade = await storage.getTrade(req.params.id);
    if (!trade) {
      return res.status(404).json({ error: "Trade not found" });
    }
    res.json(trade);
  });

  // Create new trade
  app.post("/api/trades", async (req, res) => {
    try {
      const userId = getCurrentUserId(req);
      const data = insertTradeSchema.parse({
        ...req.body,
        userId,
      });
      
      // Normalize exitDate - treat empty string as null
      const normalizedExitDate = data.exitDate && data.exitDate.trim() !== "" ? data.exitDate : null;
      
      // Require exit date for closed options trades (not stocks)
      if (data.status === "CLOSED" && data.strategy !== "STOCK" && !normalizedExitDate) {
        return res.status(400).json({ error: "Exit date is required for closed options trades" });
      }
      
      const trade = await storage.createTrade({ ...data, exitDate: normalizedExitDate });
      res.status(201).json(trade);
    } catch (error: any) {
      console.error("Trade creation error:", error);
      res.status(400).json({ error: error.message || "Invalid trade data" });
    }
  });

  // Update existing trade
  app.put("/api/trades/:id", async (req, res) => {
    try {
      const tradeId = req.params.id;
      const trade = await storage.getTrade(tradeId);
      const currentUserId = getCurrentUserId(req);
      
      if (!trade) {
        return res.status(404).json({ error: "Trade not found" });
      }
      
      // Only allow owner to edit
      if (trade.userId !== currentUserId) {
        return res.status(403).json({ error: "Not authorized to edit this trade" });
      }
      
      const data = insertTradeSchema.omit({ userId: true }).parse(req.body);
      
      // Normalize exitDate - treat empty string as null
      const normalizedExitDate = data.exitDate && data.exitDate.trim() !== "" ? data.exitDate : null;
      
      // Require exit date for closed options trades (not stocks)
      if (data.status === "CLOSED" && data.strategy !== "STOCK" && !normalizedExitDate) {
        return res.status(400).json({ error: "Exit date is required for closed options trades" });
      }
      
      // Calculate P&L for closed trades
      let pnl: number | null = null;
      let pnlPercent: number | null = null;
      
      if (data.exitPrice !== undefined && data.exitPrice !== null && data.status === "CLOSED") {
        // Options use 100x multiplier (100 shares per contract), stocks use 1x
        const multiplier = data.strategy === "STOCK" ? 1 : 100;
        const cost = data.entryPrice * data.quantity * multiplier;
        const proceeds = data.exitPrice * data.quantity * multiplier;
        pnl = proceeds - cost;
        pnlPercent = cost > 0 ? (pnl / cost) * 100 : 0;
      }
      
      const updatedTrade = await storage.updateTrade(tradeId, {
        ...data,
        exitDate: normalizedExitDate,
        pnl,
        pnlPercent,
        editedAt: new Date().toISOString(),
        // Reset expiration tracking when trade is edited
        expirationStockPrice: null,
        theoreticalExitValue: null,
        missedPnl: null,
      });
      
      res.json(updatedTrade);
    } catch (error: any) {
      console.error("Trade update error:", error);
      res.status(400).json({ error: error.message || "Invalid trade data" });
    }
  });

  // Toggle share on trade
  app.post("/api/trades/:id/share", async (req, res) => {
    const tradeId = req.params.id;
    const currentUserId = getCurrentUserId(req);
    const trade = await storage.getTrade(tradeId);
    if (!trade) {
      return res.status(404).json({ error: "Trade not found" });
    }
    // Only allow owner to toggle share
    if (trade.userId !== currentUserId) {
      return res.status(403).json({ error: "Not authorized" });
    }
    const shared = await storage.toggleShare(tradeId);
    res.json({ shared });
  });

  // Toggle like on trade
  app.post("/api/trades/:id/like", async (req, res) => {
    const tradeId = req.params.id;
    const userId = getCurrentUserId(req);
    
    const trade = await storage.getTrade(tradeId);
    if (!trade) {
      return res.status(404).json({ error: "Trade not found" });
    }

    const liked = await storage.toggleLike(tradeId, userId);
    res.json({ liked });
  });

  // Get comments for a trade
  app.get("/api/trades/:id/comments", async (req, res) => {
    const tradeId = req.params.id;
    const trade = await storage.getTrade(tradeId);
    if (!trade) {
      return res.status(404).json({ error: "Trade not found" });
    }

    const comments = await storage.getComments(tradeId);
    res.json(comments);
  });

  // Create comment on trade
  app.post("/api/trades/:id/comments", async (req, res) => {
    try {
      const tradeId = req.params.id;
      const userId = getCurrentUserId(req);
      const trade = await storage.getTrade(tradeId);
      if (!trade) {
        return res.status(404).json({ error: "Trade not found" });
      }

      const data = insertCommentSchema.parse({
        tradeId,
        userId,
        content: req.body.content,
      });

      const comment = await storage.createComment(data);
      res.status(201).json(comment);
    } catch (error: any) {
      console.error("Comment creation error:", error);
      res.status(400).json({ error: error.message || "Invalid comment data" });
    }
  });

  // Get current stock price
  app.get("/api/quotes/:symbol", async (req, res) => {
    const symbol = req.params.symbol.toUpperCase();
    const quote = await getStockQuote(symbol);
    if (!quote) {
      return res.status(404).json({ error: "Quote not found or rate limit exceeded" });
    }
    res.json(quote);
  });

  // Get prices for open trades
  app.get("/api/quotes/trades/open", async (req, res) => {
    try {
      const trades = await storage.getTrades("open");
      const symbols = trades.map(t => t.ticker);
      const quotes = await getMultipleQuotes(symbols);
      
      // Convert Map to object for JSON serialization
      const quotesObj: Record<string, any> = {};
      quotes.forEach((quote, symbol) => {
        quotesObj[symbol] = quote;
      });
      
      res.json(quotesObj);
    } catch (error: any) {
      console.error("Error fetching quotes:", error);
      res.status(500).json({ error: "Failed to fetch quotes" });
    }
  });

  // Calculate expiration value for a closed trade
  app.post("/api/trades/:id/calculate-expiration", async (req, res) => {
    try {
      const tradeId = req.params.id;
      const trade = await storage.getTrade(tradeId);
      
      if (!trade) {
        return res.status(404).json({ error: "Trade not found" });
      }
      
      if (trade.status !== "CLOSED") {
        return res.status(400).json({ error: "Trade must be closed to calculate expiration value" });
      }
      
      // Find the expiration date from the legs
      const optionLegs = trade.legs.filter(leg => leg.type !== "STOCK" && leg.expiration);
      if (optionLegs.length === 0) {
        return res.status(400).json({ error: "No option legs found with expiration dates" });
      }
      
      // Get current stock price (ideally we'd get historical price at expiration)
      const quote = await getStockQuote(trade.ticker);
      if (!quote) {
        return res.status(500).json({ error: "Failed to fetch stock price" });
      }
      
      // Calculate theoretical value at expiration for each leg
      let theoreticalValue = 0;
      for (const leg of optionLegs) {
        if (!leg.strike) continue;
        
        const intrinsicValue = leg.type === "CALL" 
          ? Math.max(0, quote.price - leg.strike)
          : Math.max(0, leg.strike - quote.price);
        
        const legValue = leg.action === "BUY" ? intrinsicValue : -intrinsicValue;
        theoreticalValue += legValue * (leg.quantity || 1);
      }
      
      // Normalize by total quantity of first leg
      theoreticalValue = theoreticalValue / (optionLegs[0].quantity || 1);
      
      // Update the trade with expiration data
      const updatedTrade = await storage.updateExpirationData(tradeId, quote.price, theoreticalValue);
      
      res.json(updatedTrade);
    } catch (error: any) {
      console.error("Error calculating expiration:", error);
      res.status(500).json({ error: "Failed to calculate expiration value" });
    }
  });

  // Get trades needing expiration calculation
  app.get("/api/trades/expired", async (req, res) => {
    const trades = await storage.getExpiredTrades();
    res.json(trades);
  });

  // Get user's open positions (for roll/adjustment dropdown)
  app.get("/api/positions/open", async (req, res) => {
    const positions = await storage.getUserOpenPositions("guest");
    res.json(positions);
  });

  // Get all trades in a position chain
  app.get("/api/positions/:positionId/trades", async (req, res) => {
    const trades = await storage.getPositionTrades(req.params.positionId);
    res.json(trades);
  });

  // Create a roll trade (closes parent and opens new)
  app.post("/api/trades/:id/roll", async (req, res) => {
    try {
      const parentTradeId = req.params.id;
      const parentTrade = await storage.getTrade(parentTradeId);
      const currentUserId = getCurrentUserId(req);
      
      if (!parentTrade) {
        return res.status(404).json({ error: "Parent trade not found" });
      }
      
      if (parentTrade.userId !== currentUserId) {
        return res.status(403).json({ error: "Not authorized to roll this trade" });
      }
      
      if (parentTrade.status !== "OPEN") {
        return res.status(400).json({ error: "Can only roll open trades" });
      }

      // Validate required roll fields
      if (req.body.parentExitPrice === undefined || req.body.parentExitPrice === "") {
        return res.status(400).json({ error: "Parent exit price is required for rolling" });
      }

      const parentExitPrice = parseFloat(req.body.parentExitPrice);
      const parentExitDate = req.body.parentExitDate || new Date().toISOString().split('T')[0];

      // Ensure positionId exists - create one if parent doesn't have it
      const positionId = parentTrade.positionId || `pos-${parentTrade.ticker.toLowerCase()}-${Date.now()}`;

      // Calculate P&L for the closing parent trade using provided exit price
      // Options use 100x multiplier (100 shares per contract), stocks use 1x
      const multiplier = parentTrade.strategy === "STOCK" ? 1 : 100;
      const cost = parentTrade.entryPrice * parentTrade.quantity * multiplier;
      const proceeds = parentExitPrice * parentTrade.quantity * multiplier;
      const pnl = proceeds - cost;
      const pnlPercent = cost > 0 ? (pnl / cost) * 100 : 0;

      // Close the parent trade first with the correct P&L
      await storage.updateTrade(parentTradeId, {
        status: "CLOSED",
        exitPrice: parentExitPrice,
        exitDate: parentExitDate,
        pnl,
        pnlPercent,
        positionId, // Ensure parent has positionId if it was missing
        expirationStockPrice: null,
        theoreticalExitValue: null,
        missedPnl: null,
      });

      // Create the new rolled trade, inheriting shared status from parent
      const data = insertTradeSchema.parse({
        ...req.body,
        userId: currentUserId,
        adjustmentType: "ROLL",
        positionId: positionId,
        parentTradeId: parentTradeId,
        shared: parentTrade.shared, // Inherit shared status
      });
      
      // Normalize exitDate for new trade
      const normalizedExitDate = data.exitDate && data.exitDate.trim() !== "" ? data.exitDate : null;
      
      // Create the new rolled trade
      const newTrade = await storage.createTrade({ ...data, exitDate: normalizedExitDate });
      
      res.status(201).json(newTrade);
    } catch (error: any) {
      console.error("Roll trade error:", error);
      res.status(400).json({ error: error.message || "Invalid roll data" });
    }
  });

  // ==================== OPTIONS DATA (Tradier) ====================

  // Check if Tradier is configured
  app.get("/api/options/status", async (req, res) => {
    res.json({ 
      configured: isTradierConfigured(),
      provider: "Tradier",
    });
  });

  // Get available expiration dates for a symbol
  app.get("/api/options/expirations/:symbol", async (req, res) => {
    if (!isTradierConfigured()) {
      return res.status(503).json({ error: "Options data not configured. Set TRADIER_API_KEY." });
    }

    const expirations = await getOptionExpirations(req.params.symbol);
    if (!expirations) {
      return res.status(404).json({ error: "No expirations found for symbol" });
    }
    res.json(expirations);
  });

  // Get options chain for a symbol and expiration
  app.get("/api/options/chain/:symbol/:expiration", async (req, res) => {
    if (!isTradierConfigured()) {
      return res.status(503).json({ error: "Options data not configured. Set TRADIER_API_KEY." });
    }

    const chain = await getOptionChain(req.params.symbol, req.params.expiration);
    if (!chain) {
      return res.status(404).json({ error: "No options chain found" });
    }
    res.json(chain);
  });

  // Get quotes for specific option symbols
  app.post("/api/options/quotes", async (req, res) => {
    if (!isTradierConfigured()) {
      return res.status(503).json({ error: "Options data not configured. Set TRADIER_API_KEY." });
    }

    const { symbols } = req.body;
    if (!Array.isArray(symbols) || symbols.length === 0) {
      return res.status(400).json({ error: "symbols array required" });
    }

    const quotes = await getOptionQuotes(symbols);
    if (!quotes) {
      return res.status(404).json({ error: "No quotes found" });
    }
    res.json(quotes);
  });

  // Get historical data for an option symbol
  app.get("/api/options/history/:symbol", async (req, res) => {
    if (!isTradierConfigured()) {
      return res.status(503).json({ error: "Options data not configured. Set TRADIER_API_KEY." });
    }

    const { interval, start, end } = req.query;
    const history = await getOptionHistory(
      req.params.symbol,
      (interval as "daily" | "weekly" | "monthly") || "daily",
      start as string,
      end as string
    );
    
    if (!history) {
      return res.status(404).json({ error: "No historical data found" });
    }
    res.json(history);
  });

  // Build OCC option symbol from components
  app.get("/api/options/symbol/build", async (req, res) => {
    const { underlying, expiration, type, strike } = req.query;
    
    if (!underlying || !expiration || !type || !strike) {
      return res.status(400).json({ 
        error: "Required: underlying, expiration (YYYY-MM-DD), type (call/put), strike" 
      });
    }

    const symbol = buildOptionSymbol(
      underlying as string,
      expiration as string,
      type as "call" | "put",
      parseFloat(strike as string)
    );
    
    res.json({ symbol });
  });

  // Parse OCC option symbol into components
  app.get("/api/options/symbol/parse/:symbol", async (req, res) => {
    const parsed = parseOptionSymbol(req.params.symbol);
    
    if (!parsed) {
      return res.status(400).json({ error: "Invalid option symbol format" });
    }
    
    res.json(parsed);
  });

  // Get stock quote from Tradier (alternative to Alpha Vantage)
  app.get("/api/tradier/quote/:symbol", async (req, res) => {
    if (!isTradierConfigured()) {
      return res.status(503).json({ error: "Tradier not configured. Set TRADIER_API_KEY." });
    }

    const quote = await getTradierStockQuote(req.params.symbol);
    if (!quote) {
      return res.status(404).json({ error: "Quote not found" });
    }
    res.json(quote);
  });

  return httpServer;
}
