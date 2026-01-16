import { db, users, trades, comments, sessions, eq, and, desc, initDatabase } from "./db";
import { IStorage } from "./storage";
import type { Trade, InsertTrade, Comment, InsertComment, User, UserStats, FeedFilter } from "@shared/schema";
import bcrypt from "bcrypt";
import { v4 as uuidv4 } from "uuid";

// Initialize database on import
initDatabase();

export class SQLiteStorage implements IStorage {
  // ==================== User Methods ====================
  
  async getUser(id: string): Promise<User | undefined> {
    const result = db.select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      avatarUrl: users.avatarUrl,
    }).from(users).where(eq(users.id, id)).get();
    
    return result ? {
      id: result.id,
      username: result.username,
      displayName: result.displayName,
      avatarUrl: result.avatarUrl ?? undefined,
    } : undefined;
  }

  async getUsers(): Promise<User[]> {
    const result = db.select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      avatarUrl: users.avatarUrl,
    }).from(users).all();

    return result.map(u => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl ?? undefined,
    }));
  }

  // Auth-specific methods (not in IStorage)
  async getUserByEmail(email: string): Promise<{ id: string; email: string; passwordHash: string; username: string; displayName: string } | undefined> {
    return db.select().from(users).where(eq(users.email, email.toLowerCase())).get();
  }

  async createUser(email: string, password: string, username: string, displayName: string): Promise<User> {
    const id = uuidv4();
    const passwordHash = await bcrypt.hash(password, 12);
    
    db.insert(users).values({
      id,
      email: email.toLowerCase(),
      passwordHash,
      username,
      displayName,
      createdAt: new Date().toISOString(),
    }).run();

    return { id, username, displayName };
  }

  async verifyPassword(password: string, hash: string): Promise<boolean> {
    return bcrypt.compare(password, hash);
  }

  // ==================== Session Methods ====================
  
  async createSession(userId: string): Promise<string> {
    const sessionId = uuidv4();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(); // 7 days
    
    db.insert(sessions).values({
      id: sessionId,
      userId,
      expiresAt,
      createdAt: new Date().toISOString(),
    }).run();

    return sessionId;
  }

  async getSession(sessionId: string): Promise<{ userId: string } | undefined> {
    const session = db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
    
    if (!session) return undefined;
    if (new Date(session.expiresAt) < new Date()) {
      db.delete(sessions).where(eq(sessions.id, sessionId)).run();
      return undefined;
    }
    
    return { userId: session.userId };
  }

  async deleteSession(sessionId: string): Promise<void> {
    db.delete(sessions).where(eq(sessions.id, sessionId)).run();
  }

  // ==================== Trade Methods ====================

  async getTrade(id: string): Promise<Trade | undefined> {
    const result = db.select().from(trades).where(eq(trades.id, id)).get();
    return result ? this.mapDbTradeToTrade(result) : undefined;
  }

  async getTrades(filter?: FeedFilter): Promise<Trade[]> {
    let result = db.select().from(trades).orderBy(desc(trades.createdAt)).all();
    return this.applyFilter(result.map(this.mapDbTradeToTrade), filter);
  }

  async getSharedTrades(filter?: FeedFilter): Promise<Trade[]> {
    let result = db.select().from(trades).where(eq(trades.shared, true)).orderBy(desc(trades.createdAt)).all();
    return this.applyFilter(result.map(this.mapDbTradeToTrade), filter);
  }

  async getUserTrades(userId: string, filter?: FeedFilter): Promise<Trade[]> {
    let result = db.select().from(trades).where(eq(trades.userId, userId)).orderBy(desc(trades.createdAt)).all();
    return this.applyFilter(result.map(this.mapDbTradeToTrade), filter);
  }

  private applyFilter(trades: Trade[], filter?: FeedFilter): Trade[] {
    if (!filter || filter === "all") return trades;
    
    switch (filter) {
      case "open":
        return trades.filter(t => t.status === "OPEN");
      case "closed":
        return trades.filter(t => t.status === "CLOSED");
      case "winners":
        return trades.filter(t => t.status === "CLOSED" && (t.pnl ?? 0) > 0);
      case "losers":
        return trades.filter(t => t.status === "CLOSED" && (t.pnl ?? 0) < 0);
      default:
        return trades;
    }
  }

  async createTrade(trade: InsertTrade): Promise<Trade> {
    const id = uuidv4();
    const now = new Date().toISOString();
    
    // Calculate P&L for closed trades
    let pnl: number | null = null;
    let pnlPercent: number | null = null;
    
    if (trade.status === "CLOSED" && trade.exitPrice !== undefined && trade.exitPrice !== null) {
      const multiplier = trade.strategy === "STOCK" ? 1 : 100;
      pnl = (trade.exitPrice - trade.entryPrice) * trade.quantity * multiplier;
      pnlPercent = ((trade.exitPrice - trade.entryPrice) / trade.entryPrice) * 100;
    }

    const dbTrade = {
      id,
      ticker: trade.ticker,
      strategy: trade.strategy,
      status: trade.status,
      legs: JSON.stringify(trade.legs),
      entryPrice: trade.entryPrice,
      exitPrice: trade.exitPrice ?? null,
      quantity: trade.quantity,
      entryDate: trade.entryDate,
      exitDate: trade.exitDate ?? null,
      notes: trade.notes ?? null,
      maxProfit: trade.maxProfit ?? null,
      maxLoss: trade.maxLoss ?? null,
      userId: trade.userId,
      createdAt: now,
      pnl,
      pnlPercent,
      likes: "[]",
      commentCount: 0,
      shared: trade.shared ?? false,
      expirationStockPrice: null,
      theoreticalExitValue: null,
      missedPnl: null,
      editedAt: null,
      positionId: trade.positionId ?? uuidv4(),
      adjustmentType: trade.adjustmentType ?? "OPEN",
      parentTradeId: trade.parentTradeId ?? null,
    };

    db.insert(trades).values(dbTrade).run();

    return this.mapDbTradeToTrade({ ...dbTrade, shared: dbTrade.shared ? 1 : 0 } as any);
  }

  async updateTrade(id: string, updates: Partial<Trade>): Promise<Trade | undefined> {
    const existing = await this.getTrade(id);
    if (!existing) return undefined;

    const merged = { ...existing, ...updates };
    
    // Recalculate P&L if closing
    let pnl = merged.pnl;
    let pnlPercent = merged.pnlPercent;
    
    if (merged.status === "CLOSED" && merged.exitPrice !== undefined && merged.exitPrice !== null) {
      const multiplier = merged.strategy === "STOCK" ? 1 : 100;
      pnl = (merged.exitPrice - merged.entryPrice) * merged.quantity * multiplier;
      pnlPercent = ((merged.exitPrice - merged.entryPrice) / merged.entryPrice) * 100;
    }

    db.update(trades).set({
      ticker: merged.ticker,
      strategy: merged.strategy,
      status: merged.status,
      legs: JSON.stringify(merged.legs),
      entryPrice: merged.entryPrice,
      exitPrice: merged.exitPrice ?? null,
      quantity: merged.quantity,
      entryDate: merged.entryDate,
      exitDate: merged.exitDate ?? null,
      notes: merged.notes ?? null,
      maxProfit: merged.maxProfit ?? null,
      maxLoss: merged.maxLoss ?? null,
      pnl,
      pnlPercent,
      shared: merged.shared ?? false,
      editedAt: new Date().toISOString(),
      expirationStockPrice: merged.expirationStockPrice ?? null,
      theoreticalExitValue: merged.theoreticalExitValue ?? null,
      missedPnl: merged.missedPnl ?? null,
    }).where(eq(trades.id, id)).run();

    return this.getTrade(id);
  }

  async deleteTrade(id: string): Promise<boolean> {
    const result = db.delete(trades).where(eq(trades.id, id)).run();
    return result.changes > 0;
  }

  async toggleShare(tradeId: string): Promise<boolean> {
    const trade = await this.getTrade(tradeId);
    if (!trade) return false;

    const newShared = !trade.shared;
    db.update(trades).set({ shared: newShared }).where(eq(trades.id, tradeId)).run();
    return newShared;
  }

  async toggleLike(tradeId: string, userId: string): Promise<boolean> {
    const trade = await this.getTrade(tradeId);
    if (!trade) return false;

    const likes = trade.likes || [];
    const index = likes.indexOf(userId);
    
    if (index > -1) {
      likes.splice(index, 1);
    } else {
      likes.push(userId);
    }

    db.update(trades).set({ likes: JSON.stringify(likes) }).where(eq(trades.id, tradeId)).run();
    return index === -1; // Return true if now liked
  }

  async getExpiredTrades(): Promise<Trade[]> {
    const allTrades = await this.getTrades("closed");
    return allTrades.filter(t => 
      t.status === "CLOSED" && 
      t.expirationStockPrice === null &&
      t.legs.some(leg => leg.type !== "STOCK" && leg.expiration)
    );
  }

  async updateExpirationData(tradeId: string, stockPrice: number, theoreticalValue: number): Promise<Trade | undefined> {
    const trade = await this.getTrade(tradeId);
    if (!trade) return undefined;

    const multiplier = trade.strategy === "STOCK" ? 1 : 100;
    const theoreticalPnl = (theoreticalValue - trade.entryPrice) * trade.quantity * multiplier;
    const actualPnl = trade.pnl || 0;
    const missedPnl = theoreticalPnl - actualPnl;

    db.update(trades).set({
      expirationStockPrice: stockPrice,
      theoreticalExitValue: theoreticalValue,
      missedPnl: missedPnl,
    }).where(eq(trades.id, tradeId)).run();

    return this.getTrade(tradeId);
  }

  // ==================== Position Methods ====================

  async getPositionTrades(positionId: string): Promise<Trade[]> {
    const result = db.select().from(trades).where(eq(trades.positionId, positionId)).orderBy(desc(trades.createdAt)).all();
    return result.map(this.mapDbTradeToTrade);
  }

  async getUserOpenPositions(userId: string): Promise<Trade[]> {
    const result = db.select().from(trades)
      .where(and(eq(trades.userId, userId), eq(trades.status, "OPEN")))
      .orderBy(desc(trades.createdAt))
      .all();
    return result.map(this.mapDbTradeToTrade);
  }

  // ==================== Comment Methods ====================

  async getComments(tradeId: string): Promise<Comment[]> {
    return db.select().from(comments).where(eq(comments.tradeId, tradeId)).all();
  }

  async createComment(comment: InsertComment): Promise<Comment> {
    const id = uuidv4();
    const newComment = {
      id,
      tradeId: comment.tradeId,
      userId: comment.userId,
      content: comment.content,
      createdAt: new Date().toISOString(),
    };
    
    db.insert(comments).values(newComment).run();
    
    // Update comment count
    const trade = await this.getTrade(comment.tradeId);
    if (trade) {
      db.update(trades).set({ commentCount: (trade.commentCount || 0) + 1 }).where(eq(trades.id, comment.tradeId)).run();
    }

    return newComment;
  }

  // ==================== Stats Methods ====================

  async getUserStats(userId?: string): Promise<UserStats> {
    let allTrades: Trade[];
    
    if (userId) {
      allTrades = await this.getUserTrades(userId);
    } else {
      allTrades = await this.getTrades();
    }

    const closedTrades = allTrades.filter(t => t.status === "CLOSED");
    const openTrades = allTrades.filter(t => t.status === "OPEN");
    const wins = closedTrades.filter(t => (t.pnl ?? 0) > 0);
    
    const totalPnl = closedTrades.reduce((sum, t) => sum + (t.pnl ?? 0), 0);
    const winRate = closedTrades.length > 0 ? (wins.length / closedTrades.length) * 100 : 0;
    
    const sortedByPnl = [...closedTrades].sort((a, b) => (b.pnl ?? 0) - (a.pnl ?? 0));
    
    return {
      totalTrades: allTrades.length,
      winRate,
      totalPnl,
      bestTrade: sortedByPnl[0] || null,
      worstTrade: sortedByPnl[sortedByPnl.length - 1] || null,
      openTrades: openTrades.length,
      closedTrades: closedTrades.length,
    };
  }

  // ==================== Helper Methods ====================

  private mapDbTradeToTrade(row: any): Trade {
    return {
      id: row.id,
      ticker: row.ticker,
      strategy: row.strategy,
      status: row.status,
      legs: typeof row.legs === "string" ? JSON.parse(row.legs) : row.legs,
      entryPrice: row.entryPrice ?? row.entry_price,
      exitPrice: row.exitPrice ?? row.exit_price ?? undefined,
      quantity: row.quantity,
      entryDate: row.entryDate ?? row.entry_date,
      exitDate: row.exitDate ?? row.exit_date ?? undefined,
      notes: row.notes ?? undefined,
      maxProfit: row.maxProfit ?? row.max_profit ?? undefined,
      maxLoss: row.maxLoss ?? row.max_loss ?? undefined,
      userId: row.userId ?? row.user_id,
      createdAt: row.createdAt ?? row.created_at,
      pnl: row.pnl ?? undefined,
      pnlPercent: row.pnlPercent ?? row.pnl_percent ?? undefined,
      likes: typeof row.likes === "string" ? JSON.parse(row.likes) : (row.likes || []),
      commentCount: row.commentCount ?? row.comment_count ?? 0,
      shared: Boolean(row.shared),
      expirationStockPrice: row.expirationStockPrice ?? row.expiration_stock_price ?? null,
      theoreticalExitValue: row.theoreticalExitValue ?? row.theoretical_exit_value ?? null,
      missedPnl: row.missedPnl ?? row.missed_pnl ?? null,
      editedAt: row.editedAt ?? row.edited_at ?? undefined,
      positionId: row.positionId ?? row.position_id ?? undefined,
      adjustmentType: row.adjustmentType ?? row.adjustment_type ?? undefined,
      parentTradeId: row.parentTradeId ?? row.parent_trade_id ?? undefined,
    };
  }
}

export const sqliteStorage = new SQLiteStorage();
