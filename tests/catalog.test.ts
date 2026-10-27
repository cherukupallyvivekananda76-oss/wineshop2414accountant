import { test } from "node:test";
import assert from "node:assert";
import { POST as handleOnboard } from "../src/app/api/shops/onboard/route.ts";
import { GET as handleGetCurrentShop } from "../src/app/api/shops/current/route.ts";
import {
  GET as handleGetBrands,
  POST as handleAddBrand,
  DELETE as handleDeleteBrand,
} from "../src/app/api/brands/route.ts";
import { SEED_BRANDS, getDefaultPackMultiplier } from "../src/lib/constants.ts";

/**
 * Creates an in-memory mock Prisma client supporting Shop and Brand models
 * with relational isolation and unique constraints.
 */
function createMockPrisma() {
  const shops: any[] = [];
  const brands: any[] = [];

  return {
    _shops: shops,
    _brands: brands,
    shop: {
      create: async ({ data }: any) => {
        if (shops.some((s) => s.ownerGoogleId === data.ownerGoogleId)) {
          const err: any = new Error("Unique constraint failed on the fields: (`ownerGoogleId`)");
          err.code = "P2002";
          err.meta = { target: ["ownerGoogleId"] };
          throw err;
        }
        const id = data.id || `shop-${shops.length + 1}`;
        const record = { id, createdAt: new Date(), updatedAt: new Date(), ...data };
        shops.push(record);
        return record;
      },
      delete: async ({ where }: any) => {
        const idx = shops.findIndex((s) => s.id === where?.id);
        if (idx >= 0) {
          return shops.splice(idx, 1)[0];
        }
        return null;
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
        if (
          brands.some(
            (b) =>
              b.shopId === data.shopId &&
              b.name === data.name &&
              b.size === data.size
          )
        ) {
          const err: any = new Error("Unique constraint failed on the fields: (`shopId`,`name`,`size`)");
          err.code = "P2002";
          err.meta = { target: ["shopId", "name", "size"] };
          throw err;
        }
        const id = data.id || `brand-${brands.length + 1}`;
        const record = { id, createdAt: new Date(), updatedAt: new Date(), ...data };
        brands.push(record);
        return record;
      },
      findUnique: async ({ where }: any) => {
        if (where?.shopId_name_size) {
          const { shopId, name, size } = where.shopId_name_size;
          return (
            brands.find(
              (b) => b.shopId === shopId && b.name === name && b.size === size
            ) || null
          );
        }
        return null;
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
        return results;
      },
      findFirst: async ({ where, orderBy }: any) => {
        const matches = brands.filter((b) => b.shopId === where?.shopId);
        if (orderBy?.displayOrder === "desc") {
          matches.sort((a, b) => (b.displayOrder ?? 0) - (a.displayOrder ?? 0));
        }
        return matches[0] || null;
      },
      upsert: async ({ where, update, create }: any) => {
        const { shopId, name, size } = where.shopId_name_size;
        const existingIdx = brands.findIndex(
          (b) => b.shopId === shopId && b.name === name && b.size === size
        );
        if (existingIdx >= 0) {
          brands[existingIdx] = { ...brands[existingIdx], ...update };
          return brands[existingIdx];
        } else {
          const id = `brand-${brands.length + 1}`;
          const record = { id, ...create };
          brands.push(record);
          return record;
        }
      },
    },
  };
}

// ==========================================
// Test Suite 1: First-Time Onboarding Flow
// ==========================================

test("POST /api/shops/onboard: creates shop and seeds 38 brands / 89 SKUs", async () => {
  const db = createMockPrisma();
  const session = {
    user: {
      id: "owner-usr-100",
      googleSub: "google-sub-100",
      email: "bhavani@wines.com",
      name: "Bhavani Owner",
    },
  };

  const req = new Request("http://localhost:3000/api/shops/onboard", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Jai Bhavani Wines",
      area: "Nawabpet",
    }),
  });

  const res = await handleOnboard(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 201);

  const data = await res.json();
  assert.strictEqual(data.success, true);
  assert.strictEqual(data.shop.name, "Jai Bhavani Wines");
  assert.strictEqual(data.shop.area, "Nawabpet");
  assert.strictEqual(data.shop.ownerGoogleId, "google-sub-100");

  const expectedVariantCount = SEED_BRANDS.reduce(
    (acc, b) => acc + b.sizes.length,
    0
  );
  assert.strictEqual(data.seededBrands, expectedVariantCount);
  assert.strictEqual(db._brands.length, expectedVariantCount);

  // Spot-check beer has blank size code and default multiplier 12
  const knockout = db._brands.find((b) => b.name === "Knockout");
  assert.ok(knockout, "Knockout must be present");
  assert.strictEqual(knockout.size, "");
  assert.strictEqual(knockout.packMultiplier, 12);
});

test("POST /api/shops/onboard: rejects unauthenticated request with 401", async () => {
  const db = createMockPrisma();
  const req = new Request("http://localhost:3000/api/shops/onboard", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Demo Shop", area: "Station Road" }),
  });

  const res = await handleOnboard(req, { session: null, prismaClient: db });
  assert.strictEqual(res.status, 401);
  const data = await res.json();
  assert.strictEqual(data.code, "UNAUTHORIZED");
});

test("POST /api/shops/onboard: rejects missing shop name or area with 400", async () => {
  const db = createMockPrisma();
  const session = { user: { id: "u-1", googleSub: "sub-1" } };

  // Missing name
  const req1 = new Request("http://localhost:3000/api/shops/onboard", {
    method: "POST",
    body: JSON.stringify({ name: "   ", area: "Counter 1" }),
  });
  const res1 = await handleOnboard(req1, { session, prismaClient: db });
  assert.strictEqual(res1.status, 400);

  // Missing area
  const req2 = new Request("http://localhost:3000/api/shops/onboard", {
    method: "POST",
    body: JSON.stringify({ name: "Valid Shop", area: "" }),
  });
  const res2 = await handleOnboard(req2, { session, prismaClient: db });
  assert.strictEqual(res2.status, 400);
});

test("POST /api/shops/onboard: rejects duplicate onboarding for existing owner with 409", async () => {
  const db = createMockPrisma();
  const session = { user: { id: "u-dup", googleSub: "sub-dup" } };

  // Pre-seed an existing shop
  await db.shop.create({
    data: {
      name: "Existing Shop",
      area: "Old Area",
      ownerGoogleId: "sub-dup",
    },
  });

  const req = new Request("http://localhost:3000/api/shops/onboard", {
    method: "POST",
    body: JSON.stringify({ name: "Second Shop Attempt", area: "New Area" }),
  });

  const res = await handleOnboard(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 409);
  const data = await res.json();
  assert.strictEqual(data.code, "SHOP_ALREADY_EXISTS");
});

test("GET /api/shops/current: reports onboarding requirement correctly", async () => {
  const db = createMockPrisma();
  const sessionNew = { user: { id: "u-fresh", googleSub: "sub-fresh" } };

  const req = new Request("http://localhost:3000/api/shops/current");

  // User without shop
  const res1 = await handleGetCurrentShop(req, { session: sessionNew, prismaClient: db });
  assert.strictEqual(res1.status, 200);
  const data1 = await res1.json();
  assert.strictEqual(data1.needsOnboarding, true);
  assert.strictEqual(data1.shop, null);

  // User after onboarding
  await db.shop.create({
    data: { name: "Fresh Shop", area: "Counter A", ownerGoogleId: "sub-fresh" },
  });
  const res2 = await handleGetCurrentShop(req, { session: sessionNew, prismaClient: db });
  assert.strictEqual(res2.status, 200);
  const data2 = await res2.json();
  assert.strictEqual(data2.needsOnboarding, false);
  assert.strictEqual(data2.shop.name, "Fresh Shop");
});

// ==========================================
// Test Suite 2: Brand Catalog Tenant Isolation
// ==========================================

test("GET /api/brands: guarantees strict tenant isolation between Shop A and Shop B", async () => {
  const db = createMockPrisma();

  // Create Shop A and Shop B
  const shopA = await db.shop.create({
    data: { name: "Shop Alpha", area: "Area A", ownerGoogleId: "sub-alpha" },
  });
  const shopB = await db.shop.create({
    data: { name: "Shop Beta", area: "Area B", ownerGoogleId: "sub-beta" },
  });

  // Populate Shop A brands
  await db.brand.create({
    data: { shopId: shopA.id, name: "Royal Stag", size: "Q", packMultiplier: 12, displayOrder: 1 },
  });
  await db.brand.create({
    data: { shopId: shopA.id, name: "Royal Stag", size: "P", packMultiplier: 24, displayOrder: 2 },
  });

  // Populate Shop B brand
  await db.brand.create({
    data: { shopId: shopB.id, name: "Knockout", size: "", packMultiplier: 12, displayOrder: 1 },
  });

  const sessionA = { user: { googleSub: "sub-alpha", id: "user-a" } };
  const sessionB = { user: { googleSub: "sub-beta", id: "user-b" } };

  // Fetch as Shop A
  const reqA = new Request("http://localhost:3000/api/brands?shopId=shop-beta-spoofed");
  const resA = await handleGetBrands(reqA, { session: sessionA, prismaClient: db });
  assert.strictEqual(resA.status, 200);
  const dataA = await resA.json();
  assert.strictEqual(dataA.brands.length, 2);
  assert.ok(dataA.brands.every((b: any) => b.shopId === shopA.id));
  assert.strictEqual(dataA.brands[0].name, "Royal Stag");

  // Fetch as Shop B
  const reqB = new Request("http://localhost:3000/api/brands");
  const resB = await handleGetBrands(reqB, { session: sessionB, prismaClient: db });
  assert.strictEqual(resB.status, 200);
  const dataB = await resB.json();
  assert.strictEqual(dataB.brands.length, 1);
  assert.strictEqual(dataB.brands[0].name, "Knockout");
  assert.strictEqual(dataB.brands[0].shopId, shopB.id);
});

// ==========================================
// Test Suite 3: Adding Brands & Default Multiplier Mapping
// ==========================================

test("POST /api/brands: automatically assigns default pack multiplier based on size code", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Multiplier Shop", area: "Central", ownerGoogleId: "sub-mult" },
  });
  const session = { user: { googleSub: "sub-mult" } };

  const testCases = [
    { size: "N", expectedMultiplier: 48, brand: "Simba Stout" },
    { size: "P", expectedMultiplier: 24, brand: "Simba Stout" },
    { size: "Q", expectedMultiplier: 12, brand: "Simba Stout" },
    { size: "D", expectedMultiplier: 96, brand: "Simba Stout" },
    { size: "L", expectedMultiplier: 12, brand: "Simba Stout" },
    { size: "", expectedMultiplier: 12, brand: "Simba Witbier" }, // Beer (Blank)
  ];

  for (const tc of testCases) {
    const req = new Request("http://localhost:3000/api/brands", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: tc.brand,
        size: tc.size,
        // packMultiplier intentionally omitted to test automatic default assignment
      }),
    });

    const res = await handleAddBrand(req, { session, prismaClient: db });
    assert.strictEqual(res.status, 201, `Failed to create brand SKU for size "${tc.size}"`);
    const data = await res.json();
    assert.strictEqual(
      data.brand.packMultiplier,
      tc.expectedMultiplier,
      `Size "${tc.size}" must auto-assign multiplier ${tc.expectedMultiplier}`
    );
    assert.strictEqual(data.brand.size, tc.size);
    assert.strictEqual(data.brand.shopId, shop.id);
  }
});

test("POST /api/brands: allows custom pack multiplier override and sanitizes aliases", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Custom Pack Shop", area: "North", ownerGoogleId: "sub-custom" },
  });
  const session = { user: { googleSub: "sub-custom" } };

  const req = new Request("http://localhost:3000/api/brands", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Corona Extra",
      size: "", // Beer
      packMultiplier: 24, // Custom override: 24 btls per crate instead of standard 12
      aliases: ["CORONA", " CORONA BEER ", ""],
    }),
  });

  const res = await handleAddBrand(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 201);
  const data = await res.json();
  assert.strictEqual(data.brand.packMultiplier, 24);
  assert.deepStrictEqual(data.brand.aliases, ["CORONA", "CORONA BEER"]);
  assert.strictEqual(data.brand.size, "");
});

test("POST /api/brands: rejects duplicate SKU on (shopId, name, size) with 409", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Duplicate Shop", area: "East", ownerGoogleId: "sub-dup-sku" },
  });
  const session = { user: { googleSub: "sub-dup-sku" } };

  // 1. Initial creation succeeds
  const req1 = new Request("http://localhost:3000/api/brands", {
    method: "POST",
    body: JSON.stringify({ name: "Royal Stag", size: "Q" }),
  });
  const res1 = await handleAddBrand(req1, { session, prismaClient: db });
  assert.strictEqual(res1.status, 201);

  // 2. Duplicate with identical (shopId, name, size) is rejected
  const req2 = new Request("http://localhost:3000/api/brands", {
    method: "POST",
    body: JSON.stringify({ name: "Royal Stag", size: "Q" }),
  });
  const res2 = await handleAddBrand(req2, { session, prismaClient: db });
  assert.strictEqual(res2.status, 409);
  const data2 = await res2.json();
  assert.strictEqual(data2.code, "DUPLICATE_BRAND_SKU");

  // 3. Same name with DIFFERENT size succeeds
  const req3 = new Request("http://localhost:3000/api/brands", {
    method: "POST",
    body: JSON.stringify({ name: "Royal Stag", size: "P" }),
  });
  const res3 = await handleAddBrand(req3, { session, prismaClient: db });
  assert.strictEqual(res3.status, 201);
});

test("POST /api/brands: rejects invalid size code with 400", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: { name: "Invalid Size Shop", area: "South", ownerGoogleId: "sub-inv" },
  });
  const session = { user: { googleSub: "sub-inv" } };

  const req = new Request("http://localhost:3000/api/brands", {
    method: "POST",
    body: JSON.stringify({ name: "Test Brand", size: "XXL" }),
  });

  const res = await handleAddBrand(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 400);
  const data = await res.json();
  assert.strictEqual(data.code, "INVALID_SIZE_CODE");
});

test("POST /api/brands: rejects missing brand name with 400", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: { name: "Missing Name Shop", area: "South", ownerGoogleId: "sub-inv-2" },
  });
  const session = { user: { googleSub: "sub-inv-2" } };

  const req = new Request("http://localhost:3000/api/brands", {
    method: "POST",
    body: JSON.stringify({ name: "   ", size: "Q" }),
  });

  const res = await handleAddBrand(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 400);
  const data = await res.json();
  assert.strictEqual(data.code, "MISSING_BRAND_NAME");
});

// ==========================================
// Test Suite 4: No-Deletion Policy Enforcement
// ==========================================

test("DELETE /api/brands: strictly enforces No-Deletion policy returning 405 Method Not Allowed", async () => {
  const res = await handleDeleteBrand();
  assert.strictEqual(res.status, 405);
  const data = await res.json();
  assert.strictEqual(data.code, "NO_DELETION_POLICY_ENFORCED");
  assert.strictEqual(res.headers.get("Allow"), "GET, POST");
});

// ==========================================
// Test Suite 5: Robustness, Race Conditions & Edge Cases
// ==========================================

test("POST /api/brands: rejects missing size code with 400 when size is omitted or null", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: { name: "Size Validation Shop", area: "West", ownerGoogleId: "sub-size-val" },
  });
  const session = { user: { googleSub: "sub-size-val" } };

  // 1. size omitted completely
  const req1 = new Request("http://localhost:3000/api/brands", {
    method: "POST",
    body: JSON.stringify({ name: "Old Monk" }),
  });
  const res1 = await handleAddBrand(req1, { session, prismaClient: db });
  assert.strictEqual(res1.status, 400);
  const data1 = await res1.json();
  assert.strictEqual(data1.code, "MISSING_SIZE_CODE");

  // 2. size is null
  const req2 = new Request("http://localhost:3000/api/brands", {
    method: "POST",
    body: JSON.stringify({ name: "Old Monk", size: null }),
  });
  const res2 = await handleAddBrand(req2, { session, prismaClient: db });
  assert.strictEqual(res2.status, 400);
  const data2 = await res2.json();
  assert.strictEqual(data2.code, "MISSING_SIZE_CODE");

  // 3. size is explicit empty string "" (Beer) -> SUCCEEDS
  const req3 = new Request("http://localhost:3000/api/brands", {
    method: "POST",
    body: JSON.stringify({ name: "Kingfisher Strong", size: "" }),
  });
  const res3 = await handleAddBrand(req3, { session, prismaClient: db });
  assert.strictEqual(res3.status, 201);
  const data3 = await res3.json();
  assert.strictEqual(data3.brand.size, "");
  assert.strictEqual(data3.brand.packMultiplier, 12);
});

test("POST /api/brands: handles concurrent race condition via P2002 returning 409", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Race Brand Shop", area: "Center", ownerGoogleId: "sub-race-brand" },
  });
  const session = { user: { googleSub: "sub-race-brand" } };

  // Pre-insert brand into db
  await db.brand.create({
    data: {
      shopId: shop.id,
      name: "Haywards 5000",
      size: "",
      packMultiplier: 12,
    },
  });

  // Mock db.brand.findUnique returning null (simulating concurrent race condition window)
  const originalFindUnique = db.brand.findUnique;
  db.brand.findUnique = async () => null;

  const req = new Request("http://localhost:3000/api/brands", {
    method: "POST",
    body: JSON.stringify({ name: "Haywards 5000", size: "" }),
  });

  const res = await handleAddBrand(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 409);
  const data = await res.json();
  assert.strictEqual(data.code, "DUPLICATE_BRAND_SKU");

  db.brand.findUnique = originalFindUnique;
});

test("POST /api/shops/onboard: handles concurrent race condition via P2002 returning 409", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: { name: "Pre-existing Shop", area: "Area X", ownerGoogleId: "sub-race-owner" },
  });
  const session = { user: { googleSub: "sub-race-owner" } };

  // Mock db.shop.findFirst returning null (simulating concurrent window)
  const originalFindFirst = db.shop.findFirst;
  db.shop.findFirst = async () => null;

  const req = new Request("http://localhost:3000/api/shops/onboard", {
    method: "POST",
    body: JSON.stringify({ name: "Concurrent Shop", area: "Area Y" }),
  });

  const res = await handleOnboard(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 409);
  const data = await res.json();
  assert.strictEqual(data.code, "SHOP_ALREADY_EXISTS");

  db.shop.findFirst = originalFindFirst;
});

test("POST /api/shops/onboard: cleans up orphaned shop record if seeding fails", async () => {
  const db = createMockPrisma();
  const session = { user: { googleSub: "sub-fail-seed" } };

  // Make brand.upsert fail to simulate seeding failure
  db.brand.upsert = async () => {
    throw new Error("Seeding database transaction aborted");
  };

  const req = new Request("http://localhost:3000/api/shops/onboard", {
    method: "POST",
    body: JSON.stringify({ name: "Failing Seed Shop", area: "Fail Area" }),
  });

  const res = await handleOnboard(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 500);

  // Verify orphaned shop was cleaned up
  assert.strictEqual(db._shops.length, 0, "Orphaned shop record must be cleaned up on seeding failure");
});

test("GET /api/brands: returns empty array without error for newly created empty shop", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: { name: "Empty Shop", area: "New Counter", ownerGoogleId: "sub-empty" },
  });
  const session = { user: { googleSub: "sub-empty" } };

  const req = new Request("http://localhost:3000/api/brands");
  const res = await handleGetBrands(req, { session, prismaClient: db });
  assert.strictEqual(res.status, 200);
  const data = await res.json();
  assert.strictEqual(Array.isArray(data.brands), true);
  assert.strictEqual(data.brands.length, 0);
  assert.strictEqual(data.shop.name, "Empty Shop");
});
