import { useMemo, useState } from "react";
import { Mail, ExternalLink, ChevronRight } from "lucide-react";
import { api } from "../api";
import type { ProviderWithCredentials, SettingsMap } from "../types";
import {
  formatDateUs,
  formatProviderFullName,
  getCredentialSeverity,
  getPortalForCategory,
  type ExpirationSeverity,
} from "../utils/dates";
import { StatusBadge } from "../components/StatusBadge";

interface ExpirationsPageProps {
  providers: ProviderWithCredentials[];
  settings: SettingsMap;
  searchQuery: string;
  onSelectProvider: (id: number) => void;
  onNotify: (msg: string) => void;
}

export function ExpirationsPage({
  providers,
  settings,
  searchQuery,
  onSelectProvider,
  onNotify,
}: ExpirationsPageProps) {
  const [filter, setFilter] = useState<"ALL_ALERTS" | "RED" | "AMBER" | "YELLOW" | "GREEN">("ALL_ALERTS");
  const warningDays = Number(settings.alert_days_warning || 90);
  const urgentDays = Number(settings.alert_days_urgent || 30);

  const items = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list: {
      provider: ProviderWithCredentials["provider"];
      credential: ProviderWithCredentials["credentials"][number];
      severity: ExpirationSeverity;
      days: number | null;
      label: string;
    }[] = [];

    for (const pwc of providers) {
      if (pwc.provider.status === "Inactive") continue;
      const full = formatProviderFullName(pwc.provider).toLowerCase();
      if (q && !full.includes(q) && !(pwc.provider.npi || "").includes(q)) {
        continue;
      }
      for (const cred of pwc.credentials) {
        if (cred.category === "SIGNED_PACKET") continue;
        const res = getCredentialSeverity(cred, warningDays, urgentDays);
        if (filter === "ALL_ALERTS" && (res.severity === "current" || res.severity === "none")) continue;
        if (filter === "RED" && res.severity !== "expired" && res.severity !== "missing") continue;
        if (filter === "AMBER" && res.severity !== "urgent") continue;
        if (filter === "YELLOW" && res.severity !== "warning") continue;
        if (filter === "GREEN" && res.severity !== "current") continue;

        list.push({
          provider: pwc.provider,
          credential: cred,
          severity: res.severity,
          days: res.days,
          label: res.label,
        });
      }
    }

    list.sort((a, b) => (a.days ?? -99999) - (b.days ?? -99999));
    return list;
  }, [providers, filter, searchQuery, warningDays, urgentDays]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">
            Expirations & Alerts
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Track license renewals, DEA, ACLS/BLS, Malpractice COI, and board certifications across all active providers.
          </p>
        </div>

        <div className="inline-flex bg-white border border-[#E2E8F0] rounded-lg p-0.5 text-xs font-medium">
          {[
            { id: "ALL_ALERTS", label: "All Alerts" },
            { id: "RED", label: "Expired / Missing" },
            { id: "AMBER", label: `≤ ${urgentDays}d` },
            { id: "YELLOW", label: `${urgentDays + 1}–${warningDays}d` },
            { id: "GREEN", label: "Current" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilter(tab.id as typeof filter)}
              className={`px-3 py-1.5 rounded-md cursor-pointer ${
                filter === tab.id
                  ? "bg-blue-700 text-white"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs overflow-hidden">
        {items.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            No credentials in this category.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Provider</th>
                  <th className="py-3 px-4">Credential</th>
                  <th className="py-3 px-4">Number / Carrier</th>
                  <th className="py-3 px-4">Expiration Date</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-sm">
                {items.map((item) => (
                  <tr
                    key={`${item.provider.id}-${item.credential.id}`}
                    className="hover:bg-slate-50"
                  >
                    <td className="py-3 px-4">
                      <button
                        onClick={() => onSelectProvider(item.provider.id)}
                        className="font-semibold text-blue-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        {formatProviderFullName(item.provider)}
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                      </button>
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-800">
                      {item.credential.label}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {item.credential.license_number ||
                        item.credential.issuing_body ||
                        "—"}
                    </td>
                    <td className="py-3 px-4 text-xs font-medium text-slate-700">
                      {formatDateUs(item.credential.expiration_date, "—")}
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge severity={item.severity} label={item.label} />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={async () => {
                            await api.generateAndOpenEml(
                              item.provider.email,
                              settings.coordinator_email || "",
                              `Renewal Needed: ${item.credential.label}`,
                              `Hello ${item.provider.first_name},\n\nPlease send an updated copy of your ${item.credential.label} (current expiration: ${formatDateUs(item.credential.expiration_date, "Missing")}).\n\nThank you,\n${settings.coordinator_name || "Credentialing Team"}`
                            );
                            onNotify(`Opened email draft for ${item.provider.last_name}`);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-md hover:bg-slate-50 cursor-pointer"
                        >
                          <Mail className="w-3.5 h-3.5 text-blue-600" />
                          Reminder
                        </button>
                        <button
                          onClick={async () => {
                            const portal = getPortalForCategory(
                              item.credential.category
                            );
                            const id =
                              item.credential.license_number ||
                              item.provider.npi ||
                              item.provider.last_name;
                            await api.openExternalUrlAndCopy(portal.url, id);
                            onNotify(`Copied "${id}" & opened ${portal.sourceName}`);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-md hover:bg-slate-50 cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5 text-emerald-600" />
                          Verify
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
