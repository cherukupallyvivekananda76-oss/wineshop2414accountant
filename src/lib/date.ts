// ==========================================
// Date Utilities: Timezone Drift Immunity
// Enforces strict ISO YYYY-MM-DD string literals
// ==========================================

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Validates whether a given string is a valid ISO YYYY-MM-DD date.
 */
export function isValidISODate(dateStr: string): boolean {
  if (!dateStr || typeof dateStr !== "string" || !ISO_DATE_REGEX.test(dateStr)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = dateStr.split("-");
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);
  const day = parseInt(dayStr, 10);

  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;

  // Verify real calendar day
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * Returns today's date formatted as YYYY-MM-DD in the specified timezone (default Asia/Kolkata).
 */
export function getTodayISODate(timeZone: string = "Asia/Kolkata"): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(new Date());
}

/**
 * Parses an ISO date string into its Year and Month directory components for Google Drive hierarchy.
 * Example: "2026-01-25" -> { year: "2026", month: "01", day: "25" }
 */
export function parseDateComponents(dateStr: string): {
  year: string;
  month: string;
  day: string;
} {
  if (!isValidISODate(dateStr)) {
    throw new Error(`Invalid ISO date format: ${dateStr}`);
  }
  const [year, month, day] = dateStr.split("-");
  return { year, month, day };
}

/**
 * Formats an ISO date string for human-readable counter display.
 * Example: "2026-01-25" -> "25 Jan 2026"
 */
export function formatDateDisplay(dateStr: string): string {
  if (!isValidISODate(dateStr)) return dateStr;
  const [year, month, day] = dateStr.split("-");
  const monthNames = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];
  const mIndex = parseInt(month, 10) - 1;
  return `${day} ${monthNames[mIndex]} ${year}`;
}

/**
 * Chronological comparison helper for sorting dates in ascending order.
 */
export function compareISODates(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Shifts an ISO date string by N days (positive or negative) without timezone drift.
 * Example: ("2026-01-25", 1) -> "2026-01-26"
 */
export function shiftISODate(dateStr: string, days: number): string {
  if (!isValidISODate(dateStr)) return dateStr;
  const [yearStr, monthStr, dayStr] = dateStr.split("-");
  const year = parseInt(yearStr, 10);
  const month = parseInt(monthStr, 10);
  const day = parseInt(dayStr, 10);
  const d = new Date(Date.UTC(year, month - 1, day + days));
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dt = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${dt}`;
}
