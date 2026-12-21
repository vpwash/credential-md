import { useEffect, useState } from "react";
import {
  X,
  ScanLine,
  RefreshCw,
  ImagePlus,
  Trash2,
  ArrowLeft,
  ArrowRight,
  Loader2,
  FileCheck2,
  Layers,
  AlertCircle,
} from "lucide-react";
import { api } from "../api";
import type { WiaScannerDevice } from "../types";

interface ScanDocumentModalProps {
  title: string;
  subtitle: string;
  confirmLabel?: string;
  processingLabel?: string | null;
  onClose: () => void;
  onConfirmPages: (pngPages: Uint8Array[]) => Promise<void>;
}

interface ScannedPageItem {
  id: string;
  bytes: Uint8Array;
  previewUrl: string;
}

export function ScanDocumentModal({
  title,
  subtitle,
  confirmLabel = "Save as PDF",
  processingLabel = null,
  onClose,
  onConfirmPages,
}: ScanDocumentModalProps) {
  const [scanners, setScanners] = useState<WiaScannerDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [loadingScanners, setLoadingScanners] = useState(true);
  const [dpi, setDpi] = useState<number>(200);
  const [scanning, setScanning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>("");
  const [pages, setPages] = useState<ScannedPageItem[]>([]);

  const loadScanners = async () => {
    setLoadingScanners(true);
    setError("");
    try {
      const list = await api.listWiaScanners();
      setScanners(list);
      if (list.length > 0 && !selectedDeviceId) {
        setSelectedDeviceId(list[0].id);
      }
    } catch (err) {
      setError(`Could not list scanners: ${String(err)}`);
    } finally {
      setLoadingScanners(false);
    }
  };

  useEffect(() => {
    loadScanners();
  }, []);

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      for (const p of pages) {
        URL.revokeObjectURL(p.previewUrl);
      }
    };
  }, []);

  const appendPngPages = (newPngs: Uint8Array[]) => {
    if (newPngs.length === 0) return;
    const added: ScannedPageItem[] = newPngs.map((bytes, idx) => {
      const copy = new Uint8Array(bytes);
      const blob = new Blob([copy], { type: "image/png" });
      return {
        id: `${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
        bytes: copy,
        previewUrl: URL.createObjectURL(blob),
      };
    });
    setPages((prev) => [...prev, ...added]);
  };

  const handleScan = async (useFeeder: boolean) => {
    setScanning(true);
    setError("");
    try {
      const scanned = await api.scanWiaPages(
        selectedDeviceId || null,
        useFeeder,
        dpi
      );
      if (scanned.length === 0) {
        setError(
          useFeeder
            ? "No pages were returned from the document feeder."
            : "Scan was cancelled or no page was captured."
        );
      } else {
        appendPngPages(scanned);
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setScanning(false);
    }
  };

  const handleAddImageFile = async () => {
    const picked = await api.pickFile(
      "Select Scanned Image (BMP, JPG, PNG, TIF)",
      [
        {
          name: "Scanned Images",
          extensions: ["bmp", "jpg", "jpeg", "png", "tif", "tiff"],
        },
      ]
    );
    if (!picked) return;
    setScanning(true);
    setError("");
    try {
      const pngs = await api.convertImageFileToPngs(picked);
      appendPngPages(pngs);
    } catch (err) {
      setError(String(err));
    } finally {
      setScanning(false);
    }
  };

  const handleRemovePage = (id: string) => {
    setPages((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((p) => p.id !== id);
    });
  };

  const handleMovePage = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= pages.length) return;
    setPages((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(targetIdx, 0, item);
      return next;
    });
  };

  const handleConfirm = async () => {
    if (pages.length === 0) return;
    setSubmitting(true);
    setError("");
    try {
      await onConfirmPages(pages.map((p) => p.bytes));
    } catch (err) {
      setError(String(err));
      setSubmitting(false);
    }
  };

  const busy = scanning || submitting;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-xl w-full max-w-3xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <ScanLine className="w-5 h-5 text-blue-700" />
              <h2 className="text-base font-semibold text-[#0F172A]">
                {title}
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scanner Controls */}
        <div className="px-6 py-3.5 bg-[#F8FAFC] border-b border-[#E2E8F0] space-y-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex-1 min-w-[220px]">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                Attached WIA Scanner
              </label>
              <div className="flex items-center gap-1.5">
                <select
                  value={selectedDeviceId}
                  onChange={(e) => setSelectedDeviceId(e.target.value)}
                  disabled={loadingScanners || busy || scanners.length === 0}
                  className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg"
                >
                  {loadingScanners ? (
                    <option value="">Detecting scanners...</option>
                  ) : scanners.length === 0 ? (
                    <option value="">
                      No WIA scanner detected (you can still add BMP/JPG/PNG/TIF)
                    </option>
                  ) : (
                    scanners.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))
                  )}
                </select>
                <button
                  type="button"
                  onClick={loadScanners}
                  disabled={loadingScanners || busy}
                  className="p-1.5 text-slate-600 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
                  title="Refresh scanner list"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${loadingScanners ? "animate-spin" : ""}`}
                  />
                </button>
              </div>
            </div>

            <div className="w-36">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-1">
                ADF Resolution
              </label>
              <select
                value={dpi}
                onChange={(e) => setDpi(Number(e.target.value))}
                disabled={busy}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg"
              >
                <option value={150}>150 DPI (Fast)</option>
                <option value={200}>200 DPI (Standard)</option>
                <option value={300}>300 DPI (High / OCR)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleScan(false)}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
            >
              {scanning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ScanLine className="w-3.5 h-3.5" />
              )}
              Scan Page (Flatbed / Dialog)
            </button>
            <button
              type="button"
              onClick={() => handleScan(true)}
              disabled={busy || scanners.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50 cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              Scan All Pages (ADF Feeder)
            </button>
            <button
              type="button"
              onClick={handleAddImageFile}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              Add BMP / JPG / PNG / TIF
            </button>
          </div>
        </div>

        {error && (
          <div className="mx-6 mt-3 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span className="break-all">{error}</span>
          </div>
        )}

        {/* Scanned Pages Preview Strip */}
        <div className="flex-1 overflow-y-auto p-6">
          {pages.length === 0 ? (
            <div className="py-12 border-2 border-dashed border-slate-200 rounded-xl text-center space-y-1.5">
              <ScanLine className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-medium text-slate-600">
                No pages scanned yet
              </div>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                Click <strong>Scan Page</strong>, <strong>Scan All Pages (ADF Feeder)</strong>, or add existing{" "}
                <code className="font-mono">BMP / JPG / PNG / TIF</code> files. All pages will be combined into a single clean PDF.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
              {pages.map((p, idx) => (
                <div
                  key={p.id}
                  className="border border-[#E2E8F0] rounded-lg overflow-hidden bg-slate-50 flex flex-col"
                >
                  <div className="aspect-[8.5/11] bg-white flex items-center justify-center overflow-hidden border-b border-[#E2E8F0] p-1">
                    <img
                      src={p.previewUrl}
                      alt={`Scanned page ${idx + 1}`}
                      className="max-w-full max-h-full object-contain"
                    />
                  </div>
                  <div className="px-2 py-1.5 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-slate-700">
                      Page {idx + 1}
                    </span>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={idx === 0 || busy}
                        onClick={() => handleMovePage(idx, -1)}
                        className="p-1 text-slate-500 hover:text-slate-800 disabled:opacity-30 cursor-pointer"
                        title="Move earlier"
                      >
                        <ArrowLeft className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === pages.length - 1 || busy}
                        onClick={() => handleMovePage(idx, 1)}
                        className="p-1 text-slate-500 hover:text-slate-800 disabled:opacity-30 cursor-pointer"
                        title="Move later"
                      >
                        <ArrowRight className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleRemovePage(p.id)}
                        className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                        title="Remove page"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-3">
          <div className="text-xs text-slate-500">
            {processingLabel ? (
              <span className="inline-flex items-center gap-1.5 text-blue-700 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {processingLabel}
              </span>
            ) : (
              <span>
                {pages.length} page{pages.length === 1 ? "" : "s"} queued
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={busy || pages.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileCheck2 className="w-3.5 h-3.5" />
              )}
              {submitting
                ? processingLabel || "Converting to PDF..."
                : `${confirmLabel} (${pages.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
