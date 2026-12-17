<<<<<<< HEAD
import { useEffect, useState } from "react";
import {
  Save,
  HardDrive,
  Shield,
  RefreshCw,
  Download,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
=======
import { useState } from "react";
import { Save, HardDrive, Shield } from "lucide-react";
>>>>>>> b4849987977615cf349433eb2d2f0126898b218d
import { api } from "../api";
import type { AppInfo, SettingsMap } from "../types";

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

<<<<<<< HEAD
  // Updater state
  const [appVersion, setAppVersion] = useState<string>("");
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [updateStatus, setUpdateStatus] = useState<
    "idle" | "up-to-date" | "available" | "downloading" | "error"
  >("idle");
  const [updateError, setUpdateError] = useState<string>("");
  const [downloadPct, setDownloadPct] = useState<number>(0);

  useEffect(() => {
    getVersion()
      .then((v) => setAppVersion(v))
      .catch(() => setAppVersion("1.0.0"));
  }, []);

  const handleCheckForUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateError("");
    try {
      const update = await check();
      if (update) {
        setAvailableUpdate(update);
        setUpdateStatus("available");
        onNotify(`Update available: CredTrack v${update.version}`);
      } else {
        setAvailableUpdate(null);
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
    if (!availableUpdate) return;
    setUpdateStatus("downloading");
    setDownloadPct(0);
    setUpdateError("");
    let downloaded = 0;
    let total = 0;
    try {
      await availableUpdate.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength || 0;
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          if (total > 0) {
            setDownloadPct(Math.min(100, Math.round((downloaded / total) * 100)));
          }
        } else if (event.event === "Finished") {
          setDownloadPct(100);
        }
      });
      await relaunch();
    } catch (err) {
      setUpdateStatus("error");
      setUpdateError(`Update installation failed: ${String(err)}`);
    }
  };

=======
>>>>>>> b4849987977615cf349433eb2d2f0126898b218d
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

<<<<<<< HEAD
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
              Checks GitHub Releases (<code className="font-mono">vpwash/credential-md</code>) for newer signed versions.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {availableUpdate && updateStatus === "available" && (
              <button
                type="button"
                onClick={handleInstallUpdate}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Download &amp; Install v{availableUpdate.version}
              </button>
            )}
            <button
              type="button"
              onClick={handleCheckForUpdates}
              disabled={checkingUpdate || updateStatus === "downloading"}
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
            <span>You are running the latest version of CredTrack.</span>
          </div>
        )}

        {updateStatus === "available" && availableUpdate && (
          <div className="text-xs bg-blue-50 border border-blue-200 rounded-lg p-3 space-y-1 text-blue-900">
            <div className="font-semibold">
              New version available: v{availableUpdate.version}
              {availableUpdate.date ? ` (${availableUpdate.date.slice(0, 10)})` : ""}
            </div>
            {availableUpdate.body && (
              <p className="text-blue-800 whitespace-pre-wrap">{availableUpdate.body}</p>
            )}
          </div>
        )}

        {updateStatus === "downloading" && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span className="flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                Downloading and installing update... App will restart automatically.
              </span>
              <span className="font-mono font-semibold">{downloadPct}%</span>
            </div>
            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-600 transition-all duration-200"
                style={{ width: `${downloadPct}%` }}
              />
            </div>
          </div>
        )}

        {updateStatus === "error" && updateError && (
          <div className="flex items-start gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span className="break-all">Could not check for updates: {updateError}</span>
          </div>
        )}
      </div>

=======
>>>>>>> b4849987977615cf349433eb2d2f0126898b218d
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
