# Expense Management

A personal expense and budget tracker: record income and expenses, set monthly budgets per
category, import bank statements, and see where the money goes. v1 is a conventional web app;
v2 makes it AI-first (auto-categorisation, natural-language questions, real-time alerts).

See [docs/SPEC.md](docs/SPEC.md) for scope, data model, API and milestones.

| Part | Stack |
|---|---|
| `backend/` | Node.js 22, Express 5, TypeScript, PostgreSQL 16 via Knex, zod, Jest |
| `frontend/` | Angular 22, Angular Material, Vitest; nginx in production |
| Infra | Docker, docker-compose, GitHub Actions; hosting on Render or Railway |

## Run everything with Docker

```bash
docker compose up --build
```

Then open http://localhost:8080. The API is at http://localhost:3000/api/v1/health.
Migrations and default categories are applied automatically when the API starts.

## Develop locally (hot reload)

Prerequisites: Node.js 22+, Docker (for PostgreSQL) or a local PostgreSQL 16.

```bash
# 1. Database
docker compose up -d db

# 2. API  (http://localhost:3000)
cd backend
cp .env.example .env
npm install
npm run migrate && npm run seed
npm run dev

# 3. Web app  (http://localhost:4200, proxies /api to the API)
cd ../frontend
npm install
npm start
```

## Useful commands

| Where | Command | What it does |
|---|---|---|
| backend | `npm test` | Unit and API tests |
| backend | `npm run lint` / `npm run typecheck` | ESLint / TypeScript checks |
| backend | `npm run migrate` / `npm run migrate:rollback` | Apply / undo the latest migration batch |
| backend | `npm run seed` | Insert default categories (safe to re-run) |
| frontend | `npm test` | Component and service tests |
| frontend | `npm run build` | Production build into `dist/` |

New migrations go in `backend/src/db/migrations/` named `YYYYMMDDHHMMSS_description.ts`.

## How the pieces connect

```
Browser ──► nginx (frontend container)
              ├── /        → Angular app
              └── /api/*   → backend (Express) ──► PostgreSQL
```

The browser only ever talks to one origin, so auth cookies stay first-party and no CORS
is needed in production. In local development `ng serve` does the same proxying.

## CI

Every pull request runs: backend lint, type-check, tests, build and migrations against a real
PostgreSQL; frontend tests and build; then a Docker smoke test that starts the full stack with
docker compose and checks the API health through nginx.

## Milestones

- [x] M0 Spec
- [x] M1 Project setup, database schema, CI
- [ ] M2 Auth, categories and transactions API
- [ ] M3 Angular screens: auth, transactions, categories
- [ ] M4 Budgets and dashboard
- [ ] M5 CSV import
- [ ] M6 Deployment to Render/Railway
