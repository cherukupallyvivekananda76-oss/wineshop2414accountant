// ==========================================
// Grid Reactive State Engine: Line Item & Summary Computation
// Wine Shop Retail Ledger System - Milestone 6
// ==========================================

import {
  parseSafe,
  roundCurrency,
  isNegativeInput,
  CLOSING_STOCK_TOOLTIP,
} from "./math.ts";

export interface GridRowInput {
  id?: string;
  brandId: string;
  brandName: string;
  size: string;
  displayOrder?: number;
  obStock?: number | string;
  received?: number | string;
  cbStock?: number | string;
  rate?: number | string;
}

export interface GridRowState {
  id?: string;
  brandId: string;
  brandName: string;
  size: string;
  displayOrder?: number;
  obStock: number | string;
  received: number | string;
  totalStock: number;
  cbStock: number | string;
  sales: number;
  rate: number | string;
  amount: number;
  isValid: boolean;
  error: string | null;
  errorCode: string | null;
  tooltip: string | null;
}

export interface GridSummaryState {
  totalSales: number;
  expenses: number | string;
  netCounterCash: number;
  totalQuantitySold: number;
  invalidRowCount: number;
  isExpensesNegative: boolean;
  canSave: boolean;
}

/**
 * Checks if a closing stock value meets the physical bound invariant: 0 <= C.B. <= Total.
 */
export function isPhysicalBoundValid(cbStock: unknown, totalStock: number): boolean {
  if (cbStock === null || cbStock === undefined || cbStock === "") {
    return true; // Blank or unentered counts treated as 0, which is valid if Total >= 0
  }
  if (typeof cbStock === "string") {
    const trimmed = cbStock.trim();
    if (trimmed === "" || trimmed === "-" || trimmed === "—" || trimmed === "–") {
      return true;
    }
    const num = Number(trimmed);
    if (isNaN(num) || !isFinite(num) || num < 0) {
      return false;
    }
    return num <= totalStock;
  }
  if (typeof cbStock === "number") {
    if (isNaN(cbStock) || !isFinite(cbStock) || cbStock < 0) {
      return false;
    }
    return cbStock <= totalStock;
  }
  return false;
}

/**
 * Computes a single row's reactive values and physical bound validation.
 * Invariant Rule: If C.B. < 0 or C.B. > Total:
 * - isValid = false
 * - tooltip = "Closing stock must be between 0 and Total available stock"
 * - Sales = 0
 * - Amount = 0
 */
export function computeGridRow(input: GridRowInput): GridRowState {
  const obSafe = parseSafe(input.obStock);
  const receivedSafe = parseSafe(input.received);
  const totalStock = obSafe + receivedSafe;
  const rateSafe = roundCurrency(parseSafe(input.rate));

  const cbValue = input.cbStock ?? 0;
  const boundValid = isPhysicalBoundValid(cbValue, totalStock);

  let isValid = true;
  let error: string | null = null;
  let errorCode: string | null = null;
  let tooltip: string | null = null;
  let sales = 0;
  let amount = 0;

  if (!boundValid) {
    isValid = false;
    error = CLOSING_STOCK_TOOLTIP;
    errorCode = isNegativeInput(cbValue)
      ? "NEGATIVE_CLOSING_STOCK"
      : "EXCEEDS_TOTAL_STOCK";
    tooltip = CLOSING_STOCK_TOOLTIP;
    sales = 0;
    amount = 0;
  } else if (isNegativeInput(input.obStock)) {
    isValid = false;
    error = "Opening balance cannot be negative";
    errorCode = "NEGATIVE_OPENING_STOCK";
    tooltip = "Opening balance cannot be negative";
    sales = 0;
    amount = 0;
  } else if (isNegativeInput(input.received)) {
    isValid = false;
    error = "Received stock cannot be negative";
    errorCode = "NEGATIVE_RECEIVED_STOCK";
    tooltip = "Received stock cannot be negative";
    sales = 0;
    amount = 0;
  } else if (isNegativeInput(input.rate)) {
    isValid = false;
    error = "Rate cannot be negative";
    errorCode = "NEGATIVE_RATE";
    tooltip = "Rate cannot be negative";
    sales = 0;
    amount = 0;
  } else {
    const cbSafe = parseSafe(cbValue);
    sales = Math.max(0, totalStock - cbSafe);
    amount = roundCurrency(sales * rateSafe);
  }

  return {
    id: input.id,
    brandId: input.brandId,
    brandName: input.brandName,
    size: input.size,
    displayOrder: input.displayOrder,
    obStock: input.obStock ?? 0,
    received: input.received ?? 0,
    totalStock,
    cbStock: input.cbStock ?? 0,
    sales,
    rate: input.rate ?? 0,
    amount,
    isValid,
    error,
    errorCode,
    tooltip,
  };
}

/**
 * Reconciles grand total sales, daily expenses, and net counter cash left.
 * Net Counter Cash Left = Total Sales Amount - Daily Expenses
 * Disable Save Sheet if any row has invalid bounds or if expenses is negative.
 */
export function computeGridSummary(
  rows: GridRowState[],
  rawExpenses: unknown
): GridSummaryState {
  let sumPaise = 0;
  let totalQuantitySold = 0;
  let invalidRowCount = 0;

  for (const row of rows) {
    if (!row.isValid) {
      invalidRowCount++;
    }
    const amt = row.isValid ? roundCurrency(row.amount) : 0;
    sumPaise += Math.round(amt * 100);
    totalQuantitySold += row.isValid ? parseSafe(row.sales) : 0;
  }

  const totalSales = roundCurrency(sumPaise / 100);
  const isExpNeg = isNegativeInput(rawExpenses);
  const expenses = roundCurrency(parseSafe(rawExpenses));
  const netCounterCash = roundCurrency(totalSales - expenses);

  const canSave = invalidRowCount === 0 && !isExpNeg;

  return {
    totalSales,
    expenses: rawExpenses !== undefined && rawExpenses !== null ? (rawExpenses as number | string) : 0,
    netCounterCash,
    totalQuantitySold,
    invalidRowCount,
    isExpensesNegative: isExpNeg,
    canSave,
  };
}

/**
 * Formats size code for tabular display matching physical register layout:
 * "Q", "P", "N", "D", "L", or clean blank cell for Beer.
 */
export function formatSizeDisplay(size: string): string {
  if (!size) return "";
  const upper = size.trim().toUpperCase();
  if (upper === "BEER" || upper === "") {
    return "";
  }
  return upper;
}

/**
 * Resolves whether a grid row matches deep-link query parameters.
 */
export function isDeepLinkRowMatch(
  row: { brandName: string; size?: string; brandId?: string; id?: string },
  target: {
    highlightBrand?: string | null;
    highlightSize?: string | null;
    highlightRow?: string | null;
  }
): boolean {
  if (!target) return false;

  // Direct ID matching
  if (target.highlightRow) {
    if (row.id && row.id === target.highlightRow) return true;
    if (row.brandId && row.brandId === target.highlightRow) return true;
  }

  // Brand Name & Size matching
  if (target.highlightBrand) {
    const normRowBrand = (row.brandName || "").trim().toLowerCase();
    const normTargetBrand = target.highlightBrand.trim().toLowerCase();

    if (normRowBrand === normTargetBrand) {
      if (target.highlightSize !== undefined && target.highlightSize !== null) {
        const normRowSize = (row.size || "").trim().toUpperCase();
        const normTargetSize = target.highlightSize.trim().toUpperCase();

        const isRowBeer = normRowSize === "" || normRowSize === "BEER";
        const isTargetBeer = normTargetSize === "" || normTargetSize === "BEER";

        if (isRowBeer && isTargetBeer) return true;
        return normRowSize === normTargetSize;
      }
      return true;
    }
  }

  return false;
}

/**
 * Builds the deep-link URL to navigate to the target sheet and highlight row.
 */
export function buildErrorDeepLink(error: {
  sheetDate: string;
  brandName?: string;
  size?: string;
  id?: string;
}): string {
  const params = new URLSearchParams();
  params.set("date", error.sheetDate);
  if (error.brandName) {
    params.set("highlightBrand", error.brandName);
  }
  if (error.size !== undefined && error.size !== null) {
    params.set("highlightSize", error.size);
  }
  return `/?${params.toString()}`;
}

