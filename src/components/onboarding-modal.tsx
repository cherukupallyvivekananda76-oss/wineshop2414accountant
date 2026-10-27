"use client";

import React, { useState, useEffect } from "react";
import { useSession } from "next-auth/react";
import {
  Store,
  MapPin,
  Sparkles,
  ArrowRight,
  AlertCircle,
  Loader2,
  CheckCircle2,
} from "lucide-react";

interface OnboardingModalProps {
  forceOpen?: boolean;
  onSuccess?: (shop: any) => void;
  onClose?: () => void;
}

export function OnboardingModal({
  forceOpen = false,
  onSuccess,
  onClose,
}: OnboardingModalProps) {
  const { data: session, status, update } = useSession();
  const [isOpen, setIsOpen] = useState(forceOpen);
  const [shopName, setShopName] = useState("");
  const [area, setArea] = useState("");
  const [loading, setLoading] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successData, setSuccessData] = useState<any | null>(null);

  // Auto-prompt modal if user is authenticated and has no shop record
  useEffect(() => {
    if (forceOpen) {
      setIsOpen(true);
      return;
    }

    if (status === "authenticated" && session?.user) {
      const existingShopId = (session.user as any).shopId;
      if (!existingShopId) {
        // Query /api/shops/current to check if onboarding is needed
        setCheckingStatus(true);
        fetch("/api/shops/current")
          .then((res) => res.json())
          .then((data) => {
            if (data?.needsOnboarding) {
              setIsOpen(true);
            }
          })
          .catch(() => {
            // If offline or network error, ignore
          })
          .finally(() => {
            setCheckingStatus(false);
          });
      }
    }
  }, [status, session, forceOpen]);

  if (!isOpen) {
    return null;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedName = shopName.trim();
    const trimmedArea = area.trim();

    if (!trimmedName) {
      setError("Please enter your Wine Shop Name.");
      return;
    }

    if (!trimmedArea) {
      setError("Please enter the shop Area or Counter Location.");
      return;
    }

    setLoading(true);

    try {
      const res = await fetch("/api/shops/onboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          area: trimmedArea,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to onboard shop. Please try again.");
      }

      setSuccessData(data);
      if (onSuccess) {
        onSuccess(data.shop);
      }

      // Refresh session token so shopId is recognized globally
      if (update) {
        await update();
      }

      // Brief delay to allow viewing success confirmation before closing or reloading
      setTimeout(() => {
        setIsOpen(false);
        window.location.reload();
      }, 1500);
    } catch (err: any) {
      setError(err.message || "An unexpected error occurred during onboarding.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-stone-900 border border-stone-800 rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden">
        {/* Header Banner */}
        <div className="bg-gradient-to-r from-amber-900/60 via-amber-800/40 to-stone-900 p-6 border-b border-stone-800">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-500/10 border border-amber-500/30 rounded-full text-amber-400 text-xs font-semibold mb-3">
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>First-Time Shop Setup</span>
          </div>
          <h2 className="text-xl font-bold text-stone-100 flex items-center gap-2">
            <Store className="w-5 h-5 text-amber-500" />
            <span>Welcome to WineShop Ledger 24</span>
          </h2>
          <p className="text-xs text-stone-400 mt-1 leading-relaxed">
            Configure your shop profile to initialize your daily retail ledger.
            Your shop will automatically be provisioned with standard retail brands and SKU variants.
          </p>
        </div>

        {/* Success Confirmation State */}
        {successData ? (
          <div className="p-8 text-center space-y-4">
            <div className="w-12 h-12 bg-emerald-950 border border-emerald-800 rounded-full flex items-center justify-center mx-auto text-emerald-400">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-stone-100">
                Shop Successfully Created!
              </h3>
              <p className="text-xs text-stone-400 mt-1">
                "{successData.shop.name}" ({successData.shop.area}) initialized with{" "}
                <span className="text-emerald-400 font-semibold">
                  {successData.seededBrands} catalog SKUs
                </span>
                .
              </p>
            </div>
            <p className="text-[11px] text-stone-500">
              Reloading your active counter dashboard...
            </p>
          </div>
        ) : (
          /* Onboarding Form */
          <form onSubmit={handleSubmit} className="p-6 space-y-5">
            {error && (
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-rose-950/60 border border-rose-800/80 text-rose-300 text-xs">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-stone-300 uppercase tracking-wider mb-1.5">
                  Shop Name <span className="text-amber-500">*</span>
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-stone-500">
                    <Store className="w-4 h-4" />
                  </div>
                  <input
                    type="text"
                    value={shopName}
                    onChange={(e) => setShopName(e.target.value)}
                    placeholder="e.g., Jai Bhavani Wines"
                    disabled={loading}
                    className="w-full pl-9 pr-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-sm text-stone-100 placeholder-stone-600 focus:outline-none focus:border-amber-500 transition"
                    required
                  />
                </div>
                <p className="text-[11px] text-stone-500 mt-1">
                  The commercial name printed on depot challans and excise reports.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-300 uppercase tracking-wider mb-1.5">
                  Area / Counter Location <span className="text-amber-500">*</span>
                </label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-stone-500">
                    <MapPin className="w-4 h-4" />
                  </div>
                  <input
                    type="text"
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                    placeholder="e.g., Nawabpet, Main Road"
                    disabled={loading}
                    className="w-full pl-9 pr-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-sm text-stone-100 placeholder-stone-600 focus:outline-none focus:border-amber-500 transition"
                    required
                  />
                </div>
                <p className="text-[11px] text-stone-500 mt-1">
                  Locality or retail counter designation for tenant segregation.
                </p>
              </div>
            </div>

            {/* Catalog Seed Callout */}
            <div className="p-3 bg-stone-950/60 border border-stone-800/80 rounded-lg text-xs space-y-1">
              <div className="flex items-center gap-1.5 text-stone-300 font-semibold text-[11px]">
                <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                <span>Automatic Catalog Provisioning</span>
              </div>
              <p className="text-stone-400 text-[11px] leading-relaxed">
                Upon creation, your shop will be pre-loaded with the 38 canonical liquor and beer brands
                (89 SKUs) with standard case pack multipliers (Q: 12, P: 24, N: 48, D: 96, L: 12, Beer: 12).
              </p>
            </div>

            {/* Form Actions */}
            <div className="pt-2 flex items-center justify-end gap-3">
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  disabled={loading}
                  className="px-4 py-2 text-xs font-medium text-stone-400 hover:text-stone-200 transition"
                >
                  Cancel
                </button>
              )}
              <button
                type="submit"
                disabled={loading}
                className="inline-flex items-center gap-2 bg-amber-600 hover:bg-amber-500 disabled:bg-amber-800 text-white px-5 py-2 rounded-lg text-sm font-semibold transition shadow"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Creating &amp; Seeding...</span>
                  </>
                ) : (
                  <>
                    <span>Create Shop &amp; Initialize</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
