import { test } from "node:test";
import assert from "node:assert";
import { SEED_BRANDS, getDefaultPackMultiplier } from "../src/lib/constants.ts";
import { seedBrandsForShop } from "../prisma/seed.ts";

test("seedBrandsForShop: generates correct records and pack multipliers for all SKUs", async () => {
  const upsertCalls: any[] = [];

  const mockPrismaClient: any = {
    brand: {
      upsert: async (args: any) => {
        upsertCalls.push(args);
        return args.create;
      },
    },
  };

  const testShopId = "test-shop-uuid-1234";
  const count = await seedBrandsForShop(testShopId, mockPrismaClient);

  // Calculate expected variants
  const expectedVariantCount = SEED_BRANDS.reduce(
    (acc, b) => acc + b.sizes.length,
    0
  );

  assert.strictEqual(count, expectedVariantCount);
  assert.strictEqual(upsertCalls.length, expectedVariantCount);

  // Spot-check Royal Stag (Q, P, N)
  const rsCalls = upsertCalls.filter((c) => c.where.shopId_name_size.name === "Royal Stag");
  assert.strictEqual(rsCalls.length, 3);
  const rsQ = rsCalls.find((c) => c.where.shopId_name_size.size === "Q");
  const rsP = rsCalls.find((c) => c.where.shopId_name_size.size === "P");
  const rsN = rsCalls.find((c) => c.where.shopId_name_size.size === "N");
  assert.strictEqual(rsQ.create.packMultiplier, 12);
  assert.strictEqual(rsP.create.packMultiplier, 24);
  assert.strictEqual(rsN.create.packMultiplier, 48);

  // Spot-check Knockout (Beer: size = "")
  const beerCall = upsertCalls.find((c) => c.where.shopId_name_size.name === "Knockout");
  assert.ok(beerCall, "Knockout beer must be present");
  assert.strictEqual(beerCall.where.shopId_name_size.size, "");
  assert.strictEqual(beerCall.create.packMultiplier, 12);

  // Verify displayOrder is strictly sequential (1, 2, 3...) and create matches update
  for (let i = 0; i < upsertCalls.length; i++) {
    const expectedOrder = i + 1;
    assert.strictEqual(
      upsertCalls[i].create.displayOrder,
      expectedOrder,
      `SKU index ${i} must have displayOrder ${expectedOrder}`
    );
    assert.strictEqual(
      upsertCalls[i].update.displayOrder,
      expectedOrder,
      `SKU index ${i} update displayOrder must match create displayOrder`
    );
  }
});

test("seedBrandsForShop: handles omitted client without ReferenceError", async () => {
  try {
    await seedBrandsForShop("test-shop-id");
  } catch (err: any) {
    // Should fail with module resolution if @prisma/client is uninstalled, never ReferenceError
    assert.notStrictEqual(err?.name, "ReferenceError");
  }
});
