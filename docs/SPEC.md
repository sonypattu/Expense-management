# Spend Management Platform — Product & Technical Spec (v2.0)

Status: Draft for review
Owner: Sunitha Veeramachaneni
Working title: *Expense Management* (final product name to be decided, see section 14)

> This spec replaces the earlier personal expense tracker spec (v1.x, PostgreSQL). The product is
> now a **multi-tenant corporate expense and spend management platform** built on the **MEAN
> stack**, designed from day one to become **AI-first** (section 11).

## 1. Goal

Companies in India lose time and money on manual expense claims: employees collect paper
bills, managers approve over email, finance teams check policy by hand and reimburse late.

The platform gives a company one place where:

- **employees** submit expense claims with receipts in under a minute,
- **managers** approve or reject them with policy issues already highlighted,
- **finance** verifies, reimburses in batches, controls department budgets and sees spend analytics.

Phase 1 is a production-grade web application. Phase 2 adds AI features (receipt reading,
policy assistant, finance copilot, MCP access, anomaly detection, real-time alerts) on the
same data model.

## 2. Users and roles

| Role | Can do |
|---|---|
| **Employee** | Create, edit and submit own claims; see own history and reimbursement status |
| **Manager** | Everything an employee can, plus approve, reject or return claims from direct reports; see team spend |
| **Finance admin** | Final approval, reimbursement batches, budgets, policies, card statement import, all reports for the organisation |
| **Org admin** | Organisation settings, users, departments, roles (usually also a finance admin) |

A user has one or more roles. Every user belongs to exactly one organisation and one department,
and may have a manager (`managerId`).

## 3. Scope

### In scope — Phase 1
1. Organisation sign-up (company + first org admin), invite users, departments, roles.
2. Login, logout, session refresh.
3. Expense claims with one or more line items and receipt uploads.
4. Expense categories and a policy engine (limits, receipt rules, blocked categories).
5. Two-level approval workflow with full audit trail.
6. Reimbursement batches with payout export (CSV) — the platform records payouts, it does not move money.
7. Department budgets (monthly or quarterly) with spent / committed / remaining.
8. Dashboards and reports for employees, managers and finance.
9. Corporate card statement import (CSV) and matching card transactions to line items.
10. In-app notifications.

### Out of scope — Phase 1
- Real payment rails (UPI/NEFT payouts), card issuing, bank APIs.
- Multi-currency (INR only), mileage/per-diem calculators, travel booking.
- Email/SMS notifications, SSO (SAML/OIDC), forgot-password by email.
- Mobile apps (the web app is responsive).
- All AI features (Phase 2, section 11).

## 4. Core workflow

```
          submit                manager approves          finance approves         batch paid
 DRAFT ───────────► SUBMITTED ───────────────────► MANAGER_APPROVED ──────────────► FINANCE_APPROVED ─────────► REIMBURSED
   ▲                   │                                 │                               │
   │   return for      │ reject                          │ reject / return               │
   └─── changes ───────┤                                 │                               │
   (RETURNED)          ▼                                 ▼                               │
                    REJECTED ◄───────────────────────────┘                               │
   CANCELLED  (employee, only from DRAFT / RETURNED / SUBMITTED)                         │
```

Rules:
- An employee cannot approve their own claim at any level.
- If the employee has no manager, or the manager is inactive, the claim goes straight to finance.
- **Returned** claims go back to the employee for edits and can be resubmitted; **rejected** is final.
- Every state change writes an immutable audit event (who, when, from, to, comment).
- Hard policy violations block submission; soft violations require a written justification
  and are shown to approvers.

## 5. Policy engine

Configured per organisation by finance. Each expense category can have:

| Rule | Example | Type |
|---|---|---|
| `maxPerItem` | Meals: ₹1,500 per bill | soft |
| `maxPerDay` | Meals: ₹2,000 per day per employee | soft |
| `maxPerMonth` | Mobile: ₹1,000 per month | soft |
| `receiptRequiredAbove` | Any bill over ₹500 needs a receipt | hard |
| `blocked` | Alcohol not reimbursable | hard |
| `maxAgeDays` | Bills older than 60 days cannot be claimed | hard |
| `requiresProject` | Client travel must name a project | hard |

The engine is a pure function `evaluate(claim, history, policy) → violations[]`, run on save
(live feedback), on submit (enforced) and again at each approval (policy may have changed).

## 6. Screens

| # | Screen | Who |
|---|---|---|
| 1 | Sign up company / Login | all |
| 2 | My dashboard — claims by status, amount awaiting reimbursement, recent activity | employee |
| 3 | Claims list + claim editor — line items, receipt upload with preview, live policy warnings | employee |
| 4 | Approvals inbox — queue with violation badges, bulk approve, claim detail with audit trail | manager, finance |
| 5 | Reimbursements — approved claims, create batch, mark paid with reference, export CSV | finance |
| 6 | Budgets — per department and period, spent / committed / remaining, alerts at 80% and 100% | finance, manager (own dept) |
| 7 | Reports — spend by category, department, employee, month; top merchants; policy violation rate | finance |
| 8 | Card transactions — import CSV, auto-match to line items, unmatched list | finance |
| 9 | Policies & categories | finance |
| 10 | Organisation — users, invites, departments, roles | org admin |
| 11 | Notifications panel | all |

## 7. Data model (MongoDB, via Mongoose)

Conventions:
- **Every document carries `orgId`** and every query is scoped by it (tenant isolation).
- **Money is an integer number of paise** (`amountPaise`), never a float.
- Timestamps `createdAt` / `updatedAt` on all collections; soft delete via `archivedAt` where needed.
- Collection names are plural and lowercase.

```js
organizations { _id, name, slug (unique), settings: { currency: 'INR', fiscalYearStartMonth: 4,
                approvalLevels: 2, autoApproveBelowPaise? }, createdAt }

users        { _id, orgId, email (unique across the platform, lowercase), passwordHash, name,
               roles: ['employee'|'manager'|'finance'|'admin'], departmentId, managerId?,
               employeeCode?, status: 'invited'|'active'|'disabled', lastLoginAt }

departments  { _id, orgId, name, code, costCentre?, headUserId? }

categories   { _id, orgId, name, code, icon, glCode?, active,
               policy: { maxPerItemPaise?, maxPerDayPaise?, maxPerMonthPaise?,
                         receiptRequiredAbovePaise?, blocked?, maxAgeDays?, requiresProject? } }

claims       { _id, orgId, number ('EXP-2026-000123', unique per org), employeeId, departmentId,
               title, purpose, projectCode?,
               status, totalPaise, currency,
               items: [{ _id, categoryId, merchant, description, expenseDate, amountPaise,
                         taxPaise?, gstin?, paymentMode: 'personal'|'corporate_card',
                         receiptIds: [ObjectId], cardTransactionId?,
                         violations: [{ rule, severity: 'soft'|'hard', message }],
                         justification? }],
               approvals: [{ level: 'manager'|'finance', approverId, decision, comment, at }],
               currentApproverId?, submittedAt?, reimbursedAt?, reimbursementBatchId? }

claim_events { _id, orgId, claimId, actorId, type ('created'|'submitted'|'approved'|...),
               fromStatus?, toStatus?, comment?, at }          // append-only audit trail

receipts     { _id, orgId, uploadedBy, filename, contentType, sizeBytes, sha256,
               storage: { kind: 'gridfs', fileId } , extracted?: {...} }   // extracted = Phase 2 OCR

budgets      { _id, orgId, departmentId, categoryId?, period: { type: 'month'|'quarter', start },
               amountPaise }                                    // unique (orgId, departmentId, categoryId, period.start)

card_transactions { _id, orgId, importId, cardLast4, holderUserId?, txnDate, merchant, reference?,
               amountPaise, dedupeKey (unique per org), status: 'unmatched'|'matched'|'ignored',
               matchedClaimId?, matchedItemId?, matchedBy: 'auto'|'manual', matchedAt?,
               ignoredReason?, lastRemindedAt? }

card_imports { _id, orgId, fileName, uploadedBy, rowCount, importedCount, duplicateCount,
               skippedCount, errorCount, autoMatchedCount, totalPaise, firstTxnDate, lastTxnDate,
               errors: [{ row, message }] }                     // the file itself is not stored

reimbursement_batches { _id, orgId, number, claimIds, claimCount, employeeCount, totalPaise,
               status: 'draft'|'paid', paidAt?, paidBy?, paymentReference?, note, createdBy }
                                                                // number PAY-YYYY-NNNN, unique per org

notifications { _id, orgId, userId, type, title, body, link, readAt? }

refresh_tokens { _id, userId, tokenHash (unique), expiresAt (TTL index), revokedAt? }
```

Key indexes: `claims (orgId, status, currentApproverId)`, `claims (orgId, employeeId, createdAt)`,
`claims (orgId, departmentId, submittedAt)`, `claim_events (orgId, claimId, at)`,
`card_transactions (orgId, status, txnDate)`, `receipts (orgId, sha256)` (duplicate-receipt check),
`notifications (userId, readAt)`.

Budget figures are computed with aggregation pipelines:
**spent** = claims in `FINANCE_APPROVED` or `REIMBURSED`; **committed** = `SUBMITTED` or
`MANAGER_APPROVED`; **remaining** = budget − spent − committed.

Claim state changes use MongoDB **multi-document transactions** (claim update + audit event +
notification commit together). Atlas clusters are replica sets, so transactions are available.

## 8. REST API (`/api/v1`, JSON)

All endpoints except auth and health require `Authorization: Bearer <access token>`.
Authorisation is role-based and every handler scopes by the caller's `orgId`.

| Method | Path | Who | Purpose |
|---|---|---|---|
| GET | /health | public | API + database status |
| POST | /auth/signup-org | public | Create organisation + first admin |
| POST | /auth/login, /auth/refresh, /auth/logout | public / user | Session (access 15 min, refresh 7 days, httpOnly cookie, rotated) |
| POST | /auth/accept-invite | public | Set password for an invited user |
| GET | /me | user | Profile, roles, org |
| CRUD | /users, /users/invite | admin | Manage users |
| CRUD | /departments | admin | Manage departments |
| CRUD | /categories (incl. policy) | finance | Categories and rules |
| GET / POST | /claims | user | List own (or `?scope=team|org` by role) / create draft |
| GET / PATCH / DELETE | /claims/:id | owner (draft/returned) | View / edit / delete draft |
| POST | /claims/:id/submit, /cancel | owner | Workflow |
| POST | /claims/:id/approve, /reject, /return | approver | Workflow (comment required for reject/return) |
| GET | /claims/:id/events | owner, approvers, finance | Audit trail |
| POST | /claims/:id/policy-check | owner | Live policy evaluation without saving |
| POST / GET | /receipts, /receipts/:id | user | Upload (JPEG/PNG/PDF ≤ 5 MB) / download (authorised) |
| GET | /approvals/inbox | manager, finance | Pending items for the caller |
| CRUD | /reimbursements | finance | Batches; `POST /:id/mark-paid`; `GET /:id/export.csv` |
| GET / PUT / POST | /budgets/summary?month=, /budgets, /budgets/copy | finance (managers read their departments) | Monthly budgets with spent/committed; copy from the previous month |
| GET / POST | /card-transactions (summary, imports, sample.csv, import/preview, import, auto-match, remind, assign-card, /:id/candidates, /:id/match, /:id/unmatch, /:id/ignore, /:id/restore); /card-transactions/mine | finance; cardholders see their own | Card statements and matching |
| GET | /reports/summary, /reports/spend?groupBy=month|category|department|employee|merchant, /reports/spend.csv | finance, manager (own team) | Analytics and CSV export |
| GET / POST | /notifications, /notifications/:id/read | user | In-app notifications |

Errors: `{ "error": { "code": "VALIDATION_ERROR", "message": "...", "fields": {...} } }`
Lists are paginated (`?page=&pageSize=`, max 100) and return `{ items, page, pageSize, total }`.

## 9. Non-functional requirements

- **Security:** bcrypt (cost 12); JWT access tokens; rotated, hashed refresh tokens; RBAC
  middleware; tenant scoping enforced in a shared data-access layer (not per handler); helmet,
  CORS allow-list, rate limits on auth and uploads; zod validation on every input; strip `$`/`.`
  keys from input (NoSQL injection); receipt uploads checked by magic bytes, size-limited and
  served only to authorised users; no secrets in the repo.
- **Audit & compliance:** append-only claim events; who approved what and when is always reconstructable.
- **Performance:** approvals inbox and dashboards < 300 ms p95 for an org with 1,000 users and
  100k line items; heavy reports via aggregation pipelines with supporting indexes.
- **Reliability:** idempotent workflow endpoints (double-click safe); transactions for state changes;
  graceful shutdown; health check used by the host.
- **Observability:** structured JSON logs (pino) with request id, user id and org id; no PII or
  tokens in logs.
- **Quality:** unit tests for the policy engine and workflow state machine (100% of transitions);
  API integration tests against a real MongoDB in CI; Angular component tests; lint + type-check on
  every PR.
- **Accessibility & UX:** keyboard navigable, labelled inputs, status never shown by colour alone;
  responsive down to mobile width.

## 10. Architecture & repo layout

```
Browser ──► nginx (frontend container)
              ├── /        → Angular app
              └── /api/*   → Express API ──► MongoDB Atlas (data + GridFS receipts + Vector Search in Phase 2)
```

```
Expense-management/
  backend/      Node.js 22, Express 5, TypeScript, Mongoose, zod, Jest + Supertest
    src/modules/<auth|users|claims|policy|approvals|budgets|cards|reimbursements|reports|notifications>
  frontend/     Angular 22, Angular Material, Vitest; nginx in production
  mcp-server/   (Phase 2) MCP server exposing platform tools
  docs/         SPEC.md, decisions, API notes
  docker-compose.yml   MongoDB + backend + frontend for local full-stack runs (optional)
  .github/workflows/ci.yml
```

- **Local development:** backend and frontend run with `npm`; the database is a free MongoDB
  Atlas cluster (Docker optional).
- **Hosting:** Render (API + web) and MongoDB Atlas, all on free tiers for demos.
- **Demo data:** a seed script creates a demo company with an employee, a manager and a finance
  admin, departments, categories with policies, budgets and ~3 months of realistic claims, so
  every screen and every AI feature can be demonstrated immediately.

## 11. Phase 2 — AI-first features

Each feature demonstrates one AI technique and plugs into the Phase 1 data model.

| Technique | Feature | How it works |
|---|---|---|
| **LLM (vision)** | **Receipt reading** — upload a photo, the line item fills itself | Receipt image → multimodal LLM with a strict JSON schema (merchant, date, amount, GST, category suggestion, confidence) → stored in `receipts.extracted`; employee confirms |
| **RAG** | **Policy assistant** — "Can I claim a cab to the airport at 11 pm?" answered with the clause cited | Finance uploads the policy PDF → chunked → embeddings stored in a `policy_chunks` collection with an **Atlas Vector Search** index → retrieve top chunks → LLM answers only from them, with citations |
| **LangChain agent** | **Finance copilot** — "Which departments are over budget this quarter and which claims drove it?" | LangChain.js agent with typed tools (`getBudgetSummary`, `querySpend`, `findClaims`, `explainViolation`, `searchPolicy`) that call the platform's own services with the user's permissions |
| **MCP** | **Use the platform from Claude Desktop or any MCP client** — list pending approvals, explain a violation, pull a spend report | `mcp-server/` built with the MCP TypeScript SDK; exposes the same tools; authenticates with a per-user API token; read-only by default |
| **Anomaly detection** | Flag duplicate receipts, split bills to dodge limits, weekend/odd-hour spend, unusual amounts for a merchant | Deterministic rules + statistics first; LLM writes the human-readable explanation shown to the approver |
| **Real-time** | Instant approval requests, decisions and budget alerts | WebSockets (Socket.IO) pushing the notifications already stored in Phase 1 |
| **LLM summaries** | Monthly spend insights per department, emailed or shown on the dashboard | Aggregations → LLM narrative with numbers taken only from the aggregation output |

AI guardrails (apply to every feature):
- **AI recommends, humans decide.** No claim is approved, rejected or paid by AI.
- Tools run with the calling user's role and `orgId`; the model never sees other tenants' data.
- Numbers in AI answers come from database queries, not from the model.
- Provider abstraction: Claude or OpenAI in the cloud, or a local model (Ollama) for zero-cost
  development; per-org monthly token budget; prompts and responses logged without PII for evaluation.
- An evaluation set (sample receipts, policy questions with expected answers) runs in CI.

## 12. Milestones

| M | Deliverable |
|---|---|
| M0 | This spec approved |
| M1 | ✅ Done (PostgreSQL scaffold). **M1b:** switch the backend scaffold to MongoDB/Mongoose, Atlas connection, seed demo data, CI with a MongoDB service |
| M2 | Organisation sign-up, auth, users, departments, roles (API + UI) |
| M3 | Categories, policy engine, claims with line items and receipts (API + UI) |
| M4 | Approval workflow, audit trail, approvals inbox, notifications |
| M5 | Reimbursement batches, budgets, dashboards and reports |
| M6 | Card statement import and matching |
| M7 | Deploy to Render + Atlas, README demo guide |
| A1–A6 | Phase 2: receipt reading → policy RAG → finance copilot (LangChain) → MCP server → anomaly detection → real-time alerts and summaries |

## 13. Decisions

| Date | Decision |
|---|---|
| 2026-12-16 | Host on Render or Railway (not AWS) |
| 2026-12-16 | UI library: Angular Material |
| 2026-12-16 | Forgot password deferred |
| 2026-12-16 | Node 22 LTS and Angular 22 |
| 2026-12-16 | Fonts and icons bundled from npm |
| 2026-12-17 | Pivot to a multi-tenant corporate expense & spend management platform (fits the Indian B2B spend management market and the AI roadmap) |
| 2026-12-17 | MEAN stack: MongoDB Atlas (free tier) replaces PostgreSQL; Atlas Vector Search for RAG in Phase 2 |
| 2026-12-17 | Receipts stored in MongoDB GridFS for Phase 1 (no extra service); revisit object storage when volume grows |
| 2026-12-18 | Emails are unique across the platform, so people sign in with just their email (no company code) |
| 2026-12-18 | Invitations are shareable one-time links shown to the admin; email delivery comes later |
| 2026-12-18 | Access token in memory only; refresh token in an httpOnly SameSite=Strict cookie, rotated with reuse detection |
| 2026-12-19 | Claim numbers come from a per-organisation counter per year (IST), continuing after seeded or imported numbers |
| 2026-12-19 | Daily and monthly limits count bills in the employee's submitted, approved and reimbursed claims (not drafts) |
| 2026-12-19 | Employees can withdraw a claim until the manager approves it; drafts that were never submitted can be deleted |
| 2026-12-19 | Categories are archived rather than deleted, so past claims keep their category |
| 2026-12-19 | Finance approval is a shared queue: any finance user can act at the finance step (claims store `currentLevel`) |
| 2026-12-19 | Four-eyes rule: the person who approved as manager cannot give the final finance approval in the same round |
| 2026-12-19 | Policy is re-checked before every approval, measuring bill age at submission time |
| 2026-12-19 | Notifications are stored in MongoDB and polled every minute; WebSocket push comes with the real-time AI milestone |
| 2026-12-19 | Budgets are monthly per department for Phase 1 (category and quarterly budgets later); usage counts bills by bill date in IST |
| 2026-12-19 | Budget alerts at 80% and 100% are sent once per department per month, to finance users and the department head; changing the budget resets them |
| 2026-12-19 | A payout batch reserves its claims when it is created, so a claim can never be in two batches; only unpaid batches can be deleted |
| 2026-12-19 | Payout files are CSV with a BOM (opens correctly in Excel), RFC 4180 quoting and formula-injection protection |
| 2026-12-19 | Reports: finance sees the whole company, managers see their direct reports and themselves; dates use the Indian financial year (April to March) |
| 2026-12-20 | Company card bills are never reimbursed: claims store `reimbursablePaise` (own-money bills); payouts use it, budgets and reports count all spend. A claim paid fully on the card ends at final approval |
| 2026-12-20 | Card statements are imported as CSV with automatic column detection (no fixed bank format); only the last 4 card digits are stored and the file is not kept |
| 2026-12-20 | Duplicate charges are detected by card, date, amount, merchant and reference (plus position among identical rows), so re-uploading a statement is safe |
| 2026-12-20 | Automatic matching needs the exact amount within 3 days, on a submitted claim of the cardholder; ties are left for finance. Drafts and returned claims are not matched |
| 2026-12-20 | Card links are released when a bill's amount, date or payment changes, or the claim is rejected or withdrawn |
| 2026-12-20 | Production runs as one Render web service: the API serves the built web app on the same origin (no CORS, first-party refresh cookie), from one Docker image |
| 2026-12-20 | Strict CSP (scripts from our origin only); Angular critical-CSS inlining is off because it needs an inline event handler |
| 2026-12-20 | The public demo seeds itself on start and resets the demo company daily at 3 AM IST (also on start-up if older than a day, since free instances sleep) |
| 2026-12-20 | Atlas allows 0.0.0.0/0 because Render's free plan has no static IPs; the app uses its own database user limited to readWrite on `expense` |

## 14. Open questions

1. **Product name** — needs an original name and no third-party company branding.
2. Should managers also have a monthly approval limit (claims above ₹X always need finance), or keep a fixed two-level flow?
3. Is GST capture (GSTIN, tax amount) needed in Phase 1, or only with receipt reading in Phase 2?
