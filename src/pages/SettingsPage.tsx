import { useEffect, useState } from "react";
import {
  Save,
  HardDrive,
  Shield,
  RefreshCw,
  Download,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { open as openExternal } from "@tauri-apps/plugin-shell";
import { api } from "../api";
import type { AppInfo, GithubReleaseInfo, SettingsMap } from "../types";
import { formatDateUs } from "../utils/dates";

interface SettingsPageProps {
  settings: SettingsMap;
  appInfo: AppInfo | null;
  onSaved: (updated: SettingsMap) => void;
  onNotify: (msg: string) => void;
}

export function SettingsPage({
  settings,
  appInfo,
  onSaved,
  onNotify,
}: SettingsPageProps) {
  const [form, setForm] = useState<SettingsMap>({ ...settings });
  const [saving, setSaving] = useState(false);

  // Release checker state
  const [appVersion, setAppVersion] = useState<string>("");
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [releaseInfo, setReleaseInfo] = useState<GithubReleaseInfo | null>(null);
  const [updateStatus, setUpdateStatus] = useState<
    "idle" | "up-to-date" | "available" | "error"
  >("idle");
  const [updateError, setUpdateError] = useState<string>("");

  useEffect(() => {
    getVersion()
      .then((v) => setAppVersion(v))
      .catch(() => setAppVersion("1.1.0"));
  }, []);

  const handleCheckForUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateError("");
    try {
      const info = await api.checkGithubRelease();
      setReleaseInfo(info);
      setAppVersion(info.current_version);
      if (info.has_update) {
        setUpdateStatus("available");
        onNotify(`Update available: CredTrack v${info.latest_version}`);
      } else {
        setUpdateStatus("up-to-date");
        onNotify("CredTrack is already up to date.");
      }
    } catch (err) {
      setUpdateStatus("error");
      setUpdateError(String(err));
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (!releaseInfo) return;
    setInstallingUpdate(true);
    setUpdateError("");
    try {
      await api.installPortableUpdate(releaseInfo.download_url);
    } catch (err) {
      setUpdateStatus("error");
      setUpdateError(String(err));
      setInstallingUpdate(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await api.saveSettings(form);
      onSaved(updated);
      onNotify("Settings saved to credentialing.db");
    } catch (err) {
      onNotify(`Failed saving settings: ${String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">
          Facility & Signer Settings
        </h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Global organization details, default BoldSign signers (Medical Director & COO), and expiration alert windows.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-xl border border-[#E2E8F0] p-6 shadow-2xs space-y-6"
      >
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
            Facility Information
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Facility / Organization Name
              </label>
              <input
                type="text"
                value={form.facility_name || ""}
                onChange={(e) =>
                  setForm({ ...form, facility_name: e.target.value })
                }
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Facility Phone
              </label>
              <input
                type="text"
                value={form.facility_phone || ""}
                onChange={(e) =>
                  setForm({ ...form, facility_phone: e.target.value })
                }
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Facility Address
              </label>
              <input
                type="text"
                value={form.facility_address || ""}
                onChange={(e) =>
                  setForm({ ...form, facility_address: e.target.value })
                }
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
          </div>
        </div>

        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
            Default BoldSign Signers & Coordinator
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Signer 2 — Medical Director Name
              </label>
              <input
                type="text"
                value={form.medical_director_name || ""}
                onChange={(e) =>
                  setForm({ ...form, medical_director_name: e.target.value })
                }
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Signer 2 — Medical Director Email
              </label>
              <input
                type="email"
                value={form.medical_director_email || ""}
                onChange={(e) =>
                  setForm({ ...form, medical_director_email: e.target.value })
                }
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Signer 3 — COO Name
              </label>
              <input
                type="text"
                value={form.coo_name || ""}
                onChange={(e) => setForm({ ...form, coo_name: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Signer 3 — COO Email
              </label>
              <input
                type="email"
                value={form.coo_email || ""}
                onChange={(e) =>
                  setForm({ ...form, coo_email: e.target.value })
                }
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Coordinator Name (Default PSV Verifier)
              </label>
              <input
                type="text"
                value={form.coordinator_name || ""}
                onChange={(e) =>
                  setForm({ ...form, coordinator_name: e.target.value })
                }
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Coordinator Email (CC on Reminder Drafts)
              </label>
              <input
                type="email"
                value={form.coordinator_email || ""}
                onChange={(e) =>
                  setForm({ ...form, coordinator_email: e.target.value })
                }
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
          </div>
        </div>

        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
            Expiration Alert Thresholds (Days)
          </h2>
          <div className="grid grid-cols-2 gap-4 max-w-md">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Warning Window (Yellow)
              </label>
              <input
                type="number"
                value={form.alert_days_warning || "90"}
                onChange={(e) =>
                  setForm({ ...form, alert_days_warning: e.target.value })
                }
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Urgent Window (Amber)
              </label>
              <input
                type="number"
                value={form.alert_days_urgent || "30"}
                onChange={(e) =>
                  setForm({ ...form, alert_days_urgent: e.target.value })
                }
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
          </div>
        </div>

        <div className="pt-4 border-t border-[#E2E8F0] flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            {saving ? "Saving..." : "Save Settings"}
          </button>
        </div>
      </form>

      {/* Software Updates (GitHub Releases) */}
      <div className="bg-white rounded-xl border border-[#E2E8F0] p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
              <RefreshCw className="w-4 h-4 text-blue-600" />
              Software Updates
              {appVersion && (
                <span className="px-2 py-0.5 text-[11px] font-mono font-medium rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                  v{appVersion}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Checks GitHub Releases (<code className="font-mono">vpwash/credential-md</code>) for newer portable versions.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {releaseInfo && updateStatus === "available" && (
              <>
                <button
                  type="button"
                  onClick={handleInstallUpdate}
                  disabled={installingUpdate}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                >
                  {installingUpdate ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  {installingUpdate
                    ? "Downloading & Replacing..."
                    : `Install v${releaseInfo.latest_version} & Restart`}
                </button>
                <button
                  type="button"
                  onClick={() => openExternal(releaseInfo.release_url)}
                  disabled={installingUpdate}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Release Page
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleCheckForUpdates}
              disabled={checkingUpdate || installingUpdate}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              {checkingUpdate ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {checkingUpdate ? "Checking..." : "Check for Updates"}
            </button>
          </div>
        </div>

        {updateStatus === "up-to-date" && (
          <div className="flex items-center gap-2 text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              You are running the latest version of CredTrack
              {releaseInfo?.latest_version ? ` (v${releaseInfo.latest_version})` : ""}.
            </span>
          </div>
        )}

        {updateStatus === "available" && releaseInfo && (
          <div className="text-xs bg-blue-50 border border-blue-200 rounded-lg p-3 space-y-1 text-blue-900">
            <div className="font-semibold">
              New version available: {releaseInfo.release_name || `v${releaseInfo.latest_version}`}
              {releaseInfo.published_at ? ` (${formatDateUs(releaseInfo.published_at)})` : ""}
            </div>
            {releaseInfo.release_notes && (
              <p className="text-blue-800 whitespace-pre-wrap">{releaseInfo.release_notes}</p>
            )}
            <p className="text-[11px] text-blue-700 pt-1">
              Clicking <strong>Install &amp; Restart</strong> automatically downloads the new <code className="font-mono">CredTrack.exe</code>, replaces the current executable, and restarts the app.
            </p>
          </div>
        )}

        {updateStatus === "error" && updateError && (
          <div className="flex items-start gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span className="break-all">{updateError}</span>
          </div>
        )}
      </div>

      {/* Portable Architecture Diagnostics */}
      {appInfo && (
        <div className="bg-white rounded-xl border border-[#E2E8F0] p-5 shadow-2xs space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
            <HardDrive className="w-4 h-4 text-blue-600" />
            Portable Runtime & SMB Safety Verification
          </div>
          <div className="grid grid-cols-1 gap-2 text-xs">
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-500">Portable Data Root</span>
              <span className="font-mono text-slate-800">{appInfo.root_dir}</span>
            </div>
            <div className="flex items-center justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-500">SQLite Database (Journal: DELETE, Sync: FULL)</span>
              <span className="font-mono text-slate-800">{appInfo.db_path}</span>
            </div>
            <div className="flex items-center justify-between py-1.5">
              <span className="text-slate-500 flex items-center gap-1">
                <Shield className="w-3.5 h-3.5 text-emerald-600" />
                Isolated WebView2 Cache Directory
              </span>
              <span className="font-mono text-slate-800">
                {appInfo.webview_data_dir}
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
