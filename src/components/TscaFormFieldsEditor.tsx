import { useMemo, useState } from "react";
import {
  Search,
  ExternalLink,
  Save,
  Loader2,
  FileText,
  Layers,
} from "lucide-react";
import {
  TSCA_PAGE_LABELS,
  type TscaTemplateField,
} from "../utils/tscaPdf";

interface TscaFormFieldsEditorProps {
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
  const [search, setSearch] = useState("");
  const [filledOnly, setFilledOnly] = useState(false);

  const pages = useMemo(() => {
    const map = new Map<number, { total: number; filled: number }>();
    for (const f of schema) {
      const entry = map.get(f.page) || { total: 0, filled: 0 };
      entry.total++;
      const v = values[f.name];
      if (v && v !== "false" && v.trim() !== "") {
        entry.filled++;
      }
      map.set(f.page, entry);
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [schema, values]);

  const totalFilled = useMemo(
    () => pages.reduce((acc, [, stats]) => acc + stats.filled, 0),
    [pages]
  );

  const visibleFields = useMemo(() => {
    const q = search.trim().toLowerCase();
    return schema.filter((f) => {
      // When searching, search across all pages; otherwise filter by selectedPage
      if (!q && f.page !== selectedPage) return false;
      const val = values[f.name] || "";
      const isFilled = val !== "" && val !== "false";
      if (filledOnly && !isFilled) return false;
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) || val.toLowerCase().includes(q)
      );
    });
  }, [schema, selectedPage, search, filledOnly, values]);

  return (
    <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs overflow-hidden">
      {/* Header */}
      <div className="px-6 py-4 border-b border-[#E2E8F0] flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-blue-700" />
            <h2 className="text-base font-semibold text-[#0F172A]">
              Editable Master TSCA Application Fields (Pages 1–7 &amp; 13–20)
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
            Uploaded TSCA PDFs populate these editable fields automatically. Edit any field here if provider info changes — clicking{" "}
            <strong>View Populated PDF</strong> fills these values into the blank Form LHL234 PDF while keeping uploaded{" "}
            <strong>pages 8–12</strong> verbatim.
          </p>
        </div>

        <div className="flex items-center gap-2">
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
          <strong>Pages 8–12 (Attestation, Disclosure &amp; Signatures)</strong> are intentionally excluded from field editing — they are always taken directly from the uploaded TSCA or 3-year reappointment PDF.
        </span>
      </div>

      {loadingSchema ? (
        <div className="p-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          Loading Form LHL234 field layout...
        </div>
      ) : schema.length === 0 ? (
        <div className="p-10 text-center text-xs text-slate-500">
          Blank Form LHL234 template not found. Import <code className="font-mono">lhl234.pdf</code> on the Templates page to enable editable TSCA fields.
        </div>
      ) : (
        <>
          {/* Page Tabs + Search + Filled Toggle */}
          <div className="px-6 py-3 border-b border-[#E2E8F0] space-y-3">
            <div className="flex flex-wrap items-center gap-3">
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

            {!search.trim() && (
              <div className="flex flex-wrap items-center gap-1.5">
                {pages.map(([pageNum, stats]) => (
                  <button
                    key={pageNum}
                    type="button"
                    onClick={() => setSelectedPage(pageNum)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer ${
                      selectedPage === pageNum
                        ? "bg-blue-700 text-white border-blue-700"
                        : "bg-white text-slate-700 border-[#E2E8F0] hover:bg-slate-50"
                    }`}
                    title={`Page ${pageNum}: ${TSCA_PAGE_LABELS[pageNum] || ""}`}
                  >
                    <span>Pg {pageNum}</span>
                    {TSCA_PAGE_LABELS[pageNum] && (
                      <span className="hidden xl:inline opacity-80">
                        {" "}
                        · {TSCA_PAGE_LABELS[pageNum]}
                      </span>
                    )}
                    {stats.filled > 0 && (
                      <span
                        className={`ml-1.5 px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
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
            )}
          </div>

          {/* Fields Grid */}
          <div className="p-6 max-h-[560px] overflow-y-auto">
            {visibleFields.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                {filledOnly
                  ? `No filled fields on Page ${selectedPage}${
                      search.trim() ? ` matching "${search.trim()}"` : ""
                    }. Switch to "All Fields" to enter values manually.`
                  : "No fields match your search."}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-5 gap-y-3.5">
                {visibleFields.map((f) => {
                  const val = values[f.name] || "";
                  return (
                    <div key={f.name} className="space-y-1">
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
                          <span>{val === "true" ? "Checked" : "Unchecked"}</span>
                        </label>
                      ) : (f.kind === "dropdown" || f.kind === "radio") &&
                        f.options &&
                        f.options.length > 0 ? (
                        <select
                          value={val}
                          onChange={(e) =>
                            onChangeField(f.name, e.target.value)
                          }
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-blue-500"
                        >
                          <option value="">— Select —</option>
                          {f.options.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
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
    </div>
  );
}
