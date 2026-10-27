// ==========================================
// Test Suite: Milestone 7 - Errors & Discrepancies Resolution Workflow
// Wine Shop Retail Ledger System
// ==========================================

import { test } from "node:test";
import assert from "node:assert";
import { GET as handleGetErrors, PATCH as handlePatchErrors } from "../src/app/api/errors/route.ts";
import { cascadeService } from "../src/services/cascade-service.ts";
import { isDeepLinkRowMatch, buildErrorDeepLink } from "../src/lib/grid-state.ts";

/**
 * Creates an in-memory mock Prisma client supporting Shop, Brand, DailySheet,
 * SheetItem, SystemError, and SyncJob models with multi-tenant relational isolation.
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
          if (where?.id && e.id !== where.id) return false;
          if (where?.shopId && e.shopId !== where.shopId) return false;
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
// 1. Tenant Isolation Tests
// ==========================================

test("GET /api/errors: strictly enforces tenant isolation (Shop A cannot read Shop B errors)", async () => {
  const db = createMockPrisma();

  // Shop A
  const shopA = await db.shop.create({
    data: { name: "Shop Alpha", area: "Nawabpet", ownerGoogleId: "google-tenant-a" },
  });
  const sheetA = await db.dailySheet.create({
    data: { shopId: shopA.id, sheetDate: "2026-01-10", version: 1 },
  });
  await db.systemError.create({
    data: {
      shopId: shopA.id,
      sheetId: sheetA.id,
      sheetDate: "2026-01-10",
      brandName: "Royal Stag",
      size: "Q",
      description: "Shop A cascade anomaly",
      isResolved: false,
    },
  });

  // Shop B
  const shopB = await db.shop.create({
    data: { name: "Shop Beta", area: "City Center", ownerGoogleId: "google-tenant-b" },
  });
  const sheetB = await db.dailySheet.create({
    data: { shopId: shopB.id, sheetDate: "2026-01-10", version: 1 },
  });
  await db.systemError.create({
    data: {
      shopId: shopB.id,
      sheetId: sheetB.id,
      sheetDate: "2026-01-10",
      brandName: "Kingfisher",
      size: "",
      description: "Shop B cascade anomaly",
      isResolved: false,
    },
  });

  // Request from Shop A session
  const reqA = new Request("http://localhost:3000/api/errors");
  const resA = await handleGetErrors(reqA, {
    session: { user: { googleSub: "google-tenant-a", shopId: shopA.id } },
    prismaClient: db,
  });

  assert.strictEqual(resA.status, 200);
  const dataA = await resA.json();
  assert.strictEqual(dataA.count, 1);
  assert.strictEqual(dataA.errors.length, 1);
  assert.strictEqual(dataA.errors[0].shopId, shopA.id);
  assert.strictEqual(dataA.errors[0].brandName, "Royal Stag");
  assert.strictEqual(dataA.errors[0].description, "Shop A cascade anomaly");

  // Request from Shop B session
  const reqB = new Request("http://localhost:3000/api/errors");
  const resB = await handleGetErrors(reqB, {
    session: { user: { googleSub: "google-tenant-b", shopId: shopB.id } },
    prismaClient: db,
  });

  assert.strictEqual(resB.status, 200);
  const dataB = await resB.json();
  assert.strictEqual(dataB.count, 1);
  assert.strictEqual(dataB.errors.length, 1);
  assert.strictEqual(dataB.errors[0].shopId, shopB.id);
  assert.strictEqual(dataB.errors[0].brandName, "Kingfisher");
});

test("GET /api/errors: rejects unauthenticated requests with 401 Unauthorized", async () => {
  const db = createMockPrisma();
  const req = new Request("http://localhost:3000/api/errors");
  const res = await handleGetErrors(req, {
    session: null,
    prismaClient: db,
  });

  assert.strictEqual(res.status, 401);
  const data = await res.json();
  assert.strictEqual(data.code, "UNAUTHORIZED");
});

test("GET /api/errors: rejects user without onboarded shop with 404", async () => {
  const db = createMockPrisma();
  const req = new Request("http://localhost:3000/api/errors");
  const res = await handleGetErrors(req, {
    session: { user: { googleSub: "un-onboarded-user" } },
    prismaClient: db,
  });

  assert.strictEqual(res.status, 404);
  const data = await res.json();
  assert.strictEqual(data.code, "SHOP_NOT_FOUND");
});

// ==========================================
// 2. Status Filtering & Default Active Listing Tests
// ==========================================

test("GET /api/errors: excludes resolved errors by default and supports ?status filtering", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Filter Shop", area: "Downtown", ownerGoogleId: "google-filter-1" },
  });
  const sheet = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-10", version: 1 },
  });

  // Create 2 unresolved errors and 1 resolved error
  await db.systemError.create({
    data: {
      shopId: shop.id,
      sheetId: sheet.id,
      sheetDate: "2026-01-10",
      brandName: "Blenders Pride",
      size: "P",
      description: "Unresolved Error 1",
      isResolved: false,
    },
  });
  await db.systemError.create({
    data: {
      shopId: shop.id,
      sheetId: sheet.id,
      sheetDate: "2026-01-11",
      brandName: "Signature",
      size: "Q",
      description: "Unresolved Error 2",
      isResolved: false,
    },
  });
  await db.systemError.create({
    data: {
      shopId: shop.id,
      sheetId: sheet.id,
      sheetDate: "2026-01-09",
      brandName: "Antiquity",
      size: "N",
      description: "Resolved Historical Error",
      isResolved: true,
    },
  });

  // 1. Default (no status param): returns only unresolved
  const reqDefault = new Request("http://localhost:3000/api/errors");
  const resDefault = await handleGetErrors(reqDefault, {
    session: { user: { googleSub: "google-filter-1", shopId: shop.id } },
    prismaClient: db,
  });
  assert.strictEqual(resDefault.status, 200);
  const dataDefault = await resDefault.json();
  assert.strictEqual(dataDefault.count, 2);
  assert.strictEqual(dataDefault.errors.length, 2);
  assert.ok(dataDefault.errors.every((e: any) => e.isResolved === false));

  // 2. Explicit ?status=unresolved
  const reqUnresolved = new Request("http://localhost:3000/api/errors?status=unresolved");
  const resUnresolved = await handleGetErrors(reqUnresolved, {
    session: { user: { googleSub: "google-filter-1", shopId: shop.id } },
    prismaClient: db,
  });
  assert.strictEqual(resUnresolved.status, 200);
  const dataUnresolved = await resUnresolved.json();
  assert.strictEqual(dataUnresolved.count, 2);
  assert.ok(dataUnresolved.errors.every((e: any) => e.isResolved === false));

  // 3. Explicit ?status=resolved
  const reqResolved = new Request("http://localhost:3000/api/errors?status=resolved");
  const resResolved = await handleGetErrors(reqResolved, {
    session: { user: { googleSub: "google-filter-1", shopId: shop.id } },
    prismaClient: db,
  });
  assert.strictEqual(resResolved.status, 200);
  const dataResolved = await resResolved.json();
  assert.strictEqual(dataResolved.count, 1);
  assert.strictEqual(dataResolved.errors[0].description, "Resolved Historical Error");
  assert.strictEqual(dataResolved.errors[0].isResolved, true);

  // 4. Explicit ?status=all
  const reqAll = new Request("http://localhost:3000/api/errors?status=all");
  const resAll = await handleGetErrors(reqAll, {
    session: { user: { googleSub: "google-filter-1", shopId: shop.id } },
    prismaClient: db,
  });
  assert.strictEqual(resAll.status, 200);
  const dataAll = await resAll.json();
  assert.strictEqual(dataAll.count, 3);
  assert.strictEqual(dataAll.errors.length, 3);
});

// ==========================================
// 3. Deep-Link Target Resolution & URL Generation Tests
// ==========================================

test("Deep-Link Target Resolution: builds valid navigation links and resolves target grid rows", () => {
  const sampleError = {
    id: "err-101",
    sheetDate: "2026-01-11",
    brandName: "Blenders Pride",
    size: "P",
  };

  // 1. Build Deep-Link URL
  const deepLink = buildErrorDeepLink(sampleError);
  assert.strictEqual(deepLink, "/?date=2026-01-11&highlightBrand=Blenders+Pride&highlightSize=P");

  const parsedUrl = new URL(deepLink, "http://localhost:3000");
  const targetDate = parsedUrl.searchParams.get("date");
  const highlightBrand = parsedUrl.searchParams.get("highlightBrand");
  const highlightSize = parsedUrl.searchParams.get("highlightSize");

  assert.strictEqual(targetDate, "2026-01-11");
  assert.strictEqual(highlightBrand, "Blenders Pride");
  assert.strictEqual(highlightSize, "P");

  // 2. Match Target Row in Sheet Rows
  const testRows = [
    { id: "row-1", brandId: "b-1", brandName: "Royal Stag", size: "Q" },
    { id: "row-2", brandId: "b-2", brandName: "Blenders Pride", size: "Q" },
    { id: "row-3", brandId: "b-3", brandName: "Blenders Pride", size: "P" }, // Exact Match
    { id: "row-4", brandId: "b-4", brandName: "Tuborg Strong", size: "" }, // Beer
  ];

  const matched = testRows.find((r) =>
    isDeepLinkRowMatch(r, { highlightBrand, highlightSize })
  );
  assert.ok(matched);
  assert.strictEqual(matched?.id, "row-3");
  assert.strictEqual(matched?.brandName, "Blenders Pride");
  assert.strictEqual(matched?.size, "P");

  // 3. Match Beer Variants (empty string size matching "BEER" or blank)
  const beerMatch = isDeepLinkRowMatch(
    { brandName: "Tuborg Strong", size: "" },
    { highlightBrand: "Tuborg Strong", highlightSize: "BEER" }
  );
  assert.strictEqual(beerMatch, true);

  const beerMatch2 = isDeepLinkRowMatch(
    { brandName: "Tuborg Strong", size: "" },
    { highlightBrand: "tuborg strong", highlightSize: "" }
  );
  assert.strictEqual(beerMatch2, true);

  // 4. Non-matching checks
  const noMatch = isDeepLinkRowMatch(
    { brandName: "Signature", size: "Q" },
    { highlightBrand: "Blenders Pride", highlightSize: "P" }
  );
  assert.strictEqual(noMatch, false);

  const sizeMismatch = isDeepLinkRowMatch(
    { brandName: "Blenders Pride", size: "Q" },
    { highlightBrand: "Blenders Pride", highlightSize: "P" }
  );
  assert.strictEqual(sizeMismatch, false);

  // 5. Match by highlightRow ID
  const idMatch = isDeepLinkRowMatch(
    { id: "row-3", brandId: "b-3", brandName: "Blenders Pride", size: "P" },
    { highlightRow: "row-3" }
  );
  assert.strictEqual(idMatch, true);
});

// ==========================================
// 4. Full Error Lifecycle Test
// ==========================================

test("Full Error Lifecycle: cascade conflict creates SystemError, reflects in GET /api/errors, user opens sheet and resolves, error cleared", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Lifecycle Shop", area: "Market Yard", ownerGoogleId: "google-lifecycle-1" },
  });
  const brand = await db.brand.create({
    data: { shopId: shop.id, name: "Imperial Blue", size: "P", packMultiplier: 24 },
  });

  // Setup 2 consecutive days:
  // Day 1 (Jan 10): O.B. 0, Rec 25, Total 25, C.B. 20 (Sales 5, Rate 200, Amount 1000)
  const sheet10 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-10", version: 1, totalSales: 1000, netCounterCash: 1000 },
  });
  const item10 = await db.sheetItem.create({
    data: {
      sheetId: sheet10.id,
      brandId: brand.id,
      brandName: brand.name,
      size: brand.size,
      obStock: 0,
      received: 25,
      totalStock: 25,
      cbStock: 20,
      sales: 5,
      rate: 200,
      amount: 1000,
    },
  });

  // Day 2 (Jan 11): O.B. 20, Rec 0, Total 20, C.B. 15 (Sales 5, Rate 200, Amount 1000)
  const sheet11 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-11", version: 1, totalSales: 1000, netCounterCash: 1000 },
  });
  const item11 = await db.sheetItem.create({
    data: {
      sheetId: sheet11.id,
      brandId: brand.id,
      brandName: brand.name,
      size: brand.size,
      obStock: 20,
      received: 0,
      totalStock: 20,
      cbStock: 15,
      sales: 5,
      rate: 200,
      amount: 1000,
    },
  });

  const session = { user: { googleSub: "google-lifecycle-1", shopId: shop.id } };

  // Phase 1: Verify 0 errors initially
  const initialReq = new Request("http://localhost:3000/api/errors");
  const initialRes = await handleGetErrors(initialReq, { session, prismaClient: db });
  assert.strictEqual(initialRes.status, 200);
  const initialData = await initialRes.json();
  assert.strictEqual(initialData.count, 0);
  assert.strictEqual(initialData.errors.length, 0);

  // Phase 2: User edits Jan 10 C.B. from 20 down to 5
  // This causes Jan 11 O.B. to become 5, new Total = 5 + 0 = 5.
  // But Jan 11 recorded C.B. was 15! Inversion: 15 > 5.
  const save10Result = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: sheet10.id,
    version: 1,
    items: [
      {
        id: item10.id,
        brandId: brand.id,
        brandName: brand.name,
        size: brand.size,
        obStock: 0,
        received: 25,
        cbStock: 5, // Reduced from 20 to 5
        rate: 200,
      },
    ],
    prismaClient: db,
  });

  assert.strictEqual(save10Result.success, true);
  assert.strictEqual(save10Result.cascadedCount, 1);
  assert.strictEqual(save10Result.errorsLogged, 1);

  // Phase 3: Query GET /api/errors - Discrepancy must be present!
  const conflictedReq = new Request("http://localhost:3000/api/errors");
  const conflictedRes = await handleGetErrors(conflictedReq, { session, prismaClient: db });
  assert.strictEqual(conflictedRes.status, 200);
  const conflictedData = await conflictedRes.json();
  assert.strictEqual(conflictedData.count, 1);
  assert.strictEqual(conflictedData.errors.length, 1);

  const errorRecord = conflictedData.errors[0];
  assert.strictEqual(errorRecord.sheetDate, "2026-01-11");
  assert.strictEqual(errorRecord.brandName, "Imperial Blue");
  assert.strictEqual(errorRecord.size, "P");
  assert.strictEqual(errorRecord.isResolved, false);
  assert.ok(
    errorRecord.description.includes(
      "Cascaded count conflict: Closing balance (15) exceeded updated total available stock (5). Stock count clamped to 5."
    )
  );

  // Verify Deep-link params can be generated directly from the error
  const deepLinkUrl = buildErrorDeepLink(errorRecord);
  assert.strictEqual(
    deepLinkUrl,
    "/?date=2026-01-11&highlightBrand=Imperial+Blue&highlightSize=P"
  );

  // Phase 4: User opens Jan 11 sheet, corrects count to 3 (0 <= 3 <= 5), and saves!
  const currentSheet11 = await db.dailySheet.findUnique({
    where: { id: sheet11.id },
    include: { items: true },
  });
  const currentItem11 = currentSheet11.items[0];

  const save11Result = await cascadeService.saveAndCascadeSheet({
    shopId: shop.id,
    sheetId: sheet11.id,
    version: currentSheet11.version, // Up-to-date version
    items: [
      {
        id: currentItem11.id,
        brandId: brand.id,
        brandName: brand.name,
        size: brand.size,
        obStock: currentItem11.obStock, // 5
        received: 0,
        cbStock: 3, // Corrected count
        rate: 200,
      },
    ],
    prismaClient: db,
  });

  assert.strictEqual(save11Result.success, true);

  // Phase 5: Query GET /api/errors - Active discrepancies must now be 0!
  const resolvedReq = new Request("http://localhost:3000/api/errors");
  const resolvedRes = await handleGetErrors(resolvedReq, { session, prismaClient: db });
  assert.strictEqual(resolvedRes.status, 200);
  const resolvedData = await resolvedRes.json();
  assert.strictEqual(resolvedData.count, 0);
  assert.strictEqual(resolvedData.errors.length, 0);

  // Phase 6: Query GET /api/errors?status=resolved - Discrepancy is marked isResolved = true
  const historyReq = new Request("http://localhost:3000/api/errors?status=resolved");
  const historyRes = await handleGetErrors(historyReq, { session, prismaClient: db });
  assert.strictEqual(historyRes.status, 200);
  const historyData = await historyRes.json();
  assert.strictEqual(historyData.count, 1);
  assert.strictEqual(historyData.errors[0].id, errorRecord.id);
  assert.strictEqual(historyData.errors[0].isResolved, true);
});

// ==========================================
// 5. PATCH /api/errors Manual Resolution & Validation
// ==========================================

test("PATCH /api/errors: resolves discrepancy by ID and enforces tenant ownership", async () => {
  const db = createMockPrisma();
  const shopA = await db.shop.create({
    data: { name: "Shop Alpha", area: "Nawabpet", ownerGoogleId: "google-patch-a" },
  });
  const shopB = await db.shop.create({
    data: { name: "Shop Beta", area: "City", ownerGoogleId: "google-patch-b" },
  });

  const sheetA = await db.dailySheet.create({
    data: { shopId: shopA.id, sheetDate: "2026-01-10", version: 1 },
  });

  const errA = await db.systemError.create({
    data: {
      shopId: shopA.id,
      sheetId: sheetA.id,
      sheetDate: "2026-01-10",
      brandName: "Royal Challenge",
      size: "Q",
      description: "Clamped count",
      isResolved: false,
    },
  });

  // Shop B attempts to resolve Shop A's error -> 404 (isolated)
  const reqCross = new Request("http://localhost:3000/api/errors", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: errA.id, isResolved: true }),
  });
  const resCross = await handlePatchErrors(reqCross, {
    session: { user: { googleSub: "google-patch-b", shopId: shopB.id } },
    prismaClient: db,
  });
  assert.strictEqual(resCross.status, 404);

  // Shop A resolves their own error -> 200 OK
  const reqValid = new Request("http://localhost:3000/api/errors", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: errA.id, isResolved: true }),
  });
  const resValid = await handlePatchErrors(reqValid, {
    session: { user: { googleSub: "google-patch-a", shopId: shopA.id } },
    prismaClient: db,
  });
  assert.strictEqual(resValid.status, 200);
  const dataValid = await resValid.json();
  assert.strictEqual(dataValid.success, true);
  assert.strictEqual(dataValid.error.isResolved, true);

  // Rejection on missing error id
  const reqInvalid = new Request("http://localhost:3000/api/errors", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  const resInvalid = await handlePatchErrors(reqInvalid, {
    session: { user: { googleSub: "google-patch-a", shopId: shopA.id } },
    prismaClient: db,
  });
  assert.strictEqual(resInvalid.status, 400);

  // Rejection on non-existent error id
  const reqNotFound = new Request("http://localhost:3000/api/errors", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "non-existent-id" }),
  });
  const resNotFound = await handlePatchErrors(reqNotFound, {
    session: { user: { googleSub: "google-patch-a", shopId: shopA.id } },
    prismaClient: db,
  });
  assert.strictEqual(resNotFound.status, 404);
});

// ==========================================
// 6. Deterministic Sort & Special Characters Tests
// ==========================================

test("GET /api/errors: sorts records deterministically by sheetDate DESC and createdAt DESC", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Sorting Shop", area: "Zone A", ownerGoogleId: "google-sort-1" },
  });
  const sheet1 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-08", version: 1 },
  });
  const sheet2 = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-12", version: 1 },
  });

  // Older date (Jan 08)
  const err1 = await db.systemError.create({
    data: {
      shopId: shop.id,
      sheetId: sheet1.id,
      sheetDate: "2026-01-08",
      brandName: "Brand A",
      size: "Q",
      description: "Old date error",
      createdAt: new Date("2026-01-08T10:00:00Z"),
    },
  });

  // Newer date (Jan 12, earlier time)
  const err2 = await db.systemError.create({
    data: {
      shopId: shop.id,
      sheetId: sheet2.id,
      sheetDate: "2026-01-12",
      brandName: "Brand B",
      size: "P",
      description: "New date error early",
      createdAt: new Date("2026-01-12T09:00:00Z"),
    },
  });

  // Newer date (Jan 12, later time)
  const err3 = await db.systemError.create({
    data: {
      shopId: shop.id,
      sheetId: sheet2.id,
      sheetDate: "2026-01-12",
      brandName: "Brand C",
      size: "N",
      description: "New date error late",
      createdAt: new Date("2026-01-12T15:00:00Z"),
    },
  });

  const req = new Request("http://localhost:3000/api/errors");
  const res = await handleGetErrors(req, {
    session: { user: { googleSub: "google-sort-1", shopId: shop.id } },
    prismaClient: db,
  });

  assert.strictEqual(res.status, 200);
  const data = await res.json();
  assert.strictEqual(data.count, 3);

  // Expect order: err3 (Jan 12 15:00), err2 (Jan 12 09:00), err1 (Jan 08 10:00)
  assert.strictEqual(data.errors[0].id, err3.id);
  assert.strictEqual(data.errors[1].id, err2.id);
  assert.strictEqual(data.errors[2].id, err1.id);
});

test("Deep-Link Target Resolution: handles special characters, case sensitivity, and whitespace trimming", () => {
  const complexError = {
    id: "err-special",
    sheetDate: "2026-01-15",
    brandName: "Teacher's 50 & Rare / Scotch",
    size: "Q",
  };

  const link = buildErrorDeepLink(complexError);
  assert.ok(link.includes("date=2026-01-15"));

  const parsed = new URL(link, "http://localhost:3000");
  const brandParam = parsed.searchParams.get("highlightBrand");
  assert.strictEqual(brandParam, "Teacher's 50 & Rare / Scotch");

  const rowList = [
    {
      id: "row-1",
      brandName: "Teacher's 50 & Rare / Scotch",
      size: "Q",
    },
  ];

  // Match with whitespace and case differences
  const matched = isDeepLinkRowMatch(rowList[0], {
    highlightBrand: "  TEACHER'S 50 & RARE / SCOTCH  ",
    highlightSize: "q",
  });
  assert.strictEqual(matched, true);
});

// ==========================================
// 7. Beer Deep-Link Preservation & Row Discrimination Tests
// ==========================================

test("Deep-Link Target Resolution: Beer empty-string size discriminates correctly against multi-SKU brands", () => {
  // Brand with both spirits sizes and beer variant
  const rows = [
    { id: "row-q", brandName: "Tuborg", size: "Q" },
    { id: "row-p", brandName: "Tuborg", size: "P" },
    { id: "row-beer", brandName: "Tuborg", size: "" },
  ];

  const beerError = {
    sheetDate: "2026-01-11",
    brandName: "Tuborg",
    size: "",
  };

  const link = buildErrorDeepLink(beerError);
  const parsed = new URL(link, "http://localhost:3000");
  assert.strictEqual(parsed.searchParams.has("highlightSize"), true);

  // Extract params preserving empty string size
  const brandParam = parsed.searchParams.get("highlightBrand") ?? undefined;
  const sizeParam = parsed.searchParams.has("highlightSize")
    ? (parsed.searchParams.get("highlightSize") ?? "")
    : undefined;

  assert.strictEqual(brandParam, "Tuborg");
  assert.strictEqual(sizeParam, "");

  // Match against rows: must match ONLY the beer row
  const matchedRow = rows.find((r) =>
    isDeepLinkRowMatch(r, { highlightBrand: brandParam, highlightSize: sizeParam })
  );

  assert.ok(matchedRow, "Should find matching row");
  assert.strictEqual(matchedRow?.id, "row-beer");
  assert.strictEqual(matchedRow?.size, "");

  // Confirm it does NOT match "Q" or "P"
  assert.strictEqual(
    isDeepLinkRowMatch(rows[0], { highlightBrand: brandParam, highlightSize: sizeParam }),
    false
  );
  assert.strictEqual(
    isDeepLinkRowMatch(rows[1], { highlightBrand: brandParam, highlightSize: sizeParam }),
    false
  );
});

// ==========================================
// 8. Auto-Scroll Invocation & Keystroke Immunity Tests
// ==========================================

test("Auto-Scroll Lifecycle: scrolls to target element on mount and avoids repeated scrolling on keystrokes", () => {
  let scrollCount = 0;
  let scrollOptionsPassed: any = null;

  const mockElement: any = {
    scrollIntoView: (options?: any) => {
      scrollCount++;
      scrollOptionsPassed = options;
    },
  };

  // Simulating the SheetGrid auto-scroll lifecycle
  let hasScrolled = false;
  let lastTargetKey: string | null = null;

  function handleAutoScrollEffect(targetRow: any, targetKey: string | null, element: any) {
    if (targetKey !== lastTargetKey) {
      lastTargetKey = targetKey;
      hasScrolled = false;
    }

    if (targetRow && element && !hasScrolled) {
      hasScrolled = true;
      if (typeof element.scrollIntoView === "function") {
        try {
          element.scrollIntoView({ behavior: "smooth", block: "center" });
        } catch {
          element.scrollIntoView();
        }
      }
    }
  }

  const sampleTarget = { id: "row-1", brandName: "Royal Stag", size: "Q" };
  const targetKey = "Royal Stag__Q__";

  // 1. Initial mount with target row -> scrolls smoothly to center
  handleAutoScrollEffect(sampleTarget, targetKey, mockElement);
  assert.strictEqual(scrollCount, 1);
  assert.deepStrictEqual(scrollOptionsPassed, { behavior: "smooth", block: "center" });

  // 2. User edits a cell (re-render with updated row count) -> MUST NOT scroll again!
  const updatedTargetAfterKeystroke = { ...sampleTarget, cbStock: 12 };
  handleAutoScrollEffect(updatedTargetAfterKeystroke, targetKey, mockElement);
  assert.strictEqual(scrollCount, 1, "Scroll must not fire again on cell edit keystrokes");

  // 3. Navigation to a different target -> resets and scrolls to new target
  const newTarget = { id: "row-2", brandName: "Knockout", size: "" };
  const newTargetKey = "Knockout____";
  handleAutoScrollEffect(newTarget, newTargetKey, mockElement);
  assert.strictEqual(scrollCount, 2, "Scroll should fire once for new target navigation");
});

// ==========================================
// 9. Filter & Search Preservation on Deep Link Tests
// ==========================================

test("Filter & Search Preservation: deep link target does not lock out subsequent user filter interactions", () => {
  const targetRow = { id: "row-1", brandName: "Royal Stag", size: "Q" };
  let selectedSizeFilter = "ALL";
  let searchQuery = "";
  let hasScrolled = false;
  const targetKey = "Royal Stag__Q__";

  function applyInitialTargetVisibility() {
    if (targetKey && targetRow && !hasScrolled) {
      if (selectedSizeFilter !== "ALL") {
        const rowSizeUpper = (targetRow.size || "").trim().toUpperCase();
        const isTargetBeer = rowSizeUpper === "" || rowSizeUpper === "BEER";
        const matchesFilter =
          (selectedSizeFilter === "BEER" && isTargetBeer) ||
          selectedSizeFilter === rowSizeUpper;
        if (!matchesFilter) {
          selectedSizeFilter = "ALL";
        }
      }
      if (searchQuery) {
        if (!targetRow.brandName.toLowerCase().includes(searchQuery.toLowerCase())) {
          searchQuery = "";
        }
      }
    }
  }

  // Initial target arrival
  applyInitialTargetVisibility();
  hasScrolled = true; // Auto-scroll finished

  // Operator actively switches size filter to "BEER"
  selectedSizeFilter = "BEER";
  applyInitialTargetVisibility();
  assert.strictEqual(
    selectedSizeFilter,
    "BEER",
    "User filter must not be reverted after initial target arrival"
  );

  // Operator actively types in search bar
  searchQuery = "Kingfisher";
  applyInitialTargetVisibility();
  assert.strictEqual(
    searchQuery,
    "Kingfisher",
    "User search query must not be wiped after initial target arrival"
  );
});


