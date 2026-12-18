# Expense Management

**A corporate expense and spend management platform for Indian businesses, built on the MEAN
stack and designed to become AI-first.**

Employees submit expense claims with receipts in under a minute. Managers approve them with
policy issues already highlighted. Finance teams verify, reimburse in batches, control department
budgets and see where the company's money goes, all in one place with a full audit trail.

> **Status:** in active development. The product spec is complete ([docs/SPEC.md](docs/SPEC.md)),
> and the project scaffold (API, web app, CI) is in place. See [Roadmap](#roadmap).

---

## The problem

In many companies, expense claims still run on paper bills, spreadsheets and email:

- Employees lose receipts and wait weeks to be reimbursed.
- Managers approve without knowing whether a bill breaks company policy.
- Finance checks every claim by hand, chases missing receipts and finds budget overruns only at
  month end.
- Nobody can easily answer *"Where is our money going?"*

## What it does

### For employees
- Create a claim with one or more bills: merchant, date, amount, category, project.
- Upload receipt photos or PDFs.
- See policy warnings **while filling in the claim**, not after it's rejected.
- Track every claim from submitted to reimbursed.

### For managers
- An approvals inbox showing each claim's policy violations at a glance.
- Approve, reject, or return a claim for changes, with comments.
- See their team's spend and their department's budget.

### For finance
- Final approval and **reimbursement batches**, with a payout file export (CSV).
- **Department budgets** by month or quarter: spent, committed and remaining, with alerts at 80%
  and 100%.
- **Spend reports** by category, department, employee and month, plus top merchants and policy
  violation rates.
- **Corporate card statement import**, with card transactions matched automatically to claims.
- Configure expense categories and the **policy rules** behind them.

### For administrators
- Company sign-up, user invites, departments and roles.
- Each company's data is fully isolated from every other company's.

## How a claim flows

```
 Draft ──► Submitted ──► Manager approved ──► Finance approved ──► Reimbursed
   ▲            │                │
   └─ Returned ─┴─── Rejected ◄──┘
```

- Employees can never approve their own claims.
- Claims from employees without a manager go straight to finance.
- Every step is recorded in an audit trail: who did what, when, and why.

## Policy engine

Finance sets rules per expense category, and the platform checks every claim against them on
save, on submit and at each approval:

| Rule | Example |
|---|---|
| Limit per bill | Meals: up to ₹1,500 per bill |
| Limit per day or month | Mobile: up to ₹1,000 per month |
| Receipt required above an amount | Receipts needed for bills over ₹500 |
| Blocked categories | Alcohol is not reimbursable |
| Maximum bill age | Bills older than 60 days can't be claimed |
| Project required | Client travel must name a project |

Hard rules block submission. Soft rules let the employee submit with a written justification,
which approvers see next to the bill.

## AI features (Phase 2)

The data model is built so that AI can be added without redesign. Each feature shows one AI
technique applied to a real business problem:

| Feature | What the user sees | Technique |
|---|---|---|
| **Receipt reading** | Upload a photo of a bill and the claim fills itself in: merchant, date, amount, GST and category | LLM with vision, structured output |
| **Policy assistant** | Ask *"Can I claim a cab to the airport at 11 pm?"* and get an answer that quotes the clause from the company policy | RAG with MongoDB Atlas Vector Search |
| **Finance copilot** | Ask *"Which departments are over budget this quarter, and which claims caused it?"* | LangChain agent calling the platform's own APIs as tools |
| **MCP server** | Use the platform from Claude Desktop or any MCP client: list pending approvals, explain a violation, pull a spend report | Model Context Protocol |
| **Anomaly detection** | Duplicate receipts, bills split to stay under limits, and unusual weekend spending are flagged for approvers | Rules and statistics, with LLM explanations |
| **Real-time alerts** | Instant approval requests, decisions and budget alerts | WebSockets |

**AI guardrails:** AI recommends and people decide. No claim is approved, rejected or paid by
AI. The AI only sees the signed-in user's own company data, and every number in an AI answer
comes from a database query, not from the model.

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Angular 22, Angular Material |
| Backend | Node.js 22, Express 5, TypeScript, zod validation |
| Database | MongoDB Atlas with Mongoose; GridFS for receipts; Atlas Vector Search for AI |
| AI (Phase 2) | Claude or OpenAI APIs (or a local model via Ollama), LangChain.js, MCP TypeScript SDK |
| Quality | Jest, Supertest and Vitest tests; ESLint; GitHub Actions CI on every pull request |
| Hosting | Render (API and web app) and MongoDB Atlas, on free tiers for demos |

## Architecture

```
Browser ──► Web app (Angular, served by nginx)
               └── /api ──► API (Node.js + Express) ──► MongoDB Atlas
                                                         ├── data
                                                         ├── receipts (GridFS)
                                                         └── vector search (AI)
```

The browser only talks to one address, so login cookies stay secure and no cross-origin setup is
needed in production.

## Security and compliance

- Passwords hashed with bcrypt. Short-lived access tokens, with refresh tokens that are rotated
  and stored hashed.
- Role-based access control, with tenant isolation enforced in one shared data layer.
- Every input validated. Uploads checked by file content and size, and served only to authorised
  users.
- Append-only audit trail for every claim.
- Amounts stored as whole paise, so there are no rounding errors in money.
- No secrets in the repository.

## Roadmap

| Milestone | Scope | Status |
|---|---|---|
| M0 | Product and technical spec | ✅ Done |
| M1 | Project scaffold: API, web app shell, CI | ✅ Done |
| M1b | Switch the database layer to MongoDB Atlas; seed a demo company | ⏳ Next |
| M2 | Company sign-up, login, users, departments, roles | Planned |
| M3 | Categories, policy engine, claims with receipts | Planned |
| M4 | Approval workflow, audit trail, approvals inbox, notifications | Planned |
| M5 | Reimbursements, budgets, dashboards and reports | Planned |
| M6 | Corporate card statement import and matching | Planned |
| M7 | Deployment to Render and Atlas | Planned |
| A1–A6 | AI features: receipt reading, policy assistant, finance copilot, MCP server, anomaly detection, real-time alerts | Planned |

## Getting started

Setup instructions for the MongoDB version will be added with milestone M1b. You'll need
Node.js 22+ and a free MongoDB Atlas cluster; Docker is optional.

<details>
<summary>Run the current scaffold (temporary, uses PostgreSQL)</summary>

The M1 scaffold still uses PostgreSQL until M1b replaces it.

```bash
# API (http://localhost:3000)
cd backend
cp .env.example .env        # set DATABASE_URL to your PostgreSQL database
npm install
npm run migrate && npm run seed
npm run dev

# Web app (http://localhost:4200), in a second terminal
cd frontend
npm install
npm start
```

Or run everything with Docker: `docker compose up --build`, then open http://localhost:8080.

</details>

## Documentation

- [docs/SPEC.md](docs/SPEC.md): full product and technical specification, covering scope,
  workflow, data model, API, security, architecture, AI design and milestones.

## License

See [LICENSE](LICENSE).
