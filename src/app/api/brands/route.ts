// ==========================================
// API Route: /api/brands
// Brand Catalog Management: List, Add Brand & No-Deletion Enforcement
// ==========================================

import {
  requireTenantContext,
  resolvePrismaClient,
  handleTenantError,
} from "../../../lib/tenant.ts";
import {
  VALID_SIZE_CODES,
  getDefaultPackMultiplier,
} from "../../../lib/constants.ts";

/**
 * GET /api/brands
 * Fetch all catalog brands for the authenticated tenant shop.
 * Strictly isolated by session-derived shopId.
 * Sorted by displayOrder ASC, name ASC.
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

    const brands = await db.brand.findMany({
      where: {
        shopId: tenant.shopId,
      },
      orderBy: [
        { displayOrder: "asc" },
        { name: "asc" },
      ],
    });

    return Response.json({
      brands,
      shop: {
        id: tenant.shop.id,
        name: tenant.shop.name,
        area: tenant.shop.area,
      },
    });
  } catch (error) {
    return handleTenantError(error);
  }
}

/**
 * POST /api/brands
 * Add a new brand SKU to the authenticated tenant shop's catalog.
 * Fields:
 * - name: string (required)
 * - size: "Q" | "P" | "N" | "D" | "L" | "" (Beer) (required, validated)
 * - packMultiplier: positive integer (optional, auto-mapped from size if omitted)
 * - aliases: string[] (optional)
 *
 * Invariants:
 * - Unique on (shopId, name, size) -> returns 409 Conflict if duplicate
 * - Pack multiplier auto-maps according to size code if omitted
 * - displayOrder automatically assigned sequentially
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

    const { name, size, packMultiplier, aliases } = body || {};

    // 1. Validate Brand Name
    if (!name || typeof name !== "string" || !name.trim()) {
      return Response.json(
        { error: "Brand name is required", code: "MISSING_BRAND_NAME" },
        { status: 400 }
      );
    }
    const trimmedName = name.trim();

    // 2. Validate Size Code
    // Allowed values: "Q", "P", "N", "D", "L", or "" (Beer)
    if (size === undefined || size === null) {
      return Response.json(
        {
          error: `Size code is required. Allowed size codes: "Q", "P", "N", "D", "L", or "" (blank for Beer).`,
          code: "MISSING_SIZE_CODE",
        },
        { status: 400 }
      );
    }

    const normalizedSize = typeof size === "string" ? size.trim().toUpperCase() : String(size).trim().toUpperCase();
    const isValidSize = (VALID_SIZE_CODES as readonly string[]).includes(normalizedSize);

    if (!isValidSize) {
      return Response.json(
        {
          error: `Invalid size code "${size}". Allowed size codes: "Q", "P", "N", "D", "L", or "" (blank for Beer).`,
          code: "INVALID_SIZE_CODE",
        },
        { status: 400 }
      );
    }

    // 3. Resolve Pack Multiplier (Auto-default or validated custom)
    let finalPackMultiplier: number;
    if (packMultiplier !== undefined && packMultiplier !== null && packMultiplier !== "") {
      const parsed = Number(packMultiplier);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        return Response.json(
          {
            error: "Pack multiplier must be a positive integer (bottles per case).",
            code: "INVALID_PACK_MULTIPLIER",
          },
          { status: 400 }
        );
      }
      finalPackMultiplier = parsed;
    } else {
      // Automatic default pack multiplier based on selected size code
      finalPackMultiplier = getDefaultPackMultiplier(normalizedSize);
    }

    // 4. Sanitize and Deduplicate Aliases array
    let rawAliasesList: any[] = [];
    if (Array.isArray(aliases)) {
      rawAliasesList = aliases;
    } else if (typeof aliases === "string") {
      rawAliasesList = aliases.split(",");
    }
    const cleanAliases: string[] = Array.from(
      new Set(
        rawAliasesList
          .map((a) => (typeof a === "string" ? a.trim() : String(a).trim()))
          .filter(Boolean)
      )
    );

    // 5. Unique constraint check on (shopId, name, size)
    const existing = await db.brand.findUnique({
      where: {
        shopId_name_size: {
          shopId: tenant.shopId,
          name: trimmedName,
          size: normalizedSize,
        },
      },
    });

    if (existing) {
      const sizeLabel = normalizedSize === "" ? "Beer (Blank)" : normalizedSize;
      return Response.json(
        {
          error: `Brand "${trimmedName}" with size variant "${sizeLabel}" already exists in your catalog.`,
          code: "DUPLICATE_BRAND_SKU",
        },
        { status: 409 }
      );
    }

    // 6. Sequential display order calculation
    const lastBrand = await db.brand.findFirst({
      where: { shopId: tenant.shopId },
      orderBy: { displayOrder: "desc" },
      select: { displayOrder: true },
    });
    const nextOrder = (lastBrand?.displayOrder ?? 0) + 1;

    // 7. Create Brand record (with P2002 race-condition protection)
    try {
      const brand = await db.brand.create({
        data: {
          shopId: tenant.shopId,
          name: trimmedName,
          size: normalizedSize,
          packMultiplier: finalPackMultiplier,
          aliases: cleanAliases,
          displayOrder: nextOrder,
        },
      });

      return Response.json({ brand }, { status: 201 });
    } catch (createErr: any) {
      if (createErr?.code === "P2002") {
        const sizeLabel = normalizedSize === "" ? "Beer (Blank)" : normalizedSize;
        return Response.json(
          {
            error: `Brand "${trimmedName}" with size variant "${sizeLabel}" already exists in your catalog.`,
            code: "DUPLICATE_BRAND_SKU",
          },
          { status: 409 }
        );
      }
      throw createErr;
    }
  } catch (error) {
    return handleTenantError(error);
  }
}

/**
 * DELETE /api/brands
 * Architectural Invariant: Enforce No-Deletion policy.
 * Catalog brands can be created and updated, but never hard-deleted.
 */
export async function DELETE() {
  return Response.json(
    {
      error: "Method Not Allowed: Catalog brands cannot be deleted under the system No-Deletion Policy.",
      code: "NO_DELETION_POLICY_ENFORCED",
    },
    {
      status: 405,
      headers: { Allow: "GET, POST" },
    }
  );
}
