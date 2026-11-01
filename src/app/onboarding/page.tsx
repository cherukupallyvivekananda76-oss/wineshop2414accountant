"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/providers";

export default function OnboardingPage() {
  const router = useRouter();
  const { user, refreshShop } = useAuth();
  const [name, setName] = useState("");
  const [area, setArea] = useState("");
  const [licenseNumber, setLicenseNumber] = useState("");
  const [phone, setPhone] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/shops/onboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          area: area.trim(),
          licenseNumber: licenseNumber.trim(),
          phone: phone.trim(),
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to onboard shop");
      }

      await refreshShop();
      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to onboard shop");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-3.5rem)] flex items-center justify-center bg-slate-950 px-4 py-10">
      <div className="w-full max-w-lg bg-slate-900 border border-slate-700 rounded-xl shadow-2xl p-6 sm:p-8">
        <div className="flex items-center gap-3 mb-2">
          <div className="w-9 h-9 rounded-lg bg-amber-600 flex items-center justify-center font-bold text-slate-950 text-base">
            WS
          </div>
          <div>
            <h1 className="text-xl font-bold text-white">
              First-Time Wine Shop Onboarding
            </h1>
            <p className="text-xs text-slate-400">
              {user?.email
                ? `Signed in as ${user.email}`
                : "Register your retail counter details"}
            </p>
          </div>
        </div>

        <p className="text-xs text-slate-300 mb-6 leading-relaxed">
          Complete your shop profile below. We will automatically seed your isolated
          38-brand (89 SKU) liquor catalog and provision your{" "}
          <code className="text-amber-400">WineShopStock</code> Google Drive backup
          hierarchy.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="shop-name"
              className="block text-xs font-medium text-slate-300 mb-1"
            >
              Shop Name *
            </label>
            <input
              id="shop-name"
              name="name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Laxmi Wines & Spirits"
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label
              htmlFor="shop-area"
              className="block text-xs font-medium text-slate-300 mb-1"
            >
              Shop Location / Area *
            </label>
            <input
              id="shop-area"
              name="area"
              type="text"
              required
              value={area}
              onChange={(e) => setArea(e.target.value)}
              placeholder="e.g., MG Road, Pune"
              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="shop-license"
                className="block text-xs font-medium text-slate-300 mb-1"
              >
                License Number *
              </label>
              <input
                id="shop-license"
                name="licenseNumber"
                type="text"
                required
                value={licenseNumber}
                onChange={(e) => setLicenseNumber(e.target.value)}
                placeholder="e.g., FL-II/2026/0482"
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label
                htmlFor="shop-phone"
                className="block text-xs font-medium text-slate-300 mb-1"
              >
                Phone Number *
              </label>
              <input
                id="shop-phone"
                name="phone"
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g., +91 98765 43210"
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          {error && (
            <div className="bg-red-950/60 border border-red-700 text-red-200 text-xs rounded-lg p-3">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || !name.trim()}
            className="w-full bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-slate-950 font-bold py-2.5 px-4 rounded-lg text-sm transition shadow-lg mt-2"
          >
            {loading
              ? "Provisioning Shop & Seeding 89 SKUs..."
              : "Complete Onboarding & Open Ledger"}
          </button>
        </form>
      </div>
    </div>
  );
}
