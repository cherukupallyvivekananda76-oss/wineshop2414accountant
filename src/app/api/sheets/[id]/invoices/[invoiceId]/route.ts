// ==========================================
// API Route: /api/sheets/[id]/invoices/[invoiceId]
// Specific Invoice Deletion & Retrieval Controller
// Wine Shop Retail Ledger System
// ==========================================

import {
  requireTenantContext,
  resolvePrismaClient,
  handleTenantError,
} from "../../../../../../lib/tenant.ts";
import {
  invoiceService,
  InvoiceError,
} from "../../../../../../services/invoice-service.ts";

async function resolveParams(request: Request, arg2?: any): Promise<{
  sheetId: string;
  invoiceId: string;
}> {
  let sheetId = "";
  let invoiceId = "";

  if (arg2?.params) {
    const p = await Promise.resolve(arg2.params);
    sheetId = p?.id || "";
    invoiceId = p?.invoiceId || "";
  }
  if (!sheetId && arg2?.sheetId) sheetId = arg2.sheetId;
  if (!invoiceId && arg2?.invoiceId) invoiceId = arg2.invoiceId;

  if (!sheetId || !invoiceId) {
    const url = new URL(request.url);
    const parts = url.pathname.split("/").filter(Boolean);
    const sheetsIndex = parts.indexOf("sheets");
    if (sheetsIndex !== -1 && parts[sheetsIndex + 1]) {
      sheetId = parts[sheetsIndex + 1];
    }
    const invIndex = parts.indexOf("invoices");
    if (invIndex !== -1 && parts[invIndex + 1]) {
      invoiceId = parts[invIndex + 1];
    }
  }

  return { sheetId, invoiceId };
}

/**
 * DELETE /api/sheets/[id]/invoices/[invoiceId]
 * Deletes an attached invoice and associated outbox SyncJobs with strict tenant verification.
 */
export async function DELETE(
  request: Request,
  arg2?: any,
  arg3?: any
) {
  try {
    const { sheetId, invoiceId } = await resolveParams(request, arg2);

    if (!invoiceId) {
      return Response.json(
        { error: "Invoice ID is required in URL path.", code: "INVALID_INVOICE_ID" },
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
      sheetId: sheetId || undefined,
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

/**
 * GET /api/sheets/[id]/invoices/[invoiceId]
 * Retrieves details of a specific attached challan invoice.
 */
export async function GET(
  request: Request,
  arg2?: any,
  arg3?: any
) {
  try {
    const { invoiceId } = await resolveParams(request, arg2);

    if (!invoiceId) {
      return Response.json(
        { error: "Invoice ID is required in URL path.", code: "INVALID_INVOICE_ID" },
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

    const invoice = await invoiceService.getInvoice({
      shopId: tenant.shopId,
      invoiceId,
      prismaClient: db,
    });

    return Response.json(
      {
        success: true,
        invoice,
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
