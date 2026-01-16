import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";
import { eq, and, desc } from "drizzle-orm";
import path from "path";

// SQLite database file location
const DB_PATH = process.env.DB_PATH || path.join(process.cwd(), "blackbook.db");

// Create database connection
const sqlite = new Database(DB_PATH);
sqlite.pragma("journal_mode = WAL"); // Better performance

export const db = drizzle(sqlite);

// Schema definitions for SQLite
export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").unique().notNull(),
  passwordHash: text("password_hash").notNull(),
  username: text("username").unique().notNull(),
  displayName: text("display_name").notNull(),
  avatarUrl: text("avatar_url"),
  createdAt: text("created_at").notNull().default(new Date().toISOString()),
});

export const trades = sqliteTable("trades", {
  id: text("id").primaryKey(),
  ticker: text("ticker").notNull(),
  strategy: text("strategy").notNull(),
  status: text("status").notNull(),
  legs: text("legs").notNull(), // JSON string
  entryPrice: real("entry_price").notNull(),
  exitPrice: real("exit_price"),
  quantity: integer("quantity").notNull(),
  entryDate: text("entry_date").notNull(),
  exitDate: text("exit_date"),
  notes: text("notes"),
  maxProfit: real("max_profit"),
  maxLoss: real("max_loss"),
  userId: text("user_id").notNull(),
  createdAt: text("created_at").notNull(),
  pnl: real("pnl"),
  pnlPercent: real("pnl_percent"),
  likes: text("likes").notNull().default("[]"), // JSON array
  commentCount: integer("comment_count").notNull().default(0),
  shared: integer("shared", { mode: "boolean" }).notNull().default(false),
  expirationStockPrice: real("expiration_stock_price"),
  theoreticalExitValue: real("theoretical_exit_value"),
  missedPnl: real("missed_pnl"),
  editedAt: text("edited_at"),
  positionId: text("position_id"),
  adjustmentType: text("adjustment_type"),
  parentTradeId: text("parent_trade_id"),
});

export const comments = sqliteTable("comments", {
  id: text("id").primaryKey(),
  tradeId: text("trade_id").notNull(),
  userId: text("user_id").notNull(),
  content: text("content").notNull(),
  createdAt: text("created_at").notNull(),
});

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  expiresAt: text("expires_at").notNull(),
  createdAt: text("created_at").notNull(),
});

// Initialize tables
export function initDatabase() {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      avatar_url TEXT,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS trades (
      id TEXT PRIMARY KEY,
      ticker TEXT NOT NULL,
      strategy TEXT NOT NULL,
      status TEXT NOT NULL,
      legs TEXT NOT NULL,
      entry_price REAL NOT NULL,
      exit_price REAL,
      quantity INTEGER NOT NULL,
      entry_date TEXT NOT NULL,
      exit_date TEXT,
      notes TEXT,
      max_profit REAL,
      max_loss REAL,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      pnl REAL,
      pnl_percent REAL,
      likes TEXT NOT NULL DEFAULT '[]',
      comment_count INTEGER NOT NULL DEFAULT 0,
      shared INTEGER NOT NULL DEFAULT 0,
      expiration_stock_price REAL,
      theoretical_exit_value REAL,
      missed_pnl REAL,
      edited_at TEXT,
      position_id TEXT,
      adjustment_type TEXT,
      parent_trade_id TEXT
    );

    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      trade_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_trades_user_id ON trades(user_id);
    CREATE INDEX IF NOT EXISTS idx_trades_shared ON trades(shared);
    CREATE INDEX IF NOT EXISTS idx_comments_trade_id ON comments(trade_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
  `);

  console.log(`SQLite database initialized at: ${DB_PATH}`);
}

export { eq, and, desc };
