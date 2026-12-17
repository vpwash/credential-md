import { useEffect, useMemo, useState } from "react";
<<<<<<< HEAD
import { Download, Loader2, X } from "lucide-react";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
=======
>>>>>>> b4849987977615cf349433eb2d2f0126898b218d
import { api } from "./api";
import type {
  AppInfo,
  NavSection,
  ProviderWithCredentials,
  SettingsMap,
  TemplateRecord,
} from "./types";
import { getCredentialSeverity, todayYmd } from "./utils/dates";
import { buildStarterTemplates } from "./utils/docxEngine";
import { Sidebar } from "./components/Sidebar";
import { TopHeader } from "./components/TopHeader";
import { AddProviderModal } from "./components/AddProviderModal";
import { DashboardPage } from "./pages/DashboardPage";
import { ProvidersPage } from "./pages/ProvidersPage";
import { ProviderDetailPage } from "./pages/ProviderDetailPage";
import { ExpirationsPage } from "./pages/ExpirationsPage";
import { TemplatesPage } from "./pages/TemplatesPage";
import { SettingsPage } from "./pages/SettingsPage";

export function App() {
  const [activeNav, setActiveNav] = useState<NavSection>("dashboard");
  const [selectedProviderId, setSelectedProviderId] = useState<number | null>(
    null
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [showAddProvider, setShowAddProvider] = useState(false);

  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [settings, setSettings] = useState<SettingsMap>({});
  const [providers, setProviders] = useState<ProviderWithCredentials[]>([]);
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [toast, setToast] = useState<string | null>(null);
<<<<<<< HEAD
  const [bannerUpdate, setBannerUpdate] = useState<Update | null>(null);
  const [installingBannerUpdate, setInstallingBannerUpdate] = useState(false);
=======
>>>>>>> b4849987977615cf349433eb2d2f0126898b218d

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 4200);
  };

  const refreshAll = async () => {
    const [info, sets, provs, tpls] = await Promise.all([
      api.getAppInfo(),
      api.getSettings(),
      api.listProviders(),
      api.listTemplates(),
    ]);
    setAppInfo(info);
    setSettings(sets);
    setProviders(provs);
    setTemplates(tpls);
    return tpls;
  };

<<<<<<< HEAD
  // Initial load + seed bundled starter .docx templates and blank lhl234.pdf on first run
=======
  // Initial load + seed bundled starter .docx templates on first run
>>>>>>> b4849987977615cf349433eb2d2f0126898b218d
  useEffect(() => {
    (async () => {
      try {
        const existingTemplates = await refreshAll();
        if (existingTemplates.length === 0) {
          const starters = await buildStarterTemplates();
          for (const st of starters) {
            // Write copy to System/ as backup reference AND to active folder
            await api.writeTemplateBytes(
              `System/${st.file_path.split("/").pop()}`,
              st.bytes
            );
            await api.writeTemplateBytes(st.file_path, st.bytes);
            await api.saveTemplateRecord({
              name: st.name,
              provider_type: st.provider_type,
              cycle_type: st.cycle_type,
              file_path: st.file_path,
              sort_order: st.sort_order,
              is_active: true,
            });
          }
          const updatedTpls = await api.listTemplates();
          setTemplates(updatedTpls);
        }
<<<<<<< HEAD

        // Auto-seed official blank fillable Form LHL234 (TSCA) into Templates/TSCA/lhl234.pdf
        const blankTsca = await api.getBlankTscaPdfStatus();
        if (!blankTsca) {
          try {
            const resp = await fetch("/lhl234.pdf");
            if (resp.ok) {
              const buf = new Uint8Array(await resp.arrayBuffer());
              await api.writeTemplateBytes("TSCA/lhl234.pdf", buf);
            }
          } catch {
            // Non-fatal: user can also manually import lhl234.pdf on Templates page
          }
        }
        // Silent background check for newer GitHub release (non-blocking)
        check()
          .then((u) => {
            if (u) setBannerUpdate(u);
          })
          .catch(() => {
            // Ignore offline / dev / no-release-yet errors on startup
          });
=======
>>>>>>> b4849987977615cf349433eb2d2f0126898b218d
      } catch (err) {
        notify(`Startup error: ${String(err)}`);
      }
    })();
  }, []);

  const alertCount = useMemo(() => {
    const warningDays = Number(settings.alert_days_warning || 90);
    const urgentDays = Number(settings.alert_days_urgent || 30);
    let count = 0;
    for (const pwc of providers) {
      if (pwc.provider.status === "Inactive") continue;
      for (const c of pwc.credentials) {
        if (c.category === "SIGNED_PACKET") continue;
        const { severity } = getCredentialSeverity(c, warningDays, urgentDays);
        if (
          severity === "expired" ||
          severity === "missing" ||
          severity === "urgent" ||
          severity === "warning"
        ) {
          count++;
        }
      }
    }
    return count;
  }, [providers, settings]);

  const handleSelectNav = (nav: NavSection) => {
    setActiveNav(nav);
    setSelectedProviderId(null);
  };

  const handleOpenProvider = (id: number) => {
    setSelectedProviderId(id);
    setActiveNav("providers");
  };

  const handleExportCsv = async () => {
    const dest = await api.pickSavePath(
      "Export Master Provider Roster CSV",
      `CredTrack_Master_Roster_${todayYmd()}.csv`,
      [{ name: "CSV Spreadsheet", extensions: ["csv"] }]
    );
    if (!dest) return;
    try {
      await api.exportMasterRosterCsv(dest);
      notify(`Master Roster CSV exported successfully`);
    } catch (err) {
      notify(`CSV export failed: ${String(err)}`);
    }
  };

  return (
    <div className="min-h-screen flex bg-[#F8FAFC] text-[#0F172A]">
      <Sidebar
        activeNav={activeNav}
        onSelectNav={handleSelectNav}
        alertCount={alertCount}
        rootDir={appInfo?.root_dir || ""}
        onOpenRootFolder={() => api.openFolderInExplorer("")}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <TopHeader
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onAddProvider={() => setShowAddProvider(true)}
          onExportCsv={handleExportCsv}
        />

        <main className="flex-1 p-6 max-w-[1440px] w-full mx-auto">
<<<<<<< HEAD
          {bannerUpdate && (
            <div className="mb-4 px-4 py-2.5 rounded-xl bg-blue-50 border border-blue-200 flex flex-wrap items-center justify-between gap-3 text-xs text-blue-900">
              <div className="flex items-center gap-2">
                <Download className="w-4 h-4 text-blue-700 shrink-0" />
                <span>
                  A new version of CredTrack (
                  <strong>v{bannerUpdate.version}</strong>) is available from
                  GitHub.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={installingBannerUpdate}
                  onClick={async () => {
                    setInstallingBannerUpdate(true);
                    try {
                      await bannerUpdate.downloadAndInstall();
                      await relaunch();
                    } catch (err) {
                      setInstallingBannerUpdate(false);
                      notify(`Update failed: ${String(err)}`);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                >
                  {installingBannerUpdate ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  {installingBannerUpdate ? "Installing..." : "Update & Restart"}
                </button>
                <button
                  type="button"
                  onClick={() => setBannerUpdate(null)}
                  disabled={installingBannerUpdate}
                  className="p-1 text-blue-700 hover:bg-blue-100 rounded-md cursor-pointer"
                  title="Dismiss"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
=======
>>>>>>> b4849987977615cf349433eb2d2f0126898b218d
          {selectedProviderId !== null ? (
            <ProviderDetailPage
              providerId={selectedProviderId}
              settings={settings}
              templates={templates}
              onBack={() => setSelectedProviderId(null)}
              onDataChanged={refreshAll}
              onNotify={notify}
            />
          ) : activeNav === "dashboard" ? (
            <DashboardPage
              providers={providers}
              settings={settings}
              searchQuery={searchQuery}
              onSelectProvider={handleOpenProvider}
              onNotify={notify}
            />
          ) : activeNav === "providers" ? (
            <ProvidersPage
              providers={providers}
              settings={settings}
              searchQuery={searchQuery}
              onSelectProvider={handleOpenProvider}
<<<<<<< HEAD
              onDataChanged={refreshAll}
              onNotify={notify}
=======
>>>>>>> b4849987977615cf349433eb2d2f0126898b218d
            />
          ) : activeNav === "expirations" ? (
            <ExpirationsPage
              providers={providers}
              settings={settings}
              searchQuery={searchQuery}
              onSelectProvider={handleOpenProvider}
              onNotify={notify}
            />
          ) : activeNav === "templates" ? (
            <TemplatesPage
              templates={templates}
              onRefresh={refreshAll}
              onNotify={notify}
            />
          ) : (
            <SettingsPage
              settings={settings}
              appInfo={appInfo}
              onSaved={setSettings}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {showAddProvider && (
        <AddProviderModal
          onClose={() => setShowAddProvider(false)}
          onSaved={async (p) => {
            setShowAddProvider(false);
            await refreshAll();
            handleOpenProvider(p.id);
            notify(`Created provider ${p.first_name} ${p.last_name}`);
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 bg-[#0F172A] text-white text-xs font-medium px-4 py-3 rounded-lg shadow-lg border border-slate-700 max-w-md">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
