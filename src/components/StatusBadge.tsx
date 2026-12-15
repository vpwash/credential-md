import type { ExpirationSeverity } from "../utils/dates";

interface StatusBadgeProps {
  severity: ExpirationSeverity;
  label: string;
}

const STYLES: Record<ExpirationSeverity, string> = {
  expired: "bg-red-50 text-red-700 border-red-200",
  missing: "bg-red-50 text-red-700 border-red-200",
  urgent: "bg-amber-50 text-amber-800 border-amber-200",
  warning: "bg-yellow-50 text-yellow-800 border-yellow-200",
  current: "bg-emerald-50 text-emerald-700 border-emerald-200",
  none: "bg-slate-100 text-slate-600 border-slate-200",
};

const DOTS: Record<ExpirationSeverity, string> = {
  expired: "bg-red-500",
  missing: "bg-red-500",
  urgent: "bg-amber-500",
  warning: "bg-yellow-500",
  current: "bg-emerald-500",
  none: "bg-slate-400",
};

export function StatusBadge({ severity, label }: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium border ${STYLES[severity]}`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${DOTS[severity]}`} />
      {label}
    </span>
  );
}
