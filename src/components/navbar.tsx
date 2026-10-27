"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useSession, signIn, signOut } from "next-auth/react";
import {
  Wine,
  FileSpreadsheet,
  Layers,
  AlertTriangle,
  LogIn,
  LogOut,
  Store,
} from "lucide-react";

export function Navbar() {
  const { data: session, status } = useSession();
  const hasShop = Boolean((session?.user as any)?.shopId);
  const shopName = (session?.user as any)?.shopName || (hasShop ? "Demo Wine Shop" : "Setup Shop");
  const shopArea = (session?.user as any)?.shopArea || (hasShop ? "Counter 1" : "Onboarding Required");
  const [unresolvedErrorCount, setUnresolvedErrorCount] = useState<number>(0);

  const fetchUnresolvedErrorCount = useCallback(async () => {
    if (!session?.user) {
      setUnresolvedErrorCount(0);
      return;
    }
    try {
      const res = await fetch("/api/errors?status=unresolved");
      if (res.ok) {
        const data = await res.json();
        const count = typeof data?.count === "number" ? data.count : (data?.errors?.length || 0);
        setUnresolvedErrorCount(count);
      }
    } catch {
      // Gracefully ignore fetch failures when offline
    }
  }, [session?.user]);

  useEffect(() => {
    fetchUnresolvedErrorCount();

    // Poll every 15 seconds for real-time background discrepancies
    const interval = setInterval(fetchUnresolvedErrorCount, 15000);

    // Reactively listen to local sheet saving events
    const handleUpdate = () => {
      fetchUnresolvedErrorCount();
    };
    window.addEventListener("sheet-saved", handleUpdate);
    window.addEventListener("errors-updated", handleUpdate);

    return () => {
      clearInterval(interval);
      window.removeEventListener("sheet-saved", handleUpdate);
      window.removeEventListener("errors-updated", handleUpdate);
    };
  }, [fetchUnresolvedErrorCount]);

  return (
    <header className="border-b border-stone-800 bg-stone-900 text-stone-100 sticky top-0 z-50 shadow-md">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo & Shop Identity */}
          <div className="flex items-center space-x-3">
            <div className="p-2 bg-amber-600 rounded-lg text-white shadow-sm">
              <Wine className="w-6 h-6" />
            </div>
            <div>
              <Link href="/" className="font-bold text-lg text-stone-100 flex items-center gap-1.5 hover:text-amber-400 transition">
                <span>WineShop</span>
                <span className="text-xs uppercase tracking-wider bg-stone-800 text-amber-400 px-2 py-0.5 rounded border border-stone-700">
                  Ledger 24
                </span>
              </Link>
              {session?.user && (
                <div className="flex items-center gap-1 text-xs text-stone-400">
                  <Store className="w-3 h-3 text-amber-500" />
                  <span>{shopName}</span>
                  <span className="text-stone-600">•</span>
                  <span>{shopArea}</span>
                </div>
              )}
            </div>
          </div>

          {/* Navigation Links */}
          <nav className="hidden md:flex items-center space-x-1">
            <Link
              href="/"
              className="flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium text-stone-200 hover:text-white hover:bg-stone-800 transition"
            >
              <FileSpreadsheet className="w-4 h-4 text-amber-400" />
              <span>Daily Sheets</span>
            </Link>

            <Link
              href="/catalog"
              className="flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium text-stone-200 hover:text-white hover:bg-stone-800 transition"
            >
              <Layers className="w-4 h-4 text-emerald-400" />
              <span>Brand Catalog</span>
            </Link>

            <Link
              href="/errors"
              className="flex items-center gap-2 px-3 py-2 rounded-md text-sm font-medium text-stone-200 hover:text-white hover:bg-stone-800 transition relative"
            >
              <AlertTriangle
                className={`w-4 h-4 ${
                  unresolvedErrorCount > 0 ? "text-rose-400 animate-pulse" : "text-stone-400"
                }`}
              />
              <span>Errors</span>
              {unresolvedErrorCount > 0 ? (
                <span className="ml-1 inline-flex items-center justify-center px-1.5 py-0.5 text-xs font-bold leading-none text-white bg-rose-600 rounded-full animate-pulse shadow-sm">
                  ({unresolvedErrorCount})
                </span>
              ) : (
                <span className="ml-1 text-xs text-stone-400 bg-stone-800 px-1.5 py-0.5 rounded border border-stone-700">
                  0
                </span>
              )}
            </Link>
          </nav>

          {/* Auth Controls */}
          <div className="flex items-center space-x-3">
            {status === "loading" ? (
              <div className="h-8 w-24 bg-stone-800 animate-pulse rounded"></div>
            ) : session?.user ? (
              <div className="flex items-center gap-3">
                <div className="text-right hidden sm:block">
                  <p className="text-xs font-semibold text-stone-200">{session.user.name}</p>
                  <p className="text-[10px] text-stone-400">{session.user.email}</p>
                </div>
                {session.user.image ? (
                  <img
                    src={session.user.image}
                    alt={session.user.name || "User"}
                    className="w-8 h-8 rounded-full border border-stone-700"
                  />
                ) : (
                  <div className="w-8 h-8 rounded-full bg-stone-700 text-stone-300 flex items-center justify-center font-bold text-xs">
                    {session.user.name?.charAt(0) || "U"}
                  </div>
                )}
                <button
                  onClick={() => signOut()}
                  className="p-1.5 text-stone-400 hover:text-rose-400 hover:bg-stone-800 rounded transition"
                  title="Sign Out"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <button
                onClick={() => signIn("google")}
                className="flex items-center gap-2 bg-amber-600 hover:bg-amber-500 text-white px-3 py-1.5 rounded-md text-sm font-medium transition shadow-sm"
              >
                <LogIn className="w-4 h-4" />
                <span>Google Sign-In</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
