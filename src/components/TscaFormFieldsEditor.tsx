import { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  ExternalLink,
  Save,
  Loader2,
  FileText,
  Layers,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  List,
  FileSpreadsheet,
} from "lucide-react";
import {
  TSCA_PAGE_LABELS,
  renderBlankTscaPageToCanvas,
  type TscaTemplateField,
} from "../utils/tscaPdf";

interface TscaFormFieldsEditorProps {
  blankTemplateBytes: Uint8Array | null;
  schema: TscaTemplateField[];
  loadingSchema: boolean;
  values: Record<string, string>;
  dirty: boolean;
  saving: boolean;
  openingPdf: boolean;
  onChangeField: (name: string, value: string) => void;
  onSave: () => void;
  onViewPdf: () => void;
}

function formatFieldLabel(rawName: string): string {
  return rawName
    .replace(/_(\d+)$/, " (#$1)")
    .replace(/\s+/g, " ")
    .trim();
}

export function TscaFormFieldsEditor({
  blankTemplateBytes,
  schema,
  loadingSchema,
  values,
  dirty,
  saving,
  openingPdf,
  onChangeField,
  onSave,
  onViewPdf,
}: TscaFormFieldsEditorProps) {
  const [selectedPage, setSelectedPage] = useState<number>(1);
  const [viewMode, setViewMode] = useState<"visual" | "list">("visual");
  const [zoom, setZoom] = useState<number>(1.45);
  const [renderingPage, setRenderingPage] = useState(false);
  const [canvasDims, setCanvasDims] = useState<{ width: number; height: number } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // List-view filters
  const [search, setSearch] = useState("");
  const [filledOnly, setFilledOnly] = useState(false);

  const pages = useMemo(() => {
    const map = new Map<number, { total: number; filled: number; seenNames: Set<string> }>();
    for (const f of schema) {
      const entry = map.get(f.page) || { total: 0, filled: 0, seenNames: new Set<string>() };
      if (!entry.seenNames.has(f.name)) {
        entry.seenNames.add(f.name);
        entry.total++;
        const v = values[f.name];
        if (v && v !== "false" && v.trim() !== "") {
          entry.filled++;
        }
      }
      map.set(f.page, entry);
    }
    return Array.from(map.entries())
      .map(([p, s]) => [p, { total: s.total, filled: s.filled }] as [number, { total: number; filled: number }])
      .sort((a, b) => a[0] - b[0]);
  }, [schema, values]);

  const pageNumbers = useMemo(() => pages.map(([p]) => p), [pages]);

  const totalFilled = useMemo(
    () => pages.reduce((acc, [, stats]) => acc + stats.filled, 0),
    [pages]
  );

  const pageFields = useMemo(
    () => schema.filter((f) => f.page === selectedPage),
    [schema, selectedPage]
  );

  const visibleListFields = useMemo(() => {
    const q = search.trim().toLowerCase();
    const seen = new Set<string>();
    return schema.filter((f) => {
      if (!q && f.page !== selectedPage) return false;
      const dedupeKey = `${f.page}::${f.name}`;
      if (seen.has(dedupeKey)) return false;
      const val = values[f.name] || "";
      const isFilled = val !== "" && val !== "false";
      if (filledOnly && !isFilled) return false;
      if (q && !f.name.toLowerCase().includes(q) && !val.toLowerCase().includes(q)) {
        return false;
      }
      seen.add(dedupeKey);
      return true;
    });
  }, [schema, selectedPage, search, filledOnly, values]);

  // Render the selected page of the blank Form LHL234 PDF onto the canvas
  useEffect(() => {
    if (viewMode !== "visual" || !blankTemplateBytes || !canvasRef.current) {
      return;
    }
    let cancelled = false;
    let cancelRender: (() => void) | null = null;
    setRenderingPage(true);

    renderBlankTscaPageToCanvas(
      blankTemplateBytes,
      selectedPage,
      canvasRef.current,
      zoom
    )
      .then((res) => {
        cancelRender = res.cancel;
        if (!cancelled) {
          setCanvasDims({ width: res.width, height: res.height });
        }
      })
      .catch(() => {
        // Ignore cancellation errors during rapid page/zoom changes
      })
      .finally(() => {
        if (!cancelled) setRenderingPage(false);
      });

    return () => {
      cancelled = true;
      if (cancelRender) cancelRender();
    };
  }, [blankTemplateBytes, selectedPage, zoom, viewMode]);

  const currentPageIdx = pageNumbers.indexOf(selectedPage);
  const canPrev = currentPageIdx > 0;
  const canNext = currentPageIdx >= 0 && currentPageIdx < pageNumbers.length - 1;

  return (
    <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs overflow-hidden">
      {/* Header */}
      <div className="px-6 py-4 border-b border-[#E2E8F0] flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <FileText className="w-4 h-4 text-blue-700" />
            <h2 className="text-base font-semibold text-[#0F172A]">
              Interactive Master TSCA Form (Form LHL234 · Pages 1–7 &amp; 13–20)
            </h2>
            <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-blue-50 text-blue-700 border border-blue-200">
              {totalFilled} / {schema.length} filled
            </span>
            {dirty && (
              <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-amber-50 text-amber-800 border border-amber-300">
                Unsaved edits
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            Click directly into any box on the form to edit provider information. Clicking{" "}
            <strong>View Populated PDF</strong> populates the fillable PDF with these edits while keeping uploaded{" "}
            <strong>pages 8–12</strong> verbatim.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#E2E8F0] overflow-hidden text-xs">
            <button
              type="button"
              onClick={() => setViewMode("visual")}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 font-medium cursor-pointer ${
                viewMode === "visual"
                  ? "bg-blue-700 text-white"
                  : "bg-white text-slate-600 hover:bg-slate-50"
              }`}
              title="Edit directly on the Form LHL234 PDF layout"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Form View
            </button>
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 font-medium cursor-pointer ${
                viewMode === "list"
                  ? "bg-blue-700 text-white"
                  : "bg-white text-slate-600 hover:bg-slate-50"
              }`}
              title="Search and filter fields across all pages"
            >
              <List className="w-3.5 h-3.5" />
              Search List
            </button>
          </div>

          <button
            type="button"
            onClick={onViewPdf}
            disabled={openingPdf || loadingSchema}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
          >
            {openingPdf ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ExternalLink className="w-3.5 h-3.5" />
            )}
            {openingPdf ? "Building PDF..." : "View Populated PDF"}
          </button>
          <button
            type="button"
            onClick={onSave}
            disabled={saving || !dirty}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
          >
            {saving ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            {saving ? "Saving..." : "Save TSCA Fields"}
          </button>
        </div>
      </div>

      {/* Pages 8-12 Notice */}
      <div className="px-6 py-2 bg-slate-50 border-b border-[#E2E8F0] flex items-center gap-2 text-[11px] text-slate-600">
        <Layers className="w-3.5 h-3.5 text-blue-600 shrink-0" />
        <span>
          <strong>Pages 8–12 (Attestation, Disclosure &amp; Signatures)</strong> are excluded from editing — they are always taken directly from the uploaded TSCA or 3-year reappointment PDF.
        </span>
      </div>

      {loadingSchema ? (
        <div className="p-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          Loading Form LHL234 field layout...
        </div>
      ) : schema.length === 0 ? (
        <div className="p-10 text-center text-xs text-slate-500">
          Blank Form LHL234 template not found. Import <code className="font-mono">lhl234.pdf</code> on the Templates page to enable the interactive TSCA form.
        </div>
      ) : (
        <>
          {/* Page Navigation Bar */}
          <div className="px-6 py-3 border-b border-[#E2E8F0] space-y-2.5 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!canPrev}
                  onClick={() => canPrev && setSelectedPage(pageNumbers[currentPageIdx - 1])}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-md hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Prev
                </button>
                <span className="text-xs font-semibold text-slate-800 px-1">
                  Page {selectedPage} of 20
                  {TSCA_PAGE_LABELS[selectedPage]
                    ? ` — ${TSCA_PAGE_LABELS[selectedPage]}`
                    : ""}
                </span>
                <button
                  type="button"
                  disabled={!canNext}
                  onClick={() => canNext && setSelectedPage(pageNumbers[currentPageIdx + 1])}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-md hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {viewMode === "visual" && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.95, Number((z - 0.15).toFixed(2))))}
                    className="p-1.5 text-slate-600 bg-white border border-[#E2E8F0] rounded-md hover:bg-slate-50 cursor-pointer"
                    title="Zoom Out"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <span className="text-xs font-mono text-slate-600 w-12 text-center">
                    {Math.round((zoom / 1.45) * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(2.05, Number((z + 0.15).toFixed(2))))}
                    className="p-1.5 text-slate-600 bg-white border border-[#E2E8F0] rounded-md hover:bg-slate-50 cursor-pointer"
                    title="Zoom In"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Page Pills */}
            <div className="flex flex-wrap items-center gap-1.5">
              {pages.map(([pageNum, stats]) => (
                <button
                  key={pageNum}
                  type="button"
                  onClick={() => setSelectedPage(pageNum)}
                  className={`px-2 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer ${
                    selectedPage === pageNum
                      ? "bg-blue-700 text-white border-blue-700"
                      : "bg-white text-slate-700 border-[#E2E8F0] hover:bg-slate-50"
                  }`}
                  title={`Page ${pageNum}: ${TSCA_PAGE_LABELS[pageNum] || ""}`}
                >
                  <span>Pg {pageNum}</span>
                  {stats.filled > 0 && (
                    <span
                      className={`ml-1 px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
                        selectedPage === pageNum
                          ? "bg-blue-600 text-white"
                          : "bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      {stats.filled}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          {viewMode === "visual" ? (
            <div className="bg-slate-100/90 p-5 overflow-auto max-h-[78vh] flex justify-center">
              <div
                className="relative bg-white shadow-md border border-slate-300 shrink-0 select-none"
                style={
                  canvasDims
                    ? {
                        width: `${Math.floor(canvasDims.width)}px`,
                        height: `${Math.floor(canvasDims.height)}px`,
                      }
                    : undefined
                }
              >
                <canvas ref={canvasRef} className="block" />

                {renderingPage && (
                  <div className="absolute inset-0 bg-white/60 flex items-center justify-center z-30">
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white shadow-sm border border-slate-200 text-xs text-slate-600">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                      Rendering Page {selectedPage}...
                    </div>
                  </div>
                )}

                {/* Pixel-Aligned Interactive Field Overlays */}
                {canvasDims && (
                  <div className="absolute inset-0 z-10">
                    {pageFields.map((f) => {
                      const leftPct = (f.x / f.pageWidth) * 100;
                      const topPct =
                        ((f.pageHeight - (f.y + f.height)) / f.pageHeight) * 100;
                      const widthPct = (f.width / f.pageWidth) * 100;
                      const heightPct = (f.height / f.pageHeight) * 100;
                      const val = values[f.name] || "";
                      const isFilled = val !== "" && val !== "false";

                      const boxStyle: React.CSSProperties = {
                        position: "absolute",
                        left: `${leftPct}%`,
                        top: `${topPct}%`,
                        width: `${widthPct}%`,
                        height: `${heightPct}%`,
                      };

                      if (f.kind === "checkbox" || f.kind === "radio") {
                        const targetVal =
                          f.kind === "radio" ? f.optionValue || "Yes" : "true";
                        const checked = val === targetVal;
                        const labelTitle =
                          f.kind === "radio"
                            ? `${formatFieldLabel(f.name)} — ${targetVal}`
                            : formatFieldLabel(f.name);
                        return (
                          <button
                            key={f.id}
                            type="button"
                            style={boxStyle}
                            title={labelTitle}
                            onClick={() =>
                              onChangeField(f.name, checked ? "" : targetVal)
                            }
                            className={`flex items-center justify-center leading-none font-bold transition-colors cursor-pointer rounded-[1px] ${
                              checked
                                ? "bg-blue-600/15 text-slate-900 ring-1 ring-blue-600/50"
                                : "bg-blue-500/[0.08] hover:bg-blue-500/25 text-transparent"
                            }`}
                          >
                            <span
                              style={{
                                fontSize: `${Math.max(
                                  9,
                                  Math.round(f.height * zoom * 0.85)
                                )}px`,
                              }}
                            >
                              {checked ? "✕" : ""}
                            </span>
                          </button>
                        );
                      }

                      const fontSizePx = Math.max(
                        9,
                        Math.min(
                          13,
                          Math.round(
                            (f.multiline ? 10 : Math.min(f.height * 0.62, 11)) *
                              (zoom / 1.45)
                          )
                        )
                      );

                      if (
                        f.kind === "dropdown" &&
                        f.options &&
                        f.options.length > 0
                      ) {
                        return (
                          <select
                            key={f.id}
                            value={val}
                            title={formatFieldLabel(f.name)}
                            style={{ ...boxStyle, fontSize: `${fontSizePx}px` }}
                            onChange={(e) =>
                              onChangeField(f.name, e.target.value)
                            }
                            className={`px-0.5 text-slate-900 font-medium border-0 outline-none transition-colors ${
                              isFilled
                                ? "bg-blue-50/70 focus:bg-white focus:ring-1 focus:ring-blue-600 focus:z-20"
                                : "bg-blue-500/[0.06] hover:bg-blue-500/[0.14] focus:bg-white focus:ring-1 focus:ring-blue-600 focus:z-20"
                            }`}
                          >
                            <option value=""></option>
                            {f.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        );
                      }

                      if (f.multiline) {
                        return (
                          <textarea
                            key={f.id}
                            value={val}
                            title={formatFieldLabel(f.name)}
                            style={{
                              ...boxStyle,
                              fontSize: `${fontSizePx}px`,
                              lineHeight: 1.15,
                            }}
                            onChange={(e) =>
                              onChangeField(f.name, e.target.value)
                            }
                            className={`px-1 py-0.5 resize-none text-slate-900 font-medium border-0 outline-none transition-colors ${
                              isFilled
                                ? "bg-blue-50/55 focus:bg-white/95 focus:ring-1 focus:ring-blue-600 focus:z-20"
                                : "bg-blue-500/[0.06] hover:bg-blue-500/[0.14] focus:bg-white/95 focus:ring-1 focus:ring-blue-600 focus:z-20"
                            }`}
                          />
                        );
                      }

                      return (
                        <input
                          key={f.id}
                          type="text"
                          value={val}
                          title={formatFieldLabel(f.name)}
                          style={{ ...boxStyle, fontSize: `${fontSizePx}px` }}
                          onChange={(e) =>
                            onChangeField(f.name, e.target.value)
                          }
                          className={`px-1 text-slate-900 font-medium border-0 outline-none transition-colors ${
                            isFilled
                              ? "bg-blue-50/55 focus:bg-white/95 focus:ring-1 focus:ring-blue-600 focus:z-20"
                              : "bg-blue-500/[0.06] hover:bg-blue-500/[0.14] focus:bg-white/95 focus:ring-1 focus:ring-blue-600 focus:z-20"
                          }`}
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Search / List View Fallback */
            <>
              <div className="px-6 py-3 border-b border-[#E2E8F0] flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[240px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search all pages by field name or value..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="inline-flex rounded-lg border border-[#E2E8F0] overflow-hidden text-xs">
                  <button
                    type="button"
                    onClick={() => setFilledOnly(false)}
                    className={`px-3 py-1.5 font-medium cursor-pointer ${
                      !filledOnly
                        ? "bg-blue-700 text-white"
                        : "bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    All Fields
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilledOnly(true)}
                    className={`px-3 py-1.5 font-medium cursor-pointer ${
                      filledOnly
                        ? "bg-blue-700 text-white"
                        : "bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    Filled Only ({totalFilled})
                  </button>
                </div>
              </div>

              <div className="p-6 max-h-[560px] overflow-y-auto">
                {visibleListFields.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500">
                    {filledOnly
                      ? `No filled fields on Page ${selectedPage}${
                          search.trim() ? ` matching "${search.trim()}"` : ""
                        }.`
                      : "No fields match your search."}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-x-5 gap-y-3.5">
                    {visibleListFields.map((f) => {
                      const val = values[f.name] || "";
                      return (
                        <div key={f.id} className="space-y-1">
                          <label
                            className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700"
                            title={f.name}
                          >
                            {search.trim() && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px] shrink-0">
                                Pg {f.page}
                              </span>
                            )}
                            <span className="truncate">
                              {formatFieldLabel(f.name)}
                            </span>
                          </label>
                          {f.kind === "checkbox" ? (
                            <label className="inline-flex items-center gap-2 text-xs text-slate-700 py-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={val === "true"}
                                onChange={(e) =>
                                  onChangeField(
                                    f.name,
                                    e.target.checked ? "true" : ""
                                  )
                                }
                                className="rounded border-slate-300"
                              />
                              <span>
                                {val === "true" ? "Checked" : "Unchecked"}
                              </span>
                            </label>
                          ) : f.kind === "radio" && f.options && f.options.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-3 py-1">
                              {Array.from(new Set(f.options)).map((opt) => (
                                <label
                                  key={opt}
                                  className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer"
                                >
                                  <input
                                    type="radio"
                                    name={f.name}
                                    checked={val === opt}
                                    onChange={() => onChangeField(f.name, opt)}
                                  />
                                  <span>{opt}</span>
                                </label>
                              ))}
                              {val && (
                                <button
                                  type="button"
                                  onClick={() => onChangeField(f.name, "")}
                                  className="text-[11px] text-slate-400 hover:text-slate-600 cursor-pointer"
                                >
                                  Clear
                                </button>
                              )}
                            </div>
                          ) : (
                            <input
                              type="text"
                              value={val}
                              onChange={(e) =>
                                onChangeField(f.name, e.target.value)
                              }
                              className={`w-full px-2.5 py-1.5 text-xs border rounded-lg focus:outline-none focus:border-blue-500 ${
                                val.trim()
                                  ? "border-blue-200 bg-blue-50/20 text-slate-900"
                                  : "border-[#E2E8F0] bg-white text-slate-800"
                              }`}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
