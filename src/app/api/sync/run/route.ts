// ==========================================
// API Route: POST /api/sync/run
// Triggers an asynchronous Google Drive sync worker pass
// Supports authenticated shop tenant execution or authorized cron trigger
// Wine Shop Retail Ledger System
// ==========================================

import {
  requireTenantContext,
  resolvePrismaClient,
  handleTenantError,
} from "../../../../lib/tenant.ts";
import { processSyncJobs } from "../../../../workers/drive-sync-worker.ts";

export async function POST(
  request: Request,
  arg2?: any,
  arg3?: any
) {
  try {
    const session = arg3?.session || arg2?.session;
    const prismaClient = arg3?.prismaClient || arg2?.prismaClient;
    const driveClient = arg3?.driveClient || arg2?.driveClient;
    const db = await resolvePrismaClient(prismaClient);

    const url = new URL(request.url);
    const cronSecretHeader = request.headers.get("x-cron-secret") || "";
    const authHeader = request.headers.get("authorization") || "";
    const expectedCronSecret = process.env.CRON_SECRET;

    const isCronAuthorized = Boolean(
      expectedCronSecret &&
        (cronSecretHeader === expectedCronSecret ||
          authHeader === `Bearer ${expectedCronSecret}`)
    );

    let targetShopId: string | undefined = undefined;

    if (isCronAuthorized) {
      // Cron runner may specify a specific shopId or process across all shops
      const paramShopId = url.searchParams.get("shopId");
      if (paramShopId) {
        targetShopId = paramShopId;
      }
    } else {
      // Regular user execution requires verified tenant context
      const tenant = await requireTenantContext({
        session,
        prismaClient: db,
      });
      targetShopId = tenant.shopId;
    }

    // Optional limit query parameter or JSON body
    let limit = 50;
    const limitParam = url.searchParams.get("limit");
    if (limitParam) {
      const parsedLimit = parseInt(limitParam, 10);
      if (!isNaN(parsedLimit) && parsedLimit > 0) limit = parsedLimit;
    } else if (request.headers.get("content-type")?.includes("application/json")) {
      try {
        const body = await request.clone().json();
        if (typeof body?.limit === "number" && body.limit > 0) {
          limit = body.limit;
        }
      } catch {}
    }

    const summary = await processSyncJobs({
      shopId: targetShopId,
      limit,
      prismaClient: db,
      driveClient,
    });

    return Response.json(
      {
        success: true,
        shopId: targetShopId ?? "ALL_SHOPS",
        ...summary,
      },
      { status: 200 }
    );
  } catch (error) {
    return handleTenantError(error);
  }
}
