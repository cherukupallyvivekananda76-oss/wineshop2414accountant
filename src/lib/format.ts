// ==========================================
// Formatting Utilities: File Size & Upload Timestamps
// Safe for both Client and Server Components
// Wine Shop Retail Ledger System
// ==========================================

/**
 * Formats byte counts into human-readable B, KB, or MB units.
 */
export function formatFileSize(bytes: number): string {
  if (!bytes || typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Formats upload timestamps for register display.
 */
export function formatUploadTimestamp(dateInput: string | Date | number): string {
  if (!dateInput) return "";
  if (typeof dateInput !== "string" && typeof dateInput !== "number" && !(dateInput instanceof Date)) {
    return "";
  }
  if (typeof dateInput === "string" && dateInput.trim().length === 0) {
    return "";
  }
  try {
    const d = new Date(dateInput);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    });
  } catch {
    return "";
  }
}
