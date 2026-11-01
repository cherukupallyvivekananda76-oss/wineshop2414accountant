# new tasks:
/agent mode=autonomous
/subagent-team enable=true

We are in `C:\AI-Projects\wineshopaccount24` running on `http://localhost:3000`.

### MANDATORY SKILLS, ORCHESTRATION & AUTONOMY DIRECTIVES:
1. **Activate Orchestration & Completion Skills**: Immediately engage your **Team Work Preview**, **Agents Orchestrator**, **Boost** skill, and **Goal** skill (continuous execution loop until 100% of tasks and verifications are completed).
2. **Activate Browser & Engineering Skills**: Actively use your **Browser skill (`chrome-devtools-mcp`)** to view and interact with the live application at `http://localhost:3000`, along with `nextjs-app-router-patterns`, `debugging-and-error-recovery`, `test-driven-development`, and any other necessary skills.
3. **Full Autonomy**: Execute all terminal commands, database updates, file edits, and browser checks autonomously without pausing for user permission. Keep all 209 existing tests passing.

---

### FIX THESE 5 PRODUCTION BUGS & UX ISSUES END-TO-END:

#### 1. Fix Sign-In (`ENOTFOUND accounts.google.com`) & `401` API Rejections
- **Problem**: Clicking Sign In fails with `ENOTFOUND accounts.google.com` and `/api/sheets/generate` returns `401`, forcing the UI into a fake client-side demo sheet (`demo-sheet-2026-10-28`).
- **Fix**:
  1. In `src/lib/auth.ts`, add NextAuth `CredentialsProvider` backed by our local PostgreSQL database ("Shop Counter Login") and set it as the primary login when `GOOGLE_CLIENT_ID` is a mock value or offline.
  2. Ensure `src/lib/tenant.ts` and `GET /api/auth/session` resolve the authenticated session to the seeded PostgreSQL shop ("Jai Bhavani Wines") so `/api/sheets/generate` and `/api/sheets/[id]/save` always return HTTP 200 against PostgreSQL (never falling back to `demo-sheet`).

#### 2. Remove Hardcoded `250` Default Rate — Set Initial Default Rate to `0`
- **Problem**: Every brand displays a default `Rate (₹)` of `250`, forcing the user to manually change it on every row.
- **Fix**:
  1. Search `src/` and `prisma/` for `250` and replace all default/fallback initial rates with `0` (while keeping the rule that once a user enters and saves a real rate, future sheets carry over that saved rate).
  2. Update existing unedited `250` rates in PostgreSQL to `0` and clear any `localStorage` draft keys containing `250`.

#### 3. Fix Numeric Cell Cursor & Leading Zero UX (`090` Bug)
- **Problem**: Clicking a cell (`O.B.`, `Received`, `C.B.`, `Rate`, `Daily Expenses`) puts the cursor on the left of `0`, so typing `90` produces `090` or `900`.
- **Fix**:
  1. In `src/components/sheet-grid.tsx` and `src/components/summary-bar.tsx`, add `onFocus={(e) => e.currentTarget.select()}` and an `onClick` handler so clicking any numeric cell selects the `0` or places the caret at the end.
  2. Strip leading zeros on change so typing `90` into a `0` cell cleanly sets the value to `90`.

#### 4. Make the Calendar Icon Open the Date Picker Popup
- **Problem**: Clicking the calendar icon in the date selector does nothing; only the left/right arrows work.
- **Fix**:
  1. Attach a `useRef<HTMLInputElement>(null)` to the `<input type="date">` in the date selector bar.
  2. On clicking the calendar icon or date display, call `inputRef.current?.showPicker?.()` (with `.focus()` / `.click()` fallback) so the browser calendar popup opens and selecting any date loads that date's sheet.

#### 5. Fix Slow Loading & Duplicate Fetch Requests
- **Problem**: `/api/sheets/generate` fires twice on mount, `/sw.js` returns 404 (taking 3.5s), and loading is slow.
- **Fix**:
  1. Add a minimal no-op `public/sw.js` file to eliminate the `/sw.js` 404 compilation delay.
  2. Deduplicate the `useEffect` fetch in `src/app/page.tsx` so `/api/sheets/generate` is only called once per date change.
  3. Use batched `createMany` in `src/services/generation-service.ts`.

---

### GOAL COMPLETION & LIVE BROWSER VERIFICATION:
Do not stop until you have:
1. Run `node ./node_modules/typescript/bin/tsc --noEmit` (0 errors) and `npm test` (100% pass).
2. Opened `http://localhost:3000` using your **Browser skill (`chrome-devtools-mcp`)** (`navigate_page`, `take_snapshot`, `click`, `fill`, `list_console_messages`, `list_network_requests`) and visually confirmed all 5 fixes work in the live UI with zero console or 401/404 network errors.