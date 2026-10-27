// ==========================================
// Core Math & Invariant Calculation Engine
// Zero-NaN Defensive Sanitization & Deterministic Currency Arithmetic
// ==========================================

export const CLOSING_STOCK_TOOLTIP =
  "Closing stock must be between 0 and Total available stock";

/**
 * Checks if a string represents an empty cell or standard ledger dash.
 * Supports ASCII hyphen, Unicode em-dash, en-dash, hyphen, and minus sign.
 */
function isDashOrEmpty(val: unknown): boolean {
  if (typeof val !== "string") return false;
  const trimmed = val.trim();
  return (
    trimmed === "" ||
    trimmed === "-" ||
    trimmed === "—" || // Em dash
    trimmed === "–" || // En dash
    trimmed === "‐" || // Hyphen
    trimmed === "−"    // Minus sign
  );
}

/**
 * Strictly rounds a monetary value to 2 decimal places.
 * Uses exponential conversion to eliminate IEEE 754 floating-point artifacts
 * (e.g., 1.005 * 100 = 100.49999999999999 in standard JS).
 */
export function roundCurrency(val: unknown): number {
  const num = typeof val === "number" ? val : Number(val);
  if (isNaN(num) || !isFinite(num)) return 0;
  const str = String(num);
  let rounded: number;
  if (str.includes("e") || str.includes("E")) {
    rounded = Math.round(num * 100) / 100;
  } else {
    rounded = Number(Math.round(Number(str + "e+2")) + "e-2");
  }
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Defensive parsing wrapper ensuring no NaN or negative numbers ever enter calculations.
 * Safely converts empty strings, dashes, nulls, undefined, and non-numeric inputs to 0.
 */
export function parseSafe(value: unknown): number {
  if (value === null || value === undefined) {
    return 0;
  }
  if (typeof value === "number") {
    if (isNaN(value) || !isFinite(value) || value < 0) {
      return 0;
    }
    return Object.is(value, -0) ? 0 : value;
  }
  if (typeof value === "string") {
    if (isDashOrEmpty(value)) {
      return 0;
    }
    const num = Number(value.trim());
    if (isNaN(num) || !isFinite(num) || num < 0) {
      return 0;
    }
    return Object.is(num, -0) ? 0 : num;
  }
  return 0;
}

/**
 * Checks whether an input explicitly represents a negative number.
 * Used by row validation to identify negative inputs before parseSafe sanitizes them to 0.
 */
export function isNegativeInput(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "number") {
    return !isNaN(value) && value < 0;
  }
  if (typeof value === "string") {
    if (isDashOrEmpty(value)) return false;
    const num = Number(value.trim());
    return !isNaN(num) && num < 0;
  }
  return false;
}

/**
 * Validates whether an input represents a valid numeric entry (number or valid numeric string),
 * null/undefined, or standard ledger dash. Rejects garbage strings, NaN, Infinity, booleans, and objects.
 */
function isValidNumeric(val: unknown): boolean {
  if (val === null || val === undefined) return true;
  if (typeof val === "number") {
    return !isNaN(val) && isFinite(val) && val >= 0;
  }
  if (typeof val === "string") {
    if (isDashOrEmpty(val)) return true;
    const num = Number(val.trim());
    return !isNaN(num) && isFinite(num) && num >= 0;
  }
  return false;
}

/**
 * Calculates total available stock: Total = O.B. + Received
 */
export function calculateTotalStock(obStock: unknown, received: unknown): number {
  return parseSafe(obStock) + parseSafe(received);
}

/** Alias matching architectural specification */
export const calculateTotal = calculateTotalStock;

/**
 * Validates physical stock bounds: 0 <= C.B. <= Total.
 * Rejects negative numbers, non-numeric inputs, and counts exceeding Total.
 * Empty string, dash, null, and undefined are treated as unentered (0 stock), which is valid if 0 <= Total.
 */
export function isClosingStockValid(cbStock: unknown, totalStock: unknown): boolean {
  if (isNegativeInput(totalStock)) return false;
  const total = parseSafe(totalStock);
  if (cbStock === null || cbStock === undefined) {
    return total >= 0;
  }
  if (typeof cbStock === "string") {
    if (isDashOrEmpty(cbStock)) {
      return total >= 0;
    }
    const num = Number(cbStock.trim());
    if (isNaN(num) || !isFinite(num) || num < 0) {
      return false;
    }
    return num <= total;
  }
  if (typeof cbStock === "number") {
    if (isNaN(cbStock) || !isFinite(cbStock) || cbStock < 0) {
      return false;
    }
    return cbStock <= total;
  }
  return false;
}

/**
 * Clamps closing stock to satisfy the physical bound: [0, Total].
 * Used by the Invariant Inversion Trap resolver during backward cascades.
 */
export function clampClosingStock(cbStock: unknown, totalStock: unknown): number {
  const total = parseSafe(totalStock);
  if (cbStock === null || cbStock === undefined) {
    return 0;
  }
  if (typeof cbStock === "string") {
    if (isDashOrEmpty(cbStock)) {
      return 0;
    }
    const num = Number(cbStock.trim());
    if (isNaN(num) || !isFinite(num) || num < 0) {
      return 0;
    }
    if (num > total) {
      return total;
    }
    return Object.is(num, -0) ? 0 : num;
  }
  if (typeof cbStock === "number") {
    if (isNaN(cbStock) || !isFinite(cbStock) || cbStock < 0) {
      return 0;
    }
    if (cbStock > total) {
      return total;
    }
    return Object.is(cbStock, -0) ? 0 : cbStock;
  }
  return 0;
}

/**
 * Calculates sales quantity: Sales = Total - C.B.
 * Physical bounds guarantee Sales >= 0.
 * If closing stock is invalid (negative or exceeds Total), Sales = 0 per specification.
 */
export function calculateSales(totalStock: unknown, cbStock: unknown): number {
  const total = parseSafe(totalStock);
  if (!isClosingStockValid(cbStock, total)) {
    return 0;
  }
  const cb = parseSafe(cbStock);
  return Math.max(0, total - cb);
}

/**
 * Calculates line-item revenue: Amount = Sales * Rate
 * Strictly rounded to 2 decimal places.
 */
export function calculateAmount(sales: unknown, rate: unknown): number {
  const s = parseSafe(sales);
  const r = parseSafe(rate);
  return roundCurrency(s * r);
}

export type LineItemErrorCode =
  | "EXCEEDS_TOTAL_STOCK"
  | "NEGATIVE_CLOSING_STOCK"
  | "INVALID_NUMERIC_CLOSING"
  | "NEGATIVE_OPENING_STOCK"
  | "NEGATIVE_RECEIVED_STOCK"
  | "NEGATIVE_RATE"
  | "INVALID_NUMERIC_OPENING"
  | "INVALID_NUMERIC_RECEIVED"
  | "INVALID_NUMERIC_RATE"
  | "INVALID_LINE_ITEM";

export interface LineItemValidation {
  isValid: boolean;
  error: string | null;
  errorCode: LineItemErrorCode | null;
  tooltip: string | null;
}

export interface LineItemInput {
  id?: string;
  brandId?: string;
  brandName?: string;
  size?: string;
  obStock?: unknown;
  received?: unknown;
  cbStock?: unknown;
  totalStock?: unknown;
  rate?: unknown;
}

/**
 * Validates a single line item against all physical and business invariants.
 * Returns detailed error message and tooltip for inline rendering in spreadsheet cells.
 */
export function validateLineItem(item: LineItemInput): LineItemValidation {
  if (!item || typeof item !== "object") {
    return {
      isValid: false,
      error: "Line item must be a valid object",
      errorCode: "INVALID_LINE_ITEM",
      tooltip: "Line item must be a valid object",
    };
  }

  // 1. Opening balance check
  if (isNegativeInput(item.obStock)) {
    return {
      isValid: false,
      error: "Opening balance cannot be negative",
      errorCode: "NEGATIVE_OPENING_STOCK",
      tooltip: "Opening balance cannot be negative",
    };
  }
  if (!isValidNumeric(item.obStock)) {
    return {
      isValid: false,
      error: "Opening balance must be a valid number",
      errorCode: "INVALID_NUMERIC_OPENING",
      tooltip: "Opening balance must be a valid number",
    };
  }

  // 2. Received stock check
  if (isNegativeInput(item.received)) {
    return {
      isValid: false,
      error: "Received stock cannot be negative",
      errorCode: "NEGATIVE_RECEIVED_STOCK",
      tooltip: "Received stock cannot be negative",
    };
  }
  if (!isValidNumeric(item.received)) {
    return {
      isValid: false,
      error: "Received stock must be a valid number",
      errorCode: "INVALID_NUMERIC_RECEIVED",
      tooltip: "Received stock must be a valid number",
    };
  }

  // 3. Rate check
  if (isNegativeInput(item.rate)) {
    return {
      isValid: false,
      error: "Rate cannot be negative",
      errorCode: "NEGATIVE_RATE",
      tooltip: "Rate cannot be negative",
    };
  }
  if (!isValidNumeric(item.rate)) {
    return {
      isValid: false,
      error: "Rate must be a valid number",
      errorCode: "INVALID_NUMERIC_RATE",
      tooltip: "Rate must be a valid number",
    };
  }

  // 4. Calculate total available stock
  const ob = parseSafe(item.obStock);
  const rec = parseSafe(item.received);
  const total = item.totalStock !== undefined ? parseSafe(item.totalStock) : ob + rec;

  // 5. Closing stock validation
  const cb = item.cbStock;
  if (cb === null || cb === undefined) {
    return { isValid: true, error: null, errorCode: null, tooltip: null };
  }

  if (typeof cb === "string") {
    if (isDashOrEmpty(cb)) {
      return { isValid: true, error: null, errorCode: null, tooltip: null };
    }
    const num = Number(cb.trim());
    if (isNaN(num) || !isFinite(num)) {
      return {
        isValid: false,
        error: "Closing stock must be a valid number",
        errorCode: "INVALID_NUMERIC_CLOSING",
        tooltip: "Closing stock must be a valid number",
      };
    }
    if (num < 0) {
      return {
        isValid: false,
        error: "Closing stock cannot be negative",
        errorCode: "NEGATIVE_CLOSING_STOCK",
        tooltip: CLOSING_STOCK_TOOLTIP,
      };
    }
    if (num > total) {
      return {
        isValid: false,
        error: `Closing stock (${num}) cannot exceed total available stock (${total})`,
        errorCode: "EXCEEDS_TOTAL_STOCK",
        tooltip: CLOSING_STOCK_TOOLTIP,
      };
    }
    return { isValid: true, error: null, errorCode: null, tooltip: null };
  }

  if (typeof cb === "number") {
    if (isNaN(cb) || !isFinite(cb)) {
      return {
        isValid: false,
        error: "Closing stock must be a valid number",
        errorCode: "INVALID_NUMERIC_CLOSING",
        tooltip: "Closing stock must be a valid number",
      };
    }
    if (cb < 0) {
      return {
        isValid: false,
        error: "Closing stock cannot be negative",
        errorCode: "NEGATIVE_CLOSING_STOCK",
        tooltip: CLOSING_STOCK_TOOLTIP,
      };
    }
    if (cb > total) {
      return {
        isValid: false,
        error: `Closing stock (${cb}) cannot exceed total available stock (${total})`,
        errorCode: "EXCEEDS_TOTAL_STOCK",
        tooltip: CLOSING_STOCK_TOOLTIP,
      };
    }
    return { isValid: true, error: null, errorCode: null, tooltip: null };
  }

  return {
    isValid: false,
    error: "Closing stock must be a valid number",
    errorCode: "INVALID_NUMERIC_CLOSING",
    tooltip: "Closing stock must be a valid number",
  };
}

export interface SheetItemCalculations {
  obStock: number;
  received: number;
  totalStock: number;
  cbStock: number;
  sales: number;
  rate: number;
  amount: number;
  isValid: boolean;
  error?: string | null;
  errorCode?: string | null;
  tooltip?: string | null;
}

/**
 * Performs full reactive line-item calculation from raw inputs.
 * Enforces specification rule: If C.B. < 0 or C.B. > Total, isValid is false,
 * and Sales = 0 and Amount = 0 for that line item.
 */
export function computeLineItem(
  rawOb: unknown,
  rawReceived: unknown,
  rawCb: unknown,
  rawRate: unknown
): SheetItemCalculations {
  const obStock = parseSafe(rawOb);
  const received = parseSafe(rawReceived);
  const totalStock = obStock + received;
  const rate = roundCurrency(parseSafe(rawRate));

  const validation = validateLineItem({
    obStock: rawOb,
    received: rawReceived,
    cbStock: rawCb,
    totalStock,
    rate: rawRate,
  });

  const cbStock = parseSafe(rawCb);

  let sales = 0;
  let amount = 0;
  if (validation.isValid) {
    sales = Math.max(0, totalStock - cbStock);
    amount = roundCurrency(sales * rate);
  }

  return {
    obStock,
    received,
    totalStock,
    cbStock,
    sales,
    rate,
    amount,
    isValid: validation.isValid,
    error: validation.error,
    errorCode: validation.errorCode,
    tooltip: validation.tooltip,
  };
}

export interface SheetRowError {
  rowIndex: number;
  id?: string;
  brandId?: string;
  brandName?: string;
  size?: string;
  totalStock: number;
  cbStock: unknown;
  error: string;
  errorCode: string;
  tooltip: string;
}

export interface SheetValidationResult {
  isValid: boolean;
  canSave: boolean;
  invalidRowCount: number;
  errors: SheetRowError[];
  rowErrorsById: Record<string, string>;
  rowTooltipsById: Record<string, string>;
  rowErrorsByIndex: Record<number, string>;
  rowTooltipsByIndex: Record<number, string>;
}

/**
 * Validates an entire sheet's line items before saving.
 * Identifies all invalid rows with specific error reasons for tooltip rendering
 * and determines whether the "Save Sheet" action should be enabled or disabled.
 */
export function validateSheetItems(items: LineItemInput[]): SheetValidationResult {
  const errors: SheetRowError[] = [];
  const rowErrorsById: Record<string, string> = {};
  const rowTooltipsById: Record<string, string> = {};
  const rowErrorsByIndex: Record<number, string> = {};
  const rowTooltipsByIndex: Record<number, string> = {};

  if (!Array.isArray(items)) {
    return {
      isValid: false,
      canSave: false,
      invalidRowCount: 1,
      errors: [
        {
          rowIndex: -1,
          totalStock: 0,
          cbStock: null,
          error: "Items payload must be an array",
          errorCode: "INVALID_ITEMS_ARRAY",
          tooltip: "Items payload must be an array",
        },
      ],
      rowErrorsById: {},
      rowTooltipsById: {},
      rowErrorsByIndex: {},
      rowTooltipsByIndex: {},
    };
  }

  items.forEach((item, index) => {
    if (!item || typeof item !== "object") {
      const rowErr: SheetRowError = {
        rowIndex: index,
        totalStock: 0,
        cbStock: null,
        error: "Line item must be a valid object",
        errorCode: "INVALID_LINE_ITEM",
        tooltip: "Line item must be a valid object",
      };
      errors.push(rowErr);
      const key = `row_${index}`;
      rowErrorsById[key] = rowErr.error;
      rowTooltipsById[key] = rowErr.tooltip;
      rowErrorsByIndex[index] = rowErr.error;
      rowTooltipsByIndex[index] = rowErr.tooltip;
      return;
    }

    const validation = validateLineItem(item);
    if (!validation.isValid) {
      const ob = parseSafe(item.obStock);
      const rec = parseSafe(item.received);
      const total =
        item.totalStock !== undefined ? parseSafe(item.totalStock) : ob + rec;

      const rowErr: SheetRowError = {
        rowIndex: index,
        id: item.id,
        brandId: item.brandId,
        brandName: item.brandName,
        size: item.size,
        totalStock: total,
        cbStock: item.cbStock,
        error: validation.error || "Invalid row",
        errorCode: validation.errorCode || "VALIDATION_ERROR",
        tooltip: validation.tooltip || CLOSING_STOCK_TOOLTIP,
      };

      errors.push(rowErr);

      // Store in rowErrorsById / rowTooltipsById under BOTH id and brandId if present
      if (item.brandId) {
        rowErrorsById[item.brandId] = rowErr.error;
        rowTooltipsById[item.brandId] = rowErr.tooltip;
      }
      if (item.id) {
        rowErrorsById[item.id] = rowErr.error;
        rowTooltipsById[item.id] = rowErr.tooltip;
      }
      if (!item.brandId && !item.id) {
        rowErrorsById[`row_${index}`] = rowErr.error;
        rowTooltipsById[`row_${index}`] = rowErr.tooltip;
      }

      rowErrorsByIndex[index] = rowErr.error;
      rowTooltipsByIndex[index] = rowErr.tooltip;
    }
  });

  const isValid = errors.length === 0;

  return {
    isValid,
    canSave: isValid,
    invalidRowCount: errors.length,
    errors,
    rowErrorsById,
    rowTooltipsById,
    rowErrorsByIndex,
    rowTooltipsByIndex,
  };
}

export interface SheetSummaryTotals {
  totalSales: number;
  expenses: number;
  netCounterCash: number;
  totalQuantitySold?: number;
}

/**
 * Calculates sheet grand totals and net counter cash reconciliation.
 * NetCounterCashLeft = TotalSalesAmount - DailyExpenses
 * Uses integer paise summation to eliminate intermediate floating point drift across large inventories.
 */
export function calculateSheetTotals(
  items: Array<{ amount?: unknown; sales?: unknown; rate?: unknown }>,
  rawExpenses: unknown
): SheetSummaryTotals {
  const itemList = Array.isArray(items) ? items : [];
  let sumPaise = 0;
  let totalQuantitySold = 0;

  for (const item of itemList) {
    if (item && typeof item === "object") {
      let amt = 0;
      if (item.amount !== undefined && item.amount !== null) {
        amt = roundCurrency(parseSafe(item.amount));
      } else if (item.sales !== undefined && item.rate !== undefined) {
        amt = calculateAmount(item.sales, item.rate);
      }
      sumPaise += Math.round(amt * 100);

      if (item.sales !== undefined && item.sales !== null) {
        totalQuantitySold += parseSafe(item.sales);
      }
    }
  }

  const totalSales = roundCurrency(sumPaise / 100);
  const expenses = roundCurrency(parseSafe(rawExpenses));
  const netCounterCash = roundCurrency(totalSales - expenses);

  return {
    totalSales,
    expenses,
    netCounterCash,
    totalQuantitySold,
  };
}

export interface ItemStockValues {
  obStock: number;
  received: number;
  cbStock: number;
  rate: number;
}

export interface ItemStockDiff {
  id?: string;
  brandId?: string;
  brandName?: string;
  size?: string;
  hasStockChanged: boolean;
  obChanged: boolean;
  receivedChanged: boolean;
  cbChanged: boolean;
  rateChanged: boolean;
  anyChanged: boolean;
  oldValues: ItemStockValues;
  newValues: ItemStockValues;
}

/**
 * Detects whether O.B., Received, C.B., or Rate changed between two revisions of a sheet item.
 * Specifically, `hasStockChanged` indicates if O.B., Received, or C.B. changed, which requires
 * a historical forward cascade. Rate-only changes affect sales amounts but not physical stock.
 */
export function detectItemChanges(
  original: LineItemInput | null | undefined,
  updated: LineItemInput | null | undefined
): ItemStockDiff {
  const oldOb = parseSafe(original?.obStock);
  const oldRec = parseSafe(original?.received);
  const oldCb = parseSafe(original?.cbStock);
  const oldRate = roundCurrency(parseSafe(original?.rate));

  const newOb = parseSafe(updated?.obStock);
  const newRec = parseSafe(updated?.received);
  const newCb = parseSafe(updated?.cbStock);
  const newRate = roundCurrency(parseSafe(updated?.rate));

  const obChanged = oldOb !== newOb;
  const receivedChanged = oldRec !== newRec;
  const cbChanged = oldCb !== newCb;
  const rateChanged = oldRate !== newRate;

  const hasStockChanged = obChanged || receivedChanged || cbChanged;
  const anyChanged = hasStockChanged || rateChanged;

  return {
    id: updated?.id || original?.id,
    brandId: updated?.brandId || original?.brandId,
    brandName: updated?.brandName || original?.brandName,
    size: updated?.size || original?.size,
    hasStockChanged,
    obChanged,
    receivedChanged,
    cbChanged,
    rateChanged,
    anyChanged,
    oldValues: {
      obStock: oldOb,
      received: oldRec,
      cbStock: oldCb,
      rate: oldRate,
    },
    newValues: {
      obStock: newOb,
      received: newRec,
      cbStock: newCb,
      rate: newRate,
    },
  };
}

export interface SheetStockChangeResult {
  hasStockChanged: boolean;
  hasAnyChange: boolean;
  changedStockItemCount: number;
  changedRateOnlyItemCount: number;
  totalChangedItems: number;
  affectedBrandIds: string[];
  diffs: ItemStockDiff[];
}

/**
 * Compares two snapshots of sheet items to detect whether physical inventory quantities changed.
 * Pairs items robustly by brandId, id, or array index.
 * Returns `hasStockChanged: true` if ANY item had its O.B., Received, or C.B. modified, which
 * dictates whether the server must trigger a multi-day atomic forward cascade.
 */
export function detectSheetStockChanges(
  originalItems: LineItemInput[],
  updatedItems: LineItemInput[]
): SheetStockChangeResult {
  const origList = Array.isArray(originalItems) ? originalItems : [];
  const updList = Array.isArray(updatedItems) ? updatedItems : [];

  const matchedOrigIndices = new Set<number>();
  const matchedUpdIndices = new Set<number>();

  const origByBrandId = new Map<string, number>();
  const origById = new Map<string, number>();

  origList.forEach((item, index) => {
    if (!item || typeof item !== "object") return;
    if (item.brandId) origByBrandId.set(item.brandId, index);
    if (item.id) origById.set(item.id, index);
  });

  const pairs: Array<{ orig: LineItemInput | null; upd: LineItemInput | null }> = [];

  // Pass 1: Match updated items by brandId
  updList.forEach((updItem, updIndex) => {
    if (!updItem || typeof updItem !== "object") return;
    if (updItem.brandId && origByBrandId.has(updItem.brandId)) {
      const origIndex = origByBrandId.get(updItem.brandId)!;
      if (!matchedOrigIndices.has(origIndex)) {
        matchedOrigIndices.add(origIndex);
        matchedUpdIndices.add(updIndex);
        pairs.push({ orig: origList[origIndex], upd: updItem });
      }
    }
  });

  // Pass 2: Match remaining updated items by id
  updList.forEach((updItem, updIndex) => {
    if (!updItem || typeof updItem !== "object" || matchedUpdIndices.has(updIndex)) return;
    if (updItem.id && origById.has(updItem.id)) {
      const origIndex = origById.get(updItem.id)!;
      if (!matchedOrigIndices.has(origIndex)) {
        matchedOrigIndices.add(origIndex);
        matchedUpdIndices.add(updIndex);
        pairs.push({ orig: origList[origIndex], upd: updItem });
      }
    }
  });

  // Pass 3: Match remaining items by index if neither has brandId nor id
  updList.forEach((updItem, updIndex) => {
    if (!updItem || typeof updItem !== "object" || matchedUpdIndices.has(updIndex)) return;
    if (!updItem.brandId && !updItem.id && updIndex < origList.length) {
      if (!matchedOrigIndices.has(updIndex)) {
        const origItem = origList[updIndex];
        if (origItem && typeof origItem === "object" && !origItem.brandId && !origItem.id) {
          matchedOrigIndices.add(updIndex);
          matchedUpdIndices.add(updIndex);
          pairs.push({ orig: origItem, upd: updItem });
        }
      }
    }
  });

  // Pass 4: Any updated items that were not matched (new items)
  updList.forEach((updItem, updIndex) => {
    if (!matchedUpdIndices.has(updIndex) && updItem && typeof updItem === "object") {
      pairs.push({ orig: null, upd: updItem });
    }
  });

  // Pass 5: Any original items that were not matched (deleted/omitted items)
  origList.forEach((origItem, origIndex) => {
    if (!matchedOrigIndices.has(origIndex) && origItem && typeof origItem === "object") {
      pairs.push({ orig: origItem, upd: null });
    }
  });

  const diffs: ItemStockDiff[] = [];
  const affectedBrandIdSet = new Set<string>();
  let changedStockItemCount = 0;
  let changedRateOnlyItemCount = 0;

  for (const pair of pairs) {
    const diff = detectItemChanges(pair.orig, pair.upd);
    if (diff.anyChanged) {
      diffs.push(diff);
      if (diff.hasStockChanged) {
        changedStockItemCount++;
        const brandId = diff.brandId || diff.id || "unknown";
        affectedBrandIdSet.add(brandId);
      } else if (diff.rateChanged) {
        changedRateOnlyItemCount++;
      }
    }
  }

  const affectedBrandIds = Array.from(affectedBrandIdSet);
  const hasStockChanged = changedStockItemCount > 0;
  const hasAnyChange = diffs.length > 0;

  return {
    hasStockChanged,
    hasAnyChange,
    changedStockItemCount,
    changedRateOnlyItemCount,
    totalChangedItems: diffs.length,
    affectedBrandIds,
    diffs,
  };
}

/**
 * Convenient shorthand boolean helper to quickly determine if an edit requires triggering
 * historical cascades across subsequent days.
 */
export function hasStockChanged(
  originalItems: LineItemInput[],
  updatedItems: LineItemInput[]
): boolean {
  return detectSheetStockChanges(originalItems, updatedItems).hasStockChanged;
}
