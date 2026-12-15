import { useState } from "react";
import { X, Paperclip } from "lucide-react";
import { api } from "../api";
import type { Credential, PsvLog, PsvStatus } from "../types";
import { PSV_PORTALS, todayYmd } from "../utils/dates";

interface LogPsvModalProps {
  providerId: number;
  credentials: Credential[];
  defaultVerifiedBy: string;
  initialSourceName?: string;
  initialCredentialId?: number | null;
  onClose: () => void;
  onSaved: (log: PsvLog) => void;
}

export function LogPsvModal({
  providerId,
  credentials,
  defaultVerifiedBy,
  initialSourceName,
  initialCredentialId,
  onClose,
  onSaved,
}: LogPsvModalProps) {
  const matchedPortal = PSV_PORTALS.find((p) => p.sourceName === initialSourceName);
  const [sourceName, setSourceName] = useState(initialSourceName || "TMB");
  const [sourceUrl, setSourceUrl] = useState(
    matchedPortal?.url || PSV_PORTALS[0].url
  );
  const [credentialId, setCredentialId] = useState<string>(
    initialCredentialId ? String(initialCredentialId) : ""
  );
  const [verifiedBy, setVerifiedBy] = useState(
    defaultVerifiedBy || "Credentialing Coordinator"
  );
  const [verifiedDate, setVerifiedDate] = useState(todayYmd());
  const [verificationStatus, setVerificationStatus] =
    useState<PsvStatus>("Clear");
  const [evidencePath, setEvidencePath] = useState<string>("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const handleSourceChange = (name: string) => {
    setSourceName(name);
    const p = PSV_PORTALS.find((x) => x.sourceName === name);
    if (p) setSourceUrl(p.url);
  };

  const handlePickEvidence = async () => {
    const picked = await api.pickFile("Select PSV Evidence Printout (PDF / Image)", [
      { name: "Documents", extensions: ["pdf", "png", "jpg", "jpeg"] },
    ]);
    if (picked) setEvidencePath(picked);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSaving(true);
    try {
      const log = await api.logPsvCheck({
        provider_id: providerId,
        credential_id: credentialId ? Number(credentialId) : null,
        source_name: sourceName,
        source_url: sourceUrl,
        verified_by: verifiedBy,
        verified_date: verifiedDate,
        verification_status: verificationStatus,
        evidence_source_path: evidencePath || null,
        notes,
      });
      onSaved(log);
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-xl w-full max-w-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">
              Log Primary Source Verification (PSV)
            </h2>
            <p className="text-xs text-slate-500">
              Records audit trail and files evidence printout into provider Active folder.
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 text-xs rounded-lg bg-red-50 text-red-700 border border-red-200">
              {error}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Verification Source *
              </label>
              <select
                value={sourceName}
                onChange={(e) => handleSourceChange(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg"
              >
                {PSV_PORTALS.map((p) => (
                  <option key={p.sourceName} value={p.sourceName}>
                    {p.sourceName}
                  </option>
                ))}
                <option value="Other">Other Source</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Result Status *
              </label>
              <select
                value={verificationStatus}
                onChange={(e) =>
                  setVerificationStatus(e.target.value as PsvStatus)
                }
                className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg"
              >
                <option value="Clear">Clear (Verified)</option>
                <option value="Pending">Pending</option>
                <option value="Flagged">Flagged (Needs Review)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Linked Credential (Optional)
            </label>
            <select
              value={credentialId}
              onChange={(e) => setCredentialId(e.target.value)}
              className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg"
            >
              <option value="">— None / General Provider Check —</option>
              {credentials
                .filter((c) => c.status === "Active")
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label} {c.license_number ? `(#${c.license_number})` : ""}
                  </option>
                ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Verified By *
              </label>
              <input
                type="text"
                required
                value={verifiedBy}
                onChange={(e) => setVerifiedBy(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Verified Date *
              </label>
              <input
                type="date"
                required
                value={verifiedDate}
                onChange={(e) => setVerifiedDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Attach Verification Printout (PDF)
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePickEvidence}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-[#E2E8F0] rounded-lg hover:bg-slate-100 cursor-pointer"
              >
                <Paperclip className="w-3.5 h-3.5" />
                Choose PDF File
              </button>
              <span className="text-xs text-slate-500 truncate flex-1">
                {evidencePath ? evidencePath.split(/[\\/]/).pop() : "No file selected"}
              </span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Notes
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g., Active license in good standing, no disciplinary actions."
              className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
            />
          </div>

          <div className="pt-3 border-t border-[#E2E8F0] flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
            >
              {saving ? "Saving..." : "Log Verification"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
