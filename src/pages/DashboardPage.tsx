import { useMemo } from "react";
import {
  Users,
  Clock,
  AlertOctagon,
  FileSignature,
  Mail,
  ExternalLink,
  ChevronRight,
} from "lucide-react";
import { api } from "../api";
import type {
  Credential,
  Provider,
  ProviderWithCredentials,
  SettingsMap,
} from "../types";
import {
  formatDateUs,
  formatProviderFullName,
  getCredentialSeverity,
  getPortalForCategory,
} from "../utils/dates";
import { StatusBadge } from "../components/StatusBadge";

interface DashboardPageProps {
  providers: ProviderWithCredentials[];
  settings: SettingsMap;
  searchQuery: string;
  onSelectProvider: (id: number) => void;
  onNotify: (msg: string) => void;
}

interface ActionQueueRow {
  provider: Provider;
  credential: Credential;
  severity: "expired" | "missing" | "urgent" | "warning";
  days: number | null;
  statusLabel: string;
}

export function DashboardPage({
  providers,
  settings,
  searchQuery,
  onSelectProvider,
  onNotify,
}: DashboardPageProps) {
  const warningDays = Number(settings.alert_days_warning || 90);
  const urgentDays = Number(settings.alert_days_urgent || 30);

  const stats = useMemo(() => {
    const active = providers.filter((p) => p.provider.status === "Active");
    const mdCount = active.filter(
      (p) => p.provider.provider_type === "MD" || p.provider.provider_type === "DO"
    ).length;
    const crnaCount = active.filter(
      (p) => p.provider.provider_type === "CRNA"
    ).length;

    let expiringSoon = 0;
    let overdueOrMissing = 0;
    let packetsInProgress = 0;

    for (const item of providers) {
      if (item.provider.status === "Inactive") continue;
      if (item.active_cycle) packetsInProgress++;
      for (const cred of item.credentials) {
        if (cred.category === "SIGNED_PACKET") continue;
        const { severity } = getCredentialSeverity(cred, warningDays, urgentDays);
        if (severity === "expired" || severity === "missing") {
          overdueOrMissing++;
        } else if (severity === "urgent" || severity === "warning") {
          expiringSoon++;
        }
      }
    }

    return {
      totalActive: active.length,
      mdCount,
      crnaCount,
      expiringSoon,
      overdueOrMissing,
      packetsInProgress,
    };
  }, [providers, warningDays, urgentDays]);

  const queueRows = useMemo(() => {
    const rows: ActionQueueRow[] = [];
    const q = searchQuery.trim().toLowerCase();

    for (const item of providers) {
      if (item.provider.status === "Inactive") continue;
      const p = item.provider;
      const fullName = formatProviderFullName(p).toLowerCase();
      if (
        q &&
        !fullName.includes(q) &&
        !(p.npi || "").includes(q) &&
        !p.email.toLowerCase().includes(q)
      ) {
        continue;
      }

      for (const cred of item.credentials) {
        if (cred.category === "SIGNED_PACKET") continue;
        const res = getCredentialSeverity(cred, warningDays, urgentDays);
        if (
          res.severity === "expired" ||
          res.severity === "missing" ||
          res.severity === "urgent" ||
          res.severity === "warning"
        ) {
          rows.push({
            provider: p,
            credential: cred,
            severity: res.severity,
            days: res.days,
            statusLabel: res.label,
          });
        }
      }
    }

    rows.sort((a, b) => {
      // Missing/Expired first, then soonest expiration date
      const da = a.days ?? -99999;
      const db = b.days ?? -99999;
      return da - db;
    });

    return rows;
  }, [providers, searchQuery, warningDays, urgentDays]);

  const handleDraftReminder = async (row: ActionQueueRow) => {
    try {
      const subject = `Action Required: ${row.credential.label} Renewal — ${
        settings.facility_name || "Credentialing"
      }`;
      const statusDetail = row.credential.expiration_date
        ? `expiring on ${formatDateUs(row.credential.expiration_date)}`
        : `currently missing from your credentialing file`;
      const body = `Hello ${row.provider.first_name},\n\nOur credentialing records indicate that your ${
        row.credential.label
      } is ${statusDetail}.\n\nPlease reply to this email with a clear PDF copy of your updated ${
        row.credential.label
      } at your earliest convenience so we can keep your file compliant for ${
        settings.facility_name || "our facility"
      }.\n\nThank you,\n${
        settings.coordinator_name || "Credentialing Coordinator"
      }\n${settings.facility_name || ""}\n${settings.facility_phone || ""}`;

      await api.generateAndOpenEml(
        row.provider.email,
        settings.coordinator_email || "",
        subject,
        body
      );
      onNotify(`Opened email draft for ${row.provider.last_name} (${row.credential.label})`);
    } catch (err) {
      onNotify(`Failed to open email draft: ${String(err)}`);
    }
  };

  const handleVerifyPsv = async (row: ActionQueueRow) => {
    const portal = getPortalForCategory(row.credential.category);
    const idToCopy =
      row.credential.license_number ||
      row.provider.npi ||
      row.provider.last_name;
    try {
      await api.openExternalUrlAndCopy(portal.url, idToCopy);
      onNotify(`Copied "${idToCopy}" & opened ${portal.sourceName} portal`);
    } catch (err) {
      onNotify(`Failed launching portal: ${String(err)}`);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0F172A]">
          Compliance Dashboard
        </h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Real-time credential expiration monitoring, PSV quick-launchers, and signing cycle tracking.
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-[#E2E8F0] p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Active Providers
            </span>
            <Users className="w-4 h-4 text-blue-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-[#0F172A]">
              {stats.totalActive}
            </span>
            <span className="text-xs font-medium text-slate-500">
              {stats.mdCount} MD/DO · {stats.crnaCount} CRNA
            </span>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E2E8F0] p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Expiring Soon (≤ {warningDays}d)
            </span>
            <Clock className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-amber-600">
              {stats.expiringSoon}
            </span>
            <span className="text-xs text-slate-500">items need renewal</span>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E2E8F0] p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Overdue / Missing
            </span>
            <AlertOctagon className="w-4 h-4 text-red-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-red-600">
              {stats.overdueOrMissing}
            </span>
            <span className="text-xs text-slate-500">immediate action</span>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E2E8F0] p-5 shadow-2xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Packets In-Progress
            </span>
            <FileSignature className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-indigo-600">
              {stats.packetsInProgress}
            </span>
            <span className="text-xs text-slate-500">Staged / BoldSign</span>
          </div>
        </div>
      </div>

      {/* Action Queue Table */}
      <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#0F172A]">
              Priority Action Queue
            </h2>
            <p className="text-xs text-slate-500">
              Sorted by soonest expiration date. Draft Outlook reminders or launch PSV portals in one click.
            </p>
          </div>
          <span className="text-xs font-medium text-slate-500">
            {queueRows.length} item{queueRows.length === 1 ? "" : "s"}
          </span>
        </div>

        {queueRows.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            {providers.length === 0
              ? 'No providers added yet. Click "Add Provider" in the top right to get started.'
              : "All tracked credentials are current and compliant!"}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Provider</th>
                  <th className="py-3 px-4">Credential</th>
                  <th className="py-3 px-4">License / ID</th>
                  <th className="py-3 px-4">Expiration</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Quick Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-sm">
                {queueRows.map((row) => (
                  <tr
                    key={`${row.provider.id}-${row.credential.id}`}
                    className="hover:bg-slate-50/80 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <button
                        onClick={() => onSelectProvider(row.provider.id)}
                        className="font-semibold text-blue-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        {formatProviderFullName(row.provider)}
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                      </button>
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-800">
                      {row.credential.label}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono text-slate-600">
                      {row.credential.license_number || "—"}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {formatDateUs(row.credential.expiration_date, "Not set")}
                    </td>
                    <td className="py-3 px-4">
                      <StatusBadge
                        severity={row.severity}
                        label={row.statusLabel}
                      />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => handleDraftReminder(row)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-md hover:bg-slate-50 cursor-pointer"
                          title="Generate and open Outlook .eml reminder draft"
                        >
                          <Mail className="w-3.5 h-3.5 text-blue-600" />
                          Draft Reminder
                        </button>
                        <button
                          onClick={() => handleVerifyPsv(row)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-md hover:bg-slate-50 cursor-pointer"
                          title="Copy ID to clipboard & open PSV verification portal"
                        >
                          <ExternalLink className="w-3.5 h-3.5 text-emerald-600" />
                          Verify (PSV)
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
