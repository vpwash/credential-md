import { useState } from "react";
import {
  X,
  Upload,
  Plus,
  Trash2,
  CheckCircle2,
  FolderX,
  FileCheck,
} from "lucide-react";
import { api } from "../api";
import type { ProviderDetail, UpdatedCredPayload } from "../types";
import { formatProviderFullName } from "../utils/dates";

interface ReturnFromBoldSignModalProps {
  detail: ProviderDetail;
  onClose: () => void;
  onCompleted: () => void;
}

interface AttachmentRow {
  localId: number;
  credentialId: number;
  sourceFilePath: string;
  newExpirationDate: string;
}

export function ReturnFromBoldSignModal({
  detail,
  onClose,
  onCompleted,
}: ReturnFromBoldSignModalProps) {
  const { provider, credentials, signing_cycles } = detail;
  const activeCreds = credentials.filter(
    (c) => c.status === "Active" && c.category !== "SIGNED_PACKET"
  );
  const openCycle = signing_cycles.find((s) => s.status !== "Completed") || null;

  const [signedPdfPath, setSignedPdfPath] = useState("");
  const [rows, setRows] = useState<AttachmentRow[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [stagingCleared, setStagingCleared] = useState(false);
  const [error, setError] = useState("");

  const handlePickSignedPdf = async () => {
    const picked = await api.pickFile("Select Final Sealed Signed Packet PDF", [
      { name: "PDF Documents", extensions: ["pdf"] },
    ]);
    if (picked) setSignedPdfPath(picked);
  };

  const handleAddAttachment = async () => {
    const picked = await api.pickFile("Select Returned Certificate / Attachment", [
      { name: "Documents", extensions: ["pdf", "png", "jpg", "jpeg"] },
    ]);
    if (!picked) return;
    setRows((prev) => [
      ...prev,
      {
        localId: Date.now() + Math.random(),
        credentialId: activeCreds[0]?.id || 0,
        sourceFilePath: picked,
        newExpirationDate: "",
      },
    ]);
  };

  const updateRow = (localId: number, patch: Partial<AttachmentRow>) => {
    setRows((prev) =>
      prev.map((r) => (r.localId === localId ? { ...r, ...patch } : r))
    );
  };

  const removeRow = (localId: number) => {
    setRows((prev) => prev.filter((r) => r.localId !== localId));
  };

  const handleComplete = async () => {
    setError("");
    if (!signedPdfPath && rows.length === 0) {
      setError("Please select the signed packet PDF or at least one returned credential.");
      return;
    }
    setSubmitting(true);
    try {
      const payload: UpdatedCredPayload[] = rows
        .filter((r) => r.credentialId > 0)
        .map((r) => ({
          credential_id: r.credentialId,
          new_expiration_date: r.newExpirationDate || null,
          source_file_path: r.sourceFilePath || null,
        }));

      await api.completeSigningCycle(
        provider.id,
        openCycle?.id ?? null,
        signedPdfPath,
        payload
      );
      setCompleted(true);
      onCompleted();
    } catch (err) {
      setError(String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleClearStaging = async () => {
    try {
      await api.clearProviderStaging(provider.last_name);
      setStagingCleared(true);
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-[#0F172A]">
              Complete Returned BoldSign Packet
            </h2>
            <p className="text-xs text-slate-500">
              {formatProviderFullName(provider)} — Files signed packet, archives prior certs, advances reappointment +3 years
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

          {completed ? (
            <div className="p-6 rounded-xl bg-emerald-50 border border-emerald-200 text-center space-y-3">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
              <h3 className="text-base font-semibold text-emerald-900">
                Credentialing Cycle Completed!
              </h3>
              <p className="text-xs text-emerald-800 max-w-md mx-auto">
                The sealed packet and updated certificates have been filed into{" "}
                <span className="font-mono font-semibold">
                  Providers/{provider.folder_name}/Active/
                </span>
                , prior versions were archived safely, and the next reappointment due date has been advanced by 3 years.
              </p>
              <div className="pt-2 flex items-center justify-center gap-3">
                {!stagingCleared ? (
                  <button
                    onClick={handleClearStaging}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 cursor-pointer"
                  >
                    <FolderX className="w-4 h-4" />
                    Clear {provider.last_name} Staging Folder
                  </button>
                ) : (
                  <span className="text-xs font-medium text-emerald-700">
                    Staging folder cleared.
                  </span>
                )}
                <button
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Step 1: Final Signed Packet PDF */}
              <div className="p-4 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]">
                <div className="text-xs font-semibold uppercase tracking-wider text-slate-600 mb-2">
                  Step 1: Final Sealed Signed Packet PDF
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handlePickSignedPdf}
                    className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-white border border-blue-300 rounded-lg hover:bg-blue-50 cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    Select Signed Packet PDF
                  </button>
                  {signedPdfPath ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 truncate">
                      <FileCheck className="w-4 h-4 shrink-0" />
                      {signedPdfPath.split(/[\\/]/).pop()}
                    </span>
                  ) : (
                    <span className="text-xs text-slate-400">
                      Auto-files into Active\ and archives previous packet
                    </span>
                  )}
                </div>
              </div>

              {/* Step 2: Returned Attachments */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                    Step 2: Returned Attachments & Updated Expiration Dates
                  </span>
                  <button
                    type="button"
                    onClick={handleAddAttachment}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Returned Attachment
                  </button>
                </div>

                {rows.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400 border border-dashed border-slate-300 rounded-lg">
                    Click &quot;Add Returned Attachment&quot; for each new certificate downloaded from BoldSign (e.g., ACLS card, BLS card, Malpractice COI).
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {rows.map((r) => (
                      <div
                        key={r.localId}
                        className="p-3 rounded-lg border border-[#E2E8F0] bg-white grid grid-cols-12 gap-2.5 items-center"
                      >
                        <div className="col-span-4 truncate text-xs font-medium text-slate-700">
                          {r.sourceFilePath.split(/[\\/]/).pop()}
                        </div>
                        <div className="col-span-4">
                          <select
                            value={r.credentialId}
                            onChange={(e) =>
                              updateRow(r.localId, {
                                credentialId: Number(e.target.value),
                              })
                            }
                            className="w-full px-2 py-1.5 text-xs bg-white border border-[#E2E8F0] rounded-md"
                          >
                            {activeCreds.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="col-span-3">
                          <input
                            type="date"
                            value={r.newExpirationDate}
                            onChange={(e) =>
                              updateRow(r.localId, {
                                newExpirationDate: e.target.value,
                              })
                            }
                            title="New Expiration Date"
                            className="w-full px-2 py-1.5 text-xs border border-[#E2E8F0] rounded-md"
                          />
                        </div>
                        <div className="col-span-1 flex justify-end">
                          <button
                            type="button"
                            onClick={() => removeRow(r.localId)}
                            className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {!completed && (
          <div className="px-6 py-4 border-t border-[#E2E8F0] bg-slate-50 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleComplete}
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {submitting ? "Completing Cycle..." : "Complete Cycle (+3 Years)"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
