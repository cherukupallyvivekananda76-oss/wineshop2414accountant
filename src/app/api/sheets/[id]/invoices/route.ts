// ==========================================
// API Route: /api/sheets/[id]/invoices
// Multi-Invoice PDF Ingestion & Attachment Controller
// Wine Shop Retail Ledger System
// ==========================================

import {
  requireTenantContext,
  resolvePrismaClient,
  handleTenantError,
  TenantError,
} from "../../../../../lib/tenant.ts";
import {
  invoiceService,
  InvoiceError,
} from "../../../../../services/invoice-service.ts";

/**
 * Extracts sheetId from Next.js route params or request URL.
 */
async function resolveSheetId(request: Request, arg2?: any): Promise<string> {
  if (arg2?.params) {
    const p = await Promise.resolve(arg2.params);
    if (p?.id) return p.id;
  }
  if (arg2?.id) return arg2.id;

  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean);
  const sheetsIndex = parts.indexOf("sheets");
  if (sheetsIndex !== -1 && parts[sheetsIndex + 1]) {
    return parts[sheetsIndex + 1];
  }
  return "";
}

/**
 * POST /api/sheets/[id]/invoices
 * Accepts multipart/form-data (or JSON base64) challan PDF upload.
 * Computes SHA-256 hash server-side, enforces deduplication guard, and persists
 * Invoice and Outbox SyncJob records within an atomic transaction.
 *
 * Responses:
 * - 201 Created: { success: true, invoice, syncJob }
 * - 400 Bad Request: missing/empty file or non-PDF
 * - 401 Unauthorized: unauthenticated
 * - 403 Forbidden: cross-tenant access denied
 * - 404 Not Found: sheetId not found
 * - 409 Conflict: DUPLICATE_CHALLAN_PDF
 */
export async function POST(
  request: Request,
  arg2?: any,
  arg3?: any
) {
  try {
    const sheetId = await resolveSheetId(request, arg2);
    if (!sheetId) {
      return Response.json(
        { error: "Sheet ID is required in URL path.", code: "INVALID_SHEET_ID" },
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

    let filename = "";
    let mimeType: string | null = null;
    let buffer: Buffer;

    const contentType = request.headers.get("content-type") || "";

    if (contentType.includes("multipart/form-data") || contentType.includes("application/x-www-form-urlencoded")) {
      const formData = await request.formData();
      const fileEntry = formData.get("file") ||
        formData.get("invoice") ||
        formData.get("pdf");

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
    } else if (contentType.includes("application/json")) {
      const body = await request.json().catch(() => ({}));
      filename = body.filename;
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
    } else {
      // Direct raw binary stream with headers
      const headerFilename = request.headers.get("x-filename");
      filename = headerFilename || "challan.pdf";
      mimeType = request.headers.get("content-type");
      const arrayBuffer = await request.arrayBuffer();
      buffer = Buffer.from(arrayBuffer);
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
          const { processSyncJobs } = await import("../../../../../workers/drive-sync-worker.ts");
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
 * GET /api/sheets/[id]/invoices
 * Returns all attached invoices for the specified sheet, strictly tenant-isolated.
 *
 * Responses:
 * - 200 OK: { success: true, invoices: InvoiceRecord[] }
 * - 401 Unauthorized
 * - 403 Forbidden
 * - 404 Not Found
 */
export async function GET(
  request: Request,
  arg2?: any,
  arg3?: any
) {
  try {
    const sheetId = await resolveSheetId(request, arg2);
    if (!sheetId) {
      return Response.json(
        { error: "Sheet ID is required in URL path.", code: "INVALID_SHEET_ID" },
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

/**
 * DELETE /api/sheets/[id]/invoices?invoiceId=...
 * Supports query-param deletion directly on the parent collection endpoint.
 */
export async function DELETE(
  request: Request,
  arg2?: any,
  arg3?: any
) {
  try {
    const sheetId = await resolveSheetId(request, arg2);
    const url = new URL(request.url);
    const invoiceId = url.searchParams.get("invoiceId") || url.searchParams.get("id");

    if (!invoiceId) {
      return Response.json(
        { error: "invoiceId query parameter is required.", code: "MISSING_INVOICE_ID" },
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

    const result = await invoiceService.deleteInvoice({
      shopId: tenant.shopId,
      sheetId,
      invoiceId,
      prismaClient: db,
    });

    return Response.json(
      {
        success: true,
        deletedId: result.deletedId,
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
