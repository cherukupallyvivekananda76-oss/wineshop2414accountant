// ==========================================
// API Route: GET /api/shops/current
// Check active shop status & onboarding requirement
// ==========================================

import {
  resolveSession,
  resolvePrismaClient,
  handleTenantError,
} from "../../../../lib/tenant.ts";

export async function GET(
  request: Request,
  context?: { session?: any; prismaClient?: any }
) {
  try {
    const session = await resolveSession(context?.session);

    if (!session?.user) {
      return Response.json(
        { authenticated: false, shop: null, needsOnboarding: false },
        { status: 401 }
      );
    }

    const user = session.user;
    const googleSub = user.googleSub;
    const userId = user.id;
    const sessionShopId = user.shopId;

    const db = await resolvePrismaClient(context?.prismaClient);

    const ownerConditions: Array<Record<string, any>> = [];
    if (googleSub) ownerConditions.push({ ownerGoogleId: googleSub });
    if (userId) ownerConditions.push({ userId });

    let shop: any = null;
    if (ownerConditions.length > 0) {
      if (sessionShopId) {
        shop = await db.shop.findFirst({
          where: {
            id: sessionShopId,
            OR: ownerConditions,
          },
          select: {
            id: true,
            name: true,
            area: true,
            ownerGoogleId: true,
            createdAt: true,
          },
        });
      }

      if (!shop) {
        shop = await db.shop.findFirst({
          where: { OR: ownerConditions },
          select: {
            id: true,
            name: true,
            area: true,
            ownerGoogleId: true,
            createdAt: true,
          },
        });
      }
    }

    if (!shop && user.email && typeof db.user?.findUnique === "function") {
      try {
        const dbUser = await db.user.findUnique({
          where: { email: user.email },
        });
        if (dbUser?.id) {
          shop = await db.shop.findFirst({
            where: {
              OR: [{ userId: dbUser.id }, { ownerGoogleId: dbUser.id }],
            },
            select: {
              id: true,
              name: true,
              area: true,
              ownerGoogleId: true,
              createdAt: true,
            },
          });
        }
      } catch {
        // Ignore in mock DBs
      }
    }

    return Response.json({
      authenticated: true,
      shop: shop ?? null,
      needsOnboarding: !shop,
    });
  } catch (error) {
    return handleTenantError(error);
  }
}
