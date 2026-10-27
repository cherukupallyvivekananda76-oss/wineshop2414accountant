// ==========================================
// Test Suite: Milestone 10 - Comprehensive End-to-End Ledger Workflow Test
// Complete Lifecycle: Shop Onboarding -> 38 Brands / 89 SKUs Seeding ->
// Sheet Generation -> Daily Counts & Save -> Multi-Challan PDF Upload & Deduplication ->
// Background Drive Outbox Draining -> Historical Count Correction & Cascade ->
// Error Dashboard & Auto-Resolution
// Wine Shop Retail Ledger System
// ==========================================

import { test } from "node:test";
import assert from "node:assert";
import crypto from "node:crypto";
import { POST as handleOnboard } from "../src/app/api/shops/onboard/route.ts";
import { GET as handleGetBrands } from "../src/app/api/brands/route.ts";
import { POST as handleGenerateSheet } from "../src/app/api/sheets/generate/route.ts";
import { GET as handleGetSheets } from "../src/app/api/sheets/route.ts";
import { PUT as handlePutSheet } from "../src/app/api/sheets/[id]/route.ts";
import {
  POST as handlePostInvoice,
  GET as handleGetInvoices,
} from "../src/app/api/sheets/[id]/invoices/route.ts";
import { POST as handleRunSync } from "../src/app/api/sync/run/route.ts";
import { GET as handleGetSyncStatus } from "../src/app/api/sync/status/route.ts";
import {
  GET as handleGetErrors,
  PATCH as handlePatchErrors,
} from "../src/app/api/errors/route.ts";
import { cascadeService } from "../src/services/cascade-service.ts";
import { GoogleDriveClient } from "../src/lib/drive/drive-client.ts";
import { processSyncJobs } from "../src/workers/drive-sync-worker.ts";
import { deleteInvoiceFileFromDisk } from "../src/services/invoice-service.ts";

/**
 * Creates valid PDF buffer with standard %PDF-1.4 header
 */
function createMockPdf(content: string = "Sample Challan"): Buffer {
  return Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Title (${content}) >>\nendobj\n%%EOF`);
}

/**
 * Creates comprehensive in-memory mock Prisma client supporting all models.
 */
function createFullMockPrisma() {
  const shops: any[] = [];
  const accounts: any[] = [];
  const brands: any[] = [];
  const sheets: any[] = [];
  const sheetItems: any[] = [];
  const invoices: any[] = [];
  const systemErrors: any[] = [];
  const syncJobs: any[] = [];
  let txQueue = Promise.resolve();

  const db: any = {
    _shops: shops,
    _accounts: accounts,
    _brands: brands,
    _sheets: sheets,
    _sheetItems: sheetItems,
    _invoices: invoices,
    _systemErrors: systemErrors,
    _syncJobs: syncJobs,

    shop: {
      create: async ({ data }: any) => {
        if (shops.some((s) => s.ownerGoogleId === data.ownerGoogleId)) {
          const err: any = new Error("Unique constraint failed on the fields: (`ownerGoogleId`)");
          err.code = "P2002";
          throw err;
        }
        const record = {
          id: data.id || `shop-${shops.length + 1}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        shops.push(record);
        return { ...record };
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
      update: async ({ where, data }: any) => {
        const idx = shops.findIndex((s) => s.id === where.id);
        if (idx === -1) throw new Error("Shop not found");
        shops[idx] = { ...shops[idx], ...data, updatedAt: new Date() };
        return { ...shops[idx] };
      },
      delete: async ({ where }: any) => {
        const idx = shops.findIndex((s) => s.id === where.id);
        if (idx >= 0) return shops.splice(idx, 1)[0];
        return null;
      },
    },

    account: {
      create: async ({ data }: any) => {
        const record = { id: data.id || `acc-${accounts.length + 1}`, ...data };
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

    brand: {
      create: async ({ data }: any) => {
        const record = {
          id: data.id || `brand-${brands.length + 1}`,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        brands.push(record);
        return { ...record };
      },
      findMany: async ({ where, orderBy }: any) => {
        let results = brands.filter((b) => !where?.shopId || b.shopId === where.shopId);
        if (Array.isArray(orderBy)) {
          results.sort((a, b) => {
            for (const order of orderBy) {
              if (order.displayOrder) {
                const diff = (a.displayOrder ?? 0) - (b.displayOrder ?? 0);
                if (diff !== 0) return order.displayOrder === "desc" ? -diff : diff;
              }
              if (order.name) {
                const diff = a.name.localeCompare(b.name);
                if (diff !== 0) return order.name === "desc" ? -diff : diff;
              }
            }
            return 0;
          });
        }
        return results.map((b) => ({ ...b }));
      },
      findUnique: async ({ where }: any) => {
        if (where?.id) return brands.find((b) => b.id === where.id) || null;
        if (where?.shopId_name_size) {
          const { shopId, name, size } = where.shopId_name_size;
          return (
            brands.find(
              (b) => b.shopId === shopId && b.name === name && (b.size ?? "") === (size ?? "")
            ) || null
          );
        }
        return null;
      },
      findFirst: async ({ where, orderBy }: any) => {
        const matches = brands.filter((b) => !where?.shopId || b.shopId === where.shopId);
        if (orderBy?.displayOrder === "desc") {
          matches.sort((a, b) => (b.displayOrder ?? 0) - (a.displayOrder ?? 0));
        }
        return matches[0] ? { ...matches[0] } : null;
      },
      upsert: async ({ where, update, create }: any) => {
        const { shopId, name, size } = where.shopId_name_size;
        const existingIdx = brands.findIndex(
          (b) => b.shopId === shopId && b.name === name && (b.size ?? "") === (size ?? "")
        );
        if (existingIdx >= 0) {
          brands[existingIdx] = { ...brands[existingIdx], ...update };
          return { ...brands[existingIdx] };
        } else {
          const id = `brand-${brands.length + 1}`;
          const record = { id, ...create };
          brands.push(record);
          return { ...record };
        }
      },
    },

    dailySheet: {
      create: async ({ data }: any) => {
        const exists = sheets.some(
          (s) => s.shopId === data.shopId && s.sheetDate === data.sheetDate
        );
        if (exists) {
          const err: any = new Error(
            "Unique constraint failed on the fields: (`shopId`,`sheetDate`)"
          );
          err.code = "P2002";
          throw err;
        }
        const record = {
          id: data.id || `sheet-${sheets.length + 1}`,
          totalSales: 0,
          expenses: 0,
          netCounterCash: 0,
          status: "GENERATED",
          version: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        sheets.push(record);
        return { ...record };
      },
      findUnique: async ({ where, include }: any) => {
        let match: any = null;
        if (where?.shopId_sheetDate) {
          match = sheets.find(
            (s) =>
              s.shopId === where.shopId_sheetDate.shopId &&
              s.sheetDate === where.shopId_sheetDate.sheetDate
          );
        } else if (where?.id) {
          match = sheets.find((s) => s.id === where.id);
        }
        if (!match) return null;
        const res = { ...match };
        if (include?.items) {
          res.items = sheetItems
            .filter((i) => i.sheetId === match.id)
            .map((i) => ({ ...i }));
        }
        return res;
      },
      findFirst: async ({ where, orderBy, include }: any) => {
        let matches = sheets.filter(
          (s) => !where?.shopId || s.shopId === where.shopId
        );
        if (where?.sheetDate?.lt) {
          matches = matches.filter((s) => s.sheetDate < where.sheetDate.lt);
        }
        if (where?.sheetDate?.gt) {
          matches = matches.filter((s) => s.sheetDate > where.sheetDate.gt);
        }
        if (where?.sheetDate && typeof where.sheetDate === "string") {
          matches = matches.filter((s) => s.sheetDate === where.sheetDate);
        }
        if (orderBy?.sheetDate === "desc") {
          matches.sort((a, b) => b.sheetDate.localeCompare(a.sheetDate));
        } else if (orderBy?.sheetDate === "asc") {
          matches.sort((a, b) => a.sheetDate.localeCompare(b.sheetDate));
        }
        const match = matches[0];
        if (!match) return null;
        const res = { ...match };
        if (include?.items) {
          res.items = sheetItems
            .filter((i) => i.sheetId === match.id)
            .map((i) => ({ ...i }));
        }
        return res;
      },
      findMany: async ({ where, orderBy, include }: any) => {
        let matches = sheets.filter(
          (s) => !where?.shopId || s.shopId === where.shopId
        );
        if (where?.sheetDate?.gt) {
          matches = matches.filter((s) => s.sheetDate > where.sheetDate.gt);
        }
        if (where?.sheetDate?.lt) {
          matches = matches.filter((s) => s.sheetDate < where.sheetDate.lt);
        }
        if (orderBy?.sheetDate === "asc") {
          matches.sort((a, b) => a.sheetDate.localeCompare(b.sheetDate));
        } else if (orderBy?.sheetDate === "desc") {
          matches.sort((a, b) => b.sheetDate.localeCompare(a.sheetDate));
        }
        return matches.map((m) => {
          const res = { ...m };
          if (include?.items) {
            res.items = sheetItems
              .filter((i) => i.sheetId === m.id)
              .map((i) => ({ ...i }));
          }
          return res;
        });
      },
      update: async ({ where, data, include }: any) => {
        const idx = sheets.findIndex((s) => s.id === where?.id);
        if (idx < 0) return null;
        const current = sheets[idx];
        const updatedData: any = { ...data };
        if (data?.version) {
          if (typeof data.version === "number") {
            updatedData.version = data.version;
          } else if (data.version.increment) {
            updatedData.version = (current.version || 1) + data.version.increment;
          }
        }
        sheets[idx] = { ...current, ...updatedData, updatedAt: new Date() };
        const res = { ...sheets[idx] };
        if (include?.items) {
          res.items = sheetItems
            .filter((i) => i.sheetId === current.id)
            .map((i) => ({ ...i }));
        }
        return res;
      },
    },

    sheetItem: {
      create: async ({ data }: any) => {
        const exists = sheetItems.some(
          (i) => i.sheetId === data.sheetId && i.brandId === data.brandId
        );
        if (exists) {
          const err: any = new Error(
            "Unique constraint failed on the fields: (`sheetId`,`brandId`)"
          );
          err.code = "P2002";
          throw err;
        }
        const record = {
          id: data.id || `item-${sheetItems.length + 1}`,
          obStock: 0,
          received: 0,
          totalStock: 0,
          cbStock: 0,
          sales: 0,
          rate: 0,
          amount: 0,
          ...data,
        };
        sheetItems.push(record);
        return { ...record };
      },
      findFirst: async ({ where }: any) => {
        const match = sheetItems.find(
          (i) =>
            (!where?.sheetId || i.sheetId === where.sheetId) &&
            (!where?.brandId || i.brandId === where.brandId)
        );
        return match ? { ...match } : null;
      },
      findMany: async ({ where }: any) => {
        return sheetItems
          .filter((i) => !where?.sheetId || i.sheetId === where.sheetId)
          .map((i) => ({ ...i }));
      },
      update: async ({ where, data }: any) => {
        const idx = sheetItems.findIndex((i) => i.id === where?.id);
        if (idx < 0) return null;
        sheetItems[idx] = { ...sheetItems[idx], ...data };
        return { ...sheetItems[idx] };
      },
    },

    invoice: {
      create: async ({ data }: any) => {
        const exists = invoices.some(
          (inv) => inv.sheetId === data.sheetId && inv.fileHash === data.fileHash
        );
        if (exists) {
          const err: any = new Error(
            "Unique constraint failed on the fields: (`sheetId`,`fileHash`)"
          );
          err.code = "P2002";
          throw err;
        }
        const record = {
          id: data.id || `inv-${invoices.length + 1}`,
          uploadedAt: new Date(),
          ...data,
        };
        invoices.push(record);
        return { ...record };
      },
      findUnique: async ({ where }: any) => {
        if (where?.id) {
          const match = invoices.find((i) => i.id === where.id);
          return match ? { ...match } : null;
        }
        if (where?.sheetId_fileHash) {
          const match = invoices.find(
            (i) =>
              i.sheetId === where.sheetId_fileHash.sheetId &&
              i.fileHash === where.sheetId_fileHash.fileHash
          );
          return match ? { ...match } : null;
        }
        return null;
      },
      findFirst: async ({ where }: any) => {
        const match = invoices.find(
          (i) =>
            (!where?.shopId || i.shopId === where.shopId) &&
            (!where?.sheetId || i.sheetId === where.sheetId) &&
            (!where?.fileHash || i.fileHash === where.fileHash) &&
            (!where?.id || i.id === where.id)
        );
        return match ? { ...match } : null;
      },
      findMany: async ({ where, include }: any) => {
        let matches = invoices.filter(
          (i) =>
            (!where?.shopId || i.shopId === where.shopId) &&
            (!where?.sheetId || i.sheetId === where.sheetId)
        );
        return matches.map((inv) => {
          const res = { ...inv };
          if (include?.syncJobs) {
            res.syncJobs = syncJobs
              .filter((j) => j.invoiceId === inv.id)
              .map((j) => ({ ...j }));
          }
          return res;
        });
      },
      update: async ({ where, data }: any) => {
        const idx = invoices.findIndex((i) => i.id === where.id);
        if (idx === -1) throw new Error("Invoice not found");
        invoices[idx] = { ...invoices[idx], ...data, updatedAt: new Date() };
        return { ...invoices[idx] };
      },
      delete: async ({ where }: any) => {
        const idx = invoices.findIndex((i) => i.id === where.id);
        if (idx < 0) return null;
        const deleted = invoices.splice(idx, 1)[0];
        return { ...deleted };
      },
      deleteMany: async ({ where }: any) => {
        let count = 0;
        for (let i = invoices.length - 1; i >= 0; i--) {
          const inv = invoices[i];
          if (!where?.sheetId || inv.sheetId === where.sheetId) {
            invoices.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },

    systemError: {
      create: async ({ data }: any) => {
        const record = {
          id: data.id || `err-${systemErrors.length + 1}`,
          isResolved: false,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        systemErrors.push(record);
        return { ...record };
      },
      findFirst: async ({ where }: any) => {
        const match = systemErrors.find((e) => {
          if (where?.id && e.id !== where.id) return false;
          if (where?.shopId && e.shopId !== where.shopId) return false;
          if (where?.sheetId && e.sheetId !== where.sheetId) return false;
          if (where?.brandName && e.brandName !== where.brandName) return false;
          if (where?.size !== undefined && (e.size ?? "") !== (where.size ?? ""))
            return false;
          if (where?.isResolved !== undefined && e.isResolved !== where.isResolved)
            return false;
          return true;
        });
        return match ? { ...match } : null;
      },
      findMany: async ({ where }: any) => {
        return systemErrors
          .filter((e) => {
            if (where?.shopId && e.shopId !== where.shopId) return false;
            if (where?.sheetId && e.sheetId !== where.sheetId) return false;
            if (where?.brandName && e.brandName !== where.brandName) return false;
            if (where?.isResolved !== undefined && e.isResolved !== where.isResolved)
              return false;
            return true;
          })
          .map((e) => ({ ...e }));
      },
      update: async ({ where, data }: any) => {
        const idx = systemErrors.findIndex((e) => e.id === where?.id);
        if (idx < 0) return null;
        systemErrors[idx] = {
          ...systemErrors[idx],
          ...data,
          updatedAt: new Date(),
        };
        return { ...systemErrors[idx] };
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < systemErrors.length; i++) {
          const e = systemErrors[i];
          let match = true;
          if (where?.sheetId && e.sheetId !== where.sheetId) match = false;
          if (where?.brandName && e.brandName !== where.brandName) match = false;
          if (where?.size !== undefined && (e.size ?? "") !== (where.size ?? ""))
            match = false;
          if (where?.isResolved !== undefined && e.isResolved !== where.isResolved)
            match = false;
          if (match) {
            systemErrors[i] = { ...e, ...data, updatedAt: new Date() };
            count++;
          }
        }
        return { count };
      },
    },

    syncJob: {
      create: async ({ data }: any) => {
        const record = {
          id: data.id || `job-${syncJobs.length + 1}`,
          status: "PENDING",
          attempts: 0,
          createdAt: new Date(),
          updatedAt: new Date(),
          scheduledAt: new Date(),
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
          if (where.id?.notIn && Array.isArray(where.id.notIn) && where.id.notIn.includes(j.id))
            return false;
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
        return syncJobs
          .filter((j) => {
            if (where?.shopId && j.shopId !== where.shopId) return false;
            if (where?.sheetId && j.sheetId !== where.sheetId) return false;
            if (where?.status && j.status !== where.status) return false;
            return true;
          })
          .map((j) => ({ ...j }));
      },
      update: async ({ where, data }: any) => {
        const idx = syncJobs.findIndex((j) => j.id === where.id);
        if (idx === -1) throw new Error("SyncJob not found");
        syncJobs[idx] = { ...syncJobs[idx], ...data, updatedAt: new Date() };
        return { ...syncJobs[idx] };
      },
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (let i = 0; i < syncJobs.length; i++) {
          const j = syncJobs[i];
          if (where.id && j.id !== where.id) continue;
          if (where.status && j.status !== where.status) continue;
          syncJobs[i] = { ...j, ...data, updatedAt: new Date() };
          count++;
        }
        return { count };
      },
      count: async ({ where }: any) => {
        return syncJobs.filter((j) => {
          if (where?.shopId && j.shopId !== where.shopId) return false;
          if (where?.status && j.status !== where.status) return false;
          return true;
        }).length;
      },
      deleteMany: async ({ where }: any) => {
        let count = 0;
        for (let i = syncJobs.length - 1; i >= 0; i--) {
          const j = syncJobs[i];
          if (!where?.invoiceId || j.invoiceId === where.invoiceId) {
            syncJobs.splice(i, 1);
            count++;
          }
        }
        return { count };
      },
    },

    $transaction: async (fn: any) => {
      let release: any;
      const wait = new Promise((resolve) => {
        release = resolve;
      });
      const current = txQueue;
      txQueue = current.then(() => wait) as Promise<void>;
      await current;
      try {
        return await fn(db);
      } finally {
        release();
      }
    },
  };

  return db;
}

/**
 * Creates simulated Google Drive client capturing uploads in memory.
 */
function createMockDriveClient() {
  const uploadedFiles: Array<{ name: string; folderId: string; mimeType: string }> = [];
  const createdFolders: Array<{ name: string; parentId?: string }> = [];

  const drive = new GoogleDriveClient({
    clientId: "mock-client-id",
    clientSecret: "mock-client-secret",
    fetchFn: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const urlStr = typeof input === "string" ? input : input.toString();

      if (urlStr.includes("/token")) {
        return new Response(
          JSON.stringify({
            access_token: "mock-access-token-refreshed",
            expires_in: 3600,
            token_type: "Bearer",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (urlStr.includes("mimeType = 'application/vnd.google-apps.folder'")) {
        return new Response(
          JSON.stringify({ files: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (urlStr.includes("/files") && init?.method === "POST") {
        const bodyStr = String(init?.body || "{}");
        let name = "unnamed";
        let parentId: string | undefined;

        if (urlStr.includes("uploadType=multipart")) {
          const nameMatch = bodyStr.match(/"name":\s*"([^"]+)"/);
          if (nameMatch) name = nameMatch[1];
          const parentMatch = bodyStr.match(/"parents":\s*\[\s*"([^"]+)"\s*\]/);
          if (parentMatch) parentId = parentMatch[1];
          uploadedFiles.push({ name, folderId: parentId || "root", mimeType: "application/json" });
        } else {
          try {
            const parsed = JSON.parse(bodyStr);
            name = parsed.name || name;
            parentId = parsed.parents?.[0];
          } catch {}
          createdFolders.push({ name, parentId });
        }

        return new Response(
          JSON.stringify({
            id: `drive-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name,
            mimeType: "application/json",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      return new Response(JSON.stringify({ files: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    },
  });

  return { drive, uploadedFiles, createdFolders };
}

// =========================================================================
// Complete End-to-End Ledger Workflow Test
// =========================================================================

test("Full End-to-End Ledger Lifecycle: Onboarding -> 38 Brands / 89 SKUs -> Generate Sheet -> Save -> Multi-Challan PDF Deduplication -> Drive Sync Outbox -> Cascade Correction -> Auto-Resolution", async () => {
  const db = createFullMockPrisma();
  const ownerGoogleId = "google-sub-durga-001";
  const userSession = {
    user: {
      id: "user-durga-001",
      googleSub: ownerGoogleId,
      name: "Durga Counter Owner",
      email: "durga@wineshop.local",
    },
  };

  // Seed Google OAuth Account credentials for the shop owner
  await db.account.create({
    data: {
      provider: "google",
      providerAccountId: ownerGoogleId,
      userId: userSession.user.id,
      access_token: "mock-valid-google-access-token",
      refresh_token: "mock-valid-google-refresh-token",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
    },
  });

  // -------------------------------------------------------------
  // Step 1: Shop Onboarding
  // -------------------------------------------------------------
  const onboardReq = new Request("http://localhost:3000/api/shops/onboard", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name: "Maa Durga Wines",
      area: "Secunderabad",
    }),
  });

  const onboardRes = await handleOnboard(onboardReq, { session: userSession, prismaClient: db });
  assert.strictEqual(onboardRes.status, 201, "Onboarding must return 201 Created");
  const onboardData = await onboardRes.json();
  assert.strictEqual(onboardData.success, true);
  assert.ok(onboardData.shop?.id, "Must return created shop id");
  const shopId = onboardData.shop.id;

  // Add shopId to session context for subsequent tenant calls
  userSession.user = { ...userSession.user, shopId } as any;

  // -------------------------------------------------------------
  // Step 2: 38 Brands / 89 SKUs Seeding Verification
  // -------------------------------------------------------------
  const brandsReq = new Request("http://localhost:3000/api/brands", { method: "GET" });
  const brandsRes = await handleGetBrands(brandsReq, { session: userSession, prismaClient: db });
  assert.strictEqual(brandsRes.status, 200, "Get brands must return 200 OK");
  const brandsData = await brandsRes.json();

  assert.strictEqual(
    brandsData.brands.length,
    89,
    "Catalog must contain exactly 89 distinct brand SKU variants across 38 canonical retail brands"
  );
  // Verify display order is sequential
  for (let i = 0; i < brandsData.brands.length; i++) {
    assert.strictEqual(brandsData.brands[i].displayOrder, i + 1, "Brand display order must be strictly sequential");
  }

  // -------------------------------------------------------------
  // Step 3: Day 1 Sheet Generation (2026-01-10)
  // -------------------------------------------------------------
  const genDay1Req = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-10" }),
  });
  const genDay1Res = await handleGenerateSheet(genDay1Req, { session: userSession, prismaClient: db });
  assert.strictEqual(genDay1Res.status, 200, "Generate Day 1 sheet must return 200 OK");
  const genDay1Data = await genDay1Res.json();
  assert.strictEqual(genDay1Data.isNew, true, "First generation must be isNew: true");
  const sheetDay1 = genDay1Data.sheet;
  assert.strictEqual(sheetDay1.items.length, 89, "Day 1 sheet must have rows for all 89 SKUs");

  // Verify Day 1 initial values: O.B.=0, Rate=0, Received=0, Total=0
  for (const it of sheetDay1.items) {
    assert.strictEqual(it.obStock, 0);
    assert.strictEqual(it.received, 0);
    assert.strictEqual(it.totalStock, 0);
    assert.strictEqual(it.rate, 0);
  }

  // Verify Idempotency: Second call returns existing sheet with isNew: false
  const genIdempotentReq = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-10" }),
  });
  const genIdempotentRes = await handleGenerateSheet(genIdempotentReq, { session: userSession, prismaClient: db });
  assert.strictEqual(genIdempotentRes.status, 200, "Idempotent generation must return 200 OK");
  const idempotentData = await genIdempotentRes.json();
  assert.strictEqual(idempotentData.isNew, false, "Second generation must be idempotent (isNew: false)");
  assert.strictEqual(idempotentData.sheet.id, sheetDay1.id);

  // -------------------------------------------------------------
  // Step 4: Daily Counts & Save (Day 1 Evening)
  // -------------------------------------------------------------
  // Find R.C. Whisky Q, M.H. Brandy Q, and K.F. Light Beer
  const rcQ = sheetDay1.items.find((i: any) => i.brandName === "R.C. Whisky" && i.size === "Q");
  const mhQ = sheetDay1.items.find((i: any) => i.brandName === "M.H. Brandy" && i.size === "Q");
  const kfBeer = sheetDay1.items.find((i: any) => i.brandName === "K.F. Light" && i.size === "");

  assert.ok(rcQ, "R.C. Whisky Q must exist");
  assert.ok(mhQ, "M.H. Brandy Q must exist");
  assert.ok(kfBeer, "K.F. Light Beer must exist");

  // Cashier enters receipts, closing balances, and rates:
  // RC Q: O.B.=0, Rec=50, Total=50, C.B.=35, Sales=15, Rate=220, Amount=3300
  // MH Q: O.B.=0, Rec=40, Total=40, C.B.=20, Sales=20, Rate=210, Amount=4200
  // KF Beer: O.B.=0, Rec=60, Total=60, C.B.=30, Sales=30, Rate=180, Amount=5400
  // Total Sales = 3300 + 4200 + 5400 = 12900
  // Expenses = 400
  // Net Counter Cash Left = 12900 - 400 = 12500
  const day1ItemsToSave = sheetDay1.items.map((it: any) => {
    if (it.id === rcQ.id) {
      return { id: it.id, brandId: it.brandId, obStock: 0, received: 50, cbStock: 35, rate: 220 };
    }
    if (it.id === mhQ.id) {
      return { id: it.id, brandId: it.brandId, obStock: 0, received: 40, cbStock: 20, rate: 210 };
    }
    if (it.id === kfBeer.id) {
      return { id: it.id, brandId: it.brandId, obStock: 0, received: 60, cbStock: 30, rate: 180 };
    }
    return { id: it.id, brandId: it.brandId, obStock: 0, received: 0, cbStock: 0, rate: 0 };
  });

  const saveDay1Req = new Request(`http://localhost:3000/api/sheets/${sheetDay1.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      version: 1,
      items: day1ItemsToSave,
      expenses: 400,
    }),
  });

  const saveDay1Res = await handlePutSheet(saveDay1Req, { id: sheetDay1.id }, { session: userSession, prismaClient: db });
  assert.strictEqual(saveDay1Res.status, 200, "Save Day 1 must return 200 OK");
  const saveDay1Data = await saveDay1Res.json();
  assert.strictEqual(saveDay1Data.success, true);
  assert.strictEqual(saveDay1Data.sheet.version, 2, "Version must increment to 2");
  assert.strictEqual(saveDay1Data.sheet.totalSales, 12900, "Day 1 totalSales must equal 12900");
  assert.strictEqual(saveDay1Data.sheet.expenses, 400, "Day 1 expenses must equal 400");
  assert.strictEqual(saveDay1Data.sheet.netCounterCash, 12500, "Day 1 netCounterCash must equal 12500");

  // Verify Day 1 outbox SyncJob queued
  const syncJobsDay1 = await db.syncJob.findMany({
    where: { shopId, sheetId: sheetDay1.id, jobType: "SHEET_JSON" },
  });
  assert.strictEqual(syncJobsDay1.length, 1, "SyncJob for Day 1 must be enqueued");
  assert.strictEqual(syncJobsDay1[0].status, "PENDING");

  // -------------------------------------------------------------
  // Step 5: Multi-Challan PDF Upload & SHA-256 Deduplication
  // -------------------------------------------------------------
  // Upload Beer Challan PDF
  const beerPdfBuffer = createMockPdf("Telangana State Beverages Corp - Beer Delivery Challan #7701");
  const invoice1Req = new Request(`http://localhost:3000/api/sheets/${sheetDay1.id}/invoices`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: "beer_challan_7701.pdf",
      mimeType: "application/pdf",
      contentBase64: beerPdfBuffer.toString("base64"),
    }),
  });

  const invoice1Res = await handlePostInvoice(invoice1Req, { id: sheetDay1.id }, { session: userSession, prismaClient: db });
  assert.strictEqual(invoice1Res.status, 201, "Beer challan PDF upload must return 201 Created");
  const invoice1Data = await invoice1Res.json();
  assert.strictEqual(invoice1Data.success, true);
  assert.ok(invoice1Data.invoice.fileHash, "Must contain SHA-256 fileHash");
  assert.strictEqual(invoice1Data.syncJob.jobType, "INVOICE_PDF");

  // Duplicate Upload Guard: Re-upload the identical PDF -> must reject with 409 Conflict
  const duplicateInvoiceReq = new Request(`http://localhost:3000/api/sheets/${sheetDay1.id}/invoices`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: "beer_challan_7701_copy.pdf",
      mimeType: "application/pdf",
      contentBase64: beerPdfBuffer.toString("base64"),
    }),
  });

  const duplicateRes = await handlePostInvoice(duplicateInvoiceReq, { id: sheetDay1.id }, { session: userSession, prismaClient: db });
  assert.strictEqual(duplicateRes.status, 409, "Duplicate challan upload must be rejected with HTTP 409 Conflict");
  const dupBody = await duplicateRes.json();
  assert.strictEqual(dupBody.code, "DUPLICATE_CHALLAN_PDF");

  // Upload Second Distinct Challan (IMFL Challan PDF)
  const imflPdfBuffer = createMockPdf("Telangana State Beverages Corp - IMFL Liquor Delivery Challan #8802");
  const invoice2Req = new Request(`http://localhost:3000/api/sheets/${sheetDay1.id}/invoices`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: "imfl_challan_8802.pdf",
      mimeType: "application/pdf",
      contentBase64: imflPdfBuffer.toString("base64"),
    }),
  });

  const invoice2Res = await handlePostInvoice(invoice2Req, { id: sheetDay1.id }, { session: userSession, prismaClient: db });
  assert.strictEqual(invoice2Res.status, 201, "IMFL challan upload must return 201 Created");

  // List Attached Invoices
  const listInvoicesReq = new Request(`http://localhost:3000/api/sheets/${sheetDay1.id}/invoices`, { method: "GET" });
  const listInvoicesRes = await handleGetInvoices(listInvoicesReq, { id: sheetDay1.id }, { session: userSession, prismaClient: db });
  assert.strictEqual(listInvoicesRes.status, 200);
  const listInvoicesData = await listInvoicesRes.json();
  assert.strictEqual(listInvoicesData.invoices.length, 2, "Must list both distinct uploaded challan invoices");

  // -------------------------------------------------------------
  // Step 6: Background Google Drive Outbox Draining
  // -------------------------------------------------------------
  // Ensure we have pending SyncJobs (1 for SHEET_JSON, 2 for INVOICE_PDF)
  const pendingJobsBefore = await db.syncJob.findMany({
    where: { shopId, status: "PENDING" },
  });
  assert.strictEqual(pendingJobsBefore.length, 3, "Must have 3 pending SyncJobs in outbox queue");

  // Execute Worker pass via handleRunSync (POST /api/sync/run) using mock Drive client
  const { drive: mockDrive, uploadedFiles } = createMockDriveClient();
  const runSyncReq = new Request("http://localhost:3000/api/sync/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ limit: 50 }),
  });
  const runSyncRes = await handleRunSync(
    runSyncReq,
    {},
    { session: userSession, prismaClient: db, driveClient: mockDrive }
  );
  assert.strictEqual(runSyncRes.status, 200, "POST /api/sync/run must return 200 OK");
  const workerResult = await runSyncRes.json();
  assert.strictEqual(workerResult.success, true);
  assert.strictEqual(workerResult.processedCount, 3, "Worker must process all 3 outbox jobs");
  assert.strictEqual(workerResult.successCount, 3, "All 3 outbox jobs must succeed");
  assert.strictEqual(workerResult.failureCount, 0, "Zero failures during outbox drain");

  // Verify all jobs transitioned to COMPLETED status
  const pendingJobsAfter = await db.syncJob.findMany({
    where: { shopId, status: "PENDING" },
  });
  assert.strictEqual(pendingJobsAfter.length, 0, "All jobs must be drained from PENDING status");

  const completedJobs = await db.syncJob.findMany({
    where: { shopId, status: "COMPLETED" },
  });
  assert.strictEqual(completedJobs.length, 3, "All 3 jobs must be marked COMPLETED");

  // Verify GET /api/sync/status reports 0 pending jobs
  const syncStatusReq = new Request("http://localhost:3000/api/sync/status", { method: "GET" });
  const syncStatusRes = await handleGetSyncStatus(syncStatusReq, {}, { session: userSession, prismaClient: db });
  assert.strictEqual(syncStatusRes.status, 200);
  const syncStatusData = await syncStatusRes.json();
  assert.strictEqual(syncStatusData.pendingCount, 0);
  assert.strictEqual(syncStatusData.completedCount, 3);

  // -------------------------------------------------------------
  // Step 7: Historical Count Correction & Cascade
  // -------------------------------------------------------------
  // Generate Day 2 (2026-01-11)
  const genDay2Req = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-11" }),
  });
  const genDay2Res = await handleGenerateSheet(genDay2Req, { session: userSession, prismaClient: db });
  const sheetDay2 = (await genDay2Res.json()).sheet;

  // Verify Day 2 carries forward Day 1 C.B. into O.B. and Day 1 Rates
  const day2RcQ = sheetDay2.items.find((i: any) => i.brandId === rcQ.brandId);
  const day2MhQ = sheetDay2.items.find((i: any) => i.brandId === mhQ.brandId);
  const day2Kf = sheetDay2.items.find((i: any) => i.brandId === kfBeer.brandId);

  assert.strictEqual(day2RcQ.obStock, 35, "Day 2 RC Q O.B. must equal Day 1 C.B. (35)");
  assert.strictEqual(day2RcQ.rate, 220, "Day 2 RC Q rate must equal Day 1 rate (220)");
  assert.strictEqual(day2MhQ.obStock, 20, "Day 2 MH Q O.B. must equal Day 1 C.B. (20)");
  assert.strictEqual(day2Kf.obStock, 30, "Day 2 KF Beer O.B. must equal Day 1 C.B. (30)");

  // Cashier saves Day 2 counts:
  // RC Q: O.B.=35, Rec=0, Total=35, C.B.=25, Sales=10, Rate=220, Amount=2200
  // MH Q: O.B.=20, Rec=10, Total=30, C.B.=15, Sales=15, Rate=210, Amount=3150
  // KF: O.B.=30, Rec=20, Total=50, C.B.=35, Sales=15, Rate=180, Amount=2700
  const day2ItemsToSave = sheetDay2.items.map((it: any) => {
    if (it.id === day2RcQ.id) return { id: it.id, brandId: it.brandId, obStock: 35, received: 0, cbStock: 25, rate: 220 };
    if (it.id === day2MhQ.id) return { id: it.id, brandId: it.brandId, obStock: 20, received: 10, cbStock: 15, rate: 210 };
    if (it.id === day2Kf.id) return { id: it.id, brandId: it.brandId, obStock: 30, received: 20, cbStock: 35, rate: 180 };
    return { id: it.id, brandId: it.brandId, obStock: 0, received: 0, cbStock: 0, rate: 0 };
  });

  const saveDay2Req = new Request(`http://localhost:3000/api/sheets/${sheetDay2.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version: 1, items: day2ItemsToSave, expenses: 300 }),
  });
  await handlePutSheet(saveDay2Req, { id: sheetDay2.id }, { session: userSession, prismaClient: db });

  // Generate Day 3 (2026-01-12)
  const genDay3Req = new Request("http://localhost:3000/api/sheets/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sheetDate: "2026-01-12" }),
  });
  const genDay3Res = await handleGenerateSheet(genDay3Req, { session: userSession, prismaClient: db });
  const sheetDay3 = (await genDay3Res.json()).sheet;

  const day3RcQ = sheetDay3.items.find((i: any) => i.brandId === rcQ.brandId);
  assert.strictEqual(day3RcQ.obStock, 25, "Day 3 RC Q O.B. must equal Day 2 C.B. (25)");

  // Cashier saves Day 3 counts:
  // RC Q: O.B.=25, Rec=10, Total=35, C.B.=20, Sales=15, Rate=220, Amount=3300
  const day3ItemsToSave = sheetDay3.items.map((it: any) => {
    if (it.id === day3RcQ.id) return { id: it.id, brandId: it.brandId, obStock: 25, received: 10, cbStock: 20, rate: 220 };
    return { id: it.id, brandId: it.brandId, obStock: 0, received: 0, cbStock: 0, rate: 0 };
  });

  const saveDay3Req = new Request(`http://localhost:3000/api/sheets/${sheetDay3.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version: 1, items: day3ItemsToSave, expenses: 200 }),
  });
  await handlePutSheet(saveDay3Req, { id: sheetDay3.id }, { session: userSession, prismaClient: db });

  // --- NOW: HISTORICAL AUDIT CORRECTION ON DAY 1 ---
  // Auditor discovers on Day 1 that Royal Challenge Q physical count was actually 15 (not 35).
  // Notice: On Day 2, Received for RC Q was 0.
  // With O.B. cascading down to 15, Day 2 Total Stock becomes 15 + 0 = 15!
  // BUT the cashier on Day 2 had recorded C.B. = 25!
  // Inverted: C.B. (25) > Total Stock (15)!
  // This MUST trigger physical clamping to 15, Sales=0, Amount=0, and log a SystemError!

  const auditDay1Items = day1ItemsToSave.map((it: any) => {
    if (it.brandId === rcQ.brandId) {
      return { ...it, cbStock: 15 }; // Reduced from 35 down to 15
    }
    return it;
  });

  const auditDay1Req = new Request(`http://localhost:3000/api/sheets/${sheetDay1.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      version: 2, // Day 1 is now at version 2
      items: auditDay1Items,
      expenses: 400,
    }),
  });

  const auditDay1Res = await handlePutSheet(auditDay1Req, { id: sheetDay1.id }, { session: userSession, prismaClient: db });
  assert.strictEqual(auditDay1Res.status, 200, "Audit save on Day 1 must succeed");
  const auditDay1Data = await auditDay1Res.json();
  assert.strictEqual(auditDay1Data.cascadedCount, 2, "Must cascade across Day 2 and Day 3");
  assert.strictEqual(auditDay1Data.errorsLogged, 1, "Must log 1 SystemError discrepancy for Day 2 invariant inversion");

  // Verify Day 2 state after cascade:
  const day2AfterCascade = await db.dailySheet.findUnique({
    where: { id: sheetDay2.id },
    include: { items: true },
  });
  const day2RcQAfter = day2AfterCascade.items.find((i: any) => i.brandId === rcQ.brandId);

  // Invariant Clamping Verification
  assert.strictEqual(day2RcQAfter.obStock, 15, "Day 2 O.B. updated to 15 from Day 1 C.B.");
  assert.strictEqual(day2RcQAfter.totalStock, 15, "Day 2 Total stock = 15 + 0 = 15");
  assert.strictEqual(day2RcQAfter.cbStock, 15, "Day 2 C.B. clamped to Total (15)");
  assert.strictEqual(day2RcQAfter.sales, 0, "Day 2 Sales forced to 0");
  assert.strictEqual(day2RcQAfter.amount, 0, "Day 2 Amount forced to 0");

  // Verify Day 3 state after cascade:
  const day3AfterCascade = await db.dailySheet.findUnique({
    where: { id: sheetDay3.id },
    include: { items: true },
  });
  const day3RcQAfter = day3AfterCascade.items.find((i: any) => i.brandId === rcQ.brandId);
  assert.strictEqual(day3RcQAfter.obStock, 15, "Day 3 O.B. updated to Day 2 clamped C.B. (15)");

  // -------------------------------------------------------------
  // Step 8: Error Dashboard & Auto-Resolution
  // -------------------------------------------------------------
  // Query Error Dashboard via GET /api/errors
  const getErrorsReq = new Request("http://localhost:3000/api/errors?status=unresolved", { method: "GET" });
  const getErrorsRes = await handleGetErrors(getErrorsReq, { session: userSession, prismaClient: db });
  assert.strictEqual(getErrorsRes.status, 200);
  const errorsData = await getErrorsRes.json();
  assert.strictEqual(errorsData.count, 1, "Error dashboard must show 1 active discrepancy");
  const discrepancy = errorsData.errors[0];
  assert.strictEqual(discrepancy.sheetId, sheetDay2.id);
  assert.strictEqual(discrepancy.brandName, "R.C. Whisky");
  assert.strictEqual(discrepancy.size, "Q");
  assert.strictEqual(discrepancy.isResolved, false);
  assert.match(discrepancy.description, /exceeded updated total available stock/);

  // Cashier corrects the closing count on Day 2: sets C.B. = 10 (which is <= Total 15!)
  const day2CorrectedItems = day2AfterCascade.items.map((it: any) => {
    if (it.brandId === rcQ.brandId) {
      return { id: it.id, brandId: it.brandId, obStock: it.obStock, received: it.received, cbStock: 10, rate: it.rate };
    }
    return { id: it.id, brandId: it.brandId, obStock: it.obStock, received: it.received, cbStock: it.cbStock, rate: it.rate };
  });

  const correctDay2Req = new Request(`http://localhost:3000/api/sheets/${sheetDay2.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      version: day2AfterCascade.version,
      items: day2CorrectedItems,
      expenses: 300,
    }),
  });

  const correctDay2Res = await handlePutSheet(correctDay2Req, { id: sheetDay2.id }, { session: userSession, prismaClient: db });
  assert.strictEqual(correctDay2Res.status, 200);

  // Verify Error Auto-Resolution: SystemError must be marked isResolved: true!
  const getResolvedErrorsReq = new Request("http://localhost:3000/api/errors?status=unresolved", { method: "GET" });
  const getResolvedErrorsRes = await handleGetErrors(getResolvedErrorsReq, { session: userSession, prismaClient: db });
  const resolvedErrorsData = await getResolvedErrorsRes.json();
  assert.strictEqual(
    resolvedErrorsData.count,
    0,
    "Discrepancy must be automatically resolved after cashier enters valid physical count"
  );

  // Verify the error record has isResolved: true when querying status=all
  const getAllErrorsReq = new Request("http://localhost:3000/api/errors?status=all", { method: "GET" });
  const allErrorsRes = await handleGetErrors(getAllErrorsReq, { session: userSession, prismaClient: db });
  const allErrorsData = await allErrorsRes.json();
  assert.strictEqual(allErrorsData.count, 1);
  assert.strictEqual(allErrorsData.errors[0].isResolved, true, "Discrepancy must be flagged isResolved: true");

  // Also test manual resolution endpoint PATCH /api/errors
  const patchReq = new Request("http://localhost:3000/api/errors", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: discrepancy.id, isResolved: true }),
  });
  const patchRes = await handlePatchErrors(patchReq, { session: userSession, prismaClient: db });
  assert.strictEqual(patchRes.status, 200, "PATCH /api/errors must return 200 OK");
  const patchData = await patchRes.json();
  assert.strictEqual(patchData.success, true);

  // Clean up uploaded test challan PDF files from local disk
  const uploadedInvoices = await db.invoice.findMany({ where: { shopId } });
  for (const inv of uploadedInvoices) {
    await deleteInvoiceFileFromDisk(inv.filePath);
  }
});
