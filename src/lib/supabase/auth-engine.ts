import crypto from "crypto";
import { prisma } from "@/lib/prisma";

const AUTH_SECRET =
  process.env.SUPABASE_JWT_SECRET ||
  process.env.NEXTAUTH_SECRET ||
  "wineshop-supabase-jwt-secret-key-2026";

function base64UrlEncode(input: string | Buffer): string {
  const buf = typeof input === "string" ? Buffer.from(input, "utf8") : input;
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64").toString("utf8");
}

export function hashPassword(password: string): string {
  return crypto
    .createHmac("sha256", AUTH_SECRET)
    .update(password)
    .digest("hex");
}

export interface SupabaseUserPayload {
  id: string;
  aud: string;
  role: string;
  email: string;
  email_confirmed_at: string;
  phone: string;
  confirmed_at: string;
  last_sign_in_at: string;
  app_metadata: {
    provider: string;
    providers: string[];
  };
  user_metadata: {
    name?: string | null;
    full_name?: string | null;
    avatar_url?: string | null;
    googleSub?: string | null;
    email?: string | null;
  };
  identities: Array<{
    identity_id: string;
    id: string;
    user_id: string;
    identity_data: Record<string, unknown>;
    provider: string;
    last_sign_in_at: string;
    created_at: string;
    updated_at: string;
  }>;
  created_at: string;
  updated_at: string;
}

export function formatSupabaseUser(dbUser: {
  id: string;
  email?: string | null;
  name?: string | null;
  image?: string | null;
  googleSub?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}): SupabaseUserPayload {
  const nowIso = new Date().toISOString();
  const createdIso = dbUser.createdAt ? dbUser.createdAt.toISOString() : nowIso;
  const updatedIso = dbUser.updatedAt ? dbUser.updatedAt.toISOString() : nowIso;
  const email = dbUser.email || `${dbUser.id}@wineshop.local`;
  const displayName = dbUser.name || email.split("@")[0] || "Counter Operator";
  const provider = dbUser.googleSub ? "google" : "email";

  return {
    id: dbUser.id,
    aud: "authenticated",
    role: "authenticated",
    email,
    email_confirmed_at: createdIso,
    phone: "",
    confirmed_at: createdIso,
    last_sign_in_at: nowIso,
    app_metadata: {
      provider,
      providers: [provider],
    },
    user_metadata: {
      name: displayName,
      full_name: displayName,
      avatar_url: dbUser.image || null,
      googleSub: dbUser.googleSub || dbUser.id,
      email,
    },
    identities: [
      {
        identity_id: dbUser.id,
        id: dbUser.id,
        user_id: dbUser.id,
        identity_data: {
          email,
          sub: dbUser.id,
          name: displayName,
        },
        provider,
        last_sign_in_at: nowIso,
        created_at: createdIso,
        updated_at: updatedIso,
      },
    ],
    created_at: createdIso,
    updated_at: updatedIso,
  };
}

export function signSupabaseJwt(user: SupabaseUserPayload, expiresInSec = 60 * 60 * 24 * 7): {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  expiresAt: number;
} {
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + expiresInSec;

  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      aud: "authenticated",
      exp,
      iat: nowSec,
      iss: "http://localhost:3000/api/supabase/auth/v1",
      sub: user.id,
      email: user.email,
      phone: "",
      app_metadata: user.app_metadata,
      user_metadata: user.user_metadata,
      role: "authenticated",
      session_id: user.id,
    })
  );

  const signature = base64UrlEncode(
    crypto.createHmac("sha256", AUTH_SECRET).update(`${header}.${payload}`).digest()
  );

  const accessToken = `${header}.${payload}.${signature}`;
  const refreshPayload = base64UrlEncode(
    JSON.stringify({ sub: user.id, email: user.email, iat: nowSec })
  );
  const refreshSig = base64UrlEncode(
    crypto.createHmac("sha256", AUTH_SECRET).update(refreshPayload).digest()
  );
  const refreshToken = `${refreshPayload}.${refreshSig}`;

  return {
    accessToken,
    refreshToken,
    expiresIn: expiresInSec,
    expiresAt: exp,
  };
}

export function verifySupabaseJwt(token: string): {
  sub: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
} | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts;
    const expectedSig = base64UrlEncode(
      crypto.createHmac("sha256", AUTH_SECRET).update(`${header}.${payload}`).digest()
    );
    if (signature !== expectedSig) return null;

    const decoded = JSON.parse(base64UrlDecode(payload));
    if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function verifyRefreshToken(refreshToken: string): { sub: string; email?: string } | null {
  try {
    const parts = refreshToken.split(".");
    if (parts.length !== 2) return null;
    const [payload, signature] = parts;
    const expectedSig = base64UrlEncode(
      crypto.createHmac("sha256", AUTH_SECRET).update(payload).digest()
    );
    if (signature !== expectedSig) return null;
    return JSON.parse(base64UrlDecode(payload));
  } catch {
    return null;
  }
}

export function buildSessionResponse(dbUser: {
  id: string;
  email?: string | null;
  name?: string | null;
  image?: string | null;
  googleSub?: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}) {
  const user = formatSupabaseUser(dbUser);
  const tokens = signSupabaseJwt(user);
  return {
    access_token: tokens.accessToken,
    token_type: "bearer",
    expires_in: tokens.expiresIn,
    expires_at: tokens.expiresAt,
    refresh_token: tokens.refreshToken,
    user,
  };
}

export async function findOrCreateUserByEmail(params: {
  email: string;
  password?: string;
  name?: string;
  googleSub?: string;
  allowAutoCreate?: boolean;
}) {
  const normalizedEmail = params.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({
    where: { email: normalizedEmail },
  });

  if (existing) {
    if (params.password && existing.passwordHash) {
      const hashed = hashPassword(params.password);
      if (existing.passwordHash !== hashed) {
        throw new Error("Invalid login credentials");
      }
    } else if (params.password && !existing.passwordHash) {
      await prisma.user.update({
        where: { id: existing.id },
        data: { passwordHash: hashPassword(params.password) },
      });
    }
    return existing;
  }

  if (params.allowAutoCreate === false) {
    throw new Error("Invalid login credentials");
  }

  const displayName =
    params.name?.trim() ||
    normalizedEmail
      .split("@")[0]
      .replace(/[._-]+/g, " ")
      .replace(/\b\w/g, (l) => l.toUpperCase());

  return await prisma.user.create({
    data: {
      email: normalizedEmail,
      name: displayName,
      passwordHash: params.password ? hashPassword(params.password) : null,
      googleSub: params.googleSub || null,
    },
  });
}
