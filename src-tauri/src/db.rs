use chrono::Local;
use rusqlite::Connection;
use std::fs;
use std::path::{Path, PathBuf};

/// Resolves the portable data root directory.
/// Release builds: exact folder containing `CredTrack.exe` via `std::env::current_exe()`.
/// Dev builds (`tauri dev`): local `./dev_workspace` folder.
pub fn resolve_root_dir() -> Result<PathBuf, String> {
    #[cfg(not(debug_assertions))]
    {
        let exe = std::env::current_exe().map_err(|e| format!("Failed to locate exe: {}", e))?;
        let parent = exe
            .parent()
            .ok_or_else(|| "Executable has no parent directory".to_string())?;
        Ok(parent.to_path_buf())
    }

    #[cfg(debug_assertions)]
    {
        let cwd = std::env::current_dir().map_err(|e| format!("Failed to read cwd: {}", e))?;
        // When `tauri dev` runs from `src-tauri`, place `dev_workspace` at the project root
        if cwd.file_name().and_then(|n| n.to_str()) == Some("src-tauri") {
            if let Some(parent) = cwd.parent() {
                return Ok(parent.join("dev_workspace"));
            }
        }
        Ok(cwd.join("dev_workspace"))
    }
}

/// Resolves `%LOCALAPPDATA%\CredTrack\WebView2` so WebView2 browser cache
/// never writes over a Windows SMB network share.
pub fn resolve_webview_data_dir() -> PathBuf {
    let base = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    let dir = base.join("CredTrack").join("WebView2");
    let _ = fs::create_dir_all(&dir);
    dir
}

/// Auto-creates the portable folder hierarchy next to `CredTrack.exe`.
pub fn ensure_directories(root_dir: &Path) -> Result<(), String> {
    let subdirs = [
        "Backups",
        "Templates/System",
        "Templates/TSCA",
        "Templates/MD",
        "Templates/CRNA",
        "Staging",
        "Providers",
    ];
    fs::create_dir_all(root_dir)
        .map_err(|e| format!("Failed to create root directory {:?}: {}", root_dir, e))?;
    for sub in &subdirs {
        let p = root_dir.join(sub);
        fs::create_dir_all(&p)
            .map_err(|e| format!("Failed to create directory {:?}: {}", p, e))?;
    }
    // Remove legacy Word-doc TSCA application packet if present from older runs
    let _ = fs::remove_file(root_dir.join("Templates/TSCA/TSCA_Application.docx"));
    let _ = fs::remove_file(root_dir.join("Templates/System/TSCA_Application.docx"));
    Ok(())
}

/// On launch, if `credentialing.db` exists and no backup exists for today,
/// copy it to `Backups/credentialing_YYYY-MM-DD_HHMMSS.db` and keep the last 15 backups.
pub fn backup_database(root_dir: &Path) -> Result<(), String> {
    let db_path = root_dir.join("credentialing.db");
    if !db_path.exists() {
        return Ok(());
    }

    let backups_dir = root_dir.join("Backups");
    fs::create_dir_all(&backups_dir)
        .map_err(|e| format!("Failed to ensure Backups dir: {}", e))?;

    let today_prefix = format!("credentialing_{}", Local::now().format("%Y-%m-%d"));
    let mut existing_backups: Vec<PathBuf> = fs::read_dir(&backups_dir)
        .map_err(|e| format!("Failed to read Backups dir: {}", e))?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|p| {
            p.is_file()
                && p.file_name()
                    .and_then(|n| n.to_str())
                    .map(|s| s.starts_with("credentialing_") && s.ends_with(".db"))
                    .unwrap_or(false)
        })
        .collect();

    let has_today_backup = existing_backups.iter().any(|p| {
        p.file_name()
            .and_then(|n| n.to_str())
            .map(|s| s.starts_with(&today_prefix))
            .unwrap_or(false)
    });

    if !has_today_backup {
        let stamp = Local::now().format("%Y-%m-%d_%H%M%S");
        let dest = backups_dir.join(format!("credentialing_{}.db", stamp));
        fs::copy(&db_path, &dest)
            .map_err(|e| format!("Failed to create daily DB backup: {}", e))?;
        existing_backups.push(dest);
    }

    // Keep last 15 backups sorted by filename (ISO timestamp order)
    existing_backups.sort();
    if existing_backups.len() > 15 {
        let to_remove = existing_backups.len() - 15;
        for old in existing_backups.into_iter().take(to_remove) {
            let _ = fs::remove_file(old);
        }
    }

    Ok(())
}

/// Opens `credentialing.db` with strict SMB-safe SQLite PRAGMAs (NO WAL MODE).
pub fn open_connection(root_dir: &Path) -> Result<Connection, String> {
    let db_path = root_dir.join("credentialing.db");
    let conn = Connection::open(&db_path)
        .map_err(|e| format!("Failed to open SQLite database {:?}: {}", db_path, e))?;

    // Strict SMB Safety: NEVER enable WAL mode.
    conn.execute_batch(
        "PRAGMA journal_mode = DELETE;
         PRAGMA synchronous = FULL;
         PRAGMA busy_timeout = 5000;
         PRAGMA foreign_keys = ON;",
    )
    .map_err(|e| format!("Failed to configure SQLite PRAGMAs: {}", e))?;

    Ok(conn)
}

/// Applies the full schema and seeds default `settings` keys.
pub fn run_migrations(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS providers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            provider_type TEXT NOT NULL CHECK (provider_type IN ('MD', 'DO', 'CRNA')),
            status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Onboarding', 'Inactive')),
            first_name TEXT NOT NULL,
            middle_name TEXT DEFAULT '',
            last_name TEXT NOT NULL,
            suffix TEXT DEFAULT '',
            email TEXT NOT NULL,
            phone TEXT DEFAULT '',
            npi TEXT UNIQUE,
            folder_name TEXT NOT NULL UNIQUE,
            initial_appointment_date TEXT,
            last_reappointment_date TEXT,
            next_reappointment_due TEXT,
            tsca_json TEXT NOT NULL DEFAULT '{}',
            tsca_master_path TEXT NOT NULL DEFAULT '',
            tsca_master_updated_at TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS credentials (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
            category TEXT NOT NULL,
            label TEXT NOT NULL,
            license_number TEXT DEFAULT '',
            issuing_body TEXT DEFAULT '',
            coverage_limits TEXT DEFAULT '',
            issue_date TEXT,
            expiration_date TEXT,
            is_required_for_packet INTEGER NOT NULL DEFAULT 1,
            file_path TEXT DEFAULT '',
            status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Archived')),
            notes TEXT DEFAULT '',
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS psv_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
            credential_id INTEGER REFERENCES credentials(id) ON DELETE SET NULL,
            source_name TEXT NOT NULL,
            source_url TEXT DEFAULT '',
            verified_by TEXT NOT NULL,
            verified_date TEXT NOT NULL,
            verification_status TEXT NOT NULL CHECK (verification_status IN ('Clear', 'Flagged', 'Pending')),
            evidence_file_path TEXT DEFAULT '',
            notes TEXT DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS templates (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            provider_type TEXT NOT NULL CHECK (provider_type IN ('ALL', 'MD', 'CRNA')),
            cycle_type TEXT NOT NULL CHECK (cycle_type IN ('BOTH', 'INITIAL', 'RECREDENTIALING')),
            file_path TEXT NOT NULL,
            sort_order INTEGER NOT NULL DEFAULT 10,
            is_active INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS signing_cycles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
            cycle_type TEXT NOT NULL CHECK (cycle_type IN ('INITIAL', 'RECREDENTIALING')),
            status TEXT NOT NULL CHECK (status IN ('Staged', 'Sent_to_BoldSign', 'Completed')),
            staged_at TEXT NOT NULL,
            completed_at TEXT,
            missing_items_json TEXT DEFAULT '[]',
            signed_packet_path TEXT DEFAULT ''
        );
        "#,
    )
    .map_err(|e| format!("Schema migration failed: {}", e))?;

    let defaults = [
        ("facility_name", "Texas Surgical & Anesthesia Associates"),
        ("facility_address", "1200 Medical Parkway, Suite 300, Austin, TX 78701"),
        ("facility_phone", "(512) 555-0190"),
        ("medical_director_name", "Dr. Robert Chen, MD"),
        ("medical_director_email", "meddirector@example.com"),
        ("coo_name", "Sarah Jenkins, MHA"),
        ("coo_email", "coo@example.com"),
        ("coordinator_name", "Credentialing Coordinator"),
        ("coordinator_email", "credentialing@example.com"),
        ("alert_days_warning", "90"),
        ("alert_days_urgent", "30"),
    ];

    for (k, v) in &defaults {
        conn.execute(
            "INSERT OR IGNORE INTO settings (key, value) VALUES (?1, ?2)",
            rusqlite::params![k, v],
        )
        .map_err(|e| format!("Failed to seed setting {}: {}", k, e))?;
    }

    // Idempotent column migrations for existing databases
    let mut existing_cols = Vec::new();
    {
        let mut stmt = conn
            .prepare("PRAGMA table_info(providers)")
            .map_err(|e| format!("Failed inspecting providers table: {}", e))?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(|e| e.to_string())?;
        for r in rows.flatten() {
            existing_cols.push(r);
        }
    }
    if !existing_cols.iter().any(|c| c == "tsca_master_path") {
        conn.execute(
            "ALTER TABLE providers ADD COLUMN tsca_master_path TEXT NOT NULL DEFAULT ''",
            [],
        )
        .map_err(|e| format!("Failed adding tsca_master_path column: {}", e))?;
    }
    if !existing_cols.iter().any(|c| c == "tsca_master_updated_at") {
        conn.execute(
            "ALTER TABLE providers ADD COLUMN tsca_master_updated_at TEXT NOT NULL DEFAULT ''",
            [],
        )
        .map_err(|e| format!("Failed adding tsca_master_updated_at column: {}", e))?;
    }

    // Remove any legacy Word-doc TSCA template rows from earlier versions
    let _ = conn.execute(
        "DELETE FROM templates WHERE file_path LIKE '%TSCA_Application.docx%'",
        [],
    );

    Ok(())
}

/// Sanitizes a string for safe Windows folder and file names.
pub fn sanitize_name(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch);
        } else if ch.is_whitespace() {
            out.push('_');
        }
    }
    let trimmed = out.trim_matches('_').to_string();
    if trimmed.is_empty() {
        "Unnamed".to_string()
    } else {
        trimmed
    }
}
