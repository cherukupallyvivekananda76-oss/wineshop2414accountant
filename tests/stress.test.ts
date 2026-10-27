// ==========================================
// Test Suite: Milestone 10 - System Hardening & Multi-Day Stress Testing
// 30-Day Chronological Cascade, Concurrency Conflicts & Dry-Day Rollover Chains
// Wine Shop Retail Ledger System
// ==========================================

import { test } from "node:test";
import assert from "node:assert";
import {
  cascadeService,
  ConcurrencyConflictError,
  CascadeError,
} from "../src/services/cascade-service.ts";
import {
  generationService,
  GenerationError,
} from "../src/services/generation-service.ts";
import { PUT as handlePutSheet } from "../src/app/api/sheets/[id]/route.ts";
import { POST as handleGenerateSheet } from "../src/app/api/sheets/generate/route.ts";
import { GET as handleGetSheets } from "../src/app/api/sheets/route.ts";

/**
 * Creates an in-memory mock Prisma client with complete support for Shop, Brand,
 * DailySheet, SheetItem, SystemError, and SyncJob models.
 */
function createMockPrisma() {
  const shops: any[] = [];
  const brands: any[] = [];
  const sheets: any[] = [];
  const sheetItems: any[] = [];
  const systemErrors: any[] = [];
  const syncJobs: any[] = [];
  let txQueue = Promise.resolve();

  const db: any = {
    _shops: shops,
    _brands: brands,
    _sheets: sheets,
    _sheetItems: sheetItems,
    _systemErrors: systemErrors,
    _syncJobs: syncJobs,

    shop: {
      create: async ({ data }: any) => {
        const record = {
          id: data.id || `shop-${shops.length + 1}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        shops.push(record);
        return { ...record };
      },
      findFirst: async ({ where }: any) => {
        if (where?.id && where?.OR) {
          const match = shops.find((s) => s.id === where.id);
          if (!match) return null;
          const ownerMatch = where.OR.some(
            (cond: any) =>
              (cond.ownerGoogleId && match.ownerGoogleId === cond.ownerGoogleId) ||
              (cond.userId && match.userId === cond.userId)
          );
          return ownerMatch ? { ...match } : null;
        }
        if (where?.OR) {
          const match = shops.find((s) =>
            where.OR.some(
              (cond: any) =>
                (cond.ownerGoogleId && s.ownerGoogleId === cond.ownerGoogleId) ||
                (cond.userId && s.userId === cond.userId)
            )
          );
          return match ? { ...match } : null;
        }
        if (where?.ownerGoogleId) {
          const match = shops.find((s) => s.ownerGoogleId === where.ownerGoogleId);
          return match ? { ...match } : null;
        }
        if (where?.id) {
          const match = shops.find((s) => s.id === where.id);
          return match ? { ...match } : null;
        }
        return null;
      },
      findUnique: async ({ where }: any) => {
        if (where?.id) {
          const match = shops.find((s) => s.id === where.id);
          return match ? { ...match } : null;
        }
        if (where?.ownerGoogleId) {
          const match = shops.find((s) => s.ownerGoogleId === where.ownerGoogleId);
          return match ? { ...match } : null;
        }
        return null;
      },
    },

    brand: {
      create: async ({ data }: any) => {
        const record = {
          id: data.id || `brand-${brands.length + 1}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        brands.push(record);
        return { ...record };
      },
      findMany: async ({ where, orderBy }: any) => {
        let results = brands.filter((b) => !where?.shopId || b.shopId === where.shopId);
        if (Array.isArray(orderBy)) {
          results.sort((a, b) => {
            for (const order of orderBy) {
              if (order.displayOrder) {
                const diff = (a.displayOrder ?? 0) - (b.displayOrder ?? 0);
                if (diff !== 0) return order.displayOrder === "desc" ? -diff : diff;
              }
              if (order.name) {
                const diff = a.name.localeCompare(b.name);
                if (diff !== 0) return order.name === "desc" ? -diff : diff;
              }
            }
            return 0;
          });
        }
        return results.map((b) => ({ ...b }));
      },
      findUnique: async ({ where }: any) => {
        if (where?.id) return brands.find((b) => b.id === where.id) || null;
        if (where?.shopId_name_size) {
          const { shopId, name, size } = where.shopId_name_size;
          return (
            brands.find(
              (b) => b.shopId === shopId && b.name === name && (b.size ?? "") === (size ?? "")
            ) || null
          );
        }
        return null;
      },
      findFirst: async ({ where, orderBy }: any) => {
        const matches = brands.filter((b) => !where?.shopId || b.shopId === where.shopId);
        if (orderBy?.displayOrder === "desc") {
          matches.sort((a, b) => (b.displayOrder ?? 0) - (a.displayOrder ?? 0));
        }
        return matches[0] ? { ...matches[0] } : null;
      },
      upsert: async ({ where, update, create }: any) => {
        const { shopId, name, size } = where.shopId_name_size;
        const existingIdx = brands.findIndex(
          (b) => b.shopId === shopId && b.name === name && (b.size ?? "") === (size ?? "")
        );
        if (existingIdx >= 0) {
          brands[existingIdx] = { ...brands[existingIdx], ...update };
          return { ...brands[existingIdx] };
        } else {
          const id = `brand-${brands.length + 1}`;
          const record = { id, ...create };
          brands.push(record);
          return { ...record };
        }
      },
    },

    dailySheet: {
      create: async ({ data }: any) => {
        const exists = sheets.some(
          (s) => s.shopId === data.shopId && s.sheetDate === data.sheetDate
        );
        if (exists) {
          const err: any = new Error(
            "Unique constraint failed on the fields: (`shopId`,`sheetDate`)"
          );
          err.code = "P2002";
          throw err;
        }
        const record = {
          id: data.id || `sheet-${sheets.length + 1}`,
          totalSales: 0,
          expenses: 0,
          netCounterCash: 0,
          status: "GENERATED",
          version: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        sheets.push(record);
        return { ...record };
      },
      findUnique: async ({ where, include }: any) => {
        let match: any = null;
        if (where?.shopId_sheetDate) {
          match = sheets.find(
            (s) =>
              s.shopId === where.shopId_sheetDate.shopId &&
              s.sheetDate === where.shopId_sheetDate.sheetDate
          );
        } else if (where?.id) {
          match = sheets.find((s) => s.id === where.id);
        }
        if (!match) return null;
        const res = { ...match };
        if (include?.items) {
          res.items = sheetItems
            .filter((i) => i.sheetId === match.id)
            .map((i) => ({ ...i }));
        }
        return res;
      },
      findFirst: async ({ where, orderBy, include }: any) => {
        let matches = sheets.filter(
          (s) => !where?.shopId || s.shopId === where.shopId
        );
        if (where?.sheetDate?.lt) {
          matches = matches.filter((s) => s.sheetDate < where.sheetDate.lt);
        }
        if (where?.sheetDate?.gt) {
          matches = matches.filter((s) => s.sheetDate > where.sheetDate.gt);
        }
        if (where?.sheetDate && typeof where.sheetDate === "string") {
          matches = matches.filter((s) => s.sheetDate === where.sheetDate);
        }
        if (orderBy?.sheetDate === "desc") {
          matches.sort((a, b) => b.sheetDate.localeCompare(a.sheetDate));
        } else if (orderBy?.sheetDate === "asc") {
          matches.sort((a, b) => a.sheetDate.localeCompare(b.sheetDate));
        }
        const match = matches[0];
        if (!match) return null;
        const res = { ...match };
        if (include?.items) {
          res.items = sheetItems
            .filter((i) => i.sheetId === match.id)
            .map((i) => ({ ...i }));
        }
        return res;
      },
      findMany: async ({ where, orderBy, include }: any) => {
        let matches = sheets.filter(
          (s) => !where?.shopId || s.shopId === where.shopId
        );
        if (where?.sheetDate?.gt) {
          matches = matches.filter((s) => s.sheetDate > where.sheetDate.gt);
        }
        if (where?.sheetDate?.lt) {
          matches = matches.filter((s) => s.sheetDate < where.sheetDate.lt);
        }
        if (orderBy?.sheetDate === "asc") {
          matches.sort((a, b) => a.sheetDate.localeCompare(b.sheetDate));
        } else if (orderBy?.sheetDate === "desc") {
          matches.sort((a, b) => b.sheetDate.localeCompare(a.sheetDate));
        }
        return matches.map((m) => {
          const res = { ...m };
          if (include?.items) {
            res.items = sheetItems
              .filter((i) => i.sheetId === m.id)
              .map((i) => ({ ...i }));
          }
          return res;
        });
      },
      update: async ({ where, data, include }: any) => {
        const idx = sheets.findIndex((s) => s.id === where?.id);
        if (idx < 0) return null;
        const current = sheets[idx];
        const updatedData: any = { ...data };
        if (data?.version) {
          if (typeof data.version === "number") {
            updatedData.version = data.version;
          } else if (data.version.increment) {
            updatedData.version = (current.version || 1) + data.version.increment;
          }
        }
        sheets[idx] = { ...current, ...updatedData, updatedAt: new Date() };
        const res = { ...sheets[idx] };
        if (include?.items) {
          res.items = sheetItems
            .filter((i) => i.sheetId === current.id)
            .map((i) => ({ ...i }));
        }
        return res;
      },
    },

    sheetItem: {
      create: async ({ data }: any) => {
        const exists = sheetItems.some(
          (i) => i.sheetId === data.sheetId && i.brandId === data.brandId
        );
        if (exists) {
          const err: any = new Error(
            "Unique constraint failed on the fields: (`sheetId`,`brandId`)"
          );
          err.code = "P2002";
          throw err;
        }
        const record = {
          id: data.id || `item-${sheetItems.length + 1}`,
          obStock: 0,
          received: 0,
          totalStock: 0,
          cbStock: 0,
          sales: 0,
          rate: 0,
          amount: 0,
          ...data,
        };
        sheetItems.push(record);
        return { ...record };
      },
      findFirst: async ({ where }: any) => {
        const match = sheetItems.find(
          (i) =>
            (!where?.sheetId || i.sheetId === where.sheetId) &&
            (!where?.brandId || i.brandId === where.brandId)
        );
        return match ? { ...match } : null;
      },
      findMany: async ({ where }: any) => {
        return sheetItems
          .filter((i) => !where?.sheetId || i.sheetId === where.sheetId)
          .map((i) => ({ ...i }));
      },
      update: async ({ where, data }: any) => {
        const idx = sheetItems.findIndex((i) => i.id === where?.id);
        if (idx < 0) return null;
        sheetItems[idx] = { ...sheetItems[idx], ...data };
        return { ...sheetItems[idx] };
      },
    },

    systemError: {
      create: async ({ data }: any) => {
        const record = {
          id: data.id || `err-${systemErrors.length + 1}`,
          isResolved: false,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        systemErrors.push(record);
        return { ...record };
      },
      findFirst: async ({ where }: any) => {
        const match = systemErrors.find((e) => {
          if (where?.sheetId && e.sheetId !== where.sheetId) return false;
          if (where?.brandName && e.brandName !== where.brandName) return false;
          if (where?.size !== undefined && (e.size ?? "") !== (where.size ?? ""))
            return false;
          if (where?.isResolved !== undefined && e.isResolved !== where.isResolved)
            return false;
          return true;
        });
        return match ? { ...match } : null;
      },
      findMany: async ({ where }: any) => {
        return systemErrors
          .filter((e) => {
            if (where?.shopId && e.shopId !== where.shopId) return false;
            if (where?.sheetId && e.sheetId !== where.sheetId) return false;
            if (where?.brandName && e.brandName !== where.brandName) return false;
            if (where?.isResolved !== undefined && e.isResolved !== where.isResolved)
              return false;
            return true;
          })
          .map((e) => ({ ...e }));
      },
      update: async ({ where, data }: any) => {
        const idx = systemErrors.findIndex((e) => e.id === where?.id);
        if (idx < 0) return null;
        systemErrors[idx] = {
          ...systemErrors[idx],
          ...data,
          updatedAt: new Date(),
        };
        return { ...systemErrors[idx] };
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < systemErrors.length; i++) {
          const e = systemErrors[i];
          let match = true;
          if (where?.sheetId && e.sheetId !== where.sheetId) match = false;
          if (where?.brandName && e.brandName !== where.brandName) match = false;
          if (where?.size !== undefined && (e.size ?? "") !== (where.size ?? ""))
            match = false;
          if (where?.isResolved !== undefined && e.isResolved !== where.isResolved)
            match = false;
          if (match) {
            systemErrors[i] = { ...e, ...data, updatedAt: new Date() };
            count++;
          }
        }
        return { count };
      },
    },

    syncJob: {
      create: async ({ data }: any) => {
        const record = {
          id: data.id || `job-${syncJobs.length + 1}`,
          status: "PENDING",
          attempts: 0,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        syncJobs.push(record);
        return { ...record };
      },
      findMany: async ({ where }: any) => {
        return syncJobs
          .filter((j) => {
            if (where?.shopId && j.shopId !== where.shopId) return false;
            if (where?.sheetId && j.sheetId !== where.sheetId) return false;
            if (where?.status && j.status !== where.status) return false;
            return true;
          })
          .map((j) => ({ ...j }));
      },
      count: async ({ where }: any) => {
        return syncJobs.filter((j) => {
          if (where?.shopId && j.shopId !== where.shopId) return false;
          if (where?.status && j.status !== where.status) return false;
          return true;
        }).length;
      },
    },

    $transaction: async (fn: any) => {
      let release: any;
      const wait = new Promise((resolve) => {
        release = resolve;
      });
      const current = txQueue;
      txQueue = current.then(() => wait) as Promise<void>;
      await current;
      try {
        return await fn(db);
      } finally {
        release();
      }
    },
  };

  return db;
}

// =========================================================================
// Suite 1: 30-Day Chronological Cascade Stress Test
// =========================================================================

test("Stress Test: 30-Day Chronological Cascade with deterministic arithmetic & invariant clamping", async () => {
  const db = createMockPrisma();
  const shopId = "shop-stress-30day";

  await db.shop.create({
    data: {
      id: shopId,
      name: "Sree Krishna Wines",
      area: "Bowenpally",
      ownerGoogleId: "owner-stress-30",
    },
  });

  // Seed 4 distinct brand SKUs (IMFL + Beer)
  const brandRC_Q = await db.brand.create({
    data: {
      id: "brand-rc-q",
      shopId,
      name: "Royal Challenge",
      size: "Q",
      packMultiplier: 12,
      displayOrder: 1,
    },
  });

  const brandRC_P = await db.brand.create({
    data: {
      id: "brand-rc-p",
      shopId,
      name: "Royal Challenge",
      size: "P",
      packMultiplier: 24,
      displayOrder: 2,
    },
  });

  const brandMcD_N = await db.brand.create({
    data: {
      id: "brand-mcd-n",
      shopId,
      name: "McDowell's No.1",
      size: "N",
      packMultiplier: 48,
      displayOrder: 3,
    },
  });

  const brandKF_Beer = await db.brand.create({
    data: {
      id: "brand-kf-beer",
      shopId,
      name: "Kingfisher Premium",
      size: "", // Beer
      packMultiplier: 12,
      displayOrder: 4,
    },
  });

  const brands = [
    { brand: brandRC_Q, rate: 220 },
    { brand: brandRC_P, rate: 120 },
    { brand: brandMcD_N, rate: 70 },
    { brand: brandKF_Beer, rate: 180 },
  ];

  // 1. Generate and initialize 30 consecutive business dates (2026-01-01 through 2026-01-30)
  const createdSheets: any[] = [];
  let prevItemsState: Map<string, number> = new Map(); // brandId -> cbStock

  // Initial Day 1 starting stocks
  const initialObByBrand = new Map([
    ["brand-rc-q", 60],
    ["brand-rc-p", 80],
    ["brand-mcd-n", 120],
    ["brand-kf-beer", 100],
  ]);

  for (let day = 1; day <= 30; day++) {
    const dayStr = String(day).padStart(2, "0");
    const sheetDate = `2026-01-${dayStr}`;

    const sheet = await db.dailySheet.create({
      data: {
        id: `sheet-day-${dayStr}`,
        shopId,
        sheetDate,
        status: "GENERATED",
        version: 1,
        expenses: 500,
      },
    });

    const itemsForDay: any[] = [];
    let dayTotalSales = 0;

    for (const b of brands) {
      const obStock = day === 1 ? initialObByBrand.get(b.brand.id)! : prevItemsState.get(b.brand.id)!;
      // Day 15 has 0 received stock for Royal Challenge Q to set up invariant inversion clamping test
      const received = (b.brand.id === "brand-rc-q" && (day >= 5 && day <= 10)) ? 2 : 10;
      const totalStock = obStock + received;

      // Realistic sales & closing stock
      // For Day 5, set RC_Q cbStock very close to totalStock: e.g. totalStock is 42, set cbStock to 40
      let cbStock: number;
      if (b.brand.id === "brand-rc-q" && day === 5) {
        cbStock = totalStock - 1; // 1 sale only
      } else {
        cbStock = Math.max(10, totalStock - 8);
      }

      const sales = totalStock - cbStock;
      const rate = b.rate;
      const amount = sales * rate;
      dayTotalSales += amount;

      const item = await db.sheetItem.create({
        data: {
          id: `item-${dayStr}-${b.brand.id}`,
          sheetId: sheet.id,
          brandId: b.brand.id,
          brandName: b.brand.name,
          size: b.brand.size,
          obStock,
          received,
          totalStock,
          cbStock,
          sales,
          rate,
          amount,
        },
      });

      itemsForDay.push(item);
      prevItemsState.set(b.brand.id, cbStock);
    }

    await db.dailySheet.update({
      where: { id: sheet.id },
      data: {
        totalSales: dayTotalSales,
        netCounterCash: Math.max(0, dayTotalSales - 500),
      },
    });

    createdSheets.push({ ...sheet, items: itemsForDay });
  }

  assert.strictEqual(createdSheets.length, 30, "Must have exactly 30 consecutive daily sheets");

  // Verify initial pre-cascade chain integrity: O.B._t = C.B._{t-1} holds before modification
  for (let t = 1; t < 30; t++) {
    const prevSheet = createdSheets[t - 1];
    const currSheet = createdSheets[t];
    for (const b of brands) {
      const prevItem = prevSheet.items.find((i: any) => i.brandId === b.brand.id);
      const currItem = currSheet.items.find((i: any) => i.brandId === b.brand.id);
      assert.strictEqual(
        currItem.obStock,
        prevItem.cbStock,
        `Pre-condition failed: Day ${currSheet.sheetDate} OB must match Day ${prevSheet.sheetDate} CB`
      );
    }
  }

  // 2. Modify inventory counts on Day 1 (Audit Correction):
  // Reduce Royal Challenge Q closing balance from initial (60 + 10 - 8 = 62) down to 30 (loss of 32 units).
  // Also reduce Kingfisher Beer closing balance by 15 units.
  const day1Sheet = createdSheets[0];
  const day1RcQ = day1Sheet.items.find((i: any) => i.brandId === "brand-rc-q");
  const day1Kf = day1Sheet.items.find((i: any) => i.brandId === "brand-kf-beer");
  const day1RcP = day1Sheet.items.find((i: any) => i.brandId === "brand-rc-p");
  const day1McD = day1Sheet.items.find((i: any) => i.brandId === "brand-mcd-n");

  const auditCorrectedDay1Items = [
    {
      id: day1RcQ.id,
      brandId: day1RcQ.brandId,
      brandName: day1RcQ.brandName,
      size: day1RcQ.size,
      obStock: day1RcQ.obStock, // 60
      received: day1RcQ.received, // 10
      cbStock: 30, // Reduced from 62 to 30!
      rate: day1RcQ.rate,
    },
    {
      id: day1Kf.id,
      brandId: day1Kf.brandId,
      brandName: day1Kf.brandName,
      size: day1Kf.size,
      obStock: day1Kf.obStock,
      received: day1Kf.received,
      cbStock: day1Kf.cbStock - 15, // Reduced by 15
      rate: day1Kf.rate,
    },
    {
      id: day1RcP.id,
      brandId: day1RcP.brandId,
      brandName: day1RcP.brandName,
      size: day1RcP.size,
      obStock: day1RcP.obStock,
      received: day1RcP.received,
      cbStock: day1RcP.cbStock,
      rate: day1RcP.rate,
    },
    {
      id: day1McD.id,
      brandId: day1McD.brandId,
      brandName: day1McD.brandName,
      size: day1McD.size,
      obStock: day1McD.obStock,
      received: day1McD.received,
      cbStock: day1McD.cbStock,
      rate: day1McD.rate,
    },
  ];

  // 3. Execute atomic cascade across all 29 subsequent days
  const cascadeResult = await cascadeService.saveAndCascadeSheet({
    shopId,
    sheetId: day1Sheet.id,
    version: day1Sheet.version,
    items: auditCorrectedDay1Items,
    expenses: 500,
    prismaClient: db,
  });

  assert.strictEqual(cascadeResult.success, true, "Save and cascade must succeed");
  assert.strictEqual(cascadeResult.cascadedCount, 29, "Must cascade across all 29 subsequent days");
  assert.ok(cascadeResult.errorsLogged >= 1, "Invariant clamping should have triggered on inverted days");

  // 4. Assert 100% deterministic arithmetic across the entire 30-day chain
  const allUpdatedSheets = await db.dailySheet.findMany({
    where: { shopId },
    orderBy: { sheetDate: "asc" },
    include: { items: true },
  });

  assert.strictEqual(allUpdatedSheets.length, 30, "All 30 sheets must still exist");

  for (let t = 0; t < 30; t++) {
    const sheet = allUpdatedSheets[t];
    assert.ok(sheet.version >= 2, `Sheet ${sheet.sheetDate} version must have incremented`);

    let expectedTotalSales = 0;

    for (const item of sheet.items) {
      // Invariant: Total = O.B. + Received
      assert.strictEqual(
        item.totalStock,
        item.obStock + item.received,
        `Day ${sheet.sheetDate} ${item.brandName} ${item.size}: totalStock = obStock + received`
      );

      // Invariant: 0 <= C.B. <= Total
      assert.ok(
        item.cbStock >= 0,
        `Day ${sheet.sheetDate} ${item.brandName}: C.B. must be >= 0 (got ${item.cbStock})`
      );
      assert.ok(
        item.cbStock <= item.totalStock,
        `Day ${sheet.sheetDate} ${item.brandName}: C.B. (${item.cbStock}) must be <= Total (${item.totalStock})`
      );

      // Invariant: Sales = Total - C.B. strictly >= 0
      assert.strictEqual(
        item.sales,
        item.totalStock - item.cbStock,
        `Day ${sheet.sheetDate} ${item.brandName}: Sales must equal Total - C.B.`
      );
      assert.ok(
        item.sales >= 0,
        `Day ${sheet.sheetDate} ${item.brandName}: Sales must be >= 0`
      );

      // Invariant: Amount = Sales * Rate
      assert.strictEqual(
        item.amount,
        item.sales * item.rate,
        `Day ${sheet.sheetDate} ${item.brandName}: Amount must equal Sales * Rate`
      );
      assert.ok(
        item.amount >= 0,
        `Day ${sheet.sheetDate} ${item.brandName}: Amount must be non-negative`
      );

      expectedTotalSales += item.amount;

      // Rate carryover integrity: rates must match brand catalog rate without corruption
      const matchingBrand = brands.find((b) => b.brand.id === item.brandId);
      assert.strictEqual(
        item.rate,
        matchingBrand!.rate,
        `Day ${sheet.sheetDate} ${item.brandName}: Rate must be preserved without corruption`
      );
    }

    // Financial reconciliation
    assert.strictEqual(
      sheet.totalSales,
      expectedTotalSales,
      `Day ${sheet.sheetDate}: totalSales must equal sum of line item amounts`
    );
    assert.strictEqual(
      sheet.netCounterCash,
      Math.max(0, expectedTotalSales - Number(sheet.expenses || 0)),
      `Day ${sheet.sheetDate}: netCounterCash formula must be strictly preserved`
    );

    // O.B._t = C.B._{t-1} strictly holds across every day t
    if (t > 0) {
      const prevSheet = allUpdatedSheets[t - 1];
      for (const item of sheet.items) {
        const prevItem = prevSheet.items.find(
          (pi: any) => pi.brandId === item.brandId
        );
        assert.ok(prevItem, `Previous item must exist for brandId ${item.brandId}`);
        assert.strictEqual(
          item.obStock,
          prevItem.cbStock,
          `Sequential Chain Broken! On Day ${sheet.sheetDate}, ${item.brandName} (${item.size}) O.B. (${item.obStock}) does NOT equal Day ${prevSheet.sheetDate} C.B. (${prevItem.cbStock})`
        );
      }
    }
  }

  // 5. Invariant Clamping and SystemError Verification
  const systemErrors = await db.systemError.findMany({
    where: { shopId, isResolved: false },
  });
  assert.ok(systemErrors.length >= 1, "Must log SystemError discrepancy records for clamped items");
  for (const err of systemErrors) {
    assert.match(
      err.description,
      /exceeded updated total available stock/i,
      "Error description must explain the physical clamping"
    );
    assert.strictEqual(err.shopId, shopId);
    assert.strictEqual(err.isResolved, false);
  }

  // 6. Outbox SyncJob records enqueued for each modified date
  const syncJobs = await db.syncJob.findMany({
    where: { shopId, jobType: "SHEET_JSON" },
  });
  // Day 1 + 29 subsequent days = 30 total SyncJobs created
  assert.strictEqual(
    syncJobs.length,
    30,
    "Outbox SyncJob records must be enqueued for target sheet and all 29 cascaded sheets"
  );
  const syncSheetIds = new Set(syncJobs.map((j: any) => j.sheetId));
  for (const s of allUpdatedSheets) {
    assert.ok(
      syncSheetIds.has(s.id),
      `Outbox SyncJob missing for sheetDate ${s.sheetDate} (ID: ${s.id})`
    );
  }

  // 7. Mid-Chain Secondary Audit Correction on Day 15 (overlapping cascade verification)
  // Auditor adjusts Day 15 (2026-01-15) McDowell's No.1 counts.
  // Must cascade across remaining 15 days (Day 16 to Day 30), leaving Day 1 to Day 14 untouched!
  const day15Sheet = allUpdatedSheets.find((s: any) => s.sheetDate === "2026-01-15");
  assert.ok(day15Sheet, "Day 15 sheet must exist");
  const day15McD = day15Sheet.items.find((i: any) => i.brandId === "brand-mcd-n");
  assert.ok(day15McD, "Day 15 McDowell's No.1 item must exist");

  const day14Snapshot = await db.dailySheet.findUnique({
    where: { id: allUpdatedSheets[13].id },
    include: { items: true },
  });

  const updatedDay15Items = day15Sheet.items.map((it: any) => {
    if (it.brandId === "brand-mcd-n") {
      return {
        id: it.id,
        brandId: it.brandId,
        obStock: it.obStock,
        received: it.received,
        cbStock: Math.max(5, it.cbStock - 15), // Further reduce closing balance by 15
        rate: it.rate,
      };
    }
    return {
      id: it.id,
      brandId: it.brandId,
      obStock: it.obStock,
      received: it.received,
      cbStock: it.cbStock,
      rate: it.rate,
    };
  });

  const day15CascadeResult = await cascadeService.saveAndCascadeSheet({
    shopId,
    sheetId: day15Sheet.id,
    version: day15Sheet.version,
    items: updatedDay15Items,
    expenses: 500,
    prismaClient: db,
  });

  assert.strictEqual(day15CascadeResult.success, true);
  assert.strictEqual(day15CascadeResult.cascadedCount, 15, "Must cascade across remaining 15 days (Day 16 to Day 30)");

  // Assert Days 1 to 14 were untouched
  const day14After = await db.dailySheet.findUnique({
    where: { id: allUpdatedSheets[13].id },
    include: { items: true },
  });
  assert.strictEqual(day14After.version, day14Snapshot.version, "Day 14 version must remain unchanged");
  for (const item of day14After.items) {
    const snapItem = day14Snapshot.items.find((i: any) => i.id === item.id);
    assert.strictEqual(item.cbStock, snapItem.cbStock, "Day 14 items must remain untouched");
  }

  // Assert full 30-day chain integrity is still 100% deterministic: O.B._t = C.B._{t-1} across all 30 days
  const finalSheets = await db.dailySheet.findMany({
    where: { shopId },
    orderBy: { sheetDate: "asc" },
    include: { items: true },
  });

  for (let t = 1; t < 30; t++) {
    const prev = finalSheets[t - 1];
    const curr = finalSheets[t];
    for (const b of brands) {
      const pItem = prev.items.find((i: any) => i.brandId === b.brand.id);
      const cItem = curr.items.find((i: any) => i.brandId === b.brand.id);
      assert.strictEqual(
        cItem.obStock,
        pItem.cbStock,
        `Chain invariant broken after Day 15 cascade: Day ${curr.sheetDate} O.B. (${cItem.obStock}) !== Day ${prev.sheetDate} C.B. (${pItem.cbStock}) for ${cItem.brandName}`
      );
    }
  }
});

// =========================================================================
// Suite 2: Multi-Device Concurrency Conflict Stress Test
// =========================================================================

test("Stress Test: Multi-Device Concurrency Conflict rejection (HTTP 409 & CONCURRENCY_CONFLICT)", async () => {
  const db = createMockPrisma();
  const shopId = "shop-concurrency-test";

  await db.shop.create({
    data: {
      id: shopId,
      name: "Tirumala Wines",
      area: "Ameerpet",
      ownerGoogleId: "owner-concurrency-1",
    },
  });

  const brand = await db.brand.create({
    data: {
      id: "brand-blenders-pride",
      shopId,
      name: "Blenders Pride",
      size: "Q",
      packMultiplier: 12,
      displayOrder: 1,
    },
  });

  const sheet = await db.dailySheet.create({
    data: {
      id: "sheet-concurrent-01",
      shopId,
      sheetDate: "2026-01-15",
      version: 1,
      expenses: 200,
    },
  });

  const item = await db.sheetItem.create({
    data: {
      id: "item-concurrent-01",
      sheetId: sheet.id,
      brandId: brand.id,
      brandName: brand.name,
      size: brand.size,
      obStock: 50,
      received: 20,
      totalStock: 70,
      cbStock: 40,
      sales: 30,
      rate: 260,
      amount: 7800,
    },
  });

  // Client A and Client B both load the sheet at version 1
  const clientAVersion = 1;
  const clientBVersion = 1;

  // 1. Client A submits changes first: sets C.B. to 35
  const clientAItems = [
    {
      id: item.id,
      brandId: brand.id,
      brandName: brand.name,
      size: brand.size,
      obStock: 50,
      received: 20,
      cbStock: 35,
      rate: 260,
    },
  ];

  const clientAResult = await cascadeService.saveAndCascadeSheet({
    shopId,
    sheetId: sheet.id,
    version: clientAVersion,
    items: clientAItems,
    expenses: 200,
    prismaClient: db,
  });

  assert.strictEqual(clientAResult.success, true, "Client A save must succeed");
  assert.strictEqual(clientAResult.sheet.version, 2, "Sheet version must increment to 2");

  // 2. Client B submits changes with stale version 1: attempts to set C.B. to 10
  const clientBItems = [
    {
      id: item.id,
      brandId: brand.id,
      brandName: brand.name,
      size: brand.size,
      obStock: 50,
      received: 20,
      cbStock: 10,
      rate: 260,
    },
  ];

  await assert.rejects(
    async () => {
      await cascadeService.saveAndCascadeSheet({
        shopId,
        sheetId: sheet.id,
        version: clientBVersion, // Stale version 1!
        items: clientBItems,
        expenses: 200,
        prismaClient: db,
      });
    },
    (err: any) => {
      assert.ok(err instanceof ConcurrencyConflictError, "Must be ConcurrencyConflictError");
      assert.strictEqual(err.statusCode, 409, "Must return HTTP 409 status code");
      assert.strictEqual(err.code, "CONCURRENCY_CONFLICT", "Must have CONCURRENCY_CONFLICT code");
      assert.match(err.message, /modified on another device/i);
      return true;
    },
    "Stale version write from Client B must be rejected with 409 Conflict"
  );

  // 3. Verify Client A's data was NOT overwritten
  const verifySheet = await db.dailySheet.findUnique({
    where: { id: sheet.id },
    include: { items: true },
  });
  const verifyItem = verifySheet.items[0];
  assert.strictEqual(verifyItem.cbStock, 35, "Client A's C.B. (35) must be strictly preserved");
  assert.strictEqual(verifySheet.version, 2, "Version must remain at 2");

  // 4. API Route Layer Verification (PUT /api/sheets/[id])
  const session = { user: { googleSub: "owner-concurrency-1", shopId } };
  const mockRequestB = new Request(`http://localhost:3000/api/sheets/${sheet.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      version: 1, // Stale version!
      items: clientBItems,
      expenses: 200,
    }),
  });

  const apiResponse = await handlePutSheet(mockRequestB, { id: sheet.id }, { session, prismaClient: db });
  assert.strictEqual(apiResponse.status, 409, "API response must return status 409");
  const apiBody = await apiResponse.json();
  assert.strictEqual(apiBody.code, "CONCURRENCY_CONFLICT");
  assert.match(apiBody.error, /modified on another device/i);
});

test("Stress Test: High-Concurrency Burst (10 concurrent counter writes to single sheet)", async () => {
  const db = createMockPrisma();
  const shopId = "shop-burst-concurrency";

  await db.shop.create({
    data: {
      id: shopId,
      name: "Varun Wines",
      area: "Kukatpally",
      ownerGoogleId: "owner-burst-1",
    },
  });

  const brand = await db.brand.create({
    data: {
      id: "brand-burst-mcd",
      shopId,
      name: "McDowell's No.1",
      size: "Q",
      packMultiplier: 12,
      displayOrder: 1,
    },
  });

  const sheet = await db.dailySheet.create({
    data: {
      id: "sheet-burst-01",
      shopId,
      sheetDate: "2026-01-20",
      version: 1,
      expenses: 300,
    },
  });

  const item = await db.sheetItem.create({
    data: {
      id: "item-burst-01",
      sheetId: sheet.id,
      brandId: brand.id,
      brandName: brand.name,
      size: brand.size,
      obStock: 100,
      received: 20,
      totalStock: 120,
      cbStock: 80,
      sales: 40,
      rate: 190,
      amount: 7600,
    },
  });

  // Launch 10 simultaneous saves all claiming version 1
  const promises = Array.from({ length: 10 }, (_, i) => {
    return cascadeService.saveAndCascadeSheet({
      shopId,
      sheetId: sheet.id,
      version: 1,
      items: [
        {
          id: item.id,
          brandId: brand.id,
          brandName: brand.name,
          size: brand.size,
          obStock: 100,
          received: 20,
          cbStock: 80 - i, // Different count
          rate: 190,
        },
      ],
      expenses: 300,
      prismaClient: db,
    });
  });

  const results = await Promise.allSettled(promises);
  const fulfilled = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");

  // In this mock transaction environment, exactly 1 succeeds and 9 are rejected with ConcurrencyConflictError
  assert.strictEqual(fulfilled.length, 1, "Exactly one concurrent save must succeed");
  assert.strictEqual(rejected.length, 9, "9 concurrent saves must be rejected");

  for (const rej of rejected) {
    if (rej.status === "rejected") {
      assert.ok(
        rej.reason instanceof ConcurrencyConflictError,
        "Rejection reason must be ConcurrencyConflictError"
      );
    }
  }

  const finalSheet = await db.dailySheet.findUnique({
    where: { id: sheet.id },
  });
  assert.strictEqual(finalSheet.version, 2, "Final sheet version must be exactly 2");
});

// =========================================================================
// Suite 3: Dry-Day Rollover Chain across Month & Holiday Boundaries
// =========================================================================

test("Stress Test: Dry-Day Rollover Chain across Month Boundaries (Dec 31 to Jan 2)", async () => {
  const db = createMockPrisma();
  const shopId = "shop-rollover-newyear";

  await db.shop.create({
    data: {
      id: shopId,
      name: "Sri Venkateswara Wines",
      area: "Alwal",
      ownerGoogleId: "owner-newyear-1",
    },
  });

  const brandWhisky = await db.brand.create({
    data: {
      id: "brand-antiquity",
      shopId,
      name: "Antiquity Blue",
      size: "Q",
      packMultiplier: 12,
      displayOrder: 1,
    },
  });

  const brandBeer = await db.brand.create({
    data: {
      id: "brand-tuborg",
      shopId,
      name: "Tuborg Strong",
      size: "", // Beer
      packMultiplier: 12,
      displayOrder: 2,
    },
  });

  // Dec 31, 2025: Active sales day
  const dec31Sheet = await db.dailySheet.create({
    data: {
      id: "sheet-2025-12-31",
      shopId,
      sheetDate: "2025-12-31",
      status: "SAVED",
      version: 2,
      totalSales: 15400,
      expenses: 800,
      netCounterCash: 14600,
    },
  });

  await db.sheetItem.create({
    data: {
      id: "item-dec31-whisky",
      sheetId: dec31Sheet.id,
      brandId: brandWhisky.id,
      brandName: brandWhisky.name,
      size: brandWhisky.size,
      obStock: 45,
      received: 30,
      totalStock: 75,
      cbStock: 28, // Closing stock is 28
      sales: 47,
      rate: 240, // Rate is 240
      amount: 11280,
    },
  });

  await db.sheetItem.create({
    data: {
      id: "item-dec31-beer",
      sheetId: dec31Sheet.id,
      brandId: brandBeer.id,
      brandName: brandBeer.name,
      size: brandBeer.size,
      obStock: 60,
      received: 40,
      totalStock: 100,
      cbStock: 77, // Closing stock is 77
      sales: 23,
      rate: 180, // Rate is 180
      amount: 4140,
    },
  });

  // Note: 2026-01-01 is a New Year Dry Day / Holiday. No sheet is generated for 2026-01-01!
  // Shop reopens on 2026-01-02.
  const jan2GenResult = await generationService.generateOrGetSheet({
    shopId,
    sheetDate: "2026-01-02",
    prismaClient: db,
  });

  assert.strictEqual(jan2GenResult.isNew, true, "Jan 2 sheet should be newly generated");
  const jan2Sheet = jan2GenResult.sheet;
  assert.strictEqual(jan2Sheet.sheetDate, "2026-01-02");

  const jan2Whisky = jan2Sheet.items.find((i: any) => i.brandId === brandWhisky.id);
  const jan2Beer = jan2Sheet.items.find((i: any) => i.brandId === brandBeer.id);

  assert.ok(jan2Whisky, "Jan 2 must have Antiquity Blue row");
  assert.ok(jan2Beer, "Jan 2 must have Tuborg Strong row");

  // Invariant 1: O.B. does NOT collapse to 0 across the skipped dry day
  assert.strictEqual(
    jan2Whisky.obStock,
    28,
    "Antiquity Blue O.B. must equal Dec 31 C.B. (28), NOT collapse to 0"
  );
  assert.strictEqual(
    jan2Beer.obStock,
    77,
    "Tuborg Beer O.B. must equal Dec 31 C.B. (77), NOT collapse to 0"
  );

  // Invariant 2: Prior rates carried over without corruption
  assert.strictEqual(
    jan2Whisky.rate,
    240,
    "Prior rate of 240 must carry over into Jan 2 sheet"
  );
  assert.strictEqual(
    jan2Beer.rate,
    180,
    "Prior beer rate of 180 must carry over into Jan 2 sheet"
  );

  // Invariant 3: Received is initialized to 0, C.B. is initialized to 0 (waiting for counter count), Sales = 0
  assert.strictEqual(jan2Whisky.received, 0);
  assert.strictEqual(jan2Whisky.cbStock, 0);
  assert.strictEqual(jan2Whisky.sales, 0);
  assert.strictEqual(jan2Whisky.amount, 0);
});

test("Stress Test: Multi-Day Gap Rollover across Election & Republic Day Dry Days (Jan 24 to Jan 27)", async () => {
  const db = createMockPrisma();
  const shopId = "shop-drydays-gap";

  await db.shop.create({
    data: {
      id: shopId,
      name: "Kakatiya Wines",
      area: "Hanamkonda",
      ownerGoogleId: "owner-gap-1",
    },
  });

  const brandRum = await db.brand.create({
    data: {
      id: "brand-old-monk",
      shopId,
      name: "Old Monk",
      size: "Q",
      packMultiplier: 12,
      displayOrder: 1,
    },
  });

  // Jan 24, 2026: Saturday open
  const jan24Sheet = await db.dailySheet.create({
    data: {
      id: "sheet-2026-01-24",
      shopId,
      sheetDate: "2026-01-24",
      status: "SAVED",
      version: 1,
    },
  });

  await db.sheetItem.create({
    data: {
      id: "item-jan24-rum",
      sheetId: jan24Sheet.id,
      brandId: brandRum.id,
      brandName: brandRum.name,
      size: brandRum.size,
      obStock: 50,
      received: 15,
      totalStock: 65,
      cbStock: 42,
      sales: 23,
      rate: 160,
      amount: 3680,
    },
  });

  // Jan 25 (Sunday closure), Jan 26 (Republic Day dry day): NO SHEETS
  // Reopen on Jan 27:
  const jan27Result = await generationService.generateOrGetSheet({
    shopId,
    sheetDate: "2026-01-27",
    prismaClient: db,
  });

  const jan27Sheet = jan27Result.sheet;
  const jan27Rum = jan27Sheet.items.find((i: any) => i.brandId === brandRum.id);

  assert.strictEqual(jan27Rum.obStock, 42, "O.B. must carry forward across 3-day holiday gap");
  assert.strictEqual(jan27Rum.rate, 160, "Rate must carry forward across 3-day holiday gap");
});

test("Stress Test: Dynamic Brand introduction mid-chain with historical cascade carry-over", async () => {
  const db = createMockPrisma();
  const shopId = "shop-dynamic-brand";

  await db.shop.create({
    data: {
      id: shopId,
      name: "Nandi Wines",
      area: "Dilsukhnagar",
      ownerGoogleId: "owner-dyn-1",
    },
  });

  const brandA = await db.brand.create({
    data: {
      id: "brand-a",
      shopId,
      name: "Mansion House",
      size: "Q",
      packMultiplier: 12,
      displayOrder: 1,
    },
  });

  // Create Day 1 (2026-02-01) and Day 2 (2026-02-02) with Brand A
  const day1 = await db.dailySheet.create({
    data: {
      id: "sheet-feb-01",
      shopId,
      sheetDate: "2026-02-01",
      version: 1,
    },
  });
  await db.sheetItem.create({
    data: {
      id: "item-feb01-a",
      sheetId: day1.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: brandA.size,
      obStock: 20,
      received: 10,
      totalStock: 30,
      cbStock: 15,
      sales: 15,
      rate: 210,
      amount: 3150,
    },
  });

  const day2 = await db.dailySheet.create({
    data: {
      id: "sheet-feb-02",
      shopId,
      sheetDate: "2026-02-02",
      version: 1,
    },
  });
  await db.sheetItem.create({
    data: {
      id: "item-feb02-a",
      sheetId: day2.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: brandA.size,
      obStock: 15,
      received: 5,
      totalStock: 20,
      cbStock: 10,
      sales: 10,
      rate: 210,
      amount: 2100,
    },
  });

  // Now, user adds a brand B (Budweiser Beer) to Day 1 retroactively during audit
  const brandB = await db.brand.create({
    data: {
      id: "brand-b",
      shopId,
      name: "Budweiser Magnum",
      size: "", // Beer
      packMultiplier: 12,
      displayOrder: 2,
    },
  });

  const updatedDay1Items = [
    {
      id: "item-feb01-a",
      brandId: brandA.id,
      brandName: brandA.name,
      size: brandA.size,
      obStock: 20,
      received: 10,
      cbStock: 15,
      rate: 210,
    },
    {
      brandId: brandB.id,
      brandName: brandB.name,
      size: brandB.size,
      obStock: 30,
      received: 20,
      cbStock: 35, // 15 sold
      rate: 220,
    },
  ];

  const cascadeRes = await cascadeService.saveAndCascadeSheet({
    shopId,
    sheetId: day1.id,
    version: day1.version,
    items: updatedDay1Items,
    expenses: 100,
    prismaClient: db,
  });

  assert.strictEqual(cascadeRes.success, true);
  assert.strictEqual(cascadeRes.cascadedCount, 1);

  // Verify Day 2 automatically received Brand B via cascade propagation!
  const day2Updated = await db.dailySheet.findUnique({
    where: { id: day2.id },
    include: { items: true },
  });

  const day2BrandB = day2Updated.items.find((i: any) => i.brandId === brandB.id);
  assert.ok(day2BrandB, "Day 2 must automatically receive brand B row from Day 1 cascade propagation");
  assert.strictEqual(day2BrandB.obStock, 35, "Day 2 O.B. for brand B must match Day 1 C.B. (35)");
  assert.strictEqual(day2BrandB.rate, 220, "Day 2 Rate for brand B must match Day 1 rate (220)");
});

test("Stress Test: Multi-Year Leap Day Rollover across Month Boundaries (Feb 28 -> Feb 29 -> Mar 1, 2028)", async () => {
  const db = createMockPrisma();
  const shopId = "shop-leapyear-2028";

  await db.shop.create({
    data: {
      id: shopId,
      name: "Leap Year Regency Wines",
      area: "Banjara Hills",
      ownerGoogleId: "owner-leap-2028",
    },
  });

  const brandWhisky = await db.brand.create({
    data: {
      id: "brand-glenfiddich",
      shopId,
      name: "Glenfiddich 12",
      size: "Q",
      packMultiplier: 12,
      displayOrder: 1,
    },
  });

  const brandBeer = await db.brand.create({
    data: {
      id: "brand-corona",
      shopId,
      name: "Corona Extra",
      size: "", // Beer
      packMultiplier: 24,
      displayOrder: 2,
    },
  });

  // Feb 28, 2028 (Day before leap day in leap year 2028)
  const feb28Sheet = await db.dailySheet.create({
    data: {
      id: "sheet-2028-02-28",
      shopId,
      sheetDate: "2028-02-28",
      status: "SAVED",
      version: 1,
      expenses: 400,
    },
  });

  await db.sheetItem.create({
    data: {
      id: "item-feb28-whisky",
      sheetId: feb28Sheet.id,
      brandId: brandWhisky.id,
      brandName: brandWhisky.name,
      size: brandWhisky.size,
      obStock: 50,
      received: 20,
      totalStock: 70,
      cbStock: 45, // C.B. is 45
      sales: 25,
      rate: 850,
      amount: 21250,
    },
  });

  await db.sheetItem.create({
    data: {
      id: "item-feb28-beer",
      sheetId: feb28Sheet.id,
      brandId: brandBeer.id,
      brandName: brandBeer.name,
      size: brandBeer.size,
      obStock: 100,
      received: 50,
      totalStock: 150,
      cbStock: 80, // C.B. is 80
      sales: 70,
      rate: 220,
      amount: 15400,
    },
  });

  // Step 1: Generate Leap Day Sheet (2028-02-29)
  const feb29Gen = await generationService.generateOrGetSheet({
    shopId,
    sheetDate: "2028-02-29",
    prismaClient: db,
  });

  assert.strictEqual(feb29Gen.isNew, true, "Leap day sheet generation must be isNew: true");
  const feb29Sheet = feb29Gen.sheet;
  assert.strictEqual(feb29Sheet.sheetDate, "2028-02-29");

  const feb29Whisky = feb29Sheet.items.find((i: any) => i.brandId === brandWhisky.id);
  const feb29Beer = feb29Sheet.items.find((i: any) => i.brandId === brandBeer.id);

  // Carryover check: O.B. matches Feb 28 C.B.
  assert.strictEqual(feb29Whisky.obStock, 45, "Feb 29 Whisky O.B. must carry over from Feb 28 C.B. (45)");
  assert.strictEqual(feb29Whisky.rate, 850, "Feb 29 Whisky rate must carry over (850)");
  assert.strictEqual(feb29Beer.obStock, 80, "Feb 29 Beer O.B. must carry over from Feb 28 C.B. (80)");
  assert.strictEqual(feb29Beer.rate, 220, "Feb 29 Beer rate must carry over (220)");

  // Cashier records counts on Leap Day (Feb 29):
  // Whisky: O.B.=45, Rec=10, Total=55, C.B.=35, Sales=20
  // Beer: O.B.=80, Rec=30, Total=110, C.B.=60, Sales=50
  const feb29ItemsToSave = [
    {
      id: feb29Whisky.id,
      brandId: brandWhisky.id,
      obStock: 45,
      received: 10,
      cbStock: 35,
      rate: 850,
    },
    {
      id: feb29Beer.id,
      brandId: brandBeer.id,
      obStock: 80,
      received: 30,
      cbStock: 60,
      rate: 220,
    },
  ];

  await cascadeService.saveAndCascadeSheet({
    shopId,
    sheetId: feb29Sheet.id,
    version: feb29Sheet.version,
    items: feb29ItemsToSave,
    expenses: 500,
    prismaClient: db,
  });

  // Step 2: Generate March 1 Sheet (2028-03-01) across leap day month boundary
  const mar1Gen = await generationService.generateOrGetSheet({
    shopId,
    sheetDate: "2028-03-01",
    prismaClient: db,
  });

  assert.strictEqual(mar1Gen.isNew, true, "March 1 sheet generation must be isNew: true");
  const mar1Sheet = mar1Gen.sheet;
  assert.strictEqual(mar1Sheet.sheetDate, "2028-03-01");

  const mar1Whisky = mar1Sheet.items.find((i: any) => i.brandId === brandWhisky.id);
  const mar1Beer = mar1Sheet.items.find((i: any) => i.brandId === brandBeer.id);

  assert.strictEqual(mar1Whisky.obStock, 35, "Mar 1 Whisky O.B. must carry over from Feb 29 C.B. (35)");
  assert.strictEqual(mar1Whisky.rate, 850, "Mar 1 Whisky rate must carry over (850)");
  assert.strictEqual(mar1Beer.obStock, 60, "Mar 1 Beer O.B. must carry over from Feb 29 C.B. (60)");
  assert.strictEqual(mar1Beer.rate, 220, "Mar 1 Beer rate must carry over (220)");

  // Step 3: Historical Audit Correction on Feb 28 cascading through Feb 29 and Mar 1
  // Reduce Feb 28 Whisky C.B. from 45 to 25
  const auditFeb28Whisky = {
    id: "item-feb28-whisky",
    brandId: brandWhisky.id,
    obStock: 50,
    received: 20,
    cbStock: 25, // Reduced from 45 to 25
    rate: 850,
  };
  const auditFeb28Beer = {
    id: "item-feb28-beer",
    brandId: brandBeer.id,
    obStock: 100,
    received: 50,
    cbStock: 80,
    rate: 220,
  };

  const feb28AuditResult = await cascadeService.saveAndCascadeSheet({
    shopId,
    sheetId: feb28Sheet.id,
    version: 1,
    items: [auditFeb28Whisky, auditFeb28Beer],
    expenses: 400,
    prismaClient: db,
  });

  assert.strictEqual(feb28AuditResult.success, true);
  assert.strictEqual(feb28AuditResult.cascadedCount, 2, "Must cascade through Feb 29 and Mar 1");

  // Verify Feb 29 updated O.B.
  const feb29After = await db.dailySheet.findUnique({
    where: { id: feb29Sheet.id },
    include: { items: true },
  });
  const feb29WhiskyAfter = feb29After.items.find((i: any) => i.brandId === brandWhisky.id);
  assert.strictEqual(feb29WhiskyAfter.obStock, 25, "Feb 29 Whisky O.B. updated to 25");
  assert.strictEqual(feb29WhiskyAfter.totalStock, 35);
  assert.strictEqual(feb29WhiskyAfter.cbStock, 35);
  assert.strictEqual(feb29WhiskyAfter.sales, 0);

  // Verify Mar 1 updated O.B.
  const mar1After = await db.dailySheet.findUnique({
    where: { id: mar1Sheet.id },
    include: { items: true },
  });
  const mar1WhiskyAfter = mar1After.items.find((i: any) => i.brandId === brandWhisky.id);
  assert.strictEqual(mar1WhiskyAfter.obStock, 35, "Mar 1 Whisky O.B. updated to Feb 29 C.B. (35)");
});

