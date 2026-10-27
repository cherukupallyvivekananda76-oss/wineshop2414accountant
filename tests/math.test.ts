import { test } from "node:test";
import assert from "node:assert";
import {
  roundCurrency,
  parseSafe,
  isNegativeInput,
  calculateTotalStock,
  calculateTotal,
  isClosingStockValid,
  clampClosingStock,
  calculateSales,
  calculateAmount,
  validateLineItem,
  computeLineItem,
  validateSheetItems,
  calculateSheetTotals,
  detectItemChanges,
  detectSheetStockChanges,
  hasStockChanged,
  CLOSING_STOCK_TOOLTIP,
} from "../src/lib/math.ts";

// ==========================================
// 1. Zero-NaN Defensive Sanitization (parseSafe)
// ==========================================

test("parseSafe: defensive Zero-NaN sanitization", () => {
  // Empty, dash, null, undefined must return 0
  assert.strictEqual(parseSafe(""), 0);
  assert.strictEqual(parseSafe("-"), 0);
  assert.strictEqual(parseSafe(" - "), 0);
  assert.strictEqual(parseSafe("   "), 0);
  assert.strictEqual(parseSafe("\t\n  "), 0);
  assert.strictEqual(parseSafe(null), 0);
  assert.strictEqual(parseSafe(undefined), 0);
  assert.strictEqual(parseSafe("invalid_text"), 0);
  assert.strictEqual(parseSafe("NaN"), 0);
  assert.strictEqual(parseSafe("undefined"), 0);
  assert.strictEqual(parseSafe(NaN), 0);
  assert.strictEqual(parseSafe(Infinity), 0);
  assert.strictEqual(parseSafe(-Infinity), 0);

  // Unicode dashes from mobile/tablets/word processors (em dash, en dash, minus)
  assert.strictEqual(parseSafe("—"), 0);
  assert.strictEqual(parseSafe(" – "), 0);
  assert.strictEqual(parseSafe("‐"), 0);
  assert.strictEqual(parseSafe("−"), 0);

  // Negative numbers must be strictly treated as 0
  assert.strictEqual(parseSafe(-15), 0);
  assert.strictEqual(parseSafe(-0.01), 0);
  assert.strictEqual(parseSafe("-5"), 0);
  assert.strictEqual(parseSafe(" -100 "), 0);
  assert.strictEqual(parseSafe("-0"), 0);
  assert.strictEqual(parseSafe(-0), 0);
  assert.strictEqual(Object.is(parseSafe(-0), 0), true);

  // Non-primitive & boolean inputs must return 0 defensively
  assert.strictEqual(parseSafe(true), 0);
  assert.strictEqual(parseSafe(false), 0);
  assert.strictEqual(parseSafe({}), 0);
  assert.strictEqual(parseSafe([]), 0);
  assert.strictEqual(parseSafe([42]), 0);
  assert.strictEqual(parseSafe(() => {}), 0);
  assert.strictEqual(parseSafe(Symbol("test")), 0);

  // Valid positive numbers and strings
  assert.strictEqual(parseSafe(42), 42);
  assert.strictEqual(parseSafe("42"), 42);
  assert.strictEqual(parseSafe("  100  "), 100);
  assert.strictEqual(parseSafe("0"), 0);
  assert.strictEqual(parseSafe(0), 0);
  assert.strictEqual(parseSafe(1234.56), 1234.56);
  assert.strictEqual(parseSafe(" 999.75 "), 999.75);
  assert.strictEqual(parseSafe(10000000), 10000000);

  // Scientific notation strings
  assert.strictEqual(parseSafe("1e3"), 1000);
  assert.strictEqual(parseSafe("2.5e2"), 250);
});

test("isNegativeInput: accurately detects explicit negative values", () => {
  assert.strictEqual(isNegativeInput(-5), true);
  assert.strictEqual(isNegativeInput(-0.01), true);
  assert.strictEqual(isNegativeInput("-10"), true);
  assert.strictEqual(isNegativeInput(" -25.5 "), true);
  assert.strictEqual(isNegativeInput(-Infinity), true);
  assert.strictEqual(isNegativeInput("-Infinity"), true);
  assert.strictEqual(isNegativeInput("-1e3"), true);

  assert.strictEqual(isNegativeInput(0), false);
  assert.strictEqual(isNegativeInput("0"), false);
  assert.strictEqual(isNegativeInput("-0"), false);
  assert.strictEqual(isNegativeInput(10), false);
  assert.strictEqual(isNegativeInput("10"), false);
  assert.strictEqual(isNegativeInput(""), false);
  assert.strictEqual(isNegativeInput("-"), false);
  assert.strictEqual(isNegativeInput(" - "), false);
  assert.strictEqual(isNegativeInput("—"), false); // Em dash
  assert.strictEqual(isNegativeInput("–"), false); // En dash
  assert.strictEqual(isNegativeInput(null), false);
  assert.strictEqual(isNegativeInput(undefined), false);
  assert.strictEqual(isNegativeInput("abc"), false);
  assert.strictEqual(isNegativeInput(NaN), false);
  assert.strictEqual(isNegativeInput(Infinity), false);
});

// ==========================================
// 2. Deterministic Currency Rounding (roundCurrency)
// ==========================================

test("roundCurrency: handles floating point precision without IEEE 754 drift", () => {
  // Classical 0.1 + 0.2 = 0.30000000000000004
  const floatSum = 0.1 + 0.2;
  assert.strictEqual(roundCurrency(floatSum), 0.3);

  // Currency rounding to 2 decimal places
  assert.strictEqual(roundCurrency(1234.567), 1234.57);
  assert.strictEqual(roundCurrency(1234.564), 1234.56);
  assert.strictEqual(roundCurrency(0), 0);
  assert.strictEqual(roundCurrency(-0), 0);
  assert.strictEqual(Object.is(roundCurrency(-0), 0), true);
  assert.strictEqual(roundCurrency(-10.555), -10.55); // Math.round(-1055.5) = -1055
  assert.strictEqual(roundCurrency(-10.556), -10.56);
  assert.strictEqual(roundCurrency(NaN), 0);
  assert.strictEqual(roundCurrency(Infinity), 0);
  assert.strictEqual(roundCurrency(-Infinity), 0);

  // Floating point representation drift elimination (e.g. 1.005 * 100 = 100.49999999999999 in JS)
  assert.strictEqual(roundCurrency(1.005), 1.01);
  assert.strictEqual(roundCurrency(35.855), 35.86);

  // Boundary rounding values
  assert.strictEqual(roundCurrency(0.004), 0);
  assert.strictEqual(roundCurrency(0.005), 0.01);
  assert.strictEqual(roundCurrency(0.001), 0);
  assert.strictEqual(roundCurrency(99.999), 100);

  // String numeric inputs handled gracefully
  assert.strictEqual(roundCurrency("45.678"), 45.68);
  assert.strictEqual(roundCurrency(" 1200.50 "), 1200.5);
  assert.strictEqual(roundCurrency("invalid"), 0);
  assert.strictEqual(roundCurrency(null), 0);
  assert.strictEqual(roundCurrency(undefined), 0);

  // Scientific notation
  assert.strictEqual(roundCurrency(1e-7), 0);
  assert.strictEqual(roundCurrency(1e5), 100000);
});

// ==========================================
// 3. Physical Inventory Stock Invariants
// ==========================================

test("calculateTotalStock: Total = O.B. + Received", () => {
  assert.strictEqual(calculateTotalStock(10, 5), 15);
  assert.strictEqual(calculateTotalStock("12", "24"), 36);
  assert.strictEqual(calculateTotalStock("  15  ", "  30  "), 45);
  assert.strictEqual(calculateTotalStock("", 12), 12);
  assert.strictEqual(calculateTotalStock(null, undefined), 0);
  assert.strictEqual(calculateTotalStock("-", 48), 48);
  assert.strictEqual(calculateTotalStock(" - ", 24), 24);
  assert.strictEqual(calculateTotalStock(" — ", 24), 24);
  assert.strictEqual(calculateTotalStock(-5, 20), 20); // Negative OB sanitized to 0
  assert.strictEqual(calculateTotalStock(15, -10), 15); // Negative received sanitized to 0

  // Alias verification
  assert.strictEqual(calculateTotal(10, 5), 15);
  assert.strictEqual(calculateTotal, calculateTotalStock);
});

test("isClosingStockValid: physical bounds 0 <= C.B. <= Total", () => {
  // Valid cases
  assert.strictEqual(isClosingStockValid(10, 20), true);
  assert.strictEqual(isClosingStockValid(20, 20), true); // Boundary: all remaining
  assert.strictEqual(isClosingStockValid(0, 20), true); // Boundary: all sold
  assert.strictEqual(isClosingStockValid("15", "20"), true);
  assert.strictEqual(isClosingStockValid("  8  ", 20), true);

  // Unentered cells (empty/dash) treated as 0 stock, valid when total >= 0
  assert.strictEqual(isClosingStockValid("", 20), true);
  assert.strictEqual(isClosingStockValid("   ", 20), true);
  assert.strictEqual(isClosingStockValid("-", 20), true);
  assert.strictEqual(isClosingStockValid(" - ", 20), true);
  assert.strictEqual(isClosingStockValid(" — ", 20), true); // Unicode em-dash
  assert.strictEqual(isClosingStockValid(" – ", 20), true); // Unicode en-dash
  assert.strictEqual(isClosingStockValid(null, 20), true);
  assert.strictEqual(isClosingStockValid(undefined, 20), true);

  // Invalid cases: exceeds total stock
  assert.strictEqual(isClosingStockValid(21, 20), false);
  assert.strictEqual(isClosingStockValid(25, 20), false);
  assert.strictEqual(isClosingStockValid("30", 20), false);

  // Invalid cases: negative stock counts
  assert.strictEqual(isClosingStockValid(-1, 20), false);
  assert.strictEqual(isClosingStockValid("-5", 20), false);
  assert.strictEqual(isClosingStockValid(" -10 ", 20), false);

  // Invalid cases: negative total stock
  assert.strictEqual(isClosingStockValid(0, -5), false);
  assert.strictEqual(isClosingStockValid(5, -10), false);

  // Invalid cases: non-numeric garbage
  assert.strictEqual(isClosingStockValid("invalid", 20), false);
  assert.strictEqual(isClosingStockValid("abc", 20), false);
  assert.strictEqual(isClosingStockValid({}, 20), false);
  assert.strictEqual(isClosingStockValid([], 20), false);
  assert.strictEqual(isClosingStockValid(true, 20), false);

  // Zero total stock edge case
  assert.strictEqual(isClosingStockValid(0, 0), true);
  assert.strictEqual(isClosingStockValid("", 0), true);
  assert.strictEqual(isClosingStockValid(1, 0), false);
});

test("clampClosingStock: clamps invalid counts to [0, Total]", () => {
  // Exceeding total available stock clamped to Total
  assert.strictEqual(clampClosingStock(25, 20), 20);
  assert.strictEqual(clampClosingStock("35", 20), 20);
  assert.strictEqual(clampClosingStock("  50  ", 10), 10);

  // Negative counts clamped to 0
  assert.strictEqual(clampClosingStock(-5, 20), 0);
  assert.strictEqual(clampClosingStock("-15", 20), 0);

  // Valid counts preserved intact
  assert.strictEqual(clampClosingStock(15, 20), 15);
  assert.strictEqual(clampClosingStock("12", 20), 12);
  assert.strictEqual(clampClosingStock(0, 20), 0);
  assert.strictEqual(clampClosingStock(20, 20), 20);

  // Unentered, dash, and invalid inputs clamped to 0
  assert.strictEqual(clampClosingStock("", 20), 0);
  assert.strictEqual(clampClosingStock("-", 20), 0);
  assert.strictEqual(clampClosingStock(" - ", 20), 0);
  assert.strictEqual(clampClosingStock(" — ", 20), 0);
  assert.strictEqual(clampClosingStock(null, 20), 0);
  assert.strictEqual(clampClosingStock(undefined, 20), 0);
  assert.strictEqual(clampClosingStock("invalid", 20), 0);
});

test("calculateSales: Sales = Total - C.B. (strictly >= 0)", () => {
  // Standard sales calculations
  assert.strictEqual(calculateSales(20, 15), 5);
  assert.strictEqual(calculateSales(20, 20), 0);
  assert.strictEqual(calculateSales(20, 0), 20);
  assert.strictEqual(calculateSales("25", "10"), 15);
  assert.strictEqual(calculateSales("  30  ", "  12  "), 18);

  // Sales must be 0 when closing stock exceeds total (physical invariant violation)
  assert.strictEqual(calculateSales(20, 25), 0);

  // Sales must be 0 when closing stock is negative
  assert.strictEqual(calculateSales(20, -5), 0);
  assert.strictEqual(calculateSales(20, "-10"), 0);

  // Sales must be 0 when total stock is negative
  assert.strictEqual(calculateSales(-5, 0), 0);

  // Unentered cells treated as 0 remaining -> full sales
  assert.strictEqual(calculateSales(20, ""), 20);
  assert.strictEqual(calculateSales(20, "-"), 20);
  assert.strictEqual(calculateSales(20, " - "), 20);
  assert.strictEqual(calculateSales(20, " — "), 20);

  // Non-numeric closing stock returns 0
  assert.strictEqual(calculateSales(20, "abc"), 0);
});

test("calculateAmount: Amount = Sales * Rate rounded to 2 decimal places", () => {
  assert.strictEqual(calculateAmount(2, 2080), 4160);
  assert.strictEqual(calculateAmount(10, 160), 1600);
  assert.strictEqual(calculateAmount(3, 199.99), 599.97);
  assert.strictEqual(calculateAmount(0, 500), 0);
  assert.strictEqual(calculateAmount(5, 0), 0);
  assert.strictEqual(calculateAmount("", 100), 0);
  assert.strictEqual(calculateAmount(" - ", 100), 0);
  assert.strictEqual(calculateAmount(7, " 250.50 "), 1753.5);
  assert.strictEqual(calculateAmount("4", "125.25"), 501);
  assert.strictEqual(calculateAmount(-5, 100), 0); // Negative sales sanitized
  assert.strictEqual(calculateAmount(5, -100), 0); // Negative rate sanitized
});

// ==========================================
// 4. Line-Item Validation & Reactive Calculations
// ==========================================

test("validateLineItem: validates line items with error codes and tooltip text", () => {
  // Valid line item
  const valid = validateLineItem({
    obStock: 10,
    received: 14,
    cbStock: 8,
    rate: 250,
  });
  assert.strictEqual(valid.isValid, true);
  assert.strictEqual(valid.error, null);
  assert.strictEqual(valid.errorCode, null);
  assert.strictEqual(valid.tooltip, null);

  // Valid unentered closing stock (treated as 0)
  const validUnentered = validateLineItem({
    obStock: 10,
    received: 5,
    cbStock: " - ",
    rate: 200,
  });
  assert.strictEqual(validUnentered.isValid, true);
  assert.strictEqual(validUnentered.error, null);

  // Valid Unicode dash in closing stock
  const validUnicodeDash = validateLineItem({
    obStock: 10,
    received: 5,
    cbStock: " — ",
    rate: 200,
  });
  assert.strictEqual(validUnicodeDash.isValid, true);

  // Invalid: CB exceeds total stock
  const exceeds = validateLineItem({
    obStock: 10,
    received: 5, // Total = 15
    cbStock: 20,
    rate: 250,
  });
  assert.strictEqual(exceeds.isValid, false);
  assert.strictEqual(exceeds.errorCode, "EXCEEDS_TOTAL_STOCK");
  assert.strictEqual(
    exceeds.error,
    "Closing stock (20) cannot exceed total available stock (15)"
  );
  assert.strictEqual(exceeds.tooltip, CLOSING_STOCK_TOOLTIP);

  // Invalid: CB negative
  const negativeCb = validateLineItem({
    obStock: 10,
    received: 10,
    cbStock: -3,
    rate: 200,
  });
  assert.strictEqual(negativeCb.isValid, false);
  assert.strictEqual(negativeCb.errorCode, "NEGATIVE_CLOSING_STOCK");
  assert.strictEqual(negativeCb.error, "Closing stock cannot be negative");
  assert.strictEqual(negativeCb.tooltip, CLOSING_STOCK_TOOLTIP);

  // Invalid: CB non-numeric
  const nonNumeric = validateLineItem({
    obStock: 10,
    received: 10,
    cbStock: "bad_text",
    rate: 200,
  });
  assert.strictEqual(nonNumeric.isValid, false);
  assert.strictEqual(nonNumeric.errorCode, "INVALID_NUMERIC_CLOSING");

  // Invalid: negative OB
  const negativeOb = validateLineItem({
    obStock: -5,
    received: 10,
    cbStock: 5,
    rate: 200,
  });
  assert.strictEqual(negativeOb.isValid, false);
  assert.strictEqual(negativeOb.errorCode, "NEGATIVE_OPENING_STOCK");
  assert.strictEqual(negativeOb.error, "Opening balance cannot be negative");

  // Invalid: non-numeric OB (e.g. text garbage or NaN)
  const nonNumericOb = validateLineItem({
    obStock: "abc",
    received: 10,
    cbStock: 5,
    rate: 200,
  });
  assert.strictEqual(nonNumericOb.isValid, false);
  assert.strictEqual(nonNumericOb.errorCode, "INVALID_NUMERIC_OPENING");

  // Invalid: negative Received
  const negativeRec = validateLineItem({
    obStock: 10,
    received: "-5",
    cbStock: 5,
    rate: 200,
  });
  assert.strictEqual(negativeRec.isValid, false);
  assert.strictEqual(negativeRec.errorCode, "NEGATIVE_RECEIVED_STOCK");
  assert.strictEqual(negativeRec.error, "Received stock cannot be negative");

  // Invalid: non-numeric Received
  const nonNumericRec = validateLineItem({
    obStock: 10,
    received: "xyz",
    cbStock: 5,
    rate: 200,
  });
  assert.strictEqual(nonNumericRec.isValid, false);
  assert.strictEqual(nonNumericRec.errorCode, "INVALID_NUMERIC_RECEIVED");

  // Invalid: negative Rate
  const negativeRate = validateLineItem({
    obStock: 10,
    received: 5,
    cbStock: 5,
    rate: -150,
  });
  assert.strictEqual(negativeRate.isValid, false);
  assert.strictEqual(negativeRate.errorCode, "NEGATIVE_RATE");
  assert.strictEqual(negativeRate.error, "Rate cannot be negative");

  // Invalid: non-numeric Rate
  const nonNumericRate = validateLineItem({
    obStock: 10,
    received: 5,
    cbStock: 5,
    rate: "price_text",
  });
  assert.strictEqual(nonNumericRate.isValid, false);
  assert.strictEqual(nonNumericRate.errorCode, "INVALID_NUMERIC_RATE");

  // Invalid: null / non-object item defensively handled
  const nullItem = validateLineItem(null as any);
  assert.strictEqual(nullItem.isValid, false);
  assert.strictEqual(nullItem.errorCode, "INVALID_LINE_ITEM");
});

test("computeLineItem: computes full reactive line item", () => {
  const result = computeLineItem(10, 14, 8, 250);
  assert.strictEqual(result.obStock, 10);
  assert.strictEqual(result.received, 14);
  assert.strictEqual(result.totalStock, 24);
  assert.strictEqual(result.cbStock, 8);
  assert.strictEqual(result.sales, 16);
  assert.strictEqual(result.rate, 250);
  assert.strictEqual(result.amount, 4000);
  assert.strictEqual(result.isValid, true);
  assert.strictEqual(result.error, null);

  // Invariant violation test (C.B. > Total)
  const invalidResult = computeLineItem(5, 5, 15, 200);
  assert.strictEqual(invalidResult.totalStock, 10);
  assert.strictEqual(invalidResult.isValid, false);
  assert.strictEqual(invalidResult.sales, 0); // Sales clamped to 0 per spec
  assert.strictEqual(invalidResult.amount, 0);
  assert.strictEqual(invalidResult.errorCode, "EXCEEDS_TOTAL_STOCK");
  assert.strictEqual(invalidResult.tooltip, CLOSING_STOCK_TOOLTIP);

  // Invariant violation test (C.B. < 0)
  const negativeResult = computeLineItem(10, 10, -5, 100);
  assert.strictEqual(negativeResult.totalStock, 20);
  assert.strictEqual(negativeResult.isValid, false);
  assert.strictEqual(negativeResult.sales, 0); // Sales 0 per spec
  assert.strictEqual(negativeResult.amount, 0);
  assert.strictEqual(negativeResult.errorCode, "NEGATIVE_CLOSING_STOCK");

  // Invalid opening balance resets sales and amount to 0
  const badObResult = computeLineItem("corrupt", 10, 5, 100);
  assert.strictEqual(badObResult.isValid, false);
  assert.strictEqual(badObResult.sales, 0);
  assert.strictEqual(badObResult.amount, 0);
  assert.strictEqual(badObResult.errorCode, "INVALID_NUMERIC_OPENING");

  // String formatting with whitespace correctly parsed
  const formattedResult = computeLineItem("  20  ", "  10  ", "  18  ", "  320.50  ");
  assert.strictEqual(formattedResult.obStock, 20);
  assert.strictEqual(formattedResult.received, 10);
  assert.strictEqual(formattedResult.totalStock, 30);
  assert.strictEqual(formattedResult.cbStock, 18);
  assert.strictEqual(formattedResult.sales, 12);
  assert.strictEqual(formattedResult.rate, 320.5);
  assert.strictEqual(formattedResult.amount, 3846);
  assert.strictEqual(formattedResult.isValid, true);

  // Unicode dash in closing stock indicates 0 remaining (full stock sold)
  const dashResult = computeLineItem(10, 5, " — ", 100);
  assert.strictEqual(dashResult.totalStock, 15);
  assert.strictEqual(dashResult.cbStock, 0);
  assert.strictEqual(dashResult.sales, 15);
  assert.strictEqual(dashResult.amount, 1500);
  assert.strictEqual(dashResult.isValid, true);
});

// ==========================================
// 5. Whole-Sheet Validation & Row Error Indexing
// ==========================================

test("validateSheetItems: validates entire sheet and disables Save Sheet on errors", () => {
  const validItems = [
    { id: "row-1", brandId: "b1", brandName: "Royal Stag", size: "Q", obStock: 10, received: 5, cbStock: 8, rate: 250 },
    { id: "row-2", brandId: "b2", brandName: "Blenders Pride", size: "P", obStock: 20, received: 10, cbStock: 15, rate: 300 },
    { id: "row-3", brandId: "b3", brandName: "Kingfisher", size: "", obStock: 50, received: 24, cbStock: 30, rate: 160 },
  ];

  const validResult = validateSheetItems(validItems);
  assert.strictEqual(validResult.isValid, true);
  assert.strictEqual(validResult.canSave, true);
  assert.strictEqual(validResult.invalidRowCount, 0);
  assert.strictEqual(validResult.errors.length, 0);
  assert.deepStrictEqual(validResult.rowErrorsById, {});
  assert.deepStrictEqual(validResult.rowErrorsByIndex, {});

  // Sheet with invalid rows
  const mixedItems = [
    { id: "row-1", brandId: "b1", brandName: "Royal Stag", size: "Q", obStock: 10, received: 5, cbStock: 8, rate: 250 }, // Valid (Total=15, CB=8)
    { id: "row-2", brandId: "b2", brandName: "Blenders Pride", size: "P", obStock: 5, received: 5, cbStock: 15, rate: 300 }, // Invalid: CB(15) > Total(10)
    { id: "row-3", brandId: "b3", brandName: "Imperial Blue", size: "N", obStock: 12, received: 0, cbStock: -2, rate: 120 }, // Invalid: CB < 0
  ];

  const mixedResult = validateSheetItems(mixedItems);
  assert.strictEqual(mixedResult.isValid, false);
  assert.strictEqual(mixedResult.canSave, false); // Disables "Save Sheet" action
  assert.strictEqual(mixedResult.invalidRowCount, 2);
  assert.strictEqual(mixedResult.errors.length, 2);

  // Check specific row error details
  const b2Error = mixedResult.errors[0];
  assert.strictEqual(b2Error.rowIndex, 1);
  assert.strictEqual(b2Error.brandId, "b2");
  assert.strictEqual(b2Error.brandName, "Blenders Pride");
  assert.strictEqual(b2Error.errorCode, "EXCEEDS_TOTAL_STOCK");
  assert.strictEqual(b2Error.tooltip, CLOSING_STOCK_TOOLTIP);

  const b3Error = mixedResult.errors[1];
  assert.strictEqual(b3Error.rowIndex, 2);
  assert.strictEqual(b3Error.brandId, "b3");
  assert.strictEqual(b3Error.errorCode, "NEGATIVE_CLOSING_STOCK");

  // Dual lookup maps: lookups by brandId AND row id work identically
  assert.strictEqual(
    mixedResult.rowErrorsById["b2"],
    "Closing stock (15) cannot exceed total available stock (10)"
  );
  assert.strictEqual(
    mixedResult.rowErrorsById["row-2"],
    "Closing stock (15) cannot exceed total available stock (10)"
  );
  assert.strictEqual(mixedResult.rowTooltipsById["b2"], CLOSING_STOCK_TOOLTIP);
  assert.strictEqual(mixedResult.rowTooltipsById["row-2"], CLOSING_STOCK_TOOLTIP);

  assert.strictEqual(mixedResult.rowErrorsByIndex[1], "Closing stock (15) cannot exceed total available stock (10)");
  assert.strictEqual(mixedResult.rowTooltipsByIndex[1], CLOSING_STOCK_TOOLTIP);

  assert.strictEqual(mixedResult.rowErrorsById["b3"], "Closing stock cannot be negative");
  assert.strictEqual(mixedResult.rowErrorsById["row-3"], "Closing stock cannot be negative");
  assert.strictEqual(mixedResult.rowTooltipsById["b3"], CLOSING_STOCK_TOOLTIP);
  assert.strictEqual(mixedResult.rowErrorsByIndex[2], "Closing stock cannot be negative");

  // Valid item b1 must NOT have any error in the lookup maps
  assert.strictEqual(mixedResult.rowErrorsById["b1"], undefined);
  assert.strictEqual(mixedResult.rowErrorsById["row-1"], undefined);
  assert.strictEqual(mixedResult.rowErrorsByIndex[0], undefined);

  // Defensive handling of null items inside array without crashing
  const itemsWithNull = [
    { brandId: "b1", obStock: 10, received: 5, cbStock: 5, rate: 100 },
    null as any,
  ];
  const nullCheck = validateSheetItems(itemsWithNull);
  assert.strictEqual(nullCheck.isValid, false);
  assert.strictEqual(nullCheck.canSave, false);
  assert.strictEqual(nullCheck.invalidRowCount, 1);
  assert.strictEqual(nullCheck.errors[0].errorCode, "INVALID_LINE_ITEM");

  // Empty items array is valid
  const emptyResult = validateSheetItems([]);
  assert.strictEqual(emptyResult.isValid, true);
  assert.strictEqual(emptyResult.canSave, true);

  // Non-array input is guarded
  const nonArrayResult = validateSheetItems(null as any);
  assert.strictEqual(nonArrayResult.isValid, false);
  assert.strictEqual(nonArrayResult.canSave, false);
});

// ==========================================
// 6. Full-Sheet Aggregations & Counter Cash Reconciliation
// ==========================================

test("calculateSheetTotals: reconciles grand total and net counter cash", () => {
  const items = [
    { amount: 4160, sales: 16 },
    { amount: 1040, sales: 8 },
    { amount: 1600, sales: 10 },
  ];
  const summary = calculateSheetTotals(items, 300);
  assert.strictEqual(summary.totalSales, 6800);
  assert.strictEqual(summary.expenses, 300);
  assert.strictEqual(summary.netCounterCash, 6500);
  assert.strictEqual(summary.totalQuantitySold, 34);

  // Floating point precision across many items (e.g., 0.1 * 10 items)
  const fractionalItems = Array.from({ length: 10 }, () => ({ amount: 0.1 }));
  const fractionalSummary = calculateSheetTotals(fractionalItems, 0.5);
  assert.strictEqual(fractionalSummary.totalSales, 1);
  assert.strictEqual(fractionalSummary.expenses, 0.5);
  assert.strictEqual(fractionalSummary.netCounterCash, 0.5);

  // Counter Cash Deficit: expenses exceed total sales
  const deficitSummary = calculateSheetTotals([{ amount: 500 }], 750.5);
  assert.strictEqual(deficitSummary.totalSales, 500);
  assert.strictEqual(deficitSummary.expenses, 750.5);
  assert.strictEqual(deficitSummary.netCounterCash, -250.5);

  // Empty items array and negative expenses sanitized
  const emptySummary = calculateSheetTotals([], -50);
  assert.strictEqual(emptySummary.totalSales, 0);
  assert.strictEqual(emptySummary.expenses, 0);
  assert.strictEqual(emptySummary.netCounterCash, 0);

  // Fallback to sales * rate when amount is omitted
  const uncalculatedItems = [
    { sales: 10, rate: 150 },
    { sales: 2, rate: 500 },
  ];
  const uncalcSummary = calculateSheetTotals(uncalculatedItems, 500);
  assert.strictEqual(uncalcSummary.totalSales, 2500);
  assert.strictEqual(uncalcSummary.expenses, 500);
  assert.strictEqual(uncalcSummary.netCounterCash, 2000);
  assert.strictEqual(uncalcSummary.totalQuantitySold, 12);

  // Safely skips null items in array
  const nullItemsSummary = calculateSheetTotals([null as any, { amount: 100, sales: 1 }], 20);
  assert.strictEqual(nullItemsSummary.totalSales, 100);
  assert.strictEqual(nullItemsSummary.netCounterCash, 80);

  // Large inventory stress test (1,000 SKUs)
  const largeInventory = Array.from({ length: 1000 }, (_, i) => ({
    amount: (i + 1) * 1.25,
    sales: 2,
  }));
  const largeSummary = calculateSheetTotals(largeInventory, 5000);
  // Sum 1..1000 = (1000 * 1001) / 2 = 500500 * 1.25 = 625625
  assert.strictEqual(largeSummary.totalSales, 625625);
  assert.strictEqual(largeSummary.expenses, 5000);
  assert.strictEqual(largeSummary.netCounterCash, 620625);
  assert.strictEqual(largeSummary.totalQuantitySold, 2000);
});

// ==========================================
// 7. Line-Item Differential & Historical Cascade Change Detection
// ==========================================

test("detectItemChanges: accurately detects stock vs rate modifications", () => {
  const original = {
    brandId: "b1",
    brandName: "Royal Stag",
    size: "Q",
    obStock: 10,
    received: 5,
    cbStock: 8,
    rate: 250,
  };

  // No modifications
  const noChange = detectItemChanges(original, { ...original });
  assert.strictEqual(noChange.anyChanged, false);
  assert.strictEqual(noChange.hasStockChanged, false);
  assert.strictEqual(noChange.obChanged, false);
  assert.strictEqual(noChange.receivedChanged, false);
  assert.strictEqual(noChange.cbChanged, false);
  assert.strictEqual(noChange.rateChanged, false);

  // String formatting / whitespace only (no actual change)
  const formattingOnly = detectItemChanges(original, {
    brandId: "b1",
    obStock: " 10 ",
    received: "5",
    cbStock: 8,
    rate: "250.00",
  });
  assert.strictEqual(formattingOnly.anyChanged, false);
  assert.strictEqual(formattingOnly.hasStockChanged, false);

  // OB modified -> triggers stock cascade
  const obChange = detectItemChanges(original, { ...original, obStock: 12 });
  assert.strictEqual(obChange.anyChanged, true);
  assert.strictEqual(obChange.hasStockChanged, true);
  assert.strictEqual(obChange.obChanged, true);
  assert.strictEqual(obChange.cbChanged, false);

  // Received modified -> triggers stock cascade
  const recChange = detectItemChanges(original, { ...original, received: 15 });
  assert.strictEqual(recChange.anyChanged, true);
  assert.strictEqual(recChange.hasStockChanged, true);
  assert.strictEqual(recChange.receivedChanged, true);

  // CB modified -> triggers stock cascade
  const cbChange = detectItemChanges(original, { ...original, cbStock: 4 });
  assert.strictEqual(cbChange.anyChanged, true);
  assert.strictEqual(cbChange.hasStockChanged, true);
  assert.strictEqual(cbChange.cbChanged, true);

  // Rate modified ONLY -> changes finances, does NOT trigger stock cascade!
  const rateChange = detectItemChanges(original, { ...original, rate: 260 });
  assert.strictEqual(rateChange.anyChanged, true);
  assert.strictEqual(rateChange.hasStockChanged, false); // CRITICAL: no stock cascade for rate change
  assert.strictEqual(rateChange.rateChanged, true);
  assert.strictEqual(rateChange.oldValues.rate, 250);
  assert.strictEqual(rateChange.newValues.rate, 260);

  // Brand newly added with non-zero stock
  const newItem = detectItemChanges(null, {
    brandId: "b_new",
    obStock: 0,
    received: 12,
    cbStock: 10,
    rate: 150,
  });
  assert.strictEqual(newItem.hasStockChanged, true);
  assert.strictEqual(newItem.receivedChanged, true);
  assert.strictEqual(newItem.cbChanged, true);

  // Brand newly added with 0 stock (e.g. dynamic catalog sync)
  const zeroNewItem = detectItemChanges(null, {
    brandId: "b_empty",
    obStock: 0,
    received: 0,
    cbStock: 0,
    rate: 200,
  });
  assert.strictEqual(zeroNewItem.hasStockChanged, false); // Zero stock does not cascade
  assert.strictEqual(zeroNewItem.rateChanged, true);
});

test("detectSheetStockChanges: detects multi-item modifications determining cascade triggers", () => {
  const originalSheet = [
    { id: "row-1", brandId: "b1", brandName: "Royal Stag", size: "Q", obStock: 10, received: 5, cbStock: 8, rate: 250 },
    { id: "row-2", brandId: "b2", brandName: "Blenders Pride", size: "P", obStock: 20, received: 10, cbStock: 15, rate: 300 },
    { id: "row-3", brandId: "b3", brandName: "Kingfisher", size: "", obStock: 50, received: 24, cbStock: 30, rate: 160 },
  ];

  // Case 1: Unmodified sheet
  const cleanCheck = detectSheetStockChanges(originalSheet, [...originalSheet]);
  assert.strictEqual(cleanCheck.hasStockChanged, false);
  assert.strictEqual(cleanCheck.hasAnyChange, false);
  assert.strictEqual(cleanCheck.changedStockItemCount, 0);
  assert.strictEqual(cleanCheck.totalChangedItems, 0);
  assert.deepStrictEqual(cleanCheck.affectedBrandIds, []);

  // Case 2: Only rate changed on b2 (Price update) -> No stock cascade!
  const rateOnlySheet = [
    { id: "row-1", brandId: "b1", brandName: "Royal Stag", size: "Q", obStock: 10, received: 5, cbStock: 8, rate: 250 },
    { id: "row-2", brandId: "b2", brandName: "Blenders Pride", size: "P", obStock: 20, received: 10, cbStock: 15, rate: 320 }, // Rate changed
    { id: "row-3", brandId: "b3", brandName: "Kingfisher", size: "", obStock: 50, received: 24, cbStock: 30, rate: 160 },
  ];
  const rateOnlyCheck = detectSheetStockChanges(originalSheet, rateOnlySheet);
  assert.strictEqual(rateOnlyCheck.hasStockChanged, false); // Does NOT trigger stock cascade
  assert.strictEqual(rateOnlyCheck.hasAnyChange, true);
  assert.strictEqual(rateOnlyCheck.changedRateOnlyItemCount, 1);
  assert.strictEqual(rateOnlyCheck.changedStockItemCount, 0);
  assert.deepStrictEqual(rateOnlyCheck.affectedBrandIds, []);

  // Case 3: Stock changed on b1 (CB changed from 8 to 5) -> MUST trigger cascade
  const stockModifiedSheet = [
    { id: "row-1", brandId: "b1", brandName: "Royal Stag", size: "Q", obStock: 10, received: 5, cbStock: 5, rate: 250 }, // CB changed
    { id: "row-2", brandId: "b2", brandName: "Blenders Pride", size: "P", obStock: 20, received: 10, cbStock: 15, rate: 300 },
    { id: "row-3", brandId: "b3", brandName: "Kingfisher", size: "", obStock: 50, received: 24, cbStock: 30, rate: 160 },
  ];
  const stockCheck = detectSheetStockChanges(originalSheet, stockModifiedSheet);
  assert.strictEqual(stockCheck.hasStockChanged, true); // Triggers historical cascade!
  assert.strictEqual(stockCheck.hasAnyChange, true);
  assert.strictEqual(stockCheck.changedStockItemCount, 1);
  assert.deepStrictEqual(stockCheck.affectedBrandIds, ["b1"]);

  // Case 4: Multiple items modified (b1 stock changed, b2 rate changed, b3 stock changed)
  const multiModifiedSheet = [
    { id: "row-1", brandId: "b1", brandName: "Royal Stag", size: "Q", obStock: 12, received: 5, cbStock: 8, rate: 250 }, // OB changed
    { id: "row-2", brandId: "b2", brandName: "Blenders Pride", size: "P", obStock: 20, received: 10, cbStock: 15, rate: 350 }, // Rate changed
    { id: "row-3", brandId: "b3", brandName: "Kingfisher", size: "", obStock: 50, received: 48, cbStock: 30, rate: 160 }, // Received changed
  ];
  const multiCheck = detectSheetStockChanges(originalSheet, multiModifiedSheet);
  assert.strictEqual(multiCheck.hasStockChanged, true);
  assert.strictEqual(multiCheck.changedStockItemCount, 2);
  assert.strictEqual(multiCheck.changedRateOnlyItemCount, 1);
  assert.strictEqual(multiCheck.totalChangedItems, 3);
  assert.deepStrictEqual(multiCheck.affectedBrandIds.sort(), ["b1", "b3"].sort());

  // Case 5: Matching by id when brandId is omitted on updated payload (prevents false positive cascade!)
  const updatedWithoutBrandId = [
    { id: "row-1", obStock: 10, received: 5, cbStock: 8, rate: 250 }, // Identical values, brandId omitted
  ];
  const originalWithBoth = [
    { id: "row-1", brandId: "b1", obStock: 10, received: 5, cbStock: 8, rate: 250 },
  ];
  const noFalseCascade = detectSheetStockChanges(originalWithBoth, updatedWithoutBrandId);
  assert.strictEqual(noFalseCascade.hasStockChanged, false);
  assert.strictEqual(noFalseCascade.hasAnyChange, false);
  assert.strictEqual(noFalseCascade.affectedBrandIds.length, 0);

  // Case 6: Matching re-ordered items correctly
  const reorderedSheet = [
    originalSheet[2],
    originalSheet[0],
    originalSheet[1],
  ];
  const reorderCheck = detectSheetStockChanges(originalSheet, reorderedSheet);
  assert.strictEqual(reorderCheck.hasStockChanged, false);
  assert.strictEqual(reorderCheck.hasAnyChange, false);

  // Case 7: Safely handles null items in list without throwing
  const nullListCheck = detectSheetStockChanges([null as any], []);
  assert.strictEqual(nullListCheck.hasStockChanged, false);

  // Shorthand helper test
  assert.strictEqual(hasStockChanged(originalSheet, stockModifiedSheet), true);
  assert.strictEqual(hasStockChanged(originalSheet, rateOnlySheet), false);
  assert.strictEqual(hasStockChanged(originalSheet, originalSheet), false);
});
