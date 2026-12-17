import { useEffect, useState } from "react";
import {
  FileText,
  Upload,
  ExternalLink,
  Trash2,
  Copy,
  Check,
  FolderOpen,
  FileCheck2,
} from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { api } from "../api";
import type { FileEntry, TemplateRecord } from "../types";
import { inspectTscaPdf, type TscaPdfInfo } from "../utils/tscaPdf";

interface TemplatesPageProps {
  templates: TemplateRecord[];
  onRefresh: () => void;
  onNotify: (msg: string) => void;
}

const DATA_PLACEHOLDERS = [
  { group: "Provider Core", tags: ["[[full_name]]", "[[first_name]]", "[[middle_name]]", "[[last_name]]", "[[provider_type]]", "[[email]]", "[[phone]]", "[[npi]]"] },
  { group: "Credentials", tags: ["[[tmb_license_number]]", "[[tmb_license_exp]]", "[[bon_license_number]]", "[[bon_license_exp]]", "[[dea_number]]", "[[dea_exp]]", "[[board_cert_number]]", "[[board_cert_exp]]", "[[acls_exp]]", "[[bls_exp]]", "[[malpractice_carrier]]", "[[malpractice_limits]]", "[[malpractice_exp]]"] },
  { group: "Facility & Signers", tags: ["[[facility_name]]", "[[facility_address]]", "[[medical_director_name]]", "[[coo_name]]", "[[cycle_type]]", "[[today_date]]", "[[reappointment_due_date]]"] },
  { group: "TSCA Fields", tags: ["[[tsca_dob]]", "[[tsca_ssn_last4]]", "[[tsca_home_address]]", "[[tsca_med_school]]", "[[tsca_residency]]", "[[tsca_grad_year]]", "[[tsca_specialty]]", "[[tsca_caqh_id]]"] },
  { group: "Dynamic Missing Certs Loop", tags: ["[[#requested_attachments]]", "[[label]] (Status: [[status_note]])", "[[/requested_attachments]]"] },
];

const BOLDSIGN_TAGS = [
  { role: "Signer 1 (Provider)", tags: ["{{sign|1|*}}", "{{date|1|*}}", "{{init|1|*}}", "{{text|1|}}"] },
  { role: "Signer 2 (Medical Director)", tags: ["{{sign|2|*}}", "{{date|2|*}}"] },
  { role: "Signer 3 (COO)", tags: ["{{sign|3|*}}", "{{date|3|*}}"] },
];

export function TemplatesPage({
  templates,
  onRefresh,
  onNotify,
}: TemplatesPageProps) {
  const [copiedTag, setCopiedTag] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [importName, setImportName] = useState("");
  const [importType, setImportType] = useState<"ALL" | "MD" | "CRNA">("MD");
  const [importCycle, setImportCycle] = useState<"BOTH" | "INITIAL" | "RECREDENTIALING">("BOTH");
  const [importOrder, setImportOrder] = useState(20);
  const [importFile, setImportFile] = useState("");
  const [blankTsca, setBlankTsca] = useState<FileEntry | null>(null);
  const [blankTscaInfo, setBlankTscaInfo] = useState<TscaPdfInfo | null>(null);

  const loadBlankTsca = async () => {
    try {
      const entry = await api.getBlankTscaPdfStatus();
      setBlankTsca(entry);
      if (entry) {
        const bytes = await api.readFileBytes(entry.relative_path);
        setBlankTscaInfo(await inspectTscaPdf(bytes));
      } else {
        setBlankTscaInfo(null);
      }
    } catch {
      setBlankTsca(null);
      setBlankTscaInfo(null);
    }
  };

  useEffect(() => {
    loadBlankTsca();
  }, []);

  const handleImportBlankTsca = async () => {
    const picked = await api.pickFile(
      "Import Official Blank Fillable TSCA PDF (lhl234.pdf)",
      [{ name: "PDF Documents", extensions: ["pdf"] }]
    );
    if (!picked) return;
    try {
      await api.importBlankTscaPdf(picked);
      await loadBlankTsca();
      onNotify("Imported blank fillable lhl234.pdf into Templates\\TSCA\\");
    } catch (err) {
      onNotify(`Failed importing blank TSCA PDF: ${String(err)}`);
    }
  };

  const handleCopyTag = async (tag: string) => {
    await writeText(tag);
    setCopiedTag(tag);
    setTimeout(() => setCopiedTag(null), 1400);
  };

  const handlePickDocx = async () => {
    const picked = await api.pickFile("Select Word (.docx) Template", [
      { name: "Word Documents", extensions: ["docx"] },
    ]);
    if (picked) {
      setImportFile(picked);
      if (!importName) {
        const base = picked.split(/[\\/]/).pop()?.replace(/\.docx$/i, "") || "";
        setImportName(base.replace(/_/g, " "));
      }
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importFile || !importName.trim()) return;
    try {
      await api.importTemplateFile(
        importFile,
        importName.trim(),
        importType,
        importCycle,
        importOrder
      );
      setShowImport(false);
      setImportName("");
      setImportFile("");
      onRefresh();
      onNotify("Template imported into Templates\\");
    } catch (err) {
      onNotify(`Import failed: ${String(err)}`);
    }
  };

  const handleToggleActive = async (tpl: TemplateRecord) => {
    await api.saveTemplateRecord({
      ...tpl,
      is_active: !tpl.is_active,
    });
    onRefresh();
  };

  const handleChangeOrder = async (tpl: TemplateRecord, newOrder: number) => {
    await api.saveTemplateRecord({
      ...tpl,
      sort_order: newOrder,
    });
    onRefresh();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">
            Template Manager (Hybrid .docx + Fillable PDF)
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Manage MD/CRNA Word templates (<code className="font-mono">[[...]]</code> delimiters preserve BoldSign <code className="font-mono">{"{{sign|1|*}}"}</code> tags) and the official blank fillable <code className="font-mono">lhl234.pdf</code> TSCA form.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => api.openFolderInExplorer("Templates")}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <FolderOpen className="w-4 h-4 text-slate-500" />
            Open Templates Folder
          </button>
          <button
            onClick={() => setShowImport(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
          >
            <Upload className="w-4 h-4" />
            Import .docx Template
          </button>
        </div>
      </div>

      {/* Official Blank Fillable TSCA PDF (Form LHL234) for Initial Credentialing */}
      <div className="bg-white rounded-xl border border-[#E2E8F0] p-5 shadow-2xs flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
              blankTsca
                ? "bg-emerald-50 text-emerald-700"
                : "bg-amber-50 text-amber-700"
            }`}
          >
            <FileCheck2 className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Blank Official TSCA Form (Templates\TSCA\lhl234.pdf)
              </h2>
              {blankTsca ? (
                <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Ready for Initial &amp; Recredentialing
                </span>
              ) : (
                <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                  Not Uploaded Yet
                </span>
              )}
            </div>
            {blankTsca ? (
              <div className="mt-1 text-xs text-slate-600 flex flex-wrap items-center gap-x-4 gap-y-0.5">
                <span className="font-mono text-[11px] text-slate-500">
                  {blankTsca.relative_path}
                </span>
                {blankTscaInfo && (
                  <span>
                    <strong>{blankTscaInfo.pageCount}</strong> pages ·{" "}
                    <strong>{blankTscaInfo.fieldCount}</strong> fillable AcroForm fields
                  </span>
                )}
                <span>Updated: {blankTsca.modified_at}</span>
              </div>
            ) : (
              <p className="mt-1 text-xs text-slate-500">
                Import the official blank fillable Texas Form LHL234 PDF here. Used for Initial packets (full form as{" "}
                <code className="font-mono">03_TSCA_Initial_Application.pdf</code>) and Recredentialing packets (blank pages 8–12 auto-extracted as{" "}
                <code className="font-mono">03_TSCA_Recred_Pages_8_12.pdf</code>).
              </p>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {blankTsca && (
            <button
              onClick={() => api.openFileWithDefaultApp(blankTsca.relative_path)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open PDF
            </button>
          )}
          <button
            onClick={handleImportBlankTsca}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            {blankTsca ? "Replace lhl234.pdf" : "Import Blank lhl234.pdf"}
          </button>
        </div>
      </div>

      {/* Templates Table */}
      <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs overflow-hidden">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <th className="py-3 px-4">Order</th>
              <th className="py-3 px-4">Template Name</th>
              <th className="py-3 px-4">Provider Type</th>
              <th className="py-3 px-4">Cycle</th>
              <th className="py-3 px-4">File Path</th>
              <th className="py-3 px-4">Active</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8F0] text-sm">
            {templates.map((tpl) => (
              <tr key={tpl.id} className="hover:bg-slate-50">
                <td className="py-3 px-4 w-20">
                  <input
                    type="number"
                    value={tpl.sort_order}
                    onChange={(e) =>
                      handleChangeOrder(tpl, Number(e.target.value) || 10)
                    }
                    className="w-16 px-2 py-1 text-xs border border-[#E2E8F0] rounded-md"
                  />
                </td>
                <td className="py-3 px-4 font-semibold text-slate-800 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                  {tpl.name}
                </td>
                <td className="py-3 px-4">
                  <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-700">
                    {tpl.provider_type}
                  </span>
                </td>
                <td className="py-3 px-4 text-xs text-slate-600">
                  {tpl.cycle_type}
                </td>
                <td className="py-3 px-4 font-mono text-xs text-slate-500">
                  Templates/{tpl.file_path}
                </td>
                <td className="py-3 px-4">
                  <button
                    onClick={() => handleToggleActive(tpl)}
                    className={`px-2.5 py-1 rounded-full text-xs font-semibold cursor-pointer ${
                      tpl.is_active
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                        : "bg-slate-100 text-slate-500 border border-slate-200"
                    }`}
                  >
                    {tpl.is_active ? "Active" : "Disabled"}
                  </button>
                </td>
                <td className="py-3 px-4 text-right">
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      onClick={() =>
                        api.openFileWithDefaultApp(`Templates/${tpl.file_path}`)
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Edit in Word
                    </button>
                    <button
                      onClick={async () => {
                        await api.deleteTemplateRecord(tpl.id);
                        onRefresh();
                      }}
                      className="p-1.5 text-slate-400 hover:text-red-600 rounded-md cursor-pointer"
                      title="Remove Template Record"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Copyable Placeholder Cheat Sheet */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white rounded-xl border border-[#E2E8F0] p-5 shadow-2xs space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              CredTrack Data Placeholders (<code className="font-mono">[[...]]</code>) — Click to Copy
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Paste these anywhere in your Word templates. CredTrack fills them automatically when generating a signing packet.
            </p>
          </div>
          <div className="space-y-3">
            {DATA_PLACEHOLDERS.map((sec) => (
              <div key={sec.group}>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                  {sec.group}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {sec.tags.map((tag) => (
                    <button
                      key={tag}
                      onClick={() => handleCopyTag(tag)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-mono bg-[#F8FAFC] hover:bg-blue-50 text-slate-700 hover:text-blue-800 border border-[#E2E8F0] rounded-md cursor-pointer"
                    >
                      {copiedTag === tag ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3 text-slate-400" />
                      )}
                      {tag}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E2E8F0] p-5 shadow-2xs space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">
              BoldSign Text Tags (<code className="font-mono">{"{{...}}"}</code>)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Format these in <strong>white font</strong> in Word so they stay invisible until BoldSign converts them to signature fields.
            </p>
          </div>
          <div className="space-y-3">
            {BOLDSIGN_TAGS.map((sec) => (
              <div key={sec.role}>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                  {sec.role}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {sec.tags.map((tag) => (
                    <button
                      key={tag}
                      onClick={() => handleCopyTag(tag)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-mono bg-indigo-50/70 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 rounded-md cursor-pointer"
                    >
                      {copiedTag === tag ? (
                        <Check className="w-3 h-3 text-emerald-600" />
                      ) : (
                        <Copy className="w-3 h-3 text-indigo-400" />
                      )}
                      {tag}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Import Template Modal */}
      {showImport && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-xl w-full max-w-md p-6">
            <h3 className="text-base font-semibold text-[#0F172A] mb-4">
              Import Word (.docx) Template
            </h3>
            <form onSubmit={handleImportSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Word File (.docx) *
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePickDocx}
                    className="px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg cursor-pointer"
                  >
                    Choose .docx
                  </button>
                  <span className="text-xs text-slate-500 truncate flex-1">
                    {importFile ? importFile.split(/[\\/]/).pop() : "No file selected"}
                  </span>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Display Name *
                </label>
                <input
                  type="text"
                  required
                  value={importName}
                  onChange={(e) => setImportName(e.target.value)}
                  placeholder="e.g., MD Delineation of Privileges"
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Provider
                  </label>
                  <select
                    value={importType}
                    onChange={(e) =>
                      setImportType(e.target.value as "ALL" | "MD" | "CRNA")
                    }
                    className="w-full px-2 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg"
                  >
                    <option value="ALL">ALL</option>
                    <option value="MD">MD / DO</option>
                    <option value="CRNA">CRNA</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Cycle
                  </label>
                  <select
                    value={importCycle}
                    onChange={(e) =>
                      setImportCycle(
                        e.target.value as "BOTH" | "INITIAL" | "RECREDENTIALING"
                      )
                    }
                    className="w-full px-2 py-2 text-xs bg-white border border-[#E2E8F0] rounded-lg"
                  >
                    <option value="BOTH">Both</option>
                    <option value="INITIAL">Initial</option>
                    <option value="RECREDENTIALING">Recred</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Sort Order
                  </label>
                  <input
                    type="number"
                    value={importOrder}
                    onChange={(e) => setImportOrder(Number(e.target.value))}
                    className="w-full px-2 py-2 text-xs border border-[#E2E8F0] rounded-lg"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-[#E2E8F0] flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowImport(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!importFile}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                >
                  Import Template
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
