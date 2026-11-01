import { test } from "node:test";
import assert from "node:assert";
import {
  generationService,
  GenerationError,
  validateISODate,
} from "../src/services/generation-service.ts";
import { POST as handleGenerateSheet } from "../src/app/api/sheets/generate/route.ts";
import { GET as handleGetSheets } from "../src/app/api/sheets/route.ts";

/**
 * Creates an in-memory mock Prisma client supporting Shop, Brand, DailySheet,
 * and SheetItem models with relational queries, ordering, and constraints.
 */
function createMockPrisma() {
  const shops: any[] = [];
  const brands: any[] = [];
  const sheets: any[] = [];
  const sheetItems: any[] = [];

  const db: any = {
    _shops: shops,
    _brands: brands,
    _sheets: sheets,
    _sheetItems: sheetItems,

    shop: {
      create: async ({ data }: any) => {
        const id = data.id || `shop-${shops.length + 1}`;
        const record = { id, createdAt: new Date(), updatedAt: new Date(), ...data };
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
        return null;
      },
    },

    brand: {
      create: async ({ data }: any) => {
        const id = data.id || `brand-${brands.length + 1}`;
        const record = { id, createdAt: new Date(), updatedAt: new Date(), ...data };
        brands.push(record);
        return record;
      },
      findMany: async ({ where, orderBy }: any) => {
        let results = brands.filter((b) => b.shopId === where?.shopId);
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
          err.meta = { target: ["shopId", "sheetDate"] };
          throw err;
        }
        const id = data.id || `sheet-${sheets.length + 1}`;
        const record = {
          id,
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
          const { shopId, sheetDate } = where.shopId_sheetDate;
          match = sheets.find(
            (s) => s.shopId === shopId && s.sheetDate === sheetDate
          );
        } else if (where?.id) {
          match = sheets.find((s) => s.id === where.id);
        }
        if (!match) return null;

        const result = { ...match };
        if (include?.items) {
          result.items = sheetItems
            .filter((item) => item.sheetId === match.id)
            .map((item) => ({ ...item }));
        }
        return result;
      },

      findFirst: async ({ where, orderBy, include }: any) => {
        let matches = sheets.filter((s) => s.shopId === where?.shopId);
        if (where?.sheetDate?.lt) {
          matches = matches.filter((s) => s.sheetDate < where.sheetDate.lt);
        }
        if (orderBy?.sheetDate === "desc") {
          matches.sort((a, b) => b.sheetDate.localeCompare(a.sheetDate));
        } else if (orderBy?.sheetDate === "asc") {
          matches.sort((a, b) => a.sheetDate.localeCompare(b.sheetDate));
        }

        const match = matches[0];
        if (!match) return null;

        const result = { ...match };
        if (include?.items) {
          result.items = sheetItems
            .filter((item) => item.sheetId === match.id)
            .map((item) => ({ ...item }));
        }
        return result;
      },

      findMany: async ({ where, orderBy, include, take }: any) => {
        let matches = sheets.filter((s) => s.shopId === where?.shopId);
        if (orderBy?.sheetDate === "desc") {
          matches.sort((a, b) => b.sheetDate.localeCompare(a.sheetDate));
        }
        if (typeof take === "number" && take > 0) {
          matches = matches.slice(0, take);
        }
        return matches.map((m) => {
          const res = { ...m };
          if (include?.items) {
            res.items = sheetItems
              .filter((item) => item.sheetId === m.id)
              .map((item) => ({ ...item }));
          }
          return res;
        });
      },

      update: async ({ where, data }: any) => {
        const idx = sheets.findIndex((s) => s.id === where?.id);
        if (idx >= 0) {
          sheets[idx] = { ...sheets[idx], ...data, updatedAt: new Date() };
          return { ...sheets[idx] };
        }
        return null;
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
          err.meta = { target: ["sheetId", "brandId"] };
          throw err;
        }
        const id = data.id || `item-${sheetItems.length + 1}`;
        const record = {
          id,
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
        const item = sheetItems.find(
          (i) => i.sheetId === where?.sheetId && i.brandId === where?.brandId
        );
        return item ? { ...item } : null;
      },

      findMany: async ({ where }: any) => {
        return sheetItems
          .filter((item) => item.sheetId === where?.sheetId)
          .map((item) => ({ ...item }));
      },

      update: async ({ where, data }: any) => {
        const idx = sheetItems.findIndex((it) => it.id === where?.id);
        if (idx >= 0) {
          sheetItems[idx] = { ...sheetItems[idx], ...data };
          return { ...sheetItems[idx] };
        }
        return null;
      },
    },

    $transaction: async (fn: any) => {
      return await fn(db);
    },
  };

  return db;
}

// ==========================================
// Test Suite 1: Timezone Drift Immunity & Date Validation
// ==========================================

test("validateISODate: accepts strict ISO YYYY-MM-DD literal and rejects invalid dates", () => {
  // Valid calendar dates
  assert.doesNotThrow(() => validateISODate("2026-01-25"));
  assert.doesNotThrow(() => validateISODate("2024-02-29")); // Leap year
  assert.doesNotThrow(() => validateISODate("2026-12-31"));

  // Malformed date strings
  assert.throws(
    () => validateISODate("2026/01/25"),
    /Invalid date format.*2026\/01\/25/
  );
  assert.throws(() => validateISODate("invalid"), /Invalid date format/);
  assert.throws(() => validateISODate(""), /Invalid date format/);
  assert.throws(() => validateISODate("25-01-2026"), /Invalid date format/);
  assert.throws(() => validateISODate("2026-02-31"), /Invalid date format/); // Non-existent date
  assert.throws(() => validateISODate("2025-02-29"), /Invalid date format/); // Non-leap year
  assert.throws(() => validateISODate("2026-13-01"), /Invalid date format/); // Month 13
});

test("POST /api/sheets/generate: rejects malformed dates with 400 Bad Request", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: { name: "Date Validation Shop", area: "Counter A", ownerGoogleId: "sub-date-val" },
  });
  const session = { user: { googleSub: "sub-date-val" } };

  const invalidDates = ["2026/01/25", "invalid", "", "2026-02-31", null];

  for (const date of invalidDates) {
    const req = new Request("http://localhost:3000/api/sheets/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sheetDate: date }),
    });

    const res = await handleGenerateSheet(req, { session, prismaClient: db });
    assert.strictEqual(res.status, 400);
    const data = await res.json();
    assert.strictEqual(data.code, "INVALID_DATE_FORMAT");
  }
});

// ==========================================
// Test Suite 2: Day 1 Initialization (Shop First Day)
// ==========================================

test("Day 1 Generation: initializes all active catalog brands with O.B. = 0 and Rate = 0", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Bhavani Wines", area: "Station Road", ownerGoogleId: "sub-day1" },
  });

  // Pre-populate catalog with 3 brands
  await db.brand.create({
    data: { shopId: shop.id, name: "Royal Stag", size: "Q", packMultiplier: 12, displayOrder: 1 },
  });
  await db.brand.create({
    data: { shopId: shop.id, name: "Royal Stag", size: "P", packMultiplier: 24, displayOrder: 2 },
  });
  await db.brand.create({
    data: { shopId: shop.id, name: "Knockout", size: "", packMultiplier: 12, displayOrder: 3 },
  });

  const session = { user: { googleSub: "sub-day1" } };
  const req = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-24" }),
  });

  const res = await handleGenerateSheet(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 200);

  const data = await res.json();
  assert.strictEqual(data.isNew, true);
  assert.strictEqual(data.sheet.sheetDate, "2026-01-24");
  assert.strictEqual(data.sheet.shopId, shop.id);
  assert.strictEqual(data.sheet.status, "GENERATED");
  assert.strictEqual(data.sheet.version, 1);
  assert.strictEqual(data.sheet.totalSales, 0);
  assert.strictEqual(data.sheet.expenses, 0);
  assert.strictEqual(data.sheet.netCounterCash, 0);

  // Assert line items
  assert.strictEqual(data.sheet.items.length, 3);
  for (const item of data.sheet.items) {
    assert.strictEqual(item.obStock, 0, "Day 1 O.B. must be 0");
    assert.strictEqual(item.received, 0, "Day 1 Received must be 0");
    assert.strictEqual(item.totalStock, 0, "Day 1 Total must be 0");
    assert.strictEqual(item.cbStock, 0, "Day 1 C.B. must be 0");
    assert.strictEqual(item.sales, 0, "Day 1 Sales must be 0");
    assert.strictEqual(item.rate, 0, "Day 1 Rate must be 0");
    assert.strictEqual(item.amount, 0, "Day 1 Amount must be 0");
  }

  // Check display order preservation
  assert.strictEqual(data.sheet.items[0].brandName, "Royal Stag");
  assert.strictEqual(data.sheet.items[0].size, "Q");
  assert.strictEqual(data.sheet.items[1].brandName, "Royal Stag");
  assert.strictEqual(data.sheet.items[1].size, "P");
  assert.strictEqual(data.sheet.items[2].brandName, "Knockout");
  assert.strictEqual(data.sheet.items[2].size, "");
});

// ==========================================
// Test Suite 3: Strict Idempotency Guarantee
// ==========================================

test("Idempotency Guarantee: generating twice for same date returns existing sheet without resetting values", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Idempotent Shop", area: "Main Road", ownerGoogleId: "sub-idem" },
  });

  const b1 = await db.brand.create({
    data: { shopId: shop.id, name: "Black & White", size: "Q", packMultiplier: 12, displayOrder: 1 },
  });

  const session = { user: { googleSub: "sub-idem" } };

  // First call: Generates the sheet
  const req1 = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-24" }),
  });
  const res1 = await handleGenerateSheet(req1, { session, prismaClient: db });
  assert.strictEqual(res1.status, 200);
  const data1 = await res1.json();
  assert.strictEqual(data1.isNew, true);
  const sheetId = data1.sheet.id;

  // Simulate active cashier entries during the day:
  // Received = 12, C.B. = 10, Sales = 2, Rate = 2080, Amount = 4160, Expenses = 300
  const itemInDb = db._sheetItems.find((i: any) => i.sheetId === sheetId && i.brandId === b1.id);
  assert.ok(itemInDb);
  itemInDb.received = 12;
  itemInDb.totalStock = 12;
  itemInDb.cbStock = 10;
  itemInDb.sales = 2;
  itemInDb.rate = 2080;
  itemInDb.amount = 4160;

  const sheetInDb = db._sheets.find((s: any) => s.id === sheetId);
  assert.ok(sheetInDb);
  sheetInDb.totalSales = 4160;
  sheetInDb.expenses = 300;
  sheetInDb.netCounterCash = 3860;
  sheetInDb.status = "DRAFT";

  // Second call for SAME date (e.g., worker opens "Generate Sheet" in afternoon)
  const req2 = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-24" }),
  });
  const res2 = await handleGenerateSheet(req2, { session, prismaClient: db });
  assert.strictEqual(res2.status, 200);
  const data2 = await res2.json();

  assert.strictEqual(data2.isNew, false, "Must indicate existing sheet returned");
  assert.strictEqual(data2.sheet.id, sheetId, "Must return identical sheet ID");
  assert.strictEqual(data2.sheet.status, "DRAFT", "Status must remain preserved");
  assert.strictEqual(data2.sheet.totalSales, 4160, "Active sales total must NOT be wiped");
  assert.strictEqual(data2.sheet.expenses, 300, "Active expenses must NOT be wiped");
  assert.strictEqual(data2.sheet.netCounterCash, 3860, "Net counter cash must NOT be wiped");

  const itemAfter = data2.sheet.items.find((i: any) => i.brandId === b1.id);
  assert.strictEqual(itemAfter.received, 12, "Received count must NOT be reset");
  assert.strictEqual(itemAfter.cbStock, 10, "Closing stock count must NOT be reset");
  assert.strictEqual(itemAfter.sales, 2, "Sales count must NOT be reset");
  assert.strictEqual(itemAfter.rate, 2080, "Rate must NOT be reset");
  assert.strictEqual(itemAfter.amount, 4160, "Amount must NOT be reset");
});

// ==========================================
// Test Suite 4: Sequential Carry-Over Across Dry Days & Holidays
// ==========================================

test("Dry-Day Carry-Over: Day 1 (Jan 24) closed with C.B. = 20, Rate = 250 -> Skip Jan 25 (Dry Day) -> Day 3 (Jan 26) O.B. = 20, Rate = 250", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "CarryOver Shop", area: "Nawabpet", ownerGoogleId: "sub-carry" },
  });

  const b1 = await db.brand.create({
    data: { shopId: shop.id, name: "Royal Stag", size: "Q", packMultiplier: 12, displayOrder: 1 },
  });
  const b2 = await db.brand.create({
    data: { shopId: shop.id, name: "Knockout", size: "", packMultiplier: 12, displayOrder: 2 },
  });

  const session = { user: { googleSub: "sub-carry" } };

  // Step 1: Generate Day 1 (2026-01-24)
  const reqDay1 = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-24" }),
  });
  const resDay1 = await handleGenerateSheet(reqDay1, { session, prismaClient: db });
  assert.strictEqual(resDay1.status, 200);
  const dataDay1 = await resDay1.json();
  const sheetIdDay1 = dataDay1.sheet.id;

  // Step 2: Cashier enters closing balances and rates on Day 1:
  // Royal Stag Q: C.B. = 20, Rate = 250
  // Knockout: C.B. = 14, Rate = 160
  const itemRs = db._sheetItems.find((i: any) => i.sheetId === sheetIdDay1 && i.brandId === b1.id);
  itemRs.cbStock = 20;
  itemRs.rate = 250;

  const itemKo = db._sheetItems.find((i: any) => i.sheetId === sheetIdDay1 && i.brandId === b2.id);
  itemKo.cbStock = 14;
  itemKo.rate = 160;

  // Notice: 2026-01-25 is an Election "Dry Day" - NO SHEET IS GENERATED FOR JAN 25!
  assert.strictEqual(
    db._sheets.some((s: any) => s.sheetDate === "2026-01-25"),
    false,
    "Jan 25 must have no sheet"
  );

  // Step 3: Generate Day 3 (2026-01-26)
  const reqDay3 = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-26" }),
  });
  const resDay3 = await handleGenerateSheet(reqDay3, { session, prismaClient: db });
  assert.strictEqual(resDay3.status, 200);
  const dataDay3 = await resDay3.json();

  assert.strictEqual(dataDay3.isNew, true);
  assert.strictEqual(dataDay3.sheet.sheetDate, "2026-01-26");

  // Step 4: Verify balances and rates carry over from closest prior sheet (Jan 24)
  const rsDay3 = dataDay3.sheet.items.find((i: any) => i.brandId === b1.id);
  assert.ok(rsDay3);
  assert.strictEqual(rsDay3.obStock, 20, "Royal Stag Q O.B. must carry over from Day 1 C.B. (20)");
  assert.strictEqual(rsDay3.rate, 250, "Royal Stag Q Rate must pre-fill from Day 1 Rate (250)");
  assert.strictEqual(rsDay3.received, 0, "Received must be 0");
  assert.strictEqual(rsDay3.totalStock, 20, "Total must equal O.B. (20)");
  assert.strictEqual(rsDay3.cbStock, 0, "C.B. defaults to 0 before evening count");
  assert.strictEqual(rsDay3.sales, 0, "Sales defaults to 0");
  assert.strictEqual(rsDay3.amount, 0, "Amount defaults to 0");

  const koDay3 = dataDay3.sheet.items.find((i: any) => i.brandId === b2.id);
  assert.ok(koDay3);
  assert.strictEqual(koDay3.obStock, 14, "Knockout O.B. must carry over from Day 1 C.B. (14)");
  assert.strictEqual(koDay3.rate, 160, "Knockout Rate must pre-fill from Day 1 Rate (160)");
});

test("Sequential Carry-Over: new brand added to catalog initializes with O.B. = 0 and Rate = 0", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "New Brand Rollover Shop", area: "Central", ownerGoogleId: "sub-new-brand-roll" },
  });

  const b1 = await db.brand.create({
    data: { shopId: shop.id, name: "Old Monk", size: "Q", packMultiplier: 12, displayOrder: 1 },
  });

  const session = { user: { googleSub: "sub-new-brand-roll" } };

  // Day 1 generated and closed
  const req1 = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-20" }),
  });
  const res1 = await handleGenerateSheet(req1, { session, prismaClient: db });
  const data1 = await res1.json();
  const item1 = db._sheetItems.find((i: any) => i.sheetId === data1.sheet.id && i.brandId === b1.id);
  item1.cbStock = 30;
  item1.rate = 180;

  // New brand added to catalog prior to Day 2 generation
  const b2 = await db.brand.create({
    data: { shopId: shop.id, name: "Bacardi White", size: "Q", packMultiplier: 12, displayOrder: 2 },
  });

  // Generate Day 2
  const req2 = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-21" }),
  });
  const res2 = await handleGenerateSheet(req2, { session, prismaClient: db });
  const data2 = await res2.json();

  // Old Monk carries over
  const oldMonk = data2.sheet.items.find((i: any) => i.brandId === b1.id);
  assert.strictEqual(oldMonk.obStock, 30);
  assert.strictEqual(oldMonk.rate, 180);

  // Bacardi White (new brand) initializes with 0
  const bacardi = data2.sheet.items.find((i: any) => i.brandId === b2.id);
  assert.ok(bacardi);
  assert.strictEqual(bacardi.obStock, 0, "New brand must have O.B. = 0");
  assert.strictEqual(bacardi.rate, 0, "New brand must have Rate = 0");
});

// ==========================================
// Test Suite 5: Dynamic Catalog Synchronization
// ==========================================

test("Dynamic Catalog Sync: adding a brand to catalog mid-day dynamically inserts missing SheetItem when opening sheet", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Dynamic Sync Shop", area: "West", ownerGoogleId: "sub-dyn-sync" },
  });

  // Initial catalog: 2 brands
  await db.brand.create({
    data: { shopId: shop.id, name: "Budweiser", size: "", packMultiplier: 12, displayOrder: 1 },
  });
  await db.brand.create({
    data: { shopId: shop.id, name: "Carlsberg", size: "", packMultiplier: 12, displayOrder: 2 },
  });

  const session = { user: { googleSub: "sub-dyn-sync" } };

  // 9:00 AM: Generate Day 1 sheet
  const reqGen = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-24" }),
  });
  const resGen = await handleGenerateSheet(reqGen, { session, prismaClient: db });
  assert.strictEqual(resGen.status, 200);
  const dataGen = await resGen.json();
  assert.strictEqual(dataGen.sheet.items.length, 2);

  // 2:00 PM: Shop manager adds a 3rd brand SKU via the Brand Catalog tab
  const newBrand = await db.brand.create({
    data: { shopId: shop.id, name: "Tuborg Strong", size: "", packMultiplier: 12, displayOrder: 3 },
  });

  // 2:05 PM: Cashier opens/refreshes the sheet via GET /api/sheets?date=2026-01-24
  const reqGet = new Request("http://localhost:3000/api/sheets?date=2026-01-24");
  const resGet = await handleGetSheets(reqGet, { session, prismaClient: db });
  assert.strictEqual(resGet.status, 200);
  const dataGet = await resGet.json();

  // Assert Tuborg Strong was dynamically inserted into sheet items
  assert.strictEqual(dataGet.sheet.items.length, 3);
  const tuborgItem = dataGet.sheet.items.find((i: any) => i.brandId === newBrand.id);
  assert.ok(tuborgItem, "Tuborg Strong SheetItem row must exist");
  assert.strictEqual(tuborgItem.brandName, "Tuborg Strong");
  assert.strictEqual(tuborgItem.size, "");
  assert.strictEqual(tuborgItem.obStock, 0);
  assert.strictEqual(tuborgItem.received, 0);
  assert.strictEqual(tuborgItem.totalStock, 0);
  assert.strictEqual(tuborgItem.cbStock, 0);
  assert.strictEqual(tuborgItem.sales, 0);
  assert.strictEqual(tuborgItem.rate, 0);
  assert.strictEqual(tuborgItem.amount, 0);

  // Assert item was persisted to mock database
  const persistedItem = db._sheetItems.find((i: any) => i.brandId === newBrand.id);
  assert.ok(persistedItem, "Dynamic item must be persisted in database");
});

test("Dynamic Catalog Sync: does NOT add items to finalized/locked historical sheets", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Locked Sheet Shop", area: "East", ownerGoogleId: "sub-locked" },
  });

  await db.brand.create({
    data: { shopId: shop.id, name: "Antiquity Blue", size: "Q", packMultiplier: 12, displayOrder: 1 },
  });

  // Pre-seed an archived/locked sheet from last month
  const lockedSheet = await db.dailySheet.create({
    data: {
      shopId: shop.id,
      sheetDate: "2025-12-15",
      status: "LOCKED",
    },
  });
  await db.sheetItem.create({
    data: {
      sheetId: lockedSheet.id,
      brandId: "brand-1",
      brandName: "Antiquity Blue",
      size: "Q",
    },
  });

  // Add brand today
  await db.brand.create({
    data: { shopId: shop.id, name: "Signature", size: "Q", packMultiplier: 12, displayOrder: 2 },
  });

  const session = { user: { googleSub: "sub-locked" } };
  const req = new Request("http://localhost:3000/api/sheets?date=2025-12-15");
  const res = await handleGetSheets(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 200);
  const data = await res.json();

  // Items must remain 1 — locked sheet is not synchronized
  assert.strictEqual(data.sheet.items.length, 1);
});

// ==========================================
// Test Suite 6: Strict Tenant Isolation
// ==========================================

test("Tenant Isolation: Shop A cannot generate or retrieve sheets belonging to Shop B", async () => {
  const db = createMockPrisma();

  const shopA = await db.shop.create({
    data: { name: "Shop Alpha", area: "Area A", ownerGoogleId: "sub-alpha" },
  });
  const shopB = await db.shop.create({
    data: { name: "Shop Beta", area: "Area B", ownerGoogleId: "sub-beta" },
  });

  await db.brand.create({
    data: { shopId: shopA.id, name: "Alpha Brand", size: "Q", packMultiplier: 12, displayOrder: 1 },
  });
  await db.brand.create({
    data: { shopId: shopB.id, name: "Beta Brand", size: "Q", packMultiplier: 12, displayOrder: 1 },
  });

  const sessionA = { user: { googleSub: "sub-alpha" } };
  const sessionB = { user: { googleSub: "sub-beta" } };

  // Shop A generates sheet for 2026-01-24
  const reqGenA = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-24" }),
  });
  const resGenA = await handleGenerateSheet(reqGenA, { session: sessionA, prismaClient: db });
  assert.strictEqual(resGenA.status, 200);
  const dataGenA = await resGenA.json();
  assert.strictEqual(dataGenA.sheet.shopId, shopA.id);

  // Shop B attempts to retrieve 2026-01-24 via GET /api/sheets?date=2026-01-24
  // Since Shop B has not generated a sheet for this date, it must return 404 SHEET_NOT_FOUND
  const reqGetB = new Request("http://localhost:3000/api/sheets?date=2026-01-24");
  const resGetB = await handleGetSheets(reqGetB, { session: sessionB, prismaClient: db });
  assert.strictEqual(resGetB.status, 404);
  const dataGetB = await resGetB.json();
  assert.strictEqual(dataGetB.code, "SHEET_NOT_FOUND");

  // Shop B generates its own sheet for 2026-01-24
  const reqGenB = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-24" }),
  });
  const resGenB = await handleGenerateSheet(reqGenB, { session: sessionB, prismaClient: db });
  assert.strictEqual(resGenB.status, 200);
  const dataGenB = await resGenB.json();
  assert.strictEqual(dataGenB.sheet.shopId, shopB.id);
  assert.strictEqual(dataGenB.sheet.items[0].brandName, "Beta Brand");

  // Listing sheets for Shop A returns only Shop A's sheets
  const reqListA = new Request("http://localhost:3000/api/sheets");
  const resListA = await handleGetSheets(reqListA, { session: sessionA, prismaClient: db });
  assert.strictEqual(resListA.status, 200);
  const dataListA = await resListA.json();
  assert.strictEqual(dataListA.sheets.length, 1);
  assert.strictEqual(dataListA.sheets[0].shopId, shopA.id);
});

// ==========================================
// Test Suite 7: API Route Error Handling & Edge Cases
// ==========================================

test("POST /api/sheets/generate: rejects unauthenticated requests with 401", async () => {
  const db = createMockPrisma();
  const req = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-25" }),
  });

  const res = await handleGenerateSheet(req, { session: null, prismaClient: db });
  assert.strictEqual(res.status, 401);
  const data = await res.json();
  assert.strictEqual(data.code, "UNAUTHORIZED");
});

test("POST /api/sheets/generate: rejects user without onboarded shop with 404", async () => {
  const db = createMockPrisma();
  const session = { user: { id: "no-shop-user", googleSub: "sub-no-shop" } };

  const req = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-25" }),
  });

  const res = await handleGenerateSheet(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 404);
  const data = await res.json();
  assert.strictEqual(data.code, "SHOP_NOT_FOUND");
});

test("POST /api/sheets/generate: rejects invalid JSON body with 400", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: { name: "JSON Test Shop", area: "North", ownerGoogleId: "sub-json" },
  });
  const session = { user: { googleSub: "sub-json" } };

  const req = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "invalid-json-string{",
  });

  const res = await handleGenerateSheet(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 400);
  const data = await res.json();
  assert.strictEqual(data.code, "BAD_REQUEST");
});

test("GET /api/sheets: rejects malformed date query parameter with 400", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: { name: "Get Date Shop", area: "South", ownerGoogleId: "sub-get-date" },
  });
  const session = { user: { googleSub: "sub-get-date" } };

  const req = new Request("http://localhost:3000/api/sheets?date=2026/01/25");
  const res = await handleGetSheets(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 400);
  const data = await res.json();
  assert.strictEqual(data.code, "INVALID_DATE_FORMAT");
});

test("POST /api/sheets/generate: gracefully recovers from concurrent P2002 race condition", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Race Condition Shop", area: "Center", ownerGoogleId: "sub-race-sheet" },
  });
  const session = { user: { googleSub: "sub-race-sheet" } };

  // Pre-seed the sheet
  const preSeeded = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-24" },
  });

  // Mock dailySheet.findUnique to simulate the first check missing (finding null)
  let callCount = 0;
  const originalFindUnique = db.dailySheet.findUnique;
  db.dailySheet.findUnique = async (args: any) => {
    callCount++;
    if (callCount === 1) {
      // First check in generateOrGetSheet returns null (simulating concurrent window)
      return null;
    }
    // Subsequent calls return the actual seeded sheet
    return originalFindUnique(args);
  };

  const req = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-24" }),
  });

  const res = await handleGenerateSheet(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 200);
  const data = await res.json();
  assert.strictEqual(data.isNew, false);
  assert.strictEqual(data.sheet.id, preSeeded.id);

  db.dailySheet.findUnique = originalFindUnique;
});

test("Dynamic Catalog Sync: handles concurrent P2002 race condition when syncing missing brands in parallel", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Parallel Sync Shop", area: "Market", ownerGoogleId: "sub-par-sync" },
  });

  const b1 = await db.brand.create({
    data: { shopId: shop.id, name: "Kingfisher Premium", size: "", packMultiplier: 12, displayOrder: 1 },
  });

  const session = { user: { googleSub: "sub-par-sync" } };

  // Generate sheet with 1 brand
  const req1 = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-24" }),
  });
  const res1 = await handleGenerateSheet(req1, { session, prismaClient: db });
  const data1 = await res1.json();
  assert.strictEqual(data1.sheet.items.length, 1);

  // Add brand 2 to catalog
  const b2 = await db.brand.create({
    data: { shopId: shop.id, name: "Heineken", size: "", packMultiplier: 12, displayOrder: 2 },
  });

  // Simulate concurrent requests hitting syncCatalogItems simultaneously
  // Both requests fetch the sheet, both see b2 is missing, and both try to insert it.
  const sheetToSyncA = await db.dailySheet.findUnique({
    where: { shopId_sheetDate: { shopId: shop.id, sheetDate: "2026-01-24" } },
    include: { items: true },
  });
  const sheetToSyncB = await db.dailySheet.findUnique({
    where: { shopId_sheetDate: { shopId: shop.id, sheetDate: "2026-01-24" } },
    include: { items: true },
  });

  // Execute both syncs concurrently
  const [resultA, resultB] = await Promise.all([
    generationService.syncCatalogItems(sheetToSyncA, shop.id, db),
    generationService.syncCatalogItems(sheetToSyncB, shop.id, db),
  ]);

  // Both must complete cleanly without throwing P2002
  assert.strictEqual(resultA.items.length, 2);
  assert.strictEqual(resultB.items.length, 2);
  assert.ok(resultA.items.some((i: any) => i.brandId === b2.id));
  assert.ok(resultB.items.some((i: any) => i.brandId === b2.id));

  // Exactly one Heineken item row exists in the database
  const heinekenItems = db._sheetItems.filter(
    (i: any) => i.sheetId === data1.sheet.id && i.brandId === b2.id
  );
  assert.strictEqual(heinekenItems.length, 1, "Must not create duplicate sheetItem rows");
});

test("Dynamic Catalog Sync: automatically queries database when sheet.items is not preloaded on sheet object", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Lazy Load Shop", area: "Center", ownerGoogleId: "sub-lazy" },
  });

  const b1 = await db.brand.create({
    data: { shopId: shop.id, name: "Old Monk", size: "Q", packMultiplier: 12, displayOrder: 1 },
  });

  const sheet = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-24", status: "DRAFT" },
  });
  await db.sheetItem.create({
    data: {
      sheetId: sheet.id,
      brandId: b1.id,
      brandName: b1.name,
      size: b1.size,
    },
  });

  // Pass sheet object where sheet.items is explicitly undefined (not included in findUnique)
  const bareSheet = { id: sheet.id, shopId: shop.id, sheetDate: "2026-01-24", status: "DRAFT" };
  const synced = await generationService.syncCatalogItems(bareSheet, shop.id, db);

  // Must have loaded the existing items and NOT duplicated Old Monk
  assert.strictEqual(synced.items.length, 1);
  assert.strictEqual(synced.items[0].brandName, "Old Monk");
});

test("getSheetByDate: preserves catalog display ordering on locked sheets without inserting items", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Order Locked Shop", area: "Sector 4", ownerGoogleId: "sub-ord-lock" },
  });

  const b1 = await db.brand.create({
    data: { shopId: shop.id, name: "Brand First", size: "Q", packMultiplier: 12, displayOrder: 1 },
  });
  const b2 = await db.brand.create({
    data: { shopId: shop.id, name: "Brand Second", size: "Q", packMultiplier: 12, displayOrder: 2 },
  });
  // Add a brand that is NOT on the locked sheet
  await db.brand.create({
    data: { shopId: shop.id, name: "Brand Third (New)", size: "Q", packMultiplier: 12, displayOrder: 3 },
  });

  const lockedSheet = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-10", status: "LOCKED" },
  });

  // Insert items in REVERSE order
  await db.sheetItem.create({
    data: { sheetId: lockedSheet.id, brandId: b2.id, brandName: b2.name, size: b2.size },
  });
  await db.sheetItem.create({
    data: { sheetId: lockedSheet.id, brandId: b1.id, brandName: b1.name, size: b1.size },
  });

  const session = { user: { googleSub: "sub-ord-lock" } };
  const req = new Request("http://localhost:3000/api/sheets?date=2026-01-10");
  const res = await handleGetSheets(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 200);
  const data = await res.json();

  // Locked sheet must NOT have the 3rd brand added
  assert.strictEqual(data.sheet.items.length, 2);
  // But existing items must be sorted by catalog display order!
  assert.strictEqual(data.sheet.items[0].brandName, "Brand First");
  assert.strictEqual(data.sheet.items[1].brandName, "Brand Second");
});

test("GET /api/sheets: respects limit query parameter for recent sheets pagination", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Pagination Shop", area: "North", ownerGoogleId: "sub-page" },
  });

  // Create 5 daily sheets
  for (let i = 1; i <= 5; i++) {
    const day = String(i).padStart(2, "0");
    await db.dailySheet.create({
      data: { shopId: shop.id, sheetDate: `2026-01-${day}` },
    });
  }

  const session = { user: { googleSub: "sub-page" } };

  // Fetch with limit=2
  const reqLimit2 = new Request("http://localhost:3000/api/sheets?limit=2");
  const resLimit2 = await handleGetSheets(reqLimit2, { session, prismaClient: db });
  assert.strictEqual(resLimit2.status, 200);
  const dataLimit2 = await resLimit2.json();
  assert.strictEqual(dataLimit2.sheets.length, 2);
  assert.strictEqual(dataLimit2.sheets[0].sheetDate, "2026-01-05");
  assert.strictEqual(dataLimit2.sheets[1].sheetDate, "2026-01-04");

  // Fetch without limit returns all 5
  const reqAll = new Request("http://localhost:3000/api/sheets");
  const resAll = await handleGetSheets(reqAll, { session, prismaClient: db });
  assert.strictEqual(resAll.status, 200);
  const dataAll = await resAll.json();
  assert.strictEqual(dataAll.sheets.length, 5);
});

test("generateOrGetSheet and getSheetByDate: rejects missing or empty shopId with GenerationError 400", async () => {
  const db = createMockPrisma();

  await assert.rejects(
    async () => {
      await generationService.generateOrGetSheet({
        shopId: "",
        sheetDate: "2026-01-24",
        prismaClient: db,
      });
    },
    (err: any) => {
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, "INVALID_SHOP_ID");
      return true;
    }
  );

  await assert.rejects(
    async () => {
      await generationService.getSheetByDate({
        shopId: "   ",
        sheetDate: "2026-01-24",
        prismaClient: db,
      });
    },
    (err: any) => {
      assert.strictEqual(err.statusCode, 400);
      assert.strictEqual(err.code, "INVALID_SHOP_ID");
      return true;
    }
  );
});

test("Sequential Carry-Over: resolves prior item by (name, size) fallback if brandId changed", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Re-seeded Brand Shop", area: "Highway", ownerGoogleId: "sub-reseed" },
  });

  // Day 1 generated with old brand ID
  const oldBrandId = "old-brand-id-123";
  const priorSheet = await db.dailySheet.create({
    data: { shopId: shop.id, sheetDate: "2026-01-20" },
  });
  await db.sheetItem.create({
    data: {
      sheetId: priorSheet.id,
      brandId: oldBrandId,
      brandName: "Royal Stag",
      size: "Q",
      cbStock: 45,
      rate: 260,
    },
  });

  // Brand was re-created in catalog with a NEW brand ID (same name & size)
  const newBrand = await db.brand.create({
    data: {
      id: "new-brand-id-456",
      shopId: shop.id,
      name: "Royal Stag",
      size: "Q",
      packMultiplier: 12,
      displayOrder: 1,
    },
  });

  const session = { user: { googleSub: "sub-reseed" } };
  const req = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-21" }),
  });
  const res = await handleGenerateSheet(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 200);
  const data = await res.json();

  // Carry-over must have successfully matched by (name, size) fallback!
  const item = data.sheet.items.find((i: any) => i.brandId === newBrand.id);
  assert.ok(item);
  assert.strictEqual(item.obStock, 45, "Must carry over C.B. (45) via (name, size) fallback");
  assert.strictEqual(item.rate, 260, "Must carry over Rate (260) via (name, size) fallback");
});

test("generateOrGetSheet: uses batched sheetItem.createMany when supported and preserves catalog displayOrder", async () => {
  const db = createMockPrisma();
  let createManyCalls = 0;
  let singleCreateCalls = 0;

  const origCreate = db.sheetItem.create;
  db.sheetItem.create = async (args: any) => {
    singleCreateCalls++;
    return origCreate(args);
  };
  db.sheetItem.createMany = async ({ data }: any) => {
    createManyCalls++;
    for (const row of data) {
      await origCreate({ data: row });
    }
    return { count: data.length };
  };

  const shop = await db.shop.create({
    data: { name: "Batched CreateMany Shop", area: "Main", ownerGoogleId: "sub-batch" },
  });

  await db.brand.create({
    data: { shopId: shop.id, name: "Royal Challenge", size: "Q", packMultiplier: 12, displayOrder: 1 },
  });
  await db.brand.create({
    data: { shopId: shop.id, name: "Imperial Blue", size: "P", packMultiplier: 24, displayOrder: 2 },
  });
  await db.brand.create({
    data: { shopId: shop.id, name: "Kingfisher Strong", size: "", packMultiplier: 12, displayOrder: 3 },
  });

  const result = await generationService.generateOrGetSheet({
    shopId: shop.id,
    sheetDate: "2026-02-01",
    prismaClient: db,
  });

  assert.strictEqual(result.isNew, true);
  assert.strictEqual(createManyCalls, 1, "Must execute exactly 1 batched createMany call");
  assert.strictEqual(result.sheet.items.length, 3);
  assert.strictEqual(result.sheet.items[0].brandName, "Royal Challenge");
  assert.strictEqual(result.sheet.items[1].brandName, "Imperial Blue");
  assert.strictEqual(result.sheet.items[2].brandName, "Kingfisher Strong");
  for (const item of result.sheet.items) {
    assert.strictEqual(item.rate, 0, "Initial rate must be 0");
  }
});


