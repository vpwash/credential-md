use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct AppInfo {
    pub root_dir: String,
    pub webview_data_dir: String,
    pub db_path: String,
    pub is_dev: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Provider {
    pub id: i64,
    pub provider_type: String,
    pub status: String,
    pub first_name: String,
    pub middle_name: String,
    pub last_name: String,
    pub suffix: String,
    pub email: String,
    pub phone: String,
    pub npi: Option<String>,
    pub folder_name: String,
    pub initial_appointment_date: Option<String>,
    pub last_reappointment_date: Option<String>,
    pub next_reappointment_due: Option<String>,
    pub tsca_json: String,
    pub tsca_master_path: String,
    pub tsca_master_updated_at: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SaveProviderInput {
    pub id: Option<i64>,
    pub provider_type: String,
    pub status: String,
    pub first_name: String,
    pub middle_name: Option<String>,
    pub last_name: String,
    pub suffix: Option<String>,
    pub email: String,
    pub phone: Option<String>,
    pub npi: Option<String>,
    pub initial_appointment_date: Option<String>,
    pub last_reappointment_date: Option<String>,
    pub next_reappointment_due: Option<String>,
    pub tsca_json: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct Credential {
    pub id: i64,
    pub provider_id: i64,
    pub category: String,
    pub label: String,
    pub license_number: String,
    pub issuing_body: String,
    pub coverage_limits: String,
    pub issue_date: Option<String>,
    pub expiration_date: Option<String>,
    pub is_required_for_packet: bool,
    pub file_path: String,
    pub status: String,
    pub notes: String,
    pub updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SaveCredentialInput {
    pub id: Option<i64>,
    pub provider_id: i64,
    pub category: String,
    pub label: String,
    pub license_number: Option<String>,
    pub issuing_body: Option<String>,
    pub coverage_limits: Option<String>,
    pub issue_date: Option<String>,
    pub expiration_date: Option<String>,
    pub is_required_for_packet: Option<bool>,
    pub file_path: Option<String>,
    pub status: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct PsvLog {
    pub id: i64,
    pub provider_id: i64,
    pub credential_id: Option<i64>,
    pub source_name: String,
    pub source_url: String,
    pub verified_by: String,
    pub verified_date: String,
    pub verification_status: String,
    pub evidence_file_path: String,
    pub notes: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LogPsvInput {
    pub id: Option<i64>,
    pub provider_id: i64,
    pub credential_id: Option<i64>,
    pub source_name: String,
    pub source_url: Option<String>,
    pub verified_by: String,
    pub verified_date: String,
    pub verification_status: String,
    pub evidence_source_path: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct TemplateRecord {
    pub id: i64,
    pub name: String,
    pub provider_type: String,
    pub cycle_type: String,
    pub file_path: String,
    pub sort_order: i64,
    pub is_active: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SaveTemplateInput {
    pub id: Option<i64>,
    pub name: String,
    pub provider_type: String,
    pub cycle_type: String,
    pub file_path: String,
    pub sort_order: i64,
    pub is_active: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SigningCycle {
    pub id: i64,
    pub provider_id: i64,
    pub cycle_type: String,
    pub status: String,
    pub staged_at: String,
    pub completed_at: Option<String>,
    pub missing_items_json: String,
    pub signed_packet_path: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ProviderDetail {
    pub provider: Provider,
    pub credentials: Vec<Credential>,
    pub psv_logs: Vec<PsvLog>,
    pub signing_cycles: Vec<SigningCycle>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ProviderWithCredentials {
    pub provider: Provider,
    pub credentials: Vec<Credential>,
    pub active_cycle: Option<SigningCycle>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct FileEntry {
    pub name: String,
    pub relative_path: String,
    pub section: String, // "Active" or "Archive/<year>"
    pub size_bytes: u64,
    pub modified_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct UpdatedCredPayload {
    pub credential_id: i64,
    pub new_expiration_date: Option<String>,
    pub new_issue_date: Option<String>,
    pub new_license_number: Option<String>,
    pub source_file_path: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct AddArchivedDocInput {
    pub provider_id: i64,
    pub category: String,
    pub label: String,
    pub date_added: String,
    pub expiration_date: Option<String>,
    pub notes: Option<String>,
    pub source_file_path: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct NppesResult {
    pub npi: String,
    pub first_name: String,
    pub middle_name: String,
    pub last_name: String,
    pub credential: String,
    pub gender: String,
    pub phone: String,
    pub practice_address: String,
    pub practice_city: String,
    pub practice_state: String,
    pub practice_zip: String,
    pub taxonomy_code: String,
    pub taxonomy_desc: String,
    pub state_license_number: String,
    pub state_license_state: String,
}

pub type SettingsMap = HashMap<String, String>;
