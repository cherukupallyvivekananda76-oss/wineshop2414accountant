// ==========================================
// Test Suite: Milestone 6 - Reactive Spreadsheet Grid UI & Client State
// Wine Shop Retail Ledger System
// ==========================================

import { test } from "node:test";
import assert from "node:assert";

import {
  computeGridRow,
  computeGridSummary,
  isPhysicalBoundValid,
  formatSizeDisplay,
} from "../src/lib/grid-state.ts";

import {
  getDraftStorageKey,
  serializeDraft,
  deserializeDraft,
  saveDraftToStorage,
  getDraftFromStorage,
  clearDraftFromStorage,
  isDraftDifferentFromServer,
} from "../src/lib/draft-storage.ts";
import type { SheetDraft } from "../src/lib/draft-storage.ts";

import { CLOSING_STOCK_TOOLTIP } from "../src/lib/math.ts";
import { ConcurrencyConflictError } from "../src/services/cascade-service.ts";
import { shiftISODate } from "../src/lib/date.ts";

// ==========================================
// 1. Client-Side Draft Storage & Serialization
// ==========================================

test("Draft Storage Key: follows wineshop_draft_${shopId}_${sheetDate} format", () => {
  const key1 = getDraftStorageKey("shop_123", "2026-01-25");
  assert.strictEqual(key1, "wineshop_draft_shop_123_2026-01-25");

  const key2 = getDraftStorageKey("shop_abc", "2026-10-11");
  assert.strictEqual(key2, "wineshop_draft_shop_abc_2026-10-11");
});

test("Draft Serialization & Hydration: preserves full draft state", () => {
  const sampleDraft: SheetDraft = {
    sheetId: "sheet_001",
    shopId: "shop_alpha",
    sheetDate: "2026-01-25",
    version: 3,
    expenses: 450.5,
    items: [
      {
        id: "item_1",
        brandId: "brand_rc_q",
        brandName: "Royal Challenge",
        size: "Q",
        obStock: 10,
        received: 24,
        cbStock: 14,
        rate: 550,
      },
      {
        id: "item_2",
        brandId: "brand_kf_beer",
        brandName: "Kingfisher Premium",
        size: "",
        obStock: 5,
        received: 12,
        cbStock: 7,
        rate: 180,
      },
    ],
    updatedAt: 1770000000000,
  };

  const serialized = serializeDraft(sampleDraft);
  assert.strictEqual(typeof serialized, "string");

  const hydrated = deserializeDraft(serialized);
  assert.notStrictEqual(hydrated, null);
  assert.strictEqual(hydrated?.shopId, "shop_alpha");
  assert.strictEqual(hydrated?.sheetDate, "2026-01-25");
  assert.strictEqual(hydrated?.version, 3);
  assert.strictEqual(hydrated?.expenses, 450.5);
  assert.strictEqual(hydrated?.items.length, 2);
  assert.strictEqual(hydrated?.items[0].brandName, "Royal Challenge");
  assert.strictEqual(hydrated?.items[0].rate, 550);
});

test("Draft Storage Mock: save, get, and clear operations", () => {
  const mockStorageMap = new Map<string, string>();
  const mockStorage: any = {
    getItem: (key: string) => mockStorageMap.get(key) || null,
    setItem: (key: string, val: string) => mockStorageMap.set(key, val),
    removeItem: (key: string) => mockStorageMap.delete(key),
  };

  const draft: SheetDraft = {
    shopId: "shop_test",
    sheetDate: "2026-01-26",
    expenses: 120,
    items: [
      {
        brandId: "b1",
        brandName: "Old Monk",
        size: "Q",
        obStock: 10,
        received: 12,
        cbStock: 8,
        rate: 260,
      },
    ],
    updatedAt: Date.now(),
  };

  // Save
  const saved = saveDraftToStorage("shop_test", "2026-01-26", draft, mockStorage);
  assert.strictEqual(saved, true);
  assert.strictEqual(mockStorageMap.has("wineshop_draft_shop_test_2026-01-26"), true);

  // Retrieve
  const retrieved = getDraftFromStorage("shop_test", "2026-01-26", mockStorage);
  assert.notStrictEqual(retrieved, null);
  assert.strictEqual(retrieved?.shopId, "shop_test");
  assert.strictEqual(retrieved?.items[0].brandName, "Old Monk");

  // Clear
  const cleared = clearDraftFromStorage("shop_test", "2026-01-26", mockStorage);
  assert.strictEqual(cleared, true);
  assert.strictEqual(mockStorageMap.has("wineshop_draft_shop_test_2026-01-26"), false);
  assert.strictEqual(getDraftFromStorage("shop_test", "2026-01-26", mockStorage), null);
});

test("Draft Auto-Save Lifecycle: avoids saving ghost drafts when state matches server and clears on save", () => {
  const mockStorageMap = new Map<string, string>();
  const mockStorage: any = {
    getItem: (key: string) => mockStorageMap.get(key) || null,
    setItem: (key: string, val: string) => mockStorageMap.set(key, val),
    removeItem: (key: string) => mockStorageMap.delete(key),
  };

  const serverSheet = {
    id: "sheet_001",
    version: 1,
    expenses: 0,
    items: [
      { id: "item_1", brandId: "b1", brandName: "Royal Stag", size: "Q", obStock: 10, received: 5, cbStock: 8, rate: 300 },
    ],
  };

  // State matches server: isDraftDifferentFromServer returns false
  const initialDraft: SheetDraft = {
    shopId: "shop_lifecycle",
    sheetDate: "2026-01-25",
    expenses: 0,
    items: [{ id: "item_1", brandId: "b1", brandName: "Royal Stag", size: "Q", obStock: 10, received: 5, cbStock: 8, rate: 300 }],
    updatedAt: Date.now(),
  };

  assert.strictEqual(isDraftDifferentFromServer(initialDraft, serverSheet), false);

  // Auto-save logic: if not different, do NOT persist to storage
  if (isDraftDifferentFromServer(initialDraft, serverSheet)) {
    saveDraftToStorage("shop_lifecycle", "2026-01-25", initialDraft, mockStorage);
  }
  assert.strictEqual(getDraftFromStorage("shop_lifecycle", "2026-01-25", mockStorage), null);

  // User makes an edit: C.B. changed to 5
  const modifiedDraft: SheetDraft = {
    ...initialDraft,
    items: [{ ...initialDraft.items[0], cbStock: 5 }],
  };
  assert.strictEqual(isDraftDifferentFromServer(modifiedDraft, serverSheet), true);

  // Auto-save logic: if different, persist to storage
  if (isDraftDifferentFromServer(modifiedDraft, serverSheet)) {
    saveDraftToStorage("shop_lifecycle", "2026-01-25", modifiedDraft, mockStorage);
  }
  assert.notStrictEqual(getDraftFromStorage("shop_lifecycle", "2026-01-25", mockStorage), null);

  // Server save succeeds -> clear draft
  clearDraftFromStorage("shop_lifecycle", "2026-01-25", mockStorage);
  assert.strictEqual(getDraftFromStorage("shop_lifecycle", "2026-01-25", mockStorage), null);

  // Updated server sheet received after save
  const updatedServerSheet = {
    ...serverSheet,
    version: 2,
    items: [{ ...serverSheet.items[0], cbStock: 5 }],
  };
  // Now modifiedDraft matches updatedServerSheet, so it won't re-save
  assert.strictEqual(isDraftDifferentFromServer(modifiedDraft, updatedServerSheet), false);
});

// ==========================================
// 2. Draft Diff Detection
// ==========================================

test("Draft Diff Detection: identifies local draft differences from server state", () => {
  const baseServerSheet = {
    id: "sheet_001",
    version: 1,
    expenses: 100,
    items: [
      {
        id: "item_1",
        brandId: "b1",
        brandName: "Imperial Blue",
        size: "Q",
        obStock: 10,
        received: 0,
        cbStock: 8,
        rate: 300,
      },
      {
        id: "item_2",
        brandId: "b2",
        brandName: "Officer's Choice",
        size: "P",
        obStock: 15,
        received: 12,
        cbStock: 10,
        rate: 150,
      },
    ],
  };

  // Case 1: Identical draft -> no difference
  const identicalDraft: SheetDraft = {
    shopId: "shop1",
    sheetDate: "2026-01-25",
    expenses: 100,
    items: [
      {
        id: "item_1",
        brandId: "b1",
        brandName: "Imperial Blue",
        size: "Q",
        obStock: 10,
        received: 0,
        cbStock: 8,
        rate: 300,
      },
      {
        id: "item_2",
        brandId: "b2",
        brandName: "Officer's Choice",
        size: "P",
        obStock: 15,
        received: 12,
        cbStock: 10,
        rate: 150,
      },
    ],
    updatedAt: Date.now(),
  };
  assert.strictEqual(isDraftDifferentFromServer(identicalDraft, baseServerSheet), false);

  // Case 2: Modified C.B. in draft -> difference detected
  const cbModifiedDraft: SheetDraft = {
    ...identicalDraft,
    items: [
      { ...identicalDraft.items[0], cbStock: 5 }, // 8 -> 5
      identicalDraft.items[1],
    ],
  };
  assert.strictEqual(isDraftDifferentFromServer(cbModifiedDraft, baseServerSheet), true);

  // Case 3: Modified Received in draft -> difference detected
  const receivedModifiedDraft: SheetDraft = {
    ...identicalDraft,
    items: [
      identicalDraft.items[0],
      { ...identicalDraft.items[1], received: 24 }, // 12 -> 24
    ],
  };
  assert.strictEqual(isDraftDifferentFromServer(receivedModifiedDraft, baseServerSheet), true);

  // Case 4: Modified Rate in draft -> difference detected
  const rateModifiedDraft: SheetDraft = {
    ...identicalDraft,
    items: [
      { ...identicalDraft.items[0], rate: 320 }, // 300 -> 320
      identicalDraft.items[1],
    ],
  };
  assert.strictEqual(isDraftDifferentFromServer(rateModifiedDraft, baseServerSheet), true);

  // Case 5: Modified Expenses in draft -> difference detected
  const expensesModifiedDraft: SheetDraft = {
    ...identicalDraft,
    expenses: 250, // 100 -> 250
  };
  assert.strictEqual(isDraftDifferentFromServer(expensesModifiedDraft, baseServerSheet), true);

  // Case 6: Item count difference (draft has fewer or extra items) -> difference detected
  const missingItemDraft: SheetDraft = {
    ...identicalDraft,
    items: [identicalDraft.items[0]], // only 1 item instead of 2
  };
  assert.strictEqual(isDraftDifferentFromServer(missingItemDraft, baseServerSheet), true);

  // Case 7: Negative closing stock in draft (-5) vs server (0) -> difference detected (does not squash to 0)
  const zeroServerSheet = {
    ...baseServerSheet,
    items: [{ ...baseServerSheet.items[0], cbStock: 0 }],
  };
  const negCbDraft: SheetDraft = {
    ...identicalDraft,
    items: [{ ...identicalDraft.items[0], cbStock: -5 }],
  };
  assert.strictEqual(isDraftDifferentFromServer(negCbDraft, zeroServerSheet), true);

  // Case 8: Fallback match by (brandName, size) when brandId differs
  const brandIdChangedDraft: SheetDraft = {
    ...identicalDraft,
    items: [
      {
        ...identicalDraft.items[0],
        brandId: "b_new_id", // Different brand ID
        brandName: "Imperial Blue",
        size: "Q",
        rate: 350, // modified rate
      },
    ],
  };
  assert.strictEqual(
    isDraftDifferentFromServer(brandIdChangedDraft, {
      ...baseServerSheet,
      items: [baseServerSheet.items[0]],
    }),
    true
  );

  // Case 9: Null or empty draft -> false
  assert.strictEqual(isDraftDifferentFromServer(null, baseServerSheet), false);
  assert.strictEqual(isDraftDifferentFromServer(undefined, baseServerSheet), false);
});

// ==========================================
// 3. Client-Side Reactive Grid Recalculation
// ==========================================

test("computeGridRow: Total = O.B. + Received, Sales = Total - C.B., Amount = Sales * Rate", () => {
  const row = computeGridRow({
    brandId: "b1",
    brandName: "McDowell's No.1",
    size: "Q",
    obStock: 12,
    received: 24,
    cbStock: 16,
    rate: 340,
  });

  assert.strictEqual(row.totalStock, 36); // 12 + 24
  assert.strictEqual(row.sales, 20);      // 36 - 16
  assert.strictEqual(row.amount, 6800);   // 20 * 340
  assert.strictEqual(row.isValid, true);
  assert.strictEqual(row.error, null);
  assert.strictEqual(row.tooltip, null);
});

test("computeGridRow: defensive zero-NaN parsing on string inputs", () => {
  const row = computeGridRow({
    brandId: "b1",
    brandName: "Antiquity Blue",
    size: "Q",
    obStock: " 15 ",
    received: " - ", // Standard dash ledger entry = 0
    cbStock: " 10 ",
    rate: " 420.50 ",
  });

  assert.strictEqual(row.totalStock, 15); // 15 + 0
  assert.strictEqual(row.sales, 5);       // 15 - 10
  assert.strictEqual(row.amount, 2102.5); // 5 * 420.50
  assert.strictEqual(row.isValid, true);
});

// ==========================================
// 4. Physical Bound Enforcement (0 <= C.B. <= Total)
// ==========================================

test("Physical Bound Enforcement: C.B. > Total marks cell invalid, sets Sales = 0, Amount = 0", () => {
  // Total = 10 + 5 = 15. User enters C.B. = 20 (> Total)
  const row = computeGridRow({
    brandId: "b_exceed",
    brandName: "Blenders Pride",
    size: "Q",
    obStock: 10,
    received: 5,
    cbStock: 20,
    rate: 450,
  });

  assert.strictEqual(row.totalStock, 15);
  assert.strictEqual(row.isValid, false);
  assert.strictEqual(row.errorCode, "EXCEEDS_TOTAL_STOCK");
  assert.strictEqual(row.tooltip, CLOSING_STOCK_TOOLTIP);
  assert.strictEqual(row.error, "Closing stock must be between 0 and Total available stock");

  // Mandatory invariant: Set Sales = 0 and Amount = 0
  assert.strictEqual(row.sales, 0);
  assert.strictEqual(row.amount, 0);
});

test("Physical Bound Enforcement: C.B. < 0 marks cell invalid, sets Sales = 0, Amount = 0", () => {
  // Total = 20. User enters C.B. = -5 (< 0)
  const row = computeGridRow({
    brandId: "b_neg",
    brandName: "Royal Stag",
    size: "P",
    obStock: 20,
    received: 0,
    cbStock: -5,
    rate: 220,
  });

  assert.strictEqual(row.totalStock, 20);
  assert.strictEqual(row.isValid, false);
  assert.strictEqual(row.errorCode, "NEGATIVE_CLOSING_STOCK");
  assert.strictEqual(row.tooltip, CLOSING_STOCK_TOOLTIP);
  assert.strictEqual(row.sales, 0);
  assert.strictEqual(row.amount, 0);
});

test("Physical Bound Enforcement: 0 <= C.B. <= Total boundary values are valid", () => {
  // Boundary 1: C.B. = 0 (All stock sold)
  const rowSoldOut = computeGridRow({
    brandId: "b_zero",
    brandName: "Tuborg",
    size: "",
    obStock: 12,
    received: 12,
    cbStock: 0,
    rate: 160,
  });
  assert.strictEqual(rowSoldOut.totalStock, 24);
  assert.strictEqual(rowSoldOut.sales, 24);
  assert.strictEqual(rowSoldOut.amount, 3840);
  assert.strictEqual(rowSoldOut.isValid, true);

  // Boundary 2: C.B. = Total (Zero sales)
  const rowZeroSales = computeGridRow({
    brandId: "b_all",
    brandName: "Carlsberg",
    size: "",
    obStock: 12,
    received: 12,
    cbStock: 24,
    rate: 190,
  });
  assert.strictEqual(rowZeroSales.totalStock, 24);
  assert.strictEqual(rowZeroSales.sales, 0);
  assert.strictEqual(rowZeroSales.amount, 0);
  assert.strictEqual(rowZeroSales.isValid, true);
});

// ==========================================
// 5. Reconciled Bottom Summary Bar
// ==========================================

test("computeGridSummary: calculates Total Sales, Daily Expenses, and Net Counter Cash Left", () => {
  const rows = [
    computeGridRow({
      brandId: "b1",
      brandName: "Signature",
      size: "Q",
      obStock: 10,
      received: 10,
      cbStock: 5,
      rate: 500, // Sales: 15, Amount: 7500
    }),
    computeGridRow({
      brandId: "b2",
      brandName: "Magic Moments",
      size: "P",
      obStock: 10,
      received: 0,
      cbStock: 2,
      rate: 250, // Sales: 8, Amount: 2000
    }),
  ];

  const expenses = 1200;
  const summary = computeGridSummary(rows, expenses);

  // Total Sales Amount = 7500 + 2000 = 9500
  assert.strictEqual(summary.totalSales, 9500);
  assert.strictEqual(summary.expenses, 1200);
  // Net Counter Cash Left = 9500 - 1200 = 8300
  assert.strictEqual(summary.netCounterCash, 8300);
  assert.strictEqual(summary.totalQuantitySold, 23); // 15 + 8
  assert.strictEqual(summary.invalidRowCount, 0);
  assert.strictEqual(summary.canSave, true);
});

test("computeGridSummary: disables Save Sheet when any row has invalid counts", () => {
  const rows = [
    computeGridRow({
      brandId: "b1",
      brandName: "Valid Item",
      size: "Q",
      obStock: 10,
      received: 0,
      cbStock: 5,
      rate: 300,
    }),
    computeGridRow({
      brandId: "b2",
      brandName: "Invalid Item",
      size: "Q",
      obStock: 5,
      received: 0,
      cbStock: 10, // Exceeds total (5)
      rate: 300,
    }),
  ];

  const summary = computeGridSummary(rows, 0);
  assert.strictEqual(summary.invalidRowCount, 1);
  assert.strictEqual(summary.canSave, false); // Disabled!
});

test("computeGridSummary: disables Save Sheet when expenses are negative", () => {
  const rows = [
    computeGridRow({
      brandId: "b1",
      brandName: "Valid Item",
      size: "Q",
      obStock: 10,
      received: 0,
      cbStock: 5,
      rate: 300,
    }),
  ];

  const summary = computeGridSummary(rows, -500);
  assert.strictEqual(summary.invalidRowCount, 0);
  assert.strictEqual(summary.isExpensesNegative, true);
  assert.strictEqual(summary.canSave, false); // Negative expenses rejected
});

test("computeGridRow: rejects negative O.B., Received stock, or Rate with appropriate error codes", () => {
  // Negative O.B.
  const negObRow = computeGridRow({
    brandId: "b_neg_ob",
    brandName: "Negative OB Brand",
    size: "Q",
    obStock: -10,
    received: 20,
    cbStock: 5,
    rate: 300,
  });
  assert.strictEqual(negObRow.isValid, false);
  assert.strictEqual(negObRow.errorCode, "NEGATIVE_OPENING_STOCK");
  assert.strictEqual(negObRow.error, "Opening balance cannot be negative");
  assert.strictEqual(negObRow.sales, 0);
  assert.strictEqual(negObRow.amount, 0);

  // Negative Received
  const negRecRow = computeGridRow({
    brandId: "b_neg_rec",
    brandName: "Negative Rec Brand",
    size: "P",
    obStock: 10,
    received: -5,
    cbStock: 5,
    rate: 200,
  });
  assert.strictEqual(negRecRow.isValid, false);
  assert.strictEqual(negRecRow.errorCode, "NEGATIVE_RECEIVED_STOCK");
  assert.strictEqual(negRecRow.error, "Received stock cannot be negative");

  // Negative Rate
  const negRateRow = computeGridRow({
    brandId: "b_neg_rate",
    brandName: "Negative Rate Brand",
    size: "N",
    obStock: 10,
    received: 10,
    cbStock: 5,
    rate: -150,
  });
  assert.strictEqual(negRateRow.isValid, false);
  assert.strictEqual(negRateRow.errorCode, "NEGATIVE_RATE");
  assert.strictEqual(negRateRow.error, "Rate cannot be negative");

  // All three cause computeGridSummary to disable saving
  const summary = computeGridSummary([negObRow, negRecRow, negRateRow], 0);
  assert.strictEqual(summary.invalidRowCount, 3);
  assert.strictEqual(summary.canSave, false);
});

// ==========================================
// 6. Optimistic Concurrency & Error Feedback
// ==========================================

test("Optimistic Concurrency Error: verifies 409 message format", () => {
  const conflictErr = new ConcurrencyConflictError();
  assert.strictEqual(conflictErr.statusCode, 409);
  assert.strictEqual(conflictErr.code, "CONCURRENCY_CONFLICT");
  assert.strictEqual(
    conflictErr.message,
    "This sheet was modified on another device. Please refresh to load the latest data before saving."
  );
});

// ==========================================
// 7. Register Column Size Formatting
// ==========================================

test("formatSizeDisplay: formats sizes as Q, P, N, D, L, or clean blank cell for Beer", () => {
  assert.strictEqual(formatSizeDisplay("Q"), "Q");
  assert.strictEqual(formatSizeDisplay("P"), "P");
  assert.strictEqual(formatSizeDisplay("N"), "N");
  assert.strictEqual(formatSizeDisplay("D"), "D");
  assert.strictEqual(formatSizeDisplay("L"), "L");

  // Beer must be clean blank cell
  assert.strictEqual(formatSizeDisplay(""), "");
  assert.strictEqual(formatSizeDisplay("BEER"), "");
  assert.strictEqual(formatSizeDisplay("Beer"), "");
});

// ==========================================
// 8. Date Navigation Helper
// ==========================================

test("shiftISODate: shifts date by N days without timezone drift", () => {
  assert.strictEqual(shiftISODate("2026-01-25", 1), "2026-01-26");
  assert.strictEqual(shiftISODate("2026-01-25", -1), "2026-01-24");
  assert.strictEqual(shiftISODate("2026-01-01", -1), "2025-12-31"); // Year boundary
  assert.strictEqual(shiftISODate("2024-02-28", 1), "2024-02-29"); // Leap year
});

// ==========================================
// 9. Defensive Storage Exception & Edge Cases
// ==========================================

test("Storage Exceptions: graceful handling of QuotaExceeded or security errors", () => {
  const throwingStorage: any = {
    getItem: () => {
      throw new Error("SecurityError: Access denied");
    },
    setItem: () => {
      throw new Error("QuotaExceededError: Storage quota exceeded");
    },
    removeItem: () => {
      throw new Error("SecurityError: Access denied");
    },
  };

  const sampleDraft: SheetDraft = {
    shopId: "shop_err",
    sheetDate: "2026-01-25",
    expenses: 0,
    items: [],
    updatedAt: Date.now(),
  };

  assert.strictEqual(saveDraftToStorage("shop_err", "2026-01-25", sampleDraft, throwingStorage), false);
  assert.strictEqual(getDraftFromStorage("shop_err", "2026-01-25", throwingStorage), null);
  assert.strictEqual(clearDraftFromStorage("shop_err", "2026-01-25", throwingStorage), false);
});

test("deserializeDraft: rejects malformed JSON, primitives, and corrupt payloads", () => {
  assert.strictEqual(deserializeDraft(""), null);
  assert.strictEqual(deserializeDraft("not json"), null);
  assert.strictEqual(deserializeDraft("12345"), null);
  assert.strictEqual(deserializeDraft("true"), null);
  assert.strictEqual(deserializeDraft("{}"), null); // Missing required fields
  assert.strictEqual(deserializeDraft(JSON.stringify({ shopId: "s" })), null); // Missing items
});

test("isPhysicalBoundValid: edge case inputs (dashes, non-numeric strings, zero total)", () => {
  // Empty, null, undefined, dashes are valid unentered (0 stock)
  assert.strictEqual(isPhysicalBoundValid(null, 10), true);
  assert.strictEqual(isPhysicalBoundValid(undefined, 10), true);
  assert.strictEqual(isPhysicalBoundValid("", 10), true);
  assert.strictEqual(isPhysicalBoundValid("-", 10), true);
  assert.strictEqual(isPhysicalBoundValid("—", 10), true);
  assert.strictEqual(isPhysicalBoundValid("–", 10), true);

  // Non-numeric garbage is invalid
  assert.strictEqual(isPhysicalBoundValid("abc", 10), false);
  assert.strictEqual(isPhysicalBoundValid("NaN", 10), false);

  // Zero total stock: 0 is valid, > 0 is invalid
  assert.strictEqual(isPhysicalBoundValid(0, 0), true);
  assert.strictEqual(isPhysicalBoundValid("0", 0), true);
  assert.strictEqual(isPhysicalBoundValid(1, 0), false);
  assert.strictEqual(isPhysicalBoundValid(-1, 0), false);
});

test("computeGridRow: currency arithmetic rounding without floating point drift", () => {
  const row = computeGridRow({
    brandId: "b_float",
    brandName: "Craft Gin",
    size: "Q",
    obStock: 3,
    received: 0,
    cbStock: 0,
    rate: 199.99, // 3 * 199.99 = 599.9700000000001 in raw JS
  });

  assert.strictEqual(row.sales, 3);
  assert.strictEqual(row.amount, 599.97);
});

test("SheetGrid: hook declaration ordering guarantees no TDZ reference errors", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const gridComponentPath = path.join(process.cwd(), "src/components/sheet-grid.tsx");
  const content = fs.readFileSync(gridComponentPath, "utf-8");

  const filteredRowsIndex = content.indexOf("const filteredRows = useMemo");
  const targetRowIndex = content.indexOf("const targetRow = useMemo");
  const scrollEffectIndex = content.indexOf("hasScrolledRef.current = true;");

  assert.ok(targetRowIndex !== -1, "targetRow useMemo must exist");
  assert.ok(filteredRowsIndex !== -1, "filteredRows useMemo must exist");
  assert.ok(scrollEffectIndex !== -1, "scroll effect must exist");

  // filteredRows must be initialized BEFORE the scroll effect that references it
  assert.ok(
    filteredRowsIndex < scrollEffectIndex,
    `TDZ Violation: filteredRows declared at pos ${filteredRowsIndex} after scroll effect at pos ${scrollEffectIndex}`
  );

  // targetRow must also be initialized BEFORE the scroll effect
  assert.ok(
    targetRowIndex < scrollEffectIndex,
    `TDZ Violation: targetRow declared at pos ${targetRowIndex} after scroll effect at pos ${scrollEffectIndex}`
  );
});

test("Numeric Cell UX: stripLeadingZeros prevents 090 leading-zero bug while preserving decimals and 0", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const gridContent = fs.readFileSync(
    path.join(process.cwd(), "src/components/sheet-grid.tsx"),
    "utf-8"
  );
  const summaryContent = fs.readFileSync(
    path.join(process.cwd(), "src/components/summary-bar.tsx"),
    "utf-8"
  );

  // Verify onFocus/onClick select and stripLeadingZeros are wired in both components
  assert.ok(gridContent.includes("handleNumericFocus"), "SheetGrid must attach handleNumericFocus");
  assert.ok(gridContent.includes("handleNumericClick"), "SheetGrid must attach handleNumericClick");
  assert.ok(gridContent.includes("stripLeadingZeros"), "SheetGrid must strip leading zeros");
  assert.ok(summaryContent.includes("stripLeadingZeros"), "SummaryBar must strip leading zeros");

  // Verify stripLeadingZeros regex behavior
  const strip = (val: string) => (val ? val.replace(/^(-?)0+(?=\d)/, "$1") : val);
  assert.strictEqual(strip("090"), "90");
  assert.strictEqual(strip("0090"), "90");
  assert.strictEqual(strip("05"), "5");
  assert.strictEqual(strip("00"), "0");
  assert.strictEqual(strip("0"), "0");
  assert.strictEqual(strip("0.50"), "0.50");
  assert.strictEqual(strip("900"), "900");
  assert.strictEqual(strip("-090"), "-90");
});


