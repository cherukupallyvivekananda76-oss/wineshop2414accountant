// ==========================================
// API Route: /api/sheets/[id]/save
// Alternate POST Save Route
// Wine Shop Retail Ledger System
// ==========================================

import { PUT as handlePutSheet } from "../route.ts";

/**
 * POST /api/sheets/[id]/save
 * Aliases to the PUT /api/sheets/[id] save & cascade controller.
 */
export async function POST(
  request: Request,
  arg2?: any,
  arg3?: any
) {
  return handlePutSheet(request, arg2, arg3);
}
