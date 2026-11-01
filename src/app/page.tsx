"use client";

import React, { useState, useEffect, useCallback, useRef, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useSession } from "@/components/providers";
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  AlertCircle,
  FileSpreadsheet,
  RotateCcw,
} from "lucide-react";

import {
  getTodayISODate,
  isValidISODate,
  formatDateDisplay,
  shiftISODate,
} from "@/lib/date";
import { SEED_BRANDS } from "@/lib/constants";
import {
  GridRowState,
  computeGridRow,
  computeGridSummary,
} from "@/lib/grid-state";
import { parseSafe, roundCurrency } from "@/lib/math";
import {
  SheetDraft,
  getDraftFromStorage,
  saveDraftToStorage,
  clearDraftFromStorage,
  isDraftDifferentFromServer,
} from "@/lib/draft-storage";
import { SheetGrid } from "@/components/sheet-grid";
import { SummaryBar } from "@/components/summary-bar";
import { InvoiceUploader } from "@/components/invoice-uploader";

interface ServerSheetItem {
  id?: string;
  brandId: string;
  brandName: string;
  size: string;
  obStock: number;
  received: number;
  totalStock: number;
  cbStock: number;
  sales: number;
  rate: number;
  amount: number;
  displayOrder?: number;
}

interface ServerDailySheet {
  id: string;
  shopId: string;
  sheetDate: string;
  status: string;
  version: number;
  expenses: number;
  totalSales: number;
  netCounterCash: number;
  items: ServerSheetItem[];
}

function DailySheetContent() {
  const { data: session, status: authStatus } = useSession();
  const searchParams = useSearchParams();
  const urlDate = searchParams?.get("date");
  const highlightBrand = searchParams?.has("highlightBrand")
    ? (searchParams.get("highlightBrand") ?? undefined)
    : undefined;
  const highlightSize = searchParams?.has("highlightSize")
    ? (searchParams.get("highlightSize") ?? "")
    : undefined;
  const highlightRow = searchParams?.has("highlightRow")
    ? (searchParams.get("highlightRow") ?? undefined)
    : undefined;

  const shopId = (session?.user as any)?.shopId || "demo-shop";
  const shopName = (session?.user as any)?.shopName || "Retail Counter Ledger";

  // Date selection state (default: url query param date or today's date in Asia/Kolkata timezone)
  const [sheetDate, setSheetDate] = useState<string>(() => {
    if (urlDate && isValidISODate(urlDate)) {
      return urlDate;
    }
    return getTodayISODate();
  });

  // Sync if URL query param date changes dynamically
  useEffect(() => {
    if (urlDate && isValidISODate(urlDate) && urlDate !== sheetDate) {
      setSheetDate(urlDate);
    }
  }, [urlDate, sheetDate]);

  // Sheet data & grid state
  const [serverSheet, setServerSheet] = useState<ServerDailySheet | null>(null);
  const [rows, setRows] = useState<GridRowState[]>([]);
  const [expenses, setExpenses] = useState<string | number>(0);
  const [sheetVersion, setSheetVersion] = useState<number>(1);
  const [sheetStatus, setSheetStatus] = useState<string>("DRAFT");

  // Loading & network state
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [saveSuccess, setSaveSuccess] = useState<boolean>(false);

  // Draft & concurrency alert state
  const [draftAlertVisible, setDraftAlertVisible] = useState<boolean>(false);
  const [concurrencyError, setConcurrencyError] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Debounced auto-save timer ref
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isInitialLoadRef = useRef<boolean>(true);
  const lastFetchedDateRef = useRef<string | null>(null);
  const dateInputRef = useRef<HTMLInputElement | null>(null);

  const openDatePicker = useCallback(() => {
    const input = dateInputRef.current;
    if (!input) return;
    if (typeof (input as any).showPicker === "function") {
      try {
        (input as any).showPicker();
        return;
      } catch {
        // Fallback if showPicker throws
      }
    }
    input.focus();
    input.click();
  }, []);

  // Clean up any stale demo-shop or hardcoded 250 rate drafts from localStorage on mount
  useEffect(() => {
    if (typeof window === "undefined" || !window.localStorage) return;
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const key = window.localStorage.key(i);
        if (!key || !key.startsWith("wineshop_draft_")) continue;
        if (key.includes("demo-shop")) {
          keysToRemove.push(key);
          continue;
        }
        const raw = window.localStorage.getItem(key);
        if (raw && raw.includes('"rate":250')) {
          keysToRemove.push(key);
        }
      }
      for (const k of keysToRemove) {
        window.localStorage.removeItem(k);
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  /**
   * Generates a baseline fallback demo sheet if offline or before onboarding
   */
  const createFallbackDemoSheet = useCallback(
    (date: string): ServerDailySheet => {
      let counter = 1;
      const demoItems: ServerSheetItem[] = [];
      for (const b of SEED_BRANDS) {
        for (const size of b.sizes) {
          demoItems.push({
            id: `demo-item-${counter}`,
            brandId: `brand-${counter}`,
            brandName: b.brand,
            size,
            obStock: 0,
            received: 0,
            totalStock: 0,
            cbStock: 0,
            sales: 0,
            rate: 0,
            amount: 0,
            displayOrder: counter++,
          });
        }
      }
      return {
        id: `demo-sheet-${date}`,
        shopId: "demo-shop",
        sheetDate: date,
        status: "DRAFT",
        version: 1,
        expenses: 0,
        totalSales: 0,
        netCounterCash: 0,
        items: demoItems,
      };
    },
    []
  );

  /**
   * Initializes grid rows from a sheet payload
   */
  const initializeGridState = useCallback(
    (sheet: ServerDailySheet, activeDraft: SheetDraft | null = null) => {
      const itemsToUse = activeDraft ? activeDraft.items : sheet.items;
      const initialExpenses = activeDraft ? activeDraft.expenses : sheet.expenses;

      const computedRows = itemsToUse.map((item) => {
        return computeGridRow({
          id: item.id,
          brandId: item.brandId,
          brandName: item.brandName,
          size: item.size,
          displayOrder: item.displayOrder,
          obStock: item.obStock,
          received: item.received,
          cbStock: item.cbStock,
          rate: item.rate,
        });
      });

      setRows(computedRows);
      setExpenses(initialExpenses);
      setSheetVersion(sheet.version);
      setSheetStatus(sheet.status || "DRAFT");
    },
    []
  );

  const hasOnboardedShop = Boolean((session?.user as any)?.shopId);

  /**
   * Loads or generates the daily sheet for the active date
   */
  const loadSheetForDate = useCallback(
    async (targetDate: string) => {
      if (!isValidISODate(targetDate)) return;

      setLoading(true);
      setConcurrencyError(null);
      setErrorMessage(null);
      setSaveSuccess(false);
      setDraftAlertVisible(false);
      isInitialLoadRef.current = true;

      try {
        let fetchedSheet: ServerDailySheet | null = null;

        // Only call server API when authenticated with an onboarded shop
        if (authStatus === "authenticated" && hasOnboardedShop) {
          const res = await fetch("/api/sheets/generate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sheetDate: targetDate }),
          });

          if (res.ok) {
            const data = await res.json();
            if (data?.sheet) {
              fetchedSheet = data.sheet;
            }
          }
        }

        // If API is unauthenticated or not onboarded, use fallback demo sheet
        if (!fetchedSheet) {
          fetchedSheet = createFallbackDemoSheet(targetDate);
        }

        setServerSheet(fetchedSheet);
        const resolvedShopId = fetchedSheet.shopId || shopId;

        // Check for local draft backup in localStorage under wineshop_draft_${shopId}_${sheetDate}
        const existingDraft = getDraftFromStorage(resolvedShopId, targetDate);

        if (
          existingDraft &&
          isDraftDifferentFromServer(existingDraft, fetchedSheet)
        ) {
          // Restore draft and show non-intrusive alert
          initializeGridState(fetchedSheet, existingDraft);
          setDraftAlertVisible(true);
        } else {
          // Load fresh server state
          initializeGridState(fetchedSheet, null);
        }
      } catch {
        // Fallback for offline mode
        const fallback = createFallbackDemoSheet(targetDate);
        setServerSheet(fallback);
        const existingDraft = getDraftFromStorage(shopId, targetDate);
        if (existingDraft) {
          initializeGridState(fallback, existingDraft);
          setDraftAlertVisible(true);
        } else {
          initializeGridState(fallback, null);
        }
      } finally {
        setLoading(false);
        setTimeout(() => {
          isInitialLoadRef.current = false;
        }, 100);
      }
    },
    [authStatus, hasOnboardedShop, createFallbackDemoSheet, initializeGridState, shopId]
  );

  // Deduplicated load sheet effect: fires once per (authStatus, shopId, sheetDate) change
  useEffect(() => {
    if (authStatus === "loading") {
      return;
    }
    const fetchKey = `${authStatus}:${shopId}:${sheetDate}`;
    if (lastFetchedDateRef.current === fetchKey) {
      return;
    }
    lastFetchedDateRef.current = fetchKey;
    loadSheetForDate(sheetDate);
  }, [authStatus, shopId, sheetDate, loadSheetForDate]);

  /**
   * Debounce and auto-save grid edits to browser localStorage under wineshop_draft_${shopId}_${sheetDate}
   */
  useEffect(() => {
    if (isInitialLoadRef.current || loading || rows.length === 0) {
      return;
    }

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      const currentDraft: SheetDraft = {
        sheetId: serverSheet?.id,
        shopId,
        sheetDate,
        version: sheetVersion,
        expenses,
        items: rows.map((r) => ({
          id: r.id,
          brandId: r.brandId,
          brandName: r.brandName,
          size: r.size,
          obStock: r.obStock,
          received: r.received,
          cbStock: r.cbStock,
          rate: r.rate,
          displayOrder: r.displayOrder,
        })),
        updatedAt: Date.now(),
      };

      // Only persist draft to localStorage if there are actual unsaved differences from server sheet
      if (serverSheet && isDraftDifferentFromServer(currentDraft, serverSheet)) {
        saveDraftToStorage(shopId, sheetDate, currentDraft);
      } else if (serverSheet && !isDraftDifferentFromServer(currentDraft, serverSheet)) {
        // Clear redundant draft if edits were reverted or match server state
        clearDraftFromStorage(shopId, sheetDate);
      }
    }, 400);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [rows, expenses, sheetDate, shopId, sheetVersion, serverSheet, loading]);

  /**
   * Cell edit handler for reactive line-item recalculation
   */
  const handleCellChange = useCallback(
    (
      rowIdentifier: string,
      field: "obStock" | "received" | "cbStock" | "rate",
      value: string
    ) => {
      setRows((prevRows) => {
        return prevRows.map((row) => {
          const isTarget =
            (row.brandId && row.brandId === rowIdentifier) ||
            (row.id && row.id === rowIdentifier);
          if (!isTarget) return row;

          const updatedInput = {
            id: row.id,
            brandId: row.brandId,
            brandName: row.brandName,
            size: row.size,
            displayOrder: row.displayOrder,
            obStock: field === "obStock" ? value : row.obStock,
            received: field === "received" ? value : row.received,
            cbStock: field === "cbStock" ? value : row.cbStock,
            rate: field === "rate" ? value : row.rate,
          };

          return computeGridRow(updatedInput);
        });
      });
      setSaveSuccess(false);
      setConcurrencyError(null);
    },
    []
  );

  /**
   * Daily expenses change handler
   */
  const handleExpensesChange = useCallback((value: string) => {
    setExpenses(value);
    setSaveSuccess(false);
  }, []);

  /**
   * Discards local draft and reverts to server sheet state
   */
  const handleDiscardDraft = useCallback(() => {
    clearDraftFromStorage(shopId, sheetDate);
    setDraftAlertVisible(false);
    if (serverSheet) {
      initializeGridState(serverSheet, null);
    }
  }, [shopId, sheetDate, serverSheet, initializeGridState]);

  /**
   * Keeps current restored draft and dismisses alert banner
   */
  const handleKeepDraft = useCallback(() => {
    setDraftAlertVisible(false);
  }, []);

  /**
   * Saves the daily sheet to server
   */
  const handleSaveSheet = async () => {
    if (!serverSheet) return;

    // Defense: verify physical bounds and expenses before network dispatch
    const currentSummary = computeGridSummary(rows, expenses);
    if (!currentSummary.canSave) return;

    setSaving(true);
    setConcurrencyError(null);
    setErrorMessage(null);
    setSaveSuccess(false);

    try {
      const payload = {
        version: sheetVersion,
        status: "FINALIZED",
        expenses: roundCurrency(parseSafe(expenses)),
        items: rows.map((r) => ({
          id: r.id,
          brandId: r.brandId,
          brandName: r.brandName,
          size: r.size,
          obStock: parseSafe(r.obStock),
          received: parseSafe(r.received),
          cbStock: parseSafe(r.cbStock),
          rate: roundCurrency(parseSafe(r.rate)),
        })),
      };

      const res = await fetch(`/api/sheets/${serverSheet.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (res.status === 409) {
        setConcurrencyError(
          "This sheet was modified on another device. Please refresh to load the latest data before saving."
        );
        setSaving(false);
        return;
      }

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        setErrorMessage(
          errorData.error || `Failed to save sheet (status: ${res.status}).`
        );
        setSaving(false);
        return;
      }

      const data = await res.json();
      if (data?.sheet) {
        setServerSheet(data.sheet);
        setSheetVersion(data.sheet.version);
        setSheetStatus(data.sheet.status || "FINALIZED");
      }

      // Clear local draft for that date upon successful persistence
      clearDraftFromStorage(shopId, sheetDate);
      setDraftAlertVisible(false);
      setSaveSuccess(true);

      // Dispatch custom events to update Navbar error badge reactively
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("sheet-saved"));
        window.dispatchEvent(new CustomEvent("errors-updated"));
      }

      setTimeout(() => {
        setSaveSuccess(false);
      }, 4000);
    } catch (err: any) {
      setErrorMessage(err.message || "Network error while saving daily sheet.");
    } finally {
      setSaving(false);
    }
  };

  // Reconciled summary calculations
  const summary = computeGridSummary(rows, expenses);

  return (
    <div className="space-y-4 pb-12">
      {/* Top Ledger Operational Control Bar */}
      <div className="bg-stone-900 border border-stone-800 rounded-xl p-4 sm:p-5 shadow-sm space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-950/60 border border-amber-800/80 text-amber-400">
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Physical Register Ledger
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono uppercase tracking-wider ${
                  sheetStatus === "FINALIZED"
                    ? "bg-emerald-950 text-emerald-400 border border-emerald-800"
                    : "bg-stone-800 text-stone-300 border border-stone-700"
                }`}
              >
                {sheetStatus}
              </span>
              <span className="text-[11px] text-stone-500 font-mono">
                v{sheetVersion}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-stone-100 tracking-tight flex items-center gap-2">
              <span>{shopName}</span>
              <span className="text-stone-600 font-normal">/</span>
              <span className="text-amber-500 text-lg sm:text-xl font-bold font-mono">
                {formatDateDisplay(sheetDate)}
              </span>
            </h1>
          </div>

          {/* Date Controls & Refresh */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center bg-stone-950 border border-stone-800 rounded-lg p-1">
              <button
                type="button"
                onClick={() => setSheetDate((curr) => shiftISODate(curr, -1))}
                title="Previous Day"
                className="p-1.5 hover:bg-stone-800 text-stone-300 rounded transition"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <div
                onClick={openDatePicker}
                title="Click to select date from calendar"
                className="flex items-center gap-1 px-2 cursor-pointer hover:bg-stone-900 rounded py-0.5 transition"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openDatePicker();
                  }}
                  aria-label="Open Date Picker"
                  className="p-0.5 text-stone-400 hover:text-amber-400 transition cursor-pointer"
                >
                  <Calendar className="w-3.5 h-3.5" />
                </button>
                <input
                  ref={dateInputRef}
                  type="date"
                  value={sheetDate}
                  onClick={(e) => {
                    e.stopPropagation();
                    openDatePicker();
                  }}
                  onChange={(e) => {
                    if (e.target.value) setSheetDate(e.target.value);
                  }}
                  aria-label="Sheet Date"
                  className="bg-transparent text-xs text-stone-200 font-mono focus:outline-none cursor-pointer"
                />
              </div>

              <button
                type="button"
                onClick={() => setSheetDate((curr) => shiftISODate(curr, 1))}
                title="Next Day"
                className="p-1.5 hover:bg-stone-800 text-stone-300 rounded transition"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setSheetDate(getTodayISODate())}
              className="px-3 py-1.5 bg-stone-800 hover:bg-stone-700 text-stone-300 border border-stone-700 rounded-lg text-xs font-semibold transition"
            >
              Today
            </button>

            <button
              type="button"
              onClick={() => loadSheetForDate(sheetDate)}
              disabled={loading}
              title="Reload Sheet"
              className="p-2 bg-stone-800 hover:bg-stone-700 text-stone-300 border border-stone-700 rounded-lg text-xs font-semibold transition disabled:opacity-50"
            >
              <RefreshCw
                className={`w-4 h-4 ${loading ? "animate-spin text-amber-500" : ""}`}
              />
            </button>
          </div>
        </div>

        {/* 1. Restored Local Draft Non-Intrusive Alert */}
        {draftAlertVisible && (
          <div className="bg-amber-950/50 border border-amber-800/80 rounded-lg p-3 text-xs text-amber-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-fadeIn">
            <div className="flex items-center gap-2">
              <RotateCcw className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="font-medium">
                Restored unsaved draft from local session. Click Save to persist.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleKeepDraft}
                className="px-2.5 py-1 bg-amber-600 hover:bg-amber-500 text-white rounded font-semibold text-xs transition shadow-sm"
              >
                Keep Draft
              </button>
              <button
                type="button"
                onClick={handleDiscardDraft}
                className="px-2.5 py-1 bg-stone-800 hover:bg-stone-700 text-stone-300 border border-stone-700 rounded font-semibold text-xs transition"
              >
                Discard Draft
              </button>
            </div>
          </div>
        )}

        {/* 2. Optimistic Concurrency Conflict Warning Banner (HTTP 409) */}
        {concurrencyError && (
          <div className="bg-red-950/70 border border-red-800 rounded-lg p-3.5 text-xs text-red-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-red-400 shrink-0" />
              <span className="font-semibold text-stone-100">
                {concurrencyError}
              </span>
            </div>
            <button
              type="button"
              onClick={() => loadSheetForDate(sheetDate)}
              className="px-3 py-1.5 bg-red-800 hover:bg-red-700 text-white rounded-md font-bold text-xs transition shrink-0"
            >
              Refresh Sheet Now
            </button>
          </div>
        )}

        {/* Generic Error Feedback */}
        {errorMessage && (
          <div className="bg-red-950/60 border border-red-800/80 rounded-lg p-3 text-xs text-red-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {/* Success Confirmation Toast Banner */}
        {saveSuccess && (
          <div className="bg-emerald-950/60 border border-emerald-800/80 rounded-lg p-3 text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="font-semibold">
              Daily sheet saved successfully and forward cascades updated.
            </span>
          </div>
        )}
      </div>

      {/* Spreadsheet Grid */}
      {loading ? (
        <div className="bg-stone-900 border border-stone-800 rounded-xl p-16 text-center space-y-3">
          <RefreshCw className="w-8 h-8 text-amber-500 animate-spin mx-auto" />
          <p className="text-sm font-semibold text-stone-300">
            Loading Register for {formatDateDisplay(sheetDate)}...
          </p>
        </div>
      ) : (
        <>
          <SheetGrid
            rows={rows}
            onCellChange={handleCellChange}
            readOnly={saving}
            highlightBrand={highlightBrand}
            highlightSize={highlightSize}
            highlightRow={highlightRow}
          />

          {/* Depot Delivery Challans (PDF Ingestion & Deduplication) */}
          {serverSheet?.id && (
            <InvoiceUploader
              sheetId={serverSheet.id}
              sheetDate={sheetDate}
              readOnly={saving}
            />
          )}
        </>
      )}

      {/* Reconciled Bottom Summary Bar */}
      <SummaryBar
        summary={summary}
        onExpensesChange={handleExpensesChange}
        onSaveSheet={handleSaveSheet}
        isSaving={saving}
        saveSuccess={saveSuccess}
        readOnly={saving || loading}
      />
    </div>
  );
}

export default function DailySheetPage() {
  return (
    <Suspense
      fallback={
        <div className="bg-stone-900 border border-stone-800 rounded-xl p-16 text-center space-y-3">
          <RefreshCw className="w-8 h-8 text-amber-500 animate-spin mx-auto" />
          <p className="text-sm font-semibold text-stone-300">
            Loading Daily Sheet Ledger...
          </p>
        </div>
      }
    >
      <DailySheetContent />
    </Suspense>
  );
}
