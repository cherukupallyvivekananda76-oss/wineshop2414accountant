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

    const { name, area } = body || {};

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

    // Check if a shop already exists for this owner
    const existingShop = await db.shop.findFirst({
      where: {
        OR: [
          { ownerGoogleId },
          ...(user.id ? [{ userId: user.id }] : []),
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
      shop = await db.shop.create({
        data: {
          name: name.trim(),
          area: area.trim(),
          ownerGoogleId,
          userId: user.id || null,
        },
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
