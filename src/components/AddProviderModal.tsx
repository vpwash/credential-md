import { useState } from "react";
import { X, Search, Loader2 } from "lucide-react";
import { api } from "../api";
import type { Provider, ProviderStatus, ProviderType, TscaData } from "../types";

interface AddProviderModalProps {
  onClose: () => void;
  onSaved: (provider: Provider) => void;
}

export function AddProviderModal({ onClose, onSaved }: AddProviderModalProps) {
  const [providerType, setProviderType] = useState<ProviderType>("MD");
  const [status, setStatus] = useState<ProviderStatus>("Onboarding");
  const [firstName, setFirstName] = useState("");
  const [middleName, setMiddleName] = useState("");
  const [lastName, setLastName] = useState("");
  const [suffix, setSuffix] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [npi, setNpi] = useState("");
  const [initialAppt, setInitialAppt] = useState("");
  const [tscaSeed, setTscaSeed] = useState<TscaData>({});
  const [npiLoading, setNpiLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const handleLookupNpi = async () => {
    setError("");
    if (!npi.trim()) {
      setError("Enter a 10-digit NPI number first.");
      return;
    }
    setNpiLoading(true);
    try {
      const res = await api.lookupNppesNpi(npi);
      if (res.first_name) setFirstName(res.first_name);
      if (res.middle_name) setMiddleName(res.middle_name);
      if (res.last_name) setLastName(res.last_name);
      if (res.phone) setPhone(res.phone);
      const credUpper = res.credential.toUpperCase();
      if (credUpper.includes("CRNA")) setProviderType("CRNA");
      else if (credUpper.includes("DO")) setProviderType("DO");
      else if (credUpper.includes("MD")) setProviderType("MD");

      setTscaSeed((prev) => ({
        ...prev,
        gender: res.gender || prev.gender,
        practice_address: res.practice_address || prev.practice_address,
        practice_city_state_zip: [
          res.practice_city,
          res.practice_state,
          res.practice_zip,
        ]
          .filter(Boolean)
          .join(", "),
        taxonomy_code: res.taxonomy_code || prev.taxonomy_code,
        specialty: res.taxonomy_desc || prev.specialty,
        state_license_state: res.state_license_state || "TX",
      }));
    } catch (err) {
      setError(String(err));
    } finally {
      setNpiLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!firstName.trim() || !lastName.trim() || !email.trim()) {
      setError("First name, last name, and email are required.");
      return;
    }
    setSaving(true);
    try {
      const saved = await api.saveProvider({
        provider_type: providerType,
        status,
        first_name: firstName,
        middle_name: middleName,
        last_name: lastName,
        suffix,
        email,
        phone,
        npi: npi.trim() || null,
        initial_appointment_date: initialAppt || null,
        tsca_json: JSON.stringify(tscaSeed),
      });
      onSaved(saved);
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4">
      <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-xl w-full max-w-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E2E8F0] flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold text-[#0F172A]">
              Add New Provider
            </h2>
            <p className="text-xs text-slate-500">
<<<<<<< HEAD
              Creates portable Active/Archive folders, seeds standard credential rows, and initializes a blank Master TSCA (Form LHL234).
=======
              Creates portable Active/Archive folders and seeds standard credential rows.
>>>>>>> b4849987977615cf349433eb2d2f0126898b218d
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          {error && (
            <div className="p-3 text-xs rounded-lg bg-red-50 text-red-700 border border-red-200">
              {error}
            </div>
          )}

          {/* NPPES NPI Auto-Fill */}
          <div className="p-3.5 rounded-lg bg-blue-50/70 border border-blue-200/80">
            <label className="block text-xs font-semibold text-blue-900 mb-1.5">
              NPI Number (Optional — Auto-Fill from NPPES Registry)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={npi}
                onChange={(e) => setNpi(e.target.value)}
                placeholder="10-digit NPI (e.g. 1234567890)"
                className="flex-1 px-3 py-2 text-sm bg-white border border-blue-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
              />
              <button
                type="button"
                onClick={handleLookupNpi}
                disabled={npiLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
              >
                {npiLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                Auto-Fill from NPI
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Provider Type *
              </label>
              <select
                value={providerType}
                onChange={(e) => setProviderType(e.target.value as ProviderType)}
                className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-blue-500"
              >
                <option value="MD">MD (Physician)</option>
                <option value="DO">DO (Osteopathic Physician)</option>
                <option value="CRNA">CRNA (Nurse Anesthetist)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Status *
              </label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as ProviderStatus)}
                className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-blue-500"
              >
                <option value="Active">Active</option>
                <option value="Onboarding">Onboarding</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                First Name *
              </label>
              <input
                type="text"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Middle Name
              </label>
              <input
                type="text"
                value={middleName}
                onChange={(e) => setMiddleName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Last Name *
              </label>
              <input
                type="text"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Email Address *
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="provider@example.com"
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Phone
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="(512) 555-0100"
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Initial Appointment Date
              </label>
              <input
                type="date"
                value={initialAppt}
                onChange={(e) => setInitialAppt(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-blue-500"
              />
              <p className="text-[11px] text-slate-400 mt-0.5">
                Next reappointment auto-calculates +3 years.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Suffix
              </label>
              <input
                type="text"
                value={suffix}
                onChange={(e) => setSuffix(e.target.value)}
                placeholder="Jr., III, etc."
                className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-[#E2E8F0] flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
            >
              {saving ? "Saving..." : "Create Provider"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
