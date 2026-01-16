# BlackBook - Trading Journal

A lightweight, self-hosted trading journal for tracking stock and options trades. Built with React, Express, and SQLite.

![BlackBook Screenshot](https://via.placeholder.com/800x400?text=BlackBook+Trading+Journal)

## Features

- 📊 **Track Stocks & Options** - Log stock trades and multi-leg options strategies
- 📈 **P&L Calculations** - Automatic profit/loss calculations with proper multipliers
- 🔄 **Position Tracking** - Track rolls and adjustments across a position's lifecycle
- 👥 **Social Feed** - Share trades and see what others are trading
- 🌓 **Dark/Light Mode** - Easy on the eyes, day or night
- 🔐 **User Authentication** - Email/password auth with SQLite sessions
- 💾 **SQLite Database** - Zero-config, file-based storage

## Supported Trade Types

### Stocks
- Long/Short positions with share-based P&L

### Options Strategies
- Long Call / Long Put
- Covered Call / Cash-Secured Put
- Bull Call Spread / Bear Put Spread
- Iron Condor / Iron Butterfly
- Straddle / Strangle
- Calendar Spreads
- Custom multi-leg strategies

## Quick Start

```bash
# Clone the repository
git clone https://github.com/justinpreston/black-book.git
cd black-book

# Install dependencies
npm install

# Start development server
npm run dev
```

The app will be available at `http://localhost:5000`

## Configuration

Copy `.env.example` to `.env` and configure:

```env
# Stock quotes (optional)
ALPHA_VANTAGE_API_KEY=your_key_here

# Options data (optional)
TRADIER_API_KEY=your_key_here

# Server
PORT=5000
HOST=localhost

# Database location (default: ./blackbook.db)
DB_PATH=/path/to/blackbook.db
```

### API Keys

- **Alpha Vantage** (free): Get real-time stock quotes at [alphavantage.co](https://www.alphavantage.co/support/#api-key)
- **Tradier** (free): Get options chains and Greeks at [developer.tradier.com](https://developer.tradier.com/)

## Tech Stack

- **Frontend**: React, TypeScript, TanStack Query, Tailwind CSS, shadcn/ui
- **Backend**: Express.js, TypeScript
- **Database**: SQLite with Drizzle ORM
- **Auth**: Cookie-based sessions with bcrypt password hashing

## Project Structure

```
├── client/              # React frontend
│   ├── src/
│   │   ├── components/  # UI components
│   │   ├── pages/       # Route pages
│   │   ├── hooks/       # Custom hooks
│   │   └── lib/         # Utilities
├── server/              # Express backend
│   ├── db.ts            # SQLite database setup
│   ├── sqlite-storage.ts # Data access layer
│   ├── routes.ts        # API routes
│   ├── alpha-vantage.ts # Stock quote API
│   └── tradier.ts       # Options data API
├── shared/              # Shared types/schemas
└── blackbook.db         # SQLite database file
```

## API Endpoints

### Authentication
- `POST /api/auth/register` - Create account
- `POST /api/auth/login` - Login
- `POST /api/auth/logout` - Logout
- `GET /api/auth/status` - Check auth status

### Trades
- `GET /api/trades` - List all trades
- `GET /api/trades/mine` - User's trades
- `GET /api/trades/shared` - Shared trades feed
- `POST /api/trades` - Create trade
- `PUT /api/trades/:id` - Update trade
- `DELETE /api/trades/:id` - Delete trade
- `POST /api/trades/:id/roll` - Roll a position

### Market Data
- `GET /api/quotes/:symbol` - Stock quote
- `GET /api/options/expirations/:symbol` - Option expirations
- `GET /api/options/chain/:symbol/:expiration` - Options chain

## Development

```bash
# Run in development mode (hot reload)
npm run dev

# Build for production
npm run build

# Run production build
npm start

# Type check
npm run typecheck
```

## License

MIT

## Contributing

Contributions welcome! Please open an issue or PR.
