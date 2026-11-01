"use client";

import React, { useState, useEffect } from "react";
import { useAuth, useSession } from "@/components/providers";
import {
  Store,
  MapPin,
  Sparkles,
  ArrowRight,
  AlertCircle,
  Loader2,
  CheckCircle2,
  LogOut,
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
  const { update } = useSession();
  const { signOut } = useAuth();
  const [isOpen, setIsOpen] = useState(forceOpen);
  const [shopName, setShopName] = useState("");
  const [area, setArea] = useState("");
  const [licenseNumber, setLicenseNumber] = useState("");
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successData, setSuccessData] = useState<any | null>(null);

  // Dedicated /onboarding page handles first-time onboarding redirect;
  // modal only opens when explicitly forced open via props.
  useEffect(() => {
    setIsOpen(Boolean(forceOpen));
  }, [forceOpen]);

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
          licenseNumber: licenseNumber.trim(),
          phone: phone.trim(),
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(
          data.error || "Failed to onboard shop. Please try again."
        );
      }

      setSuccessData(data);
      if (onSuccess) {
        onSuccess(data.shop);
      }

      if (update) {
        await update();
      }

      setTimeout(() => {
        setIsOpen(false);
      }, 1000);
    } catch (err: any) {
      setError(
        err.message || "An unexpected error occurred during onboarding."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-x-0 top-16 bottom-0 z-40 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="bg-stone-900 border border-stone-800 rounded-2xl shadow-2xl max-w-lg w-full overflow-hidden">
        {/* Header Banner */}
        <div className="bg-gradient-to-r from-amber-900/60 via-amber-800/40 to-stone-900 p-6 border-b border-stone-800">
          <div className="flex items-center justify-between mb-3">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-amber-500/10 border border-amber-500/30 rounded-full text-amber-400 text-xs font-semibold">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>First-Time Shop Setup</span>
            </div>
            <button
              type="button"
              onClick={() => signOut()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-stone-800/80 hover:bg-stone-700 text-stone-300 hover:text-rose-400 border border-stone-700 rounded-lg text-xs font-medium transition"
              title="Sign Out / Switch Account"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
          <h2 className="text-xl font-bold text-stone-100 flex items-center gap-2">
            <Store className="w-5 h-5 text-amber-500" />
            <span>Welcome to WineShop Ledger 24</span>
          </h2>
          <p className="text-xs text-stone-400 mt-1 leading-relaxed">
            Configure your shop profile to initialize your daily retail ledger.
            Your shop will automatically be provisioned with standard retail
            brands and SKU variants.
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
                &quot;{successData.shop.name}&quot; ({successData.shop.area})
                initialized with{" "}
                <span className="text-emerald-400 font-semibold">
                  {successData.seededBrands} catalog SKUs
                </span>
                .
              </p>
            </div>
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
              </div>

              <div>
                <label className="block text-xs font-semibold text-stone-300 uppercase tracking-wider mb-1.5">
                  Area / Counter Location{" "}
                  <span className="text-amber-500">*</span>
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
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-300 uppercase tracking-wider mb-1.5">
                    License Number
                  </label>
                  <input
                    type="text"
                    value={licenseNumber}
                    onChange={(e) => setLicenseNumber(e.target.value)}
                    placeholder="e.g., FL-II/2026/0482"
                    disabled={loading}
                    className="w-full px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-sm text-stone-100 placeholder-stone-600 focus:outline-none focus:border-amber-500 transition"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-stone-300 uppercase tracking-wider mb-1.5">
                    Phone Number
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="e.g., +91 98765 43210"
                    disabled={loading}
                    className="w-full px-3 py-2 bg-stone-950 border border-stone-800 rounded-lg text-sm text-stone-100 placeholder-stone-600 focus:outline-none focus:border-amber-500 transition"
                  />
                </div>
              </div>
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
