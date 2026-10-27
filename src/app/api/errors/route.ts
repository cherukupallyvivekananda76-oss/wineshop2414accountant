// ==========================================
// API Route: /api/errors
// Errors & Discrepancies Resolution Workflow
// Wine Shop Retail Ledger System
// ==========================================

import {
  requireTenantContext,
  resolvePrismaClient,
  handleTenantError,
} from "../../../lib/tenant.ts";

/**
 * GET /api/errors
 *
 * Tenant-isolated query returning discrepancies recorded in SystemError.
 * Query Parameters:
 * - status: "unresolved" (default) | "resolved" | "all"
 *
 * Guarantees:
 * 1. Strict tenant isolation: returns errors ONLY where shopId = tenant.shopId.
 * 2. Default active listing: excludes resolved errors (isResolved: false) unless requested.
 * 3. Sorting: ordered by sheetDate DESC, createdAt DESC.
 * 4. Response format: { errors: SystemError[], count: number }
 */
export async function GET(
  request: Request,
  context?: { session?: any; prismaClient?: any }
) {
  try {
    const tenant = await requireTenantContext({
      session: context?.session,
      prismaClient: context?.prismaClient,
    });
    const db = await resolvePrismaClient(context?.prismaClient);

    const url = new URL(request.url);
    const statusParam = (url.searchParams.get("status") || "unresolved").toLowerCase();

    const where: any = {
      shopId: tenant.shopId,
    };

    if (statusParam === "resolved") {
      where.isResolved = true;
    } else if (statusParam === "all") {
      // No filter on isResolved
    } else {
      // Default: unresolved
      where.isResolved = false;
    }

    const errors = await db.systemError.findMany({
      where,
      orderBy: [
        { sheetDate: "desc" },
        { createdAt: "desc" },
      ],
    });

    // Defensive in-memory sort ensuring deterministic order across DB and mock environments
    errors.sort((a: any, b: any) => {
      const dateCmp = (b.sheetDate || "").localeCompare(a.sheetDate || "");
      if (dateCmp !== 0) return dateCmp;
      const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return timeB - timeA;
    });

    return Response.json(
      {
        errors,
        count: errors.length,
      },
      { status: 200 }
    );
  } catch (error) {
    return handleTenantError(error);
  }
}

/**
 * PATCH /api/errors
 * Optional manual resolution endpoint for marking a specific discrepancy resolved.
 */
export async function PATCH(
  request: Request,
  context?: { session?: any; prismaClient?: any }
) {
  try {
    const tenant = await requireTenantContext({
      session: context?.session,
      prismaClient: context?.prismaClient,
    });
    const db = await resolvePrismaClient(context?.prismaClient);

    let body: any;
    try {
      body = await request.json();
    } catch {
      return Response.json(
        { error: "Invalid JSON request body", code: "BAD_REQUEST" },
        { status: 400 }
      );
    }

    const { id, isResolved } = body || {};

    if (!id || typeof id !== "string") {
      return Response.json(
        { error: "Error id is required", code: "INVALID_ERROR_ID" },
        { status: 400 }
      );
    }

    const existing = await db.systemError.findFirst({
      where: { id, shopId: tenant.shopId },
    });

    if (!existing) {
      return Response.json(
        { error: "Error record not found", code: "NOT_FOUND" },
        { status: 404 }
      );
    }

    const updated = await db.systemError.update({
      where: { id },
      data: {
        isResolved: isResolved !== undefined ? Boolean(isResolved) : true,
      },
    });

    return Response.json({ success: true, error: updated }, { status: 200 });
  } catch (error) {
    return handleTenantError(error);
  }
}
