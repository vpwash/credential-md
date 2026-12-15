import { useMemo, useState } from "react";
import { ChevronRight, FolderOpen } from "lucide-react";
import { api } from "../api";
import type { ProviderWithCredentials, SettingsMap } from "../types";
import { formatProviderFullName, getCredentialSeverity } from "../utils/dates";
import { StatusBadge } from "../components/StatusBadge";

interface ProvidersPageProps {
  providers: ProviderWithCredentials[];
  settings: SettingsMap;
  searchQuery: string;
  onSelectProvider: (id: number) => void;
}

export function ProvidersPage({
  providers,
  settings,
  searchQuery,
  onSelectProvider,
}: ProvidersPageProps) {
  const [typeFilter, setTypeFilter] = useState<"ALL" | "MD" | "DO" | "CRNA">("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "Active" | "Onboarding" | "Inactive">("ALL");

  const warningDays = Number(settings.alert_days_warning || 90);
  const urgentDays = Number(settings.alert_days_urgent || 30);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return providers.filter(({ provider }) => {
      if (typeFilter !== "ALL" && provider.provider_type !== typeFilter) return false;
      if (statusFilter !== "ALL" && provider.status !== statusFilter) return false;
      if (!q) return true;
      return (
        formatProviderFullName(provider).toLowerCase().includes(q) ||
        (provider.npi || "").includes(q) ||
        provider.email.toLowerCase().includes(q)
      );
    });
  }, [providers, typeFilter, statusFilter, searchQuery]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">
            Provider Roster
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {filtered.length} of {providers.length} providers shown
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex bg-white border border-[#E2E8F0] rounded-lg p-0.5 text-xs font-medium">
            {(["ALL", "MD", "DO", "CRNA"] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTypeFilter(t)}
                className={`px-3 py-1.5 rounded-md cursor-pointer ${
                  typeFilter === t
                    ? "bg-blue-700 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(
                e.target.value as "ALL" | "Active" | "Onboarding" | "Inactive"
              )
            }
            className="px-3 py-1.5 text-xs font-medium bg-white border border-[#E2E8F0] rounded-lg text-slate-700"
          >
            <option value="ALL">All Statuses</option>
            <option value="Active">Active</option>
            <option value="Onboarding">Onboarding</option>
            <option value="Inactive">Inactive</option>
          </select>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            No providers match the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Provider</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">NPI</th>
                  <th className="py-3 px-4">Next Reappt Due</th>
                  <th className="py-3 px-4">Compliance Health</th>
                  <th className="py-3 px-4">Signing Cycle</th>
                  <th className="py-3 px-4 text-right">Folder</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-sm">
                {filtered.map(({ provider, credentials, active_cycle }) => {
                  let red = 0;
                  let amber = 0;
                  for (const c of credentials) {
                    if (c.category === "SIGNED_PACKET") continue;
                    const { severity } = getCredentialSeverity(
                      c,
                      warningDays,
                      urgentDays
                    );
                    if (severity === "expired" || severity === "missing") red++;
                    else if (severity === "urgent" || severity === "warning")
                      amber++;
                  }

                  return (
                    <tr
                      key={provider.id}
                      onClick={() => onSelectProvider(provider.id)}
                      className="hover:bg-blue-50/40 transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-[#0F172A] flex items-center gap-1.5">
                          {formatProviderFullName(provider)}
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        </div>
                        <div className="text-xs text-slate-500">
                          {provider.email}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${
                            provider.status === "Active"
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : provider.status === "Onboarding"
                              ? "bg-blue-50 text-blue-700 border border-blue-200"
                              : "bg-slate-100 text-slate-600 border border-slate-200"
                          }`}
                        >
                          {provider.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-600">
                        {provider.npi || "—"}
                      </td>
                      <td className="py-3.5 px-4 text-xs font-medium text-slate-700">
                        {provider.next_reappointment_due || "Not set"}
                      </td>
                      <td className="py-3.5 px-4">
                        {red > 0 ? (
                          <StatusBadge
                            severity="expired"
                            label={`${red} Missing/Expired`}
                          />
                        ) : amber > 0 ? (
                          <StatusBadge
                            severity="urgent"
                            label={`${amber} Expiring Soon`}
                          />
                        ) : (
                          <StatusBadge severity="current" label="All Current" />
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs">
                        {active_cycle ? (
                          <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-medium">
                            {active_cycle.status.replace(/_/g, " ")}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td
                        className="py-3.5 px-4 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          onClick={() =>
                            api.openFolderInExplorer(
                              `Providers/${provider.folder_name}`
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white border border-[#E2E8F0] rounded-md hover:bg-slate-50 cursor-pointer"
                          title={`Open Providers/${provider.folder_name}`}
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          Open
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
