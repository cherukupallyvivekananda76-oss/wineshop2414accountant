// ==========================================
// Test Suite: Milestone 8 - Multi-Invoice PDF Ingestion & Duplicate Hash Guard
// Wine Shop Retail Ledger System
// ==========================================

import { test } from "node:test";
import assert from "node:assert";
import crypto from "node:crypto";
import {
  invoiceService,
  InvoiceError,
  computeFileHash,
  validateInvoiceFile,
  sanitizeFilename,
  saveInvoiceFileToDisk,
  deleteInvoiceFileFromDisk,
  MAX_INVOICE_FILE_SIZE,
} from "../src/services/invoice-service.ts";
import {
  POST as handlePostSheetInvoice,
  GET as handleGetSheetInvoices,
  DELETE as handleDeleteSheetInvoiceQuery,
} from "../src/app/api/sheets/[id]/invoices/route.ts";
import {
  DELETE as handleDeleteSheetInvoiceParam,
  GET as handleGetSingleSheetInvoice,
} from "../src/app/api/sheets/[id]/invoices/[invoiceId]/route.ts";
import {
  POST as handlePostInvoiceRoot,
  GET as handleGetInvoiceRoot,
} from "../src/app/api/invoices/route.ts";
import {
  DELETE as handleDeleteInvoiceRoot,
} from "../src/app/api/invoices/[invoiceId]/route.ts";
import {
  formatFileSize,
  formatUploadTimestamp,
} from "../src/services/invoice-service.ts";

/**
 * Creates an in-memory mock Prisma client with complete support for Shop,
 * DailySheet, Invoice, and SyncJob models.
 */
function createMockPrisma() {
  const shops: any[] = [];
  const sheets: any[] = [];
  const invoices: any[] = [];
  const syncJobs: any[] = [];

  const db: any = {
    _shops: shops,
    _sheets: sheets,
    _invoices: invoices,
    _syncJobs: syncJobs,

    shop: {
      create: async ({ data }: any) => {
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
      findUnique: async ({ where }: any) => {
        if (where?.id) {
          const match = sheets.find((s) => s.id === where.id);
          return match ? { ...match } : null;
        }
        return null;
      },
      findMany: async ({ where }: any) => {
        return sheets
          .filter((s) => !where?.shopId || s.shopId === where.shopId)
          .map((s) => ({ ...s }));
      },
    },

    invoice: {
      create: async ({ data }: any) => {
        // Enforce @@unique([sheetId, fileHash])
        const duplicate = invoices.find(
          (inv) => inv.sheetId === data.sheetId && inv.fileHash === data.fileHash
        );
        if (duplicate) {
          const p2002Err: any = new Error(
            "Unique constraint failed on the fields: (`sheetId`,`fileHash`)"
          );
          p2002Err.code = "P2002";
          p2002Err.meta = { target: ["sheetId", "fileHash"] };
          throw p2002Err;
        }

        const record = {
          id: data.id || `inv-${invoices.length + 1}`,
          uploadDate: data.uploadDate || new Date(),
          ...data,
        };
        invoices.push(record);
        return { ...record };
      },
      findFirst: async ({ where }: any) => {
        const match = invoices.find((inv) => {
          if (where?.sheetId && inv.sheetId !== where.sheetId) return false;
          if (where?.fileHash && inv.fileHash !== where.fileHash) return false;
          if (where?.shopId && inv.shopId !== where.shopId) return false;
          return true;
        });
        return match ? { ...match } : null;
      },
      findUnique: async ({ where, include }: any) => {
        const match = invoices.find((inv) => inv.id === where?.id);
        if (!match) return null;
        const res = { ...match };
        if (include?.syncJobs) {
          res.syncJobs = syncJobs
            .filter((j) => j.invoiceId === match.id)
            .map((j) => ({ ...j }));
        }
        if (include?.sheet) {
          const s = sheets.find((sh) => sh.id === match.sheetId);
          res.sheet = s ? { ...s } : null;
        }
        return res;
      },
      findMany: async ({ where, include, orderBy }: any) => {
        let matches = invoices.filter((inv) => {
          if (where?.sheetId && inv.sheetId !== where.sheetId) return false;
          if (where?.shopId && inv.shopId !== where.shopId) return false;
          return true;
        });

        if (orderBy?.uploadDate === "asc") {
          matches.sort(
            (a, b) =>
              new Date(a.uploadDate).getTime() - new Date(b.uploadDate).getTime()
          );
        }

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
      delete: async ({ where }: any) => {
        const idx = invoices.findIndex((inv) => inv.id === where?.id);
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

    syncJob: {
      create: async ({ data }: any) => {
        const record = {
          id: data.id || `sync-${syncJobs.length + 1}`,
          status: data.status || "PENDING",
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        };
        syncJobs.push(record);
        return { ...record };
      },
      findMany: async ({ where }: any) => {
        return syncJobs
          .filter((j) => {
            if (where?.invoiceId && j.invoiceId !== where.invoiceId) return false;
            if (where?.sheetId && j.sheetId !== where.sheetId) return false;
            if (where?.shopId && j.shopId !== where.shopId) return false;
            return true;
          })
          .map((j) => ({ ...j }));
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
      return await fn(db);
    },
  };

  return db;
}

/**
 * Creates valid PDF buffer starting with standard %PDF-1.4 header
 */
function createMockPdf(content: string = "Sample Delivery Challan"): Buffer {
  return Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n${content}\n%%EOF`);
}

// -------------------------------------------------------------
// 1. Validation & Utility Functions Tests
// -------------------------------------------------------------

test("validateInvoiceFile: rejects non-PDF file extensions", () => {
  const dummyBuffer = createMockPdf();

  assert.throws(
    () => validateInvoiceFile("malicious.exe", dummyBuffer),
    (err: any) => err.code === "INVALID_FILE_TYPE" && err.statusCode === 400
  );

  assert.throws(
    () => validateInvoiceFile("receipt.txt", dummyBuffer),
    (err: any) => err.code === "INVALID_FILE_TYPE" && err.statusCode === 400
  );

  assert.throws(
    () => validateInvoiceFile("challan.pdf.exe", dummyBuffer),
    (err: any) => err.code === "INVALID_FILE_TYPE" && err.statusCode === 400
  );
});

test("validateInvoiceFile: accepts valid .pdf and uppercase .PDF extensions", () => {
  const dummyBuffer = createMockPdf();

  assert.doesNotThrow(() => validateInvoiceFile("challan_morning.pdf", dummyBuffer));
  assert.doesNotThrow(() => validateInvoiceFile("DEPOT_INVOICE.PDF", dummyBuffer));
});

test("validateInvoiceFile: rejects empty (0-byte) file buffer", () => {
  const emptyBuffer = Buffer.alloc(0);

  assert.throws(
    () => validateInvoiceFile("empty_challan.pdf", emptyBuffer),
    (err: any) => err.code === "EMPTY_FILE" && err.statusCode === 400
  );
});

test("validateInvoiceFile: rejects file exceeding 20MB maximum size limit", () => {
  const oversizedBuffer = Buffer.alloc(21 * 1024 * 1024); // 21 MB
  oversizedBuffer.write("%PDF-1.4");

  assert.throws(
    () => validateInvoiceFile("huge_challan.pdf", oversizedBuffer),
    (err: any) => err.code === "FILE_TOO_LARGE" && err.statusCode === 400
  );
});

test("validateInvoiceFile: rejects non-PDF MIME types", () => {
  const dummyBuffer = createMockPdf();

  assert.throws(
    () => validateInvoiceFile("challan.pdf", dummyBuffer, "image/png"),
    (err: any) => err.code === "INVALID_FILE_TYPE" && err.statusCode === 400
  );
});

test("validateInvoiceFile: rejects files renamed to .pdf that lack %PDF signature", () => {
  const fakePdf = Buffer.from("MZThisIsAnExecutableNotAPdfFile12345");

  assert.throws(
    () => validateInvoiceFile("fake.pdf", fakePdf),
    (err: any) => err.code === "INVALID_FILE_TYPE" && err.statusCode === 400
  );
});

test("validateInvoiceFile: rejects short buffers (< 4 bytes) that cannot have %PDF signature", () => {
  // Edge case: 1, 2, and 3 byte buffers must not bypass magic byte verification
  assert.throws(
    () => validateInvoiceFile("tiny.pdf", Buffer.from("123")),
    (err: any) => err.code === "INVALID_FILE_TYPE" && err.statusCode === 400
  );
  assert.throws(
    () => validateInvoiceFile("one_byte.pdf", Buffer.from("%")),
    (err: any) => err.code === "INVALID_FILE_TYPE" && err.statusCode === 400
  );
});

test("validateInvoiceFile: rejects null or undefined buffer with EMPTY_FILE", () => {
  assert.throws(
    () => validateInvoiceFile("test.pdf", null as any),
    (err: any) => err.code === "EMPTY_FILE" && err.statusCode === 400
  );
  assert.throws(
    () => validateInvoiceFile("test.pdf", undefined as any),
    (err: any) => err.code === "EMPTY_FILE" && err.statusCode === 400
  );
});

test("validateInvoiceFile: accepts valid PDF with MIME type parameters (e.g. charset)", () => {
  const dummyBuffer = createMockPdf();
  assert.doesNotThrow(() =>
    validateInvoiceFile("challan.pdf", dummyBuffer, "application/pdf; charset=binary")
  );
  assert.doesNotThrow(() =>
    validateInvoiceFile("challan.pdf", dummyBuffer, "application/pdf; name=challan.pdf")
  );
});

test("computeFileHash: generates deterministic 64-character SHA-256 hex checksum", () => {
  const bufA = createMockPdf("Challan Depot A");
  const bufB = createMockPdf("Challan Depot A");
  const bufC = createMockPdf("Challan Depot B");

  const hashA = computeFileHash(bufA);
  const hashB = computeFileHash(bufB);
  const hashC = computeFileHash(bufC);

  assert.strictEqual(hashA.length, 64);
  assert.strictEqual(hashA, hashB, "Identical buffers must produce identical hashes");
  assert.notStrictEqual(hashA, hashC, "Different buffers must produce distinct hashes");
});

test("sanitizeFilename: strips directory traversal and illegal characters", () => {
  assert.strictEqual(
    sanitizeFilename("../../etc/passwd.pdf"),
    "passwd.pdf"
  );
  assert.strictEqual(
    sanitizeFilename("Morning Challan (Beer) #1.pdf"),
    "Morning_Challan__Beer___1.pdf"
  );
  // Windows backslash path normalization
  assert.strictEqual(
    sanitizeFilename("C:\\Users\\Vivek\\Desktop\\Morning_Challan.pdf"),
    "Morning_Challan.pdf"
  );
});

test("formatFileSize: formats bytes to B, KB, and MB correctly", () => {
  assert.strictEqual(formatFileSize(0), "0 B");
  assert.strictEqual(formatFileSize(500), "500 B");
  assert.strictEqual(formatFileSize(1024), "1.0 KB");
  assert.strictEqual(formatFileSize(250 * 1024), "250.0 KB");
  assert.strictEqual(formatFileSize(2.5 * 1024 * 1024), "2.50 MB");
});

// -------------------------------------------------------------
// 2. Ingestion Service & Duplicate Guard Tests
// -------------------------------------------------------------

test("InvoiceService: uploading a PDF creates an Invoice and SyncJob outbox record", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "google-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const pdfBuffer = createMockPdf("Morning Beer Challan #401");
  const result = await invoiceService.uploadInvoice({
    shopId: "shop-1",
    sheetId: "sheet-1",
    filename: "Beer_Challan_401.pdf",
    buffer: pdfBuffer,
    prismaClient: db,
  });

  assert.ok(result.invoice);
  assert.strictEqual(result.invoice.sheetId, "sheet-1");
  assert.strictEqual(result.invoice.shopId, "shop-1");
  assert.strictEqual(result.invoice.filename, "Beer_Challan_401.pdf");
  assert.strictEqual(result.invoice.fileSize, pdfBuffer.length);
  assert.strictEqual(result.invoice.fileHash, computeFileHash(pdfBuffer));

  // Verify Outbox SyncJob record created in same transaction
  assert.ok(result.syncJob);
  assert.strictEqual(result.syncJob.jobType, "INVOICE_PDF");
  assert.strictEqual(result.syncJob.status, "PENDING");
  assert.strictEqual(result.syncJob.invoiceId, result.invoice.id);
  assert.strictEqual(result.syncJob.shopId, "shop-1");
  assert.strictEqual(result.syncJob.payload.fileHash, result.invoice.fileHash);

  // Check state in mock database
  assert.strictEqual(db._invoices.length, 1);
  assert.strictEqual(db._syncJobs.length, 1);
});

test("InvoiceService: uploading the identical PDF to the same sheet is rejected with 409 DUPLICATE_CHALLAN_PDF", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "google-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const pdfBuffer = createMockPdf("Depot Challan Duplicate Test");

  // First upload: succeeds
  await invoiceService.uploadInvoice({
    shopId: "shop-1",
    sheetId: "sheet-1",
    filename: "Depot_Challan.pdf",
    buffer: pdfBuffer,
    prismaClient: db,
  });

  // Second upload with same PDF (even with different filename): must be rejected
  await assert.rejects(
    async () => {
      await invoiceService.uploadInvoice({
        shopId: "shop-1",
        sheetId: "sheet-1",
        filename: "Renamed_Depot_Challan.pdf",
        buffer: pdfBuffer,
        prismaClient: db,
      });
    },
    (err: any) => {
      assert.strictEqual(err.statusCode, 409);
      assert.strictEqual(err.code, "DUPLICATE_CHALLAN_PDF");
      assert.strictEqual(
        err.message,
        "This challan PDF has already been uploaded for this date."
      );
      return true;
    }
  );

  // Still only 1 invoice and 1 sync job recorded
  assert.strictEqual(db._invoices.length, 1);
  assert.strictEqual(db._syncJobs.length, 1);
});

test("InvoiceService: supports multiple distinct PDFs attached to the same daily sheet (Beer + IMFL)", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "google-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const beerChallan = createMockPdf("Depot Delivery: 50 Cases Kingfisher Beer");
  const liquorChallan = createMockPdf("Depot Delivery: 30 Cases Royal Stag IMFL");

  const res1 = await invoiceService.uploadInvoice({
    shopId: "shop-1",
    sheetId: "sheet-1",
    filename: "Beer_Morning_Challan.pdf",
    buffer: beerChallan,
    prismaClient: db,
  });

  const res2 = await invoiceService.uploadInvoice({
    shopId: "shop-1",
    sheetId: "sheet-1",
    filename: "Liquor_Afternoon_Challan.pdf",
    buffer: liquorChallan,
    prismaClient: db,
  });

  assert.strictEqual(db._invoices.length, 2);
  assert.strictEqual(db._syncJobs.length, 2);
  assert.notStrictEqual(res1.invoice.fileHash, res2.invoice.fileHash);

  // List invoices for this sheet
  const list = await invoiceService.listInvoicesForSheet({
    shopId: "shop-1",
    sheetId: "sheet-1",
    prismaClient: db,
  });

  assert.strictEqual(list.length, 2);
  assert.strictEqual(list[0].filename, "Beer_Morning_Challan.pdf");
  assert.strictEqual(list[1].filename, "Liquor_Afternoon_Challan.pdf");
});

test("InvoiceService: allows identical PDF to be uploaded to a DIFFERENT daily sheet", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "google-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });
  await db.dailySheet.create({ data: { id: "sheet-2", shopId: "shop-1", sheetDate: "2026-01-25" } });

  const pdfBuffer = createMockPdf("Standard Depot Challan Copy");

  // Upload to Day 1
  await invoiceService.uploadInvoice({
    shopId: "shop-1",
    sheetId: "sheet-1",
    filename: "Challan_Day1.pdf",
    buffer: pdfBuffer,
    prismaClient: db,
  });

  // Upload identical buffer to Day 2: allowed because deduplication is scoped per sheet
  const day2Res = await invoiceService.uploadInvoice({
    shopId: "shop-1",
    sheetId: "sheet-2",
    filename: "Challan_Day2.pdf",
    buffer: pdfBuffer,
    prismaClient: db,
  });

  assert.ok(day2Res.invoice);
  assert.strictEqual(db._invoices.length, 2);
});

test("InvoiceService: strict tenant isolation prevents cross-tenant upload and listing", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-A", ownerGoogleId: "google-A", name: "Shop A", area: "Area A" } });
  await db.shop.create({ data: { id: "shop-B", ownerGoogleId: "google-B", name: "Shop B", area: "Area B" } });

  await db.dailySheet.create({ data: { id: "sheet-A", shopId: "shop-A", sheetDate: "2026-01-24" } });
  await db.dailySheet.create({ data: { id: "sheet-B", shopId: "shop-B", sheetDate: "2026-01-24" } });

  const pdfBuffer = createMockPdf("Shop B Secret Challan");

  // Shop A tries to upload to Shop B's sheet -> 403 Forbidden
  await assert.rejects(
    async () => {
      await invoiceService.uploadInvoice({
        shopId: "shop-A",
        sheetId: "sheet-B",
        filename: "Spy_Challan.pdf",
        buffer: pdfBuffer,
        prismaClient: db,
      });
    },
    (err: any) => err.statusCode === 403 && err.code === "FORBIDDEN_CROSS_TENANT"
  );

  // Shop B uploads legitimately
  const bUpload = await invoiceService.uploadInvoice({
    shopId: "shop-B",
    sheetId: "sheet-B",
    filename: "ShopB_Challan.pdf",
    buffer: pdfBuffer,
    prismaClient: db,
  });

  // Shop A tries to list Shop B's invoices -> 403 Forbidden
  await assert.rejects(
    async () => {
      await invoiceService.listInvoicesForSheet({
        shopId: "shop-A",
        sheetId: "sheet-B",
        prismaClient: db,
      });
    },
    (err: any) => err.statusCode === 403 && err.code === "FORBIDDEN_CROSS_TENANT"
  );

  // Shop A tries to delete Shop B's invoice -> 403 Forbidden
  await assert.rejects(
    async () => {
      await invoiceService.deleteInvoice({
        shopId: "shop-A",
        invoiceId: bUpload.invoice.id,
        prismaClient: db,
      });
    },
    (err: any) => err.statusCode === 403 && err.code === "FORBIDDEN_CROSS_TENANT"
  );
});

test("InvoiceService: deleting an invoice cleans up the record and pending SyncJobs", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "google-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const pdfBuffer = createMockPdf("Challan to be deleted");
  const uploadRes = await invoiceService.uploadInvoice({
    shopId: "shop-1",
    sheetId: "sheet-1",
    filename: "Delete_Me.pdf",
    buffer: pdfBuffer,
    prismaClient: db,
  });

  assert.strictEqual(db._invoices.length, 1);
  assert.strictEqual(db._syncJobs.length, 1);

  // Delete invoice
  const deleteRes = await invoiceService.deleteInvoice({
    shopId: "shop-1",
    sheetId: "sheet-1",
    invoiceId: uploadRes.invoice.id,
    prismaClient: db,
  });

  assert.strictEqual(deleteRes.success, true);
  assert.strictEqual(deleteRes.deletedId, uploadRes.invoice.id);
  assert.strictEqual(db._invoices.length, 0);
  assert.strictEqual(db._syncJobs.length, 0);

  // Re-uploading identical PDF is now allowed since prior was deleted
  const reupload = await invoiceService.uploadInvoice({
    shopId: "shop-1",
    sheetId: "sheet-1",
    filename: "Delete_Me.pdf",
    buffer: pdfBuffer,
    prismaClient: db,
  });

  assert.ok(reupload.invoice);
  assert.strictEqual(db._invoices.length, 1);
});

// -------------------------------------------------------------
// 3. API Route Handlers Tests
// -------------------------------------------------------------

test("POST /api/sheets/[id]/invoices: handles multipart/form-data upload successfully (201 Created)", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "user-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const pdfBytes = createMockPdf("Morning Challan API Test");
  const file = new File([pdfBytes as any], "Delivery_Challan.pdf", { type: "application/pdf" });
  const formData = new FormData();
  formData.append("file", file);

  const req = new Request("http://localhost:3000/api/sheets/sheet-1/invoices", {
    method: "POST",
    body: formData,
  });

  const session = { user: { googleSub: "user-1" } };
  const res = await handlePostSheetInvoice(req, { params: { id: "sheet-1" } }, { session, prismaClient: db });

  assert.strictEqual(res.status, 201);
  const data = await res.json();
  assert.strictEqual(data.success, true);
  assert.strictEqual(data.invoice.filename, "Delivery_Challan.pdf");
  assert.strictEqual(data.syncJob.jobType, "INVOICE_PDF");
  assert.strictEqual(data.syncJob.status, "PENDING");
});

test("POST /api/sheets/[id]/invoices: rejects duplicate upload with 409 Conflict", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "user-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const pdfBytes = createMockPdf("Duplicate Test Binary");
  const session = { user: { googleSub: "user-1" } };

  // 1st Upload
  const file1 = new File([pdfBytes as any], "Challan_1.pdf", { type: "application/pdf" });
  const form1 = new FormData();
  form1.append("file", file1);
  const req1 = new Request("http://localhost:3000/api/sheets/sheet-1/invoices", { method: "POST", body: form1 });
  const res1 = await handlePostSheetInvoice(req1, { params: { id: "sheet-1" } }, { session, prismaClient: db });
  assert.strictEqual(res1.status, 201);

  // 2nd Upload identical binary
  const file2 = new File([pdfBytes as any], "Challan_2.pdf", { type: "application/pdf" });
  const form2 = new FormData();
  form2.append("file", file2);
  const req2 = new Request("http://localhost:3000/api/sheets/sheet-1/invoices", { method: "POST", body: form2 });
  const res2 = await handlePostSheetInvoice(req2, { params: { id: "sheet-1" } }, { session, prismaClient: db });

  assert.strictEqual(res2.status, 409);
  const data2 = await res2.json();
  assert.strictEqual(data2.code, "DUPLICATE_CHALLAN_PDF");
  assert.strictEqual(data2.error, "This challan PDF has already been uploaded for this date.");
});

test("POST /api/sheets/[id]/invoices: rejects unauthenticated requests with 401 Unauthorized", async () => {
  const db = createMockPrisma();
  const pdfBytes = createMockPdf();
  const file = new File([pdfBytes as any], "Challan.pdf", { type: "application/pdf" });
  const formData = new FormData();
  formData.append("file", file);

  const req = new Request("http://localhost:3000/api/sheets/sheet-1/invoices", {
    method: "POST",
    body: formData,
  });

  const res = await handlePostSheetInvoice(req, { params: { id: "sheet-1" } }, { session: null, prismaClient: db });
  assert.strictEqual(res.status, 401);
});

test("POST /api/sheets/[id]/invoices: rejects non-PDF file upload with 400 Bad Request", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "user-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const session = { user: { googleSub: "user-1" } };
  const textBytes = Buffer.from("Hello world not a pdf");
  const file = new File([textBytes], "malicious.exe", { type: "application/x-msdownload" });
  const formData = new FormData();
  formData.append("file", file);

  const req = new Request("http://localhost:3000/api/sheets/sheet-1/invoices", {
    method: "POST",
    body: formData,
  });

  const res = await handlePostSheetInvoice(req, { params: { id: "sheet-1" } }, { session, prismaClient: db });
  assert.strictEqual(res.status, 400);
  const data = await res.json();
  assert.strictEqual(data.code, "INVALID_FILE_TYPE");
});

test("GET /api/sheets/[id]/invoices: retrieves attached invoices with strict tenant isolation", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "user-1", name: "Shop 1", area: "Area 1" } });
  await db.shop.create({ data: { id: "shop-2", ownerGoogleId: "user-2", name: "Shop 2", area: "Area 2" } });

  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });
  await db.dailySheet.create({ data: { id: "sheet-2", shopId: "shop-2", sheetDate: "2026-01-24" } });

  // Add invoice to Shop 1
  const pdfBytes = createMockPdf("Shop 1 Beer Invoice");
  await invoiceService.uploadInvoice({
    shopId: "shop-1",
    sheetId: "sheet-1",
    filename: "Beer.pdf",
    buffer: pdfBytes,
    prismaClient: db,
  });

  // Shop 1 queries own sheet -> 200 OK
  const req1 = new Request("http://localhost:3000/api/sheets/sheet-1/invoices");
  const res1 = await handleGetSheetInvoices(req1, { params: { id: "sheet-1" } }, { session: { user: { googleSub: "user-1" } }, prismaClient: db });
  assert.strictEqual(res1.status, 200);
  const data1 = await res1.json();
  assert.strictEqual(data1.invoices.length, 1);
  assert.strictEqual(data1.invoices[0].filename, "Beer.pdf");

  // Shop 2 queries Shop 1 sheet -> 403 Forbidden
  const req2 = new Request("http://localhost:3000/api/sheets/sheet-1/invoices");
  const res2 = await handleGetSheetInvoices(req2, { params: { id: "sheet-1" } }, { session: { user: { googleSub: "user-2" } }, prismaClient: db });
  assert.strictEqual(res2.status, 403);
});

test("DELETE /api/sheets/[id]/invoices/[invoiceId]: deletes invoice and associated sync job", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "user-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const pdfBytes = createMockPdf("Challan to delete via API");
  const upload = await invoiceService.uploadInvoice({
    shopId: "shop-1",
    sheetId: "sheet-1",
    filename: "To_Delete.pdf",
    buffer: pdfBytes,
    prismaClient: db,
  });

  const session = { user: { googleSub: "user-1" } };
  const req = new Request(`http://localhost:3000/api/sheets/sheet-1/invoices/${upload.invoice.id}`, {
    method: "DELETE",
  });

  const res = await handleDeleteSheetInvoiceParam(
    req,
    { params: { id: "sheet-1", invoiceId: upload.invoice.id } },
    { session, prismaClient: db }
  );

  assert.strictEqual(res.status, 200);
  const data = await res.json();
  assert.strictEqual(data.success, true);
  assert.strictEqual(data.deletedId, upload.invoice.id);
  assert.strictEqual(db._invoices.length, 0);
  assert.strictEqual(db._syncJobs.length, 0);
});

test("Top-Level /api/invoices and /api/invoices/[invoiceId] endpoints operate correctly", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "user-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const session = { user: { googleSub: "user-1" } };
  const pdfBytes = createMockPdf("Top Level API Invoice");

  // POST /api/invoices
  const file = new File([pdfBytes as any], "Top_Level.pdf", { type: "application/pdf" });
  const form = new FormData();
  form.append("file", file);
  form.append("sheetId", "sheet-1");

  const postReq = new Request("http://localhost:3000/api/invoices", { method: "POST", body: form });
  const postRes = await handlePostInvoiceRoot(postReq, {}, { session, prismaClient: db });
  assert.strictEqual(postRes.status, 201);
  const postData = await postRes.json();
  const invoiceId = postData.invoice.id;

  // GET /api/invoices?sheetId=sheet-1
  const getReq = new Request("http://localhost:3000/api/invoices?sheetId=sheet-1");
  const getRes = await handleGetInvoiceRoot(getReq, {}, { session, prismaClient: db });
  assert.strictEqual(getRes.status, 200);
  const getData = await getRes.json();
  assert.strictEqual(getData.invoices.length, 1);

  // DELETE /api/invoices/[invoiceId]
  const delReq = new Request(`http://localhost:3000/api/invoices/${invoiceId}`, { method: "DELETE" });
  const delRes = await handleDeleteInvoiceRoot(delReq, { params: { invoiceId } }, { session, prismaClient: db });
  assert.strictEqual(delRes.status, 200);
  assert.strictEqual(db._invoices.length, 0);
});

// -------------------------------------------------------------
// 4. Edge Cases & Boundary Value Tests
// -------------------------------------------------------------

test("DELETE /api/sheets/[id]/invoices?invoiceId=...: query parameter deletion works and validates missing id", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "user-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const session = { user: { googleSub: "user-1" } };
  const upload = await invoiceService.uploadInvoice({
    shopId: "shop-1",
    sheetId: "sheet-1",
    filename: "Challan_Query_Del.pdf",
    buffer: createMockPdf("Challan to delete via query param"),
    prismaClient: db,
  });

  // 1. Missing invoiceId query param -> 400
  const badReq = new Request("http://localhost:3000/api/sheets/sheet-1/invoices", { method: "DELETE" });
  const badRes = await handleDeleteSheetInvoiceQuery(badReq, { params: { id: "sheet-1" } }, { session, prismaClient: db });
  assert.strictEqual(badRes.status, 400);

  // 2. Valid invoiceId query param -> 200 OK
  const goodReq = new Request(`http://localhost:3000/api/sheets/sheet-1/invoices?invoiceId=${upload.invoice.id}`, { method: "DELETE" });
  const goodRes = await handleDeleteSheetInvoiceQuery(goodReq, { params: { id: "sheet-1" } }, { session, prismaClient: db });
  assert.strictEqual(goodRes.status, 200);
  assert.strictEqual(db._invoices.length, 0);
});

test("GET /api/sheets/[id]/invoices/[invoiceId]: retrieves single invoice and enforces tenant isolation", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "user-1", name: "Shop 1", area: "Area 1" } });
  await db.shop.create({ data: { id: "shop-2", ownerGoogleId: "user-2", name: "Shop 2", area: "Area 2" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const upload = await invoiceService.uploadInvoice({
    shopId: "shop-1",
    sheetId: "sheet-1",
    filename: "Single_Invoice.pdf",
    buffer: createMockPdf("Single Invoice Content"),
    prismaClient: db,
  });

  // Shop 1 gets own invoice -> 200 OK
  const req1 = new Request(`http://localhost:3000/api/sheets/sheet-1/invoices/${upload.invoice.id}`);
  const res1 = await handleGetSingleSheetInvoice(req1, { params: { id: "sheet-1", invoiceId: upload.invoice.id } }, { session: { user: { googleSub: "user-1" } }, prismaClient: db });
  assert.strictEqual(res1.status, 200);
  const data1 = await res1.json();
  assert.strictEqual(data1.invoice.filename, "Single_Invoice.pdf");

  // Shop 2 attempts to get Shop 1 invoice -> 403 Forbidden
  const req2 = new Request(`http://localhost:3000/api/sheets/sheet-1/invoices/${upload.invoice.id}`);
  const res2 = await handleGetSingleSheetInvoice(req2, { params: { id: "sheet-1", invoiceId: upload.invoice.id } }, { session: { user: { googleSub: "user-2" } }, prismaClient: db });
  assert.strictEqual(res2.status, 403);
});

test("POST /api/sheets/[id]/invoices: supports JSON base64 payload upload", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "user-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const pdfBytes = createMockPdf("Base64 JSON Upload Challan");
  const base64 = pdfBytes.toString("base64");

  const req = new Request("http://localhost:3000/api/sheets/sheet-1/invoices", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: "Base64_Challan.pdf",
      contentBase64: base64,
      mimeType: "application/pdf",
    }),
  });

  const session = { user: { googleSub: "user-1" } };
  const res = await handlePostSheetInvoice(req, { params: { id: "sheet-1" } }, { session, prismaClient: db });

  assert.strictEqual(res.status, 201);
  const data = await res.json();
  assert.strictEqual(data.success, true);
  assert.strictEqual(data.invoice.filename, "Base64_Challan.pdf");
});

test("InvoiceService: edge case error handling on missing parameters and mismatched sheets", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "user-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });
  await db.dailySheet.create({ data: { id: "sheet-2", shopId: "shop-1", sheetDate: "2026-01-25" } });

  const pdfBytes = createMockPdf("Edge Case Buffer");

  // Missing shopId
  await assert.rejects(
    async () => invoiceService.uploadInvoice({ shopId: "", sheetId: "sheet-1", filename: "a.pdf", buffer: pdfBytes, prismaClient: db }),
    (err: any) => err.code === "MISSING_SHOP_ID" && err.statusCode === 400
  );

  // Missing sheetId
  await assert.rejects(
    async () => invoiceService.uploadInvoice({ shopId: "shop-1", sheetId: "", filename: "a.pdf", buffer: pdfBytes, prismaClient: db }),
    (err: any) => err.code === "MISSING_SHEET_ID" && err.statusCode === 400
  );

  // Nonexistent sheetId
  await assert.rejects(
    async () => invoiceService.uploadInvoice({ shopId: "shop-1", sheetId: "nonexistent", filename: "a.pdf", buffer: pdfBytes, prismaClient: db }),
    (err: any) => err.code === "SHEET_NOT_FOUND" && err.statusCode === 404
  );

  // Upload legitimate invoice to sheet-1
  const up = await invoiceService.uploadInvoice({
    shopId: "shop-1",
    sheetId: "sheet-1",
    filename: "Valid.pdf",
    buffer: pdfBytes,
    prismaClient: db,
  });

  // Delete invoice with mismatched sheetId -> 400 INVOICE_SHEET_MISMATCH
  await assert.rejects(
    async () => invoiceService.deleteInvoice({
      shopId: "shop-1",
      sheetId: "sheet-2", // mismatched
      invoiceId: up.invoice.id,
      prismaClient: db,
    }),
    (err: any) => err.code === "INVOICE_SHEET_MISMATCH" && err.statusCode === 400
  );

  // Delete nonexistent invoiceId -> 404 INVOICE_NOT_FOUND
  await assert.rejects(
    async () => invoiceService.deleteInvoice({
      shopId: "shop-1",
      invoiceId: "missing-inv-id",
      prismaClient: db,
    }),
    (err: any) => err.code === "INVOICE_NOT_FOUND" && err.statusCode === 404
  );
});

test("saveInvoiceFileToDisk and deleteInvoiceFileFromDisk: handles physical disk file lifecycle", async () => {
  const fs = await import("node:fs");
  const testBuffer = createMockPdf("Physical Disk Test File");
  const testHash = computeFileHash(testBuffer);

  const filePath = await saveInvoiceFileToDisk("2026-01-24", testHash, "test_challan.pdf", testBuffer);
  assert.ok(fs.existsSync(filePath), "Saved invoice file must exist on disk");

  // Deleting file from disk
  await deleteInvoiceFileFromDisk(filePath);
  assert.strictEqual(fs.existsSync(filePath), false, "File should be removed after deletion");

  // Calling deleteInvoiceFileFromDisk with null or nonexistent file should not throw
  await assert.doesNotReject(async () => deleteInvoiceFileFromDisk(null));
  await assert.doesNotReject(async () => deleteInvoiceFileFromDisk("/nonexistent/path/file.pdf"));
});

test("formatUploadTimestamp: handles invalid date inputs defensively", () => {
  assert.strictEqual(formatUploadTimestamp("invalid-date-string"), "");
  assert.strictEqual(formatUploadTimestamp(null as any), "");
});

test("POST /api/sheets/[id]/invoices: rejects form submission where file is a text string with 400 (not 500)", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "user-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const form = new FormData();
  form.append("file", "This is plain text and not a file");

  const req = new Request("http://localhost:3000/api/sheets/sheet-1/invoices", {
    method: "POST",
    body: form,
  });

  const session = { user: { googleSub: "user-1" } };
  const res = await handlePostSheetInvoice(req, { params: { id: "sheet-1" } }, { session, prismaClient: db });

  assert.strictEqual(res.status, 400);
  const data = await res.json();
  assert.strictEqual(data.code, "EMPTY_FILE");
});

test("POST /api/invoices: rejects form submission where file is a text string with 400 (not 500)", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "user-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const form = new FormData();
  form.append("file", "This is plain text and not a file");
  form.append("sheetId", "sheet-1");

  const req = new Request("http://localhost:3000/api/invoices", {
    method: "POST",
    body: form,
  });

  const session = { user: { googleSub: "user-1" } };
  const res = await handlePostInvoiceRoot(req, {}, { session, prismaClient: db });

  assert.strictEqual(res.status, 400);
  const data = await res.json();
  assert.strictEqual(data.code, "EMPTY_FILE");
});

test("InvoiceService: concurrent uploads handle P2002 race condition and return 409 DUPLICATE_CHALLAN_PDF", async () => {
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "user-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const pdfBuffer = createMockPdf("Simulated Concurrent Upload Challan");

  // Simulate two concurrent requests arriving before either has committed:
  // Both query `findFirst` and find null, then both proceed to `tx.invoice.create`.
  // The first succeeds; the second receives P2002 from database constraint.
  const originalFindFirst = db.invoice.findFirst;
  let findFirstCalls = 0;
  db.invoice.findFirst = async (...args: any[]) => {
    findFirstCalls++;
    if (findFirstCalls <= 2) {
      // Simulate race window where neither client sees the other's record
      return null;
    }
    return originalFindFirst.apply(db.invoice, args);
  };

  const [res1, res2] = await Promise.allSettled([
    invoiceService.uploadInvoice({
      shopId: "shop-1",
      sheetId: "sheet-1",
      filename: "Concurrent_Beer_1.pdf",
      buffer: pdfBuffer,
      prismaClient: db,
    }),
    invoiceService.uploadInvoice({
      shopId: "shop-1",
      sheetId: "sheet-1",
      filename: "Concurrent_Beer_2.pdf",
      buffer: pdfBuffer,
      prismaClient: db,
    }),
  ]);

  // One of them must have fulfilled, and the other must have been rejected with 409 DUPLICATE_CHALLAN_PDF
  const fulfilled = [res1, res2].find((r) => r.status === "fulfilled") as PromiseFulfilledResult<any>;
  const rejected = [res1, res2].find((r) => r.status === "rejected") as PromiseRejectedResult;

  assert.ok(fulfilled, "One concurrent upload must succeed");
  assert.ok(rejected, "The competing upload must be rejected");
  assert.strictEqual(rejected.reason.statusCode, 409);
  assert.strictEqual(rejected.reason.code, "DUPLICATE_CHALLAN_PDF");
  assert.strictEqual(rejected.reason.message, "This challan PDF has already been uploaded for this date.");

  // Restore findFirst
  db.invoice.findFirst = originalFindFirst;
});

test("InvoiceService: deleteInvoice cleans up disk file even when syncJobs is empty", async () => {
  const fs = await import("node:fs");
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "user-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const pdfBuffer = createMockPdf("Challan with emptied syncJobs");
  const up = await invoiceService.uploadInvoice({
    shopId: "shop-1",
    sheetId: "sheet-1",
    filename: "Orphan_SyncJob_Challan.pdf",
    buffer: pdfBuffer,
    prismaClient: db,
  });

  assert.ok(fs.existsSync(up.filePath), "File must exist on disk");

  // Simulate background sync worker already processed and removed syncJobs
  db._syncJobs.length = 0;

  // Now delete the invoice: fallback should delete the file based on (sheetDate, fileHash, filename)
  await invoiceService.deleteInvoice({
    shopId: "shop-1",
    sheetId: "sheet-1",
    invoiceId: up.invoice.id,
    prismaClient: db,
  });

  assert.strictEqual(fs.existsSync(up.filePath), false, "File on disk must be cleaned up via fallback");
});

test("InvoiceService: uploadInvoice cleans up written disk file if database record persistence fails", async () => {
  const fs = await import("node:fs");
  const db = createMockPrisma();
  await db.shop.create({ data: { id: "shop-1", ownerGoogleId: "user-1", name: "Shop 1", area: "Area 1" } });
  await db.dailySheet.create({ data: { id: "sheet-1", shopId: "shop-1", sheetDate: "2026-01-24" } });

  const pdfBuffer = createMockPdf("Failing DB Insert Challan");
  const expectedHash = computeFileHash(pdfBuffer);
  const expectedPath = await (async () => {
    const parts = "2026-01-24".split("-");
    const pathMod = await import("node:path");
    return pathMod.join(process.cwd(), "uploads", "invoices", parts[0], parts[1], `2026-01-24_${expectedHash.slice(0, 12)}_Failed_DB.pdf`);
  })();

  // Mock tx.invoice.create to fail with unexpected error
  db.invoice.create = async () => {
    throw new Error("Database connection lost");
  };

  await assert.rejects(
    async () => invoiceService.uploadInvoice({
      shopId: "shop-1",
      sheetId: "sheet-1",
      filename: "Failed_DB.pdf",
      buffer: pdfBuffer,
      prismaClient: db,
    }),
    (err: any) => err.message === "Database connection lost"
  );

  assert.strictEqual(fs.existsSync(expectedPath), false, "Disk file must be cleaned up if database transaction fails");
});

