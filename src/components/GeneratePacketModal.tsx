import { useEffect, useMemo, useState } from "react";
import {
  X,
  FileText,
  CheckCircle2,
  Copy,
  Check,
  ExternalLink,
  FolderOpen,
  Send,
  Loader2,
  AlertTriangle,
  FileCheck2,
} from "lucide-react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { api } from "../api";
import type {
  CycleType,
  FileEntry,
  ProviderDetail,
  RequestedAttachment,
  SettingsMap,
  SigningCycle,
  TemplateRecord,
} from "../types";
import {
  daysUntil,
  formatDateUs,
  formatProviderFullName,
  todayYmd,
} from "../utils/dates";
import {
  buildPlaceholderDictionary,
  generateRequiredUploadsCoverDocx,
  renderDocxTemplate,
} from "../utils/docxEngine";
import {
  extractTscaRecredPages,
  inspectTscaPdf,
  type TscaPdfInfo,
} from "../utils/tscaPdf";

interface GeneratePacketModalProps {
  detail: ProviderDetail;
  settings: SettingsMap;
  templates: TemplateRecord[];
  onClose: () => void;
  onCycleUpdated: () => void;
}

export function GeneratePacketModal({
  detail,
  settings,
  templates,
  onClose,
  onCycleUpdated,
}: GeneratePacketModalProps) {
  const { provider, credentials } = detail;
  const [cycleType, setCycleType] = useState<CycleType>(
    provider.initial_appointment_date ? "RECREDENTIALING" : "INITIAL"
  );

  // Step 1: Scan all active required credentials that are Missing, Expired, or Expiring <= 120 days
  const candidateAttachments = useMemo(() => {
    return credentials
      .filter((c) => c.status === "Active" && c.category !== "SIGNED_PACKET")
      .map((c) => {
        const d = daysUntil(c.expiration_date);
        let status_note = "Current";
        let autoChecked = false;
        if (!c.file_path && !c.expiration_date) {
          status_note = "Missing";
          autoChecked = c.is_required_for_packet;
        } else if (d !== null && d < 0) {
          status_note = `Expired (${formatDateUs(c.expiration_date)})`;
          autoChecked = c.is_required_for_packet;
        } else if (d !== null && d <= 120) {
          status_note = `Expiring in ${d} days (${formatDateUs(c.expiration_date)})`;
          autoChecked = c.is_required_for_packet;
        } else if (!c.file_path) {
          status_note = "Missing PDF copy";
          autoChecked = c.is_required_for_packet;
        } else {
          status_note = c.expiration_date
            ? `Current (Exp ${formatDateUs(c.expiration_date)})`
            : "On File";
        }
        return {
          credential_id: c.id,
          category: c.category,
          label: c.label,
          status_note,
          expiration_date: formatDateUs(c.expiration_date),
          autoChecked,
        };
      });
  }, [credentials]);

  const [selectedCredIds, setSelectedCredIds] = useState<number[]>(() =>
    candidateAttachments.filter((c) => c.autoChecked).map((c) => c.credential_id)
  );

  // Filter matching active templates by provider_type (DO uses MD templates) and cycle_type
  const matchingTemplates = useMemo(() => {
    const pGroup = provider.provider_type === "CRNA" ? "CRNA" : "MD";
    return templates
      .filter((t) => {
        if (!t.is_active) return false;
        const typeMatch = t.provider_type === "ALL" || t.provider_type === pGroup;
        const cycleMatch =
          t.cycle_type === "BOTH" || t.cycle_type === cycleType;
        return typeMatch && cycleMatch;
      })
      .sort((a, b) => a.sort_order - b.sort_order);
  }, [templates, provider.provider_type, cycleType]);

  const [selectedTemplateIds, setSelectedTemplateIds] = useState<number[]>([]);
  useEffect(() => {
    setSelectedTemplateIds(matchingTemplates.map((t) => t.id));
  }, [matchingTemplates]);

  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState("");
  const [stagedFolder, setStagedFolder] = useState<string | null>(null);
  const [stagedFiles, setStagedFiles] = useState<string[]>([]);
  const [createdCycle, setCreatedCycle] = useState<SigningCycle | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [markingSent, setMarkingSent] = useState(false);

  // Hybrid Blank TSCA PDF (Templates/TSCA/lhl234.pdf) pre-flight inspection
  const [blankTscaEntry, setBlankTscaEntry] = useState<FileEntry | null>(null);
  const [blankTscaInfo, setBlankTscaInfo] = useState<TscaPdfInfo | null>(null);
  const [blankTscaError, setBlankTscaError] = useState<string>("");
  const [checkingTsca, setCheckingTsca] = useState(true);

  useEffect(() => {
    let active = true;
    (async () => {
      setCheckingTsca(true);
      setBlankTscaError("");
      try {
        const blank = await api.getBlankTscaPdfStatus();
        if (!active) return;
        setBlankTscaEntry(blank);
        if (blank) {
          const bytes = await api.readFileBytes(blank.relative_path);
          const info = await inspectTscaPdf(bytes);
          if (!active) return;
          setBlankTscaInfo(info);
          if (info.pageCount < 12) {
            setBlankTscaError(
              `Blank TSCA PDF (${blank.relative_path}) has only ${info.pageCount} page(s). At least 12 pages are required to extract blank pages 8–12 for Recredentialing.`
            );
          }
        } else {
          setBlankTscaInfo(null);
          setBlankTscaError(
            "Official blank Form LHL234 PDF (Templates/TSCA/lhl234.pdf) is not imported yet. Go to Templates → Import Blank lhl234.pdf before generating a Recredentialing packet."
          );
        }
      } catch (err) {
        if (active) {
          setBlankTscaInfo(null);
          setBlankTscaError(
            `Unable to read blank TSCA PDF (Templates/TSCA/lhl234.pdf): ${String(err)}`
          );
        }
      } finally {
        if (active) setCheckingTsca(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const recredBlocked = cycleType === "RECREDENTIALING" && Boolean(blankTscaError);

  const selectedAttachments: RequestedAttachment[] = candidateAttachments
    .filter((c) => selectedCredIds.includes(c.credential_id))
    .map(({ autoChecked: _ac, ...rest }) => rest);

  const toggleCred = (id: number) => {
    setSelectedCredIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleTemplate = (id: number) => {
    setSelectedTemplateIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleCopy = async (key: string, text: string) => {
    await writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleGenerate = async () => {
    setError("");
    if (cycleType === "RECREDENTIALING") {
      if (!blankTscaEntry) {
        setError(
          "Cannot generate Recredentialing packet: Blank Form LHL234 (Templates/TSCA/lhl234.pdf) is missing."
        );
        return;
      }
      if (blankTscaError) {
        setError(blankTscaError);
        return;
      }
    }

    setGenerating(true);
    try {
      const subFolder = `${provider.last_name}_${todayYmd()}`;
      const generatedNames: string[] = [];

      // 1. Programmatically generate 01_Required_Uploads_Cover.docx
      const coverBytes = await generateRequiredUploadsCoverDocx(
        provider,
        settings,
        cycleType,
        selectedAttachments
      );
      await api.writeStagingFile(
        subFolder,
        "01_Required_Uploads_Cover.docx",
        coverBytes
      );
      generatedNames.push("01_Required_Uploads_Cover.docx");

      // 2. Render each selected MD/CRNA .docx template with docxtemplater ([[...]] delimiters)
      const dict = buildPlaceholderDictionary(
        provider,
        credentials,
        settings,
        cycleType,
        selectedAttachments
      );

      const chosenTemplates = matchingTemplates.filter((t) =>
        selectedTemplateIds.includes(t.id)
      );

      let seq = 2;
      for (const tpl of chosenTemplates) {
        const tplBytes = await api.readFileBytes(`Templates/${tpl.file_path}`);
        const renderedBytes = renderDocxTemplate(tplBytes, dict);
        const cleanBase = tpl.name
          .replace(/[^a-zA-Z0-9]+/g, "_")
          .replace(/^_|_$/g, "");
        const numPrefix = String(seq).padStart(2, "0");
        const outName = `${numPrefix}_${cleanBase}.docx`;
        await api.writeStagingFile(subFolder, outName, renderedBytes);
        generatedNames.push(outName);
        seq++;
      }

      // 3. Hybrid Blank TSCA Fillable PDF step
      if (cycleType === "RECREDENTIALING" && blankTscaEntry) {
        // Extract ONLY blank pages 8–12 in-place from Templates/TSCA/lhl234.pdf (preserving AcroForm catalog)
        const blankBytes = await api.readFileBytes(blankTscaEntry.relative_path);
        const sliced = await extractTscaRecredPages(blankBytes);
        const tscaFilename = "03_TSCA_Recred_Pages_8_12.pdf";
        await api.writeStagingFile(subFolder, tscaFilename, sliced.bytes);
        generatedNames.push(tscaFilename);
      } else if (cycleType === "INITIAL" && blankTscaEntry) {
        // INITIAL: copy full blank fillable lhl234.pdf from Templates/TSCA/
        const blankBytes = await api.readFileBytes(blankTscaEntry.relative_path);
        const tscaFilename = "03_TSCA_Initial_Application.pdf";
        await api.writeStagingFile(subFolder, tscaFilename, blankBytes);
        generatedNames.push(tscaFilename);
      }

      // 4. Record Staged entry in signing_cycles
      const cycle = await api.createSigningCycle(
        provider.id,
        cycleType,
        JSON.stringify(selectedAttachments)
      );
      setCreatedCycle(cycle);
      setStagedFiles(generatedNames);
      setStagedFolder(`Staging/${subFolder}`);

      // 5. Open Staging folder in Windows Explorer
      await api.openFolderInExplorer(`Staging/${subFolder}`);
      onCycleUpdated();
    } catch (err) {
      setError(`Packet generation failed: ${String(err)}`);
    } finally {
      setGenerating(false);
    }
  };

  const handleMarkSent = async () => {
    if (!createdCycle) return;
    setMarkingSent(true);
    try {
      const updated = await api.updateSigningCycleStatus(
        createdCycle.id,
        "Sent_to_BoldSign"
      );
      setCreatedCycle(updated);
      onCycleUpdated();
    } catch (err) {
      setError(String(err));
    } finally {
      setMarkingSent(false);
    }
  };

  const fullName = formatProviderFullName(provider);
  const docTitle = `${settings.facility_name || "CredTrack"} — ${
    cycleType === "INITIAL" ? "Initial Credentialing" : "Recredentialing"
  } Packet — ${fullName}`;
  const emailMessage =
    selectedAttachments.length > 0
      ? `Hello ${provider.first_name},\n\nPlease complete your ${
          cycleType === "INITIAL" ? "initial credentialing" : "3-year recredentialing"
        } packet for ${settings.facility_name || "our facility"}.\n\nOn Page 1, please attach updated copies of the following items:\n${selectedAttachments
          .map((a) => `• ${a.label} (${a.status_note})`)
          .join("\n")}\n\nThank you,\n${settings.coordinator_name || "Credentialing Team"}`
      : `Hello ${provider.first_name},\n\nPlease review and electronically sign your ${
          cycleType === "INITIAL" ? "initial credentialing" : "3-year recredentialing"
        } packet for ${settings.facility_name || "our facility"}.\n\nThank you,\n${
          settings.coordinator_name || "Credentialing Team"
        }`;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-[#0F172A]">
              {stagedFolder
                ? "BoldSign Handoff Drawer"
                : "Generate Signing Packet (.docx + Fillable PDF)"}
            </h2>
            <p className="text-xs text-slate-500">
              {fullName} — Hybrid pipeline preserves Word {"{{sign|1|*}}"} tags &amp; PDF AcroForm fields
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {error && (
            <div className="p-3 text-xs rounded-lg bg-red-50 text-red-700 border border-red-200">
              {error}
            </div>
          )}

          {!stagedFolder ? (
            <>
              {/* Cycle Type Selector */}
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  1. Select Credentialing Cycle Type
                </label>
                <div className="grid grid-cols-2 gap-3">
                  {(["INITIAL", "RECREDENTIALING"] as CycleType[]).map((ct) => (
                    <button
                      key={ct}
                      type="button"
                      onClick={() => setCycleType(ct)}
                      className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                        cycleType === ct
                          ? "bg-blue-50 border-blue-600 text-blue-900"
                          : "bg-white border-[#E2E8F0] text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <div className="text-sm font-semibold">
                        {ct === "INITIAL"
                          ? "Initial Appointment"
                          : "3-Year Recredentialing"}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {ct === "INITIAL"
                          ? "Word DOP/attestations + blank fillable Form LHL234 PDF"
                          : "Word DOP/attestations + auto-sliced TSCA pages 8–12 PDF"}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Scan Expirables Checklist */}
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  2. Requested Uploads for Page 1 Cover Sheet (Auto-scanned ≤ 120d / Missing)
                </label>
                <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0] max-h-52 overflow-y-auto">
                  {candidateAttachments.map((item) => {
                    const checked = selectedCredIds.includes(item.credential_id);
                    return (
                      <label
                        key={item.credential_id}
                        className="flex items-center justify-between px-3.5 py-2.5 hover:bg-slate-50 cursor-pointer"
                      >
                        <span className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleCred(item.credential_id)}
                            className="rounded border-slate-300 text-blue-700 focus:ring-blue-500"
                          />
                          <span className="text-sm font-medium text-slate-800">
                            {item.label}
                          </span>
                        </span>
                        <span
                          className={`text-xs font-medium ${
                            item.autoChecked ? "text-amber-700" : "text-slate-400"
                          }`}
                        >
                          {item.status_note}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Active .docx Templates */}
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  3. Word (.docx) Templates to Render into Staging
                </label>
                {matchingTemplates.length === 0 ? (
                  <div className="p-4 text-xs text-slate-500 bg-slate-50 rounded-lg border border-dashed border-slate-300">
                    No active templates match {provider.provider_type} / {cycleType}. Add templates in the Templates screen.
                  </div>
                ) : (
                  <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0]">
                    <div className="px-3.5 py-2 bg-slate-50 text-xs text-slate-500 flex items-center gap-2">
                      <FileText className="w-3.5 h-3.5 text-blue-600" />
                      <span className="font-medium text-slate-700">
                        01_Required_Uploads_Cover.docx
                      </span>
                      <span className="ml-auto text-[11px] bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full font-medium">
                        Auto-Generated
                      </span>
                    </div>
                    {matchingTemplates.map((tpl, idx) => {
                      const checked = selectedTemplateIds.includes(tpl.id);
                      return (
                        <label
                          key={tpl.id}
                          className="flex items-center justify-between px-3.5 py-2.5 hover:bg-slate-50 cursor-pointer"
                        >
                          <span className="flex items-center gap-2.5">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleTemplate(tpl.id)}
                              className="rounded border-slate-300 text-blue-700 focus:ring-blue-500"
                            />
                            <span className="text-sm font-medium text-slate-800">
                              {String(idx + 2).padStart(2, "0")}_{tpl.name}
                            </span>
                          </span>
                          <span className="text-xs text-slate-400">
                            Templates/{tpl.file_path}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>
              {/* Hybrid TSCA PDF Status Banner */}
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
                  4. Fillable TSCA PDF Attachment (Form LHL234)
                </label>
                {checkingTsca ? (
                  <div className="p-3 rounded-lg border border-[#E2E8F0] bg-slate-50 text-xs text-slate-500 flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Inspecting TSCA PDF...
                  </div>
                ) : cycleType === "RECREDENTIALING" ? (
                  blankTscaError ? (
                    <div className="p-3.5 rounded-lg border border-red-200 bg-red-50 text-xs text-red-800 flex items-start gap-2.5">
                      <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold text-red-900">
                          Blank Form LHL234 Required for Recredentialing
                        </div>
                        <div className="mt-0.5">{blankTscaError}</div>
                      </div>
                    </div>
                  ) : (
                    <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/70 text-xs text-emerald-900 flex items-start gap-2.5">
                      <FileCheck2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-semibold">
                          03_TSCA_Recred_Pages_8_12.pdf — Blank Pages 8–12 Ready (AcroForm Preserved)
                        </div>
                        <div className="text-emerald-700 mt-0.5">
                          Source: <span className="font-mono">{blankTscaEntry?.relative_path}</span> ({blankTscaInfo?.pageCount} pages, {blankTscaInfo?.fieldCount} fillable fields). Blank pages 8–12 will be extracted in place without flattening.
                        </div>
                      </div>
                    </div>
                  )
                ) : blankTscaEntry ? (
                  <div className="p-3.5 rounded-lg border border-emerald-200 bg-emerald-50/70 text-xs text-emerald-900 flex items-start gap-2.5">
                    <FileCheck2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold">
                        03_TSCA_Initial_Application.pdf — Will Copy Blank Form LHL234
                      </div>
                      <div className="text-emerald-700 mt-0.5">
                        Source: <span className="font-mono">{blankTscaEntry.relative_path}</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900 flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold">
                        Optional: Blank lhl234.pdf Not Found in Templates\TSCA\
                      </div>
                      <div className="text-amber-800 mt-0.5">
                        You can still generate the Word packet now, or import the blank fillable <span className="font-mono">lhl234.pdf</span> in the Templates screen first.
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            /* Assisted BoldSign Handoff Drawer */
            <div className="space-y-4">
              <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <div className="text-sm font-semibold text-emerald-900">
                    {stagedFiles.length} hybrid files (.docx + .pdf) staged and ready for BoldSign!
                  </div>
                  <div className="text-xs text-emerald-700 mt-1">
                    Staged in <span className="font-mono font-semibold">{stagedFolder}</span>:
                  </div>
                  <ul className="mt-1.5 space-y-1">
                    {stagedFiles.map((f) => (
                      <li key={f} className="text-xs font-mono text-emerald-800">
                        • {f}
                      </li>
                    ))}
                  </ul>
                </div>
                <button
                  onClick={() => api.openFolderInExplorer(stagedFolder)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-white border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Open Folder
                </button>
              </div>

              {/* BoldSign Hybrid Handoff Checklist */}
              <div className="p-4 rounded-lg border border-blue-200 bg-blue-50/50 space-y-2">
                <div className="text-xs font-semibold uppercase tracking-wider text-blue-900">
                  BoldSign Handoff Checklist
                </div>
                <ol className="list-decimal list-inside space-y-1.5 text-xs text-slate-700">
                  <li>
                    Drag all staged <strong>.docx</strong> and <strong>.pdf</strong> files together into BoldSign{" "}
                    <strong>Create New Document</strong>.
                  </li>
                  <li>
                    Add <strong>Signer 1 (Provider)</strong>, <strong>Signer 2 (Medical Director)</strong>, and{" "}
                    <strong>Signer 3 (COO)</strong> in sequential order using the copy buttons below.
                  </li>
                  <li>
                    On the Configure Fields screen, click <strong>Convert</strong> (for Word Text Tags) and click{" "}
                    <strong>Create</strong> on the auto-detect banner (for the PDF&apos;s fillable fields on pages 8–12).
                  </li>
                  <li>
                    Drag required <strong>Attachment</strong> fields onto Page 1 and click <strong>Send</strong>.
                  </li>
                </ol>
              </div>

              {/* One-Click Copy Cards for Signers 1, 2, 3 */}
              <div className="space-y-2.5">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Signing Order (One-Click Copy into BoldSign)
                </div>

                {[
                  {
                    key: "s1",
                    role: "Signer 1 — Provider",
                    name: fullName,
                    email: provider.email,
                  },
                  {
                    key: "s2",
                    role: "Signer 2 — Medical Director",
                    name: settings.medical_director_name || "Medical Director",
                    email: settings.medical_director_email || "",
                  },
                  {
                    key: "s3",
                    role: "Signer 3 — COO",
                    name: settings.coo_name || "COO",
                    email: settings.coo_email || "",
                  },
                ].map((signer) => (
                  <div
                    key={signer.key}
                    className="p-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        {signer.role}
                      </div>
                      <div className="text-sm font-medium text-slate-900">
                        {signer.name}{" "}
                        <span className="text-slate-500 font-normal">
                          &lt;{signer.email || "not set"}&gt;
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => handleCopy(`${signer.key}-name`, signer.name)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-[#E2E8F0] rounded-md hover:bg-slate-50 cursor-pointer"
                      >
                        {copiedKey === `${signer.key}-name` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-slate-400" />
                        )}
                        Name
                      </button>
                      <button
                        onClick={() => handleCopy(`${signer.key}-email`, signer.email)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-[#E2E8F0] rounded-md hover:bg-slate-50 cursor-pointer"
                      >
                        {copiedKey === `${signer.key}-email` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-slate-400" />
                        )}
                        Email
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {/* Document Title & Email Message */}
              <div className="grid grid-cols-1 gap-3">
                <div className="p-3 rounded-lg border border-[#E2E8F0]">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-semibold text-slate-600">
                      BoldSign Document Title
                    </span>
                    <button
                      onClick={() => handleCopy("title", docTitle)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                    >
                      {copiedKey === "title" ? "Copied!" : "Copy Title"}
                    </button>
                  </div>
                  <div className="text-xs text-slate-800 font-medium">
                    {docTitle}
                  </div>
                </div>

                <div className="p-3 rounded-lg border border-[#E2E8F0]">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-semibold text-slate-600">
                      BoldSign Message to Signers
                    </span>
                    <button
                      onClick={() => handleCopy("msg", emailMessage)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                    >
                      {copiedKey === "msg" ? "Copied!" : "Copy Message"}
                    </button>
                  </div>
                  <pre className="text-xs text-slate-700 whitespace-pre-wrap font-sans bg-slate-50 p-2 rounded border border-slate-100">
                    {emailMessage}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-[#E2E8F0] bg-slate-50 flex items-center justify-between">
          {!stagedFolder ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleGenerate}
                disabled={generating || checkingTsca || recredBlocked}
                className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
              >
                {generating ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileText className="w-4 h-4" />
                )}
                {generating ? "Generating Hybrid Packet..." : "Generate & Stage Packet"}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() =>
                  api.openExternalUrlAndCopy(
                    "https://app.boldsign.com/document/create/",
                    ""
                  )
                }
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 cursor-pointer"
              >
                <ExternalLink className="w-4 h-4" />
                Open BoldSign (Create New Document)
              </button>

              <div className="flex items-center gap-2">
                {createdCycle?.status === "Sent_to_BoldSign" ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg">
                    <CheckCircle2 className="w-4 h-4" />
                    Marked as Sent to BoldSign
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={handleMarkSent}
                    disabled={markingSent}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    Mark as Sent to BoldSign
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Done
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
