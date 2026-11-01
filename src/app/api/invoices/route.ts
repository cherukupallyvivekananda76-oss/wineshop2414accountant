// ==========================================
// API Route: /api/invoices
// Top-Level Multi-Invoice PDF Ingestion & Query Endpoint
// Wine Shop Retail Ledger System
// ==========================================

import {
  requireTenantContext,
  resolvePrismaClient,
  handleTenantError,
} from "../../../lib/tenant.ts";
import {
  invoiceService,
  InvoiceError,
} from "../../../services/invoice-service.ts";

/**
 * POST /api/invoices
 * Accepts multipart/form-data with fields:
 * - `file`: PDF file
 * - `sheetId`: target DailySheet ID
 */
export async function POST(
  request: Request,
  arg2?: any,
  arg3?: any
) {
  try {
    const session = arg3?.session || arg2?.session;
    const prismaClient = arg3?.prismaClient || arg2?.prismaClient;

    const tenant = await requireTenantContext({
      session,
      prismaClient,
    });
    const db = await resolvePrismaClient(prismaClient);

    const contentType = request.headers.get("content-type") || "";
    let sheetId = "";
    let filename = "";
    let mimeType: string | null = null;
    let buffer: Buffer;

    if (contentType.includes("multipart/form-data") || contentType.includes("application/x-www-form-urlencoded")) {
      const formData = await request.formData();
      const fileEntry = formData.get("file") ||
        formData.get("invoice") ||
        formData.get("pdf");
      sheetId = (formData.get("sheetId") as string) || "";

      if (!fileEntry || typeof fileEntry === "string" || typeof (fileEntry as any).arrayBuffer !== "function") {
        return Response.json(
          { error: "No valid file binary was provided in the upload form.", code: "EMPTY_FILE" },
          { status: 400 }
        );
      }

      const file = fileEntry as File;
      if (file.size === 0) {
        return Response.json(
          { error: "Uploaded file binary is empty (0 bytes).", code: "EMPTY_FILE" },
          { status: 400 }
        );
      }

      filename = file.name || "challan.pdf";
      mimeType = file.type || "application/pdf";
      const arrayBuffer = await file.arrayBuffer();
      buffer = Buffer.from(arrayBuffer);
    } else {
      const body = await request.json().catch(() => ({}));
      sheetId = body.sheetId || "";
      filename = body.filename || "";
      mimeType = body.mimeType || "application/pdf";

      if (body.contentBase64) {
        buffer = Buffer.from(body.contentBase64, "base64");
      } else if (typeof body.content === "string") {
        buffer = Buffer.from(body.content, "utf8");
      } else {
        return Response.json(
          { error: "File content or contentBase64 is required.", code: "EMPTY_FILE" },
          { status: 400 }
        );
      }
    }

    if (!sheetId) {
      const url = new URL(request.url);
      sheetId = url.searchParams.get("sheetId") || "";
    }

    if (!sheetId) {
      return Response.json(
        { error: "sheetId is required for attaching invoice.", code: "MISSING_SHEET_ID" },
        { status: 400 }
      );
    }

    const result = await invoiceService.uploadInvoice({
      shopId: tenant.shopId,
      sheetId,
      filename,
      buffer,
      mimeType,
      prismaClient: db,
    });

    // In live mode, trigger background Google Drive outbox sync immediately
    if (!prismaClient) {
      void (async () => {
        try {
          const { processSyncJobs } = await import("../../../workers/drive-sync-worker.ts");
          await processSyncJobs({ shopId: tenant.shopId, prismaClient: db });
        } catch {
          // Non-blocking background sync
        }
      })();
    }

    return Response.json(
      {
        success: true,
        invoice: result.invoice,
        syncJob: result.syncJob,
      },
      { status: 201 }
    );
  } catch (error: any) {
    if (error instanceof InvoiceError) {
      return Response.json(
        { error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }
    return handleTenantError(error);
  }
}

/**
 * GET /api/invoices?sheetId=...
 * Lists all invoices for the given sheetId.
 */
export async function GET(
  request: Request,
  arg2?: any,
  arg3?: any
) {
  try {
    const url = new URL(request.url);
    const sheetId = url.searchParams.get("sheetId");

    if (!sheetId) {
      return Response.json(
        { error: "sheetId query parameter is required.", code: "MISSING_SHEET_ID" },
        { status: 400 }
      );
    }

    const session = arg3?.session || arg2?.session;
    const prismaClient = arg3?.prismaClient || arg2?.prismaClient;

    const tenant = await requireTenantContext({
      session,
      prismaClient,
    });
    const db = await resolvePrismaClient(prismaClient);

    const invoices = await invoiceService.listInvoicesForSheet({
      shopId: tenant.shopId,
      sheetId,
      prismaClient: db,
    });

    return Response.json(
      {
        success: true,
        invoices,
      },
      { status: 200 }
    );
  } catch (error: any) {
    if (error instanceof InvoiceError) {
      return Response.json(
        { error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }
    return handleTenantError(error);
  }
}
