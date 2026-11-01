// ==========================================
// Test Suite: Milestone 9 - Asynchronous Google Drive Sync Worker & Queue
// Wine Shop Retail Ledger System
// ==========================================

import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  GoogleDriveClient,
  DriveApiError,
  DriveAuthError,
  DriveRateLimitError,
  DriveServerError,
  createMultipartBody,
} from "../src/lib/drive/drive-client.ts";
import {
  processNextJob,
  processSyncJobs,
  serializeDailySheet,
  DEFAULT_MAX_RETRIES,
  DEFAULT_BASE_DELAY_MS,
} from "../src/workers/drive-sync-worker.ts";
import { POST as handlePostSyncRun } from "../src/app/api/sync/run/route.ts";
import { GET as handleGetSyncStatus } from "../src/app/api/sync/status/route.ts";

/**
 * Creates an in-memory mock Prisma client supporting Shop, Account,
 * DailySheet, SheetItem, Invoice, and SyncJob models.
 */
function createMockPrisma() {
  const shops: any[] = [];
  const accounts: any[] = [];
  const sheets: any[] = [];
  const sheetItems: any[] = [];
  const invoices: any[] = [];
  const syncJobs: any[] = [];

  const db: any = {
    _shops: shops,
    _accounts: accounts,
    _sheets: sheets,
    _sheetItems: sheetItems,
    _invoices: invoices,
    _syncJobs: syncJobs,

    shop: {
      create: async ({ data }: any) => {
        const record = {
          id: data.id || `shop-${shops.length + 1}`,
          gdriveRootFolderId: null,
          gdriveGenFolderId: null,
          gdriveInvFolderId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        shops.push(record);
        return { ...record };
      },
      findUnique: async ({ where }: any) => {
        if (where?.id) {
          const match = shops.find((s) => s.id === where.id);
          return match ? { ...match } : null;
        }
        if (where?.ownerGoogleId) {
          const match = shops.find((s) => s.ownerGoogleId === where.ownerGoogleId);
          return match ? { ...match } : null;
        }
        return null;
      },
      findFirst: async ({ where }: any) => {
        if (where?.id && where?.OR) {
          const match = shops.find((s) => s.id === where.id);
          if (!match) return null;
          const ownerMatch = where.OR.some(
            (cond: any) =>
              (cond.ownerGoogleId && match.ownerGoogleId === cond.ownerGoogleId) ||
              (cond.userId && match.userId === cond.userId)
          );
          return ownerMatch ? { ...match } : null;
        }
        if (where?.OR) {
          const match = shops.find((s) =>
            where.OR.some(
              (cond: any) =>
                (cond.ownerGoogleId && s.ownerGoogleId === cond.ownerGoogleId) ||
                (cond.userId && s.userId === cond.userId)
            )
          );
          return match ? { ...match } : null;
        }
        if (where?.ownerGoogleId) {
          const match = shops.find((s) => s.ownerGoogleId === where.ownerGoogleId);
          return match ? { ...match } : null;
        }
        if (where?.id) {
          const match = shops.find((s) => s.id === where.id);
          return match ? { ...match } : null;
        }
        return null;
      },
      update: async ({ where, data }: any) => {
        const idx = shops.findIndex((s) => s.id === where.id);
        if (idx === -1) throw new Error("Shop not found");
        shops[idx] = { ...shops[idx], ...data, updatedAt: new Date() };
        return { ...shops[idx] };
      },
      count: async () => shops.length,
    },

    account: {
      create: async ({ data }: any) => {
        const record = {
          id: data.id || `acc-${accounts.length + 1}`,
          ...data,
        };
        accounts.push(record);
        return { ...record };
      },
      findFirst: async ({ where }: any) => {
        if (where?.OR) {
          const match = accounts.find((a) => {
            const providerMatch = !where.provider || a.provider === where.provider;
            const condMatch = where.OR.some(
              (cond: any) =>
                (cond.providerAccountId && a.providerAccountId === cond.providerAccountId) ||
                (cond.userId && a.userId === cond.userId)
            );
            return providerMatch && condMatch;
          });
          return match ? { ...match } : null;
        }
        if (where?.providerAccountId) {
          const match = accounts.find((a) => a.providerAccountId === where.providerAccountId);
          return match ? { ...match } : null;
        }
        return null;
      },
      update: async ({ where, data }: any) => {
        const idx = accounts.findIndex((a) => a.id === where.id);
        if (idx === -1) throw new Error("Account not found");
        accounts[idx] = { ...accounts[idx], ...data };
        return { ...accounts[idx] };
      },
    },

    dailySheet: {
      create: async ({ data }: any) => {
        const record = {
          id: data.id || `sheet-${sheets.length + 1}`,
          totalSales: 0,
          expenses: 0,
          netCounterCash: 0,
          status: "DRAFT",
          version: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        sheets.push(record);
        return { ...record };
      },
      findUnique: async ({ where, include }: any) => {
        const match = sheets.find((s) => s.id === where.id);
        if (!match) return null;
        const res = { ...match };
        if (include?.items) {
          res.items = sheetItems.filter((i) => i.sheetId === match.id);
        }
        return res;
      },
      findFirst: async ({ where }: any) => {
        const match = sheets.find(
          (s) => s.shopId === where.shopId && (!where.sheetDate || s.sheetDate === where.sheetDate)
        );
        return match ? { ...match } : null;
      },
      update: async ({ where, data }: any) => {
        const idx = sheets.findIndex((s) => s.id === where.id);
        if (idx === -1) throw new Error("DailySheet not found");
        sheets[idx] = { ...sheets[idx], ...data, updatedAt: new Date() };
        return { ...sheets[idx] };
      },
    },

    sheetItem: {
      create: async ({ data }: any) => {
        const record = {
          id: data.id || `item-${sheetItems.length + 1}`,
          ...data,
        };
        sheetItems.push(record);
        return { ...record };
      },
      findMany: async ({ where }: any) => {
        return sheetItems.filter((i) => i.sheetId === where.sheetId);
      },
    },

    invoice: {
      create: async ({ data }: any) => {
        const record = {
          id: data.id || `inv-${invoices.length + 1}`,
          uploadDate: new Date(),
          ...data,
        };
        invoices.push(record);
        return { ...record };
      },
      findUnique: async ({ where, include }: any) => {
        const match = invoices.find((inv) => inv.id === where.id);
        if (!match) return null;
        const res = { ...match };
        if (include?.sheet) {
          res.sheet = sheets.find((s) => s.id === match.sheetId) || null;
        }
        return res;
      },
      update: async ({ where, data }: any) => {
        const idx = invoices.findIndex((inv) => inv.id === where.id);
        if (idx === -1) throw new Error("Invoice not found");
        invoices[idx] = { ...invoices[idx], ...data };
        return { ...invoices[idx] };
      },
    },

    syncJob: {
      create: async ({ data }: any) => {
        const record = {
          id: data.id || `job-${syncJobs.length + 1}`,
          status: data.status || "PENDING",
          attempts: data.attempts || 0,
          scheduledAt: data.scheduledAt || new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        syncJobs.push(record);
        return { ...record };
      },
      findUnique: async ({ where, include }: any) => {
        const match = syncJobs.find((j) => j.id === where.id);
        if (!match) return null;
        const res = { ...match };
        if (include?.shop) {
          res.shop = shops.find((s) => s.id === match.shopId) || null;
        }
        if (include?.sheet) {
          const s = sheets.find((sh) => sh.id === match.sheetId);
          if (s) {
            res.sheet = {
              ...s,
              items: include.sheet.include?.items
                ? sheetItems.filter((it) => it.sheetId === s.id)
                : [],
            };
          }
        }
        if (include?.invoice) {
          const inv = invoices.find((i) => i.id === match.invoiceId);
          if (inv) {
            res.invoice = {
              ...inv,
              sheet: include.invoice.include?.sheet
                ? sheets.find((s) => s.id === inv.sheetId)
                : null,
            };
          }
        }
        return res;
      },
      findFirst: async ({ where, orderBy }: any) => {
        let matches = syncJobs.filter((j) => {
          if (where.status && j.status !== where.status) return false;
          if (where.shopId && j.shopId !== where.shopId) return false;
          if (where.id && typeof where.id === "string" && j.id !== where.id) return false;
          if (where.id?.notIn && Array.isArray(where.id.notIn) && where.id.notIn.includes(j.id)) return false;
          if (where.scheduledAt?.lte) {
            const schedTime = new Date(j.scheduledAt).getTime();
            const maxTime = new Date(where.scheduledAt.lte).getTime();
            if (schedTime > maxTime) return false;
          }
          return true;
        });

        if (orderBy?.scheduledAt === "asc") {
          matches.sort(
            (a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
          );
        }

        return matches[0] ? { ...matches[0] } : null;
      },
      findMany: async ({ where }: any) => {
        return syncJobs.filter((j) => {
          if (where?.shopId && j.shopId !== where.shopId) return false;
          if (where?.status && j.status !== where.status) return false;
          return true;
        });
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < syncJobs.length; i++) {
          const j = syncJobs[i];
          if (where.id && j.id !== where.id) continue;
          if (where.status && j.status !== where.status) continue;
          if (where.updatedAt?.lt) {
            const upTime = new Date(j.updatedAt).getTime();
            const minTime = new Date(where.updatedAt.lt).getTime();
            if (upTime >= minTime) continue;
          }
          syncJobs[i] = { ...j, ...data, updatedAt: new Date() };
          count++;
        }
        return { count };
      },
      update: async ({ where, data }: any) => {
        const idx = syncJobs.findIndex((j) => j.id === where.id);
        if (idx === -1) throw new Error("SyncJob not found");
        syncJobs[idx] = { ...syncJobs[idx], ...data, updatedAt: new Date() };
        return { ...syncJobs[idx] };
      },
      count: async ({ where }: any) => {
        let matches = syncJobs;
        if (where?.shopId) matches = matches.filter((j) => j.shopId === where.shopId);
        if (where?.status) matches = matches.filter((j) => j.status === where.status);
        return matches.length;
      },
    },
  };

  return db;
}

/**
 * Creates a mock PDF Buffer with valid %PDF magic header.
 */
function createMockPdf(content = "Test Challan PDF"): Buffer {
  return Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Title (${content}) >>\nendobj\n%%EOF`);
}

/**
 * Builds a simulated Google Drive API + Token endpoint fetchFn
 */
function createMockDriveFetch(options: {
  failWith401Count?: number;
  failWith429Count?: number;
  failWith500Count?: number;
  failRefresh?: boolean;
} = {}) {
  let remaining401 = options.failWith401Count ?? 0;
  let remaining429 = options.failWith429Count ?? 0;
  let remaining500 = options.failWith500Count ?? 0;
  let refreshCalls = 0;
  let fileIdCounter = 100;
  let folderIdCounter = 500;

  const createdFolders: Array<{ id: string; name: string; parentId?: string }> = [];
  const createdFiles: Array<{ id: string; name: string; content?: any; parentId?: string }> = [];

  const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === "string" ? input : input.toString();

    // 1. Google OAuth Token Endpoint
    if (urlStr.includes("/token")) {
      refreshCalls++;
      if (options.failRefresh) {
        return new Response(JSON.stringify({ error: "invalid_grant" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          access_token: `refreshed-access-token-${refreshCalls}`,
          expires_in: 3600,
          token_type: "Bearer",
        }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }
      );
    }

    // 2. Simulated 401 Unauthorized
    if (remaining401 > 0) {
      remaining401--;
      return new Response(JSON.stringify({ error: "Invalid Credentials", code: 401 }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    }

    // 3. Simulated 429 Too Many Requests
    if (remaining429 > 0) {
      remaining429--;
      return new Response(JSON.stringify({ error: "User Rate Limit Exceeded", code: 429 }), {
        status: 429,
        headers: { "Content-Type": "application/json" },
      });
    }

    // 4. Simulated 500 Server Error
    if (remaining500 > 0) {
      remaining500--;
      return new Response(JSON.stringify({ error: "Backend Server Error", code: 500 }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }

    // 5. Google Drive API Upload Endpoint (Check before /drive/v3/files to avoid substring match)
    if (urlStr.includes("/upload/drive/v3/files")) {
      const method = init?.method || "POST";

      if (method === "PATCH") {
        // Overwrite / Update existing file
        const fileIdMatch = urlStr.match(/\/files\/([^\/\?]+)/);
        const existingId = fileIdMatch ? fileIdMatch[1] : `updated-${fileIdCounter++}`;
        return new Response(JSON.stringify({ id: existingId }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (method === "POST") {
        // Multipart creation
        const newFileId = `file-${fileIdCounter++}`;
        createdFiles.push({ id: newFileId, name: "uploaded-file" });
        return new Response(JSON.stringify({ id: newFileId }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    // 6. Google Drive API v3 Files Endpoint
    if (urlStr.includes("/drive/v3/files")) {
      const method = init?.method || "GET";

      if (method === "GET") {
        // Folder or file search query
        const urlObj = new URL(urlStr);
        const q = urlObj.searchParams.get("q") || "";

        // Extract folder name from q
        const nameMatch = q.match(/name\s*=\s*'([^']+)'/);
        const targetName = nameMatch ? nameMatch[1] : null;

        // Check in created folders
        const folderMatch = createdFolders.find((f) => f.name === targetName);
        if (folderMatch) {
          return new Response(
            JSON.stringify({ files: [{ id: folderMatch.id, name: folderMatch.name }] }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        // Check in created files
        const fileMatch = createdFiles.find((f) => f.name === targetName);
        if (fileMatch) {
          return new Response(
            JSON.stringify({ files: [{ id: fileMatch.id, name: fileMatch.name }] }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }

        return new Response(JSON.stringify({ files: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      if (method === "POST") {
        // Create folder
        const body = JSON.parse((init?.body as string) || "{}");
        const folderId = `folder-${folderIdCounter++}`;
        createdFolders.push({ id: folderId, name: body.name, parentId: body.parents?.[0] });
        return new Response(JSON.stringify({ id: folderId, name: body.name }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  return {
    mockFetch,
    getRefreshCalls: () => refreshCalls,
    createdFolders,
    createdFiles,
  };
}

// =============================================================
// TEST SUITE: Milestone 9 - Drive Sync & Worker Queue
// =============================================================

test("GoogleDriveClient: provisions folder hierarchy and caches IDs on Shop", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: {
      id: "shop-1",
      ownerGoogleId: "google-user-1",
      name: "Jai Bhavani Wines",
      area: "Nawabpet",
    },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      userId: "user-1",
      provider: "google",
      providerAccountId: "google-user-1",
      access_token: "mock-valid-token",
      refresh_token: "mock-refresh-token",
    },
  });

  const { mockFetch, createdFolders } = createMockDriveFetch();
  const client = new GoogleDriveClient({ fetchFn: mockFetch });

  const shop = await db.shop.findUnique({ where: { id: "shop-1" } });
  assert.strictEqual(shop.gdriveRootFolderId, null);
  assert.strictEqual(shop.gdriveGenFolderId, null);
  assert.strictEqual(shop.gdriveInvFolderId, null);

  // 1. Provision hierarchy for the first time
  const folders = await client.provisionHierarchy(shop, db);

  assert.ok(folders.rootFolderId);
  assert.ok(folders.genFolderId);
  assert.ok(folders.invFolderId);

  // Verify created folders: WineShopStock, Generated, Invoices
  assert.strictEqual(createdFolders.length, 3);
  assert.ok(createdFolders.some((f) => f.name === "WineShopStock"));
  assert.ok(createdFolders.some((f) => f.name === "Generated"));
  assert.ok(createdFolders.some((f) => f.name === "Invoices"));

  // Verify caching in Database on Shop model
  const updatedShop = await db.shop.findUnique({ where: { id: "shop-1" } });
  assert.strictEqual(updatedShop.gdriveRootFolderId, folders.rootFolderId);
  assert.strictEqual(updatedShop.gdriveGenFolderId, folders.genFolderId);
  assert.strictEqual(updatedShop.gdriveInvFolderId, folders.invFolderId);

  // 2. Subsequent call reuses cached folder IDs without making extra API calls
  const foldersAgain = await client.provisionHierarchy(updatedShop, db);
  assert.strictEqual(foldersAgain.rootFolderId, folders.rootFolderId);
  assert.strictEqual(foldersAgain.genFolderId, folders.genFolderId);
  assert.strictEqual(foldersAgain.invFolderId, folders.invFolderId);
  // Folder list should not have grown
  assert.strictEqual(createdFolders.length, 3);
});

test("GoogleDriveClient: auto-recovers from HTTP 401 via token refresh and retries successfully", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: {
      id: "shop-1",
      ownerGoogleId: "google-user-1",
      name: "Shop 1",
      area: "Area 1",
    },
  });
  const account = await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-user-1",
      access_token: "expired-stale-token",
      refresh_token: "valid-offline-refresh-token",
    },
  });

  // Simulate Drive returning 401 on the first call
  const { mockFetch, getRefreshCalls } = createMockDriveFetch({ failWith401Count: 1 });
  const client = new GoogleDriveClient({ fetchFn: mockFetch });

  const shop = await db.shop.findUnique({ where: { id: "shop-1" } });
  const folders = await client.provisionHierarchy(shop, db);

  // Assert that token refresh endpoint was called
  assert.strictEqual(getRefreshCalls(), 1);

  // Assert that new access_token was persisted to DB Account table
  const refreshedAccount = await db.account.findFirst({
    where: { providerAccountId: "google-user-1" },
  });
  assert.strictEqual(refreshedAccount.access_token, "refreshed-access-token-1");
  assert.ok(refreshedAccount.expires_at > Math.floor(Date.now() / 1000));

  // The request eventually succeeded despite initial 401
  assert.ok(folders.rootFolderId);
});

test("GoogleDriveClient: throws DriveAuthError if refresh_token is missing when 401 occurs", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: {
      id: "shop-1",
      ownerGoogleId: "google-user-1",
      name: "Shop 1",
      area: "Area 1",
    },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-user-1",
      access_token: "bad-token",
      refresh_token: null, // No refresh token
    },
  });

  const { mockFetch } = createMockDriveFetch({ failWith401Count: 1 });
  const client = new GoogleDriveClient({ fetchFn: mockFetch });

  const shop = await db.shop.findUnique({ where: { id: "shop-1" } });
  await assert.rejects(
    async () => {
      await client.provisionHierarchy(shop, db);
    },
    (err: any) => err instanceof DriveAuthError && err.statusCode === 401
  );
});

test("Worker: processes SHEET_JSON job, serializes sheet, uploads to Drive, and updates DailySheet.gdriveFileId", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: {
      id: "shop-1",
      ownerGoogleId: "google-user-1",
      name: "Jai Bhavani Wines",
      area: "Nawabpet",
    },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-user-1",
      access_token: "valid-token",
      refresh_token: "refresh-token",
    },
  });

  const sheet = await db.dailySheet.create({
    data: {
      id: "sheet-1",
      shopId: "shop-1",
      sheetDate: "2026-01-24",
      totalSales: 6800,
      expenses: 300,
      netCounterCash: 6500,
      status: "GENERATED",
      version: 2,
    },
  });

  await db.sheetItem.create({
    data: {
      sheetId: "sheet-1",
      brandId: "brand-1",
      brandName: "Johny Walker",
      size: "Q",
      obStock: 5,
      received: 10,
      totalStock: 15,
      cbStock: 12,
      sales: 3,
      rate: 1500,
      amount: 4500,
    },
  });

  const job = await db.syncJob.create({
    data: {
      id: "job-1",
      shopId: "shop-1",
      sheetId: "sheet-1",
      jobType: "SHEET_JSON",
      status: "PENDING",
      scheduledAt: new Date(Date.now() - 1000), // Ready to run
    },
  });

  const { mockFetch, createdFolders, createdFiles } = createMockDriveFetch();
  const driveClient = new GoogleDriveClient({ fetchFn: mockFetch });

  const result = await processNextJob({
    shopId: "shop-1",
    prismaClient: db,
    driveClient,
  });

  assert.strictEqual(result.processed, true);
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.status, "COMPLETED");
  assert.ok(result.fileId);

  // Assert DailySheet was updated with gdriveFileId
  const updatedSheet = await db.dailySheet.findUnique({ where: { id: "sheet-1" } });
  assert.strictEqual(updatedSheet.gdriveFileId, result.fileId);

  // Assert SyncJob was marked COMPLETED
  const updatedJob = await db.syncJob.findUnique({ where: { id: "job-1" } });
  assert.strictEqual(updatedJob.status, "COMPLETED");
  assert.strictEqual(updatedJob.lastError, null);

  // Assert year/month folders were created: "2026", "01"
  assert.ok(createdFolders.some((f) => f.name === "2026"));
  assert.ok(createdFolders.some((f) => f.name === "01"));
});

test("Worker: serializeDailySheet formats standardized accounting JSON", () => {
  const shop = {
    id: "shop-1",
    name: "Royal Wines",
    area: "Station Road",
    ownerGoogleId: "google-1",
  };
  const sheet = {
    id: "sheet-1",
    sheetDate: "2026-01-25",
    status: "GENERATED",
    version: 3,
    totalSales: 12400,
    expenses: 400,
    netCounterCash: 12000,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const items = [
    {
      id: "item-1",
      brandId: "b-1",
      brandName: "Blenders Pride",
      size: "Q",
      obStock: 10,
      received: 20,
      totalStock: 30,
      cbStock: 25,
      sales: 5,
      rate: 1100,
      amount: 5500,
    },
  ];

  const payload = serializeDailySheet({ sheet, shop, items });

  assert.strictEqual(payload.schemaVersion, "1.0");
  assert.strictEqual(payload.shop.id, "shop-1");
  assert.strictEqual(payload.shop.name, "Royal Wines");
  assert.strictEqual(payload.sheet.sheetDate, "2026-01-25");
  assert.strictEqual(payload.sheet.financials.totalSales, 12400);
  assert.strictEqual(payload.sheet.financials.netCounterCash, 12000);
  assert.strictEqual(payload.items.length, 1);
  assert.strictEqual(payload.items[0].brandName, "Blenders Pride");
  assert.strictEqual(payload.items[0].sales, 5);
});

test("Worker: processes INVOICE_PDF job, reads disk file, uploads to Drive, and updates Invoice.gdriveFileId", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: {
      id: "shop-1",
      ownerGoogleId: "google-user-1",
      name: "Shop 1",
      area: "Area 1",
    },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-user-1",
      access_token: "valid-token",
      refresh_token: "refresh-token",
    },
  });

  const sheet = await db.dailySheet.create({
    data: {
      id: "sheet-1",
      shopId: "shop-1",
      sheetDate: "2026-01-24",
    },
  });

  // Create temporary invoice on disk
  const testDir = path.join(process.cwd(), "uploads", "invoices", "2026", "01");
  await fs.promises.mkdir(testDir, { recursive: true });
  const testFileHash = "abcdef0123456789abcdef0123456789";
  const tempFileName = `2026-01-24_${testFileHash.slice(0, 12)}_Depot_Challan.pdf`;
  const tempFilePath = path.join(testDir, tempFileName);
  const pdfBytes = createMockPdf("Depot Challan Real Disk Content");
  await fs.promises.writeFile(tempFilePath, pdfBytes);

  try {
    const invoice = await db.invoice.create({
      data: {
        id: "inv-1",
        sheetId: "sheet-1",
        shopId: "shop-1",
        filename: "Depot_Challan.pdf",
        fileHash: testFileHash,
        fileSize: pdfBytes.length,
      },
    });

    const job = await db.syncJob.create({
      data: {
        id: "job-pdf-1",
        shopId: "shop-1",
        sheetId: "sheet-1",
        invoiceId: invoice.id,
        jobType: "INVOICE_PDF",
        status: "PENDING",
        payload: {
          filename: "Depot_Challan.pdf",
          fileHash: testFileHash,
          filePath: tempFilePath,
          sheetDate: "2026-01-24",
        },
        scheduledAt: new Date(Date.now() - 1000),
      },
    });

    const { mockFetch, createdFolders } = createMockDriveFetch();
    const driveClient = new GoogleDriveClient({ fetchFn: mockFetch });

    const result = await processNextJob({
      shopId: "shop-1",
      prismaClient: db,
      driveClient,
    });

    assert.strictEqual(result.processed, true);
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.status, "COMPLETED");
    assert.ok(result.fileId);

    // Verify Invoice was updated with gdriveFileId
    const updatedInvoice = await db.invoice.findUnique({ where: { id: "inv-1" } });
    assert.strictEqual(updatedInvoice.gdriveFileId, result.fileId);

    // Verify SyncJob is COMPLETED
    const updatedJob = await db.syncJob.findUnique({ where: { id: "job-pdf-1" } });
    assert.strictEqual(updatedJob.status, "COMPLETED");

    // Verify Invoices hierarchy created
    assert.ok(createdFolders.some((f) => f.name === "Invoices"));
  } finally {
    // Clean up temporary disk file
    try {
      await fs.promises.unlink(tempFilePath);
    } catch {}
  }
});

test("Worker: handles rate limit (429) & transient errors with exponential backoff scheduling", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: {
      id: "shop-1",
      ownerGoogleId: "google-user-1",
      name: "Shop 1",
      area: "Area 1",
    },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-user-1",
      access_token: "valid-token",
      refresh_token: "refresh-token",
    },
  });
  await db.dailySheet.create({
    data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" },
  });

  const job = await db.syncJob.create({
    data: {
      id: "job-rate-limit",
      shopId: "shop-1",
      sheetId: "sheet-1",
      jobType: "SHEET_JSON",
      status: "PENDING",
      attempts: 0,
      scheduledAt: new Date(1000000),
    },
  });

  // Drive API returns 429 Too Many Requests
  const { mockFetch } = createMockDriveFetch({ failWith429Count: 2 });
  const driveClient = new GoogleDriveClient({ fetchFn: mockFetch });

  const now = new Date(2000000);
  const baseDelayMs = 1000;

  // 1st transient failure: attempts becomes 1, delay = 2^1 * 1000ms = 2000ms
  const outcome1 = await processNextJob({
    shopId: "shop-1",
    prismaClient: db,
    driveClient,
    now,
    baseDelayMs,
  });

  assert.strictEqual(outcome1.processed, true);
  assert.strictEqual(outcome1.success, false);
  assert.strictEqual(outcome1.status, "PENDING");
  assert.strictEqual(outcome1.attempts, 1);
  assert.strictEqual(outcome1.scheduledAt?.getTime(), 2000000 + 2000);

  const updatedJob1 = await db.syncJob.findUnique({ where: { id: "job-rate-limit" } });
  assert.strictEqual(updatedJob1.status, "PENDING");
  assert.strictEqual(updatedJob1.attempts, 1);
  assert.strictEqual(new Date(updatedJob1.scheduledAt).getTime(), 2000000 + 2000);
  assert.ok(updatedJob1.lastError?.includes("429"));

  // 2nd transient failure: attempts becomes 2, delay = 2^2 * 1000ms = 4000ms
  const now2 = new Date(2002500); // 2500ms later (past scheduledAt)
  const outcome2 = await processNextJob({
    shopId: "shop-1",
    prismaClient: db,
    driveClient,
    now: now2,
    baseDelayMs,
  });

  assert.strictEqual(outcome2.processed, true);
  assert.strictEqual(outcome2.success, false);
  assert.strictEqual(outcome2.status, "PENDING");
  assert.strictEqual(outcome2.attempts, 2);
  assert.strictEqual(outcome2.scheduledAt?.getTime(), 2002500 + 4000);

  const updatedJob2 = await db.syncJob.findUnique({ where: { id: "job-rate-limit" } });
  assert.strictEqual(updatedJob2.attempts, 2);
  assert.strictEqual(new Date(updatedJob2.scheduledAt).getTime(), 2002500 + 4000);
});

test("Worker: transitions job status to FAILED when attempts reach maxRetries threshold", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: {
      id: "shop-1",
      ownerGoogleId: "google-user-1",
      name: "Shop 1",
      area: "Area 1",
    },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-user-1",
      access_token: "valid-token",
      refresh_token: "refresh-token",
    },
  });
  await db.dailySheet.create({
    data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" },
  });

  // Job already at 4 attempts; maxRetries is 5
  await db.syncJob.create({
    data: {
      id: "job-max-retries",
      shopId: "shop-1",
      sheetId: "sheet-1",
      jobType: "SHEET_JSON",
      status: "PENDING",
      attempts: 4,
      scheduledAt: new Date(1000),
    },
  });

  // Simulated server error (500)
  const { mockFetch } = createMockDriveFetch({ failWith500Count: 1 });
  const driveClient = new GoogleDriveClient({ fetchFn: mockFetch });

  const outcome = await processNextJob({
    shopId: "shop-1",
    prismaClient: db,
    driveClient,
    maxRetries: 5,
    now: new Date(2000),
  });

  assert.strictEqual(outcome.processed, true);
  assert.strictEqual(outcome.success, false);
  assert.strictEqual(outcome.status, "FAILED");
  assert.strictEqual(outcome.attempts, 5);
  assert.ok(outcome.error?.includes("500"));

  const failedJob = await db.syncJob.findUnique({ where: { id: "job-max-retries" } });
  assert.strictEqual(failedJob.status, "FAILED");
  assert.strictEqual(failedJob.attempts, 5);
  assert.ok(failedJob.lastError?.includes("500"));
});

test("Worker: processSyncJobs drains multiple pending jobs in queue up to limit", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: {
      id: "shop-1",
      ownerGoogleId: "google-user-1",
      name: "Shop 1",
      area: "Area 1",
    },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-user-1",
      access_token: "valid-token",
      refresh_token: "refresh-token",
    },
  });

  for (let i = 1; i <= 3; i++) {
    await db.dailySheet.create({
      data: { id: `sheet-${i}`, shopId: "shop-1", sheetDate: `2026-01-2${i}` },
    });
    await db.syncJob.create({
      data: {
        id: `job-${i}`,
        shopId: "shop-1",
        sheetId: `sheet-${i}`,
        jobType: "SHEET_JSON",
        status: "PENDING",
        scheduledAt: new Date(Date.now() - 1000 * (4 - i)),
      },
    });
  }

  const { mockFetch } = createMockDriveFetch();
  const driveClient = new GoogleDriveClient({ fetchFn: mockFetch });

  // Process up to 2 jobs
  const batch1 = await processSyncJobs({
    shopId: "shop-1",
    limit: 2,
    prismaClient: db,
    driveClient,
  });

  assert.strictEqual(batch1.processedCount, 2);
  assert.strictEqual(batch1.successCount, 2);
  assert.strictEqual(batch1.failureCount, 0);

  // 1 remaining pending job in queue
  const remainingCount = await db.syncJob.count({
    where: { shopId: "shop-1", status: "PENDING" },
  });
  assert.strictEqual(remainingCount, 1);

  // Process remaining
  const batch2 = await processSyncJobs({
    shopId: "shop-1",
    limit: 5,
    prismaClient: db,
    driveClient,
  });

  assert.strictEqual(batch2.processedCount, 1);
  assert.strictEqual(batch2.successCount, 1);

  const finalPending = await db.syncJob.count({
    where: { shopId: "shop-1", status: "PENDING" },
  });
  assert.strictEqual(finalPending, 0);
});

test("POST /api/sync/run: triggers worker pass with tenant verification or cron authorization", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: {
      id: "shop-1",
      ownerGoogleId: "user-1",
      name: "Shop 1",
      area: "Area 1",
    },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "user-1",
      access_token: "token",
      refresh_token: "refresh",
    },
  });
  await db.dailySheet.create({
    data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" },
  });
  await db.syncJob.create({
    data: {
      id: "job-1",
      shopId: "shop-1",
      sheetId: "sheet-1",
      jobType: "SHEET_JSON",
      status: "PENDING",
      scheduledAt: new Date(Date.now() - 5000),
    },
  });

  const { mockFetch } = createMockDriveFetch();
  const driveClient = new GoogleDriveClient({ fetchFn: mockFetch });

  // 1. Unauthenticated request without session or cron secret is rejected with 401
  const unauthReq = new Request("http://localhost:3000/api/sync/run", { method: "POST" });
  const unauthRes = await handlePostSyncRun(unauthReq, {}, { prismaClient: db, driveClient });
  assert.strictEqual(unauthRes.status, 401);

  // 2. Authenticated tenant triggers run successfully
  const authReq = new Request("http://localhost:3000/api/sync/run", { method: "POST" });
  const session = { user: { googleSub: "user-1" } };
  const authRes = await handlePostSyncRun(
    authReq,
    {},
    { session, prismaClient: db, driveClient }
  );

  assert.strictEqual(authRes.status, 200);
  const authData = await authRes.json();
  assert.strictEqual(authData.success, true);
  assert.strictEqual(authData.shopId, "shop-1");
  assert.strictEqual(authData.processedCount, 1);
  assert.strictEqual(authData.successCount, 1);

  // 3. Cron trigger using x-cron-secret header
  process.env.CRON_SECRET = "super-secret-cron-key";
  try {
    // Add another pending job
    await db.syncJob.create({
      data: {
        id: "job-cron",
        shopId: "shop-1",
        sheetId: "sheet-1",
        jobType: "SHEET_JSON",
        status: "PENDING",
        scheduledAt: new Date(Date.now() - 5000),
      },
    });

    const cronReq = new Request("http://localhost:3000/api/sync/run?shopId=shop-1", {
      method: "POST",
      headers: {
        "x-cron-secret": "super-secret-cron-key",
      },
    });
    const cronRes = await handlePostSyncRun(cronReq, {}, { prismaClient: db, driveClient });
    assert.strictEqual(cronRes.status, 200);
    const cronData = await cronRes.json();
    assert.strictEqual(cronData.success, true);
    assert.strictEqual(cronData.processedCount, 1);
  } finally {
    delete process.env.CRON_SECRET;
  }
});

test("GET /api/sync/status: returns outbox queue counts with tenant isolation", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: {
      id: "shop-1",
      ownerGoogleId: "user-1",
      name: "Shop 1",
      area: "Area 1",
    },
  });
  await db.shop.create({
    data: {
      id: "shop-2",
      ownerGoogleId: "user-2",
      name: "Shop 2",
      area: "Area 2",
    },
  });

  // Shop 1 jobs
  await db.syncJob.create({ data: { shopId: "shop-1", jobType: "SHEET_JSON", status: "PENDING" } });
  await db.syncJob.create({ data: { shopId: "shop-1", jobType: "SHEET_JSON", status: "PENDING" } });
  await db.syncJob.create({ data: { shopId: "shop-1", jobType: "INVOICE_PDF", status: "PROCESSING" } });
  await db.syncJob.create({ data: { shopId: "shop-1", jobType: "SHEET_JSON", status: "COMPLETED" } });
  await db.syncJob.create({ data: { shopId: "shop-1", jobType: "SHEET_JSON", status: "FAILED" } });

  // Shop 2 jobs (must not leak into Shop 1 stats)
  await db.syncJob.create({ data: { shopId: "shop-2", jobType: "SHEET_JSON", status: "PENDING" } });

  const session = { user: { googleSub: "user-1" } };
  const req = new Request("http://localhost:3000/api/sync/status", { method: "GET" });
  const res = await handleGetSyncStatus(req, {}, { session, prismaClient: db });

  assert.strictEqual(res.status, 200);
  const data = await res.json();

  assert.strictEqual(data.shopId, "shop-1");
  assert.strictEqual(data.pendingCount, 2);
  assert.strictEqual(data.processingCount, 1);
  assert.strictEqual(data.completedCount, 1);
  assert.strictEqual(data.failedCount, 1);
  assert.strictEqual(data.totalCount, 5);
});

test("createMultipartBody: generates RFC 2046 compliant multipart payload", () => {
  const metadata = { name: "test.json", mimeType: "application/json" };
  const content = Buffer.from('{"hello":"world"}', "utf-8");

  const { boundary, bodyBuffer } = createMultipartBody(metadata, "application/json", content);

  assert.ok(boundary.startsWith("-------WineShopSync"));
  const text = bodyBuffer.toString("utf-8");
  assert.ok(text.includes(`--${boundary}`));
  assert.ok(text.includes('Content-Type: application/json; charset=UTF-8'));
  assert.ok(text.includes('"name":"test.json"'));
  assert.ok(text.includes('{"hello":"world"}'));
  assert.ok(text.includes(`--${boundary}--`));
});

test("Worker: SHEET_JSON overwrites existing Drive file via PATCH media upload", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: {
      id: "shop-1",
      ownerGoogleId: "google-1",
      gdriveRootFolderId: "root-1",
      gdriveGenFolderId: "gen-1",
      gdriveInvFolderId: "inv-1",
    },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-1",
      access_token: "token",
      refresh_token: "refresh",
    },
  });
  await db.dailySheet.create({
    data: {
      id: "sheet-1",
      shopId: "shop-1",
      sheetDate: "2026-01-24",
      gdriveFileId: "existing-drive-file-999",
    },
  });
  await db.syncJob.create({
    data: {
      id: "job-overwrite",
      shopId: "shop-1",
      sheetId: "sheet-1",
      jobType: "SHEET_JSON",
      status: "PENDING",
      scheduledAt: new Date(Date.now() - 1000),
    },
  });

  let patchCalled = false;
  const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === "string" ? input : input.toString();
    if (init?.method === "PATCH" && urlStr.includes("/files/existing-drive-file-999")) {
      patchCalled = true;
      return new Response(JSON.stringify({ id: "existing-drive-file-999" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    // Subfolder check
    if (urlStr.includes("/drive/v3/files")) {
      return new Response(JSON.stringify({ files: [{ id: "month-folder-1", name: "01" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ id: "fallback" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const driveClient = new GoogleDriveClient({ fetchFn: mockFetch });
  const result = await processNextJob({
    shopId: "shop-1",
    prismaClient: db,
    driveClient,
  });

  assert.strictEqual(result.processed, true);
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.fileId, "existing-drive-file-999");
  assert.strictEqual(patchCalled, true);
});

test("Worker: recovers when existing Drive file returns 404 on PATCH and creates new file", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: {
      id: "shop-1",
      ownerGoogleId: "google-1",
      gdriveRootFolderId: "root-1",
      gdriveGenFolderId: "gen-1",
      gdriveInvFolderId: "inv-1",
    },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-1",
      access_token: "token",
      refresh_token: "refresh",
    },
  });
  await db.dailySheet.create({
    data: {
      id: "sheet-1",
      shopId: "shop-1",
      sheetDate: "2026-01-24",
      gdriveFileId: "deleted-remote-file-id",
    },
  });
  await db.syncJob.create({
    data: {
      id: "job-recover-404",
      shopId: "shop-1",
      sheetId: "sheet-1",
      jobType: "SHEET_JSON",
      status: "PENDING",
      scheduledAt: new Date(Date.now() - 1000),
    },
  });

  let multipartPostCalled = false;
  const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === "string" ? input : input.toString();
    if (init?.method === "PATCH") {
      // Remote file was deleted in user's Drive -> 404
      return new Response(JSON.stringify({ error: "File not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (init?.method === "POST" && urlStr.includes("/upload/drive/v3/files")) {
      multipartPostCalled = true;
      return new Response(JSON.stringify({ id: "new-recreated-file-id" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (urlStr.includes("/drive/v3/files")) {
      return new Response(JSON.stringify({ files: [{ id: "month-folder-1", name: "01" }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ id: "fallback" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const driveClient = new GoogleDriveClient({ fetchFn: mockFetch });
  const result = await processNextJob({
    shopId: "shop-1",
    prismaClient: db,
    driveClient,
  });

  assert.strictEqual(result.processed, true);
  assert.strictEqual(result.success, true);
  assert.strictEqual(result.fileId, "new-recreated-file-id");
  assert.strictEqual(multipartPostCalled, true);

  // DailySheet is updated with the new ID
  const sheet = await db.dailySheet.findUnique({ where: { id: "sheet-1" } });
  assert.strictEqual(sheet.gdriveFileId, "new-recreated-file-id");
});

test("Worker: handles missing local PDF file gracefully and schedules backoff", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: {
      id: "shop-1",
      ownerGoogleId: "google-1",
      gdriveRootFolderId: "root-1",
      gdriveGenFolderId: "gen-1",
      gdriveInvFolderId: "inv-1",
    },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-1",
      access_token: "token",
      refresh_token: "refresh",
    },
  });
  await db.dailySheet.create({
    data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" },
  });
  const invoice = await db.invoice.create({
    data: {
      id: "inv-missing-file",
      sheetId: "sheet-1",
      shopId: "shop-1",
      filename: "Ghost_Invoice.pdf",
      fileHash: "99999999999999999999999999999999",
      fileSize: 1024,
    },
  });
  await db.syncJob.create({
    data: {
      id: "job-ghost-pdf",
      shopId: "shop-1",
      sheetId: "sheet-1",
      invoiceId: invoice.id,
      jobType: "INVOICE_PDF",
      status: "PENDING",
      payload: {
        filePath: "/non/existent/path/Ghost_Invoice.pdf",
        sheetDate: "2026-01-24",
      },
      scheduledAt: new Date(Date.now() - 1000),
    },
  });

  const driveClient = new GoogleDriveClient();
  const result = await processNextJob({
    shopId: "shop-1",
    prismaClient: db,
    driveClient,
  });

  assert.strictEqual(result.processed, true);
  assert.strictEqual(result.success, false);
  assert.strictEqual(result.status, "PENDING");
  assert.ok(result.error?.includes("Invoice PDF file not found"));
});

test("Worker: strictly ignores future scheduled jobs when scheduledAt > now", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "google-1" } });
  await db.syncJob.create({
    data: {
      id: "future-job",
      shopId: "shop-1",
      jobType: "SHEET_JSON",
      status: "PENDING",
      scheduledAt: new Date(Date.now() + 60000), // 1 minute in the future
    },
  });

  const result = await processNextJob({
    shopId: "shop-1",
    prismaClient: db,
    now: new Date(),
  });

  assert.strictEqual(result.processed, false);
  const job = await db.syncJob.findUnique({ where: { id: "future-job" } });
  assert.strictEqual(job.status, "PENDING");
});

test("Worker: strictly isolates queue processing by shopId", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-A", ownerGoogleId: "google-A" } });
  await db.shop.create({ data: { id: "shop-B", ownerGoogleId: "google-B" } });
  await db.syncJob.create({
    data: {
      id: "job-shop-B",
      shopId: "shop-B",
      jobType: "SHEET_JSON",
      status: "PENDING",
      scheduledAt: new Date(Date.now() - 1000),
    },
  });

  // Run worker pass specifically for Shop A -> should not pick up Shop B's job
  const result = await processNextJob({
    shopId: "shop-A",
    prismaClient: db,
  });

  assert.strictEqual(result.processed, false);
});

test("GoogleDriveClient: proactively refreshes expired access token before API call", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "google-1" } });
  // Account with token that expired 10 minutes ago
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-1",
      access_token: "expired-token",
      refresh_token: "valid-refresh-token",
      expires_at: Math.floor(Date.now() / 1000) - 600,
    },
  });

  let refreshCalled = false;
  const mockFetch = async (input: RequestInfo | URL): Promise<Response> => {
    const urlStr = typeof input === "string" ? input : input.toString();
    if (urlStr.includes("/token")) {
      refreshCalled = true;
      return new Response(
        JSON.stringify({
          access_token: "proactively-refreshed-token",
          expires_in: 3600,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(JSON.stringify({ files: [{ id: "f-1", name: "WineShopStock" }] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const client = new GoogleDriveClient({ fetchFn: mockFetch });
  const shop = await db.shop.findUnique({ where: { id: "shop-1" } });
  const token = await client.getValidAccessToken(shop, db);

  assert.strictEqual(refreshCalled, true);
  assert.strictEqual(token, "proactively-refreshed-token");
});

test("POST /api/sync/run: rejects unauthorized cron request when secret is wrong", async () => {
  const db = createMockPrisma();
  process.env.CRON_SECRET = "super-secret-key";

  try {
    const req = new Request("http://localhost:3000/api/sync/run", {
      method: "POST",
      headers: {
        "x-cron-secret": "wrong-secret-key",
      },
    });

    const res = await handlePostSyncRun(req, {}, { prismaClient: db });
    assert.strictEqual(res.status, 401);
  } finally {
    delete process.env.CRON_SECRET;
  }
});

test("GET /api/sync/status: rejects unauthenticated user with 401 Unauthorized", async () => {
  const db = createMockPrisma();
  const req = new Request("http://localhost:3000/api/sync/status", { method: "GET" });
  const res = await handleGetSyncStatus(req, {}, { session: null, prismaClient: db });
  assert.strictEqual(res.status, 401);
});

test("Worker: concurrent claiming avoids lock starvation and processes next eligible job", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: { id: "shop-1", ownerGoogleId: "google-1" },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-1",
      access_token: "token",
      refresh_token: "refresh",
    },
  });
  await db.dailySheet.create({
    data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" },
  });
  await db.dailySheet.create({
    data: { id: "sheet-2", shopId: "shop-1", sheetDate: "2026-01-25" },
  });

  // Create Job 1 and Job 2
  await db.syncJob.create({
    data: {
      id: "job-1",
      shopId: "shop-1",
      sheetId: "sheet-1",
      jobType: "SHEET_JSON",
      status: "PENDING",
      scheduledAt: new Date(1000),
    },
  });
  await db.syncJob.create({
    data: {
      id: "job-2",
      shopId: "shop-1",
      sheetId: "sheet-2",
      jobType: "SHEET_JSON",
      status: "PENDING",
      scheduledAt: new Date(2000),
    },
  });

  // Simulate Worker A claiming Job 1 first by making updateMany reject job-1
  let job1Claimed = false;
  const originalUpdateMany = db.syncJob.updateMany;
  db.syncJob.updateMany = async ({ where, data }: any) => {
    if (where.id === "job-1" && !job1Claimed) {
      job1Claimed = true;
      // Simulate race condition where another worker claimed job-1 just before us
      return { count: 0 };
    }
    return originalUpdateMany({ where, data });
  };

  const { mockFetch } = createMockDriveFetch();
  const driveClient = new GoogleDriveClient({ fetchFn: mockFetch });

  // Worker B should NOT halt on lock contention on job-1; it must claim and process job-2
  const outcome = await processNextJob({
    shopId: "shop-1",
    prismaClient: db,
    driveClient,
    now: new Date(5000),
  });

  assert.strictEqual(outcome.processed, true);
  assert.strictEqual(outcome.success, true);
  assert.strictEqual(outcome.jobId, "job-2");
});

test("GoogleDriveClient: self-heals by clearing cached Shop folder IDs when Drive folder returns 404", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: {
      id: "shop-1",
      ownerGoogleId: "google-1",
      gdriveRootFolderId: "stale-root-folder",
      gdriveGenFolderId: "stale-gen-folder",
      gdriveInvFolderId: "stale-inv-folder",
    },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-1",
      access_token: "token",
      refresh_token: "refresh",
    },
  });

  let callsWithStaleFolder = 0;
  let reCreatedGenFolder = false;

  const mockFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === "string" ? input : input.toString();

    // If query or creation targets the stale parent folder, return 404
    if (urlStr.includes("stale-gen-folder") || (init?.body && String(init.body).includes("stale-gen-folder"))) {
      callsWithStaleFolder++;
      return new Response(JSON.stringify({ error: { code: 404, message: "File not found" } }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (urlStr.includes("/upload/drive/v3/files")) {
      return new Response(JSON.stringify({ id: "fresh-sheet-file-id" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (init?.method === "POST" && urlStr.includes("/drive/v3/files")) {
      const body = JSON.parse(String(init.body || "{}"));
      if (body.name === "Generated") reCreatedGenFolder = true;
      return new Response(JSON.stringify({ id: `fresh-folder-${body.name}`, name: body.name }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ files: [] }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const client = new GoogleDriveClient({ fetchFn: mockFetch });

  // Attempting upload with stale cached folders triggers 404 -> self-heals by re-provisioning
  const result = await client.uploadSheetJson({
    shop,
    db,
    genFolderId: shop.gdriveGenFolderId,
    sheetDate: "2026-01-24",
    jsonData: { test: true },
  });

  assert.strictEqual(result.fileId, "fresh-sheet-file-id");
  assert.ok(callsWithStaleFolder > 0);
  assert.strictEqual(reCreatedGenFolder, true);

  // Shop in DB has fresh cached folder IDs
  const updatedShop = await db.shop.findUnique({ where: { id: "shop-1" } });
  assert.strictEqual(updatedShop.gdriveGenFolderId, "fresh-folder-Generated");
});

test("Worker: resolves invoice PDF when job.payload is a serialized JSON string", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: { id: "shop-1", ownerGoogleId: "google-1" },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-1",
      access_token: "token",
      refresh_token: "refresh",
    },
  });
  await db.dailySheet.create({
    data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" },
  });

  const testDir = path.join(process.cwd(), "uploads", "invoices", "2026", "01");
  await fs.promises.mkdir(testDir, { recursive: true });
  const hash = "98765432109876543210987654321098";
  const tempFile = path.join(testDir, `2026-01-24_${hash.slice(0, 12)}_StringPayload_Challan.pdf`);
  await fs.promises.writeFile(tempFile, createMockPdf("String Payload PDF Content"));

  try {
    const invoice = await db.invoice.create({
      data: {
        id: "inv-str-payload",
        sheetId: "sheet-1",
        shopId: "shop-1",
        filename: "StringPayload_Challan.pdf",
        fileHash: hash,
        fileSize: 50,
      },
    });

    // Store payload as raw JSON string (as can occur in raw queries or SQLite serialization)
    await db.syncJob.create({
      data: {
        id: "job-str-payload",
        shopId: "shop-1",
        sheetId: "sheet-1",
        invoiceId: invoice.id,
        jobType: "INVOICE_PDF",
        status: "PENDING",
        payload: JSON.stringify({
          filePath: tempFile,
          sheetDate: "2026-01-24",
          fileHash: hash,
          filename: "StringPayload_Challan.pdf",
        }),
        scheduledAt: new Date(Date.now() - 1000),
      },
    });

    const { mockFetch } = createMockDriveFetch();
    const driveClient = new GoogleDriveClient({ fetchFn: mockFetch });

    const result = await processNextJob({
      shopId: "shop-1",
      prismaClient: db,
      driveClient,
    });

    assert.strictEqual(result.processed, true);
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.status, "COMPLETED");
  } finally {
    try {
      await fs.promises.unlink(tempFile);
    } catch {}
  }
});

test("Worker: finds invoice PDF via directory scan fallback when file was renamed on disk", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: { id: "shop-1", ownerGoogleId: "google-1" },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-1",
      access_token: "token",
      refresh_token: "refresh",
    },
  });
  await db.dailySheet.create({
    data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" },
  });

  const testDir = path.join(process.cwd(), "uploads", "invoices", "2026", "01");
  await fs.promises.mkdir(testDir, { recursive: true });
  const hash = "11223344556677889900aabbccddeeff";
  // File renamed on disk with hash prefix:
  const renamedFile = path.join(testDir, `RENAMED_${hash.slice(0, 12)}_custom.pdf`);
  await fs.promises.writeFile(renamedFile, createMockPdf("Renamed File Content"));

  try {
    const invoice = await db.invoice.create({
      data: {
        id: "inv-renamed",
        sheetId: "sheet-1",
        shopId: "shop-1",
        filename: "Original_Name.pdf",
        fileHash: hash,
        fileSize: 50,
      },
    });

    await db.syncJob.create({
      data: {
        id: "job-renamed",
        shopId: "shop-1",
        sheetId: "sheet-1",
        invoiceId: invoice.id,
        jobType: "INVOICE_PDF",
        status: "PENDING",
        payload: {
          filePath: "/incorrect/old/path/Original_Name.pdf", // Stale path
          sheetDate: "2026-01-24",
          fileHash: hash,
        },
        scheduledAt: new Date(Date.now() - 1000),
      },
    });

    const { mockFetch } = createMockDriveFetch();
    const driveClient = new GoogleDriveClient({ fetchFn: mockFetch });

    const result = await processNextJob({
      shopId: "shop-1",
      prismaClient: db,
      driveClient,
    });

    assert.strictEqual(result.processed, true);
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.status, "COMPLETED");
  } finally {
    try {
      await fs.promises.unlink(renamedFile);
    } catch {}
  }
});

test("GoogleDriveClient: fails fast when access token is expired and refresh token is missing", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: { id: "shop-1", ownerGoogleId: "google-1" },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-1",
      access_token: "expired-token",
      refresh_token: null, // No refresh token
      expires_at: Math.floor(Date.now() / 1000) - 300, // Expired 5 mins ago
    },
  });

  const client = new GoogleDriveClient();
  const shop = await db.shop.findUnique({ where: { id: "shop-1" } });

  await assert.rejects(
    async () => {
      await client.getValidAccessToken(shop, db);
    },
    (err: any) => {
      assert.ok(err instanceof DriveAuthError);
      assert.strictEqual(err.statusCode, 401);
      assert.match(err.message, /expired and no refresh_token/);
      return true;
    }
  );
});

test("Worker: serializeDailySheet sorts multiple items deterministically", () => {
  const shop = { id: "s-1", name: "Shop", area: "Area", ownerGoogleId: "g-1" };
  const sheet = {
    id: "sh-1",
    sheetDate: "2026-01-24",
    status: "GENERATED",
    version: 1,
    totalSales: 5000,
    expenses: 100,
    netCounterCash: 4900,
  };
  const items = [
    { id: "i-3", brandName: "Zebra Gin", size: "Q", displayOrder: 10, sales: 2 },
    { id: "i-1", brandName: "Alpha Rum", size: "P", displayOrder: 1, sales: 5 },
    { id: "i-2", brandName: "Alpha Rum", size: "N", displayOrder: 1, sales: 3 },
  ];

  const payload = serializeDailySheet({ sheet, shop, items });

  assert.strictEqual(payload.items.length, 3);
  // Alpha Rum N should precede Alpha Rum P, and Zebra Gin should be last
  assert.strictEqual(payload.items[0].brandName, "Alpha Rum");
  assert.strictEqual(payload.items[0].size, "N");
  assert.strictEqual(payload.items[1].brandName, "Alpha Rum");
  assert.strictEqual(payload.items[1].size, "P");
  assert.strictEqual(payload.items[2].brandName, "Zebra Gin");
});

test("POST /api/sync/run: respects limit parameter passed in JSON request body", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: { id: "shop-1", ownerGoogleId: "user-1", name: "Shop 1" },
  });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "user-1",
      access_token: "token",
      refresh_token: "refresh",
    },
  });

  for (let i = 1; i <= 5; i++) {
    await db.dailySheet.create({
      data: { id: `sheet-${i}`, shopId: "shop-1", sheetDate: `2026-01-0${i}` },
    });
    await db.syncJob.create({
      data: {
        id: `job-${i}`,
        shopId: "shop-1",
        sheetId: `sheet-${i}`,
        jobType: "SHEET_JSON",
        status: "PENDING",
        scheduledAt: new Date(Date.now() - 1000 * (10 - i)),
      },
    });
  }

  const { mockFetch } = createMockDriveFetch();
  const driveClient = new GoogleDriveClient({ fetchFn: mockFetch });

  // Call POST /api/sync/run with body { "limit": 2 }
  const req = new Request("http://localhost:3000/api/sync/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ limit: 2 }),
  });
  const session = { user: { googleSub: "user-1" } };

  const res = await handlePostSyncRun(req, {}, { session, prismaClient: db, driveClient });
  assert.strictEqual(res.status, 200);
  const data = await res.json();
  assert.strictEqual(data.processedCount, 2);
  assert.strictEqual(data.successCount, 2);

  const remaining = await db.syncJob.count({ where: { shopId: "shop-1", status: "PENDING" } });
  assert.strictEqual(remaining, 3);
});

test("GET /api/sync/status: supports cron secret authorization without user session", async () => {
  const db = createMockPrisma();
  await db.shop.create({
    data: { id: "shop-cron-1", ownerGoogleId: "user-cron-1" },
  });
  await db.syncJob.create({
    data: { shopId: "shop-cron-1", jobType: "SHEET_JSON", status: "PENDING" },
  });

  process.env.CRON_SECRET = "status-cron-secret";

  try {
    const req = new Request("http://localhost:3000/api/sync/status?shopId=shop-cron-1", {
      method: "GET",
      headers: { "x-cron-secret": "status-cron-secret" },
    });

    const res = await handleGetSyncStatus(req, {}, { session: null, prismaClient: db });
    assert.strictEqual(res.status, 200);
    const data = await res.json();
    assert.strictEqual(data.shopId, "shop-cron-1");
    assert.strictEqual(data.pendingCount, 1);
    assert.strictEqual(data.totalCount, 1);
  } finally {
    delete process.env.CRON_SECRET;
  }
});

test("Worker: recovers stale PROCESSING jobs that exceeded timeout", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "google-1" } });
  await db.account.create({
    data: {
      id: "acc-1",
      provider: "google",
      providerAccountId: "google-1",
      access_token: "token",
      refresh_token: "refresh",
    },
  });
  await db.dailySheet.create({
    data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" },
  });

  // Stale job updated 10 minutes ago
  const staleDate = new Date(Date.now() - 10 * 60 * 1000);
  await db.syncJob.create({
    data: {
      id: "job-stale",
      shopId: "shop-1",
      sheetId: "sheet-1",
      jobType: "SHEET_JSON",
      status: "PROCESSING",
      updatedAt: staleDate,
      scheduledAt: staleDate,
    },
  });

  const { mockFetch } = createMockDriveFetch();
  const driveClient = new GoogleDriveClient({ fetchFn: mockFetch });

  // Running worker should reset stale job to PENDING and then process it to COMPLETED
  const outcome = await processNextJob({
    shopId: "shop-1",
    prismaClient: db,
    driveClient,
    staleTimeoutMs: 5 * 60 * 1000,
  });

  assert.strictEqual(outcome.processed, true);
  assert.strictEqual(outcome.jobId, "job-stale");
  assert.strictEqual(outcome.status, "COMPLETED");
});

test("GoogleDriveClient: uses official application/vnd.google-apps.folder MIME type for findFolder and createFolder", async () => {
  const db = createMockPrisma();
  const shop = await db.shop.create({
    data: {
      id: "shop-mime",
      ownerGoogleId: "google-mime",
      name: "Mime Test Wines",
      area: "Test Area",
    },
  });
  await db.account.create({
    data: {
      id: "acc-mime",
      provider: "google",
      providerAccountId: "google-mime",
      access_token: "token",
      refresh_token: "refresh",
    },
  });

  const searchQueries: string[] = [];
  const createBodies: any[] = [];

  const client = new GoogleDriveClient({
    fetchFn: async (input: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = typeof input === "string" ? input : input.toString();
      if (init?.method === "GET" && urlStr.includes("/drive/v3/files")) {
        const u = new URL(urlStr);
        searchQueries.push(u.searchParams.get("q") || "");
        return new Response(JSON.stringify({ files: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (init?.method === "POST" && urlStr.includes("/drive/v3/files")) {
        const parsed = JSON.parse(String(init.body || "{}"));
        createBodies.push(parsed);
        return new Response(
          JSON.stringify({ id: `folder-${parsed.name}`, name: parsed.name }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
  });

  await client.provisionHierarchy(shop, db);

  assert.strictEqual(searchQueries.length, 3);
  for (const q of searchQueries) {
    assert.ok(
      q.includes("mimeType = 'application/vnd.google-apps.folder'"),
      `Expected hyphenated google-apps.folder in query, got: ${q}`
    );
  }

  assert.strictEqual(createBodies.length, 3);
  for (const body of createBodies) {
    assert.strictEqual(body.mimeType, "application/vnd.google-apps.folder");
  }
});


