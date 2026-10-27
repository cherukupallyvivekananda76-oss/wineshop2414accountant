"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import {
  ArrowLeft,
  Layers,
  Sparkles,
  Search,
  Plus,
  Store,
  X,
  AlertCircle,
  Loader2,
  CheckCircle2,
  Filter,
} from "lucide-react";
import {
  SEED_BRANDS,
  getDefaultPackMultiplier,
  SIZE_DESCRIPTIONS,
  VALID_SIZE_CODES,
} from "@/lib/constants";

interface BrandItem {
  id?: string;
  name: string;
  size: string;
  packMultiplier: number;
  aliases: string[];
  displayOrder?: number;
}

export default function CatalogPage() {
  const { data: session, status } = useSession();
  const [brands, setBrands] = useState<BrandItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedSizeFilter, setSelectedSizeFilter] = useState<string>("ALL");

  const [tenantShop, setTenantShop] = useState<{ id: string; name: string; area: string } | null>(null);

  // Modal State for "+ Add Brand"
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [brandName, setBrandName] = useState("");
  const [sizeCode, setSizeCode] = useState<string>("Q");
  const [packMultiplier, setPackMultiplier] = useState<number>(12);
  const [aliasesInput, setAliasesInput] = useState("");
  const [addLoading, setAddLoading] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [addSuccess, setAddSuccess] = useState<string | null>(null);

  const shopName = tenantShop?.name || (session?.user as any)?.shopName;
  const shopArea = tenantShop?.area || (session?.user as any)?.shopArea;
  const isAuthenticated = status === "authenticated";

  // Build fallback standard seed items if offline or unauthenticated
  const standardSeedBrands: BrandItem[] = useMemo(() => {
    const list: BrandItem[] = [];
    let counter = 1;
    for (const item of SEED_BRANDS) {
      for (const size of item.sizes) {
        list.push({
          id: `seed-${counter}`,
          name: item.brand,
          size,
          packMultiplier: getDefaultPackMultiplier(size),
          aliases: item.aliases ?? [],
          displayOrder: counter++,
        });
      }
    }
    return list;
  }, []);

  // Fetch tenant brands from API
  const fetchBrands = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/brands");
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.brands)) {
          setBrands(data.brands);
          if (data.shop) {
            setTenantShop(data.shop);
          }
          setLoading(false);
          return;
        }
      }
    } catch {
      // Network or offline fallback
    }

    // Fallback to standard seed items if unauthenticated or offline
    setBrands(standardSeedBrands);
    setLoading(false);
  };

  useEffect(() => {
    fetchBrands();
  }, [status]);

  // Handle size code change with automatic default pack multiplier assignment
  const handleSizeChange = (newSize: string) => {
    setSizeCode(newSize);
    // Automatic default pack multiplier based on selected size code
    const defaultMultiplier = getDefaultPackMultiplier(newSize);
    setPackMultiplier(defaultMultiplier);
  };

  // Handle "+ Add Brand" submit
  const handleAddBrandSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);
    setAddSuccess(null);

    const trimmedName = brandName.trim();
    if (!trimmedName) {
      setAddError("Brand name is required.");
      return;
    }

    if (!packMultiplier || packMultiplier <= 0) {
      setAddError("Pack multiplier must be a positive integer.");
      return;
    }

    const cleanAliases = aliasesInput
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean);

    setAddLoading(true);

    try {
      const res = await fetch("/api/brands", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          size: sizeCode,
          packMultiplier: Number(packMultiplier),
          aliases: cleanAliases,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to create brand SKU.");
      }

      setAddSuccess(`Brand "${trimmedName}" added successfully.`);
      // Insert new brand into current list and re-sort
      setBrands((prev) => {
        const updated = [...prev, data.brand];
        return updated.sort(
          (a, b) =>
            (a.displayOrder ?? 0) - (b.displayOrder ?? 0) ||
            a.name.localeCompare(b.name)
        );
      });

      // Reset form
      setBrandName("");
      setSizeCode("Q");
      setPackMultiplier(12);
      setAliasesInput("");

      setTimeout(() => {
        setIsAddModalOpen(false);
        setAddSuccess(null);
      }, 1200);
    } catch (err: any) {
      setAddError(err.message || "An unexpected error occurred.");
    } finally {
      setAddLoading(false);
    }
  };

  // Filtered brands based on search query and size filter
  const filteredBrands = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return brands.filter((item) => {
      // 1. Size filter
      if (selectedSizeFilter !== "ALL") {
        if (selectedSizeFilter === "BEER" && item.size !== "") return false;
        if (selectedSizeFilter !== "BEER" && item.size !== selectedSizeFilter) return false;
      }

      // 2. Search query filter
      if (!query) return true;

      const nameMatches = item.name.toLowerCase().includes(query);
      const aliasMatches = item.aliases.some((a) => a.toLowerCase().includes(query));

      return nameMatches || aliasMatches;
    });
  }, [brands, searchQuery, selectedSizeFilter]);

  return (
    <div className="space-y-6 py-4">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs text-stone-400 hover:text-amber-400 transition mb-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Dashboard</span>
          </Link>
          <h1 className="text-2xl font-bold text-stone-100 flex items-center gap-2">
            <Layers className="w-6 h-6 text-emerald-400" />
            <span>Brand Catalog ({brands.length} SKUs)</span>
          </h1>
          <p className="text-xs text-stone-400 mt-1">
            Retail inventory brand and SKU management with tenant isolation.
            Beer bottles (size blank) render clean empty cells.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {shopName ? (
            <div className="flex items-center gap-1.5 px-3 py-1 bg-stone-900 border border-stone-800 rounded-full text-xs text-stone-300">
              <Store className="w-3.5 h-3.5 text-amber-500" />
              <span className="font-medium text-stone-200">{shopName}</span>
              <span className="text-stone-500">•</span>
              <span className="text-stone-400">{shopArea}</span>
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-950/60 border border-emerald-800/80 rounded-full text-emerald-400 text-xs font-semibold">
              <Sparkles className="w-3 h-3" />
              <span>Standard Retail Seed</span>
            </span>
          )}

          <button
            onClick={() => {
              setIsAddModalOpen(true);
              setAddError(null);
              setAddSuccess(null);
            }}
            className="inline-flex items-center gap-2 bg-amber-600 hover:bg-amber-500 text-white px-4 py-2 rounded-lg text-xs font-semibold transition shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>Add Brand</span>
          </button>
        </div>
      </div>

      {/* Search and Filters Bar */}
      <div className="bg-stone-900 border border-stone-800 rounded-xl p-4 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
        {/* Search Input */}
        <div className="relative flex-1">
          <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-stone-500">
            <Search className="w-4 h-4" />
          </div>
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Live search by brand name or depot aliases (e.g. RS, Knockout, BP, McDowell)..."
            className="w-full pl-9 pr-8 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs text-stone-200 placeholder-stone-500 focus:outline-none focus:border-amber-500 transition"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery("")}
              className="absolute inset-y-0 right-0 pr-2.5 flex items-center text-stone-500 hover:text-stone-300"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Size Filter Dropdown */}
        <div className="flex items-center gap-2">
          <Filter className="w-3.5 h-3.5 text-stone-400 shrink-0" />
          <select
            value={selectedSizeFilter}
            onChange={(e) => setSelectedSizeFilter(e.target.value)}
            className="bg-stone-950 border border-stone-800 rounded-lg text-xs text-stone-300 py-2 px-3 focus:outline-none focus:border-amber-500 transition"
          >
            <option value="ALL">All Size Variants</option>
            <option value="Q">Quart (Q - 750ml)</option>
            <option value="P">Pint (P - 375ml)</option>
            <option value="N">Nip (N - 180ml)</option>
            <option value="D">Dumpy (D - 90ml)</option>
            <option value="L">Litre (L - 1000ml)</option>
            <option value="BEER">Beer (Blank - 650ml)</option>
          </select>

          <span className="text-xs text-stone-500 font-mono whitespace-nowrap pl-2">
            Showing {filteredBrands.length} of {brands.length} SKUs
          </span>
        </div>
      </div>

      {/* Catalog Table */}
      <div className="bg-stone-900 border border-stone-800 rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-stone-950/80 text-stone-400 uppercase tracking-wider text-[11px] border-b border-stone-800">
              <tr>
                <th className="py-3 px-4 font-semibold w-14">#</th>
                <th className="py-3 px-4 font-semibold">Brand Name</th>
                <th className="py-3 px-4 font-semibold w-28">Size Code</th>
                <th className="py-3 px-4 font-semibold">Volume / Variant</th>
                <th className="py-3 px-4 font-semibold text-right w-36">Pack Multiplier</th>
                <th className="py-3 px-4 font-semibold">Excise Challan Aliases</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-800/60 font-mono">
              {filteredBrands.length > 0 ? (
                filteredBrands.map((item, index) => (
                  <tr key={item.id ?? `${item.name}-${item.size}-${index}`} className="hover:bg-stone-800/40 transition">
                    <td className="py-2.5 px-4 text-stone-500">
                      {item.displayOrder ?? index + 1}
                    </td>
                    <td className="py-2.5 px-4 font-sans font-medium text-stone-200">
                      {item.name}
                    </td>
                    {/* Size Code Column: Clean blank cell rendering when size === "" (never render null or undefined) */}
                    <td className="py-2.5 px-4 min-h-[32px]">
                      {item.size ? (
                        <span className="px-2 py-0.5 rounded bg-stone-800 text-amber-400 font-bold border border-stone-700">
                          {item.size}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2.5 px-4 font-sans text-stone-400">
                      {SIZE_DESCRIPTIONS[item.size] ?? "Standard"}
                    </td>
                    <td className="py-2.5 px-4 text-right text-stone-300">
                      {item.packMultiplier} btls / case
                    </td>
                    <td className="py-2.5 px-4 font-sans text-stone-400">
                      {item.aliases && item.aliases.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {item.aliases.map((a, aIdx) => (
                            <span
                              key={aIdx}
                              className="px-1.5 py-0.2 bg-stone-950 text-stone-400 rounded text-[10px] border border-stone-800"
                            >
                              {a}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-stone-600">—</span>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-stone-500 font-sans">
                    <p className="text-sm">No brand SKUs match your search criteria.</p>
                    <p className="text-xs text-stone-600 mt-1">
                      Try clearing your search query or clicking "+ Add Brand" to create a new SKU.
                    </p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* "+ Add Brand" Modal Dialog */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-stone-900 border border-stone-800 rounded-2xl shadow-2xl max-w-md w-full overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-center justify-between p-5 border-b border-stone-800 bg-stone-950/60">
              <div className="flex items-center gap-2">
                <Plus className="w-5 h-5 text-amber-500" />
                <h3 className="font-bold text-stone-100 text-base">Add Brand SKU</h3>
              </div>
              <button
                onClick={() => setIsAddModalOpen(false)}
                className="text-stone-400 hover:text-stone-200 p-1 rounded-md transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Form */}
            <form onSubmit={handleAddBrandSubmit} className="p-5 space-y-4">
              {addError && (
                <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-950/60 border border-rose-800/80 text-rose-300 text-xs">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                  <span>{addError}</span>
                </div>
              )}

              {addSuccess && (
                <div className="flex items-center gap-2 p-3 rounded-lg bg-emerald-950/60 border border-emerald-800/80 text-emerald-300 text-xs">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  <span>{addSuccess}</span>
                </div>
              )}

              {/* Brand Name Input */}
              <div>
                <label className="block text-xs font-semibold text-stone-300 uppercase tracking-wider mb-1">
                  Brand Name <span className="text-amber-500">*</span>
                </label>
                <input
                  type="text"
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  placeholder="e.g., Simba Witbier, Royal Challenge, etc."
                  className="w-full px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs text-stone-100 placeholder-stone-600 focus:outline-none focus:border-amber-500 transition"
                  required
                />
              </div>

              {/* Size Code Dropdown */}
              <div>
                <label className="block text-xs font-semibold text-stone-300 uppercase tracking-wider mb-1">
                  Size Code &amp; Variant <span className="text-amber-500">*</span>
                </label>
                <select
                  value={sizeCode}
                  onChange={(e) => handleSizeChange(e.target.value)}
                  className="w-full px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs text-stone-100 focus:outline-none focus:border-amber-500 transition"
                >
                  <option value="Q">Q - Quart (750ml)</option>
                  <option value="P">P - Pint (375ml)</option>
                  <option value="N">N - Nip (180ml)</option>
                  <option value="D">D - Dumpy / Miniature (90ml)</option>
                  <option value="L">L - Litre (1000ml)</option>
                  <option value="">(Blank) - Beer (650ml)</option>
                </select>
                <p className="text-[11px] text-stone-500 mt-1">
                  Selecting a size automatically sets the default bottles per wholesale case.
                </p>
              </div>

              {/* Pack Multiplier (Bottles per Case) */}
              <div>
                <label className="block text-xs font-semibold text-stone-300 uppercase tracking-wider mb-1">
                  Pack Multiplier (Bottles / Case) <span className="text-amber-500">*</span>
                </label>
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={packMultiplier}
                  onChange={(e) => setPackMultiplier(parseInt(e.target.value, 10) || 0)}
                  className="w-full px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs text-stone-100 focus:outline-none focus:border-amber-500 transition"
                  required
                />
                <p className="text-[11px] text-stone-500 mt-1">
                  Auto-mapped: Q: 12, P: 24, N: 48, D: 96, L: 12, Beer: 12. Adjust if wholesale packaging differs.
                </p>
              </div>

              {/* Aliases Input */}
              <div>
                <label className="block text-xs font-semibold text-stone-300 uppercase tracking-wider mb-1">
                  Excise / Depot Challan Aliases
                </label>
                <input
                  type="text"
                  value={aliasesInput}
                  onChange={(e) => setAliasesInput(e.target.value)}
                  placeholder="e.g., SIMBA, SIMBA BEER, SWB (comma-separated)"
                  className="w-full px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-xs text-stone-100 placeholder-stone-600 focus:outline-none focus:border-amber-500 transition"
                />
                <p className="text-[11px] text-stone-500 mt-1">
                  Alternative spellings or abbreviations matched in depot delivery challan PDFs.
                </p>
              </div>

              {/* Form Buttons */}
              <div className="pt-3 flex items-center justify-end gap-3 border-t border-stone-800">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  disabled={addLoading}
                  className="px-3.5 py-1.5 text-xs text-stone-400 hover:text-stone-200 transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addLoading}
                  className="inline-flex items-center gap-1.5 bg-amber-600 hover:bg-amber-500 disabled:bg-amber-800 text-white px-4 py-1.5 rounded-lg text-xs font-semibold transition shadow"
                >
                  {addLoading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Saving...</span>
                    </>
                  ) : (
                    <span>Save Brand SKU</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
