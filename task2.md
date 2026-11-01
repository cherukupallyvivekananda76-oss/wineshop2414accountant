/agent mode=autonomous
/subagent-team enable=true

We are working in `C:\AI-Projects\wineshopaccount24`.

### AUTONOMY & SKILL DIRECTIVES
1. **Use Any & All Necessary Skills**: Freely invoke whatever skills, subagents, and MCP tools you need—including **Team Work Preview**, **Agents Orchestrator**, **Boost**, **Goal** (run-until-complete), **Browser (`chrome-devtools-mcp`)**, `debugging-and-error-recovery`, `nextjs-app-router-patterns`, and `test-driven-development`.
2. **Debug -> Plan -> Execute**: Do NOT guess or apply blind patches. First inspect the codebase, runtime logs, `.env`, and live browser behavior to identify exact root causes. Formulate a clear engineering plan, then execute and verify every fix autonomously without asking for permission.
3. **Zero Regressions**: Do NOT break any currently working features (reactive grid math, 0 default rates, cell focus UX, calendar picker, atomic cascades, error deep-linking, SHA-256 deduplication, or the existing automated test suite).

---

### OBSERVED PRODUCTION ISSUES TO DEBUG & RESOLVE

#### Issue 1: Cannot Log Out & Google Account Onboarding Flow Is Bypassed
- **Observed Behavior**: The UI stays stuck in a logged-in state. Clicking Sign Out sends `POST /api/auth/signout 200`, but the user remains logged in. Prisma logs during `GET /api/auth/session` show unconditional queries (`SELECT ... FROM "public"."Shop" WHERE 1=1 ORDER BY "createdAt" ASC LIMIT 1` and `SELECT ... FROM "public"."User" WHERE 1=1 ... LIMIT 1`). Because of this, signing out does not log the user out, and connecting a Google account never prompts first-time users for their **Shop Name** and **Place/Area**.
- **Expected Behavior**: Sign-out must genuinely terminate the session and return to an unauthenticated/sign-in state. When a user signs in with Google for the first time (no `Shop` linked to their account), the app must prompt for Shop Name and Place/Area, onboard the shop, and bind data strictly to that authenticated account.

#### Issue 2: Google Drive Folder Hierarchy & File Sync Not Working
- **Observed Behavior**: After connecting a Google account, no folders or files are created in Google Drive.
- **Expected Behavior**: Upon connecting Google and onboarding/saving, the system must automatically provision the Drive hierarchy and sync saved sheets and uploaded challan PDFs in this exact structure:
  ```text
  WineShopStock/
  ├── Generated/
  │   └── [YYYY]/
  │       └── [MM]/
  │           └── [YYYY-MM-DD]_Sheet.json
  └── Invoices/
      └── [YYYY]/
          └── [MM]/
              └── [YYYY-MM-DD]_[FileName].pdf

Debug why OAuth scopes/tokens, folder provisioning, or the SyncJob background sync trigger are failing to create these folders and upload files to Google Drive.


Issue 3: Webpack Runtime 500 Crash on Invoices API
Observed Behavior: Server logs show:
TypeError: __webpack_require__.C is not a function at .next\server\app\api\sheets\[id]\invoices\route.js resulting in GET /api/sheets/[id]/invoices 500.

Expected Behavior: Clean server compilation and 200 OK responses on all invoice routes without Webpack module/runtime corruption.

Issue 4: Port Collision (3000 vs 3001) & Severe 5-Second API Latency
Observed Behavior: next dev logs Port 3000 is in use, trying 3001 instead (breaking OAuth callbacks tied to port 3000), and GET /api/auth/session, GET /api/errors, and POST /api/sheets/generate take 4,000ms–5,600ms per request.

Expected Behavior: Clean execution on http://localhost:3000 and fast sub-second local API/session responses.

DEFINITION OF DONE
Investigate all 4 issues, write out your root-cause diagnosis and execution plan, and implement the fixes.

Verify tsc --noEmit (0 errors) and npm test (100% passing).

Verify live on http://localhost:3000 via chrome-devtools-mcp that sign-out, Google sign-in, first-time shop onboarding, Drive sync pipeline/outbox execution, invoice loading, and fast page responses all work cleanly with zero console or 500 errors.