# Expense Management

**A multi-tenant corporate expense and spend management platform for Indian businesses, built on
the MEAN stack (MongoDB, Express, Angular, Node.js) with TypeScript end to end.**

The goal: employees submit expense claims with receipts in under a minute, managers approve them
with policy issues already highlighted, and finance teams reimburse, control department budgets and
see where the company's money goes, with a full audit trail.

> **Status: in active development.** Built so far: company sign-up, secure authentication, users,
> departments and roles, **expense claims with receipts and live policy checks**, the **two-step
> approval workflow with notifications**, **reimbursement batches, department budgets and spend
> reports**, **corporate card statement import with automatic matching**, categories and policies,
> the MongoDB data model, a seeded demo company, Docker setup and CI. The AI features are
> **designed but not built yet**; they are listed
> under [Planned](#planned) and in the [Roadmap](#roadmap). The full design is in
> [docs/SPEC.md](docs/SPEC.md).

---

## The problem

In many companies, expense claims still run on paper bills, spreadsheets and email:

- Employees lose receipts and wait weeks to be reimbursed.
- Managers approve without knowing whether a bill breaks company policy.
- Finance checks every claim by hand, chases missing receipts and finds budget overruns only at
  month end.
- Nobody can easily answer *"Where is our money going?"*

## What works today

### Expense claims
- **My claims**: totals waiting for approval, approved and reimbursed; filters for open, drafts,
  returned and reimbursed claims; who each claim is currently with.
- **Claim form**: any number of bills, receipt photos or PDFs (up to 5 MB each) with thumbnails and
  a viewer, and **policy warnings while typing**: problems that block submission in red, bills over
  a limit in amber with a justification box.
- **Submission**: claims go to the employee's manager, or straight to finance for people without
  one. The rules are checked again on the server at submit time.
- **Returned claims** show the approver's comment and can be fixed and resubmitted; claims can be
  withdrawn until a manager approves them; drafts that were never submitted can be deleted.
- **Claim history**: every step is recorded in an append-only audit trail and shown on the claim.
- **Duplicate receipts**: uploading a receipt that already exists anywhere in the company is
  flagged, with the earlier claim and uploader.
- **Categories and policies** (finance): per-bill, daily and monthly limits, receipt thresholds,
  bill age, project codes and blocked categories; categories are archived, never deleted.

### Approvals
- **Approvals inbox** for managers (their team's claims) and a **shared finance queue** for final
  approval, showing how long each claim has waited and whether any bill is over a policy limit.
- **Decisions** from the claim page: approve with an optional comment, or return for changes or
  reject with a required comment. **Bulk approve** several claims at once, with a warning when
  some have bills over a limit.
- **Workflow rules**, enforced by the API:

  ```
   Draft ──► Submitted ──► Manager approved ──► Finance approved
     ▲            │                │
     └─ Returned ─┴─── Rejected ◄──┘
  ```

  Nobody approves their own claim; claims from people without a manager go straight to finance;
  **four-eyes rule**: whoever approved as manager cannot also give the final approval; policy is
  re-checked before each approval; if two people decide at once, only one decision counts.
- **Decided by me**: every claim the approver has acted on, with their decision and comment.
- **Notifications**: a bell with an unread count tells approvers when claims arrive and employees
  when their claim is approved, returned or rejected; the Approvals menu shows how many are waiting.

### Reimbursements, budgets and reports
- **Reimbursements** (finance): claims with final approval wait in **Ready to pay**, grouped by
  employee. Finance selects people and creates a **payout batch** (`PAY-2026-0001`), downloads a
  **payout CSV** for the bank or payroll team, then **marks it as paid** with the bank reference
  (UTR). That marks every claim as reimbursed and notifies each employee. A claim can only be in
  one batch, even if two people create batches at the same time; an unpaid batch can be deleted.
- **Budgets** (finance sets them; managers see their own departments): a monthly budget per
  department, showing **spent** (approved by finance) and **waiting** (still being approved)
  against it, with a usage bar and a clear state (on track, 80% or more used, over budget). Budgets
  can be edited inline or copied from the previous month. **Alerts** go to finance and the
  department head once when a department reaches 80% and again at 100%.
- **Reports** (finance sees the whole company; managers see their team): this month, last month,
  this quarter, last 3 months or this financial year (April to March); approved spend only or
  including pending claims. Shows totals, reimbursed vs awaiting payment, average time to approve
  and the share of bills over a policy limit, with charts by month, category, department, top
  spenders and top merchants. Every chart has a table view and the data exports as a CSV.
- Spend is counted by **bill date** in Indian time, so a bill dated 31 March falls in that month
  and financial year whatever time it was submitted.

### Corporate cards
- **Paid with own money or the company card**, per bill. Card bills are already paid by the
  company, so they are **never paid back to the employee**: a claim shows what is to be reimbursed
  and what is on the card, and payout batches and payout files include only the own-money part.
  Budgets and reports still count all company spend.
- **Statement import** (finance): upload the card statement CSV exported from the bank. The
  importer finds the header row (even below a few lines of bank details), recognises common
  column names (Txn Date, Narration, Amount (INR), Dr/Cr, Card No…), reads Indian day-first dates
  and Dr/Cr, bracketed or minus amounts, separate debit and credit columns, and statements for a
  single card. Credits, refunds and payments are skipped. A **preview** shows the columns found,
  new versus already imported charges, unreadable rows with their line numbers and any cards not
  assigned to anyone, before anything is saved. Uploading the same statement again adds nothing.
- **Only the last 4 digits** of a card number are kept; the file itself is not stored.
- **Automatic matching**: each charge is matched to a card bill on the cardholder's submitted
  claim with the same amount, dated within 3 days. When two bills fit equally, the charge is left
  for a person to decide. Matching runs after an import, when a cardholder submits a claim, and
  when a card is assigned.
- **Company cards page** (finance): charges that still need a claim (oldest first, overdue after
  14 days), matched charges with links to their claims, and ignored charges with the reason.
  Finance can **match by hand** from suggested bills (within 10 days and 10% of the amount),
  unmatch, **ignore** a charge that needs no claim (personal spend recovered from salary, a refund),
  restore it, **assign an unknown card** to a person, and **send reminders** (at most once a day per
  charge). Every statement upload is listed with what happened to its rows.
- **Card charges** (cardholders): their open charges, with **Add to a new claim** to start a claim
  with the charge filled in, and the charges already matched. Cardholders are notified when a
  statement brings charges that need a claim.
- **Links stay correct**: if a returned claim's card bill is changed (amount, date or payment) or
  removed, or a claim is rejected or withdrawn, its charge goes back to "needs a claim", and the
  claim's history records both the match and the unlinking.

### Companies, users and roles
- **Company sign-up**: anyone can create a company account and becomes its first admin.
- **Invitations**: admins invite users and get a shareable invitation link; invitees set their own
  password. Admins can issue a new link if one expires.
- **Users and departments admin** (Angular Material screens): create, edit and disable users;
  assign roles (admin, finance, manager, employee), departments and reporting managers.
- **Safeguards**: reporting loops are rejected, at least one admin always remains, and disabled
  users are signed out everywhere.
- **Role-based navigation**: the web app shows each role only the pages it can use, and the API
  enforces the same rules on every endpoint.
- **Multi-tenancy**: every company-owned document carries its organisation id, and every query is
  scoped to the signed-in user's company.

### Authentication and security
- Passwords hashed with bcrypt.
- Short-lived JWT access tokens kept only in memory in the browser.
- Refresh tokens in an httpOnly, SameSite=Strict cookie, stored hashed and rotated on every use;
  reusing an old one ends all of that user's sessions (stolen-token detection).
- Sign-in, sign-up and invitation endpoints are rate-limited; unknown emails and wrong passwords
  get the same response.
- Every request body validated with zod; Helmet security headers; secrets redacted from logs.
- Receipts checked by their actual file content (not the name), stored in MongoDB GridFS, and
  served only to the employee, their manager and finance.
- No secrets in the repository.

### Policy engine
A pure TypeScript module (`backend/src/modules/policy/evaluate.ts`) that checks claim line items
against per-category rules and returns hard (blocking) or soft (justification needed) violations:

| Rule | Example |
|---|---|
| Limit per bill | Meals: up to ₹1,500 per bill |
| Limit per day or month | Mobile: up to ₹1,000 per month |
| Receipt required above an amount | Receipts needed for bills over ₹500 |
| Blocked categories | Alcohol is not reimbursable |
| Maximum bill age, no future dates | Bills older than 60 days can't be claimed |
| Project required | Client travel must name a project |

Day and month limits use Indian Standard Time and count the employee's other submitted, approved
and reimbursed claims. It has no database access, so the same code runs on save, while the claim is
being typed, on submit, and later at each approval and from AI tools.

### Data model and demo company
- Mongoose schemas for organisations, users, departments, categories, budgets, claims, receipts,
  payout batches, card statements and card transactions, and an append-only claim audit trail
  (`claim_events`). Amounts are stored as whole paise, so there
  are no rounding errors in money.
- `npm run seed` creates a fictional demo company with three departments, ten expense categories
  with policies, monthly budgets, about three months of claims in every workflow state, paid payout
  batches, five cardholders and card statements for the previous months. The sign-in page has
  one-click demo logins for each role.

### Engineering quality
- **Tests**: Jest unit tests and Supertest API tests, integration tests against a real MongoDB on
  Node's test runner, and Vitest tests for the Angular app.
- **CI**: GitHub Actions runs lint, type checks, build, seed scripts, unit tests and MongoDB
  integration tests (with a MongoDB service container) on every pull request.
- **Docker**: `docker compose up --build` runs MongoDB, the API and the nginx-served web app.

## Planned

These are designed in [docs/SPEC.md](docs/SPEC.md) and **not implemented yet**.

### AI features (A1 to A6)
No AI or LLM code is in the repository yet. The data model and policy engine are designed so these
can be added without redesign:

| Feature | What the user will see | Technique |
|---|---|---|
| Receipt reading | Upload a photo of a bill and the claim fills itself in: merchant, date, amount, GST and category | LLM with vision, structured output |
| Policy assistant | Ask *"Can I claim a cab to the airport at 11 pm?"* and get an answer quoting the company policy | RAG with MongoDB Atlas Vector Search |
| Finance copilot | Ask *"Which departments are over budget this quarter, and why?"* | LLM agent calling the platform's own APIs as tools |
| MCP server | Use the platform from Claude Desktop or any MCP client | Model Context Protocol |
| Anomaly detection | Duplicate receipts and bills split to stay under limits are flagged for approvers | Rules and statistics, with LLM explanations |
| Real-time alerts | Instant approval requests and budget alerts | WebSockets |

Planned guardrails: AI recommends and people decide. No claim is approved, rejected or paid by AI,
the AI only sees the signed-in user's own company data, and every number in an AI answer comes
from a database query.

## Tech stack

| Layer | In use today | Planned |
|---|---|---|
| Frontend | Angular 22 (standalone components, signals), Angular Material | |
| Backend | Node.js 22, Express 5, TypeScript, zod, JWT, bcrypt, Helmet, pino | WebSockets |
| Database | MongoDB (local or Atlas) with Mongoose, GridFS for receipts | Atlas Vector Search |
| AI | | Claude or OpenAI APIs (or a local model via Ollama), LangChain.js, MCP TypeScript SDK |
| Quality | Jest, Supertest, Node test runner, Vitest, ESLint, GitHub Actions | |
| Delivery | Docker (one production image), Render Blueprint, MongoDB Atlas, Docker Compose for local | |

## Architecture

```
Browser ──► Web app (Angular, served by nginx)
               └── /api ──► API (Node.js + Express) ──► MongoDB
```

The browser talks to one address, and nginx forwards `/api` to the API, so the refresh-token
cookie stays SameSite=Strict and no cross-origin setup is needed in production.

The API is organised by module (`auth`, `users`, `departments`, `categories`, `policy`, `claims`,
`receipts`, `approvals`, `notifications`) under
`backend/src/modules`, with shared Mongoose models in `backend/src/models`. The Angular app uses
lazy-loaded routes, route guards per role, and an HTTP interceptor that attaches the access token
and refreshes it when it expires.

## Roadmap

| Milestone | Scope | Status |
|---|---|---|
| M0 | Product and technical spec | ✅ Done |
| M1 | Project scaffold: API, web app shell, CI | ✅ Done |
| M1b | MongoDB data model, policy engine, demo company seed | ✅ Done |
| M2 | Company sign-up, login, invitations, users, departments, roles | ✅ Done |
| M3 | Categories and policies screens, claims with receipts | ✅ Done |
| M4 | Approval workflow, approvals inbox, notifications | ✅ Done |
| M5 | Reimbursements, budgets, dashboards and reports | ✅ Done |
| M6 | Corporate card statement import and matching | ✅ Done |
| M7 | Deployment to Render and Atlas | ✅ Done |
| A1–A6 | AI features listed above | ⏳ Next |

## Getting started

You need **Node.js 22+** and a **free MongoDB Atlas cluster**. Docker is optional.

### 1. Create the database (one time, about 10 minutes)

1. Sign up at [mongodb.com/cloud/atlas/register](https://www.mongodb.com/cloud/atlas/register) and
   create a **Free** cluster (AWS, Mumbai region works well from India).
2. Create a **database user** (for example `expense_app`) with an autogenerated password, and
   keep the password somewhere safe.
3. Under **Network Access**, add your current IP address.
4. Click **Connect → Drivers** and copy the connection string.

### 2. Configure the API

```bash
cd backend
cp .env.example .env          # Windows PowerShell: Copy-Item .env.example .env
```

Open `backend/.env` and set `MONGODB_URI` to your connection string. Replace `<db_password>`
with the database user's password, and put the database name `expense` after the host:

```
MONGODB_URI=mongodb+srv://expense_app:YOUR_PASSWORD@cluster0.xxxxx.mongodb.net/expense?retryWrites=true&w=majority
```

If the password contains special characters such as `@`, `:` or `/`, URL-encode them (for example
`@` becomes `%40`), or generate a password without them. `.env` is ignored by Git and must never be committed.

### 3. Run it

```bash
# Terminal 1: API on http://localhost:3000
cd backend
npm install
npm run seed        # creates the demo company (safe to re-run)
npm run dev

# Terminal 2: web app on http://localhost:4200
cd frontend
npm install
npm start
```

Open http://localhost:4200 and sign in. The sign-in page has one-click buttons for the demo
company's finance admin, a manager and an employee, so you can see the app from each role's
point of view. You can also **create your own company** with *Create a company account*.

### Demo company

`npm run seed` creates **Acme Technologies (Demo)**, a fictional company with three departments,
ten expense categories with policies, monthly budgets and about three months of claims in every
workflow state. All demo users share the password `Demo@12345`.

Rahul, Sneha, Kavya, Vikram and Meera have company cards; their flights, hotels and fuel are on
the card. Statements for the previous months are already imported, with a few charges still
waiting for a claim and one card (ending 2290) not assigned to anyone. To see automatic matching,
sign in as Anita, open **Company cards → More → Download a sample statement**, then import that
file: it holds this month's card bills from submitted claims, a few unclaimed charges, a refund
and an unassigned card.

| User | Role | Department |
|---|---|---|
| anita.rao@acme.example | Finance admin, org admin | Finance |
| deepak.kumar@acme.example | Finance | Finance |
| rahul.mehta@acme.example | Manager, card ending 4021 | Engineering |
| sneha.iyer@acme.example (card 3186), arjun.nair@acme.example | Employee (reports to Rahul) | Engineering |
| kavya.reddy@acme.example | Manager, card ending 7733 | Sales |
| vikram.singh@acme.example (card 5528), meera.joshi@acme.example (card 9104) | Employee (reports to Kavya) | Sales |

`npm run seed:reset` deletes and recreates only the demo company.

### Useful commands

| Where | Command | What it does |
|---|---|---|
| backend | `npm test` | Unit tests |
| backend | `npm run test:integration` | Tests against a real MongoDB (set `MONGODB_URI_TEST`, e.g. `mongodb://localhost:27017`) |
| backend | `npm run lint` / `npm run typecheck` | ESLint / TypeScript checks |
| backend | `npm run seed` / `npm run seed:reset` | Create / recreate the demo company |
| backend | `npm run db:indexes` | Sync database indexes with the schemas |
| frontend | `npm test` / `npm run build` | Tests / production build |

### Deploy your own copy (Render + Atlas, free)

The repository is ready for Render: `render.yaml` deploys one free web service that runs the API
and serves the web app on the same address, with the demo company seeded and reset daily.
**[docs/DEPLOY.md](docs/DEPLOY.md)** walks through it step by step (about 15 minutes): an Atlas
database user, network access, then
[render.com/deploy?repo=https://github.com/sonypattu/Expense-management](https://render.com/deploy?repo=https://github.com/sonypattu/Expense-management).

### With Docker (optional)

`docker compose up --build` starts MongoDB, the API (with the demo company) and the web app.
Then open http://localhost:8080.

### Troubleshooting

| Message | Fix |
|---|---|
| `MONGODB_URI still contains the <db_password> placeholder` | Put the database user's password in `.env` |
| `Could not connect to MongoDB ... bad auth` | Wrong username or password in `MONGODB_URI` |
| Sign-in says *Too many attempts* | Wait a minute (sign-in is rate-limited) |
| `Could not connect to MongoDB ... Server selection timed out` | Add your current IP under Atlas → Network Access (it changes on new Wi-Fi) |
| Web app shows **API: offline** | The API isn't running; start it in Terminal 1 |

## Documentation

- [docs/DEPLOY.md](docs/DEPLOY.md): deploying to Render and MongoDB Atlas
- [docs/SPEC.md](docs/SPEC.md): full product and technical specification, covering scope,
  workflow, data model, API, security, architecture, AI design and milestones.

## License

See [LICENSE](LICENSE).
