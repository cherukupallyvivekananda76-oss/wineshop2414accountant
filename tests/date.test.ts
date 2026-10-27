import { test } from "node:test";
import assert from "node:assert";
import {
  isValidISODate,
  getTodayISODate,
  parseDateComponents,
  formatDateDisplay,
  compareISODates,
} from "../src/lib/date.ts";

test("isValidISODate: validates YYYY-MM-DD literal string format", () => {
  assert.strictEqual(isValidISODate("2026-01-25"), true);
  assert.strictEqual(isValidISODate("2024-02-29"), true); // Leap year
  assert.strictEqual(isValidISODate("2023-02-29"), false); // Non-leap year
  assert.strictEqual(isValidISODate("2026-13-01"), false); // Invalid month
  assert.strictEqual(isValidISODate("2026-01-32"), false); // Invalid day
  assert.strictEqual(isValidISODate("25-01-2026"), false); // Wrong format
  assert.strictEqual(isValidISODate(""), false);
  assert.strictEqual(isValidISODate("2026/01/25"), false);
});

test("getTodayISODate: returns formatted YYYY-MM-DD string for Asia/Kolkata", () => {
  const today = getTodayISODate("Asia/Kolkata");
  assert.strictEqual(isValidISODate(today), true);
  assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
});

test("parseDateComponents: extracts Year, Month, and Day for Google Drive hierarchy", () => {
  const components = parseDateComponents("2026-01-25");
  assert.strictEqual(components.year, "2026");
  assert.strictEqual(components.month, "01");
  assert.strictEqual(components.day, "25");

  assert.throws(() => {
    parseDateComponents("invalid-date");
  });
});

test("formatDateDisplay: formats ISO dates for display", () => {
  assert.strictEqual(formatDateDisplay("2026-01-25"), "25 Jan 2026");
  assert.strictEqual(formatDateDisplay("2026-10-10"), "10 Oct 2026");
});

test("compareISODates: sorts ISO dates in ascending chronological order", () => {
  const dates = ["2026-01-28", "2026-01-10", "2026-01-25"];
  dates.sort(compareISODates);
  assert.deepStrictEqual(dates, ["2026-01-10", "2026-01-25", "2026-01-28"]);
});
