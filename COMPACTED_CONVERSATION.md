# COMPACTED_CONVERSATION.md: Complete Conversation Compaction & Trajectory

**Project**: Wine Shop Retail Ledger System (Phase 1: Shop Operations & Ledger App)  
**Workspace**: `/home/vivek/wineshopaccount24`  
**Compaction Date**: 2026-10-17  
**Test Suite Status**: 209 / 209 Tests Passing (15 Suites) • 0 Failures  
**Type Check Status**: `tsc --noEmit` Exits with 0 Errors Across All Files  
**Target Migration**: Native Windows Workspace & Browser Agent Execution  

---

## 1. Executive Summary

This document captures the entire conversation trajectory, architectural evolution, decision matrix, milestone implementations, bug resolutions, and system status for the **Wine Shop Retail Ledger System**. 

The application is an ACID-compliant, reactive web ledger built with **Next.js 14 (App Router, TypeScript)**, **PostgreSQL 16**, **Prisma ORM**, and **Docker**. It is engineered to replace physical paper stock registers in retail wine shops, eliminating cash and inventory discrepancies through deterministic arithmetic, atomic cascading recalculations, multi-invoice PDF ingestion, and resilient Google Drive synchronization.

---

## 2. Conversation Trajectory & Request History

Below is the chronological record of all user interactions, development directives, and system evolutions from inception to the present:

```mermaid
flowchart TD
    Req1["1. Architecture Approval & M1 Launch\n(Docker, Prisma Schema, NextAuth, Seed)"] --> Req2["2. M2: Multi-Tenant Onboarding & Brand Catalog\n(Isolation, /catalog UI, 38 Brands / 89 SKUs)"]
    Req2 --> Req3["3. M3: Core Pure Math Engine\n(parseSafe, roundCurrency, Invariants)"]
    Req3 --> Req4["4. M4: Rollover & Idempotent Generation\n(Dry-Day Carryover, YYYY-MM-DD Keys)"]
    Req4 --> Req5["5. M5: Atomic Cascade & Inversion Resolver\n(Pessimistic Locks, Invariant Clamping)"]
    Req5 --> Req6["6. M6: Dense Spreadsheet Grid UI\n(LocalStorage Drafts, Hotkey Navigation)"]
    Req6 --> Req7["7. M7: Errors & Discrepancies Workflow\n(Badge Counter, Deep-Link Auto-Scroll)"]
    Req7 --> Req8["8. M8: Multi-Invoice PDF Ingestion\n(SHA-256 Hash Deduplication, 1:N Challans)"]
    Req8 --> Req9["9. M9: Google Drive Outbox Sync Worker\n(Exponential Backoff, 401 Auto-Refresh)"]
    Req9 --> Req10["10. M10: 30-Day Stress Testing & Hardening\n(Concurrency Bursts, Invariant Audits)"]
    Req10 --> Bug1["Bug Fix 1: Webpack node:crypto Boundary Leak\n(Extracted src/lib/format.ts, Client Fallbacks)"]
    Bug1 --> Bug2["Bug Fix 2: React TDZ filteredRows ReferenceError\n(Strict Top-Down Hook Declaration Order)"]
    Bug2 --> Handoff["Context Export: CONTEXT_HANDOFF.md\n(40KB Comprehensive Architecture & Migration Runbook)"]
    Handoff --> Compact["Conversation Compaction: COMPACTED_CONVERSATION.md\n(Complete Trajectory & State Compaction)"]
```

### Request 1: Architectural Blueprint Approval & Launch of Milestone 1
- **Directive**: User reviewed and approved the high-level multi-service decoupled architecture, providing definitive answers to all open architectural questions:
  1. Transactional Outbox (`SyncJob`) approved for Google Drive syncing with exponential backoff on 401/429.
  2. Hybrid Concurrency Control approved (Optimistic `version` check on target sheet + Pessimistic Row-Level Locks `SELECT ... FOR UPDATE ORDER BY sheetDate ASC` on cascading sheets).
  3. Deterministic currency rounding enforced via `Math.round(val * 100) / 100` (`roundCurrency`) at every step rather than heavy Decimal libraries.
  4. Automatic forward propagation of newly added catalog brands into historical cascades with $O.B. = C.B._{prev}$.
  5. Google OAuth plain-text `refresh_token` stored in `Account` table for Phase 1.
- **Execution (Milestone 1)**: Initialized Next.js 14 App Router, Tailwind CSS, multi-stage Dockerfile, `docker-compose.yml` (PostgreSQL 16 Alpine), Prisma schema (`Shop`, `Brand`, `DailySheet`, `SheetItem`, `Invoice`, `SystemError`, `SyncJob`, NextAuth models), NextAuth configuration (`src/lib/auth.ts`), and baseline seed script (`prisma/seed.ts`).

### Request 2: Milestone 2 — Multi-Tenant Shop Onboarding & Brand Catalog
- **Directive**: Proceed with tenant isolation, onboarding flow, and brand catalog management.
- **Execution (Milestone 2)**:
  - Created `src/lib/tenant.ts` with `requireTenantContext` guaranteeing strict tenant boundary enforcement via `ownerGoogleId`.
  - Built onboarding modal and API endpoint `POST /api/shops/onboard` that initializes new shops with the standard 38 brands and 89 SKUs.
  - Implemented `/catalog` UI and `GET`/`POST /api/brands` with unique constraint `(shopId, name, size)`, auto-mapped pack multipliers, clean blank cell rendering for Beer sizes, and a strict no-deletion policy.
  - Added 18 unit tests in `tests/tenant.test.ts` and `tests/catalog.test.ts`.

### Request 3: Milestone 3 — Core Mathematical Engine & Defensive Formulas
- **Directive**: Build the pure mathematical engine with defensive Zero-NaN sanitization.
- **Execution (Milestone 3)**:
  - Created `src/lib/math.ts` implementing `parseSafe` (sanitizing dashes, empty strings, null, undefined, NaN), `roundCurrency`, and physical bound validations:
    $$Total = O.B. + Received$$
    $$0 \le C.B. \le Total$$
    $$Sales = Total - C.B.$$
    $$Amount = \text{roundCurrency}(Sales \times Rate)$$
    $$NetCounterCash = TotalSales - DailyExpenses$$
  - Added `clampClosingStock` for cascade reconciliation and `detectSheetStockChanges` for cascade triggers.
  - Added 25 unit tests in `tests/math.test.ts`.

### Request 4: Milestone 4 — Modular Rollover & Idempotent Generation Service
- **Directive**: Implement sheet generation with timezone-safe dates and dry-day carryover.
- **Execution (Milestone 4)**:
  - Created `src/services/generation-service.ts` and `src/lib/date.ts`.
  - Enforced ISO `YYYY-MM-DD` literal string business keys to eliminate local timezone midnight drift.
  - Implemented sequential carryover across dry days, holidays, and election closures: queries most recent prior sheet ($O.B._{t} = C.B._{t-1}$, carries over prior rates).
  - Ensured idempotency: returning existing sheets without overwriting counts, plus dynamic catalog synchronization to inject newly added brands into draft sheets.
  - Created `POST /api/sheets/generate` and `GET /api/sheets`. Added 20 tests in `tests/generation.test.ts`.

### Request 5: Milestone 5 — Atomic Cascade Engine & Invariant Inversion Resolver
- **Directive**: Build the forward cascade recalculation engine with optimistic concurrency and invariant protection.
- **Execution (Milestone 5)**:
  - Created `src/services/cascade-service.ts` and `PUT /api/sheets/[id]/save`.
  - Enforced single atomic transaction (`prisma.$transaction`) with `version` optimistic locking on the target sheet and pessimistic `FOR UPDATE` row locks ordered by `sheetDate ASC` on downstream sheets.
  - Implemented Invariant Inversion Resolver: if an upstream count correction causes $C.B. > Total$ downstream, the engine clamps $C.B. = Total$, forces $Sales = 0, Amount = 0$, and logs an unresolved `SystemError`.
  - Auto-resolves errors once counts are re-adjusted into physical validity.
  - Created `SyncJob` outbox records for target and all cascaded sheets. Added 18 tests in `tests/cascade.test.ts`.

### Request 6: Milestone 6 — Reactive Spreadsheet Grid UI & Client State
- **Directive**: Build the dense spreadsheet counter grid with real-time recalculations and local draft backups.
- **Execution (Milestone 6)**:
  - Created `src/components/sheet-grid.tsx`, `src/components/summary-bar.tsx`, `src/lib/draft-storage.ts`, and `src/lib/grid-state.ts`.
  - Replicated physical register columns: Brand, Size (blank for Beer), O.B., Received, Total (calc), C.B., Sales (calc), Rate, Amount (calc).
  - Built bottom summary bar: Total Sales, Daily Expenses, Net Counter Cash Left.
  - Added client-side real-time bound validation: bright red border and tooltip on $C.B. > Total$, disabling the "Save Sheet" action.
  - Added debounced `localStorage` draft backup under `wineshop_draft_${shopId}_${sheetDate}` with restore/discard banners.
  - Added 21 tests in `tests/grid.test.ts`.

### Request 7: Milestone 7 — Errors & Discrepancies Resolution Workflow
- **Directive**: Implement an inventory discrepancy resolution dashboard and visual deep-linking.
- **Execution (Milestone 7)**:
  - Created `src/app/errors/page.tsx` and `GET /api/errors` with tenant isolation.
  - Added dynamic navbar error badge in `src/components/navbar.tsx` showing active count (`Errors (N)`).
  - Implemented deep-link auto-scroll and red pulsing border (`animate-pulse ring-2 ring-red-500`) when clicking "Open Sheet" on an error record.
  - Added 12 tests in `tests/errors.test.ts`.

### Request 8: Milestone 8 — Multi-Invoice PDF Ingestion & Duplicate Hash Guard
- **Directive**: Implement multi-challan PDF upload with SHA-256 deduplication and outbox enqueueing.
- **Execution (Milestone 8)**:
  - Created `src/services/invoice-service.ts`, `src/components/invoice-uploader.tsx`, and `POST`/`GET`/`DELETE /api/sheets/[id]/invoices`.
  - Supported $1:N$ challans per sheet (Beer + IMFL liquor).
  - Enforced SHA-256 content hashing: identical uploads to the same sheet rejected with HTTP 409 Conflict (`DUPLICATE_CHALLAN_PDF`).
  - Saved files to `uploads/invoices/[YYYY]/[MM]/` and enqueued `INVOICE_PDF` outbox records.
  - Added 36 tests in `tests/invoice.test.ts`.

### Request 9: Milestone 9 — Asynchronous Google Drive Sync Worker & Queue
- **Directive**: Implement background Google Drive outbox drainer with exponential backoff and token refresh.
- **Execution (Milestone 9)**:
  - Created `src/lib/drive/drive-client.ts`, `src/workers/drive-sync-worker.ts`, and `POST /api/sync/run`.
  - Provisioned Drive folder hierarchy: `WineShopStock/Generated/[YYYY]/[MM]/` and `WineShopStock/Invoices/[YYYY]/[MM]/`.
  - Handled token refresh on HTTP 401 using stored `refresh_token` in `Account` table.
  - Handled transient failures (429 rate limits, 5xx) with exponential backoff ($2^{\text{attempts}} \times 1000\text{ms}$) up to 5 retries before marking `FAILED`.
  - Added 29 tests in `tests/drive-sync.test.ts`.

### Request 10: Milestone 10 — System Hardening, Stress Testing & Production Packaging
- **Directive**: Stress test the full system with 30-day cascade chains, concurrency bursts, and production audits.
- **Execution (Milestone 10)**:
  - Created `tests/stress.test.ts` and `tests/e2e-ledger.test.ts`.
  - Tested 30-day chronological cascade chain: verified zero float drift, accurate invariant clamping, and complete outbox creation.
  - Tested high-concurrency bursts (10 simultaneous counter writes) and stale version conflict rejections (HTTP 409).
  - Tested leap-year rollovers (Feb 28 -> Feb 29 -> Mar 1, 2028) and multi-day dry day gaps.
  - Verified 100% test pass rate (208 passing tests).

### Bug Fix 1: Webpack `node:crypto` Client/Server Boundary Leak
- **Issue**: Running `npm run dev` produced:
  `Module build failed: UnhandledSchemeError: Reading from "node:crypto" is not handled by plugins. Import trace: node:crypto -> ./src/services/invoice-service.ts -> ./src/components/invoice-uploader.tsx -> ./src/app/page.tsx`
- **Root Cause**: `src/components/invoice-uploader.tsx` (a `"use client"` component) imported isomorphic helper functions `formatFileSize` and `formatUploadTimestamp` from `src/services/invoice-service.ts`, which imports Node's server-only `node:crypto`.
- **Resolution**:
  1. Extracted `formatFileSize` and `formatUploadTimestamp` into pure client-safe `src/lib/format.ts`.
  2. Updated `src/components/invoice-uploader.tsx` to import helpers from `@/lib/format` and types via `import type`.
  3. Added Webpack browser fallbacks (`crypto: false`, `stream: false`, `fs: false`, `path: false`) in `next.config.mjs`.

### Bug Fix 2: React TDZ `filteredRows` Hoisting Error in `sheet-grid.tsx`
- **Issue**: Browser runtime error when loading the ledger grid:
  `ReferenceError: Cannot access 'filteredRows' before initialization at src/components/sheet-grid.tsx (line 94:18)`
- **Root Cause**: In `src/components/sheet-grid.tsx`, a `useEffect` hook for auto-scrolling to the target row referenced `filteredRows` at line 94, but `const filteredRows = useMemo(...)` was declared at line 96. Because `const` bindings reside in the Temporal Dead Zone (TDZ) until evaluated, React crashed upon component mount.
- **Resolution**:
  1. Reordered all hook declarations into strict top-down React lifecycle order:
     - (1) State hooks (`useState`, `useRef`)
     - (2) Derived state & memoized computations (`useMemo`)
     - (3) Callbacks (`useCallback`)
     - (4) Side-effect listeners (`useEffect`)
  2. Added an automated regression test in `tests/grid.test.ts` scanning `sheet-grid.tsx` for hook declaration ordering.
  3. Total test suite expanded to **209 passing tests**.

### Request 9 & 10 Transition: Migration Preparation & Conversation Compaction
- **Directive**: Export entire architectural plan and codebase map into `CONTEXT_HANDOFF.md` and compact the entire conversation trajectory into structured markdown for native Windows development.
- **Execution**: Generated [`CONTEXT_HANDOFF.md`](file:///home/vivek/wineshopaccount24/CONTEXT_HANDOFF.md) (40.7 KB) and this [`COMPACTED_CONVERSATION.md`](file:///home/vivek/wineshopaccount24/COMPACTED_CONVERSATION.md) document.

---

## 3. Subagent Execution & Task Delegation Log

During the development process, 12 subagent delegations were executed to parallelize implementation, research, and testing:

| # | Subagent Role | Conversation ID | Primary Responsibility / Milestone | Outcome |
|---|---------------|-----------------|-----------------------------------|---------|
| 1 | Full-Stack Engineer | `6098ffc2-ae7d-498f-b333-d594741b2067` | Milestone 1: Containerized Foundation, Schema & NextAuth | Completed (Dockerfile, schema.prisma, auth.ts) |
| 2 | Full-Stack Engineer | `9f4f42f8-a6b0-4a39-8974-b135e4d21c9a` | Milestone 2: Multi-Tenant Onboarding & Brand Catalog | Completed (tenant.ts, /catalog, 38 brands / 89 SKUs) |
| 3 | Full-Stack Engineer | `45cf0e60-7617-4176-975d-d31f4fe97b3f` | Milestone 3: Pure Math Engine & Zero-NaN Defenses | Completed (math.ts, parseSafe, roundCurrency) |
| 4 | Full-Stack Engineer | `5fdc8f19-193e-4310-b564-2e4730d824d5` | Milestone 4: Modular Rollover & Generation Service | Completed (generation-service.ts, dry-day carryover) |
| 5 | Full-Stack Engineer | `eda1b3ac-0ea1-490e-9e8d-9b7131c844f1` | Milestone 5: Atomic Cascade Engine & Inversion Resolver | Completed (cascade-service.ts, FOR UPDATE locks) |
| 6 | Full-Stack Engineer | `f8bc714b-4c7e-488b-87a5-ec028d00faf7` | Milestone 6: Reactive Spreadsheet Grid UI & Client State | Completed (sheet-grid.tsx, summary-bar.tsx, localStorage) |
| 7 | Full-Stack Engineer | `ce17a7be-0b52-4628-aa11-5e688e2274c2` | Milestone 7: Errors & Discrepancies Resolution Workflow | Completed (errors/page.tsx, deep-linking, badge) |
| 8 | Full-Stack Engineer | `f4e9f34c-0416-4706-9f94-173b8d51220a` | Milestone 8: Multi-Invoice PDF Ingestion & Duplicate Hash | Completed (invoice-service.ts, SHA-256 deduplication) |
| 9 | Full-Stack Engineer | `e3c67feb-9292-4046-9a85-360cd8130b11` | Milestone 9: Asynchronous Google Drive Sync Worker | Completed (drive-client.ts, drive-sync-worker.ts) |
| 10 | Full-Stack Engineer | `c91619f4-9213-40cb-a6f4-520554f76e56` | Milestone 10: System Hardening & Multi-Day Stress Testing | Completed (stress.test.ts, e2e-ledger.test.ts) |
| 11 | Full-Stack Engineer | `72f2fa5d-3591-4e67-a824-a55113848ff2` | Bug Fix: Next.js Webpack `node:crypto` Boundary Leak | Completed (format.ts isolation, webpack fallbacks) |
| 12 | Full-Stack Engineer | `07f62296-5746-4199-aa12-96948841429a` | Bug Fix: TDZ `filteredRows` Hoisting ReferenceError | Completed (hook reordering, regression test) |

---

## 4. Approved Technical Guardrails & Architectural Invariants

### 4.1 Transactional Outbox Pattern (`SyncJob`)
- Direct cloud API calls (e.g. Google Drive uploads) are **never** executed inside client HTTP requests or database transactions.
- Instead, operations enqueue a `SyncJob` row inside the same PostgreSQL transaction that saves financial or challan data.
- The background sync worker drains pending jobs asynchronously.
- On HTTP 401 Unauthorized, the worker automatically refreshes the access token using the stored `refresh_token` in `Account`.
- On HTTP 429 Rate Limits or 5xx server errors, the worker applies exponential backoff:
  $$\text{Delay} = 2^{\text{attempts}} \times 1000\text{ ms}$$
- After 5 failed attempts, the job is marked `FAILED` for administrator review.

### 4.2 Hybrid Concurrency Control
- **Target Sheet (Optimistic Concurrency)**: Checked via `DailySheet.version`. If client version does not match the database version, the write is rejected with HTTP 409 Conflict (`CONCURRENCY_CONFLICT`).
- **Downstream Cascaded Sheets (Pessimistic Row-Level Locks)**: When physical stock quantities change ($O.B.$, $Received$, or $C.B.$), downstream sheets are locked in strict chronological order:
  ```sql
  SELECT * FROM "DailySheet" 
  WHERE "shopId" = :shopId AND "sheetDate" > :editedDate 
  ORDER BY "sheetDate" ASC 
  FOR UPDATE;
  ```
- Strict chronological lock ordering prevents deadlocks between concurrent edits.

### 4.3 Deterministic Currency Math & Zero-NaN Defense
- Pure functions in `src/lib/math.ts`:
  - `parseSafe(value, fallback = 0)`: Defensively parses numbers, stripping whitespace, commas, empty strings, and dashes (`-`). Returns `fallback` on invalid inputs; never returns `NaN`.
  - `roundCurrency(amount)`: Guarantees 2-decimal precision without IEEE 754 float drift:
    ```typescript
    export function roundCurrency(val: number): number {
      return Math.round((val + Number.EPSILON) * 100) / 100;
    }
    ```
  - Physical quantities ($O.B.$, $Received$, $Total$, $C.B.$, $Sales$) are strictly non-negative integers.

### 4.4 Invariant Inversion Resolver
- If a retroactive stock correction causes $C.B. > Total$ on a downstream sheet:
  1. $C.B.$ is clamped to $Total$.
  2. $Sales$ is forced to $0$, and $Amount$ is forced to $0.00$.
  3. An unresolved `SystemError` record is created/updated in the database.
  4. The discrepancy surfaces immediately in the Navbar error badge (`Errors (N)`) and Errors dashboard.
  5. When the user adjusts counts so that $C.B. \le Total$, the error auto-resolves (`isResolved: true`).

### 4.5 Forward Brand Propagation in Cascades
- If a shop owner adds a new brand to the catalog and records stock for it on Day $T$, the cascade engine automatically inserts that brand into all subsequent existing sheets ($T_{+1}, T_{+2}, \dots$) with $O.B. = C.B._{prev}, Received = 0, C.B. = C.B._{prev}, Sales = 0, Amount = 0$ so stock does not vanish into thin air.

### 4.6 Timezone Drift Immunity
- All business date identifiers are represented as ISO literal strings (`YYYY-MM-DD`).
- JavaScript `new Date()` midnight objects are never used as business keys to prevent UTC/IST offset drift.

---

## 5. Complete Codebase Map & Directory Inventory

```
wineshopaccount24/
├── .env.example                       # Documented environment variables template
├── Architecture.md                    # Initial baseline architecture document
├── CONTEXT_HANDOFF.md                 # 40KB Complete migration guide & architectural plan
├── COMPACTED_CONVERSATION.md          # Complete conversation compaction & trajectory
├── Dockerfile                         # Multi-stage production container build
├── docker-compose.yml                 # Local PostgreSQL 16 Alpine container configuration
├── next.config.mjs                    # Next.js config with client Webpack polyfill fallbacks
├── package.json                       # Dependencies & scripts (Next 14, React 18, Prisma, Lucide)
├── tsconfig.json                      # Strict TypeScript compiler options
├── prisma/
│   ├── schema.prisma                  # Full schema (Shop, Brand, DailySheet, SheetItem, Invoice, etc.)
│   └── seed.ts                        # Master seed: 38 standard Indian liquor brands / 89 SKUs
├── src/
│   ├── app/
│   │   ├── layout.tsx                 # Root layout with NextAuth Provider & Navbar
│   │   ├── page.tsx                   # Main daily ledger view & spreadsheet coordinator
│   │   ├── globals.css                # Tailwind CSS styling and print media styles
│   │   ├── catalog/page.tsx           # Brand Catalog UI (live search, size filtering, add modal)
│   │   ├── errors/page.tsx            # Discrepancy dashboard with deep-linking to conflicted sheets
│   │   └── api/
│   │       ├── brands/route.ts        # GET / POST brand catalog management
│   │       ├── errors/route.ts        # GET unresolved inventory discrepancies
│   │       ├── invoices/route.ts      # Top-level invoice endpoints
│   │       ├── sheets/
│   │       │   ├── route.ts           # GET daily sheets by date / list
│   │       │   ├── generate/route.ts  # POST generate daily sheet with dry-day carryover
│   │       │   └── [id]/
│   │       │       ├── save/route.ts  # PUT save sheet & execute atomic chronological cascade
│   │       │       └── invoices/route.ts # POST / GET / DELETE multi-challan PDF attachments
│   │       ├── shops/onboard/route.ts # POST shop onboarding & automated brand catalog seeding
│   │       └── sync/
│   │           ├── run/route.ts       # POST manually trigger background Drive sync worker pass
│   │           └── status/route.ts    # GET outbox queue statistics
│   ├── components/
│   │   ├── invoice-uploader.tsx       # Drag-and-drop PDF upload component with SHA-256 dedupe
│   │   ├── navbar.tsx                 # Header navigation with dynamic error badge
│   │   ├── onboarding-modal.tsx       # First-time shop onboarding dialog
│   │   ├── providers.tsx              # NextAuth session context wrapper
│   │   ├── sheet-grid.tsx             # Reactive spreadsheet grid with top-down hook order
│   │   └── summary-bar.tsx            # Bottom financial reconciliation bar
│   ├── lib/
│   │   ├── auth.ts                    # NextAuth options (Google OAuth & mock session provider)
│   │   ├── constants.ts               # Indian liquor bottle sizes (Q, P, N, D, L) & pack multipliers
│   │   ├── date.ts                    # Timezone-safe ISO YYYY-MM-DD parsing & manipulation
│   │   ├── draft-storage.ts           # LocalStorage draft backup, serialization & diffing
│   │   ├── format.ts                  # Pure client-safe formatting helpers (file size, dates)
│   │   ├── grid-state.ts              # Reactive grid computation, validations & totals
│   │   ├── math.ts                    # Zero-NaN math engine (parseSafe, roundCurrency, bounds)
│   │   ├── prisma.ts                  # Global Prisma client singleton
│   │   ├── tenant.ts                  # Multi-tenant context extraction & verification
│   │   └── drive/drive-client.ts      # Google Drive API v3 client, folder provisioner & token refresh
│   ├── services/
│   │   ├── cascade-service.ts         # Atomic cascade engine, FOR UPDATE locks & error resolution
│   │   ├── generation-service.ts      # Daily sheet generator, dry-day carryover & catalog sync
│   │   └── invoice-service.ts         # PDF validation, SHA-256 hash deduplication & disk storage
│   └── workers/
│       └── drive-sync-worker.ts       # Asynchronous outbox worker draining SyncJob records
├── tests/                             # 15 Test Suites (209 Total Tests)
│   ├── catalog.test.ts                # Brand catalog & SKU seeding tests
│   ├── cascade.test.ts                # Concurrency, cascade & error resolution tests
│   ├── client-state.test.ts           # Grid state & reactive calculations tests
│   ├── drive-sync.test.ts             # Drive hierarchy, outbox worker & token refresh tests
│   ├── e2e-ledger.test.ts             # Complete full-lifecycle ledger workflow tests
│   ├── errors.test.ts                 # Discrepancy API & lifecycle tests
│   ├── generation.test.ts             # Idempotency, dry-day rollover & timezone tests
│   ├── grid.test.ts                   # Grid UI validation, drafts & hook ordering tests
│   ├── invoice.test.ts                # PDF ingestion, hash deduplication & disk cleanup tests
│   ├── math.test.ts                   # Pure math engine, bounds & zero-NaN tests
│   ├── models.test.ts                 # Database schema integrity tests
│   ├── setup.test.ts                  # Container & environment configuration tests
│   ├── stress.test.ts                 # 30-day chronological cascade & burst concurrency tests
│   └── tenant.test.ts                 # Tenant boundary isolation & authorization tests
```

---

## 6. Verification & Quality Gates

### 6.1 Test Suite Summary
Executing `npm test` runs 15 test suites natively with Node.js built-in test runner:
- **Total Tests**: 209
- **Passing**: 209 (100%)
- **Failing**: 0
- **Execution Time**: ~2.9 seconds

### 6.2 TypeScript Compilation
Executing `node ./node_modules/typescript/bin/tsc --noEmit` performs full type checking across all 38 source and test files:
- **Errors**: 0
- **Warnings**: 0

---

## 7. Windows Migration & Browser Agent Verification Runbook

When transitioning to the native Windows environment:

### Step 1: Clone/Copy & Install Dependencies
```powershell
cd C:\wineshopaccount24
npm install
```
*(npm will automatically install `@next/swc-win32-x64-msvc` on Windows)*

### Step 2: Provision Database & Seed Initial Brands
```powershell
docker compose up -d postgres
npx prisma db push
npm run db:seed
```

### Step 3: Run Full Automated Verification
```powershell
npm test
node ./node_modules/typescript/bin/tsc --noEmit
```
*(Verify 209 passing tests and 0 compiler errors)*

### Step 4: Launch Development Server
```powershell
npm run dev
```
*(Opens `http://localhost:3000`)*

### Step 5: Browser Agent Verification Checklist
1. **Onboarding Flow**: Verify onboarding modal prompts on uninitialized accounts and seeds 38 brands / 89 SKUs.
2. **Dense Spreadsheet Grid**:
   - Verify columns render with high contrast: Brand, Size, O.B., Received, Total, C.B., Sales, Rate, Amount.
   - Verify Beer brands display a clean blank cell for size (never `null`).
   - Verify changing counts updates Total, Sales, Amount, and Bottom Summary Bar reactively.
3. **Physical Bound Validation**:
   - Enter $C.B. > Total$.
   - Verify cell border turns bright red, warning tooltip appears, and "Save Sheet" button is disabled.
4. **LocalStorage Draft Backup**:
   - Edit values on a sheet without clicking Save.
   - Refresh the page: verify draft restore banner appears and restores values.
5. **Dry-Day Rollover**:
   - Save Day 1 with closing stock.
   - Generate Day 3 (skipping Day 2 dry day): verify $O.B. = C.B._{prev}$ and prior rates carry over.
6. **Cascade & Invariant Inversion**:
   - Create sheets for 3 consecutive days.
   - Go back to Day 1 and reduce $C.B.$ below Day 2's recorded counts.
   - Save Day 1: verify Day 2 and Day 3 cascade automatically.
   - Check Navbar: verify red `Errors (1)` badge appears.
   - Navigate to `/errors`: verify error entry exists.
   - Click "Open Sheet": verify page navigates to conflicted date and scrolls directly to row with red pulsing border.
   - Correct the count and save: verify error auto-resolves and badge count decrements to 0.
7. **Delivery Challan PDF Ingestion**:
   - Upload a test PDF challan via drag-and-drop: verify upload succeeds and appears in attached list.
   - Upload the exact same PDF to the same sheet: verify duplicate rejection with HTTP 409 alert banner.
