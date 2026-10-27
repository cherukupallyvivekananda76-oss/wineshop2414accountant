// ==========================================
// Asynchronous Google Drive Sync Worker & Queue Draining Engine
// Wine Shop Retail Ledger System
// ==========================================

import fs from "node:fs";
import path from "node:path";
import { resolvePrismaClient } from "../lib/tenant.ts";
import {
  GoogleDriveClient,
  driveClient as defaultDriveClient,
} from "../lib/drive/drive-client.ts";
import { sanitizeFilename } from "../services/invoice-service.ts";

export const DEFAULT_MAX_RETRIES = 5;
export const DEFAULT_BASE_DELAY_MS = 1000;

export interface SerializedSheetPayload {
  schemaVersion: string;
  exportTimestamp: string;
  shop: {
    id: string;
    name: string;
    area: string;
    ownerGoogleId?: string;
  };
  sheet: {
    id: string;
    sheetDate: string;
    status: string;
    version: number;
    financials: {
      totalSales: number;
      expenses: number;
      netCounterCash: number;
    };
    createdAt: Date | string;
    updatedAt: Date | string;
  };
  items: Array<{
    id: string;
    brandId: string;
    brandName: string;
    size: string;
    obStock: number;
    received: number;
    totalStock: number;
    cbStock: number;
    sales: number;
    rate: number;
    amount: number;
  }>;
}

/**
 * Serializes DailySheet and SheetItem rows into standardized JSON.
 */
export function serializeDailySheet(data: {
  sheet: any;
  shop: any;
  items: any[];
}): SerializedSheetPayload {
  const sortedItems = (data.items || []).slice().sort((a, b) => {
    const orderA = a.brand?.displayOrder ?? a.displayOrder ?? 0;
    const orderB = b.brand?.displayOrder ?? b.displayOrder ?? 0;
    if (orderA !== orderB) return orderA - orderB;
    const nameComp = (a.brandName || "").localeCompare(b.brandName || "");
    if (nameComp !== 0) return nameComp;
    return (a.size || "").localeCompare(b.size || "");
  });

  return {
    schemaVersion: "1.0",
    exportTimestamp: new Date().toISOString(),
    shop: {
      id: data.shop.id,
      name: data.shop.name,
      area: data.shop.area,
      ownerGoogleId: data.shop.ownerGoogleId,
    },
    sheet: {
      id: data.sheet.id,
      sheetDate: data.sheet.sheetDate,
      status: data.sheet.status,
      version: data.sheet.version,
      financials: {
        totalSales: Number(data.sheet.totalSales || 0),
        expenses: Number(data.sheet.expenses || 0),
        netCounterCash: Number(data.sheet.netCounterCash || 0),
      },
      createdAt: data.sheet.createdAt,
      updatedAt: data.sheet.updatedAt,
    },
    items: sortedItems.map((item) => ({
      id: item.id,
      brandId: item.brandId,
      brandName: item.brandName,
      size: item.size,
      obStock: Number(item.obStock || 0),
      received: Number(item.received || 0),
      totalStock: Number(item.totalStock || 0),
      cbStock: Number(item.cbStock || 0),
      sales: Number(item.sales || 0),
      rate: Number(item.rate || 0),
      amount: Number(item.amount || 0),
    })),
  };
}

export interface ProcessJobOptions {
  shopId?: string;
  prismaClient?: any;
  driveClient?: GoogleDriveClient;
  maxRetries?: number;
  now?: Date;
  baseDelayMs?: number;
  staleTimeoutMs?: number;
}

export interface ProcessJobResult {
  processed: boolean;
  jobId?: string;
  jobType?: string;
  success?: boolean;
  status?: string;
  attempts?: number;
  scheduledAt?: Date;
  fileId?: string;
  error?: string;
}

export interface ProcessJobsSummary {
  processedCount: number;
  successCount: number;
  failureCount: number;
  results: ProcessJobResult[];
}

/**
 * Attempts to locate and read the raw challan PDF from local disk.
 */
async function readInvoicePdfFromDisk(
  job: any,
  invoice: any,
  sheetDate: string
): Promise<Buffer> {
  const parts = sheetDate.split("-");
  const year = parts[0] || "2026";
  const month = (parts[1] || "01").padStart(2, "0");

  let payload = job?.payload;
  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch {}
  }

  const candidatePaths: string[] = [];

  // 1. Direct path from job payload
  if (payload?.filePath) {
    const rawPath = payload.filePath;
    candidatePaths.push(
      path.isAbsolute(rawPath) ? rawPath : path.resolve(process.cwd(), rawPath)
    );
  }

  // 2. Standard location based on sheetDate, fileHash, and filename
  const cleanName = sanitizeFilename(invoice?.filename || payload?.filename || "challan.pdf");
  const hashPrefix = (invoice?.fileHash || payload?.fileHash || "").slice(
    0,
    12
  );
  if (hashPrefix) {
    const standardName = `${sheetDate}_${hashPrefix}_${cleanName}`;
    candidatePaths.push(
      path.join(process.cwd(), "uploads", "invoices", year, month, standardName)
    );
  }

  // 3. Simple fallback name
  candidatePaths.push(
    path.join(process.cwd(), "uploads", "invoices", year, month, cleanName)
  );

  for (const p of candidatePaths) {
    if (fs.existsSync(p)) {
      return await fs.promises.readFile(p);
    }
  }

  // 4. Directory scan fallback: search if file was renamed on disk
  const invoiceDir = path.join(process.cwd(), "uploads", "invoices", year, month);
  if (fs.existsSync(invoiceDir)) {
    try {
      const files = await fs.promises.readdir(invoiceDir);
      if (hashPrefix) {
        const match = files.find((f) => f.includes(hashPrefix));
        if (match) {
          return await fs.promises.readFile(path.join(invoiceDir, match));
        }
      }
      const matchName = files.find((f) => f.endsWith(cleanName) || f === cleanName);
      if (matchName) {
        return await fs.promises.readFile(path.join(invoiceDir, matchName));
      }
    } catch {}
  }

  throw new Error(
    `Invoice PDF file not found on disk. Checked candidates: ${candidatePaths.join(
      ", "
    )}`
  );
}

/**
 * Drains the next eligible outbox SyncJob:
 * - Selects job where status: "PENDING" and scheduledAt <= now()
 * - Atomically marks status: "PROCESSING" (retrying on lock contention)
 * - Executes Google Drive upload (SHEET_JSON or INVOICE_PDF)
 * - Transitions to COMPLETED or reschedules with exponential backoff / marks FAILED
 */
export async function processNextJob(
  options: ProcessJobOptions = {}
): Promise<ProcessJobResult> {
  const db = await resolvePrismaClient(options.prismaClient);
  const client = options.driveClient || defaultDriveClient;
  const now = options.now || new Date();
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const staleTimeoutMs = options.staleTimeoutMs ?? 5 * 60 * 1000;

  // Reset stale PROCESSING jobs that timed out
  if (staleTimeoutMs > 0 && typeof db?.syncJob?.updateMany === "function") {
    try {
      const staleThreshold = new Date(now.getTime() - staleTimeoutMs);
      await db.syncJob.updateMany({
        where: {
          status: "PROCESSING",
          updatedAt: { lt: staleThreshold },
        },
        data: {
          status: "PENDING",
          updatedAt: now,
        },
      });
    } catch {}
  }

  // Atomically claim next eligible pending job, looping across lock conflicts
  let claimedJobId: string | null = null;
  let candidateAttempts = 0;
  let candidateJobType = "";
  const skippedJobIds: string[] = [];

  while (!claimedJobId) {
    const candidateJob = await db.syncJob.findFirst({
      where: {
        status: "PENDING",
        scheduledAt: { lte: now },
        ...(options.shopId ? { shopId: options.shopId } : {}),
        ...(skippedJobIds.length > 0 ? { id: { notIn: skippedJobIds } } : {}),
      },
      orderBy: { scheduledAt: "asc" },
    });

    if (!candidateJob) {
      return { processed: false };
    }

    const claimResult = await db.syncJob.updateMany({
      where: {
        id: candidateJob.id,
        status: "PENDING",
      },
      data: {
        status: "PROCESSING",
        updatedAt: new Date(),
      },
    });

    if (claimResult.count > 0) {
      claimedJobId = candidateJob.id;
      candidateAttempts = candidateJob.attempts || 0;
      candidateJobType = candidateJob.jobType || "";
    } else {
      // Concurrently claimed by another worker pass; skip and inspect next pending
      skippedJobIds.push(candidateJob.id);
    }
  }

  let job: any = null;

  try {
    // Load full job relations inside try block
    job = await db.syncJob.findUnique({
      where: { id: claimedJobId },
      include: {
        shop: true,
        sheet: {
          include: { items: true },
        },
        invoice: {
          include: { sheet: true },
        },
      },
    });

    if (!job) {
      throw new Error(`SyncJob "${claimedJobId}" vanished after claiming.`);
    }

    const shop =
      job.shop || (await db.shop.findUnique({ where: { id: job.shopId } }));
    if (!shop) {
      throw new Error(`Shop record "${job.shopId}" not found for SyncJob.`);
    }

    // Provision personal Google Drive hierarchy and retrieve cached folder IDs
    const hierarchy = await client.provisionHierarchy(shop, db);

    let uploadedFileId = "";

    // ------------------------------------------
    // Job Type 1: SHEET_JSON
    // ------------------------------------------
    if (job.jobType === "SHEET_JSON") {
      let sheet = job.sheet;
      if (!sheet && job.sheetId) {
        sheet = await db.dailySheet.findUnique({
          where: { id: job.sheetId },
          include: { items: true },
        });
      }
      if (!sheet) {
        throw new Error(
          `DailySheet "${job.sheetId}" not found for SHEET_JSON job.`
        );
      }

      // Serialize sheet and items into standardized JSON payload
      const sheetPayload = serializeDailySheet({
        sheet,
        shop,
        items: sheet.items || [],
      });

      // Upload or overwrite in Drive
      const uploadResult = await client.uploadSheetJson({
        shop,
        db,
        genFolderId: hierarchy.genFolderId,
        sheetDate: sheet.sheetDate,
        jsonData: sheetPayload,
        existingFileId: sheet.gdriveFileId,
      });

      uploadedFileId = uploadResult.fileId;

      // Update DailySheet with drive file ID
      await db.dailySheet.update({
        where: { id: sheet.id },
        data: {
          gdriveFileId: uploadedFileId,
        },
      });
    }
    // ------------------------------------------
    // Job Type 2: INVOICE_PDF
    // ------------------------------------------
    else if (job.jobType === "INVOICE_PDF") {
      let invoice = job.invoice;
      if (!invoice && job.invoiceId) {
        invoice = await db.invoice.findUnique({
          where: { id: job.invoiceId },
          include: { sheet: true },
        });
      }
      if (!invoice) {
        throw new Error(
          `Invoice "${job.invoiceId}" not found for INVOICE_PDF job.`
        );
      }

      let payload = job.payload;
      if (typeof payload === "string") {
        try {
          payload = JSON.parse(payload);
        } catch {}
      }

      const sheetDate =
        invoice.sheet?.sheetDate ||
        payload?.sheetDate ||
        job.sheet?.sheetDate;

      if (!sheetDate) {
        throw new Error(
          `Cannot determine sheetDate for Invoice "${invoice.id}".`
        );
      }

      // Read PDF binary from disk
      const pdfBuffer = await readInvoicePdfFromDisk(job, invoice, sheetDate);

      // Upload or overwrite in Drive
      const uploadResult = await client.uploadInvoicePdf({
        shop,
        db,
        invFolderId: hierarchy.invFolderId,
        sheetDate,
        filename: invoice.filename,
        buffer: pdfBuffer,
        existingFileId: invoice.gdriveFileId,
      });

      uploadedFileId = uploadResult.fileId;

      // Update Invoice with drive file ID
      await db.invoice.update({
        where: { id: invoice.id },
        data: {
          gdriveFileId: uploadedFileId,
        },
      });
    } else {
      throw new Error(`Unsupported SyncJob jobType: "${job.jobType}"`);
    }

    // Mark job as COMPLETED
    await db.syncJob.update({
      where: { id: job.id },
      data: {
        status: "COMPLETED",
        lastError: null,
        updatedAt: new Date(),
      },
    });

    return {
      processed: true,
      jobId: job.id,
      jobType: job.jobType,
      success: true,
      status: "COMPLETED",
      fileId: uploadedFileId,
    };
  } catch (error: any) {
    const nextAttempts = (job?.attempts ?? candidateAttempts ?? 0) + 1;
    const targetJobId = job?.id ?? claimedJobId;
    const targetJobType = job?.jobType ?? candidateJobType;
    const errorMessage = error?.message || String(error);

    // If maxRetries threshold reached: transition to FAILED
    if (nextAttempts >= maxRetries) {
      await db.syncJob.update({
        where: { id: targetJobId },
        data: {
          status: "FAILED",
          attempts: nextAttempts,
          lastError: errorMessage,
          updatedAt: new Date(),
        },
      });

      return {
        processed: true,
        jobId: targetJobId,
        jobType: targetJobType,
        success: false,
        status: "FAILED",
        attempts: nextAttempts,
        error: errorMessage,
      };
    }

    // Otherwise reschedule with Exponential Backoff (2^attempts * baseDelayMs)
    const backoffDelay = Math.pow(2, nextAttempts) * baseDelayMs;
    const nextScheduledAt = new Date(now.getTime() + backoffDelay);

    await db.syncJob.update({
      where: { id: targetJobId },
      data: {
        status: "PENDING",
        attempts: nextAttempts,
        scheduledAt: nextScheduledAt,
        lastError: errorMessage,
        updatedAt: new Date(),
      },
    });

    return {
      processed: true,
      jobId: targetJobId,
      jobType: targetJobType,
      success: false,
      status: "PENDING",
      attempts: nextAttempts,
      scheduledAt: nextScheduledAt,
      error: errorMessage,
    };
  }
}

/**
 * Runs a worker pass draining pending SyncJobs up to limit.
 */
export async function processSyncJobs(
  options: ProcessJobOptions & { limit?: number } = {}
): Promise<ProcessJobsSummary> {
  const limit = options.limit ?? 50;
  let processedCount = 0;
  let successCount = 0;
  let failureCount = 0;
  const results: ProcessJobResult[] = [];

  for (let i = 0; i < limit; i++) {
    const outcome = await processNextJob(options);
    if (!outcome.processed) {
      break;
    }
    processedCount++;
    if (outcome.success) {
      successCount++;
    } else {
      failureCount++;
    }
    results.push(outcome);
  }

  return {
    processedCount,
    successCount,
    failureCount,
    results,
  };
}
