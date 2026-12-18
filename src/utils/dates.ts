import type { Credential, Provider } from "../types";

export type ExpirationSeverity =
  | "expired"
  | "missing"
  | "urgent"
  | "warning"
  | "current"
  | "none";

export function todayYmd(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Formats an ISO date (`YYYY-MM-DD` or `YYYY-MM-DDTHH:mm...`) as `MM/DD/YYYY`.
 * Returns `fallback` if empty/null, or the original string if already formatted.
 */
export function formatDateUs(
  dateStr: string | null | undefined,
  fallback = ""
): string {
  if (!dateStr || !dateStr.trim()) return fallback;
  const trimmed = dateStr.trim();
  const ymd = trimmed.length >= 10 ? trimmed.slice(0, 10) : trimmed;
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    return `${m[2]}/${m[3]}/${m[1]}`;
  }
  return trimmed;
}

export function daysUntil(dateStr: string | null | undefined): number | null {
  if (!dateStr || !dateStr.trim()) return null;
  const parts = dateStr.trim().split("-");
  if (parts.length !== 3) return null;
  const target = new Date(
    Number(parts[0]),
    Number(parts[1]) - 1,
    Number(parts[2])
  );
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffMs = target.getTime() - today.getTime();
  return Math.round(diffMs / (1000 * 60 * 60 * 24));
}

export function getCredentialSeverity(
  cred: Credential,
  warningDays = 90,
  urgentDays = 30
): { severity: ExpirationSeverity; days: number | null; label: string } {
  const days = daysUntil(cred.expiration_date);
  if (days === null) {
    if (!cred.file_path && cred.is_required_for_packet) {
      return { severity: "missing", days: null, label: "Missing" };
    }
    if (!cred.file_path) {
      return { severity: "none", days: null, label: "Not On File" };
    }
    return { severity: "current", days: null, label: "On File" };
  }
  if (days < 0) {
    return {
      severity: "expired",
      days,
      label: `Expired (${Math.abs(days)}d ago)`,
    };
  }
  if (days <= urgentDays) {
    return {
      severity: "urgent",
      days,
      label: days === 0 ? "Expires Today" : `In ${days}d`,
    };
  }
  if (days <= warningDays) {
    return { severity: "warning", days, label: `In ${days}d` };
  }
  return { severity: "current", days, label: `Current (${days}d)` };
}

export function formatProviderFullName(p: Provider): string {
  const parts = [p.first_name, p.middle_name, p.last_name]
    .map((s) => (s || "").trim())
    .filter(Boolean);
  const name = parts.join(" ");
  const suffix = p.suffix?.trim() ? ` ${p.suffix.trim()}` : "";
  return `${name}${suffix}, ${p.provider_type}`;
}

export interface PsvPortal {
  sourceName: string;
  url: string;
  categories: string[];
}

export const PSV_PORTALS: PsvPortal[] = [
  {
    sourceName: "TMB",
    url: "https://profile.tmb.state.tx.us/Search.aspx",
    categories: ["TMB_LICENSE"],
  },
  {
    sourceName: "Texas BON",
    url: "https://www.bon.texas.gov/licensure_verification.asp.html",
    categories: ["BON_LICENSE"],
  },
  {
    sourceName: "DEA",
    url: "https://apps.deadiversion.usdoj.gov/webforms2/spring/validationLogin",
    categories: ["DEA"],
  },
  {
    sourceName: "NBCRNA",
    url: "https://www.nbcrna.com/verify-a-crna",
    categories: ["NBCRNA"],
  },
  {
    sourceName: "ABMS / Board Cert",
    url: "https://www.certificationmatters.org/",
    categories: ["BOARD_CERT"],
  },
  {
    sourceName: "NPDB",
    url: "https://www.npdb.hrsa.gov/",
    categories: ["NPDB"],
  },
  {
    sourceName: "OIG LEIE",
    url: "https://exclusions.oig.hhs.gov/",
    categories: ["OIG_SAM"],
  },
  {
    sourceName: "SAM.gov",
    url: "https://sam.gov/content/exclusions",
    categories: ["OIG_SAM"],
  },
  {
    sourceName: "NPPES NPI Registry",
    url: "https://npiregistry.cms.hhs.gov/",
    categories: ["OTHER", "HOSPITAL_PRIVILEGES"],
  },
];

export function getPortalForCategory(category: string): PsvPortal {
  return (
    PSV_PORTALS.find((p) => p.categories.includes(category)) || {
      sourceName: "NPPES NPI Registry",
      url: "https://npiregistry.cms.hhs.gov/",
      categories: [],
    }
  );
}

export const CREDENTIAL_CATEGORIES: { value: string; label: string }[] = [
  { value: "TMB_LICENSE", label: "Texas Medical License (TMB)" },
  { value: "BON_LICENSE", label: "Texas BON RN/APRN License" },
  { value: "DEA", label: "DEA Registration" },
  { value: "BOARD_CERT", label: "Board Certification" },
  { value: "NBCRNA", label: "NBCRNA Certification" },
  { value: "ACLS", label: "ACLS Certification" },
  { value: "BLS", label: "BLS Certification" },
  { value: "MALPRACTICE_COI", label: "Malpractice Insurance COI" },
  { value: "NPDB", label: "NPDB Query" },
  { value: "OIG_SAM", label: "OIG / SAM.gov Exclusion Check" },
  { value: "HOSPITAL_PRIVILEGES", label: "Hospital Privileges" },
  { value: "PEER_REVIEW", label: "Peer Review / Reference" },
  { value: "SIGNED_PACKET", label: "Signed Credentialing Packet" },
  { value: "OTHER", label: "Other Document" },
];
