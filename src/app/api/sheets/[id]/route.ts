// ==========================================
// API Route: /api/sheets/[id]
// Save Daily Sheet & Forward Cascade Controller
// Wine Shop Retail Ledger System
// ==========================================

import {
  requireTenantContext,
  resolvePrismaClient,
  handleTenantError,
} from "../../../../lib/tenant.ts";
import { cascadeService } from "../../../../services/cascade-service.ts";

/**
 * PUT /api/sheets/[id]
 * Saves target sheet counts with optimistic concurrency control and triggers
 * atomic multi-day forward cascades across subsequent dates.
 *
 * Request Body:
 * {
 *   "version": number,
 *   "items": LineItemInput[],
 *   "expenses"?: number,
 *   "status"?: string
 * }
 *
 * Responses:
 * - 200 OK: { success: true, sheet, cascadedCount, errorsLogged }
 * - 400 Bad Request: missing version, malformed items, or invalid physical counts
 * - 401 Unauthorized: unauthenticated session
 * - 403 Forbidden: sheet belongs to another tenant shop
 * - 404 Not Found: sheetId does not exist
 * - 409 Conflict: version mismatch ("CONCURRENCY_CONFLICT")
 */
export async function PUT(
  request: Request,
  arg2?: any,
  arg3?: any
) {
  try {
    let sheetId = "";
    if (arg2?.params) {
      const p = await Promise.resolve(arg2.params);
      sheetId = p?.id;
    } else if (arg2?.id) {
      sheetId = arg2.id;
    }

    if (!sheetId) {
      const url = new URL(request.url);
      const parts = url.pathname.split("/").filter(Boolean);
      const lastPart = parts[parts.length - 1];
      if (lastPart && lastPart !== "sheets") {
        sheetId = lastPart;
      }
    }

    if (!sheetId) {
      return Response.json(
        { error: "Sheet ID is required in URL path", code: "INVALID_SHEET_ID" },
        { status: 400 }
      );
    }

    const session = arg3?.session || arg2?.session;
    const prismaClient = arg3?.prismaClient || arg2?.prismaClient;

    const tenant = await requireTenantContext({
      session,
      prismaClient,
    });
    const db = await resolvePrismaClient(prismaClient);

    let body: any;
    try {
      body = await request.json();
    } catch {
      return Response.json(
        { error: "Invalid JSON request body", code: "BAD_REQUEST" },
        { status: 400 }
      );
    }

    const { version, items, expenses, status } = body || {};

    if (typeof version !== "number") {
      return Response.json(
        {
          error: "Numeric version is required for optimistic concurrency control",
          code: "INVALID_VERSION",
        },
        { status: 400 }
      );
    }

    if (!Array.isArray(items)) {
      return Response.json(
        { error: "items array is required", code: "INVALID_ITEMS" },
        { status: 400 }
      );
    }

    const result = await cascadeService.saveAndCascadeSheet({
      shopId: tenant.shopId,
      sheetId,
      version,
      items,
      expenses,
      status,
      prismaClient: db,
    });

    // In live mode, trigger background Google Drive outbox sync immediately
    if (!prismaClient) {
      void (async () => {
        try {
          const { processSyncJobs } = await import("../../../../workers/drive-sync-worker.ts");
          await processSyncJobs({ shopId: tenant.shopId, prismaClient: db });
        } catch {
          // Non-blocking background sync
        }
      })();
    }

    return Response.json(
      {
        success: true,
        sheet: result.sheet,
        cascadedCount: result.cascadedCount,
        errorsLogged: result.errorsLogged,
      },
      { status: 200 }
    );
  } catch (error) {
    return handleTenantError(error);
  }
}

/**
 * GET /api/sheets/[id]
 * Retrieves a single daily sheet by its primary ID.
 */
export async function GET(
  request: Request,
  arg2?: any,
  arg3?: any
) {
  try {
    let sheetId = "";
    if (arg2?.params) {
      const p = await Promise.resolve(arg2.params);
      sheetId = p?.id;
    } else if (arg2?.id) {
      sheetId = arg2.id;
    }

    if (!sheetId) {
      const url = new URL(request.url);
      const parts = url.pathname.split("/").filter(Boolean);
      const lastPart = parts[parts.length - 1];
      if (lastPart && lastPart !== "sheets") {
        sheetId = lastPart;
      }
    }

    const session = arg3?.session || arg2?.session;
    const prismaClient = arg3?.prismaClient || arg2?.prismaClient;

    const tenant = await requireTenantContext({
      session,
      prismaClient,
    });
    const db = await resolvePrismaClient(prismaClient);

    const sheet = await db.dailySheet.findUnique({
      where: { id: sheetId },
      include: { items: true },
    });

    if (!sheet) {
      return Response.json(
        { error: `Daily sheet "${sheetId}" not found.`, code: "SHEET_NOT_FOUND" },
        { status: 404 }
      );
    }

    if (sheet.shopId !== tenant.shopId) {
      return Response.json(
        {
          error: "Forbidden: Access denied to other tenant sheet.",
          code: "FORBIDDEN_CROSS_TENANT",
        },
        { status: 403 }
      );
    }

    return Response.json({ sheet }, { status: 200 });
  } catch (error) {
    return handleTenantError(error);
  }
}
