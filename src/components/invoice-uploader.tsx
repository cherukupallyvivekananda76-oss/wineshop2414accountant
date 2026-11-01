"use client";

// ==========================================
// Component: InvoiceUploader
// Drag-and-Drop Delivery Challan PDF Ingestion & Duplicate Hash Guard
// Wine Shop Retail Ledger System
// ==========================================

import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  UploadCloud,
  FileText,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Clock,
} from "lucide-react";
import {
  formatFileSize,
  formatUploadTimestamp,
} from "@/lib/format";

export { formatFileSize, formatUploadTimestamp };

export interface InvoiceItem {
  id: string;
  sheetId: string;
  shopId: string;
  filename: string;
  fileHash: string;
  fileSize: number;
  gdriveFileId?: string | null;
  uploadDate: string | Date;
  syncJobs?: Array<{
    id: string;
    status: string;
    jobType: string;
  }>;
}

export type InvoiceRecord = InvoiceItem;

interface InvoiceUploaderProps {
  sheetId: string;
  sheetDate: string;
  readOnly?: boolean;
  onInvoiceCountChange?: (count: number) => void;
}

const inflightInvoiceFetchMap = new Map<string, Promise<Response>>();

export function InvoiceUploader({
  sheetId,
  sheetDate,
  readOnly = false,
  onInvoiceCountChange,
}: InvoiceUploaderProps) {
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [uploading, setUploading] = useState<boolean>(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  // User notification banners
  const [duplicateError, setDuplicateError] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Drag-and-drop visual hover state
  const [isDraggingOver, setIsDraggingOver] = useState<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const onInvoiceCountChangeRef = useRef(onInvoiceCountChange);
  onInvoiceCountChangeRef.current = onInvoiceCountChange;

  /**
   * Fetch all invoices attached to the active daily sheet (deduplicated)
   */
  const loadInvoices = useCallback(
    async (force = false) => {
      if (!sheetId || sheetId.startsWith("demo-sheet")) {
        setInvoices([]);
        setLoading(false);
        return;
      }

      const fetchKey = `${sheetId}:${sheetDate}`;
      if (!force && lastFetchedKeyRef.current === fetchKey) {
        return;
      }
      lastFetchedKeyRef.current = fetchKey;

      setLoading(true);
      setErrorMessage(null);

      try {
        let reqPromise = inflightInvoiceFetchMap.get(sheetId);
        if (!reqPromise || force) {
          reqPromise = fetch(`/api/sheets/${sheetId}/invoices`);
          inflightInvoiceFetchMap.set(sheetId, reqPromise);
        }

        const res = await reqPromise;
        inflightInvoiceFetchMap.delete(sheetId);

        if (res.ok) {
          const data = await res.clone().json();
          const list = data.invoices || [];
          setInvoices(list);
          onInvoiceCountChangeRef.current?.(list.length);
        } else if (res.status === 404) {
          setInvoices([]);
          onInvoiceCountChangeRef.current?.(0);
        } else {
          const err = await res.clone().json().catch(() => ({}));
          setErrorMessage(err.error || "Failed to load attached invoices.");
        }
      } catch {
        inflightInvoiceFetchMap.delete(sheetId);
        setErrorMessage("Network error fetching invoices.");
      } finally {
        setLoading(false);
      }
    },
    [sheetId, sheetDate]
  );

  useEffect(() => {
    setDuplicateError(null);
    setErrorMessage(null);
    setSuccessMessage(null);
    loadInvoices(false);
  }, [loadInvoices]);

  /**
   * Uploads one or multiple PDF delivery challan files
   */
  const handleUploadFiles = async (fileList: FileList | File[]) => {
    if (readOnly || uploading) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;

    if (!sheetId || sheetId.startsWith("demo-sheet")) {
      setErrorMessage("Please save the daily sheet before attaching delivery challans.");
      return;
    }

    setDuplicateError(null);
    setErrorMessage(null);
    setSuccessMessage(null);
    setUploading(true);

    let uploadedCount = 0;
    const errors: string[] = [];
    const duplicates: string[] = [];

    for (const file of files) {
      if (!file.name.toLowerCase().endsWith(".pdf")) {
        errors.push(`"${file.name}": Only PDF documents (.pdf) are permitted.`);
        continue;
      }

      if (file.size === 0) {
        errors.push(`"${file.name}": File binary is empty (0 bytes).`);
        continue;
      }

      if (file.size > 20 * 1024 * 1024) {
        errors.push(`"${file.name}": File exceeds the maximum size limit of 20MB.`);
        continue;
      }

      try {
        const formData = new FormData();
        formData.append("file", file);

        const res = await fetch(`/api/sheets/${sheetId}/invoices`, {
          method: "POST",
          body: formData,
        });

        const data = await res.json().catch(() => ({}));

        if (res.status === 409 || data.code === "DUPLICATE_CHALLAN_PDF") {
          duplicates.push(
            `"${file.name}": ${data.error || "This challan PDF has already been uploaded for this date."}`
          );
        } else if (!res.ok) {
          errors.push(
            `"${file.name}": ${data.error || `Upload failed with HTTP status ${res.status}.`}`
          );
        } else {
          uploadedCount++;
        }
      } catch (err: any) {
        errors.push(`"${file.name}": ${err.message || "Network error while uploading invoice."}`);
      }
    }

    if (duplicates.length > 0) {
      setDuplicateError(duplicates.join(" • "));
    }
    if (errors.length > 0) {
      setErrorMessage(errors.join(" • "));
    }
    if (uploadedCount > 0) {
      setSuccessMessage(
        uploadedCount === 1
          ? `Challan uploaded successfully and queued for Drive sync.`
          : `${uploadedCount} delivery challans uploaded successfully and queued for Drive sync.`
      );
      setTimeout(() => {
        setSuccessMessage(null);
      }, 5000);
    }

    await loadInvoices(true);
    setUploading(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  /**
   * Deletes an attached invoice
   */
  const handleDeleteInvoice = async (invoiceId: string, filename: string) => {
    if (readOnly || deletingId) return;

    const confirmed = window.confirm(
      `Are you sure you want to delete delivery challan "${filename}"?`
    );
    if (!confirmed) return;

    setDeletingId(invoiceId);
    setDuplicateError(null);
    setErrorMessage(null);

    try {
      const res = await fetch(`/api/sheets/${sheetId}/invoices/${invoiceId}`, {
        method: "DELETE",
      });

      if (res.ok) {
        setInvoices((prev) => {
          const next = prev.filter((inv) => inv.id !== invoiceId);
          onInvoiceCountChangeRef.current?.(next.length);
          return next;
        });
        setSuccessMessage(`Delivery challan "${filename}" deleted.`);
        setTimeout(() => setSuccessMessage(null), 4000);
      } else {
        const data = await res.json().catch(() => ({}));
        setErrorMessage(data.error || "Failed to delete delivery challan.");
      }
    } catch {
      setErrorMessage("Network error while deleting delivery challan.");
    } finally {
      setDeletingId(null);
    }
  };

  // Drag and drop event handlers
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!readOnly && !uploading) {
      setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);
    if (readOnly || uploading) return;

    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      handleUploadFiles(files);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      handleUploadFiles(files);
    }
  };

  return (
    <div className="bg-stone-900 border border-stone-800 rounded-xl p-4 sm:p-5 shadow-sm space-y-4">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="p-2 bg-amber-950/60 border border-amber-800/80 rounded-lg text-amber-400">
            <FileText className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-bold text-stone-100 flex items-center gap-2">
              <span>Depot Delivery Challans</span>
              <span className="px-2 py-0.5 rounded-full text-xs font-mono font-semibold bg-stone-800 text-amber-400 border border-stone-700">
                {invoices.length} Attached
              </span>
            </h2>
            <p className="text-xs text-stone-400">
              Attach multiple delivery invoices (Beer &amp; Liquor challans) with SHA-256 deduplication
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => loadInvoices(true)}
          disabled={loading || uploading}
          title="Refresh Invoices"
          className="self-start sm:self-auto p-1.5 bg-stone-800 hover:bg-stone-700 text-stone-300 border border-stone-700 rounded-lg text-xs font-semibold transition disabled:opacity-50"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${loading ? "animate-spin text-amber-500" : ""}`}
          />
        </button>
      </div>

      {/* 1. SHA-256 Duplicate Hash Guard Rejection Banner (HTTP 409) */}
      {duplicateError && (
        <div className="bg-red-950/80 border border-red-700 rounded-lg p-3 text-xs text-red-200 flex items-start gap-2.5 animate-fadeIn">
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-bold text-red-100">Duplicate Challan Rejected (409 Conflict)</p>
            <p className="text-red-200">{duplicateError}</p>
          </div>
        </div>
      )}

      {/* 2. Generic Error Banner */}
      {errorMessage && (
        <div className="bg-red-950/60 border border-red-800/80 rounded-lg p-3 text-xs text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* 3. Success Feedback Toast */}
      {successMessage && (
        <div className="bg-emerald-950/60 border border-emerald-800/80 rounded-lg p-3 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="font-semibold">{successMessage}</span>
        </div>
      )}

      {/* Drag & Drop Upload Zone */}
      {!readOnly && (
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition flex flex-col items-center justify-center gap-2 ${
            isDraggingOver
              ? "border-amber-500 bg-amber-950/30 scale-[0.99]"
              : "border-stone-700 hover:border-stone-500 bg-stone-950/50"
          } ${uploading ? "opacity-60 pointer-events-none" : ""}`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            multiple
            onChange={handleFileInputChange}
            className="hidden"
            disabled={uploading || readOnly}
          />

          {uploading ? (
            <div className="flex flex-col items-center gap-2">
              <RefreshCw className="w-8 h-8 text-amber-500 animate-spin" />
              <p className="text-xs font-semibold text-stone-200">
                Verifying SHA-256 hash &amp; uploading PDF...
              </p>
            </div>
          ) : (
            <>
              <div className="p-3 bg-stone-800 rounded-full text-amber-400">
                <UploadCloud className="w-6 h-6" />
              </div>
              <div>
                <p className="text-sm font-semibold text-stone-200">
                  Drag &amp; drop delivery challan PDF here, or{" "}
                  <span className="text-amber-400 underline underline-offset-2">
                    Browse Files
                  </span>
                </p>
                <p className="text-[11px] text-stone-500 mt-0.5">
                  Supports Beer &amp; IMFL liquor invoices (PDF up to 20MB)
                </p>
              </div>
            </>
          )}
        </div>
      )}

      {/* List of Attached Invoices */}
      {loading ? (
        <div className="py-6 text-center text-xs text-stone-500">
          <RefreshCw className="w-4 h-4 animate-spin text-amber-500 mx-auto mb-1.5" />
          Loading attached challans...
        </div>
      ) : invoices.length === 0 ? (
        <div className="bg-stone-950/40 border border-stone-800/60 rounded-lg p-6 text-center">
          <p className="text-xs text-stone-400">
            No delivery challans attached to this sheet date ({sheetDate}) yet.
          </p>
          <p className="text-[11px] text-stone-500 mt-1">
            Upload supplier depot invoices to archive them with daily inventory.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {invoices.map((inv) => {
            const hasDriveBackup =
              Boolean(inv.gdriveFileId) ||
              Boolean(inv.syncJobs?.some((j: any) => j.status === "COMPLETED"));
            const isDeleting = deletingId === inv.id;

            return (
              <div
                key={inv.id}
                className="flex items-center justify-between gap-3 p-3 bg-stone-950/70 border border-stone-800 rounded-lg hover:border-stone-700 transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="p-2 bg-stone-800 rounded-md text-amber-400 shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-stone-200 truncate">
                      {inv.filename}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11px] text-stone-500">
                      <span className="font-mono">{formatFileSize(inv.fileSize)}</span>
                      <span>•</span>
                      <span>{formatUploadTimestamp(inv.uploadDate)}</span>
                      <span>•</span>
                      <span
                        className="font-mono text-[10px] text-stone-600 truncate max-w-[120px]"
                        title={inv.fileHash}
                      >
                        SHA: {inv.fileHash.slice(0, 8)}...
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {hasDriveBackup ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-950 text-emerald-400 border border-emerald-800">
                      <CheckCircle2 className="w-3 h-3" />
                      Drive Backup
                    </span>
                  ) : (
                    <span
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold bg-stone-800 text-stone-400 border border-stone-700"
                      title="Transactional Outbox SyncJob Enqueued"
                    >
                      <Clock className="w-3 h-3 text-amber-500" />
                      Sync Queued
                    </span>
                  )}

                  {!readOnly && (
                    <button
                      type="button"
                      onClick={() => handleDeleteInvoice(inv.id, inv.filename)}
                      disabled={isDeleting}
                      title="Delete delivery challan"
                      className="p-1.5 text-stone-400 hover:text-red-400 hover:bg-stone-800 rounded transition disabled:opacity-50"
                    >
                      {isDeleting ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-red-400" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
