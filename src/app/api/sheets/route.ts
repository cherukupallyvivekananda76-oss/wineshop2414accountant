// ==========================================
// API Route: /api/sheets
// List Recent Sheets or Retrieve Sheet by Date with Dynamic Catalog Sync
// Wine Shop Retail Ledger System
// ==========================================

import {
  requireTenantContext,
  resolvePrismaClient,
  handleTenantError,
} from "../../../lib/tenant.ts";
import { generationService } from "../../../services/generation-service.ts";
import { isValidISODate } from "../../../lib/date.ts";

/**
 * GET /api/sheets
 * Supports:
 * - ?date=YYYY-MM-DD : retrieves an existing sheet for a date (triggering dynamic catalog sync if DRAFT/GENERATED)
 * - (no date param) : lists recent sheets for the authenticated tenant shop
 */
export async function GET(
  request: Request,
  context?: { session?: any; prismaClient?: any }
) {
  try {
    const tenant = await requireTenantContext({
      session: context?.session,
      prismaClient: context?.prismaClient,
    });
    const db = await resolvePrismaClient(context?.prismaClient);

    const url = new URL(request.url);
    const dateParam = url.searchParams.get("date");

    if (dateParam !== null) {
      if (!isValidISODate(dateParam)) {
        return Response.json(
          {
            error: `Invalid date format "${dateParam}". Expected ISO literal "YYYY-MM-DD".`,
            code: "INVALID_DATE_FORMAT",
          },
          { status: 400 }
        );
      }

      const sheet = await generationService.getSheetByDate({
        shopId: tenant.shopId,
        sheetDate: dateParam,
        prismaClient: db,
      });

      if (!sheet) {
        return Response.json(
          {
            error: `Daily sheet not found for date "${dateParam}".`,
            code: "SHEET_NOT_FOUND",
          },
          { status: 404 }
        );
      }

      return Response.json({ sheet }, { status: 200 });
    }

    // List recent sheets for this shop with optional pagination
    const limitParam = url.searchParams.get("limit");
    let take: number | undefined = undefined;
    if (limitParam !== null) {
      const parsed = parseInt(limitParam, 10);
      if (!isNaN(parsed) && parsed > 0) {
        take = Math.min(parsed, 100);
      }
    }

    const sheets = await db.dailySheet.findMany({
      where: {
        shopId: tenant.shopId,
      },
      orderBy: {
        sheetDate: "desc",
      },
      ...(take ? { take } : {}),
      include: {
        items: true,
      },
    });

    return Response.json({ sheets }, { status: 200 });
  } catch (error) {
    return handleTenantError(error);
  }
}

/**
 * PUT /api/sheets
 * Supports saving sheets when sheetId is provided in body or query param.
 */
export async function PUT(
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

    const url = new URL(request.url);
    const sheetId = body?.id || body?.sheetId || url.searchParams.get("id");

    if (!sheetId || typeof sheetId !== "string") {
      return Response.json(
        { error: "sheetId is required to save a sheet", code: "INVALID_SHEET_ID" },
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

    const { cascadeService } = await import("../../../services/cascade-service.ts");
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
    if (!context?.prismaClient) {
      void (async () => {
        try {
          const { processSyncJobs } = await import("../../../workers/drive-sync-worker.ts");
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

