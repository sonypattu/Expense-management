# Expense Management — Product & Technical Spec (v1 MVP)

Status: Approved for v1 build (decisions recorded in section 12)
Owner: Sunitha Veeramachaneni

## 1. Goal

A personal expense and budget tracker for individuals in India. Users record income
and expenses, set monthly budgets per category, import bank statements, and see where
their money goes. v1 is a conventional web app; v2 makes it AI-first (section 10).

## 2. Scope

### In scope (v1)
1. Sign up, log in, log out (email + password).
2. Add, edit, delete and list transactions (income / expense).
3. Default categories plus user-defined categories.
4. Monthly budget per expense category.
5. Dashboard: month totals, budget usage per category, 6-month trend.
6. CSV import of bank statements with preview and duplicate detection.

### Out of scope (v1)
- Multiple currencies (INR only), shared/family accounts, bank API sync (Account Aggregator),
  mobile apps, recurring transactions, receipts/attachments.
- Forgot / reset password by email — moved to v2.

## 3. User stories

| # | As a user I want to… | Acceptance criteria |
|---|---|---|
| U1 | create an account | Email unique; password ≥ 8 chars; land on dashboard after sign-up |
| U2 | log in and stay logged in | Session lasts 7 days via refresh token; logout ends it |
| U3 | add a transaction | Amount > 0, date not in future, category required; appears in list instantly |
| U4 | edit or delete a transaction | Delete asks for confirmation; dashboard updates |
| U5 | filter transactions | By month, category, type, text search on note; paginated, 25 per page |
| U6 | manage categories | Add/rename/archive custom ones; defaults can't be deleted; archived ones hidden from pickers but kept on old transactions |
| U7 | set monthly budgets | One amount per expense category per month; "copy last month" action |
| U8 | see my month at a glance | Income, expense, net; per-category spent vs budget with % bar; >80% amber, >100% red |
| U9 | see trends | Bar chart of income vs expense for last 6 months |
| U10 | import a CSV statement | Upload → map columns → preview → confirm; duplicates flagged and skipped by default |

## 4. Screens

1. **Login / Sign up**
2. **Dashboard** — month picker, 3 summary cards, budget progress list, 6-month chart, recent 5 transactions
3. **Transactions** — filter bar, table, "Add" button opening a side panel form
4. **Budgets** — month picker, one row per expense category with editable amount, copy-last-month
5. **Categories** — list with type, colour, archive toggle
6. **Import** — 3-step wizard: upload, column mapping + preview, result summary

## 5. Data model (PostgreSQL)

Money is stored as integer **paise** (`BIGINT`) to avoid floating-point errors.

```sql
users (
  id            UUID PK,
  email         CITEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,          -- bcrypt, cost 12
  name          TEXT NOT NULL,
  created_at    TIMESTAMPTZ DEFAULT now()
)

categories (
  id          UUID PK,
  user_id     UUID NULL REFERENCES users,   -- NULL = system default
  name        TEXT NOT NULL,
  type        TEXT CHECK (type IN ('income','expense')),
  colour      TEXT,
  archived    BOOLEAN DEFAULT false,
  UNIQUE (user_id, name, type)
)

transactions (
  id           UUID PK,
  user_id      UUID NOT NULL REFERENCES users,
  category_id  UUID NOT NULL REFERENCES categories,
  type         TEXT CHECK (type IN ('income','expense')),
  amount_paise BIGINT NOT NULL CHECK (amount_paise > 0),
  txn_date     DATE NOT NULL,
  note         TEXT,
  source       TEXT DEFAULT 'manual',     -- 'manual' | 'csv'
  import_id    UUID NULL REFERENCES imports,
  dedupe_hash  TEXT,                      -- sha256(user_id|date|amount|normalised note)
  created_at   TIMESTAMPTZ DEFAULT now(),
  updated_at   TIMESTAMPTZ DEFAULT now()
)
INDEX (user_id, txn_date), INDEX (user_id, category_id), INDEX (user_id, dedupe_hash)

budgets (
  id            UUID PK,
  user_id       UUID NOT NULL REFERENCES users,
  category_id   UUID NOT NULL REFERENCES categories,
  month         DATE NOT NULL,            -- first day of month
  amount_paise  BIGINT NOT NULL CHECK (amount_paise >= 0),
  UNIQUE (user_id, category_id, month)
)

imports (
  id          UUID PK,
  user_id     UUID NOT NULL REFERENCES users,
  filename    TEXT,
  row_count   INT, imported_count INT, skipped_count INT,
  created_at  TIMESTAMPTZ DEFAULT now()
)

refresh_tokens (
  id UUID PK, user_id UUID REFERENCES users, token_hash TEXT, expires_at TIMESTAMPTZ, revoked BOOLEAN DEFAULT false
)
```

Default categories — Expense: Food & Dining, Groceries, Transport, Rent, Utilities,
Shopping, Health, Entertainment, Education, Travel, EMI & Loans, Other.
Income: Salary, Business, Interest, Refund, Other.

## 6. REST API (`/api/v1`, JSON)

All endpoints except auth require `Authorization: Bearer <access token>`.
Every query is scoped to the logged-in user.

| Method | Path | Purpose |
|---|---|---|
| POST | /auth/signup | Create account → tokens |
| POST | /auth/login | → access token (15 min) + refresh token (7 days, httpOnly cookie) |
| POST | /auth/refresh | Rotate refresh token |
| POST | /auth/logout | Revoke refresh token |
| GET | /me | Current user |
| GET | /categories | List (defaults + own) |
| POST / PATCH | /categories, /categories/:id | Create / rename / archive |
| GET | /transactions?month=&categoryId=&type=&q=&page= | Filtered, paginated list |
| POST / PATCH / DELETE | /transactions, /transactions/:id | CRUD |
| GET | /budgets?month=YYYY-MM | Budgets with spent amount per category |
| PUT | /budgets | Upsert array of {categoryId, month, amount} |
| POST | /budgets/copy?from=&to= | Copy previous month |
| GET | /dashboard?month=YYYY-MM | Totals, budget usage, 6-month trend, recent |
| POST | /imports/preview | multipart CSV + column mapping → parsed rows with duplicate flags |
| POST | /imports/commit | Selected rows → creates transactions, returns summary |

Errors: `{ "error": { "code": "VALIDATION_ERROR", "message": "...", "fields": {...} } }`
with proper HTTP status codes.

## 7. CSV import rules

- Max 5 MB / 5,000 rows; UTF-8; comma or semicolon delimited.
- User maps columns: Date, Description, and either one Amount column (negative = expense)
  or separate Debit / Credit columns.
- Date formats accepted: DD/MM/YYYY, DD-MM-YYYY, YYYY-MM-DD, DD-MMM-YY.
- Category defaults to "Other" in v1 (v2: AI auto-categorisation).
- Duplicates (same dedupe hash already in DB or earlier in file) are flagged and unticked.

## 8. Non-functional requirements

- **Security:** bcrypt passwords; JWT access tokens; refresh tokens hashed and rotated;
  helmet, CORS allow-list, rate limit on auth (10/min/IP); input validation with zod on
  every endpoint; parameterised SQL only; no secrets in the repo (`.env.example` only).
- **Performance:** dashboard API < 300 ms for 10k transactions per user.
- **Quality:** unit tests for services; API integration tests against a test DB; CI runs
  lint + tests on every PR.
- **Accessibility:** keyboard navigable forms, labelled inputs, colour not the only signal
  on budget bars.

## 9. Architecture & repo layout

```
Expense-management/
  backend/     Node.js 22 LTS + Express 5 + TypeScript, pg + Knex migrations, zod, Jest + Supertest
  frontend/    Angular 22 (standalone, zoneless), Angular Material, charts library chosen in M4; nginx in production
  docs/        SPEC.md and decisions
  docker-compose.yml   postgres + backend + frontend for local dev
  .github/workflows/ci.yml
```

In production the frontend's nginx proxies `/api` to the backend, so the browser only talks
to one origin (first-party auth cookies, no CORS).

Deployment target: Render (or Railway) with its managed PostgreSQL for v1. Both deploy
the Docker images from this repo, so switching between them later is cheap.

## 10. v2 — AI-first roadmap (not in MVP)

- Auto-categorise transactions (on create and CSV import) with LLM + user-correction feedback loop.
- Natural-language questions over own data ("How much on travel since August?").
- Real-time budget alerts (WebSocket / push) when spending crosses thresholds.
- Monthly AI insight summary.
- Forgot / reset password by email (needs an email provider, e.g. SendGrid or Resend).

The v1 data model already supports these (note text, `source`, `dedupe_hash`, per-month budgets).

## 11. Milestones

| M | Deliverable |
|---|---|
| M0 | Spec approved (this doc) |
| M1 | Repo scaffold, docker-compose, DB migrations + seeds, CI |
| M2 | Auth + categories + transactions API with tests |
| M3 | Angular app: auth, transactions, categories |
| M4 | Budgets + dashboard (API + UI) |
| M5 | CSV import |
| M6 | Deployment pipeline + README setup guide |

## 12. Decisions

| Date | Decision |
|---|---|
| 2026-12-16 | Host v1 on Render or Railway (not AWS) |
| 2026-12-16 | UI library: Angular Material |
| 2026-12-16 | Forgot password deferred to v2 |
| 2026-12-16 | Node 22 LTS (Node 20 reached end of life in April 2026) and the current Angular (22) instead of 18 |
| 2026-12-16 | Fonts and icons bundled from npm, not loaded from Google Fonts |
