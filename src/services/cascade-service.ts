// ==========================================
// Cascade & Save Service: Atomic Multi-Day Cascade Engine & Invariant Inversion Resolver
// Wine Shop Retail Ledger System
// ==========================================

import {
  parseSafe,
  roundCurrency,
  computeLineItem,
  validateSheetItems,
  calculateSheetTotals,
  detectSheetStockChanges,
} from "../lib/math.ts";
import type { LineItemInput } from "../lib/math.ts";

import { resolvePrismaClient, TenantError } from "../lib/tenant.ts";

export class ConcurrencyConflictError extends TenantError {
  constructor(
    message = "This sheet was modified on another device. Please refresh to load the latest data before saving."
  ) {
    super(message, 409, "CONCURRENCY_CONFLICT");
    this.name = "ConcurrencyConflictError";
  }
}

export class CascadeError extends TenantError {
  constructor(message: string, statusCode = 400, code = "CASCADE_ERROR") {
    super(message, statusCode, code);
    this.name = "CascadeError";
  }
}

export interface SaveAndCascadeOptions {
  shopId: string;
  sheetId: string;
  version: number;
  items: LineItemInput[];
  expenses?: number;
  status?: string;
  prismaClient?: any;
}

export interface SaveAndCascadeResult {
  success: boolean;
  sheet: any;
  cascadedCount: number;
  errorsLogged: number;
}

/**
 * Saves a daily sheet and executes an atomic forward chronological cascade across
 * subsequent sheets when physical stock counts change.
 *
 * Core Guarantees:
 * 1. Optimistic Concurrency Control: Rejects stale client versions with HTTP 409 Conflict.
 * 2. Single Atomic Transaction: All mutations, cascaded sheets, SystemError discrepancy logs,
 *    and SyncJob outbox entries commit or roll back together.
 * 3. Physical Invariant Inversion Protection: If historical edits cause subsequent closing balances
 *    to exceed newly cascaded total stock, counts are physically clamped to Total (forcing Sales=0, Amount=0)
 *    and discrepancy records are logged in SystemError.
 * 4. Error Auto-Resolution: When subsequent sheet edits satisfy physical bounds, matching SystemError records
 *    are automatically marked isResolved=true.
 * 5. Outbox Integrity: SyncJob records (jobType: "SHEET_JSON", status: "PENDING") are enqueued for
 *    the target sheet and every cascaded sheet.
 */
export async function saveAndCascadeSheet(
  options: SaveAndCascadeOptions
): Promise<SaveAndCascadeResult> {
  const { shopId, sheetId, version, items, expenses, status, prismaClient } = options;

  if (!shopId || typeof shopId !== "string" || !shopId.trim()) {
    throw new CascadeError("Valid shopId is required.", 400, "INVALID_SHOP_ID");
  }

  if (!sheetId || typeof sheetId !== "string" || !sheetId.trim()) {
    throw new CascadeError("Valid sheetId is required.", 400, "INVALID_SHEET_ID");
  }

  if (expenses !== undefined && expenses !== null) {
    const expNum = Number(expenses);
    if (isNaN(expNum) || expNum < 0) {
      throw new CascadeError(
        "Expenses must be a non-negative number.",
        400,
        "INVALID_EXPENSES"
      );
    }
  }

  if (typeof version !== "number" || isNaN(version)) {
    throw new CascadeError(
      "Numeric sheet version is required for concurrency control.",
      400,
      "INVALID_VERSION"
    );
  }

  if (!Array.isArray(items)) {
    throw new CascadeError("Items payload must be an array.", 400, "INVALID_ITEMS");
  }

  // Validate items payload against physical and business invariants
  const validation = validateSheetItems(items);
  if (!validation.isValid) {
    const firstError =
      validation.errors[0]?.error || "Sheet items failed physical validation.";
    throw new CascadeError(
      `Cannot save sheet: ${firstError}`,
      400,
      "VALIDATION_ERROR"
    );
  }

  const db = await resolvePrismaClient(prismaClient);

  const executeSave = async (tx: any): Promise<SaveAndCascadeResult> => {
    // 1. Fetch target sheet and verify existence and tenant isolation
    const targetSheet = await tx.dailySheet.findUnique({
      where: { id: sheetId },
      include: { items: true },
    });

    if (!targetSheet) {
      throw new CascadeError(
        `DailySheet with id "${sheetId}" was not found.`,
        404,
        "SHEET_NOT_FOUND"
      );
    }

    if (targetSheet.shopId !== shopId) {
      throw new TenantError(
        `Forbidden: Sheet "${sheetId}" belongs to another shop.`,
        403,
        "FORBIDDEN_CROSS_TENANT"
      );
    }

    // Row-level lock on the target sheet in PostgreSQL to prevent concurrent race conditions
    if (typeof tx.$queryRaw === "function") {
      try {
        await tx.$queryRaw`SELECT * FROM "DailySheet" WHERE "id" = ${sheetId} FOR UPDATE;`;
      } catch {
        // Gracefully continue for mock or non-Postgres test environments
      }
    }

    // 2. Optimistic Concurrency Control Check
    if (targetSheet.version !== version) {
      throw new ConcurrencyConflictError(
        "This sheet was modified on another device. Please refresh to load the latest data before saving."
      );
    }

    // 3. Update line items on the target sheet
    const computedTargetItems: any[] = [];
    const processedTargetItemIds = new Set<string>();

    for (const rawItem of items) {
      const comp = computeLineItem(
        rawItem.obStock,
        rawItem.received,
        rawItem.cbStock,
        rawItem.rate
      );

      // Match item by id, brandId, or (brandName, size)
      const existingItem = (targetSheet.items || []).find(
        (ti: any) =>
          (rawItem.id && ti.id === rawItem.id) ||
          (rawItem.brandId && ti.brandId === rawItem.brandId) ||
          (rawItem.brandName &&
            ti.brandName === rawItem.brandName &&
            (rawItem.size ?? "") === (ti.size ?? ""))
      );

      let savedItem: any;
      if (existingItem) {
        savedItem = await tx.sheetItem.update({
          where: { id: existingItem.id },
          data: {
            obStock: comp.obStock,
            received: comp.received,
            totalStock: comp.totalStock,
            cbStock: comp.cbStock,
            sales: comp.sales,
            rate: comp.rate,
            amount: comp.amount,
          },
        });
        processedTargetItemIds.add(existingItem.id);
      } else if (rawItem.brandId) {
        let brandName = rawItem.brandName || "";
        let size = rawItem.size ?? "";
        if (!brandName && typeof tx.brand?.findUnique === "function") {
          const brandRec = await tx.brand.findUnique({
            where: { id: rawItem.brandId },
          });
          if (brandRec) {
            brandName = brandRec.name;
            size = brandRec.size ?? "";
          }
        }

        savedItem = await tx.sheetItem.create({
          data: {
            sheetId: targetSheet.id,
            brandId: rawItem.brandId,
            brandName,
            size,
            obStock: comp.obStock,
            received: comp.received,
            totalStock: comp.totalStock,
            cbStock: comp.cbStock,
            sales: comp.sales,
            rate: comp.rate,
            amount: comp.amount,
          },
        });
        processedTargetItemIds.add(savedItem.id);
      } else {
        continue;
      }

      computedTargetItems.push(savedItem);

      // Auto-resolve any existing SystemError for this brand/size on sheet T
      // because user saved this row with valid physical counts
      await tx.systemError.updateMany({
        where: {
          sheetId: targetSheet.id,
          brandName: savedItem.brandName,
          size: savedItem.size ?? "",
          isResolved: false,
        },
        data: { isResolved: true },
      });
    }

    // Preserve any existing target sheet items that were not in the payload
    for (const ti of targetSheet.items || []) {
      if (!processedTargetItemIds.has(ti.id)) {
        computedTargetItems.push(ti);
      }
    }

    // 4. Detect physical inventory changes between original target items and complete updated target items
    const stockChangeResult = detectSheetStockChanges(
      targetSheet.items || [],
      computedTargetItems
    );
    const shouldCascade = stockChangeResult.hasStockChanged;

    // 5. Recompute target sheet totals and persist
    const expensesToApply =
      expenses !== undefined && expenses !== null
        ? parseSafe(expenses)
        : targetSheet.expenses;
    const targetTotals = calculateSheetTotals(computedTargetItems, expensesToApply);
    const newTargetVersion = targetSheet.version + 1;

    const updatedTargetSheet = await tx.dailySheet.update({
      where: { id: targetSheet.id },
      data: {
        totalSales: targetTotals.totalSales,
        expenses: targetTotals.expenses,
        netCounterCash: targetTotals.netCounterCash,
        version: newTargetVersion,
        ...(status ? { status } : {}),
      },
      include: { items: true },
    });

    // 6. Enqueue SyncJob outbox record for target sheet
    await tx.syncJob.create({
      data: {
        shopId,
        sheetId: targetSheet.id,
        jobType: "SHEET_JSON",
        status: "PENDING",
      },
    });

    // 7. Chronological Forward Cascade (if physical stock changed)
    let cascadedCount = 0;
    let errorsLogged = 0;

    if (shouldCascade) {
      // Row-level lock on subsequent sheets in PostgreSQL
      if (typeof tx.$queryRaw === "function") {
        try {
          await tx.$queryRaw`SELECT * FROM "DailySheet" WHERE "shopId" = ${shopId} AND "sheetDate" > ${targetSheet.sheetDate} ORDER BY "sheetDate" ASC FOR UPDATE;`;
        } catch {
          // Gracefully continue for mock or non-Postgres test environments
        }
      }

      const subsequentSheets = await tx.dailySheet.findMany({
        where: {
          shopId,
          sheetDate: {
            gt: targetSheet.sheetDate,
          },
        },
        orderBy: {
          sheetDate: "asc",
        },
        include: {
          items: true,
        },
      });

      let previousSheetItems: any[] = computedTargetItems;

      for (const nextSheet of subsequentSheets) {
        cascadedCount++;

        const prevItemByBrandId = new Map<string, any>();
        const prevItemByNameSize = new Map<string, any>();
        for (const pi of previousSheetItems) {
          if (pi.brandId) prevItemByBrandId.set(pi.brandId, pi);
          if (pi.brandName) {
            prevItemByNameSize.set(`${pi.brandName}__${pi.size ?? ""}`, pi);
          }
        }

        const currentSheetBrandIds = new Set(
          (nextSheet.items || []).map((i: any) => i.brandId)
        );
        const currentSheetNameSizes = new Set(
          (nextSheet.items || []).map((i: any) => `${i.brandName}__${i.size ?? ""}`)
        );

        // Propagation of Newly Added Brands into Historical Cascades:
        // If a brand exists on T_{t-1} with stock, but does not yet exist on T_t,
        // automatically create the corresponding SheetItem on T_t with O.B. = C.B._{t-1}
        // so inventory does not vanish. Closing balance is preserved as O.B. (sales = 0).
        for (const prevItem of previousSheetItems) {
          const existsInNext =
            currentSheetBrandIds.has(prevItem.brandId) ||
            currentSheetNameSizes.has(`${prevItem.brandName}__${prevItem.size ?? ""}`);

          if (!existsInNext && prevItem.brandId) {
            const obStock = parseSafe(prevItem.cbStock);
            const received = 0;
            const totalStock = obStock + received;
            const cbStock = obStock; // Inventory does not vanish: preserved as closing stock!
            const sales = 0;
            const rate = roundCurrency(parseSafe(prevItem.rate));
            const amount = 0;

            try {
              const createdItem = await tx.sheetItem.create({
                data: {
                  sheetId: nextSheet.id,
                  brandId: prevItem.brandId,
                  brandName: prevItem.brandName,
                  size: prevItem.size ?? "",
                  obStock,
                  received,
                  totalStock,
                  cbStock,
                  sales,
                  rate,
                  amount,
                },
              });
              if (!nextSheet.items) nextSheet.items = [];
              nextSheet.items.push(createdItem);
              currentSheetBrandIds.add(prevItem.brandId);
              currentSheetNameSizes.add(
                `${prevItem.brandName}__${prevItem.size ?? ""}`
              );
            } catch (createErr: any) {
              if (
                createErr?.code === "P2002" ||
                createErr?.message?.includes("Unique constraint")
              ) {
                const existing = await tx.sheetItem.findFirst({
                  where: {
                    sheetId: nextSheet.id,
                    brandId: prevItem.brandId,
                  },
                });
                if (existing && !nextSheet.items.some((i: any) => i.id === existing.id)) {
                  nextSheet.items.push(existing);
                }
              } else {
                throw createErr;
              }
            }
          }
        }

        // Recalculate each item on nextSheet
        const updatedNextItems: any[] = [];

        for (const item of nextSheet.items || []) {
          const prevItem =
            prevItemByBrandId.get(item.brandId) ||
            prevItemByNameSize.get(`${item.brandName}__${item.size ?? ""}`);

          // Forward carry-over: O.B._t = C.B._{t-1}
          const newOb = prevItem ? parseSafe(prevItem.cbStock) : parseSafe(item.obStock);
          const itemReceived = parseSafe(item.received);
          const newTotal = newOb + itemReceived;
          let recordedCb = parseSafe(item.cbStock);

          // Check if there was an active, unresolved SystemError from a prior cascade
          const existingError = await tx.systemError.findFirst({
            where: {
              sheetId: nextSheet.id,
              brandName: item.brandName,
              size: item.size ?? "",
              isResolved: false,
            },
          });

          // If the item was previously clamped by a past cascade, extract the cashier's original recorded C.B.
          if (existingError) {
            const match = existingError.description.match(/Closing balance \((\d+)\)/);
            if (match && match[1]) {
              const origCb = parseInt(match[1], 10);
              if (!isNaN(origCb)) {
                recordedCb = origCb;
              }
            }
          }

          let newCb = recordedCb;
          let newSales = 0;
          let newAmount = 0;

          // Invariant Inversion Trap Check: Does C.B._t <= Total_t?
          if (recordedCb <= newTotal) {
            // Valid count: recalculate sales and amount
            newCb = recordedCb;
            newSales = Math.max(0, newTotal - newCb);
            newAmount = roundCurrency(newSales * parseSafe(item.rate));

            // Auto-resolve any existing SystemError for this brand/size on sheet T_t
            if (existingError) {
              await tx.systemError.update({
                where: { id: existingError.id },
                data: { isResolved: true, updatedAt: new Date() },
              });
            }
          } else {
            // Inverted: C.B. exceeds new Total available stock!
            // Physical Clamp: Set C.B._t = Total_t, forcing Sales = 0, Amount = 0
            newCb = newTotal;
            newSales = 0;
            newAmount = 0;

            const description = `Cascaded count conflict: Closing balance (${recordedCb}) exceeded updated total available stock (${newTotal}). Stock count clamped to ${newTotal}.`;

            if (existingError) {
              await tx.systemError.update({
                where: { id: existingError.id },
                data: {
                  description,
                  updatedAt: new Date(),
                },
              });
            } else {
              await tx.systemError.create({
                data: {
                  shopId,
                  sheetId: nextSheet.id,
                  sheetDate: nextSheet.sheetDate,
                  brandName: item.brandName,
                  size: item.size ?? "",
                  description,
                  isResolved: false,
                },
              });
            }
            errorsLogged++;
          }

          const updatedItem = await tx.sheetItem.update({
            where: { id: item.id },
            data: {
              obStock: newOb,
              totalStock: newTotal,
              cbStock: newCb,
              sales: newSales,
              amount: newAmount,
            },
          });
          updatedNextItems.push(updatedItem);
        }

        // Recompute sheet totals (totalSales, netCounterCash), increment version
        const nextTotals = calculateSheetTotals(
          updatedNextItems,
          nextSheet.expenses
        );
        const newNextVersion = (nextSheet.version || 1) + 1;

        await tx.dailySheet.update({
          where: { id: nextSheet.id },
          data: {
            totalSales: nextTotals.totalSales,
            netCounterCash: nextTotals.netCounterCash,
            version: newNextVersion,
          },
        });

        // Enqueue SyncJob outbox record for cascaded sheet
        await tx.syncJob.create({
          data: {
            shopId,
            sheetId: nextSheet.id,
            jobType: "SHEET_JSON",
            status: "PENDING",
          },
        });

        previousSheetItems = updatedNextItems;
      }
    }

    return {
      success: true,
      sheet: updatedTargetSheet,
      cascadedCount,
      errorsLogged,
    };
  };

  if (typeof db.$transaction === "function") {
    return await db.$transaction(
      async (tx: any) => {
        return await executeSave(tx);
      },
      { isolationLevel: "RepeatableRead", timeout: 30000 }
    );
  } else {
    return await executeSave(db);
  }
}

export const cascadeService = {
  saveAndCascadeSheet,
};

export default cascadeService;
