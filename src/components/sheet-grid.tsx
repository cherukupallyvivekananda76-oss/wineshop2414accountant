"use client";

import React, { useMemo, useState, useRef, useEffect } from "react";
import { AlertCircle, Search, Filter } from "lucide-react";
import {
  GridRowState,
  formatSizeDisplay,
  isDeepLinkRowMatch,
} from "@/lib/grid-state";

export interface SheetGridProps {
  rows: GridRowState[];
  onCellChange: (
    rowBrandId: string,
    field: "obStock" | "received" | "cbStock" | "rate",
    value: string
  ) => void;
  readOnly?: boolean;
  highlightBrand?: string;
  highlightSize?: string;
  highlightRow?: string;
}

export function stripLeadingZeros(val: string): string {
  if (!val) return val;
  return val.replace(/^(-?)0+(?=\d)/, "$1");
}

function handleNumericFocus(e: React.FocusEvent<HTMLInputElement>) {
  e.currentTarget.select();
}

function handleNumericClick(e: React.MouseEvent<HTMLInputElement>) {
  const input = e.currentTarget;
  if (input.value === "0") {
    input.select();
  } else if (input.selectionStart === 0 && input.selectionEnd === 0) {
    const len = input.value.length;
    input.setSelectionRange(len, len);
  }
}

export function SheetGrid({
  rows,
  onCellChange,
  readOnly = false,
  highlightBrand,
  highlightSize,
  highlightRow,
}: SheetGridProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSizeFilter, setSelectedSizeFilter] = useState<string>("ALL");
  const highlightedRowElementRef = useRef<HTMLTableRowElement | null>(null);
  const hasScrolledRef = useRef<boolean>(false);
  const lastTargetKeyRef = useRef<string | null>(null);

  // 2. Derived State & Memoized Computations
  const currentTargetKey =
    highlightBrand || highlightRow
      ? `${highlightBrand || ""}__${highlightSize ?? ""}__${highlightRow || ""}`
      : null;

  const targetRow = useMemo(() => {
    if (!highlightBrand && !highlightRow) return null;
    return rows.find((r) =>
      isDeepLinkRowMatch(r, { highlightBrand, highlightSize, highlightRow })
    );
  }, [rows, highlightBrand, highlightSize, highlightRow]);

  const filteredRows = useMemo(() => {
    return rows.filter((row) => {
      const matchesSearch =
        searchQuery === "" ||
        row.brandName.toLowerCase().includes(searchQuery.toLowerCase());

      if (!matchesSearch) return false;

      if (selectedSizeFilter === "ALL") return true;
      if (selectedSizeFilter === "BEER") {
        return row.size === "" || row.size.toUpperCase() === "BEER";
      }
      return row.size.toUpperCase() === selectedSizeFilter;
    });
  }, [rows, searchQuery, selectedSizeFilter]);

  const sizeFilterOptions = ["ALL", "Q", "P", "N", "D", "L", "BEER"];

  // 3. Side Effects (strictly after all states & memos are initialized)
  // Reset scroll and filter adjustment state when the target changes
  useEffect(() => {
    if (currentTargetKey !== lastTargetKeyRef.current) {
      lastTargetKeyRef.current = currentTargetKey;
      hasScrolledRef.current = false;
    }
  }, [currentTargetKey]);

  // Ensure target row is not hidden by filters upon initial target arrival (without locking user's later interactions)
  useEffect(() => {
    if (currentTargetKey && targetRow && !hasScrolledRef.current) {
      if (selectedSizeFilter !== "ALL") {
        const rowSizeUpper = (targetRow.size || "").trim().toUpperCase();
        const isTargetBeer = rowSizeUpper === "" || rowSizeUpper === "BEER";
        const matchesFilter =
          (selectedSizeFilter === "BEER" && isTargetBeer) ||
          selectedSizeFilter === rowSizeUpper;
        if (!matchesFilter) {
          setSelectedSizeFilter("ALL");
        }
      }
      if (searchQuery) {
        if (!targetRow.brandName.toLowerCase().includes(searchQuery.toLowerCase())) {
          setSearchQuery("");
        }
      }
    }
  }, [currentTargetKey, targetRow, selectedSizeFilter, searchQuery]);

  // Automatically scroll the spreadsheet grid to the target row upon mounting
  useEffect(() => {
    if (targetRow && highlightedRowElementRef.current && !hasScrolledRef.current) {
      hasScrolledRef.current = true;
      if (typeof highlightedRowElementRef.current.scrollIntoView === "function") {
        try {
          highlightedRowElementRef.current.scrollIntoView({
            behavior: "smooth",
            block: "center",
          });
        } catch {
          highlightedRowElementRef.current.scrollIntoView();
        }
      }
    }
  }, [targetRow, filteredRows]);

  return (
    <div className="space-y-3">
      {/* Search & Quick Filters Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-stone-900 border border-stone-800 p-2.5 rounded-lg shadow-sm">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter brands (e.g., Royal Challenge)..."
            className="w-full pl-9 pr-3 py-1.5 bg-stone-950 border border-stone-800 focus:border-amber-500 rounded text-xs text-stone-100 placeholder-stone-500 focus:outline-none transition"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-stone-500 hover:text-stone-300 text-xs"
            >
              ×
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0">
          <span className="text-[11px] text-stone-400 font-medium px-1 flex items-center gap-1">
            <Filter className="w-3 h-3 text-stone-500" /> Size:
          </span>
          {sizeFilterOptions.map((opt) => (
            <button
              key={opt}
              onClick={() => setSelectedSizeFilter(opt)}
              className={`px-2.5 py-1 rounded text-[11px] font-semibold transition ${
                selectedSizeFilter === opt
                  ? "bg-amber-600 text-white shadow-sm"
                  : "bg-stone-800 hover:bg-stone-700 text-stone-300 border border-stone-700/60"
              }`}
            >
              {opt === "" ? "Beer" : opt}
            </button>
          ))}
        </div>
      </div>

      {/* Spreadsheet Tabular Register Grid */}
      <div className="bg-stone-900 border border-stone-800 rounded-lg shadow-md overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs select-none">
            <thead>
              <tr className="bg-stone-950/80 border-b border-stone-800 text-stone-400 uppercase tracking-wider text-[11px] font-mono">
                <th className="py-2.5 px-3 font-semibold text-stone-300 min-w-[200px]">
                  Brand Name
                </th>
                <th className="py-2.5 px-2 font-semibold text-center w-14">
                  Size
                </th>
                <th className="py-2.5 px-2 font-semibold text-right w-20">
                  O.B.
                </th>
                <th className="py-2.5 px-2 font-semibold text-right w-24">
                  Received
                </th>
                <th className="py-2.5 px-2 font-semibold text-right w-20 bg-stone-950/40 text-stone-300">
                  Total
                </th>
                <th className="py-2.5 px-2 font-semibold text-right w-24">
                  C.B.
                </th>
                <th className="py-2.5 px-2 font-semibold text-right w-20 bg-emerald-950/20 text-emerald-400">
                  Sales
                </th>
                <th className="py-2.5 px-2 font-semibold text-right w-24">
                  Rate (₹)
                </th>
                <th className="py-2.5 px-3 font-semibold text-right w-28 bg-amber-950/20 text-amber-400">
                  Amount (₹)
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-800/80 font-mono">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-stone-500">
                    No brands match the selected criteria.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const sizeDisplay = formatSizeDisplay(row.size);
                  const isCbInvalid = !row.isValid;
                  const isHighlighted =
                    Boolean(targetRow) &&
                    isDeepLinkRowMatch(row, { highlightBrand, highlightSize, highlightRow });

                  return (
                    <tr
                      key={row.brandId || row.id}
                      ref={isHighlighted ? highlightedRowElementRef : undefined}
                      className={`transition-colors ${
                        isHighlighted
                          ? "animate-pulse ring-2 ring-red-500 border-2 border-red-500 bg-red-950/40 shadow-lg shadow-red-950/60"
                          : isCbInvalid
                          ? "bg-red-950/20 hover:bg-stone-800/40"
                          : "hover:bg-stone-800/40"
                      }`}
                    >
                      {/* 1. Brand Name (Read-only, bold/high contrast) */}
                      <td className="py-2 px-3 font-bold text-stone-100 font-sans tracking-tight">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span>{row.brandName}</span>
                          {isHighlighted && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-600 text-white uppercase tracking-wider shadow-sm flex items-center gap-1 shrink-0">
                              <AlertCircle className="w-3 h-3" /> Conflicted
                            </span>
                          )}
                          {isCbInvalid && !isHighlighted && (
                            <span
                              title={row.tooltip || "Invalid physical count"}
                              className="text-red-400 inline-flex items-center"
                            >
                              <AlertCircle className="w-3.5 h-3.5" />
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 2. Size (Read-only: "Q", "P", "N", "D", "L", or clean blank cell for Beer) */}
                      <td className="py-2 px-2 text-center font-semibold text-amber-400">
                        {sizeDisplay ? (
                          <span className="inline-block px-1.5 py-0.5 rounded bg-stone-800 text-[10px] border border-stone-700/80">
                            {sizeDisplay}
                          </span>
                        ) : null}
                      </td>

                      {/* 3. O.B. (Editable numeric input, parseSafe) */}
                      <td className="py-1.5 px-1.5 text-right">
                        <input
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          spellCheck={false}
                          disabled={readOnly}
                          value={row.obStock}
                          onFocus={handleNumericFocus}
                          onClick={handleNumericClick}
                          onChange={(e) =>
                            onCellChange(
                              row.brandId || row.id || "",
                              "obStock",
                              stripLeadingZeros(e.target.value)
                            )
                          }
                          aria-label={`${row.brandName} ${row.size} Opening Balance`}
                          className="w-full text-right px-2 py-1 bg-stone-950/80 hover:bg-stone-950 border border-stone-800 focus:border-amber-500 rounded text-stone-100 text-xs focus:outline-none focus:ring-1 focus:ring-amber-500 transition disabled:opacity-50"
                        />
                      </td>

                      {/* 4. Received (Editable numeric input, parseSafe) */}
                      <td className="py-1.5 px-1.5 text-right">
                        <input
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          spellCheck={false}
                          disabled={readOnly}
                          value={row.received}
                          onFocus={handleNumericFocus}
                          onClick={handleNumericClick}
                          onChange={(e) =>
                            onCellChange(
                              row.brandId || row.id || "",
                              "received",
                              stripLeadingZeros(e.target.value)
                            )
                          }
                          aria-label={`${row.brandName} ${row.size} Received Stock`}
                          className="w-full text-right px-2 py-1 bg-stone-950/80 hover:bg-stone-950 border border-stone-800 focus:border-amber-500 rounded text-stone-100 text-xs focus:outline-none focus:ring-1 focus:ring-amber-500 transition disabled:opacity-50"
                        />
                      </td>

                      {/* 5. Total (Locked/Calculated: O.B. + Received) */}
                      <td className="py-2 px-2 text-right font-bold text-stone-300 bg-stone-950/30">
                        {row.totalStock}
                      </td>

                      {/* 6. C.B. (Editable numeric input, parseSafe) with Physical Bound Enforcement */}
                      <td className="py-1.5 px-1.5 text-right relative">
                        <div className="relative group">
                          <input
                            type="text"
                            inputMode="numeric"
                            autoComplete="off"
                            spellCheck={false}
                            disabled={readOnly}
                            value={row.cbStock}
                            onFocus={handleNumericFocus}
                            onClick={handleNumericClick}
                            onChange={(e) =>
                              onCellChange(
                                row.brandId || row.id || "",
                                "cbStock",
                                stripLeadingZeros(e.target.value)
                              )
                            }
                            aria-label={`${row.brandName} ${row.size} Closing Stock`}
                            title={isCbInvalid ? (row.tooltip || "Closing stock must be between 0 and Total available stock") : undefined}
                            className={`w-full text-right px-2 py-1 bg-stone-950/80 rounded text-xs focus:outline-none transition disabled:opacity-50 ${
                              isCbInvalid
                                ? "border border-red-500 ring-2 ring-red-500 bg-red-950/40 text-red-200"
                                : "hover:bg-stone-950 border border-stone-800 focus:border-amber-500 text-stone-100 focus:ring-1 focus:ring-amber-500"
                            }`}
                          />
                          {isCbInvalid && (
                            <div className="mt-1 text-[10px] text-red-400 font-sans text-left leading-tight flex items-start gap-1">
                              <AlertCircle className="w-3 h-3 text-red-400 shrink-0 mt-0.5" />
                              <span>{row.tooltip || "Closing stock must be between 0 and Total available stock"}</span>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* 7. Sales (Locked/Calculated: Total - C.B.) */}
                      <td
                        className={`py-2 px-2 text-right font-bold bg-emerald-950/10 ${
                          isCbInvalid
                            ? "text-stone-500 line-through"
                            : "text-emerald-400"
                        }`}
                      >
                        {row.sales}
                      </td>

                      {/* 8. Rate (Editable numeric input, parseSafe, 2 decimal places) */}
                      <td className="py-1.5 px-1.5 text-right">
                        <input
                          type="text"
                          inputMode="decimal"
                          autoComplete="off"
                          spellCheck={false}
                          disabled={readOnly}
                          value={row.rate}
                          onFocus={handleNumericFocus}
                          onClick={handleNumericClick}
                          onChange={(e) =>
                            onCellChange(
                              row.brandId || row.id || "",
                              "rate",
                              stripLeadingZeros(e.target.value)
                            )
                          }
                          aria-label={`${row.brandName} ${row.size} Rate`}
                          className="w-full text-right px-2 py-1 bg-stone-950/80 hover:bg-stone-950 border border-stone-800 focus:border-amber-500 rounded text-stone-100 text-xs focus:outline-none focus:ring-1 focus:ring-amber-500 transition disabled:opacity-50"
                        />
                      </td>

                      {/* 9. Amount (Locked/Calculated: Sales * Rate, strictly rounded to 2 decimal places) */}
                      <td
                        className={`py-2 px-3 text-right font-bold bg-amber-950/10 ${
                          isCbInvalid
                            ? "text-stone-500 line-through"
                            : "text-amber-400"
                        }`}
                      >
                        ₹{row.amount.toFixed(2)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
