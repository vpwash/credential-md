pub mod commands;
pub mod db;
pub mod models;
pub mod scanner;

use commands::AppState;
use std::sync::Mutex;
use tauri::{WebviewUrl, WebviewWindowBuilder};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 0. Clean up leftover CredTrack.exe.old from a prior self-update
    if let Ok(exe) = std::env::current_exe() {
        let old_exe = exe.with_extension("exe.old");
        if old_exe.exists() {
            let _ = std::fs::remove_file(&old_exe);
        }
    }

    // 1. Resolve portable root_dir relative to CredTrack.exe (or ./dev_workspace in dev)
    let root_dir = db::resolve_root_dir().expect("Failed to resolve CredTrack root directory");

    // 2. Isolate WebView2 cache to %LOCALAPPDATA%\CredTrack\WebView2 (SMB safety)
    let webview_data_dir = db::resolve_webview_data_dir();

    // 3. Auto-create portable folder structure
    db::ensure_directories(&root_dir).expect("Failed to initialize CredTrack folders");

    // 4. Daily auto-backup of credentialing.db (keep last 15)
    if let Err(err) = db::backup_database(&root_dir) {
        eprintln!("Warning: DB auto-backup skipped: {}", err);
    }

    // 5. Open SQLite with DELETE journal mode (NO WAL) and run schema migrations
    let conn = db::open_connection(&root_dir).expect("Failed to open SQLite database");
    db::run_migrations(&conn).expect("Failed to run SQLite migrations");

    let app_state = AppState {
        root_dir,
        webview_data_dir: webview_data_dir.clone(),
        db: Mutex::new(conn),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .manage(app_state)
        .setup(move |app| {
            // Create the main window programmatically with explicit WebView2 data_directory
            let _window = WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::App("index.html".into()),
            )
            .title("CredTrack — Provider Credentialing")
            .inner_size(1380.0, 880.0)
            .min_inner_size(1060.0, 700.0)
            .center()
            .data_directory(webview_data_dir.clone())
            .build()?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_app_info,
            commands::get_settings,
            commands::save_settings,
            commands::list_providers,
            commands::get_provider_detail,
            commands::save_provider,
            commands::delete_provider,
            commands::lookup_nppes_npi,
            commands::save_credential,
            commands::delete_credential,
            commands::attach_credential_file,
            commands::attach_credential_bytes,
            commands::log_psv_check,
            commands::list_psv_logs,
            commands::delete_psv_log,
            commands::open_external_url_and_copy,
            commands::list_templates,
            commands::save_template_record,
            commands::delete_template_record,
            commands::import_template_file,
            commands::write_template_bytes,
            commands::read_file_bytes,
            commands::read_external_file_bytes,
            commands::write_staging_file,
            commands::clear_provider_staging,
            commands::open_folder_in_explorer,
            commands::open_file_with_default_app,
            commands::list_provider_files,
            commands::generate_and_open_eml,
            commands::create_signing_cycle,
            commands::update_signing_cycle_status,
            commands::complete_signing_cycle,
            commands::export_master_roster_csv,
            commands::save_audit_binder_pdf,
            commands::import_tsca_master_file,
            commands::import_tsca_master_bytes,
            commands::import_blank_tsca_pdf,
            commands::get_blank_tsca_pdf_status,
            commands::add_archived_document,
            commands::delete_archived_document,
            commands::delete_archived_file,
            commands::check_github_release,
            commands::install_portable_update,
            commands::list_wia_scanners,
            commands::scan_wia_pages,
            commands::convert_image_file_to_pngs,
            commands::convert_image_bytes_to_png,
            commands::ocr_image_bytes,
            commands::add_archived_document_bytes,
        ])
        .run(tauri::generate_context!())
        .expect("Error while running CredTrack application");
}
