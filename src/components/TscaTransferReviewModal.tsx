import { useMemo, useState } from "react";
import {
  X,
  FileCheck2,
  AlertTriangle,
  Loader2,
  Search,
  Trash2,
  CheckCircle2,
  Layers,
} from "lucide-react";
import type {
  ExtractedTscaField,
  TscaExtractionResult,
} from "../utils/tscaPdf";

interface TscaTransferReviewModalProps {
  filename: string;
  extraction: TscaExtractionResult;
  applying: boolean;
  onCancel: () => void;
  onConfirm: (
    confirmedFields: ExtractedTscaField[],
    syncProfileHints: boolean
  ) => void;
}

export function TscaTransferReviewModal({
  filename,
  extraction,
  applying,
  onCancel,
  onConfirm,
}: TscaTransferReviewModalProps) {
  const [fields, setFields] = useState<ExtractedTscaField[]>(
    extraction.extractedFields
  );
  const [search, setSearch] = useState("");
  const [pageFilter, setPageFilter] = useState<number | "ALL">("ALL");
  const [syncHints, setSyncHints] = useState(
    Object.keys(extraction.profileHints).length > 0
  );

  const pages = useMemo(() => {
    const set = new Set(fields.map((f) => f.page));
    return Array.from(set).sort((a, b) => a - b);
  }, [fields]);

  const filteredFields = useMemo(() => {
    const q = search.trim().toLowerCase();
    return fields.filter((f) => {
      if (pageFilter !== "ALL" && f.page !== pageFilter) return false;
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) || f.value.toLowerCase().includes(q)
      );
    });
  }, [fields, search, pageFilter]);

  const handleUpdateValue = (name: string, newValue: string) => {
    setFields((prev) =>
      prev.map((f) => (f.name === name ? { ...f, value: newValue } : f))
    );
  };

  const handleRemoveField = (name: string) => {
    setFields((prev) => prev.filter((f) => f.name !== name));
  };

  const hintCount = Object.keys(extraction.profileHints).length;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <FileCheck2 className="w-5 h-5 text-blue-700" />
              <h2 className="text-base font-semibold text-[#0F172A]">
                Review TSCA Data Transfer to Master Application
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Source: <strong className="text-slate-700">{filename}</strong> (
              {extraction.uploadedPageCount} pages) ·{" "}
              {extraction.sourceMode === "fillable" ? (
                <span className="text-emerald-700 font-medium">
                  Fillable AcroForm fields detected
                </span>
              ) : extraction.sourceMode === "ocr" ? (
                <span className="text-blue-700 font-medium">
                  OCR text layer extracted ({extraction.ocrWordCount} text items)
                </span>
              ) : (
                <span className="text-amber-700 font-medium">
                  No OCR text layer detected
                </span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={applying}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Summary of Transfer Rules */}
        <div className="px-6 py-3 bg-[#F8FAFC] border-b border-[#E2E8F0] grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-slate-800">
                Pages 1–7 &amp; 13–20
              </div>
              <div className="text-slate-600">
                {fields.length} field{fields.length === 1 ? "" : "s"} will be
                populated into the fillable Master TSCA.
              </div>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <Layers className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-slate-800">Pages 8–12</div>
              <div className="text-slate-600">
                {extraction.hasPages8to12
                  ? "Uploaded pages 8–12 will directly replace pages 8–12 verbatim."
                  : "Uploaded PDF has fewer than 12 pages — blank pages 8–12 will remain."}
              </div>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <Trash2 className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold text-slate-800">Raw Upload</div>
              <div className="text-slate-600">
                Original uploaded file will be discarded (only extracted data +
                pages 8–12 are kept).
              </div>
            </div>
          </div>
        </div>

        {extraction.sourceMode === "empty" && (
          <div className="mx-6 mt-4 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div>
              No selectable OCR text layer was found in this PDF. You can still
              proceed to replace pages 8–12 in the Master TSCA, or run OCR on
              the scan first so pages 1–7 &amp; 13–20 can be extracted
              automatically.
            </div>
          </div>
        )}

        {/* Filter bar */}
        <div className="px-6 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter extracted fields by name or value..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-blue-500"
            />
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setPageFilter("ALL")}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md cursor-pointer ${
                pageFilter === "ALL"
                  ? "bg-blue-700 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              All ({fields.length})
            </button>
            {pages.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPageFilter(p)}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md cursor-pointer ${
                  pageFilter === p
                    ? "bg-blue-700 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                Pg {p}
              </button>
            ))}
          </div>
        </div>

        {/* Field List */}
        <div className="flex-1 overflow-y-auto px-6 py-3">
          {filteredFields.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              {fields.length === 0
                ? "No fields extracted from pages 1–7 or 13–20."
                : "No extracted fields match your current filter."}
            </div>
          ) : (
            <div className="divide-y divide-[#E2E8F0]">
              {filteredFields.map((f) => (
                <div
                  key={f.name}
                  className="py-2.5 flex items-center gap-3 text-xs"
                >
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px] shrink-0">
                    Pg {f.page}
                  </span>
                  <div className="w-2/5 min-w-0">
                    <div
                      className="font-medium text-slate-700 truncate"
                      title={f.name}
                    >
                      {f.name}
                    </div>
                  </div>
                  <div className="flex-1">
                    {f.kind === "checkbox" ? (
                      <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={f.value === "true"}
                          onChange={(e) =>
                            handleUpdateValue(
                              f.name,
                              e.target.checked ? "true" : "false"
                            )
                          }
                          className="rounded border-slate-300"
                        />
                        <span>Checked</span>
                      </label>
                    ) : (
                      <input
                        type="text"
                        value={f.value}
                        onChange={(e) =>
                          handleUpdateValue(f.name, e.target.value)
                        }
                        className="w-full px-2.5 py-1 text-xs border border-[#E2E8F0] rounded-md focus:outline-none focus:border-blue-500"
                      />
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => handleRemoveField(f.name)}
                    title="Skip this field"
                    className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3">
          {hintCount > 0 ? (
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={syncHints}
                onChange={(e) => setSyncHints(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>
                Also fill blank fields in the provider&apos;s TSCA Profile tab (
                {hintCount} matched)
              </span>
            </label>
          ) : (
            <span className="text-xs text-slate-500">
              Master TSCA remains fillable on pages 1–7 &amp; 13–20 after
              transfer.
            </span>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onCancel}
              disabled={applying}
              className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => onConfirm(fields, syncHints)}
              disabled={applying}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
            >
              {applying && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {applying
                ? "Building Master TSCA..."
                : "Transfer to Master TSCA"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
