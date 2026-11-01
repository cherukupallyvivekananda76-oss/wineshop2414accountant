"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname, useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export interface AuthUser {
  id: string;
  email?: string | null;
  name?: string | null;
  image?: string | null;
  googleSub?: string | null;
  shopId?: string | null;
  shopName?: string | null;
  shopArea?: string | null;
}

export interface ShopInfo {
  id: string;
  name: string;
  area: string;
  licenseNumber?: string | null;
  phone?: string | null;
  ownerGoogleId?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  status: "loading" | "authenticated" | "unauthenticated";
  shop: ShopInfo | null;
  needsOnboarding: boolean;
  shopLoaded: boolean;
  refreshShop: () => Promise<ShopInfo | null>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  status: "loading",
  shop: null,
  needsOnboarding: false,
  shopLoaded: false,
  refreshShop: async () => null,
  signOut: async () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}

/**
 * Drop-in replacement for session consumers migrated from NextAuth to Supabase.
 */
export function useSession() {
  const { user, status, shop, refreshShop } = useContext(AuthContext);
  const data = useMemo(() => {
    if (!user) return null;
    return {
      user: {
        ...user,
        shopId: shop?.id ?? user.shopId ?? null,
        shopName: shop?.name ?? user.shopName ?? null,
        shopArea: shop?.area ?? user.shopArea ?? null,
      },
    };
  }, [user, shop]);

  return {
    data,
    status,
    update: refreshShop,
  };
}

export function Providers({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [status, setStatus] = useState<
    "loading" | "authenticated" | "unauthenticated"
  >("loading");
  const [shop, setShop] = useState<ShopInfo | null>(null);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [shopLoaded, setShopLoaded] = useState(false);

  const inFlightShopFetchRef = useRef<Promise<ShopInfo | null> | null>(null);
  const lastFetchedUserIdRef = useRef<string | null>(null);

  const fetchShopForCurrentUser = useCallback(
    async (force = false): Promise<ShopInfo | null> => {
      if (!force && inFlightShopFetchRef.current) {
        return inFlightShopFetchRef.current;
      }

      const promise = (async () => {
        try {
          const res = await fetch("/api/shops/current", { cache: "no-store" });
          if (res.status === 401) {
            setShop(null);
            setNeedsOnboarding(false);
            setShopLoaded(true);
            return null;
          }
          const data = await res.json();
          const resolvedShop: ShopInfo | null = data.shop || null;
          setShop(resolvedShop);
          setNeedsOnboarding(Boolean(data.needsOnboarding || !resolvedShop));
          setShopLoaded(true);
          return resolvedShop;
        } catch {
          setShopLoaded(true);
          return null;
        } finally {
          inFlightShopFetchRef.current = null;
        }
      })();

      inFlightShopFetchRef.current = promise;
      return promise;
    },
    []
  );

  useEffect(() => {
    const supabase = createClient();
    let mounted = true;

    async function initSession() {
      const {
        data: { user: sbUser },
      } = await supabase.auth.getUser();

      if (!mounted) return;

      if (sbUser) {
        const mappedUser: AuthUser = {
          id: sbUser.id,
          email: sbUser.email ?? null,
          name:
            (sbUser.user_metadata?.full_name as string | undefined) ||
            (sbUser.user_metadata?.name as string | undefined) ||
            sbUser.email?.split("@")[0] ||
            "Counter Operator",
          image:
            (sbUser.user_metadata?.avatar_url as string | undefined) ?? null,
          googleSub:
            (sbUser.user_metadata?.googleSub as string | undefined) ||
            sbUser.id,
        };
        setUser(mappedUser);
        setStatus("authenticated");
        if (lastFetchedUserIdRef.current !== mappedUser.id) {
          lastFetchedUserIdRef.current = mappedUser.id;
          await fetchShopForCurrentUser(true);
        }
      } else {
        setUser(null);
        setStatus("unauthenticated");
        setShop(null);
        setNeedsOnboarding(false);
        setShopLoaded(true);
        lastFetchedUserIdRef.current = null;
      }
    }

    initSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(
      async (_event: string, session: any) => {
        if (!mounted) return;
        const sbUser = session?.user;
        if (sbUser) {
          const mappedUser: AuthUser = {
            id: sbUser.id,
            email: sbUser.email ?? null,
            name:
              (sbUser.user_metadata?.full_name as string | undefined) ||
              (sbUser.user_metadata?.name as string | undefined) ||
              sbUser.email?.split("@")[0] ||
              "Counter Operator",
            image:
              (sbUser.user_metadata?.avatar_url as string | undefined) ?? null,
            googleSub:
              (sbUser.user_metadata?.googleSub as string | undefined) ||
              sbUser.id,
          };
          setUser(mappedUser);
          setStatus("authenticated");
          if (lastFetchedUserIdRef.current !== mappedUser.id) {
            lastFetchedUserIdRef.current = mappedUser.id;
            await fetchShopForCurrentUser(true);
          }
        } else {
          setUser(null);
          setStatus("unauthenticated");
          setShop(null);
          setNeedsOnboarding(false);
          setShopLoaded(true);
          lastFetchedUserIdRef.current = null;
        }
      }
    );

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [fetchShopForCurrentUser]);

  // First-time onboarding redirect enforcement
  useEffect(() => {
    if (status === "authenticated" && shopLoaded) {
      if (
        needsOnboarding &&
        pathname !== "/onboarding" &&
        pathname !== "/login"
      ) {
        router.replace("/onboarding");
      } else if (
        !needsOnboarding &&
        shop &&
        (pathname === "/onboarding" || pathname === "/login")
      ) {
        router.replace("/");
      }
    } else if (status === "unauthenticated" && pathname !== "/login") {
      router.replace("/login");
    }
  }, [status, shopLoaded, needsOnboarding, shop, pathname, router]);

  const handleSignOut = useCallback(async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    setUser(null);
    setShop(null);
    setNeedsOnboarding(false);
    setStatus("unauthenticated");
    lastFetchedUserIdRef.current = null;
    router.replace("/login");
    router.refresh();
  }, [router]);

  const refreshShop = useCallback(async () => {
    return await fetchShopForCurrentUser(true);
  }, [fetchShopForCurrentUser]);

  return (
    <AuthContext.Provider
      value={{
        user,
        status,
        shop,
        needsOnboarding,
        shopLoaded,
        refreshShop,
        signOut: handleSignOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}
