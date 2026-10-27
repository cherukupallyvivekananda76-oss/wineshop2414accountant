import { test } from "node:test";
import assert from "node:assert";
import {
  SEED_BRANDS,
  DEFAULT_PACK_MULTIPLIERS,
  getDefaultPackMultiplier,
} from "../src/lib/constants.ts";

test("SEED_BRANDS: contains exactly 38 base brand definitions", () => {
  assert.strictEqual(SEED_BRANDS.length, 38);
});

test("SEED_BRANDS: expands to all standard sizes with valid size codes", () => {
  const allowedSizes = new Set(["Q", "P", "N", "D", "L", ""]);
  for (const item of SEED_BRANDS) {
    assert.ok(item.brand.length > 0, `Brand name must not be empty`);
    assert.ok(item.sizes.length > 0, `${item.brand} must have at least one size variant`);
    for (const size of item.sizes) {
      assert.ok(
        allowedSizes.has(size),
        `Unexpected size "${size}" for brand "${item.brand}"`
      );
    }
  }
});

test("getDefaultPackMultiplier: returns correct cases for each size variant", () => {
  assert.strictEqual(getDefaultPackMultiplier("Q"), 12);
  assert.strictEqual(getDefaultPackMultiplier("P"), 24);
  assert.strictEqual(getDefaultPackMultiplier("N"), 48);
  assert.strictEqual(getDefaultPackMultiplier("D"), 96);
  assert.strictEqual(getDefaultPackMultiplier("L"), 12);
  assert.strictEqual(getDefaultPackMultiplier(""), 12); // Beer default
  assert.strictEqual(getDefaultPackMultiplier("UNKNOWN"), 12); // Fallback
});
