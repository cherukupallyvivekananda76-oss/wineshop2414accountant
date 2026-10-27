// ==========================================
// API Route: /api/invoices/[invoiceId]
// Top-Level Single Invoice Deletion & Query Endpoint
// Wine Shop Retail Ledger System
// ==========================================

import {
  requireTenantContext,
  resolvePrismaClient,
  handleTenantError,
} from "../../../../lib/tenant.ts";
import {
  invoiceService,
  InvoiceError,
} from "../../../../services/invoice-service.ts";

async function resolveInvoiceId(request: Request, arg2?: any): Promise<string> {
  if (arg2?.params) {
    const p = await Promise.resolve(arg2.params);
    if (p?.invoiceId) return p.invoiceId;
    if (p?.id) return p.id;
  }
  if (arg2?.invoiceId) return arg2.invoiceId;
  if (arg2?.id) return arg2.id;

  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean);
  const last = parts[parts.length - 1];
  return last && last !== "invoices" ? last : "";
}

/**
 * DELETE /api/invoices/[invoiceId]
 */
export async function DELETE(
  request: Request,
  arg2?: any,
  arg3?: any
) {
  try {
    const invoiceId = await resolveInvoiceId(request, arg2);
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
 * GET /api/invoices/[invoiceId]
 */
export async function GET(
  request: Request,
  arg2?: any,
  arg3?: any
) {
  try {
    const invoiceId = await resolveInvoiceId(request, arg2);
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
