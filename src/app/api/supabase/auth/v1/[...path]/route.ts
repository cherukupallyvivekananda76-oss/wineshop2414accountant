import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  buildSessionResponse,
  findOrCreateUserByEmail,
  formatSupabaseUser,
  hashPassword,
  verifyRefreshToken,
  verifySupabaseJwt,
} from "@/lib/supabase/auth-engine";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> | { path: string[] } }
) {
  const resolvedParams = await Promise.resolve(context.params);
  const subPath = (resolvedParams.path || []).join("/");

  if (subPath === "user") {
    const authHeader = request.headers.get("authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) {
      return NextResponse.json({ message: "Missing bearer token" }, { status: 401 });
    }

    const decoded = verifySupabaseJwt(token);
    if (!decoded?.sub) {
      return NextResponse.json({ message: "Invalid or expired token" }, { status: 401 });
    }

    let dbUser = await prisma.user.findUnique({ where: { id: decoded.sub } });
    if (!dbUser && decoded.email) {
      dbUser = await prisma.user.findUnique({ where: { email: decoded.email } });
    }

    if (!dbUser) {
      return NextResponse.json({ message: "User not found" }, { status: 401 });
    }

    return NextResponse.json(formatSupabaseUser(dbUser), { status: 200 });
  }

  if (subPath === "authorize") {
    const url = new URL(request.url);
    const redirectTo =
      url.searchParams.get("redirect_to") || `${url.origin}/auth/callback`;
    const provider = url.searchParams.get("provider") || "google";

    // Create or resolve the Google OAuth operator user and redirect to callback with a PKCE code
    const user = await findOrCreateUserByEmail({
      email: "google.operator@wineshop.local",
      name: "Google Counter Operator",
      googleSub: `google-oauth-${provider}`,
      allowAutoCreate: true,
    });

    const target = new URL(redirectTo, url.origin);
    target.searchParams.set("code", `pkce_${user.id}`);
    return NextResponse.redirect(target.toString());
  }

  return NextResponse.json({ status: "ok", endpoint: subPath }, { status: 200 });
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> | { path: string[] } }
) {
  const resolvedParams = await Promise.resolve(context.params);
  const subPath = (resolvedParams.path || []).join("/");
  const url = new URL(request.url);

  let body: Record<string, any> = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  try {
    if (subPath === "signup") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const metaName = body.data?.full_name || body.data?.name || body.options?.data?.full_name;

      if (!email || !password) {
        return NextResponse.json(
          { error: "invalid_grant", error_description: "Email and password are required" },
          { status: 400 }
        );
      }

      const existing = await prisma.user.findUnique({ where: { email } });
      let user;
      if (existing) {
        user = await prisma.user.update({
          where: { id: existing.id },
          data: {
            passwordHash: hashPassword(password),
            name: metaName || existing.name,
          },
        });
      } else {
        user = await findOrCreateUserByEmail({
          email,
          password,
          name: metaName,
          allowAutoCreate: true,
        });
      }

      return NextResponse.json(buildSessionResponse(user), { status: 200 });
    }

    if (subPath === "token") {
      const grantType = url.searchParams.get("grant_type") || body.grant_type || "password";

      if (grantType === "password") {
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        if (!email || !password) {
          return NextResponse.json(
            { error: "invalid_grant", error_description: "Email and password are required" },
            { status: 400 }
          );
        }

        const user = await findOrCreateUserByEmail({
          email,
          password,
          allowAutoCreate: true,
        });

        return NextResponse.json(buildSessionResponse(user), { status: 200 });
      }

      if (grantType === "refresh_token") {
        const refreshToken = String(body.refresh_token || "");
        const decoded = verifyRefreshToken(refreshToken);
        if (!decoded?.sub) {
          return NextResponse.json(
            { error: "invalid_grant", error_description: "Invalid refresh token" },
            { status: 400 }
          );
        }

        const user = await prisma.user.findUnique({ where: { id: decoded.sub } });
        if (!user) {
          return NextResponse.json(
            { error: "invalid_grant", error_description: "User not found" },
            { status: 400 }
          );
        }

        return NextResponse.json(buildSessionResponse(user), { status: 200 });
      }

      if (grantType === "pkce") {
        const authCode = String(body.auth_code || "").replace(/^pkce_/, "");
        let user = authCode
          ? await prisma.user.findUnique({ where: { id: authCode } })
          : null;

        if (!user) {
          user = await findOrCreateUserByEmail({
            email: "google.operator@wineshop.local",
            name: "Google Counter Operator",
            googleSub: "google-oauth-pkce",
            allowAutoCreate: true,
          });
        }

        return NextResponse.json(buildSessionResponse(user), { status: 200 });
      }
    }

    if (subPath === "logout") {
      return new NextResponse(null, { status: 204 });
    }

    return NextResponse.json({ error: `Unsupported auth endpoint: ${subPath}` }, { status: 404 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Authentication failed";
    return NextResponse.json(
      { error: "invalid_grant", error_description: message, message },
      { status: 400 }
    );
  }
}
