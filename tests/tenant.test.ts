import { test } from "node:test";
import assert from "node:assert";
import {
  requireTenantContext,
  getTenantContext,
  getAuthenticatedUser,
  validateShopAccess,
  handleTenantError,
  TenantError,
} from "../src/lib/tenant.ts";

test("requireTenantContext: extracts and verifies shopId from authenticated session via ownerGoogleId", async () => {
  const mockShop = {
    id: "shop-uuid-alpha-111",
    name: "Jai Bhavani Wines",
    area: "Nawabpet",
    ownerGoogleId: "google-sub-user-001",
    userId: "user-id-001",
  };

  const mockDb = {
    shop: {
      findFirst: async ({ where }: any) => {
        // Assert query looks up exclusively using session credentials, never client input
        const match = where.OR.some(
          (c: any) => c.ownerGoogleId === "google-sub-user-001"
        );
        if (match) return mockShop;
        return null;
      },
    },
  };

  const mockSession = {
    user: {
      id: "user-id-001",
      googleSub: "google-sub-user-001",
      email: "owner1@example.com",
      name: "Owner One",
    },
  };

  const context = await requireTenantContext({
    session: mockSession,
    prismaClient: mockDb,
  });

  assert.strictEqual(context.shopId, "shop-uuid-alpha-111");
  assert.strictEqual(context.shop.name, "Jai Bhavani Wines");
  assert.strictEqual(context.user.googleSub, "google-sub-user-001");
});

test("requireTenantContext: rejects unauthenticated session with 401", async () => {
  await assert.rejects(
    async () => {
      await requireTenantContext({
        session: null,
      });
    },
    (err: any) => {
      assert.ok(err instanceof TenantError);
      assert.strictEqual(err.statusCode, 401);
      assert.strictEqual(err.code, "UNAUTHORIZED");
      return true;
    }
  );
});

test("requireTenantContext: rejects missing user in session with 401", async () => {
  await assert.rejects(
    async () => {
      await requireTenantContext({
        session: {},
      });
    },
    (err: any) => {
      assert.ok(err instanceof TenantError);
      assert.strictEqual(err.statusCode, 401);
      assert.strictEqual(err.code, "UNAUTHORIZED");
      return true;
    }
  );
});

test("requireTenantContext: throws 404 when authenticated user has not onboarded a shop", async () => {
  const mockDb = {
    shop: {
      findFirst: async () => null, // No shop exists yet
    },
  };

  const mockSession = {
    user: {
      id: "fresh-user-without-shop",
      googleSub: "fresh-google-sub",
      email: "newowner@example.com",
    },
  };

  await assert.rejects(
    async () => {
      await requireTenantContext({
        session: mockSession,
        prismaClient: mockDb,
      });
    },
    (err: any) => {
      assert.ok(err instanceof TenantError);
      assert.strictEqual(err.statusCode, 404);
      assert.strictEqual(err.code, "SHOP_NOT_FOUND");
      return true;
    }
  );
});

test("validateShopAccess: prevents cross-tenant access between Shop A and Shop B", () => {
  const tenantAContext = {
    shopId: "shop-uuid-alpha",
    shop: {
      id: "shop-uuid-alpha",
      name: "Shop Alpha",
      area: "Area A",
      ownerGoogleId: "sub-alpha",
    },
    user: { id: "user-alpha" },
  };

  // Same tenant succeeds
  assert.doesNotThrow(() => {
    validateShopAccess("shop-uuid-alpha", tenantAContext);
  });

  // Cross-tenant access to Shop B is strictly rejected with 403 Forbidden
  assert.throws(
    () => {
      validateShopAccess("shop-uuid-beta", tenantAContext);
    },
    (err: any) => {
      assert.ok(err instanceof TenantError);
      assert.strictEqual(err.statusCode, 403);
      assert.strictEqual(err.code, "FORBIDDEN_CROSS_TENANT");
      assert.match(err.message, /Forbidden.*shop-uuid-beta.*denied.*shop-uuid-alpha/);
      return true;
    }
  );

  // Empty or invalid target shopId is rejected with 403
  assert.throws(
    () => {
      validateShopAccess("", tenantAContext);
    },
    (err: any) => {
      assert.ok(err instanceof TenantError);
      assert.strictEqual(err.statusCode, 403);
      return true;
    }
  );
});

test("getTenantContext: returns null instead of throwing when session is absent", async () => {
  const context = await getTenantContext({ session: null });
  assert.strictEqual(context, null);
});

test("getAuthenticatedUser: returns user object or throws 401 when absent", async () => {
  const user = await getAuthenticatedUser({
    session: { user: { id: "u-1", googleSub: "sub-1" } },
  });
  assert.strictEqual(user.id, "u-1");
  assert.strictEqual(user.googleSub, "sub-1");

  await assert.rejects(
    async () => {
      await getAuthenticatedUser({ session: null });
    },
    (err: any) => {
      assert.ok(err instanceof TenantError);
      assert.strictEqual(err.statusCode, 401);
      return true;
    }
  );
});

test("handleTenantError: serializes TenantError and unexpected exceptions to HTTP Responses", async () => {
  const tenantErr = new TenantError("Custom tenant error", 403, "FORBIDDEN");
  const res1 = handleTenantError(tenantErr);
  assert.strictEqual(res1.status, 403);
  const data1 = await res1.json();
  assert.strictEqual(data1.error, "Custom tenant error");
  assert.strictEqual(data1.code, "FORBIDDEN");

  const genericErr = new Error("Database network crash");
  const res2 = handleTenantError(genericErr);
  assert.strictEqual(res2.status, 500);
  const data2 = await res2.json();
  assert.strictEqual(data2.error, "Database network crash");
  assert.strictEqual(data2.code, "INTERNAL_SERVER_ERROR");

  // Prisma P2002 unique constraint error translation
  const prismaP2002Err: any = new Error("Unique constraint failed on the fields: (`ownerGoogleId`)");
  prismaP2002Err.code = "P2002";
  prismaP2002Err.meta = { target: ["ownerGoogleId"] };
  const res3 = handleTenantError(prismaP2002Err);
  assert.strictEqual(res3.status, 409);
  const data3 = await res3.json();
  assert.strictEqual(data3.code, "DUPLICATE_RESOURCE");
});

test("requireTenantContext: strictly rejects spoofed session shopId belonging to another tenant", async () => {
  const victimShop = {
    id: "victim-shop-uuid",
    name: "Victim Wines",
    area: "Victim Area",
    ownerGoogleId: "victim-google-sub",
    userId: "victim-user-id",
  };

  const mockDb = {
    shop: {
      findFirst: async ({ where }: any) => {
        // If checking specific shopId, ensure owner conditions match
        if (where?.id === "victim-shop-uuid") {
          const ownerMatch = where.OR?.some(
            (c: any) =>
              c.ownerGoogleId === victimShop.ownerGoogleId ||
              c.userId === victimShop.userId
          );
          if (ownerMatch) return victimShop;
          return null;
        }
        // Attacker owns no shops
        return null;
      },
    },
  };

  // Attacker attempts to spoof session shopId to access victim's shop
  const attackerSession = {
    user: {
      id: "attacker-user-id",
      googleSub: "attacker-google-sub",
      shopId: "victim-shop-uuid", // SPOOFED
    },
  };

  // Must reject spoofed access and throw 404 because attacker owns no shop
  await assert.rejects(
    async () => {
      await requireTenantContext({
        session: attackerSession,
        prismaClient: mockDb,
      });
    },
    (err: any) => {
      assert.ok(err instanceof TenantError);
      assert.strictEqual(err.statusCode, 404);
      assert.strictEqual(err.code, "SHOP_NOT_FOUND");
      return true;
    }
  );
});

test("GET /api/shops/current: returns needsOnboarding: true for first-time Google user without falling back to demo shop", async () => {
  const { GET: handleCurrentShop } = await import(
    "../src/app/api/shops/current/route.ts"
  );

  const mockDb = {
    shop: {
      findFirst: async ({ where }: any) => {
        // Demo shop exists in DB, but does NOT match fresh Google user's credentials
        if (
          where?.OR?.some(
            (c: any) => c.ownerGoogleId === "demo-owner-google-sub-001"
          )
        ) {
          return {
            id: "demo-shop-id",
            name: "Jai Bhavani Wines",
            area: "Nawabpet",
            ownerGoogleId: "demo-owner-google-sub-001",
          };
        }
        return null;
      },
    },
  };

  const firstTimeGoogleSession = {
    user: {
      id: "new-google-user-id",
      googleSub: "new-google-sub-999",
      name: "New Google Shop Owner",
      email: "newowner@gmail.com",
    },
  };

  const req = new Request("http://localhost:3000/api/shops/current", {
    method: "GET",
  });
  const res = await handleCurrentShop(req, {
    session: firstTimeGoogleSession,
    prismaClient: mockDb,
  });

  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.strictEqual(body.authenticated, true);
  assert.strictEqual(body.needsOnboarding, true);
  assert.strictEqual(body.shop, null);
});

