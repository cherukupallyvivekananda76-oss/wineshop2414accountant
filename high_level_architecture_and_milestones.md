# High-Level Architecture & Milestone Breakdown: Wine Shop Retail Ledger System (Phase 1)

## Goal Description
The primary goal of Phase 1 (Shop Operations & Ledger App) is to eliminate cash and stock discrepancies in retail wine shops by replacing fragile physical paper registers with a high-integrity, reactive web platform. The platform is built on **Next.js (App Router, TypeScript)**, **PostgreSQL 16 (ACID-compliant source of truth)**, **Prisma ORM**, and **Docker**.

Instead of coupling sheet generation, validation, arithmetic, cascading updates, and external cloud synchronization into monolithic API route handlers, this design establishes a **Modular Multi-Service (Worker) Architecture**. Specialized backend services share transactional context, enforce strict physical inventory invariants, maintain 100% deterministic mathematical calculations, and isolate external Google Drive latency via an asynchronous worker.

---

## User Review Required

> [!IMPORTANT]
> **Transactional Outbox for Google Drive Sync**: Rather than firing fire-and-forget unmonitored background promises (which risk silent failure if the container restarts or crashes), we propose a lightweight `SyncJob` table in PostgreSQL. When a sheet is saved or cascaded across multiple dates, `SyncJob` records are committed in the **exact same PostgreSQL transaction** as the financial records. A worker then drains the outbox asynchronously, guaranteeing zero data loss.

> [!IMPORTANT]
> **Concurrency Locking Strategy During Multi-Day Cascades**: When editing a historical sheet at Date $T$, the cascade engine must recalculate subsequent days $T_{+1}, T_{+2}, \dots, T_{+N}$. To prevent race conditions from concurrent updates on other counter devices, we combine **Optimistic Concurrency Control** (checking `version` on Date $T$) with **Pessimistic Row-Level Locks** (`SELECT ... FOR UPDATE` ordered by `sheetDate ASC`) on the subsequent sheets within the cascade transaction.

> [!WARNING]
> **Floating-Point Arithmetic vs. Decimal Currency**: JavaScript `Number` (IEEE 754 float) introduces representation artifacts (e.g., $0.1 + 0.2 = 0.30000000000000004$). While stock quantities (O.B., Received, C.B., Sales) are strictly integers, rates and currency totals must be deterministic. We mandate currency arithmetic either via explicit fixed-precision rounding utilities (to 2 decimal places at every intermediate step) or storing currency values as integer paise (cents) / Prisma `Decimal`.

---

## Open Questions

> [!NOTE]
> **Propagation of Newly Added Catalog Brands into Historical Cascades**: If a shop owner adds a new brand to the catalog and adds inventory to a historical sheet (e.g., 3 days ago), the cascade engine will automatically create the corresponding `SheetItem` on subsequent existing sheets with $O.B. = C.B_{prev}$ so stock is not dropped. We will assume this automatic row insertion is the intended behavior.

> [!NOTE]
> **Google OAuth Token Scope & Refresh Storage**: Google OAuth refresh tokens must be securely stored in the database on the `Shop` or NextAuth `Account` model to allow background workers to sync to Google Drive when the user is offline. Does your environment require database-level encryption (e.g., AES-256 via pgcrypto or application-level encryption) for stored OAuth refresh tokens?

---

## Architectural Strategy: Modular Multi-Service Architecture

```mermaid
flowchart TD
    Client["Client / Counter UI\n(Spreadsheet Grid & LocalStorage)"] --> API["Next.js Route Handlers / Server Actions"]

    subgraph ServiceLayer ["Modular Multi-Service Backend Layer"]
        CatalogSvc["1. Tenant & Brand Catalog Service"]
        GenSvc["2. Rollover & Generation Service"]
        SaveSvc["3. Sheet Save & Mutation Coordinator"]
        MathEngine["4. Core Math & Invariant Engine\n(Zero-NaN & Physical Clamping)"]
        CascadeEngine["5. Atomic Cascade Engine\n(Chronological Forward Recalculator)"]
        DiscrepancySvc["6. Discrepancy & System Error Service"]
        InvoiceSvc["7. Multi-Invoice PDF Ingestion Service"]
    end

    subgraph StorageLayer ["PostgreSQL 16 (ACID Source of Truth)"]
        ShopTab["Shop & Brand Tables"]
        SheetTab["DailySheet & SheetItem Tables"]
        ErrorTab["SystemError Table"]
        InvoiceTab["Invoice Table"]
        OutboxTab["SyncJob Outbox Table"]
    end

    subgraph WorkerLayer ["Asynchronous Background Worker Layer"]
        SyncWorker["8. Asynchronous Drive Sync Worker\n(Outbox Poller / Dispatcher)"]
        GDrive["Google Drive API v3\n(WineShopStock Folders)"]
    end

    API --> CatalogSvc
    API --> GenSvc
    API --> SaveSvc
    API --> InvoiceSvc

    GenSvc --> CatalogSvc
    GenSvc --> MathEngine
    GenSvc --> SheetTab

    SaveSvc --> MathEngine
    SaveSvc --> CascadeEngine
    SaveSvc --> SheetTab
    SaveSvc --> OutboxTab

    CascadeEngine --> MathEngine
    CascadeEngine --> DiscrepancySvc
    CascadeEngine --> SheetTab
    CascadeEngine --> ErrorTab
    CascadeEngine --> OutboxTab

    SyncWorker --> OutboxTab
    SyncWorker --> GDrive
```

---

### Detailed Service Decomposition & Responsibilities

#### 1. Tenant & Brand Catalog Service (`catalog-service.ts`)
* **Responsibilities:**
  - Enforce tenant isolation by extracting `shopId` from the authenticated session (never trust client-supplied `shopId`).
  - Manage the shop onboarding lifecycle (create `Shop` record, populate initial seed catalog of 39 standard brands and bottle sizes).
  - Enforce the **No-Deletion Policy** for brands: SKUs can be created or updated with aliases and pack multipliers, but never hard-deleted.
  - Expose active catalog brand listings sorted by `displayOrder` and `name`.

#### 2. Rollover & Sheet Generation Service (`generation-service.ts`)
* **Responsibilities:**
  - **Date Normalization:** Accept and query `sheetDate` strictly as an ISO literal `YYYY-MM-DD` string, completely eliminating UTC / IST midnight timezone drift.
  - **Strict Idempotency:** Check if a `DailySheet` already exists for `(shopId, sheetDate)`. If it exists, return it with HTTP 200 without overwriting active cashier entries.
  - **Non-Linear Dry-Day Rollover:** If creating a new sheet, query the most recent historical sheet:
    ```sql
    SELECT * FROM "DailySheet"
    WHERE "shopId" = :shopId AND "sheetDate" < :selectedDateString
    ORDER BY "sheetDate" DESC
    LIMIT 1;
    ```
    Populate each brand's Opening Balance ($O.B.$) from the prior sheet's Closing Balance ($C.B.$) and carry over previous `rate`. If no prior sheet exists (Shop Day 1) or a brand is new, initialize $O.B. = 0$.
  - **Dynamic Catalog Synchronization:** Compare active catalog brands against the sheet items. If any catalog brand is missing (e.g., added mid-day), inject a new `SheetItem` with $O.B.=0, Received=0, C.B.=0, Sales=0, Amount=0$.

#### 3. Core Math & Invariant Engine (`math-engine.ts`)
* **Responsibilities:**
  - **Zero-NaN Defensive Sanitization:** Pure calculation library wrapping all raw inputs with `parseSafe(val: unknown): number`.
  - **Physical Invariants:**
    1. $Total = parseSafe(O.B.) + parseSafe(Received)$
    2. Strict Physical Bound: $0 \le C.B. \le Total$
    3. $Sales = Total - C.B.$ (guaranteed $\ge 0$)
    4. $Amount = Sales \times Rate$
    5. $TotalSales = \sum Amount$
    6. $NetCounterCash = TotalSales - DailyExpenses$
  - **Deterministic Currency Arithmetic:** Ensure monetary calculations round cleanly without floating-point drift.

#### 4. Sheet Save & Mutation Coordinator (`sheet-save-service.ts`)
* **Responsibilities:**
  - Validate client payload against defensive math rules.
  - Enforce **Optimistic Concurrency Control**: Check that the database `DailySheet.version` equals `clientExpectedVersion`. If mismatched, reject with HTTP 409 Conflict.
  - Determine whether the edit is an in-place current day update or a historical modification requiring a cascade.
  - Orchestrate the database write inside an atomic transaction, invoking the Cascade Engine if historical dates are touched.

#### 5. Atomic Cascade Engine (`cascade-engine.ts`)
* **Responsibilities:**
  - Execute entirely within a single atomic PostgreSQL transaction.
  - Query all subsequent existing sheets for the shop:
    ```sql
    SELECT * FROM "DailySheet"
    WHERE "shopId" = :shopId AND "sheetDate" > :editedDateString
    ORDER BY "sheetDate" ASC
    FOR UPDATE;
    ```
  - For each chronological day $T_{+1}, T_{+2}, \dots$:
    - Carry forward: $O.B._{t} = C.B._{t-1}$.
    - Recalculate $Total_{t} = O.B._{t} + Received_{t}$.
    - **Invariant Inversion Trap Check:** Does $C.B._{t} \le Total_{t}$?
      - **Valid ($C.B._{t} \le Total_{t}$):** Recalculate $Sales_{t}$ and $Amount_{t}$. Auto-resolve any existing `SystemError` for that brand/size/date.
      - **Inverted ($C.B._{t} > Total_{t}$):** 
        - **Physical Clamp:** Set $C.B._{t} = Total_{t}$, forcing $Sales_{t} = 0, Amount_{t} = 0$.
        - Emit an unresolved discrepancy record in `SystemError` detailing the date, brand, size, old recorded $C.B.$, and clamped $Total$.
    - Recompute sheet totals (`totalSales`, `netCounterCash`), increment `version`, and update timestamp.
    - Insert corresponding `SyncJob` outbox records for every modified sheet.

#### 6. Discrepancy & System Error Service (`discrepancy-service.ts`)
* **Responsibilities:**
  - Query active, unresolved errors for the shop to power the red badge indicator (`Errors (N)`).
  - Serve structured error listings for the dedicated "Errors & Discrepancies" tab.
  - Facilitate "Open Sheet" navigation: generate deep links that scroll to and highlight the offending row with a pulsing border.
  - Automatically mark `isResolved = true` when subsequent sheet edits satisfy physical bounds.

#### 7. Multi-Invoice PDF Ingestion Service (`invoice-service.ts`)
* **Responsibilities:**
  - Accept multi-part PDF uploads associated with a `DailySheet`.
  - Calculate SHA-256 file hash on the server. Reject duplicate files for the same sheet with HTTP 409.
  - Save `Invoice` metadata (filename, fileHash, fileSize, sheetId, shopId) in PostgreSQL.
  - Enqueue a `SyncJob` to upload the raw binary to Google Drive under `WineShopStock/Invoices/[YYYY]/[MM]/[YYYY-MM-DD]_[FileName].pdf`.

#### 8. Asynchronous Drive Sync Background Worker (`drive-sync-worker.ts`)
* **Responsibilities:**
  - Poll or subscribe to pending `SyncJob` records in PostgreSQL.
  - Check/provision the Google Drive directory hierarchy (`WineShopStock/Generated/[YYYY]/[MM]` and `WineShopStock/Invoices/[YYYY]/[MM]`) using folder IDs cached on the `Shop` model.
  - Serialize the target daily sheet to standardized JSON:
    `WineShopStock/Generated/[YYYY]/[MM]/[YYYY-MM-DD]_Sheet.json`
  - Stream invoice PDFs to Google Drive.
  - Automatic Token Recovery: If Drive API responds with HTTP 401 Unauthorized, automatically exchange the shop's OAuth `refresh_token` for a fresh `access_token` and retry with exponential backoff.
  - Mark `SyncJob` as `COMPLETED` or `FAILED` without ever interrupting client-facing operations.

---

## State Sharing, Concurrency & Transaction Boundaries

### 1. The Atomic Cascade Transaction Boundary
All subsequent day updates and error logs must be committed together. If any constraint fails, the entire transaction rolls back to preserve audit integrity.

```typescript
// Conceptual Implementation: Atomic Cascade Transaction
await prisma.$transaction(async (tx) => {
  // 1. Verify optimistic lock on edited sheet
  const targetSheet = await tx.dailySheet.findUnique({
    where: { id: sheetId },
    include: { items: true },
  });
  
  if (targetSheet.version !== clientExpectedVersion) {
    throw new ConcurrencyConflictError("Sheet was modified on another device.");
  }

  // 2. Update target sheet items and totals
  await updateSheetAndItems(tx, targetSheet, clientPayload);
  
  // 3. Insert Outbox SyncJob for the edited sheet
  await tx.syncJob.create({
    data: { shopId, sheetId, jobType: "SHEET_JSON", status: "PENDING" }
  });

  // 4. Lock and retrieve subsequent sheets in chronological order
  const subsequentSheets = await tx.dailySheet.findMany({
    where: { shopId, sheetDate: { gt: targetSheet.sheetDate } },
    orderBy: { sheetDate: "asc" },
    include: { items: true },
  });

  let previousSheetItems = await tx.sheetItem.findMany({
    where: { sheetId: targetSheet.id }
  });

  // 5. Cascade loop
  for (const nextSheet of subsequentSheets) {
    let nextSheetTotalSales = 0;
    const prevItemMap = new Map(previousSheetItems.map(i => [i.brandId, i]));

    for (const item of nextSheet.items) {
      const prevItem = prevItemMap.get(item.brandId);
      const newOb = prevItem ? prevItem.cbStock : 0;
      const newTotal = newOb + item.received;

      let newCb = item.cbStock;
      if (newCb > newTotal) {
        // Invariant Inversion Trap: Clamp to Total
        newCb = newTotal;
        await tx.systemError.create({
          data: {
            shopId,
            sheetId: nextSheet.id,
            sheetDate: nextSheet.sheetDate,
            brandName: item.brandName,
            size: item.size,
            description: `Cascaded count conflict: Closing balance (${item.cbStock}) exceeded updated total available stock (${newTotal}). Stock count clamped to ${newTotal}.`,
            isResolved: false,
          }
        });
      } else {
        // Resolve past errors for this brand/size if valid now
        await tx.systemError.updateMany({
          where: { sheetId: nextSheet.id, brandName: item.brandName, size: item.size, isResolved: false },
          data: { isResolved: true }
        });
      }

      const newSales = newTotal - newCb;
      const newAmount = Math.round(newSales * item.rate * 100) / 100;
      nextSheetTotalSales += newAmount;

      await tx.sheetItem.update({
        where: { id: item.id },
        data: {
          obStock: newOb,
          totalStock: newTotal,
          cbStock: newCb,
          sales: newSales,
          amount: newAmount,
        }
      });
    }

    const nextNetCash = Math.round((nextSheetTotalSales - nextSheet.expenses) * 100) / 100;

    await tx.dailySheet.update({
      where: { id: nextSheet.id },
      data: {
        totalSales: nextSheetTotalSales,
        netCounterCash: nextNetCash,
        version: { increment: 1 },
      }
    });

    // Enqueue background Drive sync for the cascaded sheet
    await tx.syncJob.create({
      data: { shopId, sheetId: nextSheet.id, jobType: "SHEET_JSON", status: "PENDING" }
    });

    previousSheetItems = await tx.sheetItem.findMany({
      where: { sheetId: nextSheet.id }
    });
  }
}, {
  isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  timeout: 30000,
});
```

---

## Complete End-to-End Workflow Sequence Diagrams

### Workflow 1: Idempotent Sheet Generation & Dynamic Catalog Synchronization
```mermaid
sequenceDiagram
    autonumber
    actor Cashier
    participant UI as Spreadsheet Grid
    participant GenSvc as Rollover & Generation Service
    participant CatSvc as Brand Catalog Service
    participant DB as PostgreSQL 16

    Cashier->>UI: Selects Date "2026-01-25"
    UI->>GenSvc: POST /api/sheets/generate { sheetDate: "2026-01-25" }
    GenSvc->>DB: SELECT * FROM DailySheet WHERE shopId = :id AND sheetDate = "2026-01-25"
    
    alt Sheet Already Exists
        DB-->>GenSvc: Returns existing DailySheet & SheetItems
        GenSvc->>CatSvc: Check for newly added catalog brands
        CatSvc->>DB: Query active brands missing from SheetItem
        opt Missing Brands Found
            GenSvc->>DB: INSERT missing SheetItems (OB=0, Received=0, CB=0)
        end
        GenSvc-->>UI: 200 OK (Existing Sheet with synced catalog)
    else Sheet Does Not Exist
        GenSvc->>DB: SELECT * FROM DailySheet WHERE shopId = :id AND sheetDate < "2026-01-25" ORDER BY sheetDate DESC LIMIT 1
        alt Prior Sheet Found (e.g. 2026-01-23 after Dry Day)
            DB-->>GenSvc: Prior sheet items (Closing Balances & Rates)
            GenSvc->>CatSvc: Fetch full active catalog
            GenSvc->>DB: INSERT new DailySheet (OB = Prior CB, Rate = Prior Rate)
        else First Day (No Prior Sheet)
            GenSvc->>CatSvc: Fetch full active catalog
            GenSvc->>DB: INSERT new DailySheet (OB = 0, Rate = 0)
        end
        GenSvc-->>UI: 201 Created (Fresh Sheet with carried-over balances)
    end
    UI-->>Cashier: Renders reactive spreadsheet table
```

---

### Workflow 2: Past-Date Save & Atomic Chronological Cascade
```mermaid
sequenceDiagram
    autonumber
    actor Owner
    participant UI as Spreadsheet Grid
    participant SaveSvc as Sheet Save Coordinator
    participant Cascade as Atomic Cascade Engine
    participant DB as PostgreSQL 16
    participant Worker as Drive Sync Worker

    Owner->>UI: Modifies CB on Jan 10 (Changes 20 to 5) & Clicks Save
    UI->>SaveSvc: PUT /api/sheets/:id { version: 1, items: [...], expenses: 300 }
    
    SaveSvc->>DB: BEGIN TRANSACTION (Repeatable Read)
    SaveSvc->>DB: Verify version == 1
    SaveSvc->>DB: UPDATE DailySheet & SheetItem for Jan 10
    SaveSvc->>DB: INSERT INTO SyncJob (Jan 10, PENDING)

    SaveSvc->>Cascade: executeForwardCascade(shopId, "2026-01-10")
    Cascade->>DB: SELECT * FROM DailySheet WHERE sheetDate > "2026-01-10" ORDER BY sheetDate ASC FOR UPDATE
    
    loop For each day (e.g., Jan 11, Jan 12)
        Cascade->>Cascade: Set OB(t) = CB(t-1)
        Cascade->>Cascade: Recalculate Total(t) = OB(t) + Received(t)
        alt Invariant Violation (CB > Total)
            Cascade->>Cascade: Clamp CB(t) = Total(t), Sales = 0, Amount = 0
            Cascade->>DB: INSERT INTO SystemError (Jan 11, Brand, Clamped Info)
        else Invariant Satisfied
            Cascade->>Cascade: Recalculate Sales(t) = Total(t) - CB(t), Amount(t)
            Cascade->>DB: UPDATE SystemError SET isResolved = true
        end
        Cascade->>DB: UPDATE DailySheet & SheetItems for day t
        Cascade->>DB: INSERT INTO SyncJob (day t, PENDING)
    end

    SaveSvc->>DB: COMMIT TRANSACTION
    SaveSvc-->>UI: 200 OK { success: true, cascadedDays: 2, errorsLogged: 1 }
    UI-->>Owner: Displays save success & updates "Errors (1)" badge in header

    par Background Sync
        Worker->>DB: Poll SyncJob table
        Worker->>Worker: Serialize Sheet JSON & Send to Google Drive API
        Worker->>DB: UPDATE SyncJob SET status = 'COMPLETED'
    end
```

---

## Slice-by-Slice Sequential Milestone Plan

```mermaid
flowchart LR
    M1["M1: Foundation & Docker"] --> M2["M2: Tenant & Brand Catalog"]
    M2 --> M3["M3: Core Math Engine"]
    M3 --> M4["M4: Generation & Rollover"]
    M4 --> M5["M5: Atomic Cascade Engine"]
    M5 --> M6["M6: Reactive Grid UI"]
    M6 --> M7["M7: Errors Tab & Deep Link"]
    M7 --> M8["M8: PDF Challan Ingestion"]
    M8 --> M9["M9: Async Drive Worker"]
    M9 --> M10["M10: Verification & Hardening"]
```

### Milestone 1: Containerized Foundation, Database Schema & Auth
- **Objective:** Establish the containerized development environment, PostgreSQL 16 database, Prisma schema migrations, and Google OAuth authentication.
- **Tasks:**
  - Setup multi-stage `Dockerfile` (node:20-alpine) and `docker-compose.yml` with healthchecks.
  - Implement full Prisma schema: `Shop`, `Brand`, `DailySheet`, `SheetItem`, `Invoice`, `SystemError`, and `SyncJob` (Outbox).
  - Configure NextAuth.js with Google Provider requesting offline access scopes (`https://www.googleapis.com/auth/drive.file`).
  - Configure TypeScript strict mode, Tailwind CSS, and Lucide icons.
- **Verification:** Run `docker-compose up -d`, execute Prisma migrations, and verify Google login session creation.

### Milestone 2: Multi-Tenant Shop Onboarding & Brand Catalog Management
- **Objective:** Guarantee strict tenant isolation and provide full brand catalog management with the no-deletion rule and seed SKUs.
- **Tasks:**
  - Build Tenant Context Middleware extracting `shopId` from session tokens.
  - Implement First-Time Onboarding Modal (`Shop Name`, `Area`) triggered if no `Shop` record exists for `ownerGoogleId`.
  - Seed 39 standard retail brands with default case multipliers on shop creation.
  - Build the **"Brand Catalog"** tab: SKU listing, search, and "+ Add Brand" modal (`Brand Name`, `Size Code`, `Bottles per Case`, `Aliases`).
  - Implement empty size code rendering rule (clean blank cell for beer bottles).
- **Verification:** Create Shop A and Shop B; assert Shop A cannot access or mutate Shop B brands. Add a new brand and verify persistence.

### Milestone 3: Core Mathematical Engine & Defensive Formulas
- **Objective:** Build an isolated, 100% deterministic arithmetic module tested against all edge cases.
- **Tasks:**
  - Implement `parseSafe` with Zero-NaN defense.
  - Implement pure calculation functions: `calculateTotal`, `calculateSales`, `calculateAmount`, `calculateSheetTotals`.
  - Implement physical bound validator ($0 \le C.B. \le Total$).
  - Write comprehensive unit tests for empty strings, null, dashes (`-`), zero stock, and large numbers.
- **Verification:** Execute automated unit test suite with 100% code coverage across all mathematical helper functions.

### Milestone 4: Modular Rollover & Idempotent Generation Service
- **Objective:** Implement the Sheet Generation Service with ISO string dates, strict idempotency, non-linear dry-day lookups, and dynamic catalog synchronization.
- **Tasks:**
  - Implement ISO `YYYY-MM-DD` literal date validation and handling.
  - Build idempotent lookup endpoint: return existing sheet if already created.
  - Implement dry-day carry-over query (`sheetDate < :selectedDate ORDER BY sheetDate DESC LIMIT 1`).
  - Carry forward prior Closing Balances into Opening Balances and pre-fill previous rates.
  - Implement dynamic catalog synchronization when opening draft sheets.
- **Verification:** Generate sheet for Day 1; generate sheet for Day 3 (skipping Day 2 dry day) and verify balances match Day 1 C.B. Add a brand to catalog and re-open draft sheet to verify dynamic row insertion.

### Milestone 5: Atomic Cascade Engine & Invariant Inversion Resolver
- **Objective:** Implement the atomic forward-pass cascade recalculation engine with physical clamping and error logging inside a PostgreSQL transaction.
- **Tasks:**
  - Implement optimistic concurrency check via `version` column.
  - Implement transactional cascade query with row locks (`FOR UPDATE`).
  - Build forward carry-over loop updating $O.B._{t} = C.B._{t-1}$ across all subsequent dates.
  - Implement Invariant Trap detection: if $C.B. > Total$, clamp $C.B. = Total$, set $Sales = 0, Amount = 0$, and create `SystemError` record.
  - Auto-resolve `SystemError` records when counts become physically valid.
  - Insert `SyncJob` outbox records for each updated sheet.
- **Verification:** Create sheets for Jan 10, Jan 11, Jan 12. Modify Jan 10 C.B. from 20 to 5 (when Jan 11 C.B. was 15). Assert Jan 11 C.B. is clamped to 5, sales become 0, error is logged in `SystemError`, and version numbers increment.

### Milestone 6: Reactive Spreadsheet Grid UI & Client State
- **Objective:** Deliver a dense, responsive spreadsheet interface matching physical counters with instant reactivity and local draft recovery.
- **Tasks:**
  - Build tabular layout: Brand Name, Size, O.B., Received, Total, C.B., Sales, Rate, Amount.
  - Implement reactive state: edits to O.B., Received, or C.B. instantly update Total, Sales, and Amount without reloads.
  - Enforce real-time physical bounds: highlight cell in red and display tooltip if $C.B. < 0$ or $C.B. > Total$, and disable "Save Sheet".
  - Build bottom summary bar: Total Sales Amount, Daily Expenses input, Net Counter Cash Left.
  - Implement debounced `localStorage` auto-draft backup with restoration notification.
- **Verification:** Enter counts in UI; confirm instantaneous recalculations, red border warnings on invalid counts, and state recovery after page refresh.

### Milestone 7: Errors & Discrepancies Resolution Workflow
- **Objective:** Provide a dedicated dashboard for cashiers and owners to review and resolve cascade conflicts.
- **Tasks:**
  - Add "Errors" tab in top header with dynamic unresolved count badge (e.g., `Errors (2)`).
  - Build structured errors table: Date, Brand, Size, Description, and "Open Sheet" action button.
  - Implement deep-linking: clicking "Open Sheet" navigates to the specific sheet date, auto-scrolls to the offending row, and pulses its border in red.
  - Verify that saving corrected counts automatically removes the error from the dashboard.
- **Verification:** Trigger a cascade conflict; verify the error badge updates; click "Open Sheet" and verify automatic row scroll and highlighting; fix counts, save, and verify badge decrements.

### Milestone 8: Multi-Invoice PDF Ingestion & Duplicate Hash Guard
- **Objective:** Support attaching multiple depot delivery challans per sheet with SHA-256 deduplication.
- **Tasks:**
  - Build drag-and-drop PDF upload component in the sheet view.
  - Compute SHA-256 hash server-side.
  - Check `Invoice` table for existing hash for that shop and sheet; reject duplicates with HTTP 409.
  - Persist invoice metadata and enqueue `SyncJob` for Google Drive upload.
- **Verification:** Upload a sample delivery challan PDF; upload the exact same PDF again and verify duplicate rejection.

### Milestone 9: Asynchronous Google Drive Sync Worker
- **Objective:** Implement reliable background synchronization of sheets and invoices to personal Google Drive folders without blocking counter operations.
- **Tasks:**
  - Implement Google Drive folder provisioning on initial shop setup: `WineShopStock/Generated/[YYYY]/[MM]` and `WineShopStock/Invoices/[YYYY]/[MM]`.
  - Build outbox processor draining `SyncJob` table.
  - Serialize daily sheets into standardized JSON and upload to Drive.
  - Stream invoice PDFs to Google Drive.
  - Implement automatic OAuth token refresh on HTTP 401 with exponential backoff.
- **Verification:** Save a sheet; verify JSON appears in the user's Google Drive hierarchy; test simulated Drive outage and ensure database save succeeds with "Drive backup pending" notice.

### Milestone 10: System Hardening, Stress Testing & Production Packaging
- **Objective:** Perform end-to-end integration tests, multi-device concurrency simulations, and finalize container packaging.
- **Tasks:**
  - Run multi-device optimistic concurrency test: simultaneous writes from two clients reject the stale version.
  - Run 30-day chronological chain cascade stress test.
  - Verify Docker multi-stage build size and container orchestration.
  - Audit all database queries for tenant isolation (`shopId` RLS checks).
- **Verification:** Full automated test suite passes; production docker build succeeds; zero memory leaks or unhandled promise rejections.

---

## Verification Plan

### Automated Tests
1. **Unit Tests (Jest / Vitest):**
   - `math-engine.test.ts`: Zero-NaN defense, physical bounds, currency rounding.
   - `date-utils.test.ts`: Timezone drift immunity, ISO `YYYY-MM-DD` parsing.
2. **Integration Tests:**
   - `generation-service.test.ts`: Idempotent creation, dry-day non-linear rollover, dynamic catalog insertion.
   - `cascade-engine.test.ts`: Multi-day atomic cascade, Invariant Inversion Trap clamping, `SystemError` generation and resolution.
   - `invoice-dedup.test.ts`: SHA-256 collision and duplicate rejection.
   - `concurrency.test.ts`: Optimistic concurrency version mismatch (HTTP 409).
3. **Execution Commands:**
   ```bash
   npm run test
   npm run test:coverage
   ```

### Manual Verification Workflows
1. **Onboarding & Seed Verification:** Log in with a fresh Google Account, verify modal prompts for Shop Name and Area, and confirm 39 default brands appear in the Brand Catalog.
2. **Rollover Across Dry Days:** Create Sheet for Jan 24, add stock, close day with 20 bottles of Royal Stag. Generate sheet for Jan 26 (skipping Jan 25). Verify Jan 26 O.B. is exactly 20.
3. **Cascade & Invariant Trap Walkthrough:**
   - Jan 1: Total = 20, CB = 20 (Sales = 0).
   - Jan 2: OB = 20, Total = 20, CB = 15 (Sales = 5).
   - Edit Jan 1: Change CB to 5.
   - Verify Jan 2: OB becomes 5, Total becomes 5, CB is clamped to 5, Sales become 0.
   - Check "Errors" tab: 1 active error for Jan 2. Click "Open Sheet" -> verifies auto-scroll and red pulsing row.
4. **Drive Sync Resilience:** Disconnect internet or invalidate token; click save; verify sheet persists in PostgreSQL; reconnect and verify outbox worker uploads JSON to Drive.
