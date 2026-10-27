// ==========================================
// API Route: /api/sheets/generate
// Idempotent Sheet Generation with Sequential Rollover
// Wine Shop Retail Ledger System
// ==========================================

import {
  requireTenantContext,
  resolvePrismaClient,
  handleTenantError,
} from "../../../../lib/tenant.ts";
import {
  generationService,
  GenerationError,
} from "../../../../services/generation-service.ts";
import { isValidISODate } from "../../../../lib/date.ts";

/**
 * POST /api/sheets/generate
 * Generates or retrieves an existing daily sheet for the authenticated tenant shop.
 *
 * Request Body:
 * { "sheetDate": "YYYY-MM-DD" }
 *
 * Invariants:
 * - Timezone Drift Immunity: validates sheetDate is strictly ISO literal "YYYY-MM-DD".
 * - Tenant Isolation: derives shopId from session, preventing cross-tenant access.
 * - Strict Idempotency: returns existing sheet if already created without wiping cashier counts.
 * - Dynamic Catalog Sync: automatically adds newly created catalog brands to active draft sheets.
 * - Dry-day Sequential Rollover: carries forward prior C.B. into O.B. and pre-fills prior rates.
 */
export async function POST(
  request: Request,
  context?: { session?: any; prismaClient?: any }
) {
  try {
    const tenant = await requireTenantContext({
      session: context?.session,
      prismaClient: context?.prismaClient,
    });
    const db = await resolvePrismaClient(context?.prismaClient);

    let body: any;
    try {
      body = await request.json();
    } catch {
      return Response.json(
        { error: "Invalid JSON request body", code: "BAD_REQUEST" },
        { status: 400 }
      );
    }

    const { sheetDate } = body || {};

    if (!sheetDate || typeof sheetDate !== "string" || !isValidISODate(sheetDate)) {
      return Response.json(
        {
          error: `Valid sheetDate in ISO format "YYYY-MM-DD" is required (received: "${sheetDate}").`,
          code: "INVALID_DATE_FORMAT",
        },
        { status: 400 }
      );
    }

    const result = await generationService.generateOrGetSheet({
      shopId: tenant.shopId,
      sheetDate,
      prismaClient: db,
    });

    return Response.json(
      {
        sheet: result.sheet,
        isNew: result.isNew,
      },
      { status: 200 }
    );
  } catch (error) {
    return handleTenantError(error);
  }
}
