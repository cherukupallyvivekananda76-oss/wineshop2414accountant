// ==========================================
// Tenant Isolation & Authentication Context Helper
// Wine Shop Retail Ledger System (Supabase Auth)
// ==========================================

export class TenantError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 400, code = "TENANT_ERROR") {
    super(message);
    this.name = "TenantError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface TenantUser {
  id?: string;
  googleSub?: string;
  email?: string | null;
  name?: string | null;
  image?: string | null;
  shopId?: string;
  shopName?: string;
  shopArea?: string;
}

export interface TenantShop {
  id: string;
  name: string;
  area: string;
  licenseNumber?: string | null;
  phone?: string | null;
  ownerGoogleId: string;
  userId?: string | null;
  gdriveRootFolderId?: string | null;
  gdriveGenFolderId?: string | null;
  gdriveInvFolderId?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface TenantContext {
  shopId: string;
  shop: TenantShop;
  user: TenantUser;
}

let cachedPrisma: any = null;

/**
 * Resolves the database client.
 * Accepts an explicit Prisma client (for unit testing & mock transactions)
 * or lazily imports the singleton from prisma.ts.
 */
export async function resolvePrismaClient(clientOverride?: any) {
  if (clientOverride) {
    return clientOverride;
  }
  if (cachedPrisma) {
    return cachedPrisma;
  }
  try {
    const mod = await import("./prisma.ts");
    cachedPrisma = mod.prisma || mod.default;
    return cachedPrisma;
  } catch {
    const { PrismaClient } = await import("@prisma/client");
    cachedPrisma = new PrismaClient();
    return cachedPrisma;
  }
}

/**
 * Resolves the authenticated session.
 * Accepts an explicit session (for unit testing & dependency injection)
 * or dynamically loads the Supabase SSR server client in Next.js App Router.
 */
export async function resolveSession(sessionOverride?: any) {
  if (sessionOverride !== undefined) {
    return sessionOverride;
  }
  try {
    // Verify we are inside a live Next.js HTTP request context (throws in node:test)
    const { headers } = await import("next/headers");
    await headers();

    const { createClient } = await import("./supabase/server.ts");
    const supabase = await createClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      return null;
    }

    const displayName =
      (user.user_metadata?.full_name as string | undefined) ||
      (user.user_metadata?.name as string | undefined) ||
      user.email?.split("@")[0] ||
      "Counter Operator";

    const googleSub =
      (user.user_metadata?.googleSub as string | undefined) || user.id;

    return {
      user: {
        id: user.id,
        googleSub,
        email: user.email ?? null,
        name: displayName,
        image: (user.user_metadata?.avatar_url as string | undefined) ?? null,
      },
    };
  } catch {
    return null;
  }
}

/**
 * Extracts and verifies the tenant context from the authenticated session.
 * CRITICAL SECURITY INVARIANT:
 * Client-supplied shopId is NEVER trusted. The tenant shopId is strictly derived
 * from the verified server-side session and looked up against the database.
 *
 * @throws {TenantError} 401 if unauthenticated
 * @throws {TenantError} 404 if user has no shop onboarded yet
 */
export async function requireTenantContext(options?: {
  session?: any;
  prismaClient?: any;
}): Promise<TenantContext> {
  const session = await resolveSession(options?.session);

  if (!session?.user) {
    throw new TenantError(
      "Unauthorized: Authentication session required",
      401,
      "UNAUTHORIZED"
    );
  }

  const user = session.user as TenantUser;
  const googleSub = user.googleSub;
  const userId = user.id;
  const sessionShopId = user.shopId;

  const ownerConditions: Array<Record<string, any>> = [];
  if (googleSub) ownerConditions.push({ ownerGoogleId: googleSub });
  if (userId) ownerConditions.push({ userId });

  if (ownerConditions.length === 0) {
    throw new TenantError(
      "Invalid session: User identity credentials missing",
      401,
      "INVALID_SESSION"
    );
  }

  const db = await resolvePrismaClient(options?.prismaClient);

  let shop: any = null;
  // If session specifies a shopId, verify it actually belongs to this authenticated user
  if (sessionShopId) {
    shop = await db.shop.findFirst({
      where: {
        id: sessionShopId,
        OR: ownerConditions,
      },
    });
  }

  // If not found by sessionShopId, query by owner credentials
  if (!shop) {
    shop = await db.shop.findFirst({
      where: {
        OR: ownerConditions,
      },
    });
  }

  // Also check by user email if available in live DB
  if (!shop && user.email && typeof db.user?.findUnique === "function") {
    try {
      const dbUser = await db.user.findUnique({
        where: { email: user.email },
      });
      if (dbUser?.id) {
        shop = await db.shop.findFirst({
          where: {
            OR: [{ userId: dbUser.id }, { ownerGoogleId: dbUser.id }],
          },
        });
      }
    } catch {
      // Ignore in mock DBs
    }
  }

  if (!shop) {
    throw new TenantError(
      "No shop found for authenticated user. First-time onboarding required.",
      404,
      "SHOP_NOT_FOUND"
    );
  }

  return {
    shopId: shop.id,
    shop,
    user: {
      ...user,
      shopId: shop.id,
      shopName: shop.name,
      shopArea: shop.area,
    },
  };
}

/**
 * Non-throwing variant of requireTenantContext.
 * Returns null if unauthenticated or not onboarded.
 */
export async function getTenantContext(options?: {
  session?: any;
  prismaClient?: any;
}): Promise<TenantContext | null> {
  try {
    return await requireTenantContext(options);
  } catch {
    return null;
  }
}

/**
 * Extracts the authenticated user identity without requiring an existing shop.
 * Used by onboarding endpoints where the shop has not yet been created.
 *
 * @throws {TenantError} 401 if unauthenticated
 */
export async function getAuthenticatedUser(options?: {
  session?: any;
}): Promise<TenantUser> {
  const session = await resolveSession(options?.session);

  if (!session?.user) {
    throw new TenantError(
      "Unauthorized: Authentication session required",
      401,
      "UNAUTHORIZED"
    );
  }

  return session.user as TenantUser;
}

/**
 * Validates that an operation targeting a specific shopId matches the authenticated tenant.
 * Prevents horizontal privilege escalation across tenant boundaries.
 *
 * @throws {TenantError} 403 if targetShopId does not match the session tenant
 */
export function validateShopAccess(
  targetShopId: string,
  context: TenantContext
): void {
  if (!targetShopId || targetShopId !== context.shopId) {
    throw new TenantError(
      `Forbidden: Access to shop "${targetShopId}" is denied for tenant "${context.shopId}"`,
      403,
      "FORBIDDEN_CROSS_TENANT"
    );
  }
}

/**
 * Standard API error formatter for tenant & route handlers.
 */
export function handleTenantError(error: unknown): Response {
  if (error instanceof TenantError) {
    return Response.json(
      { error: error.message, code: error.code },
      { status: error.statusCode }
    );
  }

  // Handle Prisma P2002 unique constraint violations
  if ((error as any)?.code === "P2002") {
    const target = (error as any)?.meta?.target;
    return Response.json(
      {
        error: "Unique constraint violation: resource already exists.",
        code: "DUPLICATE_RESOURCE",
        target,
      },
      { status: 409 }
    );
  }

  if (process.env.NODE_ENV !== "test") {
    console.error("Unhandled API Error:", error);
  }
  const msg = error instanceof Error ? error.message : "Internal Server Error";
  return Response.json(
    { error: msg, code: "INTERNAL_SERVER_ERROR" },
    { status: 500 }
  );
}
