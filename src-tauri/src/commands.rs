use crate::db::sanitize_name;
use crate::models::*;
use chrono::{Datelike, Local, NaiveDate};
use rusqlite::{params, Connection, OptionalExtension};
use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use tauri::State;
use tauri_plugin_clipboard_manager::ClipboardExt;

pub struct AppState {
    pub root_dir: PathBuf,
    pub webview_data_dir: PathBuf,
    pub db: Mutex<Connection>,
}

fn now_iso() -> String {
    Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

fn today_ymd() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

fn add_three_years(date_str: &str) -> Option<String> {
    let d = NaiveDate::parse_from_str(date_str.trim(), "%Y-%m-%d").ok()?;
    let target_year = d.year() + 3;
    // Handle Feb 29 -> Feb 28 safely
    let new_date = NaiveDate::from_ymd_opt(target_year, d.month(), d.day())
        .or_else(|| NaiveDate::from_ymd_opt(target_year, d.month(), 28))?;
    Some(new_date.format("%Y-%m-%d").to_string())
}

/// Safely resolves a relative path inside `root_dir`, rejecting path traversal.
fn resolve_safe_path(root_dir: &Path, relative_path: &str) -> Result<PathBuf, String> {
    let rel = Path::new(relative_path);
    if rel.is_absolute() {
        return Err("Absolute paths are not permitted here".to_string());
    }
    let mut clean = PathBuf::new();
    for comp in rel.components() {
        match comp {
            Component::Normal(c) => clean.push(c),
            Component::CurDir => {}
            _ => return Err("Invalid path traversal component".to_string()),
        }
    }
    Ok(root_dir.join(clean))
}

fn to_rel_string(root_dir: &Path, full_path: &Path) -> String {
    full_path
        .strip_prefix(root_dir)
        .unwrap_or(full_path)
        .to_string_lossy()
        .replace('\\', "/")
}

/// Moves an existing file to `Providers/<folder>/Archive/<YYYY>/` without overwriting.
/// Returns `Ok(Some(archived_rel_path))` if a file was moved, or `Ok(None)` if nothing existed.
fn archive_existing_file(root_dir: &Path, folder_name: &str, existing_rel_path: &str) -> Result<Option<String>, String> {
    if existing_rel_path.trim().is_empty() {
        return Ok(None);
    }
    let src = resolve_safe_path(root_dir, existing_rel_path)?;
    if !src.exists() || !src.is_file() {
        return Ok(None);
    }

    let year = Local::now().format("%Y").to_string();
    let archive_dir = root_dir
        .join("Providers")
        .join(folder_name)
        .join("Archive")
        .join(&year);
    fs::create_dir_all(&archive_dir)
        .map_err(|e| format!("Failed to create archive dir: {}", e))?;

    let orig_name = src
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("archived_file");
    let mut dest = archive_dir.join(orig_name);
    if dest.exists() {
        let stem = src.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
        let ext = src.extension().and_then(|s| s.to_str()).unwrap_or("");
        let stamp = Local::now().format("%Y%m%d_%H%M%S");
        let new_name = if ext.is_empty() {
            format!("{}_{}", stem, stamp)
        } else {
            format!("{}_{}.{}", stem, stamp, ext)
        };
        dest = archive_dir.join(new_name);
    }

    // Rename if same filesystem, fallback to copy+remove for cross-device safety
    if fs::rename(&src, &dest).is_err() {
        fs::copy(&src, &dest).map_err(|e| format!("Failed to copy file to archive: {}", e))?;
        let _ = fs::remove_file(&src);
    }
    Ok(Some(to_rel_string(root_dir, &dest)))
}

fn find_blank_tsca_path(root_dir: &Path) -> Option<PathBuf> {
    let tsca_dir = root_dir.join("Templates").join("TSCA");
    let preferred = tsca_dir.join("lhl234.pdf");
    if preferred.exists() && preferred.is_file() {
        return Some(preferred);
    }
    if tsca_dir.exists() {
        return fs::read_dir(&tsca_dir).ok().and_then(|rd| {
            rd.flatten().map(|e| e.path()).find(|p| {
                p.is_file()
                    && p.extension()
                        .and_then(|ext| ext.to_str())
                        .map(|s| s.eq_ignore_ascii_case("pdf"))
                        .unwrap_or(false)
            })
        });
    }
    None
}

/// Copies the blank Form LHL234 template (`Templates/TSCA/lhl234.pdf`) into
/// `Providers/<folder>/Active/TSCA_Master.pdf` if the provider does not already have one.
fn seed_blank_tsca_for_provider(
    conn: &Connection,
    root_dir: &Path,
    provider_id: i64,
    folder_name: &str,
    now: &str,
) -> Result<Option<String>, String> {
    let Some(blank_path) = find_blank_tsca_path(root_dir) else {
        return Ok(None);
    };
    let active_dir = root_dir.join("Providers").join(folder_name).join("Active");
    fs::create_dir_all(&active_dir)
        .map_err(|e| format!("Failed creating Active dir for blank TSCA: {}", e))?;
    let dest = active_dir.join("TSCA_Master.pdf");
    if !dest.exists() {
        fs::copy(&blank_path, &dest)
            .map_err(|e| format!("Failed seeding blank TSCA_Master.pdf: {}", e))?;
    }
    let rel_path = to_rel_string(root_dir, &dest);
    conn.execute(
        "UPDATE providers SET tsca_master_path = ?1, tsca_master_updated_at = ?2 WHERE id = ?3",
        params![rel_path, now, provider_id],
    )
    .map_err(|e| format!("Failed updating provider blank tsca_master_path: {}", e))?;
    Ok(Some(rel_path))
}

fn map_provider(row: &rusqlite::Row) -> rusqlite::Result<Provider> {
    Ok(Provider {
        id: row.get(0)?,
        provider_type: row.get(1)?,
        status: row.get(2)?,
        first_name: row.get(3)?,
        middle_name: row.get::<_, Option<String>>(4)?.unwrap_or_default(),
        last_name: row.get(5)?,
        suffix: row.get::<_, Option<String>>(6)?.unwrap_or_default(),
        email: row.get(7)?,
        phone: row.get::<_, Option<String>>(8)?.unwrap_or_default(),
        npi: row.get(9)?,
        folder_name: row.get(10)?,
        initial_appointment_date: row.get(11)?,
        last_reappointment_date: row.get(12)?,
        next_reappointment_due: row.get(13)?,
        tsca_json: row.get(14)?,
        tsca_master_path: row.get::<_, Option<String>>(15)?.unwrap_or_default(),
        tsca_master_updated_at: row.get::<_, Option<String>>(16)?.unwrap_or_default(),
        created_at: row.get(17)?,
        updated_at: row.get(18)?,
    })
}

fn map_credential(row: &rusqlite::Row) -> rusqlite::Result<Credential> {
    Ok(Credential {
        id: row.get(0)?,
        provider_id: row.get(1)?,
        category: row.get(2)?,
        label: row.get(3)?,
        license_number: row.get::<_, Option<String>>(4)?.unwrap_or_default(),
        issuing_body: row.get::<_, Option<String>>(5)?.unwrap_or_default(),
        coverage_limits: row.get::<_, Option<String>>(6)?.unwrap_or_default(),
        issue_date: row.get(7)?,
        expiration_date: row.get(8)?,
        is_required_for_packet: row.get::<_, i64>(9)? != 0,
        file_path: row.get::<_, Option<String>>(10)?.unwrap_or_default(),
        status: row.get(11)?,
        notes: row.get::<_, Option<String>>(12)?.unwrap_or_default(),
        updated_at: row.get(13)?,
    })
}

fn map_psv(row: &rusqlite::Row) -> rusqlite::Result<PsvLog> {
    Ok(PsvLog {
        id: row.get(0)?,
        provider_id: row.get(1)?,
        credential_id: row.get(2)?,
        source_name: row.get(3)?,
        source_url: row.get::<_, Option<String>>(4)?.unwrap_or_default(),
        verified_by: row.get(5)?,
        verified_date: row.get(6)?,
        verification_status: row.get(7)?,
        evidence_file_path: row.get::<_, Option<String>>(8)?.unwrap_or_default(),
        notes: row.get::<_, Option<String>>(9)?.unwrap_or_default(),
    })
}

fn map_template(row: &rusqlite::Row) -> rusqlite::Result<TemplateRecord> {
    Ok(TemplateRecord {
        id: row.get(0)?,
        name: row.get(1)?,
        provider_type: row.get(2)?,
        cycle_type: row.get(3)?,
        file_path: row.get(4)?,
        sort_order: row.get(5)?,
        is_active: row.get::<_, i64>(6)? != 0,
    })
}

fn map_cycle(row: &rusqlite::Row) -> rusqlite::Result<SigningCycle> {
    Ok(SigningCycle {
        id: row.get(0)?,
        provider_id: row.get(1)?,
        cycle_type: row.get(2)?,
        status: row.get(3)?,
        staged_at: row.get(4)?,
        completed_at: row.get(5)?,
        missing_items_json: row.get::<_, Option<String>>(6)?.unwrap_or_else(|| "[]".to_string()),
        signed_packet_path: row.get::<_, Option<String>>(7)?.unwrap_or_default(),
    })
}

#[tauri::command]
pub fn get_app_info(state: State<'_, AppState>) -> Result<AppInfo, String> {
    Ok(AppInfo {
        root_dir: state.root_dir.to_string_lossy().to_string(),
        webview_data_dir: state.webview_data_dir.to_string_lossy().to_string(),
        db_path: state.root_dir.join("credentialing.db").to_string_lossy().to_string(),
        is_dev: cfg!(debug_assertions),
    })
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<SettingsMap, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare("SELECT key, value FROM settings")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
        .map_err(|e| e.to_string())?;

    let mut map = HashMap::new();
    for r in rows {
        let (k, v) = r.map_err(|e| e.to_string())?;
        map.insert(k, v);
    }
    Ok(map)
}

#[tauri::command]
pub fn save_settings(state: State<'_, AppState>, settings: SettingsMap) -> Result<SettingsMap, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    for (k, v) in &settings {
        conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![k, v],
        )
        .map_err(|e| format!("Failed saving setting {}: {}", k, e))?;
    }
    drop(conn);
    get_settings(state)
}

#[tauri::command]
pub fn list_providers(state: State<'_, AppState>) -> Result<Vec<ProviderWithCredentials>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, provider_type, status, first_name, middle_name, last_name, suffix,
                    email, phone, npi, folder_name, initial_appointment_date,
                    last_reappointment_date, next_reappointment_due, tsca_json,
                    tsca_master_path, tsca_master_updated_at, created_at, updated_at
             FROM providers
             ORDER BY last_name COLLATE NOCASE ASC, first_name COLLATE NOCASE ASC",
        )
        .map_err(|e| e.to_string())?;

    let providers: Vec<Provider> = stmt
        .query_map([], map_provider)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    let mut results = Vec::with_capacity(providers.len());
    for p in providers {
        let mut cstmt = conn
            .prepare(
                "SELECT id, provider_id, category, label, license_number, issuing_body,
                        coverage_limits, issue_date, expiration_date, is_required_for_packet,
                        file_path, status, notes, updated_at
                 FROM credentials
                 WHERE provider_id = ?1 AND status = 'Active'
                 ORDER BY id ASC",
            )
            .map_err(|e| e.to_string())?;
        let creds: Vec<Credential> = cstmt
            .query_map(params![p.id], map_credential)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;

        let active_cycle: Option<SigningCycle> = conn
            .query_row(
                "SELECT id, provider_id, cycle_type, status, staged_at, completed_at,
                        missing_items_json, signed_packet_path
                 FROM signing_cycles
                 WHERE provider_id = ?1 AND status != 'Completed'
                 ORDER BY id DESC LIMIT 1",
                params![p.id],
                map_cycle,
            )
            .optional()
            .map_err(|e| e.to_string())?;

        results.push(ProviderWithCredentials {
            provider: p,
            credentials: creds,
            active_cycle,
        });
    }

    Ok(results)
}

#[tauri::command]
pub fn get_provider_detail(state: State<'_, AppState>, provider_id: i64) -> Result<ProviderDetail, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;

    let mut provider = conn
        .query_row(
            "SELECT id, provider_type, status, first_name, middle_name, last_name, suffix,
                    email, phone, npi, folder_name, initial_appointment_date,
                    last_reappointment_date, next_reappointment_due, tsca_json,
                    tsca_master_path, tsca_master_updated_at, created_at, updated_at
             FROM providers WHERE id = ?1",
            params![provider_id],
            map_provider,
        )
        .map_err(|e| format!("Provider not found: {}", e))?;

    // Ensure every provider starts with a blank Master TSCA in Active/TSCA_Master.pdf
    if provider.tsca_master_path.trim().is_empty() {
        let now = now_iso();
        if let Ok(Some(rel_path)) = seed_blank_tsca_for_provider(
            &conn,
            &state.root_dir,
            provider.id,
            &provider.folder_name,
            &now,
        ) {
            provider.tsca_master_path = rel_path;
            provider.tsca_master_updated_at = now;
        }
    }

    let mut cstmt = conn
        .prepare(
            "SELECT id, provider_id, category, label, license_number, issuing_body,
                    coverage_limits, issue_date, expiration_date, is_required_for_packet,
                    file_path, status, notes, updated_at
             FROM credentials WHERE provider_id = ?1 ORDER BY status ASC, id ASC",
        )
        .map_err(|e| e.to_string())?;
    let credentials = cstmt
        .query_map(params![provider_id], map_credential)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    let mut pstmt = conn
        .prepare(
            "SELECT id, provider_id, credential_id, source_name, source_url,
                    verified_by, verified_date, verification_status, evidence_file_path, notes
             FROM psv_logs WHERE provider_id = ?1 ORDER BY verified_date DESC, id DESC",
        )
        .map_err(|e| e.to_string())?;
    let psv_logs = pstmt
        .query_map(params![provider_id], map_psv)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    let mut sstmt = conn
        .prepare(
            "SELECT id, provider_id, cycle_type, status, staged_at, completed_at,
                    missing_items_json, signed_packet_path
             FROM signing_cycles WHERE provider_id = ?1 ORDER BY id DESC",
        )
        .map_err(|e| e.to_string())?;
    let signing_cycles = sstmt
        .query_map(params![provider_id], map_cycle)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    Ok(ProviderDetail {
        provider,
        credentials,
        psv_logs,
        signing_cycles,
    })
}

fn seed_default_credentials(conn: &Connection, provider_id: i64, provider_type: &str, now: &str) -> Result<(), String> {
    let items: Vec<(&str, &str, &str, i64)> = if provider_type == "CRNA" {
        vec![
            ("BON_LICENSE", "Texas BON RN/APRN License", "Texas Board of Nursing", 1),
            ("NBCRNA", "NBCRNA Certification", "NBCRNA", 1),
            ("DEA", "DEA Registration", "DEA", 1),
            ("ACLS", "ACLS Certification", "American Heart Association", 1),
            ("BLS", "BLS Certification", "American Heart Association", 1),
            ("MALPRACTICE_COI", "Malpractice Insurance COI", "", 1),
            ("NPDB", "NPDB Query", "NPDB", 0),
            ("OIG_SAM", "OIG / SAM.gov Exclusion Check", "HHS OIG / SAM.gov", 0),
            ("HOSPITAL_PRIVILEGES", "Hospital Privileges", "", 1),
            ("SIGNED_PACKET", "Signed Credentialing Packet", "", 0),
        ]
    } else {
        vec![
            ("TMB_LICENSE", "Texas Medical License", "Texas Medical Board", 1),
            ("DEA", "DEA Registration", "DEA", 1),
            ("BOARD_CERT", "Board Certification", "ABMS / AOA", 1),
            ("ACLS", "ACLS Certification", "American Heart Association", 1),
            ("BLS", "BLS Certification", "American Heart Association", 1),
            ("MALPRACTICE_COI", "Malpractice Insurance COI", "", 1),
            ("NPDB", "NPDB Query", "NPDB", 0),
            ("OIG_SAM", "OIG / SAM.gov Exclusion Check", "HHS OIG / SAM.gov", 0),
            ("HOSPITAL_PRIVILEGES", "Hospital Privileges", "", 1),
            ("SIGNED_PACKET", "Signed Credentialing Packet", "", 0),
        ]
    };

    for (cat, label, body, req) in items {
        conn.execute(
            "INSERT INTO credentials (provider_id, category, label, issuing_body, is_required_for_packet, status, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'Active', ?6)",
            params![provider_id, cat, label, body, req, now],
        )
        .map_err(|e| format!("Failed seeding default credential {}: {}", label, e))?;
    }
    Ok(())
}

#[tauri::command]
pub fn save_provider(state: State<'_, AppState>, input: SaveProviderInput) -> Result<Provider, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let now = now_iso();
    let npi_clean = input
        .npi
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let computed_next_due = input
        .next_reappointment_due
        .clone()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            input
                .last_reappointment_date
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .and_then(add_three_years)
        })
        .or_else(|| {
            input
                .initial_appointment_date
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .and_then(add_three_years)
        });

    if let Some(id) = input.id {
        let tsca = input.tsca_json.unwrap_or_else(|| "{}".to_string());
        conn.execute(
            "UPDATE providers SET
                provider_type = ?1,
                status = ?2,
                first_name = ?3,
                middle_name = ?4,
                last_name = ?5,
                suffix = ?6,
                email = ?7,
                phone = ?8,
                npi = ?9,
                initial_appointment_date = ?10,
                last_reappointment_date = ?11,
                next_reappointment_due = ?12,
                tsca_json = ?13,
                updated_at = ?14
             WHERE id = ?15",
            params![
                input.provider_type,
                input.status,
                input.first_name.trim(),
                input.middle_name.unwrap_or_default().trim(),
                input.last_name.trim(),
                input.suffix.unwrap_or_default().trim(),
                input.email.trim(),
                input.phone.unwrap_or_default().trim(),
                npi_clean,
                input.initial_appointment_date.filter(|s| !s.trim().is_empty()),
                input.last_reappointment_date.filter(|s| !s.trim().is_empty()),
                computed_next_due,
                tsca,
                now,
                id
            ],
        )
        .map_err(|e| format!("Failed updating provider: {}", e))?;

        let provider = conn
            .query_row(
                "SELECT id, provider_type, status, first_name, middle_name, last_name, suffix,
                        email, phone, npi, folder_name, initial_appointment_date,
                        last_reappointment_date, next_reappointment_due, tsca_json,
                        tsca_master_path, tsca_master_updated_at, created_at, updated_at
                 FROM providers WHERE id = ?1",
                params![id],
                map_provider,
            )
            .map_err(|e| e.to_string())?;
        Ok(provider)
    } else {
        let base_folder = format!(
            "{}_{}_{}",
            sanitize_name(&input.last_name),
            sanitize_name(&input.first_name),
            sanitize_name(&input.provider_type)
        );
        let mut folder_name = base_folder.clone();
        let mut suffix_num = 2;
        loop {
            let exists: i64 = conn
                .query_row(
                    "SELECT COUNT(*) FROM providers WHERE folder_name = ?1",
                    params![folder_name],
                    |r| r.get(0),
                )
                .map_err(|e| e.to_string())?;
            if exists == 0 {
                break;
            }
            folder_name = format!("{}_{}", base_folder, suffix_num);
            suffix_num += 1;
        }

        // Create portable provider directory structure
        let p_root = state.root_dir.join("Providers").join(&folder_name);
        fs::create_dir_all(p_root.join("Active"))
            .map_err(|e| format!("Failed creating provider Active folder: {}", e))?;
        fs::create_dir_all(p_root.join("Archive"))
            .map_err(|e| format!("Failed creating provider Archive folder: {}", e))?;

        let tsca = input.tsca_json.unwrap_or_else(|| "{}".to_string());
        conn.execute(
            "INSERT INTO providers (
                provider_type, status, first_name, middle_name, last_name, suffix,
                email, phone, npi, folder_name, initial_appointment_date,
                last_reappointment_date, next_reappointment_due, tsca_json, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
            params![
                input.provider_type,
                input.status,
                input.first_name.trim(),
                input.middle_name.unwrap_or_default().trim(),
                input.last_name.trim(),
                input.suffix.unwrap_or_default().trim(),
                input.email.trim(),
                input.phone.unwrap_or_default().trim(),
                npi_clean,
                folder_name,
                input.initial_appointment_date.filter(|s| !s.trim().is_empty()),
                input.last_reappointment_date.filter(|s| !s.trim().is_empty()),
                computed_next_due,
                tsca,
                now,
                now
            ],
        )
        .map_err(|e| format!("Failed creating provider: {}", e))?;

        let new_id = conn.last_insert_rowid();
        seed_default_credentials(&conn, new_id, &input.provider_type, &now)?;
        let _ = seed_blank_tsca_for_provider(&conn, &state.root_dir, new_id, &folder_name, &now);

        let provider = conn
            .query_row(
                "SELECT id, provider_type, status, first_name, middle_name, last_name, suffix,
                        email, phone, npi, folder_name, initial_appointment_date,
                        last_reappointment_date, next_reappointment_due, tsca_json,
                        tsca_master_path, tsca_master_updated_at, created_at, updated_at
                 FROM providers WHERE id = ?1",
                params![new_id],
                map_provider,
            )
            .map_err(|e| e.to_string())?;
        Ok(provider)
    }
}

#[tauri::command]
pub fn delete_provider(
    state: State<'_, AppState>,
    provider_id: i64,
    delete_files: Option<bool>,
) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let folder_name: Option<String> = conn
        .query_row(
            "SELECT folder_name FROM providers WHERE id = ?1",
            params![provider_id],
            |r| r.get(0),
        )
        .ok();

    conn.execute("DELETE FROM providers WHERE id = ?1", params![provider_id])
        .map_err(|e| format!("Failed deleting provider: {}", e))?;

    if delete_files.unwrap_or(false) {
        if let Some(folder) = folder_name.filter(|s| !s.trim().is_empty()) {
            let rel = format!("Providers/{}", folder);
            if let Ok(full_dir) = resolve_safe_path(&state.root_dir, &rel) {
                if full_dir.exists() && full_dir.is_dir() {
                    fs::remove_dir_all(&full_dir).map_err(|e| {
                        format!(
                            "Provider deleted from database, but failed removing folder: {}",
                            e
                        )
                    })?;
                }
            }
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn lookup_nppes_npi(npi: String) -> Result<NppesResult, String> {
    let clean_npi: String = npi.chars().filter(|c| c.is_ascii_digit()).collect();
    if clean_npi.len() != 10 {
        return Err("NPI must be exactly 10 digits.".to_string());
    }

    let url = format!(
        "https://npiregistry.cms.hhs.gov/api/?version=2.1&number={}",
        clean_npi
    );

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("NPPES network error: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("NPPES API returned HTTP {}", resp.status()));
    }

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Invalid NPPES JSON: {}", e))?;

    let first = json
        .get("results")
        .and_then(|r| r.as_array())
        .and_then(|arr| arr.first())
        .ok_or_else(|| format!("No provider found in NPPES for NPI {}", clean_npi))?;

    let basic = first.get("basic").cloned().unwrap_or(serde_json::Value::Null);
    let addresses = first
        .get("addresses")
        .and_then(|a| a.as_array())
        .cloned()
        .unwrap_or_default();
    let practice_addr = addresses
        .iter()
        .find(|a| a.get("address_purpose").and_then(|v| v.as_str()) == Some("LOCATION"))
        .or_else(|| addresses.first())
        .cloned()
        .unwrap_or(serde_json::Value::Null);

    let taxonomies = first
        .get("taxonomies")
        .and_then(|t| t.as_array())
        .cloned()
        .unwrap_or_default();
    let primary_tax = taxonomies
        .iter()
        .find(|t| t.get("primary").and_then(|v| v.as_bool()) == Some(true))
        .or_else(|| taxonomies.first())
        .cloned()
        .unwrap_or(serde_json::Value::Null);

    let s = |v: &serde_json::Value, key: &str| -> String {
        v.get(key)
            .and_then(|x| x.as_str())
            .unwrap_or("")
            .trim()
            .to_string()
    };

    let addr1 = s(&practice_addr, "address_1");
    let addr2 = s(&practice_addr, "address_2");
    let full_addr = if addr2.is_empty() {
        addr1
    } else {
        format!("{}, {}", addr1, addr2)
    };

    Ok(NppesResult {
        npi: clean_npi,
        first_name: s(&basic, "first_name"),
        middle_name: s(&basic, "middle_name"),
        last_name: s(&basic, "last_name"),
        credential: s(&basic, "credential"),
        gender: s(&basic, "gender"),
        phone: s(&practice_addr, "telephone_number"),
        practice_address: full_addr,
        practice_city: s(&practice_addr, "city"),
        practice_state: s(&practice_addr, "state"),
        practice_zip: s(&practice_addr, "postal_code"),
        taxonomy_code: s(&primary_tax, "code"),
        taxonomy_desc: s(&primary_tax, "desc"),
        state_license_number: s(&primary_tax, "license"),
        state_license_state: s(&primary_tax, "state"),
    })
}

#[tauri::command]
pub fn save_credential(state: State<'_, AppState>, input: SaveCredentialInput) -> Result<Credential, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let now = now_iso();

    if let Some(id) = input.id {
        conn.execute(
            "UPDATE credentials SET
                category = ?1,
                label = ?2,
                license_number = ?3,
                issuing_body = ?4,
                coverage_limits = ?5,
                issue_date = ?6,
                expiration_date = ?7,
                is_required_for_packet = ?8,
                file_path = COALESCE(?9, file_path),
                status = COALESCE(?10, status),
                notes = ?11,
                updated_at = ?12
             WHERE id = ?13",
            params![
                input.category,
                input.label.trim(),
                input.license_number.unwrap_or_default().trim(),
                input.issuing_body.unwrap_or_default().trim(),
                input.coverage_limits.unwrap_or_default().trim(),
                input.issue_date.filter(|s| !s.trim().is_empty()),
                input.expiration_date.filter(|s| !s.trim().is_empty()),
                if input.is_required_for_packet.unwrap_or(true) { 1 } else { 0 },
                input.file_path,
                input.status,
                input.notes.unwrap_or_default(),
                now,
                id
            ],
        )
        .map_err(|e| format!("Failed updating credential: {}", e))?;

        let cred = conn
            .query_row(
                "SELECT id, provider_id, category, label, license_number, issuing_body,
                        coverage_limits, issue_date, expiration_date, is_required_for_packet,
                        file_path, status, notes, updated_at
                 FROM credentials WHERE id = ?1",
                params![id],
                map_credential,
            )
            .map_err(|e| e.to_string())?;
        Ok(cred)
    } else {
        conn.execute(
            "INSERT INTO credentials (
                provider_id, category, label, license_number, issuing_body,
                coverage_limits, issue_date, expiration_date, is_required_for_packet,
                file_path, status, notes, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
            params![
                input.provider_id,
                input.category,
                input.label.trim(),
                input.license_number.unwrap_or_default().trim(),
                input.issuing_body.unwrap_or_default().trim(),
                input.coverage_limits.unwrap_or_default().trim(),
                input.issue_date.filter(|s| !s.trim().is_empty()),
                input.expiration_date.filter(|s| !s.trim().is_empty()),
                if input.is_required_for_packet.unwrap_or(true) { 1 } else { 0 },
                input.file_path.unwrap_or_default(),
                input.status.unwrap_or_else(|| "Active".to_string()),
                input.notes.unwrap_or_default(),
                now
            ],
        )
        .map_err(|e| format!("Failed inserting credential: {}", e))?;

        let new_id = conn.last_insert_rowid();
        let cred = conn
            .query_row(
                "SELECT id, provider_id, category, label, license_number, issuing_body,
                        coverage_limits, issue_date, expiration_date, is_required_for_packet,
                        file_path, status, notes, updated_at
                 FROM credentials WHERE id = ?1",
                params![new_id],
                map_credential,
            )
            .map_err(|e| e.to_string())?;
        Ok(cred)
    }
}

#[tauri::command]
pub fn delete_credential(state: State<'_, AppState>, credential_id: i64) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM credentials WHERE id = ?1", params![credential_id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn attach_credential_internal(
    conn: &Connection,
    root_dir: &Path,
    provider_id: i64,
    credential_id: i64,
    source_ext: &str,
    write_fn: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<Credential, String> {
    let folder_name: String = conn
        .query_row(
            "SELECT folder_name FROM providers WHERE id = ?1",
            params![provider_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Provider not found: {}", e))?;

    let cred = conn
        .query_row(
            "SELECT id, provider_id, category, label, license_number, issuing_body,
                    coverage_limits, issue_date, expiration_date, is_required_for_packet,
                    file_path, status, notes, updated_at
             FROM credentials WHERE id = ?1 AND provider_id = ?2",
            params![credential_id, provider_id],
            map_credential,
        )
        .map_err(|e| format!("Credential not found: {}", e))?;

    // Archive prior attached file first (NEVER overwrite)
    if !cred.file_path.is_empty() {
        archive_existing_file(root_dir, &folder_name, &cred.file_path)?;
    }

    let active_dir = root_dir.join("Providers").join(&folder_name).join("Active");
    fs::create_dir_all(&active_dir)
        .map_err(|e| format!("Failed creating Active dir: {}", e))?;

    let clean_cat = sanitize_name(&cred.category);
    let date_tag = cred
        .expiration_date
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(|d| format!("Exp_{}", sanitize_name(d)))
        .unwrap_or_else(|| today_ymd());

    let ext = if source_ext.trim().is_empty() {
        "pdf"
    } else {
        source_ext.trim().trim_start_matches('.')
    };

    let mut filename = format!("{}_{}.{}", clean_cat, date_tag, ext);
    let mut dest = active_dir.join(&filename);
    if dest.exists() {
        let stamp = Local::now().format("%H%M%S");
        filename = format!("{}_{}_{}.{}", clean_cat, date_tag, stamp, ext);
        dest = active_dir.join(&filename);
    }

    write_fn(&dest)?;

    let rel_path = to_rel_string(root_dir, &dest);
    let now = now_iso();
    conn.execute(
        "UPDATE credentials SET file_path = ?1, updated_at = ?2 WHERE id = ?3",
        params![rel_path, now, credential_id],
    )
    .map_err(|e| format!("Failed updating credential file_path: {}", e))?;

    let updated = conn
        .query_row(
            "SELECT id, provider_id, category, label, license_number, issuing_body,
                    coverage_limits, issue_date, expiration_date, is_required_for_packet,
                    file_path, status, notes, updated_at
             FROM credentials WHERE id = ?1",
            params![credential_id],
            map_credential,
        )
        .map_err(|e| e.to_string())?;
    Ok(updated)
}

#[tauri::command]
pub fn attach_credential_file(
    state: State<'_, AppState>,
    provider_id: i64,
    credential_id: i64,
    source_file_path: String,
) -> Result<Credential, String> {
    let src = PathBuf::from(&source_file_path);
    if !src.exists() {
        return Err(format!("Source file does not exist: {}", source_file_path));
    }
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("pdf")
        .to_string();

    let conn = state.db.lock().map_err(|e| e.to_string())?;
    attach_credential_internal(&conn, &state.root_dir, provider_id, credential_id, &ext, |dest| {
        fs::copy(&src, dest)
            .map(|_| ())
            .map_err(|e| format!("Failed copying credential file: {}", e))
    })
}

#[tauri::command]
pub fn attach_credential_bytes(
    state: State<'_, AppState>,
    provider_id: i64,
    credential_id: i64,
    original_filename: String,
    bytes: Vec<u8>,
) -> Result<Credential, String> {
    let ext = Path::new(&original_filename)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("pdf")
        .to_string();

    let conn = state.db.lock().map_err(|e| e.to_string())?;
    attach_credential_internal(&conn, &state.root_dir, provider_id, credential_id, &ext, |dest| {
        fs::write(dest, &bytes).map_err(|e| format!("Failed writing credential file: {}", e))
    })
}

#[tauri::command]
pub fn log_psv_check(state: State<'_, AppState>, input: LogPsvInput) -> Result<PsvLog, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;

    let folder_name: String = conn
        .query_row(
            "SELECT folder_name FROM providers WHERE id = ?1",
            params![input.provider_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Provider not found: {}", e))?;

    let mut evidence_rel = String::new();
    if let Some(src_str) = input.evidence_source_path.as_deref().filter(|s| !s.trim().is_empty()) {
        let src = PathBuf::from(src_str);
        if src.exists() {
            let active_dir = state.root_dir.join("Providers").join(&folder_name).join("Active");
            fs::create_dir_all(&active_dir).map_err(|e| e.to_string())?;
            let ext = src.extension().and_then(|e| e.to_str()).unwrap_or("pdf");
            let fname = format!(
                "PSV_{}_{}_{}.{}",
                sanitize_name(&input.source_name),
                sanitize_name(&input.verified_date),
                Local::now().format("%H%M%S"),
                ext
            );
            let dest = active_dir.join(fname);
            fs::copy(&src, &dest).map_err(|e| format!("Failed copying PSV evidence: {}", e))?;
            evidence_rel = to_rel_string(&state.root_dir, &dest);
        }
    }

    if let Some(id) = input.id {
        conn.execute(
            "UPDATE psv_logs SET
                credential_id = ?1,
                source_name = ?2,
                source_url = ?3,
                verified_by = ?4,
                verified_date = ?5,
                verification_status = ?6,
                evidence_file_path = CASE WHEN ?7 != '' THEN ?7 ELSE evidence_file_path END,
                notes = ?8
             WHERE id = ?9",
            params![
                input.credential_id,
                input.source_name.trim(),
                input.source_url.unwrap_or_default().trim(),
                input.verified_by.trim(),
                input.verified_date.trim(),
                input.verification_status,
                evidence_rel,
                input.notes.unwrap_or_default(),
                id
            ],
        )
        .map_err(|e| format!("Failed updating PSV log: {}", e))?;

        let log = conn
            .query_row(
                "SELECT id, provider_id, credential_id, source_name, source_url,
                        verified_by, verified_date, verification_status, evidence_file_path, notes
                 FROM psv_logs WHERE id = ?1",
                params![id],
                map_psv,
            )
            .map_err(|e| e.to_string())?;
        Ok(log)
    } else {
        conn.execute(
            "INSERT INTO psv_logs (
                provider_id, credential_id, source_name, source_url,
                verified_by, verified_date, verification_status, evidence_file_path, notes
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![
                input.provider_id,
                input.credential_id,
                input.source_name.trim(),
                input.source_url.unwrap_or_default().trim(),
                input.verified_by.trim(),
                input.verified_date.trim(),
                input.verification_status,
                evidence_rel,
                input.notes.unwrap_or_default()
            ],
        )
        .map_err(|e| format!("Failed inserting PSV log: {}", e))?;

        let new_id = conn.last_insert_rowid();
        let log = conn
            .query_row(
                "SELECT id, provider_id, credential_id, source_name, source_url,
                        verified_by, verified_date, verification_status, evidence_file_path, notes
                 FROM psv_logs WHERE id = ?1",
                params![new_id],
                map_psv,
            )
            .map_err(|e| e.to_string())?;
        Ok(log)
    }
}

#[tauri::command]
pub fn list_psv_logs(state: State<'_, AppState>, provider_id: Option<i64>) -> Result<Vec<PsvLog>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let mut logs = Vec::new();
    if let Some(pid) = provider_id {
        let mut stmt = conn
            .prepare(
                "SELECT id, provider_id, credential_id, source_name, source_url,
                        verified_by, verified_date, verification_status, evidence_file_path, notes
                 FROM psv_logs WHERE provider_id = ?1 ORDER BY verified_date DESC, id DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt.query_map(params![pid], map_psv).map_err(|e| e.to_string())?;
        for r in rows {
            logs.push(r.map_err(|e| e.to_string())?);
        }
    } else {
        let mut stmt = conn
            .prepare(
                "SELECT id, provider_id, credential_id, source_name, source_url,
                        verified_by, verified_date, verification_status, evidence_file_path, notes
                 FROM psv_logs ORDER BY verified_date DESC, id DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], map_psv).map_err(|e| e.to_string())?;
        for r in rows {
            logs.push(r.map_err(|e| e.to_string())?);
        }
    }
    Ok(logs)
}

#[tauri::command]
pub fn delete_psv_log(state: State<'_, AppState>, psv_log_id: i64) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM psv_logs WHERE id = ?1", params![psv_log_id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn open_external_url_and_copy(
    app: tauri::AppHandle,
    url: String,
    text_to_copy: String,
) -> Result<(), String> {
    if !text_to_copy.trim().is_empty() {
        app.clipboard()
            .write_text(text_to_copy.trim().to_string())
            .map_err(|e| format!("Clipboard error: {}", e))?;
    }
    if !url.trim().is_empty() {
        #[cfg(target_os = "windows")]
        {
            Command::new("cmd")
                .args(["/C", "start", "", url.trim()])
                .spawn()
                .map_err(|e| format!("Failed opening URL: {}", e))?;
        }
        #[cfg(not(target_os = "windows"))]
        {
            Command::new("xdg-open")
                .arg(url.trim())
                .spawn()
                .map_err(|e| format!("Failed opening URL: {}", e))?;
        }
    }
    Ok(())
}

#[tauri::command]
pub fn list_templates(state: State<'_, AppState>) -> Result<Vec<TemplateRecord>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, name, provider_type, cycle_type, file_path, sort_order, is_active
             FROM templates ORDER BY sort_order ASC, id ASC",
        )
        .map_err(|e| e.to_string())?;
    let items = stmt
        .query_map([], map_template)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(items)
}

#[tauri::command]
pub fn save_template_record(
    state: State<'_, AppState>,
    input: SaveTemplateInput,
) -> Result<TemplateRecord, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    if let Some(id) = input.id {
        conn.execute(
            "UPDATE templates SET name = ?1, provider_type = ?2, cycle_type = ?3,
                                  file_path = ?4, sort_order = ?5, is_active = ?6
             WHERE id = ?7",
            params![
                input.name.trim(),
                input.provider_type,
                input.cycle_type,
                input.file_path,
                input.sort_order,
                if input.is_active { 1 } else { 0 },
                id
            ],
        )
        .map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT id, name, provider_type, cycle_type, file_path, sort_order, is_active
             FROM templates WHERE id = ?1",
            params![id],
            map_template,
        )
        .map_err(|e| e.to_string())
    } else {
        conn.execute(
            "INSERT INTO templates (name, provider_type, cycle_type, file_path, sort_order, is_active)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                input.name.trim(),
                input.provider_type,
                input.cycle_type,
                input.file_path,
                input.sort_order,
                if input.is_active { 1 } else { 0 }
            ],
        )
        .map_err(|e| e.to_string())?;
        let new_id = conn.last_insert_rowid();
        conn.query_row(
            "SELECT id, name, provider_type, cycle_type, file_path, sort_order, is_active
             FROM templates WHERE id = ?1",
            params![new_id],
            map_template,
        )
        .map_err(|e| e.to_string())
    }
}

#[tauri::command]
pub fn delete_template_record(state: State<'_, AppState>, template_id: i64) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM templates WHERE id = ?1", params![template_id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn import_template_file(
    state: State<'_, AppState>,
    source_file_path: String,
    name: String,
    provider_type: String,
    cycle_type: String,
    sort_order: i64,
    subfolder: Option<String>,
) -> Result<TemplateRecord, String> {
    let src = PathBuf::from(&source_file_path);
    if !src.exists() {
        return Err(format!("Template file not found: {}", source_file_path));
    }

    let target_sub = subfolder.unwrap_or_else(|| match provider_type.as_str() {
        "MD" => "MD".to_string(),
        "CRNA" => "CRNA".to_string(),
        _ => "TSCA".to_string(),
    });

    let dest_dir = state.root_dir.join("Templates").join(&target_sub);
    fs::create_dir_all(&dest_dir).map_err(|e| e.to_string())?;

    let orig_name = src
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("template.docx");
    let dest = dest_dir.join(orig_name);
    fs::copy(&src, &dest).map_err(|e| format!("Failed copying template: {}", e))?;

    let rel_from_templates = format!("{}/{}", target_sub, orig_name);

    let conn = state.db.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO templates (name, provider_type, cycle_type, file_path, sort_order, is_active)
         VALUES (?1, ?2, ?3, ?4, ?5, 1)",
        params![name.trim(), provider_type, cycle_type, rel_from_templates, sort_order],
    )
    .map_err(|e| e.to_string())?;

    let new_id = conn.last_insert_rowid();
    conn.query_row(
        "SELECT id, name, provider_type, cycle_type, file_path, sort_order, is_active
         FROM templates WHERE id = ?1",
        params![new_id],
        map_template,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn write_template_bytes(
    state: State<'_, AppState>,
    relative_path_in_templates: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let full_rel = format!("Templates/{}", relative_path_in_templates.trim_start_matches('/'));
    let dest = resolve_safe_path(&state.root_dir, &full_rel)?;
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&dest, &bytes).map_err(|e| format!("Failed writing template file: {}", e))?;
    Ok(relative_path_in_templates)
}

#[tauri::command]
pub fn read_file_bytes(state: State<'_, AppState>, relative_path: String) -> Result<Vec<u8>, String> {
    let full = resolve_safe_path(&state.root_dir, &relative_path)?;
    fs::read(&full).map_err(|e| format!("Failed reading {}: {}", relative_path, e))
}

#[tauri::command]
pub fn read_external_file_bytes(source_file_path: String) -> Result<Vec<u8>, String> {
    let p = PathBuf::from(&source_file_path);
    if !p.exists() {
        return Err(format!("File not found: {}", source_file_path));
    }
    fs::read(&p).map_err(|e| format!("Failed reading {}: {}", source_file_path, e))
}

#[tauri::command]
pub fn write_staging_file(
    state: State<'_, AppState>,
    sub_folder: String,
    filename: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let clean_sub = sanitize_name(&sub_folder);
    let rel = format!("Staging/{}/{}", clean_sub, filename);
    let dest = resolve_safe_path(&state.root_dir, &rel)?;
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::write(&dest, &bytes).map_err(|e| format!("Failed writing staging file: {}", e))?;
    Ok(rel)
}

#[tauri::command]
pub fn clear_provider_staging(state: State<'_, AppState>, prefix: String) -> Result<usize, String> {
    let staging_dir = state.root_dir.join("Staging");
    if !staging_dir.exists() {
        return Ok(0);
    }
    let clean_prefix = sanitize_name(&prefix).to_lowercase();
    let mut removed = 0;
    for entry in fs::read_dir(&staging_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().to_lowercase();
        if clean_prefix.is_empty() || name.starts_with(&clean_prefix) {
            let p = entry.path();
            if p.is_dir() {
                fs::remove_dir_all(&p).map_err(|e| e.to_string())?;
            } else {
                fs::remove_file(&p).map_err(|e| e.to_string())?;
            }
            removed += 1;
        }
    }
    Ok(removed)
}

#[tauri::command]
pub fn open_folder_in_explorer(state: State<'_, AppState>, relative_path: String) -> Result<(), String> {
    let full = if relative_path.trim().is_empty() {
        state.root_dir.clone()
    } else {
        resolve_safe_path(&state.root_dir, &relative_path)?
    };
    if !full.exists() {
        fs::create_dir_all(&full).map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .arg(&full)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {}", e))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        Command::new("xdg-open")
            .arg(&full)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
pub fn open_file_with_default_app(state: State<'_, AppState>, relative_path: String) -> Result<(), String> {
    let full = resolve_safe_path(&state.root_dir, &relative_path)?;
    if !full.exists() {
        return Err(format!("File not found: {}", relative_path));
    }
    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", &full.to_string_lossy()])
            .spawn()
            .map_err(|e| format!("Failed opening file: {}", e))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        Command::new("xdg-open")
            .arg(&full)
            .spawn()
            .map_err(|e| format!("Failed opening file: {}", e))?;
    }
    Ok(())
}

#[tauri::command]
pub fn list_provider_files(state: State<'_, AppState>, provider_id: i64) -> Result<Vec<FileEntry>, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let folder_name: String = conn
        .query_row(
            "SELECT folder_name FROM providers WHERE id = ?1",
            params![provider_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Provider not found: {}", e))?;

    let mut entries = Vec::new();
    let p_root = state.root_dir.join("Providers").join(&folder_name);

    // Active files
    let active_dir = p_root.join("Active");
    if active_dir.exists() {
        collect_dir_files(&state.root_dir, &active_dir, "Active", &mut entries)?;
    }

    // Archive/<YYYY> files
    let archive_dir = p_root.join("Archive");
    if archive_dir.exists() {
        if let Ok(years) = fs::read_dir(&archive_dir) {
            for y in years.flatten() {
                let yp = y.path();
                if yp.is_dir() {
                    let yname = y.file_name().to_string_lossy().to_string();
                    collect_dir_files(
                        &state.root_dir,
                        &yp,
                        &format!("Archive/{}", yname),
                        &mut entries,
                    )?;
                }
            }
        }
    }

    entries.sort_by(|a, b| a.section.cmp(&b.section).then(a.name.cmp(&b.name)));
    Ok(entries)
}

fn collect_dir_files(
    root_dir: &Path,
    dir: &Path,
    section: &str,
    out: &mut Vec<FileEntry>,
) -> Result<(), String> {
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path.is_file() {
            let meta = entry.metadata().map_err(|e| e.to_string())?;
            let modified_at = meta
                .modified()
                .ok()
                .map(|t| {
                    let dt: chrono::DateTime<Local> = t.into();
                    dt.format("%Y-%m-%d %H:%M").to_string()
                })
                .unwrap_or_default();
            out.push(FileEntry {
                name: entry.file_name().to_string_lossy().to_string(),
                relative_path: to_rel_string(root_dir, &path),
                section: section.to_string(),
                size_bytes: meta.len(),
                modified_at,
            });
        }
    }
    Ok(())
}

#[tauri::command]
pub fn generate_and_open_eml(
    to: String,
    cc: String,
    subject: String,
    body: String,
) -> Result<String, String> {
    let stamp = Local::now().format("%Y%m%d_%H%M%S");
    let eml_path = std::env::temp_dir().join(format!("CredTrack_Draft_{}.eml", stamp));

    let mut content = String::new();
    content.push_str("X-Unsent: 1\r\n");
    content.push_str(&format!("To: {}\r\n", to.trim()));
    if !cc.trim().is_empty() {
        content.push_str(&format!("Cc: {}\r\n", cc.trim()));
    }
    content.push_str(&format!("Subject: {}\r\n", subject.trim()));
    content.push_str("MIME-Version: 1.0\r\n");
    content.push_str("Content-Type: text/plain; charset=utf-8\r\n");
    content.push_str("\r\n");
    content.push_str(&body.replace("\r\n", "\n").replace('\n', "\r\n"));

    fs::write(&eml_path, content.as_bytes())
        .map_err(|e| format!("Failed writing .eml draft: {}", e))?;

    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", &eml_path.to_string_lossy()])
            .spawn()
            .map_err(|e| format!("Failed launching .eml draft: {}", e))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        Command::new("xdg-open")
            .arg(&eml_path)
            .spawn()
            .map_err(|e| format!("Failed launching .eml draft: {}", e))?;
    }

    Ok(eml_path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn create_signing_cycle(
    state: State<'_, AppState>,
    provider_id: i64,
    cycle_type: String,
    missing_items_json: String,
) -> Result<SigningCycle, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let now = now_iso();
    conn.execute(
        "INSERT INTO signing_cycles (provider_id, cycle_type, status, staged_at, missing_items_json)
         VALUES (?1, ?2, 'Staged', ?3, ?4)",
        params![provider_id, cycle_type, now, missing_items_json],
    )
    .map_err(|e| format!("Failed creating signing cycle: {}", e))?;

    let new_id = conn.last_insert_rowid();
    conn.query_row(
        "SELECT id, provider_id, cycle_type, status, staged_at, completed_at,
                missing_items_json, signed_packet_path
         FROM signing_cycles WHERE id = ?1",
        params![new_id],
        map_cycle,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn update_signing_cycle_status(
    state: State<'_, AppState>,
    cycle_id: i64,
    status: String,
) -> Result<SigningCycle, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE signing_cycles SET status = ?1 WHERE id = ?2",
        params![status, cycle_id],
    )
    .map_err(|e| e.to_string())?;
    conn.query_row(
        "SELECT id, provider_id, cycle_type, status, staged_at, completed_at,
                missing_items_json, signed_packet_path
         FROM signing_cycles WHERE id = ?1",
        params![cycle_id],
        map_cycle,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn complete_signing_cycle(
    state: State<'_, AppState>,
    provider_id: i64,
    cycle_id: Option<i64>,
    signed_pdf_path: String,
    updated_creds_payload: Vec<UpdatedCredPayload>,
) -> Result<ProviderDetail, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let now = now_iso();
    let today = today_ymd();

    let folder_name: String = conn
        .query_row(
            "SELECT folder_name FROM providers WHERE id = ?1",
            params![provider_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Provider not found: {}", e))?;

    // 1. File the final sealed Signed Packet PDF into Active/ (archiving prior signed packet)
    let mut signed_rel_path = String::new();
    if !signed_pdf_path.trim().is_empty() {
        let src = PathBuf::from(&signed_pdf_path);
        if !src.exists() {
            return Err(format!("Signed packet PDF not found: {}", signed_pdf_path));
        }

        // Find or create SIGNED_PACKET credential row
        let existing_packet_cred: Option<(i64, String)> = conn
            .query_row(
                "SELECT id, file_path FROM credentials
                 WHERE provider_id = ?1 AND category = 'SIGNED_PACKET' AND status = 'Active'
                 ORDER BY id DESC LIMIT 1",
                params![provider_id],
                |r| Ok((r.get(0)?, r.get::<_, Option<String>>(1)?.unwrap_or_default())),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        if let Some((cred_id, old_path)) = existing_packet_cred {
            if !old_path.is_empty() {
                archive_existing_file(&state.root_dir, &folder_name, &old_path)?;
            }
            let active_dir = state.root_dir.join("Providers").join(&folder_name).join("Active");
            fs::create_dir_all(&active_dir).map_err(|e| e.to_string())?;
            let dest = active_dir.join(format!("Signed_Packet_{}.pdf", today));
            fs::copy(&src, &dest).map_err(|e| format!("Failed filing signed packet: {}", e))?;
            signed_rel_path = to_rel_string(&state.root_dir, &dest);

            let next_due = add_three_years(&today);
            conn.execute(
                "UPDATE credentials SET file_path = ?1, issue_date = ?2, expiration_date = ?3, updated_at = ?4
                 WHERE id = ?5",
                params![signed_rel_path, today, next_due, now, cred_id],
            )
            .map_err(|e| e.to_string())?;
        } else {
            let active_dir = state.root_dir.join("Providers").join(&folder_name).join("Active");
            fs::create_dir_all(&active_dir).map_err(|e| e.to_string())?;
            let dest = active_dir.join(format!("Signed_Packet_{}.pdf", today));
            fs::copy(&src, &dest).map_err(|e| format!("Failed filing signed packet: {}", e))?;
            signed_rel_path = to_rel_string(&state.root_dir, &dest);

            let next_due = add_three_years(&today);
            conn.execute(
                "INSERT INTO credentials (provider_id, category, label, issue_date, expiration_date, is_required_for_packet, file_path, status, updated_at)
                 VALUES (?1, 'SIGNED_PACKET', 'Signed Credentialing Packet', ?2, ?3, 0, ?4, 'Active', ?5)",
                params![provider_id, today, next_due, signed_rel_path, now],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    // 2. Process all returned credential attachments & updated expiration dates
    for item in updated_creds_payload {
        if let Some(exp) = item.new_expiration_date.as_deref().filter(|s| !s.trim().is_empty()) {
            conn.execute(
                "UPDATE credentials SET expiration_date = ?1, updated_at = ?2 WHERE id = ?3",
                params![exp.trim(), now, item.credential_id],
            )
            .map_err(|e| e.to_string())?;
        }
        if let Some(iss) = item.new_issue_date.as_deref().filter(|s| !s.trim().is_empty()) {
            conn.execute(
                "UPDATE credentials SET issue_date = ?1, updated_at = ?2 WHERE id = ?3",
                params![iss.trim(), now, item.credential_id],
            )
            .map_err(|e| e.to_string())?;
        }
        if let Some(lic) = item.new_license_number.as_deref().filter(|s| !s.trim().is_empty()) {
            conn.execute(
                "UPDATE credentials SET license_number = ?1, updated_at = ?2 WHERE id = ?3",
                params![lic.trim(), now, item.credential_id],
            )
            .map_err(|e| e.to_string())?;
        }
        if let Some(src_path) = item.source_file_path.as_deref().filter(|s| !s.trim().is_empty()) {
            let src = PathBuf::from(src_path);
            if src.exists() {
                let ext = src
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("pdf")
                    .to_string();
                attach_credential_internal(
                    &conn,
                    &state.root_dir,
                    provider_id,
                    item.credential_id,
                    &ext,
                    |dest| {
                        fs::copy(&src, dest)
                            .map(|_| ())
                            .map_err(|e| format!("Failed filing attachment: {}", e))
                    },
                )?;
            }
        }
    }

    // 3. Mark signing cycle as Completed (or create one if none active)
    if let Some(cid) = cycle_id {
        conn.execute(
            "UPDATE signing_cycles SET status = 'Completed', completed_at = ?1, signed_packet_path = ?2
             WHERE id = ?3",
            params![now, signed_rel_path, cid],
        )
        .map_err(|e| e.to_string())?;
    } else {
        conn.execute(
            "INSERT INTO signing_cycles (provider_id, cycle_type, status, staged_at, completed_at, signed_packet_path)
             VALUES (?1, 'RECREDENTIALING', 'Completed', ?2, ?2, ?3)",
            params![provider_id, now, signed_rel_path],
        )
        .map_err(|e| e.to_string())?;
    }

    // 4. Advance provider's reappointment dates (+3 years) and ensure Active status
    let next_due = add_three_years(&today);
    conn.execute(
        "UPDATE providers SET
            status = 'Active',
            initial_appointment_date = COALESCE(initial_appointment_date, ?1),
            last_reappointment_date = ?1,
            next_reappointment_due = ?2,
            updated_at = ?3
         WHERE id = ?4",
        params![today, next_due, now, provider_id],
    )
    .map_err(|e| e.to_string())?;

    drop(conn);
    get_provider_detail(state, provider_id)
}

fn csv_escape(s: &str) -> String {
    if s.contains(',') || s.contains('"') || s.contains('\n') || s.contains('\r') {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

#[tauri::command]
pub fn export_master_roster_csv(state: State<'_, AppState>, dest_path: String) -> Result<String, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, provider_type, status, first_name, middle_name, last_name, suffix,
                    email, phone, npi, folder_name, initial_appointment_date,
                    last_reappointment_date, next_reappointment_due, tsca_json,
                    tsca_master_path, tsca_master_updated_at, created_at, updated_at
             FROM providers ORDER BY last_name COLLATE NOCASE ASC",
        )
        .map_err(|e| e.to_string())?;
    let providers: Vec<Provider> = stmt
        .query_map([], map_provider)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    let mut out = String::new();
    out.push_str("Last Name,First Name,Type,Status,NPI,Email,Phone,Initial Appt,Last Reappt,Next Reappt Due,State License #,State License Exp,DEA #,DEA Exp,Board/NBCRNA Exp,ACLS Exp,BLS Exp,Malpractice Carrier,Malpractice Limits,Malpractice Exp\r\n");

    for p in providers {
        let mut cstmt = conn
            .prepare(
                "SELECT id, provider_id, category, label, license_number, issuing_body,
                        coverage_limits, issue_date, expiration_date, is_required_for_packet,
                        file_path, status, notes, updated_at
                 FROM credentials WHERE provider_id = ?1 AND status = 'Active'",
            )
            .map_err(|e| e.to_string())?;
        let creds: Vec<Credential> = cstmt
            .query_map(params![p.id], map_credential)
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;

        let find_cat = |cats: &[&str]| -> Option<&Credential> {
            creds.iter().find(|c| cats.contains(&c.category.as_str()))
        };

        let lic = find_cat(&["TMB_LICENSE", "BON_LICENSE"]);
        let dea = find_cat(&["DEA"]);
        let board = find_cat(&["BOARD_CERT", "NBCRNA"]);
        let acls = find_cat(&["ACLS"]);
        let bls = find_cat(&["BLS"]);
        let mal = find_cat(&["MALPRACTICE_COI"]);

        let row = [
            p.last_name.as_str(),
            p.first_name.as_str(),
            p.provider_type.as_str(),
            p.status.as_str(),
            p.npi.as_deref().unwrap_or(""),
            p.email.as_str(),
            p.phone.as_str(),
            p.initial_appointment_date.as_deref().unwrap_or(""),
            p.last_reappointment_date.as_deref().unwrap_or(""),
            p.next_reappointment_due.as_deref().unwrap_or(""),
            lic.map(|c| c.license_number.as_str()).unwrap_or(""),
            lic.and_then(|c| c.expiration_date.as_deref()).unwrap_or(""),
            dea.map(|c| c.license_number.as_str()).unwrap_or(""),
            dea.and_then(|c| c.expiration_date.as_deref()).unwrap_or(""),
            board.and_then(|c| c.expiration_date.as_deref()).unwrap_or(""),
            acls.and_then(|c| c.expiration_date.as_deref()).unwrap_or(""),
            bls.and_then(|c| c.expiration_date.as_deref()).unwrap_or(""),
            mal.map(|c| c.issuing_body.as_str()).unwrap_or(""),
            mal.map(|c| c.coverage_limits.as_str()).unwrap_or(""),
            mal.and_then(|c| c.expiration_date.as_deref()).unwrap_or(""),
        ];

        out.push_str(&row.iter().map(|v| csv_escape(v)).collect::<Vec<_>>().join(","));
        out.push_str("\r\n");
    }

    fs::write(&dest_path, out.as_bytes())
        .map_err(|e| format!("Failed writing CSV export: {}", e))?;
    Ok(dest_path)
}

#[tauri::command]
pub fn save_audit_binder_pdf(dest_path: String, bytes: Vec<u8>) -> Result<String, String> {
    fs::write(&dest_path, &bytes)
        .map_err(|e| format!("Failed saving Audit Binder PDF: {}", e))?;
    Ok(dest_path)
}

fn import_tsca_master_internal(
    conn: &Connection,
    root_dir: &Path,
    provider_id: i64,
    archive_existing: bool,
    archive_label: Option<&str>,
    write_fn: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<Provider, String> {
    let (folder_name, existing_path): (String, String) = conn
        .query_row(
            "SELECT folder_name, tsca_master_path FROM providers WHERE id = ?1",
            params![provider_id],
            |r| Ok((r.get(0)?, r.get::<_, Option<String>>(1)?.unwrap_or_default())),
        )
        .map_err(|e| format!("Provider not found: {}", e))?;

    let active_dir = root_dir.join("Providers").join(&folder_name).join("Active");
    fs::create_dir_all(&active_dir).map_err(|e| format!("Failed creating Active dir: {}", e))?;
    let dest = active_dir.join("TSCA_Master.pdf");

    // Archive prior TSCA_Master.pdf before replacing when requested (e.g. 3-year reappointment)
    let mut archived_rel: Option<String> = None;
    if archive_existing {
        if !existing_path.is_empty() {
            archived_rel = archive_existing_file(root_dir, &folder_name, &existing_path)?;
        } else if dest.exists() {
            let rel_existing = to_rel_string(root_dir, &dest);
            archived_rel = archive_existing_file(root_dir, &folder_name, &rel_existing)?;
        }
    }

    write_fn(&dest)?;

    let rel_path = to_rel_string(root_dir, &dest);
    let now = now_iso();
    let today = today_ymd();

    if let Some(arch_path) = archived_rel {
        let label = archive_label
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("Archived Master TSCA Application");
        let _ = conn.execute(
            "INSERT INTO credentials (
                provider_id, category, label, license_number, issuing_body,
                coverage_limits, issue_date, expiration_date, is_required_for_packet,
                file_path, status, notes, updated_at
             ) VALUES (?1, 'TSCA_APPLICATION', ?2, '', 'Texas Dept. of Insurance (Form LHL234)', '', ?3, NULL, 0, ?4, 'Archived', ?5, ?6)",
            params![
                provider_id,
                label,
                today,
                arch_path,
                "Full prior Master TSCA application (including pages 8–12) archived automatically.",
                now
            ],
        );
    }

    conn.execute(
        "UPDATE providers SET tsca_master_path = ?1, tsca_master_updated_at = ?2, updated_at = ?2 WHERE id = ?3",
        params![rel_path, now, provider_id],
    )
    .map_err(|e| format!("Failed updating provider tsca_master_path: {}", e))?;

    conn.query_row(
        "SELECT id, provider_type, status, first_name, middle_name, last_name, suffix,
                email, phone, npi, folder_name, initial_appointment_date,
                last_reappointment_date, next_reappointment_due, tsca_json,
                tsca_master_path, tsca_master_updated_at, created_at, updated_at
         FROM providers WHERE id = ?1",
        params![provider_id],
        map_provider,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn import_tsca_master_file(
    state: State<'_, AppState>,
    provider_id: i64,
    source_file_path: String,
    archive_existing: Option<bool>,
) -> Result<Provider, String> {
    let src = PathBuf::from(&source_file_path);
    if !src.exists() {
        return Err(format!("Source PDF not found: {}", source_file_path));
    }
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    import_tsca_master_internal(
        &conn,
        &state.root_dir,
        provider_id,
        archive_existing.unwrap_or(true),
        None,
        |dest| {
            fs::copy(&src, dest)
                .map(|_| ())
                .map_err(|e| format!("Failed copying TSCA Master PDF: {}", e))
        },
    )
}

#[tauri::command]
pub fn import_tsca_master_bytes(
    state: State<'_, AppState>,
    provider_id: i64,
    bytes: Vec<u8>,
    archive_existing: Option<bool>,
    archive_label: Option<String>,
) -> Result<Provider, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    import_tsca_master_internal(
        &conn,
        &state.root_dir,
        provider_id,
        archive_existing.unwrap_or(true),
        archive_label.as_deref(),
        |dest| {
            fs::write(dest, &bytes).map_err(|e| format!("Failed writing TSCA Master PDF: {}", e))
        },
    )
}

#[tauri::command]
pub fn import_blank_tsca_pdf(
    state: State<'_, AppState>,
    source_file_path: String,
) -> Result<FileEntry, String> {
    let src = PathBuf::from(&source_file_path);
    if !src.exists() {
        return Err(format!("Source PDF not found: {}", source_file_path));
    }
    let tsca_dir = state.root_dir.join("Templates").join("TSCA");
    fs::create_dir_all(&tsca_dir).map_err(|e| e.to_string())?;
    let dest = tsca_dir.join("lhl234.pdf");
    fs::copy(&src, &dest).map_err(|e| format!("Failed copying blank lhl234.pdf: {}", e))?;

    let meta = fs::metadata(&dest).map_err(|e| e.to_string())?;
    let modified_at = meta
        .modified()
        .ok()
        .map(|t| {
            let dt: chrono::DateTime<Local> = t.into();
            dt.format("%Y-%m-%d %H:%M").to_string()
        })
        .unwrap_or_default();

    Ok(FileEntry {
        name: "lhl234.pdf".to_string(),
        relative_path: to_rel_string(&state.root_dir, &dest),
        section: "Templates/TSCA".to_string(),
        size_bytes: meta.len(),
        modified_at,
    })
}

#[tauri::command]
pub fn get_blank_tsca_pdf_status(state: State<'_, AppState>) -> Result<Option<FileEntry>, String> {
    let tsca_dir = state.root_dir.join("Templates").join("TSCA");
    let preferred = tsca_dir.join("lhl234.pdf");
    let target = if preferred.exists() && preferred.is_file() {
        Some(preferred)
    } else if tsca_dir.exists() {
        fs::read_dir(&tsca_dir)
            .ok()
            .and_then(|rd| {
                rd.flatten()
                    .map(|e| e.path())
                    .find(|p| {
                        p.is_file()
                            && p.extension()
                                .and_then(|ext| ext.to_str())
                                .map(|s| s.eq_ignore_ascii_case("pdf"))
                                .unwrap_or(false)
                    })
            })
    } else {
        None
    };

    if let Some(path) = target {
        let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
        let modified_at = meta
            .modified()
            .ok()
            .map(|t| {
                let dt: chrono::DateTime<Local> = t.into();
                dt.format("%Y-%m-%d %H:%M").to_string()
            })
            .unwrap_or_default();
        Ok(Some(FileEntry {
            name: path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("lhl234.pdf")
                .to_string(),
            relative_path: to_rel_string(&state.root_dir, &path),
            section: "Templates/TSCA".to_string(),
            size_bytes: meta.len(),
            modified_at,
        }))
    } else {
        Ok(None)
    }
}

#[tauri::command]
pub fn add_archived_document(
    state: State<'_, AppState>,
    input: AddArchivedDocInput,
) -> Result<Credential, String> {
    let src = PathBuf::from(&input.source_file_path);
    if !src.exists() {
        return Err(format!("Source file not found: {}", input.source_file_path));
    }

    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let folder_name: String = conn
        .query_row(
            "SELECT folder_name FROM providers WHERE id = ?1",
            params![input.provider_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Provider not found: {}", e))?;

    let date_clean = input.date_added.trim().to_string();
    let archive_year = if date_clean.len() >= 4
        && date_clean.chars().take(4).all(|c| c.is_ascii_digit())
    {
        date_clean[..4].to_string()
    } else {
        Local::now().format("%Y").to_string()
    };

    let archive_dir = state
        .root_dir
        .join("Providers")
        .join(&folder_name)
        .join("Archive")
        .join(&archive_year);
    fs::create_dir_all(&archive_dir)
        .map_err(|e| format!("Failed creating Archive/{} dir: {}", archive_year, e))?;

    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("pdf");
    let clean_cat = sanitize_name(&input.category);
    let record_date = if date_clean.is_empty() {
        today_ymd()
    } else {
        date_clean
    };
    let clean_date = sanitize_name(&record_date);
    let mut filename = format!("{}_{}.{}", clean_cat, clean_date, ext);
    let mut dest = archive_dir.join(&filename);
    if dest.exists() {
        let stamp = Local::now().format("%H%M%S");
        filename = format!("{}_{}_{}.{}", clean_cat, clean_date, stamp, ext);
        dest = archive_dir.join(&filename);
    }

    fs::copy(&src, &dest)
        .map_err(|e| format!("Failed copying archived document: {}", e))?;

    let rel_path = to_rel_string(&state.root_dir, &dest);

    conn.execute(
        "INSERT INTO credentials (
            provider_id, category, label, license_number, issuing_body,
            coverage_limits, issue_date, expiration_date, is_required_for_packet,
            file_path, status, notes, updated_at
         ) VALUES (?1, ?2, ?3, '', '', '', ?4, ?5, 0, ?6, 'Archived', ?7, ?8)",
        params![
            input.provider_id,
            input.category,
            input.label.trim(),
            record_date,
            input.expiration_date.filter(|s| !s.trim().is_empty()),
            rel_path,
            input.notes.unwrap_or_default(),
            record_date
        ],
    )
    .map_err(|e| format!("Failed saving archived document record: {}", e))?;

    let new_id = conn.last_insert_rowid();
    conn.query_row(
        "SELECT id, provider_id, category, label, license_number, issuing_body,
                coverage_limits, issue_date, expiration_date, is_required_for_packet,
                file_path, status, notes, updated_at
         FROM credentials WHERE id = ?1",
        params![new_id],
        map_credential,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_archived_document(
    state: State<'_, AppState>,
    credential_id: i64,
) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let row: Option<(String, String, String)> = conn
        .query_row(
            "SELECT c.file_path, c.status, p.folder_name
             FROM credentials c
             JOIN providers p ON p.id = c.provider_id
             WHERE c.id = ?1",
            params![credential_id],
            |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?.unwrap_or_default(),
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            },
        )
        .ok();

    conn.execute("DELETE FROM credentials WHERE id = ?1", params![credential_id])
        .map_err(|e| format!("Failed deleting archived document record: {}", e))?;

    if let Some((file_path, status, folder_name)) = row {
        let normalized = file_path.replace('\\', "/");
        let expected_prefix = format!("Providers/{}/Archive/", folder_name);
        if status == "Archived" && normalized.starts_with(&expected_prefix) {
            if let Ok(full_path) = resolve_safe_path(&state.root_dir, &normalized) {
                if full_path.exists() && full_path.is_file() {
                    fs::remove_file(&full_path)
                        .map_err(|e| format!("Removed DB record, but failed deleting file: {}", e))?;
                }
            }
        }
    }

    Ok(())
}

#[tauri::command]
pub fn delete_archived_file(
    state: State<'_, AppState>,
    provider_id: i64,
    relative_path: String,
) -> Result<(), String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let folder_name: String = conn
        .query_row(
            "SELECT folder_name FROM providers WHERE id = ?1",
            params![provider_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Provider not found: {}", e))?;

    let normalized = relative_path.replace('\\', "/");
    let expected_prefix = format!("Providers/{}/Archive/", folder_name);
    if !normalized.starts_with(&expected_prefix) {
        return Err("Only files inside the provider's Archive folder can be deleted.".to_string());
    }

    let full_path = resolve_safe_path(&state.root_dir, &normalized)?;
    if full_path.exists() && full_path.is_file() {
        fs::remove_file(&full_path)
            .map_err(|e| format!("Failed deleting archived file: {}", e))?;
    }

    // Also remove any linked Archived DB record pointing to this file
    let _ = conn.execute(
        "DELETE FROM credentials WHERE provider_id = ?1 AND status = 'Archived' AND REPLACE(file_path, '\\', '/') = ?2",
        params![provider_id, normalized],
    );

    Ok(())
}

#[derive(serde::Serialize)]
pub struct GithubReleaseInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_name: String,
    pub release_notes: String,
    pub published_at: String,
    pub release_url: String,
    pub download_url: String,
}

fn parse_semver_tuple(v: &str) -> (u64, u64, u64) {
    let clean = v.trim().trim_start_matches(['v', 'V']);
    let base = clean.split('-').next().unwrap_or(clean);
    let mut parts = base.split('.');
    let major = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let minor = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let patch = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    (major, minor, patch)
}

#[tauri::command]
pub async fn check_github_release() -> Result<GithubReleaseInfo, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let url = "https://api.github.com/repos/vpwash/credential-md/releases/latest";

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .user_agent("CredTrack-Release-Checker")
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    let resp = client
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Could not reach GitHub: {}", e))?;

    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Err("No GitHub release has been published yet for vpwash/credential-md.".to_string());
    }

    if !resp.status().is_success() {
        return Err(format!("GitHub API returned status {}", resp.status()));
    }

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("Failed parsing GitHub response: {}", e))?;

    let tag_name = json
        .get("tag_name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let latest_version = tag_name.trim_start_matches(['v', 'V']).to_string();
    let release_name = json
        .get("name")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(&tag_name)
        .to_string();
    let release_notes = json
        .get("body")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let published_at = json
        .get("published_at")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let release_url = json
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("https://github.com/vpwash/credential-md/releases/latest")
        .to_string();

    // Prefer direct download URL for CredTrack.exe (or any .exe asset), fallback to release page
    let download_url = json
        .get("assets")
        .and_then(|a| a.as_array())
        .and_then(|assets| {
            assets
                .iter()
                .find(|a| {
                    a.get("name")
                        .and_then(|n| n.as_str())
                        .map(|n| n.to_lowercase().ends_with(".exe"))
                        .unwrap_or(false)
                })
                .and_then(|a| a.get("browser_download_url").and_then(|u| u.as_str()))
        })
        .map(|s| s.to_string())
        .unwrap_or_else(|| release_url.clone());

    let has_update = !latest_version.is_empty()
        && parse_semver_tuple(&latest_version) > parse_semver_tuple(&current_version);

    Ok(GithubReleaseInfo {
        current_version,
        latest_version,
        has_update,
        release_name,
        release_notes,
        published_at,
        release_url,
        download_url,
    })
}

/// Downloads the new portable `CredTrack.exe` from GitHub Releases, swaps it
/// atomically in place next to the running executable (Windows allows renaming
/// a running `.exe`), launches the new version, and exits the old process.
#[tauri::command]
pub async fn install_portable_update(
    app: tauri::AppHandle,
    download_url: String,
) -> Result<(), String> {
    if cfg!(debug_assertions) {
        return Err(
            "Auto-replacing CredTrack.exe is only available in the built portable .exe (not in dev mode)."
                .to_string(),
        );
    }

    let trimmed = download_url.trim();
    let allowed = trimmed.starts_with("https://github.com/vpwash/credential-md/")
        || trimmed.starts_with("https://objects.githubusercontent.com/");
    if !allowed {
        return Err("Refusing to download update from an untrusted URL.".to_string());
    }
    if !trimmed.to_lowercase().ends_with(".exe") {
        return Err(
            "No portable .exe asset was found on this GitHub release. Open the Release Page to download manually."
                .to_string(),
        );
    }

    let current_exe = std::env::current_exe()
        .map_err(|e| format!("Failed locating current executable: {}", e))?;
    let new_exe = current_exe.with_extension("exe.new");
    let old_exe = current_exe.with_extension("exe.old");

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(180))
        .user_agent("CredTrack-Portable-Updater")
        .build()
        .map_err(|e| format!("HTTP client error: {}", e))?;

    let resp = client
        .get(trimmed)
        .send()
        .await
        .map_err(|e| format!("Failed downloading update: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("Download failed with HTTP status {}", resp.status()));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading downloaded bytes: {}", e))?;

    // Verify valid Windows PE executable header ("MZ") before touching current_exe
    if bytes.len() < 100_000 || &bytes[0..2] != b"MZ" {
        return Err("Downloaded file is not a valid Windows executable.".to_string());
    }

    fs::write(&new_exe, &bytes)
        .map_err(|e| format!("Failed writing temporary update file: {}", e))?;

    if old_exe.exists() {
        let _ = fs::remove_file(&old_exe);
    }

    // Rename running CredTrack.exe -> CredTrack.exe.old, then move new -> CredTrack.exe
    if let Err(e) = fs::rename(&current_exe, &old_exe) {
        let _ = fs::remove_file(&new_exe);
        return Err(format!("Failed preparing executable swap: {}", e));
    }

    if let Err(e) = fs::rename(&new_exe, &current_exe) {
        // Roll back so the user is never left without CredTrack.exe
        let _ = fs::rename(&old_exe, &current_exe);
        let _ = fs::remove_file(&new_exe);
        return Err(format!("Failed installing new executable: {}", e));
    }

    // Relaunch the updated CredTrack.exe and exit the old process
    std::process::Command::new(&current_exe)
        .spawn()
        .map_err(|e| format!("Updated successfully, but failed to relaunch: {}", e))?;

    app.exit(0);
    Ok(())
}

#[tauri::command]
pub async fn list_wia_scanners() -> Result<Vec<crate::scanner::WiaScannerDevice>, String> {
    tauri::async_runtime::spawn_blocking(crate::scanner::list_wia_scanners)
        .await
        .map_err(|e| format!("Scanner task failed: {}", e))?
}

#[tauri::command]
pub async fn scan_wia_pages(
    device_id: Option<String>,
    use_feeder: bool,
    dpi: Option<u32>,
) -> Result<Vec<Vec<u8>>, String> {
    let dpi_val = dpi.unwrap_or(200);
    tauri::async_runtime::spawn_blocking(move || {
        crate::scanner::scan_wia_pages(device_id, use_feeder, dpi_val)
    })
    .await
    .map_err(|e| format!("Scan task failed: {}", e))?
}

#[tauri::command]
pub async fn convert_image_file_to_pngs(source_file_path: String) -> Result<Vec<Vec<u8>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::scanner::convert_image_file_to_pngs(Path::new(&source_file_path))
    })
    .await
    .map_err(|e| format!("Image conversion task failed: {}", e))?
}

#[tauri::command]
pub fn convert_image_bytes_to_png(bytes: Vec<u8>) -> Result<Vec<u8>, String> {
    crate::scanner::ensure_png_bytes(&bytes)
}

#[tauri::command]
pub async fn ocr_image_bytes(bytes: Vec<u8>) -> Result<crate::scanner::OcrPageResult, String> {
    tauri::async_runtime::spawn_blocking(move || crate::scanner::ocr_image_bytes_windows(&bytes))
        .await
        .map_err(|e| format!("OCR task failed: {}", e))?
}

#[tauri::command]
pub fn add_archived_document_bytes(
    state: State<'_, AppState>,
    provider_id: i64,
    category: String,
    label: String,
    date_added: String,
    expiration_date: Option<String>,
    notes: Option<String>,
    bytes: Vec<u8>,
) -> Result<Credential, String> {
    let conn = state.db.lock().map_err(|e| e.to_string())?;
    let folder_name: String = conn
        .query_row(
            "SELECT folder_name FROM providers WHERE id = ?1",
            params![provider_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("Provider not found: {}", e))?;

    let date_clean = date_added.trim().to_string();
    let archive_year = if date_clean.len() >= 4
        && date_clean.chars().take(4).all(|c| c.is_ascii_digit())
    {
        date_clean[..4].to_string()
    } else {
        Local::now().format("%Y").to_string()
    };

    let archive_dir = state
        .root_dir
        .join("Providers")
        .join(&folder_name)
        .join("Archive")
        .join(&archive_year);
    fs::create_dir_all(&archive_dir)
        .map_err(|e| format!("Failed creating Archive/{} dir: {}", archive_year, e))?;

    let clean_cat = sanitize_name(&category);
    let record_date = if date_clean.is_empty() {
        today_ymd()
    } else {
        date_clean
    };
    let clean_date = sanitize_name(&record_date);
    let mut filename = format!("{}_{}.pdf", clean_cat, clean_date);
    let mut dest = archive_dir.join(&filename);
    if dest.exists() {
        let stamp = Local::now().format("%H%M%S");
        filename = format!("{}_{}_{}.pdf", clean_cat, clean_date, stamp);
        dest = archive_dir.join(&filename);
    }

    fs::write(&dest, &bytes).map_err(|e| format!("Failed writing archived PDF: {}", e))?;

    let rel_path = to_rel_string(&state.root_dir, &dest);

    conn.execute(
        "INSERT INTO credentials (
            provider_id, category, label, license_number, issuing_body,
            coverage_limits, issue_date, expiration_date, is_required_for_packet,
            file_path, status, notes, updated_at
         ) VALUES (?1, ?2, ?3, '', '', '', ?4, ?5, 0, ?6, 'Archived', ?7, ?8)",
        params![
            provider_id,
            category,
            label.trim(),
            record_date,
            expiration_date.filter(|s| !s.trim().is_empty()),
            rel_path,
            notes.unwrap_or_default(),
            record_date
        ],
    )
    .map_err(|e| format!("Failed saving archived document record: {}", e))?;

    let new_id = conn.last_insert_rowid();
    conn.query_row(
        "SELECT id, provider_id, category, label, license_number, issuing_body,
                coverage_limits, issue_date, expiration_date, is_required_for_packet,
                file_path, status, notes, updated_at
         FROM credentials WHERE id = ?1",
        params![new_id],
        map_credential,
    )
    .map_err(|e| e.to_string())
}
