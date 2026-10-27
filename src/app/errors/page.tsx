"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  ShieldAlert,
  AlertTriangle,
  RefreshCw,
  ExternalLink,
  CheckCircle,
  FileSpreadsheet,
} from "lucide-react";
import { formatDateDisplay } from "@/lib/date";
import { buildErrorDeepLink } from "@/lib/grid-state";

interface SystemErrorRecord {
  id: string;
  shopId: string;
  sheetId: string;
  sheetDate: string;
  brandName: string;
  size: string;
  description: string;
  isResolved: boolean;
  createdAt: string;
  updatedAt: string;
}

export default function ErrorsDashboardPage() {
  const [errors, setErrors] = useState<SystemErrorRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [statusFilter, setStatusFilter] = useState<"unresolved" | "resolved" | "all">("unresolved");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const fetchErrors = useCallback(async (filter: string = statusFilter) => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await fetch(`/api/errors?status=${filter}`);
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.error || `HTTP error ${res.status}`);
      }
      const data = await res.json();
      setErrors(data?.errors || []);
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to load discrepancy records");
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    fetchErrors(statusFilter);
  }, [statusFilter, fetchErrors]);

  const formatBrandAndSize = (brandName: string, size: string) => {
    const s = size ? size.trim() : "";
    if (!s || s.toUpperCase() === "BEER") {
      return `${brandName} (Beer)`;
    }
    return `${brandName} (${s})`;
  };

  const unresolvedCount = errors.filter((e) => !e.isResolved).length;

  return (
    <div className="space-y-6 py-4">
      {/* Top Header & Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs text-stone-400 hover:text-amber-400 transition mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Daily Sheets</span>
          </Link>
          <h1 className="text-2xl font-bold text-stone-100 flex items-center gap-2.5">
            <ShieldAlert className="w-6 h-6 text-rose-400" />
            <span>Errors &amp; Discrepancies Resolution Dashboard</span>
          </h1>
          <p className="text-xs text-stone-400 mt-1">
            Active physical inventory invariant traps and cascade count conflicts. Correcting counts on the sheet auto-resolves discrepancies.
          </p>
        </div>

        {/* Filter Controls & Refresh */}
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <div className="bg-stone-900 border border-stone-800 rounded-lg p-1 flex items-center gap-1">
            <button
              type="button"
              onClick={() => setStatusFilter("unresolved")}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                statusFilter === "unresolved"
                  ? "bg-rose-950 text-rose-300 border border-rose-800/80 shadow-sm"
                  : "text-stone-400 hover:text-stone-200"
              }`}
            >
              Unresolved {statusFilter === "unresolved" && !loading ? `(${errors.length})` : ""}
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter("resolved")}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                statusFilter === "resolved"
                  ? "bg-emerald-950 text-emerald-300 border border-emerald-800/80 shadow-sm"
                  : "text-stone-400 hover:text-stone-200"
              }`}
            >
              Resolved
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter("all")}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition ${
                statusFilter === "all"
                  ? "bg-amber-950 text-amber-300 border border-amber-800/80 shadow-sm"
                  : "text-stone-400 hover:text-stone-200"
              }`}
            >
              All
            </button>
          </div>

          <button
            type="button"
            onClick={() => fetchErrors(statusFilter)}
            disabled={loading}
            title="Refresh List"
            className="p-2 bg-stone-900 hover:bg-stone-800 text-stone-300 border border-stone-800 rounded-lg text-xs font-semibold transition disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin text-amber-500" : ""}`} />
          </button>
        </div>
      </div>

      {/* Network Error Alert */}
      {errorMessage && (
        <div className="bg-red-950/60 border border-red-800/80 rounded-lg p-3 text-xs text-red-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Content Area */}
      {loading ? (
        <div className="bg-stone-900 border border-stone-800 rounded-xl p-16 text-center space-y-3">
          <RefreshCw className="w-8 h-8 text-amber-500 animate-spin mx-auto" />
          <p className="text-sm font-semibold text-stone-300">
            Scanning for inventory discrepancies...
          </p>
        </div>
      ) : errors.length === 0 ? (
        /* Empty State */
        <div className="bg-stone-900 border border-stone-800 rounded-xl p-12 text-center space-y-4 shadow-sm">
          <div className="w-12 h-12 rounded-full bg-emerald-950/60 border border-emerald-800/80 text-emerald-400 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-stone-200">
              {statusFilter === "resolved"
                ? "No resolved discrepancy history found."
                : "No active inventory discrepancies. All historical sheets maintain physical invariants."}
            </h2>
            <p className="text-xs text-stone-400 max-w-md mx-auto">
              {statusFilter === "resolved"
                ? "No historical discrepancies have been resolved yet."
                : "All historical sheet cascades and physical inventory counts (0 ≤ C.B. ≤ Total) are currently verified and satisfied."}
            </p>
          </div>
          <div className="pt-2">
            <Link
              href="/"
              className="inline-flex items-center gap-2 bg-stone-800 hover:bg-stone-700 text-stone-300 border border-stone-700 px-4 py-2 rounded-lg text-xs font-semibold transition"
            >
              <FileSpreadsheet className="w-4 h-4 text-amber-400" />
              <span>Return to Daily Sheets</span>
            </Link>
          </div>
        </div>
      ) : (
        /* Discrepancies High-Contrast Table */
        <div className="bg-stone-900 border border-stone-800 rounded-xl shadow-md overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs select-none">
              <thead>
                <tr className="bg-stone-950/90 border-b border-stone-800 text-stone-400 uppercase tracking-wider text-[11px] font-mono">
                  <th className="py-3 px-4 font-semibold text-stone-300 w-36">
                    Date of Anomaly
                  </th>
                  <th className="py-3 px-4 font-semibold text-stone-300 w-48">
                    Brand &amp; Size
                  </th>
                  <th className="py-3 px-4 font-semibold text-stone-300">
                    Error Description
                  </th>
                  <th className="py-3 px-3 font-semibold text-center w-28">
                    Status
                  </th>
                  <th className="py-3 px-4 font-semibold text-right w-36">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-800/80">
                {errors.map((err) => {
                  const targetDeepLink = buildErrorDeepLink(err);

                  return (
                    <tr
                      key={err.id}
                      className={`hover:bg-stone-800/40 transition-colors ${
                        !err.isResolved ? "bg-rose-950/10" : ""
                      }`}
                    >
                      {/* 1. Date of Anomaly */}
                      <td className="py-3.5 px-4 font-mono font-bold text-amber-400">
                        {formatDateDisplay(err.sheetDate)}
                      </td>

                      {/* 2. Brand & Size */}
                      <td className="py-3.5 px-4 font-semibold text-stone-100">
                        <div className="flex items-center gap-1.5">
                          <span>{formatBrandAndSize(err.brandName, err.size)}</span>
                        </div>
                      </td>

                      {/* 3. Error Description */}
                      <td className="py-3.5 px-4 text-stone-300 font-sans leading-relaxed">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                          <span>{err.description}</span>
                        </div>
                      </td>

                      {/* 4. Status Badge */}
                      <td className="py-3.5 px-3 text-center">
                        {err.isResolved ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-950/80 text-emerald-400 border border-emerald-800">
                            <CheckCircle className="w-3 h-3" /> Resolved
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-rose-950/80 text-rose-400 border border-rose-800 animate-pulse">
                            <AlertTriangle className="w-3 h-3" /> Unresolved
                          </span>
                        )}
                      </td>

                      {/* 5. Action Button: Open Sheet */}
                      <td className="py-3.5 px-4 text-right">
                        <Link
                          href={targetDeepLink}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white rounded-lg text-xs font-bold transition shadow-sm hover:shadow"
                        >
                          <span>Open Sheet</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
