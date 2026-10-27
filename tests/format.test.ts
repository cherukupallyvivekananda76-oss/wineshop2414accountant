import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { formatFileSize, formatUploadTimestamp } from "../src/lib/format.ts";
import {
  formatFileSize as serviceFormatFileSize,
  formatUploadTimestamp as serviceFormatUploadTimestamp,
} from "../src/services/invoice-service.ts";

test("formatFileSize: formats zero, negative, and invalid values defensively", () => {
  assert.strictEqual(formatFileSize(0), "0 B");
  assert.strictEqual(formatFileSize(-1), "0 B");
  assert.strictEqual(formatFileSize(-5000), "0 B");
  assert.strictEqual(formatFileSize(null as any), "0 B");
  assert.strictEqual(formatFileSize(undefined as any), "0 B");
  assert.strictEqual(formatFileSize(NaN as any), "0 B");
  assert.strictEqual(formatFileSize(Infinity as any), "0 B");
  assert.strictEqual(formatFileSize(-Infinity as any), "0 B");
});

test("formatFileSize: formats bytes (<1KB) correctly", () => {
  assert.strictEqual(formatFileSize(1), "1 B");
  assert.strictEqual(formatFileSize(500), "500 B");
  assert.strictEqual(formatFileSize(1023), "1023 B");
});

test("formatFileSize: formats kilobytes (1KB - 1MB) correctly", () => {
  assert.strictEqual(formatFileSize(1024), "1.0 KB");
  assert.strictEqual(formatFileSize(1536), "1.5 KB");
  assert.strictEqual(formatFileSize(250 * 1024), "250.0 KB");
  assert.strictEqual(formatFileSize(1024 * 1024 - 1), "1024.0 KB");
});

test("formatFileSize: formats megabytes (>=1MB) correctly", () => {
  assert.strictEqual(formatFileSize(1024 * 1024), "1.00 MB");
  assert.strictEqual(formatFileSize(2.5 * 1024 * 1024), "2.50 MB");
  assert.strictEqual(formatFileSize(20 * 1024 * 1024), "20.00 MB");
});

test("formatUploadTimestamp: formats valid Date objects, ISO strings, and numeric timestamps", () => {
  const d = new Date("2026-01-24T12:00:00Z");
  const formatted = formatUploadTimestamp(d);
  assert.ok(typeof formatted === "string" && formatted.length > 0);

  const formattedStr = formatUploadTimestamp("2026-01-24T12:00:00Z");
  assert.ok(typeof formattedStr === "string" && formattedStr.length > 0);

  const formattedNum = formatUploadTimestamp(d.getTime());
  assert.ok(typeof formattedNum === "string" && formattedNum.length > 0);
});

test("formatUploadTimestamp: defensively handles invalid, empty, and null dates", () => {
  assert.strictEqual(formatUploadTimestamp(""), "");
  assert.strictEqual(formatUploadTimestamp("   "), "");
  assert.strictEqual(formatUploadTimestamp("not-a-date"), "");
  assert.strictEqual(formatUploadTimestamp(null as any), "");
  assert.strictEqual(formatUploadTimestamp(undefined as any), "");
  assert.strictEqual(formatUploadTimestamp(true as any), "");
  assert.strictEqual(formatUploadTimestamp({} as any), "");
});

test("Parity: service re-exports match lib/format", () => {
  assert.strictEqual(serviceFormatFileSize(0), formatFileSize(0));
  assert.strictEqual(serviceFormatFileSize(2048), formatFileSize(2048));
  assert.strictEqual(serviceFormatFileSize(5 * 1024 * 1024), formatFileSize(5 * 1024 * 1024));

  const testDate = "2026-01-24T15:30:00Z";
  assert.strictEqual(
    serviceFormatUploadTimestamp(testDate),
    formatUploadTimestamp(testDate)
  );
  assert.strictEqual(
    serviceFormatUploadTimestamp("invalid"),
    formatUploadTimestamp("invalid")
  );
});

test("Boundary Isolation: invoice-uploader.tsx completely decouples from invoice-service.ts", () => {
  const uploaderPath = path.join(process.cwd(), "src/components/invoice-uploader.tsx");
  const content = fs.readFileSync(uploaderPath, "utf-8");

  // Ensure NO import of invoice-service exists at all
  const importLines = content
    .split("\n")
    .filter((line) => line.includes("invoice-service"));

  assert.strictEqual(
    importLines.length,
    0,
    `Found unwanted import from invoice-service in invoice-uploader.tsx: ${importLines.join(", ")}`
  );

  // Ensure formatFileSize and formatUploadTimestamp are imported from client-safe @/lib/format
  assert.match(content, /from\s+["']@\/lib\/format["']/);

  // Ensure no Node server builtins are referenced in invoice-uploader.tsx
  assert.doesNotMatch(content, /node:crypto/);
  assert.doesNotMatch(content, /node:fs/);
  assert.doesNotMatch(content, /node:path/);

  // Verify InvoiceUploader component and type aliases are exported
  assert.match(content, /export function InvoiceUploader/);
  assert.match(content, /export interface InvoiceItem/);
  assert.match(content, /export type InvoiceRecord\s*=\s*InvoiceItem/);
  assert.match(content, /export\s*\{\s*formatFileSize,\s*formatUploadTimestamp\s*\}/);
});

test("Boundary Isolation: src/lib/format.ts is pure and does not import node builtins or prisma", () => {
  const formatPath = path.join(process.cwd(), "src/lib/format.ts");
  const content = fs.readFileSync(formatPath, "utf-8");

  assert.doesNotMatch(content, /node:crypto/);
  assert.doesNotMatch(content, /node:fs/);
  assert.doesNotMatch(content, /node:path/);
  assert.doesNotMatch(content, /@prisma/);
});

test("Boundary Isolation: src/app/page.tsx does not leak server modules into client tree", () => {
  const pagePath = path.join(process.cwd(), "src/app/page.tsx");
  const pageContent = fs.readFileSync(pagePath, "utf-8");

  assert.doesNotMatch(pageContent, /node:crypto/);
  assert.doesNotMatch(pageContent, /node:fs/);
  assert.doesNotMatch(pageContent, /node:path/);
  assert.doesNotMatch(pageContent, /invoice-service/);
  assert.doesNotMatch(pageContent, /@prisma/);
});
