export type ProviderType = "MD" | "DO" | "CRNA";
export type ProviderStatus = "Active" | "Onboarding" | "Inactive";
export type CycleType = "INITIAL" | "RECREDENTIALING";
export type SigningCycleStatus = "Staged" | "Sent_to_BoldSign" | "Completed";
export type PsvStatus = "Clear" | "Flagged" | "Pending";

export interface AppInfo {
  root_dir: string;
  webview_data_dir: string;
  db_path: string;
  is_dev: boolean;
}

export interface GithubReleaseInfo {
  current_version: string;
  latest_version: string;
  has_update: boolean;
  release_name: string;
  release_notes: string;
  published_at: string;
  release_url: string;
  download_url: string;
}

export interface WiaScannerDevice {
  id: string;
  name: string;
}

export interface OcrWordBox {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OcrPageResult {
  image_width: number;
  image_height: number;
  words: OcrWordBox[];
}

export interface Provider {
  id: number;
  provider_type: ProviderType;
  status: ProviderStatus;
  first_name: string;
  middle_name: string;
  last_name: string;
  suffix: string;
  email: string;
  phone: string;
  npi: string | null;
  folder_name: string;
  initial_appointment_date: string | null;
  last_reappointment_date: string | null;
  next_reappointment_due: string | null;
  tsca_json: string;
  tsca_master_path: string;
  tsca_master_updated_at: string;
  created_at: string;
  updated_at: string;
}

export interface SaveProviderInput {
  id?: number | null;
  provider_type: ProviderType;
  status: ProviderStatus;
  first_name: string;
  middle_name?: string;
  last_name: string;
  suffix?: string;
  email: string;
  phone?: string;
  npi?: string | null;
  initial_appointment_date?: string | null;
  last_reappointment_date?: string | null;
  next_reappointment_due?: string | null;
  tsca_json?: string;
}

export interface Credential {
  id: number;
  provider_id: number;
  category: string;
  label: string;
  license_number: string;
  issuing_body: string;
  coverage_limits: string;
  issue_date: string | null;
  expiration_date: string | null;
  is_required_for_packet: boolean;
  file_path: string;
  status: "Active" | "Archived";
  notes: string;
  updated_at: string;
}

export interface SaveCredentialInput {
  id?: number | null;
  provider_id: number;
  category: string;
  label: string;
  license_number?: string;
  issuing_body?: string;
  coverage_limits?: string;
  issue_date?: string | null;
  expiration_date?: string | null;
  is_required_for_packet?: boolean;
  file_path?: string | null;
  status?: "Active" | "Archived";
  notes?: string;
}

export interface PsvLog {
  id: number;
  provider_id: number;
  credential_id: number | null;
  source_name: string;
  source_url: string;
  verified_by: string;
  verified_date: string;
  verification_status: PsvStatus;
  evidence_file_path: string;
  notes: string;
}

export interface LogPsvInput {
  id?: number | null;
  provider_id: number;
  credential_id?: number | null;
  source_name: string;
  source_url?: string;
  verified_by: string;
  verified_date: string;
  verification_status: PsvStatus;
  evidence_source_path?: string | null;
  notes?: string;
}

export interface TemplateRecord {
  id: number;
  name: string;
  provider_type: "ALL" | "MD" | "CRNA";
  cycle_type: "BOTH" | "INITIAL" | "RECREDENTIALING";
  file_path: string;
  sort_order: number;
  is_active: boolean;
}

export interface SaveTemplateInput {
  id?: number | null;
  name: string;
  provider_type: "ALL" | "MD" | "CRNA";
  cycle_type: "BOTH" | "INITIAL" | "RECREDENTIALING";
  file_path: string;
  sort_order: number;
  is_active: boolean;
}

export interface SigningCycle {
  id: number;
  provider_id: number;
  cycle_type: CycleType;
  status: SigningCycleStatus;
  staged_at: string;
  completed_at: string | null;
  missing_items_json: string;
  signed_packet_path: string;
}

export interface ProviderDetail {
  provider: Provider;
  credentials: Credential[];
  psv_logs: PsvLog[];
  signing_cycles: SigningCycle[];
}

export interface ProviderWithCredentials {
  provider: Provider;
  credentials: Credential[];
  active_cycle: SigningCycle | null;
}

export interface FileEntry {
  name: string;
  relative_path: string;
  section: string;
  size_bytes: number;
  modified_at: string;
}

export interface UpdatedCredPayload {
  credential_id: number;
  new_expiration_date?: string | null;
  new_issue_date?: string | null;
  new_license_number?: string | null;
  source_file_path?: string | null;
}

export interface AddArchivedDocInput {
  provider_id: number;
  category: string;
  label: string;
  date_added: string;
  expiration_date?: string | null;
  notes?: string;
  source_file_path: string;
}

export interface NppesResult {
  npi: string;
  first_name: string;
  middle_name: string;
  last_name: string;
  credential: string;
  gender: string;
  phone: string;
  practice_address: string;
  practice_city: string;
  practice_state: string;
  practice_zip: string;
  taxonomy_code: string;
  taxonomy_desc: string;
  state_license_number: string;
  state_license_state: string;
}

export interface TscaData {
  // Demographics
  dob?: string;
  ssn_last4?: string;
  gender?: string;
  home_address?: string;
  home_city_state_zip?: string;
  citizenship?: string;
  // Practice Info
  practice_name?: string;
  practice_address?: string;
  practice_city_state_zip?: string;
  taxonomy_code?: string;
  specialty?: string;
  // Education & Training
  med_school?: string;
  grad_year?: string;
  degree?: string;
  internship?: string;
  residency?: string;
  residency_dates?: string;
  fellowship?: string;
  // Licensing & Boards
  state_license_state?: string;
  caqh_id?: string;
  medicare_ptan?: string;
  medicaid_id?: string;
  board_name?: string;
  // Malpractice History
  malpractice_carrier?: string;
  malpractice_policy_number?: string;
  malpractice_claims_history?: string;
  // Peer References
  ref1_name?: string;
  ref1_title_org?: string;
  ref1_phone_email?: string;
  ref2_name?: string;
  ref2_title_org?: string;
  ref2_phone_email?: string;
  ref3_name?: string;
  ref3_title_org?: string;
  ref3_phone_email?: string;
  // Work History & Disclosures
  work_history_summary?: string;
  disclosure_notes?: string;
  // Complete Form LHL234 editable field values (pages 1–7 & 13–20; excludes pages 8–12)
  form_fields?: Record<string, string>;
  [key: string]: string | Record<string, string> | undefined;
}

export interface RequestedAttachment {
  credential_id: number;
  category: string;
  label: string;
  status_note: string;
  expiration_date: string;
}

export type SettingsMap = Record<string, string>;

export type NavSection =
  | "dashboard"
  | "providers"
  | "expirations"
  | "templates"
  | "settings";
