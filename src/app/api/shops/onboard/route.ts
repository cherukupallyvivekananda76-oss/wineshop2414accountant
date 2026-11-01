// ==========================================
// API Route: POST /api/shops/onboard
// First-Time Shop Onboarding & Catalog Seeding
// ==========================================

import {
  getAuthenticatedUser,
  resolvePrismaClient,
  handleTenantError,
  TenantError,
} from "../../../../lib/tenant.ts";
import { seedBrandsForShop } from "../../../../../prisma/seed.ts";

export async function POST(
  request: Request,
  context?: { session?: any; prismaClient?: any }
) {
  try {
    const user = await getAuthenticatedUser({ session: context?.session });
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

    const { name, area, licenseNumber, phone } = body || {};

    if (!name || typeof name !== "string" || !name.trim()) {
      return Response.json(
        { error: "Shop name is required", code: "MISSING_SHOP_NAME" },
        { status: 400 }
      );
    }

    if (!area || typeof area !== "string" || !area.trim()) {
      return Response.json(
        { error: "Shop area / counter location is required", code: "MISSING_SHOP_AREA" },
        { status: 400 }
      );
    }

    const ownerGoogleId = user.googleSub || user.id;
    if (!ownerGoogleId) {
      throw new TenantError(
        "Cannot resolve owner identifier from session credentials",
        400,
        "INVALID_OWNER_ID"
      );
    }

    // In live mode, ensure the User record exists in PostgreSQL before linking Shop.userId
    let resolvedUserId = user.id || null;
    if (!context?.prismaClient && resolvedUserId && typeof db.user?.upsert === "function") {
      try {
        const normalizedEmail = user.email?.trim().toLowerCase() || null;
        const existingByEmail = normalizedEmail
          ? await db.user.findUnique({ where: { email: normalizedEmail } })
          : null;

        if (existingByEmail) {
          resolvedUserId = existingByEmail.id;
        } else {
          const upserted = await db.user.upsert({
            where: { id: resolvedUserId },
            update: {
              name: user.name || undefined,
              email: normalizedEmail || undefined,
              googleSub: ownerGoogleId,
            },
            create: {
              id: resolvedUserId,
              email: normalizedEmail,
              name: user.name || "Counter Operator",
              googleSub: ownerGoogleId,
            },
          });
          resolvedUserId = upserted.id;
        }
      } catch {
        // Ignore in isolated mock DB environments
      }
    }

    // Check if a shop already exists for this owner
    const existingShop = await db.shop.findFirst({
      where: {
        OR: [
          { ownerGoogleId },
          ...(resolvedUserId ? [{ userId: resolvedUserId }] : []),
        ],
      },
    });

    if (existingShop) {
      return Response.json(
        {
          error: `A shop ("${existingShop.name}") is already registered for this account.`,
          code: "SHOP_ALREADY_EXISTS",
          shop: existingShop,
        },
        { status: 409 }
      );
    }

    // 1. Create the new Shop record
    let shop: any;
    try {
      const createData: Record<string, any> = {
        name: name.trim(),
        area: area.trim(),
        ownerGoogleId,
        userId: resolvedUserId,
      };
      if (typeof licenseNumber === "string" && licenseNumber.trim()) {
        createData.licenseNumber = licenseNumber.trim();
      }
      if (typeof phone === "string" && phone.trim()) {
        createData.phone = phone.trim();
      }

      shop = await db.shop.create({
        data: createData,
      });
    } catch (createErr: any) {
      if (createErr?.code === "P2002") {
        return Response.json(
          {
            error: "A shop is already registered for this account.",
            code: "SHOP_ALREADY_EXISTS",
          },
          { status: 409 }
        );
      }
      throw createErr;
    }

    // 2. Automatically populate the 38 canonical retail brands & 89 SKUs
    let seededBrandsCount = 0;
    try {
      seededBrandsCount = await seedBrandsForShop(shop.id, db);
    } catch (seedErr) {
      // Clean up orphaned empty shop if seeding fails
      try {
        if (db.shop?.delete) {
          await db.shop.delete({ where: { id: shop.id } });
        }
      } catch {
        // Ignore secondary deletion error
      }
      throw seedErr;
    }

    // In live mode (not unit test mock DB), proactively provision Google Drive folders
    // (WineShopStock/Generated and WineShopStock/Invoices) in the background
    if (!context?.prismaClient) {
      void (async () => {
        try {
          const { driveClient } = await import("../../../../lib/drive/drive-client.ts");
          const { processSyncJobs } = await import("../../../../workers/drive-sync-worker.ts");
          await driveClient.provisionHierarchy(shop, db);
          await processSyncJobs({ shopId: shop.id, prismaClient: db });
        } catch {
          // Non-blocking: SyncJob worker will retry on next sheet save or invoice upload
        }
      })();
    }

    return Response.json(
      {
        success: true,
        shop,
        seededBrands: seededBrandsCount,
        message: `Shop "${shop.name}" successfully onboarded with ${seededBrandsCount} catalog SKUs initialized.`,
      },
      { status: 201 }
    );
  } catch (error) {
    return handleTenantError(error);
  }
}
