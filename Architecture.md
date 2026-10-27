


Markdown
# Comprehensive Architecture & Implementation Specification: Wine Shop Retail Ledger System (Phase 1)

## 1. Domain Intuition & Core Problem Statement

### The Real-World Context (Why This Software Exists)
Traditional retail wine shops operate on physical paper ledgers (stock registers). Every single day, shop counters undergo a continuous operational accounting cycle:
1. **Opening Balance (O.B.):** Stock physically present in the store at the start of business, which must strictly equal the Closing Balance (C.B.) of the previous business day.
2. **Received Stock:** New consignments delivered during the day from government beverage depots on official Delivery Challans/Invoices.
3. **Total Available Stock:** Total=O.B.+Received.
4. **Closing Balance (C.B.):** Physical bottles counted on the shelves and storeroom when the shutters close at night.
5. **Daily Sales:** Units sold to customers, calculated as Sales=Total-C.B..
6. **Cash Realized:** Revenue per brand SKU, calculated as Amount=SalesRate.
7. **End-of-Day Counter Cash:** The grand sum of all brand sales minus running daily overhead:
   
NetCounterCashLeft=Amount-DailyExpenses


### Why Physical Paper Ledgers Fail (The Operational Pain Points)
- **Late-Night Calculation Fatigue:** Physical counts occur between 11:00 PM and 1:00 AM. Cashiers make arithmetic errors, miscalculate sales or amounts, resulting in untraceable cash discrepancies.
- **Broken Carry-Over Chains:** If a worker writes the wrong Closing Balance on Monday, Tuesday's Opening Balance becomes invalid. Once that chain breaks, the entire month's inventory audit is corrupted.
- **Wholesale Cases vs. Retail Bottles Disconnect:** Government excise depots dispatch stock in wholesale **cases/boxes** (e.g., 50 cases of beer, 1 case of 180ml liquor), but retail shops track and sell individual **bottles**. Manual conversion errors are frequent.
- **Lost Audit Trails:** In paper books, when an error from 4 days ago is noticed, workers scratch out numbers and alter sheets without recalculating subsequent days, destroying historical cash records.

### Phase 1 Scope & Two-App Architecture Decoupling
To establish absolute operational trust, this platform is divided into two separate applications:
1. **App 1 (This Application): Shop Operations & Ledger App.** Designed for counter cashiers and shop owners to generate sheets, enter daily counts, auto-calculate cash, manage brand catalogs, upload delivery challans, and sync securely to Google Drive.
2. **App 2 (Phase 2): Accountant Audit & AI Verification Portal.** A separate application for professional accountants to review, verify, OCR-cross-check invoices against sheets, and lock financial periods with a human-in-the-loop interface.

---

## 2. Technology Stack & Multi-Tenant Architecture

### Technology Stack
- **Framework:** Next.js (App Router, TypeScript) + Tailwind CSS + Lucide Icons
- **Database (Source of Truth):** PostgreSQL 16 (strict ACID compliance for financial integrity)
- **ORM:** Prisma ORM
- **Authentication:** Google OAuth 2.0 via NextAuth.js / Auth.js (requesting offline access scope for Google Drive sync)
- **External Archival:** Google Drive API (v3) using OAuth refresh tokens
- **Deployment:** Fully containerized setup via multi-stage Docker build and `docker-compose.yml`

### Multi-Tenancy & Tenant Isolation (Intuition & Rules)
- **Intuition:** Each wine shop operates as an independent commercial entity. Under no circumstance should Shop A ever view or modify records belonging to Shop B.
- **Identity Model:** 1 WineShop=1 GoogleAccount. The authenticated Google Account is the administrative owner of that specific shop.
- **First-Time Onboarding Flow:**
  - On initial login, inspect the database for a `Shop` record matching `ownerGoogleId`.
  - If no record exists, render an Onboarding Modal prompting for:
    1. `Shop Name` (e.g., "Jai Bhavani Wines")
    2. `Shop Area / Location` (e.g., "Nawabpet")
  - Persist the new entity in the `Shop` table.
- **Row-Level Security (RLS) Enforcement:**
  - Every relational table (`DailySheet`, `SheetItem`, `Brand`, `Invoice`, `SystemError`) must include a foreign key `shopId`.
  - Every API route, server action, and database query must extract `shopId` directly from the authenticated session token. Client-provided `shopId` parameters must never be trusted.

---

## 3. Brand Catalog Architecture (No-Deletion Policy & Seed Data)

### Intuition Behind the Catalog Design
- **Why We Never Delete Brands:** In an accounting system, deleting a brand deletes historical foreign key references or alters past ledgers. If a shop stops selling a brand, it must simply remain in the database so past ledgers remain 100% auditable.
- **Why Case Multipliers Matter:** Depot challans list deliveries in wholesale crates (cases), while daily registers record individual bottles. Defining `packMultiplier` on each brand item enables seamless conversion between wholesale delivery units and retail inventory units.
- **Why Brand Aliases Matter:** Official excise depot challans print long government names (e.g., `"STERLING RESERVE B7 SELECT BLENDED WHISKY"`), but shop registers use shorthand abbreviations (e.g., `"B7"`). Storing alias arrays bridges this vocabulary gap.

### Features of the "Brand Catalog" Tab
- Dedicated navigation tab titled **"Brand Catalog"** located in the top navigation bar.
- Lists all active SKUs: `Brand Name`, `Bottle Size`, `Pack Multiplier` (bottles/case), and `Depot Aliases`.
- **"+ Add Brand" Modal:** Allows shop owners to add new SKUs with fields:
  - `Brand Name` (Text, required)
  - `Size Code` (Dropdown: `Q` = 750ml, `P` = 375ml, `N` = 180ml, `D` = 90ml, `L` = 1000ml, or `""` / Blank for Beer)
  - `Bottles per Case` (Integer, default mappings: `Q`=12, `P`=24, `N`=48, `D`=96, `L`=12, Beer=12)
  - `Aliases` (Comma-separated strings for depot challan matching)
- **Empty Size Display Rule:** If `size` is an empty string `""` (common for standard 650ml beer bottles), render a clean, blank cell in all tables. Never display `null`, `undefined`, or collapse cell borders.

### Initial Seed Data (Populated on First Shop Creation)
```javascript
const SEED_BRANDS = [
  { brand: "Johny Walker", sizes: ["Q"] },
  { brand: "Black & White", sizes: ["Q", "P", "N"] },
  { brand: "Rock Ford", sizes: ["Q", "P", "N"] },
  { brand: "Rockford Reserve", sizes: ["Q", "P", "N"] },
  { brand: "Black Dog", sizes: ["Q", "P", "N"] },
  { brand: "100 Pipers", sizes: ["Q", "P", "N"] },
  { brand: "Antiquity", sizes: ["Q", "P", "N"] },
  { brand: "Blenders Pride", sizes: ["Q", "P", "N"] },
  { brand: "Signature", sizes: ["Q", "P", "N"] },
  { brand: "R.C. Whisky", sizes: ["Q", "P", "N"] },
  { brand: "B7", sizes: ["Q", "P", "N"] },
  { brand: "Royal Stag", sizes: ["Q", "P", "N"] },
  { brand: "Royal Green", sizes: ["Q", "P", "N"] },
  { brand: "R.C. Blue", sizes: ["Q", "P", "N", "D"] },
  { brand: "8 P.M.", sizes: ["Q", "P", "N"] },
  { brand: "M.C. Whisky", sizes: ["Q", "P", "N", "D"] },
  { brand: "I.B. Whisky", sizes: ["Q", "P", "N", "D"] },
  { brand: "ICONIC", sizes: ["Q", "P", "N"] },
  { brand: "One More", sizes: ["Q", "P", "N"] },
  { brand: "Golfershot", sizes: ["Q", "P", "N"] },
  { brand: "M.H. Brandy", sizes: ["Q", "P", "N"] },
  { brand: "M.H. Whisky", sizes: ["Q", "P", "N"] },
  { brand: "O.C. Whisky", sizes: ["Q", "P", "N", "D"] },
  { brand: "Chief", sizes: ["N", "L"] },
  { brand: "Teachers", sizes: ["Q"] },
  { brand: "American Pride", sizes: ["Q"] },
  { brand: "Black Dog Reserve", sizes: ["Q"] },
  { brand: "Deavers", sizes: ["Q"] },
  { brand: "Elite Club Wine", sizes: ["Q", "P", "N"] },
  { brand: "Knockout", sizes: [""] },
  { brand: "R.C. Light", sizes: [""] },
  { brand: "Budwiser", sizes: [""] },
  { brand: "Budwiser Magnum", sizes: [""] },
  { brand: "Breezer", sizes: [""] },
  { brand: "K.F. Strong", sizes: [""] },
  { brand: "K.F. Light", sizes: [""] },
  { brand: "K.F. Ultra", sizes: [""] },
  { brand: "K.F. Ultra Max", sizes: [""] }
];


4. Sheet Generation Engine & Operational Edge Cases
A. Explicit Date Selection & Timezone Drift Immunity
The Problem: In India (IST, UTC+5:30), Midnight (00:00:00) on Jan 25 converts to 2026-01-24T18:30:00Z in UTC. Standard JavaScript new Date() conversions cause UTC servers to shift dates backwards by one full calendar day, corrupting sheet records.
The Architectural Fix: Store and query sheetDate strictly as an ISO string literal (YYYY-MM-DD). Never construct local midnight Date objects for business keys. The date picked by the user in the calendar is the exact date generated.
B. Idempotency Guarantee
The Problem: If a worker enters morning delivery figures and another worker opens "Generate Sheet" for the same date in the afternoon, creating a blank sheet would destroy the morning's work.
The Rule: The generation endpoint must be strictly idempotent:
SQL
SELECT * FROM "DailySheet" 
WHERE "shopId" = :shopId AND "sheetDate" = :selectedDateString;


If a sheet exists: Return the existing sheet (Status: 200 OK) and open it in the grid. Never overwrite active data with a blank template.
If no sheet exists: Generate a new sheet.
C. Sequential Carry-Over Across Dry Days & Holidays
The Problem: Wine shops are legally closed on election "Dry Days", national holidays (Jan 26 Republic Day, Oct 2 Gandhi Jayanti), or weekly maintenance days. If the shop is closed on Monday (Jan 26), querying selectedDate - 1 day on Tuesday (Jan 27) finds nothing, incorrectly resetting Opening Balances to zero.
The Rule: Never query selectedDate - 1 day. Always query for the most recent prior sheet:
SQL
SELECT * FROM "DailySheet"
WHERE "shopId" = :shopId AND "sheetDate" < :selectedDateString
ORDER BY "sheetDate" DESC
LIMIT 1;


If a prior sheet exists: Pre-fill each brand's Opening Balance (O.B.) with the corresponding Closing Balance (C.B.) from that prior sheet.


Pre-fill the Rate from that prior sheet so workers do not have to re-type 40+ prices daily.


If a brand was newly added to the catalog and did not exist on the prior sheet: Initialize its O.B. to 0.


If no prior sheet exists (Shop Day 1): Initialize all O.B. values to 0.


D. Dynamic Catalog Synchronization on Active Draft Sheets
The Problem: If a worker generates today's sheet at 9:00 AM, and at 2:00 PM a new brand is added via the "Brand Catalog" tab, opening today's existing sheet would omit the new brand.


The Rule: When opening an existing sheet in DRAFT or GENERATED status, compare the active catalog brands against the sheet's items. If any catalog brand is missing, dynamically insert a new SheetItem row for that brand with O.B.=0, Received=0, C.B.=0, Sales=0, Amount=0.
5. Reactive Spreadsheet UI & Strict Mathematical Invariants
Visual & Tabular Layout
The UI is a dense, high-contrast, responsive spreadsheet replicating the physical registers used by retail counters:



┌────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ SHOP: JAI BHAVANI WINES - NAWABPET                             DATE: 2026-01-24     STATUS: DRAFT      │
├────────────────────┬──────┬─────────┬──────────┬─────────┬─────────┬─────────┬──────────┬──────────────┤
│ Brand Name         │ Size │ O.B.    │ Received │ Total   │ C.B.    │ Sales   │ Rate     │ Amount       │
│ (Read-Only)        │      │ (Edit)  │ (Edit)   │ (Lock)  │ (Edit)  │ (Lock)  │ (Edit)   │ (Lock)       │
├────────────────────┼──────┼─────────┼──────────┼─────────┼─────────┼─────────┼──────────┼──────────────┤
│ Johny Walker       │ Q    │ 0       │ 0        │ 0       │ 0       │ 0       │ 0        │ 0            │
│ Black & White      │ Q    │ 0       │ 12       │ 12      │ 10      │ 2       │ 2080     │ 4160         │
│ Black & White      │ N    │ 0       │ 48       │ 48      │ 46      │ 2       │ 520      │ 1040         │
│ Knockout           │      │ 24      │ 0        │ 24      │ 14      │ 10      │ 160      │ 1600         │
└────────────────────┴──────┴─────────┴──────────┴─────────┴─────────┴─────────┴──────────┴──────────────┘
│                                                         TOTAL SALES AMOUNT:             ₹ 6,800.00     │
│                                                         DAILY EXPENSES (Edit):        - ₹   300.00     │
│                                                         NET COUNTER CASH LEFT:        = ₹ 6,500.00     │
└────────────────────────────────────────────────────────────────────────────────────────────────────────┘


Defensive Input Sanitization (Zero-NaN Defense)
The Problem: In handwritten sheets, slow-moving items are left empty or marked with dashes (-). In JavaScript, parseInt("") or parseFloat("-") returns NaN. A single NaN value propagates through calculations, breaking the total amount and crashing the view.
The Rule: Enforce defensive parsing across all reactive formulas:
TypeScript
export const parseSafe = (value: unknown): number => {
  if (value === null || value === undefined || value === "") return 0;
  const num = Number(value);
  return isNaN(num) || num < 0 ? 0 : num;
};


Mathematical Invariants & Physical Stock Constraints
Total Available Stock:


Total=parseSafe(O.B.)+parseSafe(Received)


Strict Physical Bound (0C.B.Total):
Stock cannot be negative.
Counted closing stock can never exceed total available stock.
Validation Enforcement: If a user enters C.B.<0 or C.B.>Total:
Immediately highlight the cell border in bright red.
Display an inline warning tooltip: "Closing stock must be between 0 and Total available stock".
Set Sales=0 and Amount=0 for that line item.
Disable the "Save Sheet" action button until the count is corrected.
Daily Sales Calculation:


Sales=parseSafe(Total)-parseSafe(C.B.)

(Guaranteed 0 due to the bound above).
Line-Item Cash Amount:


Amount=SalesparseSafe(Rate)


Reactive Propagation: Any modification to O.B. or Received instantly recalculates Total, which reactively recalculates Sales and Amount without page reloads.
Bottom Summary Bar (Counter Cash Reconciliation)
TotalSalesAmount=Amount across all rows.
DailyExpenses: Single editable numeric input (0) recording daily counter payouts (staff wages, food, ice, electricity, transit broken bottles/damages).
NetCounterCashLeft=TotalSalesAmount-Expenses.
Client-Side Draft Backup (localStorage)
Intuition: Counter laptops frequently run out of battery or workers accidentally close the browser tab mid-entry.
The Rule: Debounce and auto-save the active grid state to browser localStorage under wineshop_draft_{shopId}_{date}.
When opening a sheet, if local draft edits exist that are newer than the database record, display a notification: "Restored unsaved draft from local session. Click Save to persist."
6. Multi-Day Chronological Cascade Update Engine & The Invariant Trap
Intuition Behind Past-Date Edits
Shop owners must be allowed to correct past count errors (e.g., an owner opens a sheet from 3 days ago to correct an inventory typo). However, modifying a historical sheet changes its Closing Balance, which breaks the Opening Balance of every subsequent day.
The Invariant Inversion Trap (Critical Problem)
Suppose on Jan 10 a worker wrote C.B.=20 (with Total = 25).
On Jan 11, the pre-filled O.B. was 20, Received was 0, so Total=20, and the worker entered C.B.=15 (Sales = 5).
If the owner later edits Jan 10 and changes C.B. to 5:
Jan 11's cascaded O.B. becomes 5.
Jan 11's new Total becomes 5+0=5.
But Jan 11's already recorded C.B. is 15!
Now on Jan 11: C.B.(15)>Total(5). This violates physical laws and would produce negative sales (-10).
The Architectural Solution: Cascade & Error Logging
When a user updates any value (O.B., Received, or C.B.) on Date T:
Save and recalculate Date T.
Query all subsequent existing sheets for this shop in ascending order:
SQL
SELECT * FROM "DailySheet"
WHERE "shopId" = :shopId AND "sheetDate" > :editedDateString
ORDER BY "sheetDate" ASC;


In a single atomic PostgreSQL transaction, iterate through each subsequent day $T_{+1}, T_{+2}, \dots$:
Set Tnext O.B.=Tcurrent newC.B.
Recalculate Total=O.B.+Received.
Evaluate Invariant Check: Does Tnext C.B.Total?
If Valid: Recalculate Sales=Total-C.B., Amount=SalesRate, and update daily financial totals. Clear any past cascade errors for that row.
If Inverted (C.B.>Total):
Clamp C.B.=Total (forcing Sales=0, Amount=0) to protect math from negative corruption.
Create an entry in the SystemError table specifying the date, brand name, size, old recorded C.B., and the new cascaded Total.
Trigger asynchronous Google Drive sync for all modified sheets.
7. Dedicated "Errors & Discrepancies" Tab
Intuition & User Experience
Users must have visibility into any cascade conflicts or calculation anomalies that require manual attention.
Features of the Errors Tab
Navigation tab in the top header titled "Errors" displaying a dynamic red badge with the count of active unresolved issues (e.g., Errors (2)).
When clicked, renders a structured dashboard table listing:
Date of Anomaly: (e.g., 2026-01-11)
Brand & Size: (e.g., Royal Stag (P))
Error Description: "Cascaded count conflict: Closing balance (15) exceeded updated total available stock (5). Stock count clamped to 5."
Action Button ("Open Sheet"): A prominent button beside each error. Clicking it navigates the user directly to that date's sheet and automatically scrolls to and highlights the offending row with a pulsing red border, allowing the worker to review and adjust counts.
Once the user updates the counts on that sheet to satisfy 0C.B.Total and saves, the error record is resolved and removed from the Errors tab.
8. Multi-Invoice PDF Ingestion & Duplicate Protection
Operational Need
Beverage depots frequently dispatch separate deliveries on the same calendar day (e.g., a morning Beer shipment and an afternoon IMFL liquor shipment).
Features & Protections
Each daily sheet includes a dedicated "Upload Challan (PDF)" drop-zone.
Supports multiple PDF uploads attached to the same daily sheet (1 DailySheet:N Invoices).
SHA-256 Duplicate Protection:
On PDF upload, calculate the SHA-256 hash of the file binary on the server.
If a file with the identical hash already exists for that shop on that date, reject the upload and alert the user: "This challan PDF has already been uploaded for this date."
Persist metadata in the Invoice table (filename, fileHash, fileSize, sheetId, shopId).
Stream the raw PDF binary into Google Drive under:
WineShopStock / Invoices / [YYYY] / [MM] / [YYYY-MM-DD]_[FileName].pdf
9. Google Drive Hierarchy & Asynchronous Persistence
Directory Provisioning
On initial shop onboarding, verify or create the following directory tree in the user's personal Google Drive using the Drive API (v3):



WineShopStock/
├── Generated/
│   └── [YYYY]/
│       └── [MM]/
└── Invoices/
    └── [YYYY]/
        └── [MM]/


Save the directory IDs in the Shop table (gdriveRootFolderId, gdriveGenFolderId, gdriveInvFolderId) to avoid redundant lookup calls.
Database-First Persistence Architecture
Strict Rule: Saving must always write to PostgreSQL first. The user's save interaction must never block on or fail due to Google Drive network latency, rate limits, or token expiration.
Asynchronous Sync Worker:
After PostgreSQL transaction commit, fire a background job to serialize the daily sheet into a standardized JSON payload:
WineShopStock / Generated / [YYYY] / [MM] / [YYYY-MM-DD]_Sheet.json
If the Drive API returns 401 Unauthorized, automatically exchange the stored OAuth refresh_token for a fresh access_token and retry.
If Drive API fails (e.g., storage quota exceeded), keep database records intact and notify the client: "Saved to system database. Drive backup pending reconnection."
10. Multi-Device Optimistic Concurrency Control
The Problem
The shop cashier enters Closing Balances on the store laptop at 11:30 PM. Simultaneously, the shop owner reviews numbers on a smartphone at home and taps "Save", accidentally overwriting the cashier's work.
The Architectural Fix
Include an updatedAt timestamp and an integer version field on DailySheet.
When submitting changes, verify:
SQL
UPDATE "DailySheet" 
SET "version" = "version" + 1, ...
WHERE "id" = :sheetId AND "version" = :clientExpectedVersion;


If the version has advanced, reject the write with HTTP 409 Conflict: "This sheet was modified on another device. Please refresh to load the latest data before saving."
11. Complete Prisma Database Schema



Code snippet
datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

generator client {
  provider = "prisma-client-js"
}

model Shop {
  id                 String        @id @default(uuid())
  ownerGoogleId      String        @unique
  name               String
  area               String
  gdriveRootFolderId String?
  gdriveGenFolderId  String?
  gdriveInvFolderId  String?
  createdAt          DateTime      @default(now())
  updatedAt          DateTime      @updatedAt
  sheets             DailySheet[]
  brands             Brand[]
  errors             SystemError[]
}

model Brand {
  id             String       @id @default(uuid())
  shopId         String
  shop           Shop         @relation(fields: [shopId], references: [id], onDelete: Cascade)
  name           String
  size           String       // "Q", "P", "N", "D", "L", or "" (Blank for Beer)
  packMultiplier Int          @default(12) // Bottles per case
  aliases        String[]     @default([]) // Depot challan variations
  displayOrder   Int          @default(0)
  createdAt      DateTime     @default(now())
  updatedAt      DateTime     @updatedAt
  items          SheetItem[]

  @@unique([shopId, name, size])
}

model DailySheet {
  id             String        @id @default(uuid())
  shopId         String
  shop           Shop          @relation(fields: [shopId], references: [id], onDelete: Cascade)
  sheetDate      String        // ISO String "YYYY-MM-DD" to avoid timezone drift
  totalSales     Float         @default(0)
  expenses       Float         @default(0)
  netCounterCash Float         @default(0)
  status         String        @default("GENERATED") // GENERATED, DRAFT
  version        Int           @default(1)
  gdriveFileId   String?
  createdAt      DateTime      @default(now())
  updatedAt      DateTime      @updatedAt
  items          SheetItem[]
  invoices       Invoice[]
  errors         SystemError[]

  @@unique([shopId, sheetDate])
}

model SheetItem {
  id         String     @id @default(uuid())
  sheetId    String
  sheet      DailySheet @relation(fields: [sheetId], references: [id], onDelete: Cascade)
  brandId    String
  brand      Brand      @relation(fields: [brandId], references: [id])
  brandName  String
  size       String
  obStock    Int        @default(0)
  received   Int        @default(0)
  totalStock Int        @default(0)
  cbStock    Int        @default(0)
  sales      Int        @default(0)
  rate       Float      @default(0)
  amount     Float      @default(0)

  @@unique([sheetId, brandId])
}

model Invoice {
  id           String     @id @default(uuid())
  sheetId      String
  sheet        DailySheet @relation(fields: [sheetId], references: [id], onDelete: Cascade)
  shopId       String
  filename     String
  fileHash     String     // SHA-256 hash to prevent duplicate uploads
  fileSize     Int
  gdriveFileId String?
  uploadDate   DateTime   @default(now())

  @@unique([sheetId, fileHash])
}

model SystemError {
  id          String     @id @default(uuid())
  shopId      String
  shop        Shop       @relation(fields: [shopId], references: [id], onDelete: Cascade)
  sheetId     String
  sheet       DailySheet @relation(fields: [sheetId], references: [id], onDelete: Cascade)
  sheetDate   String     // "YYYY-MM-DD"
  brandName   String
  size        String
  description String
  isResolved  Boolean    @default(false)
  createdAt   DateTime   @default(now())
  updatedAt   DateTime   @updatedAt
}


12. Containerized Deployment Architecture
Multi-Stage Production Dockerfile (Dockerfile)



Dockerfile
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:20-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx prisma generate
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV TZ=Asia/Kolkata
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/prisma ./prisma
EXPOSE 3000
ENV PORT=3000
CMD ["node", "server.js"]


Docker Compose Orchestration (docker-compose.yml)



YAML
version: '3.8'

services:
  db:
    image: postgres:16-alpine
    container_name: wineshop_db
    restart: always
    environment:
      POSTGRES_USER: ${POSTGRES_USER:-postgres}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-postgrespassword}
      POSTGRES_DB: ${POSTGRES_DB:-wineshop_ledger}
      TZ: Asia/Kolkata
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U postgres"]
      interval: 5s
      timeout: 5s
      retries: 5

  web:
    build:
      context: .
      dockerfile: Dockerfile
    container_name: wineshop_app
    restart: always
    depends_on:
      db:
        condition: service_healthy
    ports:
      - "3000:3000"
    environment:
      DATABASE_URL: postgresql://POSTGRESUSER:-postgres:{POSTGRES_PASSWORD:-postgrespassword}@db:5432/${POSTGRES_DB:-wineshop_ledger}?schema=public
      NEXTAUTH_SECRET: ${NEXTAUTH_SECRET}
      NEXTAUTH_URL: {NEXTAUTH_URL:-http: /localhost:3000 }
      GOOGLE_CLIENT_ID: ${GOOGLE_CLIENT_ID}
      GOOGLE_CLIENT_SECRET: ${GOOGLE_CLIENT_SECRET}
      TZ: Asia/Kolkata

volumes:
  pgdata:


