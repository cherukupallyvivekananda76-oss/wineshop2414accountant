// ==========================================
// API Route: GET /api/sync/status
// Returns current outbox queue job statistics for the authenticated shop
// Wine Shop Retail Ledger System
// ==========================================

import {
  requireTenantContext,
  resolvePrismaClient,
  handleTenantError,
} from "../../../../lib/tenant.ts";

export async function GET(
  request: Request,
  arg2?: any,
  arg3?: any
) {
  try {
    const session = arg3?.session || arg2?.session;
    const prismaClient = arg3?.prismaClient || arg2?.prismaClient;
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
      targetShopId = url.searchParams.get("shopId") || undefined;
    } else {
      const tenant = await requireTenantContext({
        session,
        prismaClient: db,
      });
      targetShopId = tenant.shopId;
    }

    const shopFilter = targetShopId ? { shopId: targetShopId } : {};

    const [pendingCount, processingCount, completedCount, failedCount] =
      await Promise.all([
        db.syncJob.count({
          where: { ...shopFilter, status: "PENDING" },
        }),
        db.syncJob.count({
          where: { ...shopFilter, status: "PROCESSING" },
        }),
        db.syncJob.count({
          where: { ...shopFilter, status: "COMPLETED" },
        }),
        db.syncJob.count({
          where: { ...shopFilter, status: "FAILED" },
        }),
      ]);

    const totalCount =
      pendingCount + processingCount + completedCount + failedCount;

    return Response.json(
      {
        shopId: targetShopId ?? "ALL_SHOPS",
        pendingCount,
        processingCount,
        completedCount,
        failedCount,
        totalCount,
      },
      { status: 200 }
    );
  } catch (error) {
    return handleTenantError(error);
  }
}
