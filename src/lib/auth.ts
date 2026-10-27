// ==========================================
// NextAuth Configuration
// Google OAuth 2.0 with Offline Drive Access Scope & Prisma Adapter
// ==========================================

import { type AuthOptions } from "next-auth";
import GoogleProvider from "next-auth/providers/google";
import { PrismaAdapter } from "@next-auth/prisma-adapter";
import { prisma } from "@/lib/prisma";

export const authOptions: AuthOptions = {
  // Use official NextAuth v4 Prisma Adapter to persist Users, Accounts, Sessions
  adapter: PrismaAdapter(prisma) as any,
  session: {
    strategy: "jwt",
  },
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID || "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
      authorization: {
        params: {
          access_type: "offline",
          prompt: "consent",
          response_type: "code",
          scope:
            "openid email profile https://www.googleapis.com/auth/drive.file",
        },
      },
    }),
  ],
  callbacks: {
    async jwt({ token, account, user }) {
      if (account && user) {
        token.userId = user.id;
        token.googleSub = account.providerAccountId;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        (session.user as any).id = token.userId ?? token.sub;
        (session.user as any).googleSub = token.googleSub;

        // Optionally attach active shopId if the user has an existing shop
        const googleSub = (token.googleSub as string) || undefined;
        const userId = (token.userId as string) || (token.sub as string) || undefined;

        if (googleSub || userId) {
          try {
            const orConditions: Array<{ ownerGoogleId?: string; userId?: string }> = [];
            if (googleSub) orConditions.push({ ownerGoogleId: googleSub });
            if (userId) orConditions.push({ userId });

            const shop = await prisma.shop.findFirst({
              where: {
                OR: orConditions,
              },
              select: { id: true, name: true, area: true },
            });

            if (shop) {
              (session.user as any).shopId = shop.id;
              (session.user as any).shopName = shop.name;
              (session.user as any).shopArea = shop.area;
            }
          } catch {
            // Graceful fallback if database is not yet migrated
          }
        }
      }
      return session;
    },
  },
  pages: {
    signIn: "/",
  },
  secret: process.env.NEXTAUTH_SECRET,
};

export default authOptions;
