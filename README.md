# Wine Shop Retail Ledger System (Phase 1)
## The Shop Operations App — High-Integrity Digital Counter Ledger

A high-integrity retail ledger platform engineered to eliminate cash and stock discrepancies in retail wine shops by replacing physical counter registers with a reactive, resilient web platform.

---

## 1. Architectural Highlights & Decoupled Services

The architecture strictly avoids monolithic routes by decoupling business capabilities into dedicated, isolated services and workers:

1. **Multi-Tenant Shop Onboarding & Isolation Anchor (`src/lib/tenant.ts`)**:
   - Strictly validates `shopId` against authenticated session owner (`ownerGoogleId`), rejecting spoofed client parameters.
   - Automatically initializes first-time shop owners with the canonical 38-brand / 89-SKU retail catalog.
   - Brand catalog management with strict **No-Deletion Policy** (405 Method Not Allowed) to protect historical ledger foreign keys.

2. **Core Mathematical Engine & Defense (`src/lib/math.ts`)**:
   - **Zero-NaN Defensive Sanitization** (`parseSafe`): Handles null, undefined, whitespace, dashes, and invalid strings.
   - **Deterministic Currency Arithmetic**: Strictly enforces `Math.round(val * 100) / 100` at every intermediate calculation step, eliminating IEEE 754 floating-point drift.
   - **Physical Invariant Enforcement**: $0 \le C.B. \le Total$. Rows with invalid counts display inline tooltips and red borders, disabling sheet persistence until resolved.

3. **Modular Rollover & Idempotent Generation Service (`src/services/generation-service.ts`)**:
   - **Timezone Drift Immunity**: Strict ISO `YYYY-MM-DD` literal validation (`isValidISODate`), eliminating UTC/IST midnight shifts.
   - **Strict Idempotency Guarantee**: Fetching or generating sheets for an existing date returns current counts without overwriting active cashier entries.
   - **Sequential Dry-Day Carry-Over**: Non-linear rollover across dry days, holidays, and month boundaries carries forward the most recent $C.B.$ as current $O.B.$ and preserves prior rates.
   - **Dynamic Catalog Synchronization**: Automatically injects newly added catalog brands into draft sheets so counter operators immediately see new arrivals.

4. **Atomic Forward Cascade Engine & Invariant Resolver (`src/services/cascade-service.ts`)**:
   - **Optimistic Concurrency Control (OCC)**: Validates sheet `version`, rejecting concurrent multi-device writes with HTTP 409 Conflict (`CONCURRENCY_CONFLICT`).
   - **Pessimistic Row-Level Locking**: Acquires `FOR UPDATE` on target and subsequent sheets ordered chronologically by `sheetDate ASC`.
   - **Invariant Inversion Trap Resolution**: Clamps $C.B. = Total$, forcing $Sales = 0$ when an upstream audit correction leaves downstream closing stock greater than total available stock.
   - **Discrepancy Logging & Auto-Resolution**: Logs clamped anomalies to `SystemError`, and automatically resolves them when counter operators adjust closing balances.
   - **Newly Added Brand Downstream Propagation**: When a new brand is added historically with stock, cascades propagate the brand downstream with $O.B. = C.B._{prev}, C.B. = O.B., Sales = 0$ so stock never vanishes into thin air.

5. **Dense Reactive Spreadsheet Grid UI (`src/components/sheet-grid.tsx`)**:
   - Matches physical counter layout: Brand, Size (clean blank for Beer), $O.B.$, $Received$, $Total$, $C.B.$, $Sales$, $Rate$, $Amount$.
   - Real-time client-side calculation of summary totals and net cash ($NetCounterCash = TotalSales - DailyExpenses$).
   - Browser `localStorage` draft auto-save (`wineshop_draft_{shopId}_{date}`) protecting cashiers against network disconnects.

6. **Errors & Discrepancies Resolution Dashboard (`src/app/errors/page.tsx`)**:
   - Real-time header badge `Errors (N)` indicating active inventory anomalies.
   - Deep-linking from dashboard directly into conflicted sheet rows with auto-scroll and pulsing red highlight.

7. **Multi-Invoice PDF Ingestion Service (`src/services/invoice-service.ts`)**:
   - Multi-file attachment (`1:N`) supporting separate liquor and beer delivery challans.
   - Server-side SHA-256 deduplication: duplicate delivery PDFs uploaded for the same sheet are rejected with HTTP 409 Conflict (`DUPLICATE_CHALLAN_PDF`).
   - Validates `%PDF` magic bytes and maximum file sizes up to 20MB.

8. **Asynchronous Google Drive Sync Worker (`src/workers/drive-sync-worker.ts`)**:
   - **Transactional Outbox Pattern**: Database writes enqueue `SyncJob` records atomically within the main transaction.
   - Background worker provisions personal Drive hierarchy: `WineShopStock/Generated/[YYYY]/[MM]` and `WineShopStock/Invoices/[YYYY]/[MM]`.
   - Automatic 401 OAuth token refresh using NextAuth `Account` credentials with exponential backoff on rate limits.

---

## 2. Directory Layout

```
├── .dockerignore
├── .env.example
├── .env
├── .gitignore
├── Dockerfile
├── docker-compose.yml
├── next.config.mjs
├── package.json
├── postcss.config.mjs
├── tailwind.config.ts
├── tsconfig.json
├── uploads/                        # Persistent volume for challan PDFs
├── prisma/
│   ├── schema.prisma               # Prisma relational models
│   └── seed.ts                     # Initial canonical brand seed
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── auth/[...nextauth]/route.ts
│   │   │   ├── brands/route.ts
│   │   │   ├── errors/route.ts
│   │   │   ├── invoices/route.ts
│   │   │   ├── sheets/
│   │   │   │   ├── route.ts
│   │   │   │   ├── generate/route.ts
│   │   │   │   └── [id]/
│   │   │   │       ├── route.ts
│   │   │   │       └── invoices/route.ts
│   │   │   ├── shops/onboard/route.ts
│   │   │   └── sync/
│   │   │       ├── run/route.ts
│   │   │       └── status/route.ts
│   │   ├── catalog/page.tsx        # Brand catalog management
│   │   ├── errors/page.tsx         # Discrepancies & audit dashboard
│   │   ├── globals.css
│   │   ├── layout.tsx
│   │   └── page.tsx                # Spreadsheet counter register
│   ├── components/
│   │   ├── invoice-uploader.tsx    # Multi-challan drag-and-drop
│   │   ├── navbar.tsx              # Dynamic error badge & navigation
│   │   ├── onboarding-modal.tsx    # First-time shop onboarding
│   │   ├── providers.tsx           # Session & state providers
│   │   ├── sheet-grid.tsx          # High-density spreadsheet grid
│   │   └── summary-bar.tsx         # Bottom counter cash summary
│   ├── lib/
│   │   ├── auth.ts                 # NextAuth Google OAuth config
│   │   ├── constants.ts            # 38 Brands / 89 SKUs catalog
│   │   ├── date.ts                 # Timezone-immune date utilities
│   │   ├── math.ts                 # Pure mathematical engine
│   │   ├── prisma.ts               # Prisma client singleton
│   │   ├── tenant.ts               # Tenant isolation middleware
│   │   └── drive/
│   │       └── drive-client.ts     # Google Drive API client & hierarchy
│   ├── services/
│   │   ├── cascade-service.ts      # Atomic cascade engine & OCC
│   │   ├── generation-service.ts   # Sheet rollover & idempotency
│   │   └── invoice-service.ts      # Challan PDF upload & SHA-256 dedupe
│   └── workers/
│       └── drive-sync-worker.ts    # Transactional outbox processor
└── tests/
    ├── catalog.test.ts
    ├── cascade.test.ts
    ├── constants.test.ts
    ├── date.test.ts
    ├── drive-sync.test.ts
    ├── e2e-ledger.test.ts          # End-to-end full lifecycle workflow
    ├── errors.test.ts
    ├── generation.test.ts
    ├── grid.test.ts
    ├── invoice.test.ts
    ├── math.test.ts
    ├── schema.test.ts
    ├── seed.test.ts
    ├── stress.test.ts              # 30-day cascade & concurrency stress
    └── tenant.test.ts
```

---

## 3. Running the Project with Docker

### Step 1: Configure Environment Variables
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Ensure required secrets are set in `.env`:
- `NEXTAUTH_SECRET`: Random 32+ character string.
- `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET`: From Google Cloud Console with Drive API enabled.
- `CRON_SECRET`: Random 16+ character token for the Drive sync worker.

### Step 2: Launch PostgreSQL and Web Containers
```bash
docker compose up -d --build
```
Both PostgreSQL 16 Alpine and the Next.js standalone container will start. The `web` service mounts `uploads_data:/app/uploads` to persist uploaded delivery challans across container restarts.

### Step 3: Run Database Migrations & Initial Seed
```bash
docker compose exec web npx prisma db push
docker compose exec web npm run db:seed
```

### Step 4: Access the Application
Open your browser at [http://localhost:3000](http://localhost:3000).

---

## 4. Automated Test Suite Verification

Run all 15 automated test suites:
```bash
npm test
```
All 198 automated unit, integration, and stress tests execute natively via Node's test runner:
- **30-Day Cascade Stress Test**: 30-day continuous forward propagation with invariant clamping and determinism.
- **Multi-Device Concurrency Test**: Version conflict simulation asserting HTTP 409 and data preservation.
- **Dry-Day & Leap-Day Rollover Chains**: Holiday, month, and leap year boundary carry-overs.
- **Multi-Challan SHA-256 Deduplication**: Duplicate rejection, magic byte checks, and disk persistence.
- **Outbox Background Sync Worker**: Token refresh recovery, exponential backoffs, and Drive folder self-healing.
- **Full End-to-End Ledger Workflow**: Complete lifecycle test covering onboarding, counts, uploads, syncs, cascades, and error resolutions.
