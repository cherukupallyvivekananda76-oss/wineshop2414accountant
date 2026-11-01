"use client";

import React from "react";
import {
  Wallet,
  Coins,
  TrendingDown,
  Save,
  Loader2,
  AlertTriangle,
  CheckCircle2,
} from "lucide-react";
import { GridSummaryState } from "@/lib/grid-state";
import { stripLeadingZeros } from "@/components/sheet-grid";

export interface SummaryBarProps {
  summary: GridSummaryState;
  onExpensesChange: (value: string) => void;
  onSaveSheet: () => void;
  isSaving: boolean;
  saveSuccess?: boolean;
  readOnly?: boolean;
}

export function SummaryBar({
  summary,
  onExpensesChange,
  onSaveSheet,
  isSaving,
  saveSuccess = false,
  readOnly = false,
}: SummaryBarProps) {
  const {
    totalSales,
    expenses,
    netCounterCash,
    totalQuantitySold,
    invalidRowCount,
    isExpensesNegative,
    canSave,
  } = summary;

  return (
    <div className="sticky bottom-0 z-40 bg-stone-900/95 backdrop-blur border-t-2 border-stone-800 shadow-2xl p-4 rounded-t-xl mt-6">
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
        {/* Metric Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
          {/* TOTAL SALES AMOUNT */}
          <div className="bg-stone-950/80 border border-stone-800/80 rounded-lg p-3 flex items-center justify-between">
            <div className="space-y-0.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-400 flex items-center gap-1.5">
                <Coins className="w-3.5 h-3.5 text-amber-400" />
                TOTAL SALES AMOUNT
              </span>
              <p className="text-lg font-bold font-mono text-amber-400">
                ₹{totalSales.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
            <div className="text-right">
              <span className="text-[10px] text-stone-500 font-mono">
                {totalQuantitySold} bottles sold
              </span>
            </div>
          </div>

          {/* DAILY EXPENSES */}
          <div className="bg-stone-950/80 border border-stone-800/80 rounded-lg p-3 flex items-center justify-between">
            <div className="space-y-0.5 flex-1 pr-3">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-stone-400 flex items-center gap-1.5">
                <TrendingDown className="w-3.5 h-3.5 text-rose-400" />
                DAILY EXPENSES
              </span>
              <div className="flex items-center gap-1 font-mono">
                <span className="text-stone-400 font-bold">₹</span>
                <input
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={readOnly}
                  value={expenses}
                  onFocus={(e) => e.currentTarget.select()}
                  onClick={(e) => {
                    const input = e.currentTarget;
                    if (input.value === "0") {
                      input.select();
                    } else if (input.selectionStart === 0 && input.selectionEnd === 0) {
                      const len = input.value.length;
                      input.setSelectionRange(len, len);
                    }
                  }}
                  onChange={(e) => onExpensesChange(stripLeadingZeros(e.target.value))}
                  placeholder="0.00"
                  aria-label="Daily Expenses"
                  className={`w-full bg-transparent border-b text-lg font-mono focus:outline-none transition py-0.5 font-bold ${
                    isExpensesNegative
                      ? "border-red-500 text-red-300"
                      : "border-stone-700 focus:border-amber-500 text-stone-100"
                  }`}
                />
              </div>
              {isExpensesNegative && (
                <p className="text-[10px] text-red-400 font-sans mt-0.5">
                  Daily expenses must be ≥ 0
                </p>
              )}
            </div>
          </div>

          {/* NET COUNTER CASH LEFT */}
          <div
            className={`rounded-lg p-3 flex items-center justify-between border ${
              netCounterCash < 0
                ? "bg-rose-950/30 border-rose-800/80 text-rose-300"
                : "bg-emerald-950/30 border-emerald-800/80 text-emerald-300"
            }`}
          >
            <div className="space-y-0.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider flex items-center gap-1.5">
                <Wallet className="w-3.5 h-3.5" />
                NET COUNTER CASH LEFT
              </span>
              <p className="text-lg font-bold font-mono">
                ₹{netCounterCash.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
            <div className="text-right text-[10px] font-mono opacity-80">
              = Sales - Exp
            </div>
          </div>
        </div>

        {/* Action Controls & Error Indicators */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-3">
          {invalidRowCount > 0 && (
            <div className="flex items-center gap-2 px-3 py-2 bg-red-950/60 border border-red-800 text-red-300 rounded-lg text-xs font-semibold">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
              <span>
                {invalidRowCount} row{invalidRowCount > 1 ? "s have" : " has"} invalid counts
              </span>
            </div>
          )}

          {isExpensesNegative && (
            <div className="flex items-center gap-2 px-3 py-2 bg-red-950/60 border border-red-800 text-red-300 rounded-lg text-xs font-semibold">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
              <span>Daily expenses cannot be negative</span>
            </div>
          )}

          <button
            type="button"
            onClick={onSaveSheet}
            disabled={!canSave || isSaving || readOnly}
            className={`inline-flex items-center justify-center gap-2 px-6 py-3 rounded-lg text-sm font-bold shadow-lg transition select-none ${
              !canSave || readOnly
                ? "bg-stone-800 text-stone-500 cursor-not-allowed border border-stone-700/60"
                : isSaving
                ? "bg-amber-700 text-white cursor-wait"
                : saveSuccess
                ? "bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-900/30"
                : "bg-amber-600 hover:bg-amber-500 active:bg-amber-700 text-white shadow-amber-900/40"
            }`}
          >
            {isSaving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-white" />
                <span>Saving Sheet...</span>
              </>
            ) : saveSuccess ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-white" />
                <span>Saved &amp; Persisted</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>Save Sheet</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
