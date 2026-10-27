// ==========================================
// Draft Storage Engine: LocalStorage Persistence & Diffing
// Wine Shop Retail Ledger System - Milestone 6
// ==========================================

import { parseSafe, roundCurrency } from "./math.ts";

export interface SheetDraftItem {
  id?: string;
  brandId: string;
  brandName: string;
  size: string;
  obStock: number | string;
  received: number | string;
  cbStock: number | string;
  rate: number | string;
  displayOrder?: number;
}

export interface SheetDraft {
  sheetId?: string;
  shopId: string;
  sheetDate: string;
  version?: number;
  expenses: number | string;
  items: SheetDraftItem[];
  updatedAt: number;
}

/**
 * Generates the standardized LocalStorage key for client-side drafts.
 * Format: wineshop_draft_${shopId}_${sheetDate}
 */
export function getDraftStorageKey(shopId: string, sheetDate: string): string {
  const safeShopId = shopId || "default_shop";
  const safeDate = sheetDate || "default_date";
  return `wineshop_draft_${safeShopId}_${safeDate}`;
}

/**
 * Serializes a sheet draft to JSON string safely.
 */
export function serializeDraft(draft: SheetDraft): string {
  return JSON.stringify(draft);
}

/**
 * Deserializes a sheet draft from JSON string safely.
 */
export function deserializeDraft(jsonString: string): SheetDraft | null {
  if (!jsonString || typeof jsonString !== "string") {
    return null;
  }
  try {
    const parsed = JSON.parse(jsonString);
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.shopId === "string" &&
      typeof parsed.sheetDate === "string" &&
      Array.isArray(parsed.items)
    ) {
      return parsed as SheetDraft;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Saves a sheet draft into browser LocalStorage (or supplied storage mock).
 */
export function saveDraftToStorage(
  shopId: string,
  sheetDate: string,
  draft: SheetDraft,
  storage?: Storage | null
): boolean {
  try {
    const targetStorage =
      storage !== undefined ? storage : typeof window !== "undefined" ? window.localStorage : null;
    if (!targetStorage) return false;

    const key = getDraftStorageKey(shopId, sheetDate);
    const serialized = serializeDraft(draft);
    targetStorage.setItem(key, serialized);
    return true;
  } catch {
    return false;
  }
}

/**
 * Retrieves a sheet draft from browser LocalStorage.
 */
export function getDraftFromStorage(
  shopId: string,
  sheetDate: string,
  storage?: Storage | null
): SheetDraft | null {
  try {
    const targetStorage =
      storage !== undefined ? storage : typeof window !== "undefined" ? window.localStorage : null;
    if (!targetStorage) return null;

    const key = getDraftStorageKey(shopId, sheetDate);
    const item = targetStorage.getItem(key);
    if (!item) return null;

    return deserializeDraft(item);
  } catch {
    return null;
  }
}

/**
 * Clears the sheet draft from browser LocalStorage upon successful server persistence.
 */
export function clearDraftFromStorage(
  shopId: string,
  sheetDate: string,
  storage?: Storage | null
): boolean {
  try {
    const targetStorage =
      storage !== undefined ? storage : typeof window !== "undefined" ? window.localStorage : null;
    if (!targetStorage) return false;

    const key = getDraftStorageKey(shopId, sheetDate);
    targetStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export interface ServerSheetComparisonTarget {
  id?: string;
  version?: number;
  expenses?: number | string | null;
  items?: Array<{
    id?: string;
    brandId?: string;
    brandName?: string;
    size?: string;
    obStock?: number | string | null;
    received?: number | string | null;
    cbStock?: number | string | null;
    rate?: number | string | null;
  }> | null;
}

function normalizeStockComparisonVal(val: unknown): number | string {
  if (val === null || val === undefined || val === "") return 0;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed === "" || trimmed === "-" || trimmed === "—" || trimmed === "–") return 0;
    const num = Number(trimmed);
    if (!isNaN(num) && isFinite(num)) return num;
    return trimmed;
  }
  if (typeof val === "number" && !isNaN(val) && isFinite(val)) {
    return val;
  }
  return 0;
}

function normalizeMoneyComparisonVal(val: unknown): number | string {
  if (val === null || val === undefined || val === "") return 0;
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (trimmed === "" || trimmed === "-" || trimmed === "—" || trimmed === "–") return 0;
    const num = Number(trimmed);
    if (!isNaN(num) && isFinite(num)) return roundCurrency(num);
    return trimmed;
  }
  if (typeof val === "number" && !isNaN(val) && isFinite(val)) {
    return roundCurrency(val);
  }
  return 0;
}

/**
 * Compares a local draft against the server sheet data to determine if local unsaved edits exist.
 * Returns true if any row's O.B., Received, C.B., Rate, or Daily Expenses differ, or if item counts differ.
 */
export function isDraftDifferentFromServer(
  draft: SheetDraft | null | undefined,
  serverSheet: ServerSheetComparisonTarget | null | undefined
): boolean {
  if (!draft || !Array.isArray(draft.items)) {
    return false;
  }
  if (!serverSheet || !Array.isArray(serverSheet.items)) {
    // If draft exists with items but server has no data, they differ
    return draft.items.length > 0;
  }

  // 1. Compare Items Count
  if (draft.items.length !== serverSheet.items.length) {
    return true;
  }

  // 2. Compare Expenses
  const draftExpenses = normalizeMoneyComparisonVal(draft.expenses);
  const serverExpenses = normalizeMoneyComparisonVal(serverSheet.expenses);
  if (draftExpenses !== serverExpenses) {
    return true;
  }

  // 3. Map server items by brandId, id, and (brandName + size)
  const serverByBrandId = new Map<string, any>();
  const serverById = new Map<string, any>();
  const serverByNameSize = new Map<string, any>();

  for (const sItem of serverSheet.items) {
    if (sItem && typeof sItem === "object") {
      if (sItem.brandId) serverByBrandId.set(sItem.brandId, sItem);
      if (sItem.id) serverById.set(sItem.id, sItem);
      if (sItem.brandName) {
        const nameKey = `${sItem.brandName.trim().toLowerCase()}__${(sItem.size || "").trim().toLowerCase()}`;
        serverByNameSize.set(nameKey, sItem);
      }
    }
  }

  // 4. Check each draft item against matching server item
  for (let i = 0; i < draft.items.length; i++) {
    const dItem = draft.items[i];
    let sItem: any = null;

    if (dItem.brandId && serverByBrandId.has(dItem.brandId)) {
      sItem = serverByBrandId.get(dItem.brandId);
    } else if (dItem.id && serverById.has(dItem.id)) {
      sItem = serverById.get(dItem.id);
    } else if (dItem.brandName) {
      const nameKey = `${dItem.brandName.trim().toLowerCase()}__${(dItem.size || "").trim().toLowerCase()}`;
      if (serverByNameSize.has(nameKey)) {
        sItem = serverByNameSize.get(nameKey);
      }
    }

    if (!sItem && i < serverSheet.items.length) {
      sItem = serverSheet.items[i];
    }

    if (!sItem) {
      // Draft has an item not present in server sheet
      return true;
    }

    const dOb = normalizeStockComparisonVal(dItem.obStock);
    const sOb = normalizeStockComparisonVal(sItem.obStock);
    if (dOb !== sOb) return true;

    const dRec = normalizeStockComparisonVal(dItem.received);
    const sRec = normalizeStockComparisonVal(sItem.received);
    if (dRec !== sRec) return true;

    const dCb = normalizeStockComparisonVal(dItem.cbStock);
    const sCb = normalizeStockComparisonVal(sItem.cbStock);
    if (dCb !== sCb) return true;

    const dRate = normalizeMoneyComparisonVal(dItem.rate);
    const sRate = normalizeMoneyComparisonVal(sItem.rate);
    if (dRate !== sRate) return true;
  }

  return false;
}
