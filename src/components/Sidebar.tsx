import {
  LayoutDashboard,
  Users,
  AlertTriangle,
  FileText,
  Settings,
  ShieldCheck,
  FolderOpen,
} from "lucide-react";
import type { NavSection } from "../types";

interface SidebarProps {
  activeNav: NavSection;
  onSelectNav: (nav: NavSection) => void;
  alertCount: number;
  rootDir: string;
  onOpenRootFolder: () => void;
}

const NAV_ITEMS: { id: NavSection; label: string; icon: typeof LayoutDashboard }[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "providers", label: "Providers", icon: Users },
  { id: "expirations", label: "Expirations & Alerts", icon: AlertTriangle },
  { id: "templates", label: "Templates", icon: FileText },
  { id: "settings", label: "Settings", icon: Settings },
];

export function Sidebar({
  activeNav,
  onSelectNav,
  alertCount,
  rootDir,
  onOpenRootFolder,
}: SidebarProps) {
  return (
    <aside className="w-[240px] shrink-0 bg-white border-r border-[#E2E8F0] flex flex-col justify-between h-screen sticky top-0 select-none">
      <div>
        <div className="px-5 py-5 border-b border-[#E2E8F0] flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-blue-700 text-white flex items-center justify-center shadow-xs">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="text-base font-bold tracking-tight text-[#0F172A] leading-none">
              CredTrack
            </div>
            <div className="text-[11px] font-medium text-slate-500 mt-0.5">
              Provider Credentialing
            </div>
          </div>
        </div>

        <nav className="p-3 space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onSelectNav(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                  active
                    ? "bg-blue-50 text-blue-700"
                    : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={`w-4 h-4 ${active ? "text-blue-700" : "text-slate-400"}`}
                  />
                  {item.label}
                </span>
                {item.id === "expirations" && alertCount > 0 && (
                  <span className="px-1.5 py-0.5 text-[11px] font-semibold rounded-full bg-red-100 text-red-700">
                    {alertCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="p-3 border-t border-[#E2E8F0]">
        <button
          onClick={onOpenRootFolder}
          title={rootDir}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs text-slate-600 hover:bg-slate-50 hover:text-slate-900 border border-[#E2E8F0] transition-colors cursor-pointer"
        >
          <FolderOpen className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span className="truncate font-medium">Open Data Folder</span>
        </button>
        <div
          className="mt-1.5 px-1 text-[10px] text-slate-400 truncate"
          title={rootDir}
        >
          {rootDir || "Portable Mode"}
        </div>
      </div>
    </aside>
  );
}
