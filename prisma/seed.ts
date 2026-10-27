// ==========================================
// Database Seed Script: Wine Shop Retail Ledger System
// Seeds Demo Shop and 38 Standard Retail Brands with Size Variants
// ==========================================

import type { PrismaClient } from "@prisma/client";
import { SEED_BRANDS, getDefaultPackMultiplier } from "../src/lib/constants.ts";

/**
 * Reusable function to populate initial catalog brands for any shop.
 * Also invoked during First-Time Onboarding in Milestone 2.
 */
export async function seedBrandsForShop(shopId: string, client?: any) {
  let db = client;
  let shouldDisconnect = false;

  if (!db) {
    const { PrismaClient } = await import("@prisma/client");
    db = new PrismaClient();
    shouldDisconnect = true;
  }

  let displayOrderCounter = 1;
  let totalCreatedOrUpdated = 0;

  try {
    for (const item of SEED_BRANDS) {
      for (const size of item.sizes) {
        const packMultiplier = getDefaultPackMultiplier(size);
        const order = displayOrderCounter++;

        await db.brand.upsert({
          where: {
            shopId_name_size: {
              shopId,
              name: item.brand,
              size,
            },
          },
          update: {
            packMultiplier,
            aliases: item.aliases ?? [],
            displayOrder: order,
          },
          create: {
            shopId,
            name: item.brand,
            size,
            packMultiplier,
            aliases: item.aliases ?? [],
            displayOrder: order,
          },
        });

        totalCreatedOrUpdated++;
      }
    }
  } finally {
    if (shouldDisconnect && db?.$disconnect) {
      await db.$disconnect();
    }
  }

  return totalCreatedOrUpdated;
}

async function main() {
  console.log("🌱 Starting Wine Shop Ledger database seed...");

  const { PrismaClient } = await import("@prisma/client");
  const prisma = new PrismaClient();

  try {
    // 1. Create or retrieve default demonstration shop
    const demoOwnerGoogleId = "demo-owner-google-sub-001";
    const demoShop = await prisma.shop.upsert({
      where: { ownerGoogleId: demoOwnerGoogleId },
      update: {
        name: "Jai Bhavani Wines",
        area: "Nawabpet",
      },
      create: {
        ownerGoogleId: demoOwnerGoogleId,
        name: "Jai Bhavani Wines",
        area: "Nawabpet",
      },
    });

    console.log(`🏪 Active Shop: "${demoShop.name}" (${demoShop.area}) [ID: ${demoShop.id}]`);

    // 2. Populate standard retail brand catalog
    const count = await seedBrandsForShop(demoShop.id, prisma);
    console.log(`✅ Successfully seeded ${count} brand SKU size variants for ${demoShop.name}.`);

    console.log("🎉 Seeding completed successfully!");
  } finally {
    await prisma.$disconnect();
  }
}

// Only execute directly when invoked via CLI (not when imported in tests)
if (process.argv[1]?.endsWith("seed.ts")) {
  main().catch((e) => {
    console.error("❌ Database seeding failed:", e);
    process.exit(1);
  });
}

