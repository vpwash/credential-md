import { Search, UserPlus, Download } from "lucide-react";

interface TopHeaderProps {
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onAddProvider: () => void;
  onExportCsv: () => void;
}

export function TopHeader({
  searchQuery,
  onSearchChange,
  onAddProvider,
  onExportCsv,
}: TopHeaderProps) {
  return (
    <header className="h-16 bg-white border-b border-[#E2E8F0] px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
      <div className="relative flex-1 max-w-md">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Quick search providers by name, NPI, or email..."
          className="w-full pl-9 pr-3 py-2 text-sm bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
        />
      </div>

      <div className="flex items-center gap-2.5">
        <button
          onClick={onExportCsv}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
        >
          <Download className="w-4 h-4 text-slate-500" />
          Export Roster CSV
        </button>
        <button
          onClick={onAddProvider}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 shadow-xs transition-colors cursor-pointer"
        >
          <UserPlus className="w-4 h-4" />
          Add Provider
        </button>
      </div>
    </header>
  );
}
