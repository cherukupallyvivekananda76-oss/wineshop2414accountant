/agent mode=autonomous
/subagent-team enable=true

We are running the Wine Shop Retail Ledger System at `C:\AI-Projects\wineshopaccount24`. We are officially ripping out NextAuth and migrating the authentication system to Supabase.

### MANDATORY SKILLS & AUTONOMY DIRECTIVES:
1. **Activate Orchestration Skills**: Engage your **Team Work Preview**, **Agents Orchestrator**, **Boost** skill, and **Goal** skill to execute this entire migration in a continuous loop until complete.
2. **Activate Browser & Code Skills**: Use your **Browser skill (`chrome-devtools-mcp`)** to test the new auth flows at `http://localhost:3000`, alongside `nextjs-app-router-patterns`. Use any other MCPs required for Supabase integration.
3. **Full Autonomy**: Execute all terminal commands (`npm install`, `npx prisma`), file edits, and browser tests autonomously. Do not break the core math engine or grid functionality.

---

### SUPABASE MIGRATION & BUG FIX EXECUTION PLAN:

#### 1. Rip Out NextAuth & Install Supabase
- Uninstall `next-auth` and remove `src/lib/auth.ts` and `src/app/api/auth/[...nextauth]`.
- Remove the NextAuth-specific models (`Account`, `Session`, `VerificationToken`) from `prisma/schema.prisma` to clear the `refresh_token_expires_in` Prisma errors, but KEEP the `User` and `Shop` models. Run `npx prisma db push`.
- Install `@supabase/supabase-js` and `@supabase/ssr`.
- Set up the standard Next.js Supabase utility files (middleware, server client, browser client).

#### 2. Build the Supabase Login & Onboarding Flow
- Create a dedicated `/login` page with Supabase Auth UI (or custom email/Google login buttons).
- Protect all other routes using Next.js `middleware.ts` to redirect unauthenticated users to `/login`.
- **First-Time Onboarding**: When a user logs in, `src/lib/tenant.ts` must check if a `Shop` exists for their Supabase `user.id` (or email). If not, redirect them to a `/onboarding` page to collect:
  - Shop Name
  - Shop Location / Area
  - License Number
  - Phone Number
- Upon onboarding submission, create the `Shop` record, seed the 38 brands/89 SKUs, and provision the Google Drive `WineShopStock` hierarchy.

#### 3. Fix Excessive API Polling & Webpack Crashes
- **Polling Fix**: Inspect the client components (like `navbar.tsx` or `errors/page.tsx`) that are firing dozens of rapid `GET /api/errors?status=unresolved` and `GET /api/sheets/[id]/invoices` requests. Deduplicate these using `SWR`, `React Query`, or simple `useEffect` cleanup/debounce logic.
- **Port/Cache Cleanup**: Clear the `.next` folder to eliminate the `TypeError: __webpack_require__.C is not a function` 500 error on the invoices route, and ensure the dev server starts cleanly on port 3000.

---

### VERIFICATION:
1. Run `tsc --noEmit` and `npm test` to ensure the migration did not break the core ledger tests.
2. Use `chrome-devtools-mcp` to navigate to `http://localhost:3000`. Verify that you are redirected to `/login`, can authenticate via Supabase, complete the Shop Onboarding flow, and load the main ledger grid without API spam or 500 errors.



so make sure that you will not break other features while fixing this issue..