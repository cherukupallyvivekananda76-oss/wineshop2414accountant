// ==========================================
// Generation Service: Modular Rollover & Idempotent Sheet Generation
// Wine Shop Retail Ledger System
// ==========================================

import { isValidISODate } from "../lib/date.ts";
import { parseSafe, roundCurrency } from "../lib/math.ts";
import { resolvePrismaClient, TenantError } from "../lib/tenant.ts";

export class GenerationError extends TenantError {
  constructor(message: string, statusCode = 400, code = "GENERATION_ERROR") {
    super(message, statusCode, code);
    this.name = "GenerationError";
  }
}

export interface GenerateSheetOptions {
  shopId: string;
  sheetDate: string;
  prismaClient?: any;
}

export interface GetSheetOptions {
  shopId: string;
  sheetDate: string;
  prismaClient?: any;
}

export interface GenerationResult {
  sheet: any;
  isNew: boolean;
}

/**
 * Validates that a date string is strictly in ISO YYYY-MM-DD literal format.
 * Prevents timezone drift and corruption from midnight Date conversions.
 */
export function validateISODate(dateStr: string): void {
  if (!dateStr || typeof dateStr !== "string" || !isValidISODate(dateStr)) {
    throw new GenerationError(
      `Invalid date format "${dateStr}". Expected ISO literal "YYYY-MM-DD" (e.g. "2026-01-25").`,
      400,
      "INVALID_DATE_FORMAT"
    );
  }
}

/**
 * Dynamic Catalog Synchronization:
 * When opening/fetching an existing sheet in DRAFT or GENERATED status,
 * checks active catalog brands for the shop against `sheet.items`.
 * If any brand is missing (e.g., added mid-day via Brand Catalog tab),
 * dynamically creates and persists the missing SheetItem row with:
 * O.B.=0, Received=0, Total=0, C.B.=0, Sales=0, Rate=0, Amount=0.
 *
 * Ensures sheet.items are returned sorted by catalog display order across all sheet statuses.
 */
export async function syncCatalogItems(
  sheet: any,
  shopId: string,
  db: any
): Promise<any> {
  if (!sheet) return sheet;

  if (!shopId || typeof shopId !== "string" || !shopId.trim()) {
    throw new GenerationError("Valid shopId is required.", 400, "INVALID_SHOP_ID");
  }

  // 1. Ensure sheet.items is populated from DB if not already preloaded
  if (!sheet.items) {
    sheet.items = await db.sheetItem.findMany({
      where: { sheetId: sheet.id },
    });
  }

  // 2. Fetch catalog brands for display ordering and missing item check
  const catalogBrands = await db.brand.findMany({
    where: { shopId },
    orderBy: [
      { displayOrder: "asc" },
      { name: "asc" },
    ],
  });

  const status = sheet.status ? String(sheet.status).toUpperCase() : "";
  const isEditable = status === "DRAFT" || status === "GENERATED";

  // 3. Only synchronize missing items on active DRAFT or GENERATED sheets
  if (isEditable && catalogBrands && catalogBrands.length > 0) {
    const existingBrandIds = new Set(sheet.items.map((it: any) => it.brandId));
    const missingBrands = catalogBrands.filter(
      (b: any) => !existingBrandIds.has(b.id)
    );

    if (missingBrands.length > 0) {
      const newItems: any[] = [];
      for (const b of missingBrands) {
        try {
          const createdItem = await db.sheetItem.create({
            data: {
              sheetId: sheet.id,
              brandId: b.id,
              brandName: b.name,
              size: b.size ?? "",
              obStock: 0,
              received: 0,
              totalStock: 0,
              cbStock: 0,
              sales: 0,
              rate: 0,
              amount: 0,
            },
          });
          newItems.push(createdItem);
        } catch (itemErr: any) {
          // Gracefully recover if concurrent request inserted this item in parallel
          if (
            itemErr?.code === "P2002" ||
            itemErr?.message?.includes("Unique constraint")
          ) {
            const existingItem = await db.sheetItem.findFirst({
              where: {
                sheetId: sheet.id,
                brandId: b.id,
              },
            });
            if (existingItem) {
              newItems.push(existingItem);
            }
          } else {
            throw itemErr;
          }
        }
      }
      sheet.items = [...sheet.items, ...newItems];
    }
  }

  // 4. Preserve catalog display ordering in sheet.items (applies to all sheets)
  if (catalogBrands && catalogBrands.length > 0 && sheet.items) {
    const brandOrderMap = new Map<string, number>();
    catalogBrands.forEach((b: any, idx: number) => {
      brandOrderMap.set(b.id, idx);
    });

    sheet.items.sort((a: any, b: any) => {
      const orderA = brandOrderMap.has(a.brandId)
        ? brandOrderMap.get(a.brandId)!
        : 999999;
      const orderB = brandOrderMap.has(b.brandId)
        ? brandOrderMap.get(b.brandId)!
        : 999999;
      if (orderA !== orderB) return orderA - orderB;
      const nameCompare = (a.brandName || "").localeCompare(b.brandName || "");
      if (nameCompare !== 0) return nameCompare;
      return (a.size || "").localeCompare(b.size || "");
    });
  }

  return sheet;
}

/**
 * Retrieves an existing daily sheet for a shop by its ISO date literal.
 * If the sheet exists and is in DRAFT or GENERATED status, automatically
 * executes dynamic catalog synchronization.
 */
export async function getSheetByDate(options: GetSheetOptions): Promise<any | null> {
  const { shopId, sheetDate, prismaClient } = options;
  if (!shopId || typeof shopId !== "string" || !shopId.trim()) {
    throw new GenerationError("Valid shopId is required.", 400, "INVALID_SHOP_ID");
  }
  validateISODate(sheetDate);

  const db = await resolvePrismaClient(prismaClient);

  const sheet = await db.dailySheet.findUnique({
    where: {
      shopId_sheetDate: {
        shopId,
        sheetDate,
      },
    },
    include: {
      items: true,
    },
  });

  if (!sheet) {
    return null;
  }

  await syncCatalogItems(sheet, shopId, db);
  return sheet;
}

/**
 * Idempotently generates or retrieves a DailySheet for (shopId, sheetDate).
 *
 * Invariants:
 * 1. Timezone Drift Immunity: sheetDate must be valid ISO YYYY-MM-DD literal string.
 * 2. Strict Idempotency: If sheet already exists, returns existing sheet without
 *    overwriting active cashier counts, running dynamic catalog sync if DRAFT/GENERATED.
 * 3. Sequential Carry-Over:
 *    - Queries the most recent prior sheet:
 *      SELECT * FROM DailySheet WHERE shopId = :shopId AND sheetDate < :sheetDate ORDER BY sheetDate DESC LIMIT 1
 *    - Carries forward prior C.B. into current O.B.
 *    - Carries forward prior Rate so workers do not have to re-enter prices.
 *    - New catalog brands initialize with O.B.=0, Rate=0.
 *    - Day 1 (no prior sheet): all brands initialize with O.B.=0, Rate=0.
 * 4. Atomic Database Operation: All records created inside a single transaction.
 */
export async function generateOrGetSheet(
  options: GenerateSheetOptions
): Promise<GenerationResult> {
  const { shopId, sheetDate, prismaClient } = options;
  if (!shopId || typeof shopId !== "string" || !shopId.trim()) {
    throw new GenerationError("Valid shopId is required.", 400, "INVALID_SHOP_ID");
  }
  validateISODate(sheetDate);

  const db = await resolvePrismaClient(prismaClient);

  // 1. Check if DailySheet already exists (Idempotency guarantee)
  const existingSheet = await db.dailySheet.findUnique({
    where: {
      shopId_sheetDate: {
        shopId,
        sheetDate,
      },
    },
    include: {
      items: true,
    },
  });

  if (existingSheet) {
    await syncCatalogItems(existingSheet, shopId, db);
    return {
      sheet: existingSheet,
      isNew: false,
    };
  }

  // 2. Fetch all active catalog brands for the shop
  const catalogBrands = await db.brand.findMany({
    where: { shopId },
    orderBy: [
      { displayOrder: "asc" },
      { name: "asc" },
    ],
  });

  // 3. Query the most recent prior sheet for sequential carry-over
  const priorSheet = await db.dailySheet.findFirst({
    where: {
      shopId,
      sheetDate: {
        lt: sheetDate,
      },
    },
    orderBy: {
      sheetDate: "desc",
    },
    include: {
      items: true,
    },
  });

  const priorItemMap = new Map<string, any>();
  const priorNameSizeMap = new Map<string, any>();
  if (priorSheet?.items) {
    for (const item of priorSheet.items) {
      if (item.brandId) {
        priorItemMap.set(item.brandId, item);
      }
      if (item.brandName) {
        priorNameSizeMap.set(`${item.brandName}__${item.size ?? ""}`, item);
      }
    }
  }

  // 4. Prepare line items for all active catalog brands
  const itemsToCreate = (catalogBrands || []).map((brand: any) => {
    const priorItem =
      priorItemMap.get(brand.id) ||
      priorNameSizeMap.get(`${brand.name}__${brand.size ?? ""}`);
    const obStock = priorItem ? parseSafe(priorItem.cbStock) : 0;
    const rate = priorItem ? roundCurrency(parseSafe(priorItem.rate)) : 0;
    const received = 0;
    const totalStock = obStock + received; // Initial Total = O.B.
    const cbStock = 0;
    const sales = 0;
    const amount = 0;

    return {
      brandId: brand.id,
      brandName: brand.name,
      size: brand.size ?? "",
      obStock,
      received,
      totalStock,
      cbStock,
      sales,
      rate,
      amount,
    };
  });

  // 5. Atomic database creation (using batched createMany when supported by client)
  const executeCreate = async (client: any) => {
    const createdSheet = await client.dailySheet.create({
      data: {
        shopId,
        sheetDate,
        status: "GENERATED",
        version: 1,
        totalSales: 0,
        expenses: 0,
        netCounterCash: 0,
      },
    });

    let createdItems: any[] = [];
    if (
      itemsToCreate.length > 0 &&
      typeof client.sheetItem?.createMany === "function"
    ) {
      await client.sheetItem.createMany({
        data: itemsToCreate.map((itemData: any) => ({
          sheetId: createdSheet.id,
          ...itemData,
        })),
        skipDuplicates: true,
      });

      const fetchedItems = await client.sheetItem.findMany({
        where: { sheetId: createdSheet.id },
      });

      const orderByBrandId = new Map<string, number>();
      itemsToCreate.forEach((item: any, idx: number) => {
        orderByBrandId.set(item.brandId, idx);
      });

      createdItems = fetchedItems.sort(
        (a: any, b: any) =>
          (orderByBrandId.get(a.brandId) ?? 999999) -
          (orderByBrandId.get(b.brandId) ?? 999999)
      );
    } else {
      for (const itemData of itemsToCreate) {
        const createdItem = await client.sheetItem.create({
          data: {
            sheetId: createdSheet.id,
            ...itemData,
          },
        });
        createdItems.push(createdItem);
      }
    }

    createdSheet.items = createdItems;
    return createdSheet;
  };

  let newSheet: any;
  try {
    if (typeof db.$transaction === "function") {
      newSheet = await db.$transaction(async (tx: any) => {
        return await executeCreate(tx);
      });
    } else {
      newSheet = await executeCreate(db);
    }
  } catch (createErr: any) {
    // Handle concurrent race condition: another worker generated sheet in parallel
    if (
      createErr?.code === "P2002" ||
      createErr?.message?.includes("Unique constraint")
    ) {
      for (let attempt = 0; attempt < 3; attempt++) {
        const raceSheet = await db.dailySheet.findUnique({
          where: {
            shopId_sheetDate: {
              shopId,
              sheetDate,
            },
          },
          include: {
            items: true,
          },
        });
        if (raceSheet) {
          await syncCatalogItems(raceSheet, shopId, db);
          return {
            sheet: raceSheet,
            isNew: false,
          };
        }
        await new Promise((r) => setTimeout(r, 50));
      }
    }
    throw createErr;
  }

  return {
    sheet: newSheet,
    isNew: true,
  };
}

export const generationService = {
  validateISODate,
  syncCatalogItems,
  getSheetByDate,
  generateOrGetSheet,
};

export default generationService;
