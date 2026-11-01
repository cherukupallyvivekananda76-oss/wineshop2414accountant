/agent mode=autonomous
/subagent-team enable=true

We are running the Wine Shop Retail Ledger System on native Windows at `http://localhost:3000`. 

Your task is to comprehensively verify our 8 core architectural edge cases. For each edge case below, I have provided the "Intuition" (the business logic reason it exists) and the technical features you must verify. 

You must use your `chrome-devtools-mcp` browser tools and backend inspection skills to test every single one of these 8 edge cases. If any feature fails, throws an error, or violates the intuition, FIX the code immediately, reload, and re-verify.

---

### THE 8 ARCHITECTURAL EDGE CASES TO VERIFY & FIX:

#### 1. Multi-Tenant Shop Onboarding & Brand Catalog
- **Intuition:** Each shop is completely isolated. Furthermore, brands can NEVER be deleted because deleting a brand would corrupt historical ledger foreign keys and destroy past accounting records.
- **Verify:** Confirm `shopId` is securely extracted from `ownerGoogleId`. Confirm the 38-brand/89-SKU seed works. Confirm the **No-Deletion Policy** (HTTP 405) is strictly enforced on the `/api/brands` route. 

#### 2. Core Mathematical Engine & Zero-NaN Defense
- **Intuition:** Cashiers type fast, often leaving fields blank or using dashes (`-`). JavaScript float math (like `0.1 + 0.2`) causes rupee drift. Physical stock can never be less than zero.
- **Verify:** Test `parseSafe` by entering dashes/blanks in the UI—ensure no `NaN` appears. Verify `Math.round(val * 100) / 100` is used for all currency. Verify the **Physical Invariant ($0 \le C.B. \le Total$)**: Enter a $C.B.$ higher than $Total$ in the grid and confirm the cell turns red, shows a tooltip, forces Sales to 0, and disables the Save button.

#### 3. Modular Rollover & Idempotent Generation
- **Intuition:** Wine shops close for "dry days" or holidays. If a shop closes on Tuesday, Wednesday's Opening Balance must pull from Monday's Closing Balance. Dates must never shift due to local midnight timezone conversions.
- **Verify:** Confirm `sheetDate` strictly uses ISO `YYYY-MM-DD`. Test **Sequential Dry-Day Carry-Over** by skipping a date and confirming the most recent historical $C.B.$ correctly populates the new $O.B.$. Verify dynamic catalog sync (newly added brands instantly appear on draft sheets).

#### 4. Atomic Forward Cascade & Invariant Inversion Trap
- **Intuition:** If an owner fixes a typo on a sheet from 3 days ago, the system must cascade the math forward to today. But if the newly cascaded Opening Balance is lower than what was already sold today, it creates impossible negative stock. The system must physically clamp the stock and log an error.
- **Verify:** Trigger a historical cascade. Verify Optimistic Concurrency (`version` check). Verify Pessimistic row-locking (`FOR UPDATE`). Verify the **Invariant Inversion Trap**: intentionally create a cascade conflict and confirm the engine clamps $C.B. = Total$, sets $Sales = 0$, and logs the anomaly to `SystemError`.

#### 5. Dense Reactive Spreadsheet Grid & LocalStorage
- **Intuition:** Shop internet connections are unstable, and laptops lose power. We must auto-save their work locally so they never lose a typed count.
- **Verify:** Verify all columns map correctly (`Brand`, `Size`, `O.B.`, `Received`, `Total`, `C.B.`, `Sales`, `Rate`, `Amount`). Test `localStorage` draft auto-save (`wineshop_draft_{shopId}_{date}`) by typing numbers, refreshing the browser via DevTools, and confirming the draft is restored.

#### 6. Errors & Discrepancies Resolution Dashboard
- **Intuition:** When the Cascade Engine (Edge Case 4) clamps a conflicting stock number to prevent negative inventory, the cashier needs a visual alert and an easy way to navigate exactly to the broken row to fix it manually.
- **Verify:** Check the top navigation for the `Errors (N)` badge. Go to `/errors`, click a deep-link, and verify the UI automatically navigates to the conflicted sheet, scrolls the exact broken row into view, and pulses it with a red highlight.

#### 7. Multi-Invoice PDF Ingestion & Duplicate Hash Guard
- **Intuition:** Cashiers upload PDFs of delivery challans (invoices). In a rush, they might drag and drop the exact same PDF twice. The system must catch the duplicate binary to prevent double-accounting.
- **Verify:** Upload a valid `%PDF` file. Then, upload the exact same file again to the same sheet and verify it is rejected with HTTP 409 Conflict (`DUPLICATE_CHALLAN_PDF`) using server-side SHA-256 deduplication.

#### 8. Asynchronous Google Drive Sync & Transactional Outbox
- **Intuition:** Google Drive API has rate limits and latency. If Google goes down, the cashier must still be able to save their sheet instantly. The save should go to the local DB Outbox first, then sync to the cloud in the background.
- **Verify:** Confirm the **Transactional Outbox Pattern**: verify `SyncJob` records are enqueued atomically alongside database writes. Verify the background worker (`drive-sync-worker.ts`) handles Google Drive hierarchy provisioning and implements exponential backoff on HTTP 429/5xx errors.

---

### EXECUTION REQUIREMENTS:
1. Actively test the live UI at `http://localhost:3000` using `chrome-devtools-mcp`.
2. Actively inspect backend code files to ensure the logic matches the required edge cases.
3. If ANY of these 8 edge cases fail, break, or are missing, YOU MUST FIX THE CODE to enforce the described intuition.
4. Output a final, checklist-style "8 Edge Case Verification Report" detailing what you tested, what was broken, and how you fixed it.



