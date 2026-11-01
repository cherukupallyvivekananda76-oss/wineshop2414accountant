import { test } from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();

test("Prisma Schema: contains all models and required fields", () => {
  const schemaPath = path.join(rootDir, "prisma", "schema.prisma");
  assert.ok(fs.existsSync(schemaPath), "prisma/schema.prisma must exist");

  const schemaContent = fs.readFileSync(schemaPath, "utf-8");

  // Core shop models
  assert.match(schemaContent, /model\s+Shop\s+\{/);
  assert.match(schemaContent, /model\s+Brand\s+\{/);
  assert.match(schemaContent, /model\s+DailySheet\s+\{/);
  assert.match(schemaContent, /model\s+SheetItem\s+\{/);
  assert.match(schemaContent, /model\s+Invoice\s+\{/);
  assert.match(schemaContent, /model\s+SystemError\s+\{/);
  assert.match(schemaContent, /model\s+SyncJob\s+\{/);

  // Core user & shop models (NextAuth Account/Session/VerificationToken removed for Supabase Auth)
  assert.match(schemaContent, /model\s+User\s+\{/);
  assert.doesNotMatch(schemaContent, /model\s+Account\s+\{/);
  assert.doesNotMatch(schemaContent, /model\s+Session\s+\{/);
  assert.doesNotMatch(schemaContent, /model\s+VerificationToken\s+\{/);

  // Critical architectural invariants
  assert.match(schemaContent, /ownerGoogleId\s+String\s+@unique/);
  assert.match(schemaContent, /version\s+Int\s+@default\(1\)/); // Optimistic Concurrency Control
  assert.match(schemaContent, /packMultiplier\s+Int\s+@default\(12\)/);
  assert.match(schemaContent, /fileHash\s+String/); // SHA-256 duplicate protection
  assert.match(schemaContent, /invoice\s+Invoice\?\s+@relation/); // SyncJob link to Invoice
  assert.match(schemaContent, /syncJobs\s+SyncJob\[\]/); // Invoice link to SyncJob outbox
  assert.match(schemaContent, /@@unique\(\[shopId,\s*name,\s*size\]\)/);
  assert.match(schemaContent, /@@unique\(\[shopId,\s*sheetDate\]\)/);
  assert.match(schemaContent, /@@unique\(\[sheetId,\s*fileHash\]\)/);
});

test("Docker Compose: configured for PostgreSQL 16 Alpine and web service", () => {
  const composePath = path.join(rootDir, "docker-compose.yml");
  assert.ok(fs.existsSync(composePath), "docker-compose.yml must exist");

  const composeContent = fs.readFileSync(composePath, "utf-8");
  assert.match(composeContent, /postgres:16-alpine/);
  assert.match(composeContent, /pg_isready/);
  assert.match(composeContent, /service_healthy/);
  assert.match(composeContent, /pgdata:/);
  assert.match(composeContent, /uploads_data:/);
  assert.match(composeContent, /wineshop_ledger/);
});

test("Dockerfile: multi-stage build configured with standalone Next.js", () => {
  const dockerfilePath = path.join(rootDir, "Dockerfile");
  assert.ok(fs.existsSync(dockerfilePath), "Dockerfile must exist");

  const dockerContent = fs.readFileSync(dockerfilePath, "utf-8");
  assert.match(dockerContent, /AS deps/);
  assert.match(dockerContent, /AS builder/);
  assert.match(dockerContent, /AS runner/);
  assert.match(dockerContent, /package-lock\.json/);
  assert.match(dockerContent, /prisma generate/);
  assert.match(dockerContent, /\.next\/standalone/);
  assert.match(dockerContent, /package\.json/);
  assert.match(dockerContent, /node_modules/);
  assert.match(dockerContent, /TZ=Asia\/Kolkata/);
  assert.match(dockerContent, /uploads/);
  assert.match(dockerContent, /USER nextjs/);
});

test("Environment Configuration: .env.example contains all required variables", () => {
  const envExamplePath = path.join(rootDir, ".env.example");
  assert.ok(fs.existsSync(envExamplePath), ".env.example must exist");

  const envContent = fs.readFileSync(envExamplePath, "utf-8");
  assert.match(envContent, /DATABASE_URL=/);
  assert.match(envContent, /NEXTAUTH_SECRET=/);
  assert.match(envContent, /NEXTAUTH_URL=/);
  assert.match(envContent, /GOOGLE_CLIENT_ID=/);
  assert.match(envContent, /GOOGLE_CLIENT_SECRET=/);
  assert.match(envContent, /TZ=/);
  assert.match(envContent, /CRON_SECRET=/);
});
