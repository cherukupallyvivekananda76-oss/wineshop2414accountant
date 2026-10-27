// ==========================================
// Service: Multi-Invoice PDF Ingestion & Duplicate Hash Guard
// Wine Shop Retail Ledger System
// ==========================================

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolvePrismaClient, TenantError } from "../lib/tenant.ts";

export const MAX_INVOICE_FILE_SIZE = 20 * 1024 * 1024; // 20 MB limit

export class InvoiceError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode = 400, code = "INVOICE_ERROR") {
    super(message);
    this.name = "InvoiceError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface UploadInvoiceInput {
  shopId: string;
  sheetId: string;
  filename: string;
  buffer: Buffer | Uint8Array;
  mimeType?: string | null;
  prismaClient?: any;
}

export interface InvoiceRecord {
  id: string;
  sheetId: string;
  shopId: string;
  filename: string;
  fileHash: string;
  fileSize: number;
  gdriveFileId?: string | null;
  uploadDate: Date;
  syncJobs?: any[];
}

export interface UploadInvoiceResult {
  invoice: InvoiceRecord;
  syncJob: any;
  filePath: string;
}

/**
 * Computes the SHA-256 hexadecimal checksum of a file buffer.
 */
export function computeFileHash(buffer: Buffer | Uint8Array): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

/**
 * Validates uploaded file binary, size, and extension.
 */
export function validateInvoiceFile(
  filename: string,
  buffer: Buffer | Uint8Array,
  mimeType?: string | null
): void {
  if (!filename || typeof filename !== "string") {
    throw new InvoiceError(
      "A valid filename is required.",
      400,
      "INVALID_FILENAME"
    );
  }

  // 1. File extension validation (must end in .pdf)
  if (!filename.toLowerCase().endsWith(".pdf")) {
    throw new InvoiceError(
      "Only PDF documents (.pdf) are accepted for delivery challans.",
      400,
      "INVALID_FILE_TYPE"
    );
  }

  // 2. MIME type check if supplied (strip optional parameters e.g. charset)
  if (mimeType && typeof mimeType === "string") {
    const cleanMime = mimeType.split(";")[0].trim().toLowerCase();
    if (cleanMime !== "application/pdf" && cleanMime !== "application/x-pdf") {
      throw new InvoiceError(
        `Invalid MIME type "${mimeType}". Only application/pdf is permitted.`,
        400,
        "INVALID_FILE_TYPE"
      );
    }
  }

  // 3. Binary size validation
  if (!buffer || buffer.length === 0) {
    throw new InvoiceError(
      "Uploaded file binary is empty (0 bytes).",
      400,
      "EMPTY_FILE"
    );
  }

  const byteLength = buffer.length;
  if (byteLength > MAX_INVOICE_FILE_SIZE) {
    throw new InvoiceError(
      `File size (${(byteLength / (1024 * 1024)).toFixed(2)} MB) exceeds maximum 20MB limit.`,
      400,
      "FILE_TOO_LARGE"
    );
  }

  // 4. Magic bytes validation (PDF must start with %PDF)
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length < 4 || buf.subarray(0, 4).toString("ascii") !== "%PDF") {
    throw new InvoiceError(
      "File content is not a valid PDF document (missing %PDF signature).",
      400,
      "INVALID_FILE_TYPE"
    );
  }
}

/**
 * Sanitizes filename to prevent directory traversal and harmful characters.
 */
export function sanitizeFilename(filename: string): string {
  // Normalize Windows and POSIX separators before taking basename
  const normalized = filename.replace(/\\/g, "/");
  const base = path.basename(normalized);
  const sanitized = base.replace(/[^a-zA-Z0-9._-]/g, "_");
  return sanitized.length > 0 ? sanitized : "challan.pdf";
}

/**
 * Persists raw PDF binary to local storage directory under:
 * uploads/invoices/[YYYY]/[MM]/[sheetDate]_[hash12]_[sanitizedFilename]
 */
export async function saveInvoiceFileToDisk(
  sheetDate: string,
  fileHash: string,
  filename: string,
  buffer: Buffer | Uint8Array
): Promise<string> {
  const parts = sheetDate.split("-");
  const year = parts[0] || "2026";
  const month = parts[1] || "01";

  const uploadDir = path.join(process.cwd(), "uploads", "invoices", year, month);
  await fs.promises.mkdir(uploadDir, { recursive: true });

  const cleanName = sanitizeFilename(filename);
  const hashPrefix = fileHash.slice(0, 12);
  const uniqueName = `${sheetDate}_${hashPrefix}_${cleanName}`;
  const filePath = path.join(uploadDir, uniqueName);

  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  await fs.promises.writeFile(filePath, buf);
  return filePath;
}

/**
 * Deletes an invoice file from disk safely.
 */
export async function deleteInvoiceFileFromDisk(filePath?: string | null): Promise<void> {
  if (!filePath) return;
  try {
    await fs.promises.unlink(filePath);
  } catch {
    // Ignore if file does not exist
  }
}

export class InvoiceService {
  /**
   * Uploads and attaches a delivery challan PDF to a daily sheet.
   * Performs SHA-256 deduplication and enqueues an asynchronous Drive SyncJob in an atomic transaction.
   */
  async uploadInvoice(input: UploadInvoiceInput): Promise<UploadInvoiceResult> {
    const { shopId, sheetId, filename, buffer, mimeType, prismaClient } = input;

    if (!shopId) {
      throw new InvoiceError("shopId is required.", 400, "MISSING_SHOP_ID");
    }
    if (!sheetId) {
      throw new InvoiceError("sheetId is required.", 400, "MISSING_SHEET_ID");
    }

    // 1. Validate file constraints
    validateInvoiceFile(filename, buffer, mimeType);

    // 2. Compute SHA-256 file hash
    const fileHash = computeFileHash(buffer);
    const sanitizedName = sanitizeFilename(filename);
    const db = await resolvePrismaClient(prismaClient);

    const executeUpload = async (tx: any): Promise<UploadInvoiceResult> => {
      // 3. Verify target sheet existence and tenant ownership
      const sheet = await tx.dailySheet.findUnique({
        where: { id: sheetId },
      });

      if (!sheet) {
        throw new InvoiceError(
          `DailySheet with id "${sheetId}" was not found.`,
          404,
          "SHEET_NOT_FOUND"
        );
      }

      if (sheet.shopId !== shopId) {
        throw new TenantError(
          `Forbidden: Target sheet belongs to another shop.`,
          403,
          "FORBIDDEN_CROSS_TENANT"
        );
      }

      // 4. Server-Side SHA-256 Deduplication Guard
      const existingDuplicate = await tx.invoice.findFirst({
        where: {
          sheetId,
          fileHash,
        },
      });

      if (existingDuplicate) {
        throw new InvoiceError(
          "This challan PDF has already been uploaded for this date.",
          409,
          "DUPLICATE_CHALLAN_PDF"
        );
      }

      // 5. Persist file binary to disk
      const filePath = await saveInvoiceFileToDisk(
        sheet.sheetDate,
        fileHash,
        sanitizedName,
        buffer
      );

      // 6. Create Invoice record & SyncJob outbox record
      try {
        const invoice = await tx.invoice.create({
          data: {
            sheetId,
            shopId,
            filename: sanitizedName,
            fileHash,
            fileSize: buffer.length,
            uploadDate: new Date(),
          },
        });

        const syncJob = await tx.syncJob.create({
          data: {
            shopId,
            sheetId,
            invoiceId: invoice.id,
            jobType: "INVOICE_PDF",
            status: "PENDING",
            payload: {
              filename: sanitizedName,
              fileSize: buffer.length,
              fileHash,
              filePath,
              sheetDate: sheet.sheetDate,
            },
          },
        });

        return {
          invoice,
          syncJob,
          filePath,
        };
      } catch (err: any) {
        if (err?.code === "P2002") {
          // If a duplicate exists with a different filename, clean up the orphan file
          const existing = await tx.invoice.findFirst({
            where: { sheetId, fileHash },
          });
          if (existing && existing.filename !== sanitizedName) {
            await deleteInvoiceFileFromDisk(filePath);
          }
          throw new InvoiceError(
            "This challan PDF has already been uploaded for this date.",
            409,
            "DUPLICATE_CHALLAN_PDF"
          );
        }
        // Clean up disk file if database record persistence failed
        await deleteInvoiceFileFromDisk(filePath);
        throw err;
      }
    };

    if (typeof db.$transaction === "function") {
      return await db.$transaction(executeUpload);
    }
    return await executeUpload(db);
  }

  /**
   * Retrieves all attached invoices for a daily sheet with strict tenant isolation.
   */
  async listInvoicesForSheet(options: {
    shopId: string;
    sheetId: string;
    prismaClient?: any;
  }): Promise<InvoiceRecord[]> {
    const { shopId, sheetId, prismaClient } = options;
    const db = await resolvePrismaClient(prismaClient);

    const sheet = await db.dailySheet.findUnique({
      where: { id: sheetId },
    });

    if (!sheet) {
      throw new InvoiceError(
        `DailySheet with id "${sheetId}" was not found.`,
        404,
        "SHEET_NOT_FOUND"
      );
    }

    if (sheet.shopId !== shopId) {
      throw new TenantError(
        "Forbidden: Access denied to other tenant invoices.",
        403,
        "FORBIDDEN_CROSS_TENANT"
      );
    }

    const invoices = await db.invoice.findMany({
      where: {
        sheetId,
        shopId,
      },
      include: {
        syncJobs: true,
      },
      orderBy: {
        uploadDate: "asc",
      },
    });

    return invoices;
  }

  /**
   * Deletes an attached challan and its pending SyncJobs with strict tenant authorization.
   */
  async deleteInvoice(options: {
    shopId: string;
    invoiceId: string;
    sheetId?: string;
    prismaClient?: any;
  }): Promise<{ success: boolean; deletedId: string }> {
    const { shopId, invoiceId, sheetId, prismaClient } = options;
    const db = await resolvePrismaClient(prismaClient);

    const executeDelete = async (tx: any) => {
      const invoice = await tx.invoice.findUnique({
        where: { id: invoiceId },
        include: { syncJobs: true, sheet: true },
      });

      if (!invoice) {
        throw new InvoiceError(
          `Invoice with id "${invoiceId}" was not found.`,
          404,
          "INVOICE_NOT_FOUND"
        );
      }

      if (invoice.shopId !== shopId) {
        throw new TenantError(
          "Forbidden: Access denied to other tenant invoice.",
          403,
          "FORBIDDEN_CROSS_TENANT"
        );
      }

      if (sheetId && invoice.sheetId !== sheetId) {
        throw new InvoiceError(
          `Invoice does not belong to sheet "${sheetId}".`,
          400,
          "INVOICE_SHEET_MISMATCH"
        );
      }

      // 1. Delete associated SyncJob outbox records
      await tx.syncJob.deleteMany({
        where: { invoiceId: invoice.id },
      });

      // 2. Delete invoice record
      await tx.invoice.delete({
        where: { id: invoice.id },
      });

      // 3. Clean up physical file on disk (from syncJob payload or deterministic sheet path)
      let diskPath: string | null = null;
      for (const j of invoice.syncJobs || []) {
        let p = j.payload;
        if (typeof p === "string") {
          try {
            p = JSON.parse(p);
          } catch {}
        }
        if (p?.filePath) {
          diskPath = p.filePath;
          break;
        }
      }

      if (!diskPath) {
        const sheet = invoice.sheet || (await tx.dailySheet.findUnique({ where: { id: invoice.sheetId } }));
        if (sheet?.sheetDate) {
          const parts = sheet.sheetDate.split("-");
          const year = parts[0] || "2026";
          const month = parts[1] || "01";
          const cleanName = sanitizeFilename(invoice.filename);
          const hashPrefix = invoice.fileHash.slice(0, 12);
          diskPath = path.join(
            process.cwd(),
            "uploads",
            "invoices",
            year,
            month,
            `${sheet.sheetDate}_${hashPrefix}_${cleanName}`
          );
        }
      }

      if (diskPath) {
        await deleteInvoiceFileFromDisk(diskPath);
      }

      return { success: true, deletedId: invoice.id };
    };

    if (typeof db.$transaction === "function") {
      return await db.$transaction(executeDelete);
    }
    return await executeDelete(db);
  }

  /**
   * Retrieves a single invoice record with tenant verification.
   */
  async getInvoice(options: {
    shopId: string;
    invoiceId: string;
    prismaClient?: any;
  }): Promise<InvoiceRecord> {
    const { shopId, invoiceId, prismaClient } = options;
    const db = await resolvePrismaClient(prismaClient);

    const invoice = await db.invoice.findUnique({
      where: { id: invoiceId },
      include: { syncJobs: true },
    });

    if (!invoice) {
      throw new InvoiceError(
        `Invoice with id "${invoiceId}" was not found.`,
        404,
        "INVOICE_NOT_FOUND"
      );
    }

    if (invoice.shopId !== shopId) {
      throw new TenantError(
        "Forbidden: Access denied to other tenant invoice.",
        403,
        "FORBIDDEN_CROSS_TENANT"
      );
    }

    return invoice;
  }
}

export const invoiceService = new InvoiceService();

export { formatFileSize, formatUploadTimestamp } from "../lib/format.ts";

