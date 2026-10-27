// ==========================================
// Test Suite: Milestone 5 - Atomic Cascade Engine & Invariant Inversion Resolver
// Wine Shop Retail Ledger System
// ==========================================

import { test } from "node:test";
import assert from "node:assert";
import {
  cascadeService,
  ConcurrencyConflictError,
  CascadeError,
} from "../src/services/cascade-service.ts";
import { PUT as handlePutSheet } from "../src/app/api/sheets/[id]/route.ts";
import { PUT as handlePutSheetsRoot } from "../src/app/api/sheets/route.ts";
import { POST as handlePostSheetSave } from "../src/app/api/sheets/[id]/save/route.ts";

/**
 * Creates an in-memory mock Prisma client supporting Shop, Brand, DailySheet,
 * SheetItem, SystemError, and SyncJob models.
 */
function createMockPrisma() {
  const shops: any[] = [];
  const brands: any[] = [];
  const sheets: any[] = [];
  const sheetItems: any[] = [];
  const systemErrors: any[] = [];
  const syncJobs: any[] = [];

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
        return record;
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
          return ownerMatch ? match : null;
        }
        if (where?.OR) {
          return (
            shops.find((s) =>
              where.OR.some(
                (cond: any) =>
                  (cond.ownerGoogleId && s.ownerGoogleId === cond.ownerGoogleId) ||
                  (cond.userId && s.userId === cond.userId)
              )
            ) || null
          );
        }
        if (where?.ownerGoogleId) {
          return shops.find((s) => s.ownerGoogleId === where.ownerGoogleId) || null;
        }
        if (where?.id) {
          return shops.find((s) => s.id === where.id) || null;
        }
        return null;
      },
      findUnique: async ({ where }: any) => {
        if (where?.id) return shops.find((s) => s.id === where.id) || null;
        if (where?.ownerGoogleId)
          return shops.find((s) => s.ownerGoogleId === where.ownerGoogleId) || null;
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
        return record;
      },
      findMany: async ({ where }: any) => {
        return brands
          .filter((b) => !where?.shopId || b.shopId === where.shopId)
          .map((b) => ({ ...b }));
      },
      findUnique: async ({ where }: any) => {
        return brands.find((b) => b.id === where?.id) || null;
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
    },

    $transaction: async (fn: any) => {
      return await fn(db);
    },
  };

  return db;
}

// ==========================================
// Test 1: Optimistic Concurrency Control
// ==========================================

test("Optimistic Concurrency: save with stale version rejects with 409 Conflict", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Test Wines", area: "Nawabpet", ownerGoogleId: "google-occ-1" },
  });
  const sheet = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-10", version: 2 },
  });

  // Client attempts to save providing stale version 1
  await assert.rejects(
    async () => {
      await cascadeService.saveAndCascadeSheet({
        shopId: shop.id,
        sheetId: sheet.id,
        version: 1, // Stale! DB is at version 2
        items: [],
        prismaClient: db,
      });
    },
    (err: any) => {
      assert.strictEqual(err.statusCode, 409);
      assert.strictEqual(err.code, "CONCURRENCY_CONFLICT");
      assert.strictEqual(
        err.message,
        "This sheet was modified on another device. Please refresh to load the latest data before saving."
      );
      return true;
    }
  );

  // Assert sheet version has NOT been modified
  const currentSheet = await db.dailySheet.findUnique({ where: { id: sheet.id } });
  assert.strictEqual(currentSheet.version, 2);
});

// ==========================================
// Test 2: Historical Chronological Cascade
// ==========================================

test("Historical Cascade: modifying Jan 10 C.B. correctly cascades to Jan 11 O.B. and Jan 12 O.B.", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Cascade Shop", area: "City", ownerGoogleId: "google-cas-1" },
  });
  const brandA = await db.brand.create({
    data: { shopId: shop.id, name: "Royal Stag", size: "Q", packMultiplier: 12 },
  });

  // Setup 3 consecutive days
  // Jan 10: O.B.=0, Rec=25, Total=25, C.B.=20, Sales=5, Rate=100, Amount=500
  const sheet10 = await db.dailySheet.create({
    data: {
      shopId: shop.id,
      sheetDate: "2026-01-10",
      version: 1,
      totalSales: 500,
      netCounterCash: 500,
    },
  });
  const item10 = await db.sheetItem.create({
    data: {
      sheetId: sheet10.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: brandA.size,
      obStock: 0,
      received: 25,
      totalStock: 25,
      cbStock: 20,
      sales: 5,
      rate: 100,
      amount: 500,
    },
  });

  // Jan 11: O.B.=20, Rec=10, Total=30, C.B.=18, Sales=12, Rate=100, Amount=1200
  const sheet11 = await db.dailySheet.create({
    data: {
      shopId: shop.id,
      sheetDate: "2026-01-11",
      version: 1,
      totalSales: 1200,
      netCounterCash: 1200,
    },
  });
  const item11 = await db.sheetItem.create({
    data: {
      sheetId: sheet11.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: brandA.size,
      obStock: 20,
      received: 10,
      totalStock: 30,
      cbStock: 18,
      sales: 12,
      rate: 100,
      amount: 1200,
    },
  });

  // Jan 12: O.B.=18, Rec=5, Total=23, C.B.=15, Sales=8, Rate=100, Amount=800
  const sheet12 = await db.dailySheet.create({
    data: {
      shopId: shop.id,
      sheetDate: "2026-01-12",
      version: 1,
      totalSales: 800,
      netCounterCash: 800,
    },
  });
  const item12 = await db.sheetItem.create({
    data: {
      sheetId: sheet12.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: brandA.size,
      obStock: 18,
      received: 5,
      totalStock: 23,
      cbStock: 15,
      sales: 8,
      rate: 100,
      amount: 800,
    },
  });

  // Shop owner edits Jan 10 C.B. from 20 to 22 (Sales decreases from 5 to 3)
  const result = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: sheet10.id,
    version: 1,
    items: [
      {
        id: item10.id,
        brandId: brandA.id,
        brandName: brandA.name,
        size: brandA.size,
        obStock: 0,
        received: 25,
        cbStock: 22, // Modified
        rate: 100,
      },
    ],
    expenses: 50,
    prismaClient: db,
  });

  assert.strictEqual(result.success, true);
  assert.strictEqual(result.cascadedCount, 2); // Jan 11 and Jan 12
  assert.strictEqual(result.errorsLogged, 0);

  // 1. Verify Jan 10 Target Sheet
  const updated10 = await db.dailySheet.findUnique({
    where: { id: sheet10.id },
    include: { items: true },
  });
  assert.strictEqual(updated10.version, 2);
  assert.strictEqual(updated10.totalSales, 300); // 3 sales * 100
  assert.strictEqual(updated10.expenses, 50);
  assert.strictEqual(updated10.netCounterCash, 250); // 300 - 50
  assert.strictEqual(updated10.items[0].cbStock, 22);
  assert.strictEqual(updated10.items[0].sales, 3);
  assert.strictEqual(updated10.items[0].amount, 300);

  // 2. Verify Jan 11 Cascaded Sheet: O.B. should be Jan 10 C.B. (22)
  const updated11 = await db.dailySheet.findUnique({
    where: { id: sheet11.id },
    include: { items: true },
  });
  assert.strictEqual(updated11.version, 2);
  const it11 = updated11.items[0];
  assert.strictEqual(it11.obStock, 22); // Cascaded forward!
  assert.strictEqual(it11.totalStock, 32); // 22 + 10 received
  assert.strictEqual(it11.cbStock, 18); // Preserved recorded C.B.
  assert.strictEqual(it11.sales, 14); // 32 - 18
  assert.strictEqual(it11.amount, 1400); // 14 * 100
  assert.strictEqual(updated11.totalSales, 1400);

  // 3. Verify Jan 12 Cascaded Sheet: O.B. should be Jan 11 C.B. (18)
  const updated12 = await db.dailySheet.findUnique({
    where: { id: sheet12.id },
    include: { items: true },
  });
  assert.strictEqual(updated12.version, 2);
  const it12 = updated12.items[0];
  assert.strictEqual(it12.obStock, 18); // Jan 11 C.B.
  assert.strictEqual(it12.totalStock, 23); // 18 + 5
  assert.strictEqual(it12.cbStock, 15);
  assert.strictEqual(it12.sales, 8);
  assert.strictEqual(it12.amount, 800);
});

// ==========================================
// Test 3: Invariant Inversion Trap Resolver & Physical Clamping
// ==========================================

test("Invariant Inversion Trap: Jan 10 C.B. reduced -> Jan 11 C.B. clamped to Total, Sales=0, and SystemError logged", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Trap Shop", area: "City", ownerGoogleId: "google-trap-1" },
  });
  const brandA = await db.brand.create({
    data: { shopId: shop.id, name: "Blenders Pride", size: "P", packMultiplier: 24 },
  });

  // Jan 10: Total=25, C.B.=20
  const sheet10 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-10", version: 1 },
  });
  const item10 = await db.sheetItem.create({
    data: {
      sheetId: sheet10.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: brandA.size,
      obStock: 0,
      received: 25,
      totalStock: 25,
      cbStock: 20,
      sales: 5,
      rate: 200,
      amount: 1000,
    },
  });

  // Jan 11: O.B.=20, Rec=0, Total=20, recorded C.B.=15 (Sales=5)
  const sheet11 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-11", version: 1 },
  });
  const item11 = await db.sheetItem.create({
    data: {
      sheetId: sheet11.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: brandA.size,
      obStock: 20,
      received: 0,
      totalStock: 20,
      cbStock: 15,
      sales: 5,
      rate: 200,
      amount: 1000,
    },
  });

  // Owner edits Jan 10 C.B. from 20 down to 5!
  // Jan 11 new O.B. becomes 5, new Total becomes 5 + 0 = 5.
  // But Jan 11 recorded C.B. was 15! Inversion: 15 > 5.
  const result = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: sheet10.id,
    version: 1,
    items: [
      {
        id: item10.id,
        brandId: brandA.id,
        brandName: brandA.name,
        size: brandA.size,
        obStock: 0,
        received: 25,
        cbStock: 5, // Drastically reduced
        rate: 200,
      },
    ],
    prismaClient: db,
  });

  assert.strictEqual(result.success, true);
  assert.strictEqual(result.cascadedCount, 1);
  assert.strictEqual(result.errorsLogged, 1);

  // Assert Jan 11 was physically clamped to Total (5)
  const updated11 = await db.dailySheet.findUnique({
    where: { id: sheet11.id },
    include: { items: true },
  });
  const it11 = updated11.items[0];
  assert.strictEqual(it11.obStock, 5);
  assert.strictEqual(it11.totalStock, 5);
  assert.strictEqual(it11.cbStock, 5); // Clamped from 15 down to 5!
  assert.strictEqual(it11.sales, 0); // Forced 0 to protect from negative corruption
  assert.strictEqual(it11.amount, 0); // Forced 0
  assert.strictEqual(updated11.totalSales, 0);
  assert.strictEqual(updated11.version, 2);

  // Assert SystemError discrepancy was logged
  const errors = await db.systemError.findMany({
    where: { sheetId: sheet11.id, isResolved: false },
  });
  assert.strictEqual(errors.length, 1);
  const err = errors[0];
  assert.strictEqual(err.shopId, shop.id);
  assert.strictEqual(err.sheetDate, "2026-01-11");
  assert.strictEqual(err.brandName, "Blenders Pride");
  assert.strictEqual(err.size, "P");
  assert.strictEqual(err.isResolved, false);
  assert.strictEqual(
    err.description,
    "Cascaded count conflict: Closing balance (15) exceeded updated total available stock (5). Stock count clamped to 5."
  );
});

// ==========================================
// Test 4: Error Auto-Resolution
// ==========================================

test("Error Auto-Resolution: correcting counts on Jan 11 resolves the SystemError", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Resolve Shop", area: "City", ownerGoogleId: "google-res-1" },
  });
  const brandA = await db.brand.create({
    data: { shopId: shop.id, name: "Antiquity", size: "Q", packMultiplier: 12 },
  });

  // Sheet 11 has an existing unresolved SystemError from earlier cascade
  const sheet11 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-11", version: 2 },
  });
  const item11 = await db.sheetItem.create({
    data: {
      sheetId: sheet11.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: brandA.size,
      obStock: 5,
      received: 0,
      totalStock: 5,
      cbStock: 5,
      sales: 0,
      rate: 300,
      amount: 0,
    },
  });

  await db.systemError.create({
    data: {
      shopId: shop.id,
      sheetId: sheet11.id,
      sheetDate: "2026-01-11",
      brandName: brandA.name,
      size: brandA.size,
      description:
        "Cascaded count conflict: Closing balance (15) exceeded updated total available stock (5). Stock count clamped to 5.",
      isResolved: false,
    },
  });

  // Worker opens Jan 11 and enters corrected closing stock of 3 (0 <= 3 <= 5)
  const saveResult = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: sheet11.id,
    version: 2,
    items: [
      {
        id: item11.id,
        brandId: brandA.id,
        brandName: brandA.name,
        size: brandA.size,
        obStock: 5,
        received: 0,
        cbStock: 3, // Corrected! (0 <= 3 <= 5)
        rate: 300,
      },
    ],
    prismaClient: db,
  });

  assert.strictEqual(saveResult.success, true);

  // Assert the SystemError has been auto-resolved!
  const unresolvedErrors = await db.systemError.findMany({
    where: { sheetId: sheet11.id, isResolved: false },
  });
  assert.strictEqual(unresolvedErrors.length, 0);

  const resolvedErrors = await db.systemError.findMany({
    where: { sheetId: sheet11.id, isResolved: true },
  });
  assert.strictEqual(resolvedErrors.length, 1);
  assert.strictEqual(resolvedErrors[0].isResolved, true);
});

// ==========================================
// Test 5: Newly Added Brand Propagation into Historical Cascades
// ==========================================

test("Newly added brand propagation: new brand on Jan 10 gets propagated into existing Jan 11 sheet", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Propagate Shop", area: "City", ownerGoogleId: "google-prop-1" },
  });
  const brandOld = await db.brand.create({
    data: { shopId: shop.id, name: "8 P.M.", size: "Q", packMultiplier: 12 },
  });
  const brandNew = await db.brand.create({
    data: { shopId: shop.id, name: "Johny Walker", size: "Q", packMultiplier: 12 },
  });

  // Jan 10 currently only has brandOld
  const sheet10 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-10", version: 1 },
  });
  await db.sheetItem.create({
    data: {
      sheetId: sheet10.id,
      brandId: brandOld.id,
      brandName: brandOld.name,
      size: brandOld.size,
      obStock: 10,
      received: 0,
      totalStock: 10,
      cbStock: 8,
      sales: 2,
      rate: 150,
      amount: 300,
    },
  });

  // Jan 11 currently also only has brandOld
  const sheet11 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-11", version: 1 },
  });
  await db.sheetItem.create({
    data: {
      sheetId: sheet11.id,
      brandId: brandOld.id,
      brandName: brandOld.name,
      size: brandOld.size,
      obStock: 8,
      received: 0,
      totalStock: 8,
      cbStock: 5,
      sales: 3,
      rate: 150,
      amount: 450,
    },
  });

  // Owner saves Jan 10 adding inventory for newly catalogued brandNew:
  // O.B.=0, Received=12, C.B.=10, Rate=2000
  const result = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: sheet10.id,
    version: 1,
    items: [
      {
        brandId: brandOld.id,
        brandName: brandOld.name,
        size: brandOld.size,
        obStock: 10,
        received: 0,
        cbStock: 8,
        rate: 150,
      },
      {
        brandId: brandNew.id,
        brandName: brandNew.name,
        size: brandNew.size,
        obStock: 0,
        received: 12,
        cbStock: 10, // 10 bottles remaining at end of Jan 10
        rate: 2000,
      },
    ],
    prismaClient: db,
  });

  assert.strictEqual(result.success, true);
  assert.strictEqual(result.cascadedCount, 1);

  // Assert brandNew was automatically propagated into existing Jan 11 sheet!
  const updated11 = await db.dailySheet.findUnique({
    where: { id: sheet11.id },
    include: { items: true },
  });
  assert.strictEqual(updated11.items.length, 2);

  const propagatedItem = updated11.items.find((i: any) => i.brandId === brandNew.id);
  assert.ok(propagatedItem, "brandNew must be created on Jan 11 sheet");
  assert.strictEqual(propagatedItem.obStock, 10); // Carried over Jan 10 C.B.
  assert.strictEqual(propagatedItem.totalStock, 10);
  assert.strictEqual(propagatedItem.brandName, "Johny Walker");
  assert.strictEqual(propagatedItem.cbStock, 10); // Preserved as closing balance, inventory does not vanish!
  assert.strictEqual(propagatedItem.sales, 0); // No phantom sales generated on unrecorded day
  assert.strictEqual(propagatedItem.amount, 0);
  assert.strictEqual(updated11.totalSales, 450); // Preserves real sales of brandOld (3 * 150 = 450) without 20,000 INR phantom sales
});

// ==========================================
// Test 6: Transactional Outbox SyncJob Enqueueing
// ==========================================

test("Outbox creation: confirms SyncJob records created for target sheet and every cascaded sheet", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Outbox Shop", area: "City", ownerGoogleId: "google-box-1" },
  });
  const brandA = await db.brand.create({
    data: { shopId: shop.id, name: "Signature", size: "Q", packMultiplier: 12 },
  });

  const sheet10 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-10", version: 1 },
  });
  const item10 = await db.sheetItem.create({
    data: {
      sheetId: sheet10.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: brandA.size,
      obStock: 0,
      received: 20,
      totalStock: 20,
      cbStock: 15,
      sales: 5,
      rate: 250,
      amount: 1250,
    },
  });

  const sheet11 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-11", version: 1 },
  });
  await db.sheetItem.create({
    data: {
      sheetId: sheet11.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: brandA.size,
      obStock: 15,
      received: 0,
      totalStock: 15,
      cbStock: 10,
      sales: 5,
      rate: 250,
      amount: 1250,
    },
  });

  const sheet12 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-12", version: 1 },
  });
  await db.sheetItem.create({
    data: {
      sheetId: sheet12.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: brandA.size,
      obStock: 10,
      received: 0,
      totalStock: 10,
      cbStock: 8,
      sales: 2,
      rate: 250,
      amount: 500,
    },
  });

  // Save Jan 10 with modified C.B.
  const result = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: sheet10.id,
    version: 1,
    items: [
      {
        id: item10.id,
        brandId: brandA.id,
        brandName: brandA.name,
        size: brandA.size,
        obStock: 0,
        received: 20,
        cbStock: 18, // Modified
        rate: 250,
      },
    ],
    prismaClient: db,
  });

  assert.strictEqual(result.cascadedCount, 2);

  // Verify SyncJob outbox entries: exactly 3 jobs (1 target + 2 cascaded)
  const syncJobs = await db.syncJob.findMany({ where: { shopId: shop.id } });
  assert.strictEqual(syncJobs.length, 3);

  const sheetIdsEnqueued = syncJobs.map((j: any) => j.sheetId);
  assert.ok(sheetIdsEnqueued.includes(sheet10.id), "Target sheet 10 must be in outbox");
  assert.ok(sheetIdsEnqueued.includes(sheet11.id), "Cascaded sheet 11 must be in outbox");
  assert.ok(sheetIdsEnqueued.includes(sheet12.id), "Cascaded sheet 12 must be in outbox");

  for (const job of syncJobs) {
    assert.strictEqual(job.jobType, "SHEET_JSON");
    assert.strictEqual(job.status, "PENDING");
  }
});

// ==========================================
// Test 7: API Route Handlers Integration
// ==========================================

test("PUT /api/sheets/[id]: saves sheet and returns expected response structure", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Route Shop", area: "City", ownerGoogleId: "google-route-1" },
  });
  const brandA = await db.brand.create({
    data: { shopId: shop.id, name: "Teachers", size: "Q", packMultiplier: 12 },
  });
  const sheet = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-20", version: 1 },
  });
  const item = await db.sheetItem.create({
    data: {
      sheetId: sheet.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: brandA.size,
      obStock: 0,
      received: 10,
      totalStock: 10,
      cbStock: 5,
      sales: 5,
      rate: 1500,
      amount: 7500,
    },
  });

  const mockSession = { user: { googleSub: "google-route-1" } };

  // 1. Success case via PUT /api/sheets/[id]
  const req = new Request(`http://localhost:3000/api/sheets/${sheet.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      version: 1,
      items: [
        {
          id: item.id,
          brandId: brandA.id,
          brandName: brandA.name,
          size: brandA.size,
          obStock: 0,
          received: 10,
          cbStock: 8,
          rate: 1500,
        },
      ],
      expenses: 200,
    }),
  });

  const res = await handlePutSheet(
    req,
    { params: Promise.resolve({ id: sheet.id }) },
    { session: mockSession, prismaClient: db }
  );

  assert.strictEqual(res.status, 200);
  const data = await res.json();
  assert.strictEqual(data.success, true);
  assert.strictEqual(data.sheet.version, 2);
  assert.strictEqual(data.sheet.expenses, 200);
  assert.strictEqual(data.sheet.totalSales, 3000); // 2 * 1500
  assert.strictEqual(data.sheet.netCounterCash, 2800); // 3000 - 200
  assert.strictEqual(data.cascadedCount, 0); // No subsequent sheets
  assert.strictEqual(data.errorsLogged, 0);

  // 2. Reject stale version via PUT /api/sheets/[id] -> 409 Conflict
  const staleReq = new Request(`http://localhost:3000/api/sheets/${sheet.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      version: 1, // Stale! DB is now at 2
      items: [],
    }),
  });

  const staleRes = await handlePutSheet(
    staleReq,
    { params: { id: sheet.id } },
    { session: mockSession, prismaClient: db }
  );
  assert.strictEqual(staleRes.status, 409);
  const staleData = await staleRes.json();
  assert.strictEqual(staleData.code, "CONCURRENCY_CONFLICT");

  // 3. Reject unauthenticated request -> 401
  const unauthReq = new Request(`http://localhost:3000/api/sheets/${sheet.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version: 2, items: [] }),
  });
  const unauthRes = await handlePutSheet(
    unauthReq,
    { params: { id: sheet.id } },
    { session: null, prismaClient: db }
  );
  assert.strictEqual(unauthRes.status, 401);

  // 4. Reject invalid physical items (C.B. > Total) -> 400 Bad Request
  const invalidReq = new Request(`http://localhost:3000/api/sheets/${sheet.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      version: 2,
      items: [
        {
          id: item.id,
          brandId: brandA.id,
          obStock: 5,
          received: 0,
          cbStock: 10, // 10 > 5! Invalid
          rate: 1500,
        },
      ],
    }),
  });
  const invalidRes = await handlePutSheet(
    invalidReq,
    { params: { id: sheet.id } },
    { session: mockSession, prismaClient: db }
  );
  assert.strictEqual(invalidRes.status, 400);

  // 5. Test alternate POST /api/sheets/[id]/save route
  const postReq = new Request(`http://localhost:3000/api/sheets/${sheet.id}/save`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      version: 2,
      items: [
        {
          id: item.id,
          brandId: brandA.id,
          brandName: brandA.name,
          size: brandA.size,
          obStock: 0,
          received: 10,
          cbStock: 6,
          rate: 1500,
        },
      ],
    }),
  });
  const postRes = await handlePostSheetSave(
    postReq,
    { params: { id: sheet.id } },
    { session: mockSession, prismaClient: db }
  );
  assert.strictEqual(postRes.status, 200);
  const postData = await postRes.json();
  assert.strictEqual(postData.success, true);
  assert.strictEqual(postData.sheet.version, 3);

  // 6. Test alternate PUT /api/sheets root endpoint with body { id, ... }
  const rootReq = new Request("http://localhost:3000/api/sheets", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: sheet.id,
      version: 3,
      items: [
        {
          id: item.id,
          brandId: brandA.id,
          brandName: brandA.name,
          size: brandA.size,
          obStock: 0,
          received: 10,
          cbStock: 7,
          rate: 1500,
        },
      ],
    }),
  });
  const rootRes = await handlePutSheetsRoot(rootReq, {
    session: mockSession,
    prismaClient: db,
  });
  assert.strictEqual(rootRes.status, 200);
  const rootData = await rootRes.json();
  assert.strictEqual(rootData.success, true);
  assert.strictEqual(rootData.sheet.version, 4);
});

// ==========================================
// Test 8: Rate-Only Change Does NOT Trigger Physical Cascade
// ==========================================

test("Rate-Only Change: updates target totals and SyncJob, but does NOT cascade to subsequent days", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Rate Shop", area: "City", ownerGoogleId: "google-rate-1" },
  });
  const brandA = await db.brand.create({
    data: { shopId: shop.id, name: "Budwiser", size: "", packMultiplier: 12 },
  });

  const sheet1 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-10", version: 1 },
  });
  const item1 = await db.sheetItem.create({
    data: {
      sheetId: sheet1.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: "",
      obStock: 10,
      received: 10,
      totalStock: 20,
      cbStock: 15,
      sales: 5,
      rate: 160,
      amount: 800,
    },
  });

  const sheet2 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-11", version: 1 },
  });
  const item2 = await db.sheetItem.create({
    data: {
      sheetId: sheet2.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: "",
      obStock: 15,
      received: 0,
      totalStock: 15,
      cbStock: 10,
      sales: 5,
      rate: 160,
      amount: 800,
    },
  });

  // Edit Jan 10 Rate from 160 to 180 (Stock O.B.=10, Rec=10, C.B.=15 remain IDENTICAL)
  const result = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: sheet1.id,
    version: 1,
    items: [
      {
        id: item1.id,
        brandId: brandA.id,
        brandName: brandA.name,
        size: "",
        obStock: 10,
        received: 10,
        cbStock: 15,
        rate: 180, // Rate changed only
      },
    ],
    prismaClient: db,
  });

  assert.strictEqual(result.success, true);
  assert.strictEqual(result.cascadedCount, 0); // NO cascade required!
  assert.strictEqual(result.errorsLogged, 0);

  // Jan 10 totals updated
  const updated1 = await db.dailySheet.findUnique({
    where: { id: sheet1.id },
    include: { items: true },
  });
  assert.strictEqual(updated1.version, 2);
  assert.strictEqual(updated1.totalSales, 900); // 5 * 180
  assert.strictEqual(updated1.items[0].rate, 180);

  // Jan 11 sheet remains untouched
  const updated2 = await db.dailySheet.findUnique({
    where: { id: sheet2.id },
    include: { items: true },
  });
  assert.strictEqual(updated2.version, 1);
});

// ==========================================
// Test 9: Multi-Day 4-Date Chronological Cascade
// ==========================================

test("Multi-Day Cascade: modifying Jan 10 cascades sequentially through Jan 11, Jan 12, and Jan 13", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "MultiShop", area: "City", ownerGoogleId: "google-multi-1" },
  });
  const brandA = await db.brand.create({
    data: { shopId: shop.id, name: "100 Pipers", size: "Q", packMultiplier: 12 },
  });

  // Setup 4 consecutive dates: Jan 10 -> Jan 11 -> Jan 12 -> Jan 13
  const s10 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-10", version: 1 },
  });
  const it10 = await db.sheetItem.create({
    data: {
      sheetId: s10.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: "Q",
      obStock: 0,
      received: 50,
      totalStock: 50,
      cbStock: 40,
      sales: 10,
      rate: 1000,
      amount: 10000,
    },
  });

  const s11 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-11", version: 1 },
  });
  await db.sheetItem.create({
    data: {
      sheetId: s11.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: "Q",
      obStock: 40,
      received: 0,
      totalStock: 40,
      cbStock: 30,
      sales: 10,
      rate: 1000,
      amount: 10000,
    },
  });

  const s12 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-12", version: 1 },
  });
  await db.sheetItem.create({
    data: {
      sheetId: s12.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: "Q",
      obStock: 30,
      received: 0,
      totalStock: 30,
      cbStock: 25,
      sales: 5,
      rate: 1000,
      amount: 5000,
    },
  });

  const s13 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-13", version: 1 },
  });
  await db.sheetItem.create({
    data: {
      sheetId: s13.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: "Q",
      obStock: 25,
      received: 0,
      totalStock: 25,
      cbStock: 20,
      sales: 5,
      rate: 1000,
      amount: 5000,
    },
  });

  // Modify Jan 10 C.B. from 40 to 45
  const res = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: s10.id,
    version: 1,
    items: [
      {
        id: it10.id,
        brandId: brandA.id,
        brandName: brandA.name,
        size: "Q",
        obStock: 0,
        received: 50,
        cbStock: 45, // +5
        rate: 1000,
      },
    ],
    prismaClient: db,
  });

  assert.strictEqual(res.cascadedCount, 3); // 11, 12, 13

  // Check Jan 11: O.B. became 45, Total 45, C.B. 30 -> Sales = 15
  const u11 = await db.dailySheet.findUnique({
    where: { id: s11.id },
    include: { items: true },
  });
  assert.strictEqual(u11.items[0].obStock, 45);
  assert.strictEqual(u11.items[0].sales, 15);
  assert.strictEqual(u11.items[0].cbStock, 30);

  // Check Jan 12: O.B. remains Jan 11 C.B. (30), Sales = 5
  const u12 = await db.dailySheet.findUnique({
    where: { id: s12.id },
    include: { items: true },
  });
  assert.strictEqual(u12.items[0].obStock, 30);
  assert.strictEqual(u12.items[0].sales, 5);

  // Check Jan 13: O.B. remains Jan 12 C.B. (25), Sales = 5
  const u13 = await db.dailySheet.findUnique({
    where: { id: s13.id },
    include: { items: true },
  });
  assert.strictEqual(u13.items[0].obStock, 25);
  assert.strictEqual(u13.items[0].sales, 5);
});

// ==========================================
// Test 10: Tenant Isolation & Sheet Not Found Protections
// ==========================================

test("Tenant Isolation & 404: rejects cross-tenant modification and missing sheets", async () => {
  const db = createMockPrisma();
  const shopA = await db.shop.create({
    data: { name: "Shop A", area: "North", ownerGoogleId: "google-sec-a" },
  });
  const shopB = await db.shop.create({
    data: { name: "Shop B", area: "South", ownerGoogleId: "google-sec-b" },
  });

  const sheetB = await db.dailySheet.create({
    data: { shopId: shopB.id, sheetDate: "2026-01-10", version: 1 },
  });

  // Shop A attempts to modify Shop B's sheet -> 403 Forbidden
  await assert.rejects(
    async () => {
      await cascadeService.saveAndCascadeSheet({
        shopId: shopA.id,
        sheetId: sheetB.id,
        version: 1,
        items: [],
        prismaClient: db,
      });
    },
    (err: any) => {
      assert.strictEqual(err.statusCode, 403);
      assert.strictEqual(err.code, "FORBIDDEN_CROSS_TENANT");
      return true;
    }
  );

  // Missing sheetId -> 404
  await assert.rejects(
    async () => {
      await cascadeService.saveAndCascadeSheet({
        shopId: shopA.id,
        sheetId: "non-existent-sheet",
        version: 1,
        items: [],
        prismaClient: db,
      });
    },
    (err: any) => {
      assert.strictEqual(err.statusCode, 404);
      assert.strictEqual(err.code, "SHEET_NOT_FOUND");
      return true;
    }
  );
});

// ==========================================
// Test 11: Inversion on Multiple Brands Simultaneously
// ==========================================

test("Multi-Brand Inversion: clamps all inverted brands and logs separate SystemErrors", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "MultiTrap Shop", area: "City", ownerGoogleId: "google-multitrap-1" },
  });
  const brand1 = await db.brand.create({
    data: { shopId: shop.id, name: "Whisky 1", size: "Q", packMultiplier: 12 },
  });
  const brand2 = await db.brand.create({
    data: { shopId: shop.id, name: "Beer 1", size: "", packMultiplier: 12 },
  });

  // Jan 10
  const s10 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-10", version: 1 },
  });
  const it10_1 = await db.sheetItem.create({
    data: {
      sheetId: s10.id,
      brandId: brand1.id,
      brandName: brand1.name,
      size: brand1.size,
      obStock: 0,
      received: 20,
      totalStock: 20,
      cbStock: 18,
      sales: 2,
      rate: 500,
      amount: 1000,
    },
  });
  const it10_2 = await db.sheetItem.create({
    data: {
      sheetId: s10.id,
      brandId: brand2.id,
      brandName: brand2.name,
      size: brand2.size,
      obStock: 0,
      received: 30,
      totalStock: 30,
      cbStock: 25,
      sales: 5,
      rate: 150,
      amount: 750,
    },
  });

  // Jan 11
  const s11 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-11", version: 1 },
  });
  await db.sheetItem.create({
    data: {
      sheetId: s11.id,
      brandId: brand1.id,
      brandName: brand1.name,
      size: brand1.size,
      obStock: 18,
      received: 0,
      totalStock: 18,
      cbStock: 15,
      sales: 3,
      rate: 500,
      amount: 1500,
    },
  });
  await db.sheetItem.create({
    data: {
      sheetId: s11.id,
      brandId: brand2.id,
      brandName: brand2.name,
      size: brand2.size,
      obStock: 25,
      received: 0,
      totalStock: 25,
      cbStock: 20,
      sales: 5,
      rate: 150,
      amount: 750,
    },
  });

  // Reduce BOTH Jan 10 C.B. values so BOTH invert on Jan 11:
  // brand1 C.B. -> 5 (Jan 11 Total=5 < C.B.=15)
  // brand2 C.B. -> 10 (Jan 11 Total=10 < C.B.=20)
  const result = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: s10.id,
    version: 1,
    items: [
      {
        id: it10_1.id,
        brandId: brand1.id,
        brandName: brand1.name,
        size: brand1.size,
        obStock: 0,
        received: 20,
        cbStock: 5,
        rate: 500,
      },
      {
        id: it10_2.id,
        brandId: brand2.id,
        brandName: brand2.name,
        size: brand2.size,
        obStock: 0,
        received: 30,
        cbStock: 10,
        rate: 150,
      },
    ],
    prismaClient: db,
  });

  assert.strictEqual(result.errorsLogged, 2);

  const activeErrors = await db.systemError.findMany({
    where: { sheetId: s11.id, isResolved: false },
  });
  assert.strictEqual(activeErrors.length, 2);

  const errBrands = activeErrors.map((e: any) => e.brandName);
  assert.ok(errBrands.includes("Whisky 1"));
  assert.ok(errBrands.includes("Beer 1"));
});

// ==========================================
// Test 12: Partial Items Payload Preservation
// ==========================================

test("Partial Items Payload: client sends subset of items, preserving untouched rows and computing full sheet totals", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Partial Shop", area: "City", ownerGoogleId: "google-part-1" },
  });
  const brand1 = await db.brand.create({
    data: { shopId: shop.id, name: "Brand One", size: "Q", packMultiplier: 12 },
  });
  const brand2 = await db.brand.create({
    data: { shopId: shop.id, name: "Brand Two", size: "P", packMultiplier: 24 },
  });

  const sheet = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-25", version: 1 },
  });
  const it1 = await db.sheetItem.create({
    data: {
      sheetId: sheet.id,
      brandId: brand1.id,
      brandName: brand1.name,
      size: brand1.size,
      obStock: 10,
      received: 0,
      totalStock: 10,
      cbStock: 8,
      sales: 2,
      rate: 100,
      amount: 200,
    },
  });
  const it2 = await db.sheetItem.create({
    data: {
      sheetId: sheet.id,
      brandId: brand2.id,
      brandName: brand2.name,
      size: brand2.size,
      obStock: 20,
      received: 0,
      totalStock: 20,
      cbStock: 15,
      sales: 5,
      rate: 200,
      amount: 1000,
    },
  });

  // Client only sends brand1 with updated C.B.=5 (Sales=5, Amount=500)
  // brand2 is NOT in the items payload
  const result = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: sheet.id,
    version: 1,
    items: [
      {
        id: it1.id,
        brandId: brand1.id,
        brandName: brand1.name,
        size: brand1.size,
        obStock: 10,
        received: 0,
        cbStock: 5,
        rate: 100,
      },
    ],
    expenses: 100,
    prismaClient: db,
  });

  assert.strictEqual(result.success, true);

  // Total sales must include brand1 (500) + untouched brand2 (1000) = 1500
  const updated = await db.dailySheet.findUnique({
    where: { id: sheet.id },
    include: { items: true },
  });
  assert.strictEqual(updated.totalSales, 1500);
  assert.strictEqual(updated.expenses, 100);
  assert.strictEqual(updated.netCounterCash, 1400); // 1500 - 100
  assert.strictEqual(updated.items.length, 2);
});

// ==========================================
// Test 13: Multi-Day Brand Propagation Preserves Inventory Across 3+ Days
// ==========================================

test("Multi-Day Brand Propagation: new brand on Jan 10 preserves inventory on Jan 11 and Jan 12 without vanishing", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "MultiProp Shop", area: "City", ownerGoogleId: "google-multiprop-1" },
  });
  const brandOld = await db.brand.create({
    data: { shopId: shop.id, name: "Old Monk", size: "Q", packMultiplier: 12 },
  });
  const brandNew = await db.brand.create({
    data: { shopId: shop.id, name: "Glenfiddich", size: "Q", packMultiplier: 12 },
  });

  // Setup 3 consecutive days: Jan 10, Jan 11, Jan 12
  // Initially, only brandOld exists on all 3 sheets
  const s10 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-10", version: 1 },
  });
  await db.sheetItem.create({
    data: {
      sheetId: s10.id,
      brandId: brandOld.id,
      brandName: brandOld.name,
      size: "Q",
      obStock: 5,
      received: 0,
      totalStock: 5,
      cbStock: 3,
      sales: 2,
      rate: 150,
      amount: 300,
    },
  });

  const s11 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-11", version: 1, totalSales: 150 },
  });
  await db.sheetItem.create({
    data: {
      sheetId: s11.id,
      brandId: brandOld.id,
      brandName: brandOld.name,
      size: "Q",
      obStock: 3,
      received: 0,
      totalStock: 3,
      cbStock: 2,
      sales: 1,
      rate: 150,
      amount: 150,
    },
  });

  const s12 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-12", version: 1, totalSales: 150 },
  });
  await db.sheetItem.create({
    data: {
      sheetId: s12.id,
      brandId: brandOld.id,
      brandName: brandOld.name,
      size: "Q",
      obStock: 2,
      received: 0,
      totalStock: 2,
      cbStock: 1,
      sales: 1,
      rate: 150,
      amount: 150,
    },
  });

  // Owner saves Jan 10, adding brandNew: O.B.=0, Rec=6, C.B.=5 (1 sold at 5000)
  const result = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: s10.id,
    version: 1,
    items: [
      {
        brandId: brandOld.id,
        brandName: brandOld.name,
        size: "Q",
        obStock: 5,
        received: 0,
        cbStock: 3,
        rate: 150,
      },
      {
        brandId: brandNew.id,
        brandName: brandNew.name,
        size: "Q",
        obStock: 0,
        received: 6,
        cbStock: 5, // 5 bottles remaining at end of Jan 10
        rate: 5000,
      },
    ],
    prismaClient: db,
  });

  assert.strictEqual(result.cascadedCount, 2); // Cascaded through Jan 11 and Jan 12

  // 1. Check Jan 11: Glenfiddich must be propagated with O.B.=5, C.B.=5, Sales=0 (inventory preserved!)
  const u11 = await db.dailySheet.findUnique({
    where: { id: s11.id },
    include: { items: true },
  });
  assert.strictEqual(u11.items.length, 2);
  const gf11 = u11.items.find((i: any) => i.brandId === brandNew.id);
  assert.ok(gf11);
  assert.strictEqual(gf11.obStock, 5);
  assert.strictEqual(gf11.totalStock, 5);
  assert.strictEqual(gf11.cbStock, 5); // Must NOT be 0!
  assert.strictEqual(gf11.sales, 0); // Must NOT have phantom sales!
  assert.strictEqual(gf11.amount, 0);
  assert.strictEqual(u11.totalSales, 150); // Preserves real sales of Old Monk

  // 2. Check Jan 12: Glenfiddich must carry over from Jan 11 with O.B.=5, C.B.=5 (stock did NOT vanish!)
  const u12 = await db.dailySheet.findUnique({
    where: { id: s12.id },
    include: { items: true },
  });
  assert.strictEqual(u12.items.length, 2);
  const gf12 = u12.items.find((i: any) => i.brandId === brandNew.id);
  assert.ok(gf12);
  assert.strictEqual(gf12.obStock, 5); // Stock survives into Jan 12!
  assert.strictEqual(gf12.totalStock, 5);
  assert.strictEqual(gf12.cbStock, 5);
  assert.strictEqual(gf12.sales, 0);
  assert.strictEqual(gf12.amount, 0);
  assert.strictEqual(u12.totalSales, 150);
});

// ==========================================
// Test 14: Saving Only Expenses Does NOT Trigger Cascades
// ==========================================

test("Expenses-Only Save: saving only expenses with items: [] updates target sheet without triggering forward cascade", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Exp Shop", area: "City", ownerGoogleId: "google-exp-1" },
  });
  const brandA = await db.brand.create({
    data: { shopId: shop.id, name: "Beer X", size: "", packMultiplier: 12 },
  });

  const s1 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-10", version: 1, totalSales: 1000, netCounterCash: 1000 },
  });
  await db.sheetItem.create({
    data: {
      sheetId: s1.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: "",
      obStock: 10,
      received: 0,
      totalStock: 10,
      cbStock: 5,
      sales: 5,
      rate: 200,
      amount: 1000,
    },
  });

  const s2 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-11", version: 1, totalSales: 500, netCounterCash: 500 },
  });
  await db.sheetItem.create({
    data: {
      sheetId: s2.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: "",
      obStock: 5,
      received: 0,
      totalStock: 5,
      cbStock: 3,
      sales: 2,
      rate: 200,
      amount: 400,
    },
  });

  // Client updates only expenses on s1: sends items: [] and expenses: 250
  const result = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: s1.id,
    version: 1,
    items: [], // No items changed
    expenses: 250,
    prismaClient: db,
  });

  assert.strictEqual(result.success, true);
  assert.strictEqual(result.cascadedCount, 0); // Must NOT cascade!

  const u1 = await db.dailySheet.findUnique({ where: { id: s1.id } });
  assert.strictEqual(u1.version, 2);
  assert.strictEqual(u1.expenses, 250);
  assert.strictEqual(u1.netCounterCash, 750); // 1000 - 250

  const u2 = await db.dailySheet.findUnique({ where: { id: s2.id } });
  assert.strictEqual(u2.version, 1); // Subsequent sheet untouched!
});

// ==========================================
// Test 15: Partial Rate-Only Payload Does NOT Trigger Cascade When Future Sheets Exist
// ==========================================

test("Partial Rate-Only Payload: modifying only rate of 1 brand preserves untouched brands and does NOT cascade to future sheets", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "PartRate Shop", area: "City", ownerGoogleId: "google-partrate-1" },
  });
  const brand1 = await db.brand.create({
    data: { shopId: shop.id, name: "Brand 1", size: "Q", packMultiplier: 12 },
  });
  const brand2 = await db.brand.create({
    data: { shopId: shop.id, name: "Brand 2", size: "P", packMultiplier: 24 },
  });

  const s10 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-10", version: 1 },
  });
  const it10_1 = await db.sheetItem.create({
    data: {
      sheetId: s10.id,
      brandId: brand1.id,
      brandName: brand1.name,
      size: "Q",
      obStock: 10,
      received: 0,
      totalStock: 10,
      cbStock: 8,
      sales: 2,
      rate: 100,
      amount: 200,
    },
  });
  await db.sheetItem.create({
    data: {
      sheetId: s10.id,
      brandId: brand2.id,
      brandName: brand2.name,
      size: "P",
      obStock: 20,
      received: 0,
      totalStock: 20,
      cbStock: 15,
      sales: 5,
      rate: 200,
      amount: 1000,
    },
  });

  const s11 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-11", version: 1 },
  });
  await db.sheetItem.create({
    data: {
      sheetId: s11.id,
      brandId: brand1.id,
      brandName: brand1.name,
      size: "Q",
      obStock: 8,
      received: 0,
      totalStock: 8,
      cbStock: 6,
      sales: 2,
      rate: 100,
      amount: 200,
    },
  });

  // Client sends partial payload: ONLY brand1 with updated rate=120 (stock O.B.=10, Rec=0, C.B.=8 IDENTICAL)
  // brand2 is NOT in the items payload
  const result = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: s10.id,
    version: 1,
    items: [
      {
        id: it10_1.id,
        brandId: brand1.id,
        brandName: brand1.name,
        size: "Q",
        obStock: 10,
        received: 0,
        cbStock: 8,
        rate: 120, // Rate changed only
      },
    ],
    prismaClient: db,
  });

  assert.strictEqual(result.success, true);
  assert.strictEqual(result.cascadedCount, 0); // Must NOT cascade!

  const u10 = await db.dailySheet.findUnique({
    where: { id: s10.id },
    include: { items: true },
  });
  assert.strictEqual(u10.version, 2);
  assert.strictEqual(u10.totalSales, 1240); // (2 * 120) + (5 * 200) = 240 + 1000 = 1240

  const u11 = await db.dailySheet.findUnique({ where: { id: s11.id } });
  assert.strictEqual(u11.version, 1); // Unchanged!
});

// ==========================================
// Test 16: Negative Expenses Validation Rejection
// ==========================================

test("Negative Expenses: rejects negative expense input with 400 Bad Request", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Neg Shop", area: "City", ownerGoogleId: "google-neg-1" },
  });
  const sheet = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-10", version: 1 },
  });

  await assert.rejects(
    async () => {
      await cascadeService.saveAndCascadeSheet({
        shopId: shop.id,
        sheetId: sheet.id,
        version: 1,
        items: [],
        expenses: -150, // Invalid!
        prismaClient: db,
      });
    },
    (err: any) => {
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, "INVALID_EXPENSES");
      return true;
    }
  );
});

// ==========================================
// Test 17: Repeated Inversion Cascade Recovery
// ==========================================

test("Repeated Inversion Cascade Recovery: stays clamped and updates description on partial stock increase, and restores original recorded C.B. and resolves error when stock exceeds original C.B.", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Recovery Shop", area: "City", ownerGoogleId: "google-recov-1" },
  });
  const brandA = await db.brand.create({
    data: { shopId: shop.id, name: "Chivas", size: "Q", packMultiplier: 12 },
  });

  // Jan 10: Total=25, C.B.=20
  const s10 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-10", version: 1 },
  });
  const it10 = await db.sheetItem.create({
    data: {
      sheetId: s10.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: "Q",
      obStock: 0,
      received: 25,
      totalStock: 25,
      cbStock: 20,
      sales: 5,
      rate: 3000,
      amount: 15000,
    },
  });

  // Jan 11: O.B.=20, Rec=0, Total=20, recorded C.B.=15 (Sales=5)
  const s11 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-11", version: 1 },
  });
  await db.sheetItem.create({
    data: {
      sheetId: s11.id,
      brandId: brandA.id,
      brandName: brandA.name,
      size: "Q",
      obStock: 20,
      received: 0,
      totalStock: 20,
      cbStock: 15,
      sales: 5,
      rate: 3000,
      amount: 15000,
    },
  });

  // Edit 1: Jan 10 C.B. reduced from 20 to 5.
  // Jan 11 new Total is 5. Recorded C.B. is 15. Inversion!
  const r1 = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: s10.id,
    version: 1,
    items: [
      {
        id: it10.id,
        brandId: brandA.id,
        brandName: brandA.name,
        size: "Q",
        obStock: 0,
        received: 25,
        cbStock: 5,
        rate: 3000,
      },
    ],
    prismaClient: db,
  });
  assert.strictEqual(r1.errorsLogged, 1);

  const err1 = await db.systemError.findFirst({
    where: { sheetId: s11.id, isResolved: false },
  });
  assert.ok(err1);
  assert.strictEqual(
    err1.description,
    "Cascaded count conflict: Closing balance (15) exceeded updated total available stock (5). Stock count clamped to 5."
  );

  // Edit 2: Jan 10 C.B. slightly increased from 5 to 8.
  // Jan 11 new Total is 8. Recorded C.B. was 15! Still inverted! (8 < 15)
  const r2 = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: s10.id,
    version: 2,
    items: [
      {
        id: it10.id,
        brandId: brandA.id,
        brandName: brandA.name,
        size: "Q",
        obStock: 0,
        received: 25,
        cbStock: 8,
        rate: 3000,
      },
    ],
    prismaClient: db,
  });
  assert.strictEqual(r2.errorsLogged, 1);

  const u11_e2 = await db.dailySheet.findUnique({
    where: { id: s11.id },
    include: { items: true },
  });
  assert.strictEqual(u11_e2.items[0].cbStock, 8); // Clamped to new Total 8
  assert.strictEqual(u11_e2.items[0].sales, 0);

  const err2 = await db.systemError.findFirst({
    where: { sheetId: s11.id, isResolved: false },
  });
  assert.ok(err2);
  assert.strictEqual(
    err2.description,
    "Cascaded count conflict: Closing balance (15) exceeded updated total available stock (8). Stock count clamped to 8."
  );

  // Edit 3: Jan 10 C.B. increased to 18.
  // Jan 11 new Total is 18. Original recorded C.B. was 15.
  // 18 >= 15! Now valid! C.B. restored to 15, Sales=3, SystemError auto-resolved!
  const r3 = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: s10.id,
    version: 3,
    items: [
      {
        id: it10.id,
        brandId: brandA.id,
        brandName: brandA.name,
        size: "Q",
        obStock: 0,
        received: 25,
        cbStock: 18,
        rate: 3000,
      },
    ],
    prismaClient: db,
  });
  assert.strictEqual(r3.errorsLogged, 0);

  const u11_e3 = await db.dailySheet.findUnique({
    where: { id: s11.id },
    include: { items: true },
  });
  assert.strictEqual(u11_e3.items[0].obStock, 18);
  assert.strictEqual(u11_e3.items[0].totalStock, 18);
  assert.strictEqual(u11_e3.items[0].cbStock, 15); // Restored to original recorded count!
  assert.strictEqual(u11_e3.items[0].sales, 3); // 18 - 15 = 3
  assert.strictEqual(u11_e3.items[0].amount, 9000); // 3 * 3000
  assert.strictEqual(u11_e3.totalSales, 9000);

  const activeErrorsAfter = await db.systemError.findMany({
    where: { sheetId: s11.id, isResolved: false },
  });
  assert.strictEqual(activeErrorsAfter.length, 0);

  const resolvedErrorsAfter = await db.systemError.findMany({
    where: { sheetId: s11.id, isResolved: true },
  });
  assert.strictEqual(resolvedErrorsAfter.length, 1);
});

// ==========================================
// Test 18: Target Sheet Item Creation Metadata Lookup
// ==========================================

test("Target Sheet Item Metadata Lookup: creating new item with only brandId populates brandName and size from Brand table", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Lookup Shop", area: "City", ownerGoogleId: "google-lookup-1" },
  });
  const brandA = await db.brand.create({
    data: { shopId: shop.id, name: "Bacardi White", size: "Q", packMultiplier: 12 },
  });

  const sheet = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-10", version: 1 },
  });

  // Client adds brandA to target sheet providing only brandId (omits brandName and size)
  const result = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: sheet.id,
    version: 1,
    items: [
      {
        brandId: brandA.id, // Omit brandName and size
        obStock: 0,
        received: 10,
        cbStock: 8,
        rate: 800,
      },
    ],
    prismaClient: db,
  });

  assert.strictEqual(result.success, true);
  const updated = await db.dailySheet.findUnique({
    where: { id: sheet.id },
    include: { items: true },
  });
  assert.strictEqual(updated.items.length, 1);
  assert.strictEqual(updated.items[0].brandName, "Bacardi White");
  assert.strictEqual(updated.items[0].size, "Q");
  assert.strictEqual(updated.items[0].sales, 2);
  assert.strictEqual(updated.items[0].amount, 1600);
});


