# CredTrack — AI Agent Build Specification

## 1. Project Overview & Strict Guardrails

**CredTrack** is a portable, single-user Windows desktop application built with **Tauri v2** (Rust + React/TypeScript) that functions as a local-first medical provider credentialing filing system, expiration tracker, Primary Source Verification (PSV) logger, and **hybrid `.docx` + fillable `.pdf` packet generator** designed for an assisted handoff to **BoldSign**.

### Non-Negotiable Agent Guardrails
1. **True Portable Executable:** The app must run as a standalone `.exe` (`CredTrack.exe`) with no installer and no admin privileges.
2. **Relative Root Directory:** On launch, the app MUST resolve its data root to the exact folder containing `CredTrack.exe` (via `std::env::current_exe()`). In `tauri dev` mode, fall back to a local `./dev_workspace` folder. Do NOT store user data in `%APPDATA%`.
3. **WebView2 Cache Isolation (SMB Safety):** The `.exe` will live on a Windows network drive. You MUST explicitly configure WebView2's `data_directory` to `%LOCALAPPDATA%\CredTrack\WebView2` so browser cache files never write over the network share.
4. **SQLite Over SMB (NO WAL MODE):** Because `credentialing.db` sits on a network drive, you MUST use `rusqlite` (`bundled` feature) with:
   ```sql
   PRAGMA journal_mode = DELETE;
   PRAGMA synchronous = FULL;
   PRAGMA busy_timeout = 5000;
   PRAGMA foreign_keys = ON;
   ```
   **Never enable `WAL` mode.**
5. **Hybrid `.docx` + Fillable `.pdf` Pipeline:** MD/CRNA attestations and DOP templates are `.docx` files rendered with `docxtemplater` + `pizzip` using **double square bracket delimiters** (`[[` and `]]`) so BoldSign's double curly brace Text Tags (`{{sign|1|*}}`, `{{date|1|*}}`, etc.) pass through completely untouched. The Texas Standardized Credentialing Application (Form LHL234) is handled exclusively as a **fillable PDF** (no Word `.docx` TSCA packet): `Templates/TSCA/lhl234.pdf` provides both the full blank form for Initial packets and blank pages 8–12 for Recredentialing packets. When slicing pages 8–12 with `pdf-lib`, ALWAYS remove unwanted pages **in place** (`pdfDoc.removePage(i)` looping backward) and NEVER use `copyPages()` or `form.flatten()`, preserving the interactive AcroForm catalog for BoldSign auto-detection. Updating a provider's `TSCA_Master.pdf` archives the old application, copies the old application, removes current pages 8–12, and splices the new PDF in as pages 8–12.
6. **Do NOT Attempt Raw `.docx` XML Merging:** Do not write custom code to merge multiple `.docx` files into one `.docx`. Instead, stage numbered `.docx` and `.pdf` files into `Staging\` (e.g., `01_Required_Uploads_Cover.docx`, `02_Attestations_DOP.docx`, `03_TSCA_Recred_Pages_8_12.pdf` or `03_TSCA_Initial_Application.pdf`). BoldSign natively accepts mixed `.docx` and `.pdf` files in one envelope and combines them into a single sealed PDF.
7. **Archive, Never Overwrite:** When renewing a credential or completing a 3-year cycle, move superseded files to `Providers/<Provider_Folder>/Archive/<YYYY>/`. Never delete historical compliance files.

---

## 2. Tech Stack & Dependencies

### Backend (Rust / Tauri v2)
* `tauri` (v2) with `tauri-plugin-shell`, `tauri-plugin-dialog`, `tauri-plugin-clipboard-manager`
* `rusqlite` (`features = ["bundled"]`) — zero external DLLs
* `serde`, `serde_json` — IPC serialization
* `chrono` — date math, expiration windows, backup timestamps
* `reqwest` (`features = ["json"]`) — NPPES NPI Registry API lookup

### Frontend (React + TypeScript + Vite)
* `react`, `react-dom`, `typescript`
* `tailwindcss` — Modern light business UI (`#F8FAFC` app canvas, `#FFFFFF` cards, `#0F172A` primary text, `#E2E8F0` borders, Inter font)
* `lucide-react` — crisp operational icons
* `pizzip` + `docxtemplater` — client-side `.docx` template rendering with `[[...]]` delimiters
* `docx` — programmatic generation of the dynamic Page 1 "Required Uploads" Cover Sheet and 1-page PSV Summary Sheet
* `pdf-lib` — compiling active PDFs into a single **Surveyor Audit Binder** PDF

---

## 3. Portable Folder Structure (Auto-Created Next to `.exe`)

On startup, Rust checks for and creates any missing directories relative to `CredTrack.exe`:

```text
<EXE_DIR>\
├── CredTrack.exe
├── credentialing.db
├── Backups\                         # Auto-snapshot of credentialing.db on launch (keep last 15)
├── Templates\
│   ├── System\                      # Bundled starter .docx templates (copied on first run)
│   ├── TSCA\                        # Official blank fillable lhl234.pdf (for Initial packets)
│   ├── MD\                          # Configurable MD attestations, DOP, peer forms (.docx)
│   └── CRNA\                        # Configurable CRNA attestations, DOP, supervisory forms (.docx)
├── Staging\                         # Generated hybrid .docx + .pdf packets ready to drag into BoldSign
└── Providers\
    └── LastName_FirstName_MD\       # Sanitized folder name per provider
        ├── Active\                  # Current licenses, TSCA_Master.pdf, NPDB, signed packets, certs
        └── Archive\
            └── 2026\                # Superseded documents moved here automatically
```

---

## 4. SQLite Database Schema (`schema.sql`)

```sql
-- Global facility & default signer settings (Medical Director, COO, Organization)
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- Core provider roster & Texas Standardized Credentialing Application (TSCA) data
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
    initial_appointment_date TEXT,           -- YYYY-MM-DD
    last_reappointment_date TEXT,            -- YYYY-MM-DD
    next_reappointment_due TEXT,             -- YYYY-MM-DD (auto +3 years)
    tsca_json TEXT NOT NULL DEFAULT '{}',    -- Optional supplemental TSCA JSON fields
    tsca_master_path TEXT NOT NULL DEFAULT '',       -- Relative path to Providers/<folder>/Active/TSCA_Master.pdf
    tsca_master_updated_at TEXT NOT NULL DEFAULT '', -- ISO timestamp of last TSCA_Master.pdf import
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

-- Tracked licenses, certifications, and compliance documents
CREATE TABLE IF NOT EXISTS credentials (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
    category TEXT NOT NULL,                  -- 'TMB_LICENSE', 'BON_LICENSE', 'DEA', 'BOARD_CERT', 'NBCRNA', 'ACLS', 'BLS', 'MALPRACTICE_COI', 'NPDB', 'OIG_SAM', 'HOSPITAL_PRIVILEGES', 'PEER_REVIEW', 'SIGNED_PACKET', 'OTHER'
    label TEXT NOT NULL,                     -- Display name (e.g., "Texas Medical License")
    license_number TEXT DEFAULT '',
    issuing_body TEXT DEFAULT '',
    coverage_limits TEXT DEFAULT '',         -- Used for Malpractice COI (e.g., "$1M/$3M")
    issue_date TEXT,                         -- YYYY-MM-DD
    expiration_date TEXT,                    -- YYYY-MM-DD (NULL for non-expiring docs)
    is_required_for_packet INTEGER NOT NULL DEFAULT 1,
    file_path TEXT DEFAULT '',               -- Relative path from EXE_DIR (e.g., "Providers/Doe_Jane_MD/Active/ACLS_Exp_2027-04.pdf")
    status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Archived')),
    notes TEXT DEFAULT '',
    updated_at TEXT NOT NULL
);

-- Primary Source Verification (PSV) Audit Trail
CREATE TABLE IF NOT EXISTS psv_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
    credential_id INTEGER REFERENCES credentials(id) ON DELETE SET NULL,
    source_name TEXT NOT NULL,               -- e.g., 'TMB', 'Texas BON', 'NPDB', 'NBCRNA', 'OIG LEIE', 'SAM.gov', 'DEA'
    source_url TEXT DEFAULT '',
    verified_by TEXT NOT NULL,
    verified_date TEXT NOT NULL,             -- YYYY-MM-DD
    verification_status TEXT NOT NULL CHECK (verification_status IN ('Clear', 'Flagged', 'Pending')),
    evidence_file_path TEXT DEFAULT '',      -- Relative path to saved PDF printout
    notes TEXT DEFAULT ''
);

-- Configurable .docx templates mapped to provider types and cycle types
CREATE TABLE IF NOT EXISTS templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,                      -- e.g., "MD Delineation of Privileges"
    provider_type TEXT NOT NULL CHECK (provider_type IN ('ALL', 'MD', 'CRNA')),
    cycle_type TEXT NOT NULL CHECK (cycle_type IN ('BOTH', 'INITIAL', 'RECREDENTIALING')),
    file_path TEXT NOT NULL,                 -- Relative path inside Templates\
    sort_order INTEGER NOT NULL DEFAULT 10,
    is_active INTEGER NOT NULL DEFAULT 1
);

-- Signing cycle history for BoldSign tracking
CREATE TABLE IF NOT EXISTS signing_cycles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider_id INTEGER NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
    cycle_type TEXT NOT NULL CHECK (cycle_type IN ('INITIAL', 'RECREDENTIALING')),
    status TEXT NOT NULL CHECK (status IN ('Staged', 'Sent_to_BoldSign', 'Completed')),
    staged_at TEXT NOT NULL,
    completed_at TEXT,
    missing_items_json TEXT DEFAULT '[]',    -- Snapshot of certs requested on Page 1
    signed_packet_path TEXT DEFAULT ''
);
```

### Default Seeded `settings` Keys
* `facility_name`, `facility_address`, `facility_phone`
* `medical_director_name`, `medical_director_email`
* `coo_name`, `coo_email`
* `coordinator_name`, `coordinator_email` (used as default `verified_by` in PSV logs)
* `alert_days_warning` (`90`), `alert_days_urgent` (`30`)

---

## 5. Rust Backend Architecture (`src-tauri/src/`)

### Startup Sequence (`main.rs` / `lib.rs`)
1. Resolve `root_dir`: parent directory of `std::env::current_exe()` (or `./dev_workspace` in debug builds).
2. Configure WebView2 `data_directory` to `%LOCALAPPDATA%\CredTrack\WebView2`.
3. Create directories: `Backups`, `Templates/TSCA`, `Templates/MD`, `Templates/CRNA`, `Staging`, `Providers`.
4. If `credentialing.db` exists, copy it to `Backups/credentialing_YYYY-MM-DD_HHMMSS.db` (if no backup exists for today) and prune backups older than the 15 most recent files.
5. Open SQLite connection, apply `DELETE` journal PRAGMAs, and run migrations.

### Required Tauri IPC Commands
* **Providers & Roster:** `list_providers`, `get_provider_detail`, `save_provider`, `lookup_nppes_npi(npi: String)` (calls `https://npiregistry.cms.hhs.gov/api/?version=2.1&number={npi}`).
* **Credentials & Files:** `save_credential`, `attach_credential_file(provider_id, credential_id, source_file_path)` (copies file into `Providers/<folder>/Active/` with clean naming like `ACLS_Exp_2027-04-15.pdf`; if an existing file is attached to that credential, moves old file to `Archive/<YYYY>/` first).
* **PSV & Launchers:** `log_psv_check`, `list_psv_logs`, `open_external_url_and_copy(url, text_to_copy)`.
* **Templates & Staging:** `list_templates`, `import_template_file`, `read_file_bytes(relative_path)`, `write_staging_file(filename, bytes)`, `clear_provider_staging(prefix)`, `open_folder_in_explorer(relative_path)`.
* **Email Drafts:** `generate_and_open_eml(to, cc, subject, body)` — writes a temporary `.eml` file with `X-Unsent: 1` header and opens it via Windows shell so Outlook/default mail client pops open a ready-to-send draft.
* **Cycle Completion:** `complete_signing_cycle(cycle_id, signed_pdf_path, updated_creds_payload)` — files the signed PDF into `Active\`, archives prior cycle packet, updates all attached credentials/expiration dates, and advances `next_reappointment_due` by 3 years.
* **Exports:** `export_master_roster_csv(dest_path)`, `save_audit_binder_pdf(dest_path, bytes)`.

---

## 6. Hybrid `.docx` + Fillable `.pdf` Packet Engine & BoldSign Handoff

### Delimiter & Tag Strategy
Configure `docxtemplater` strictly with:
```ts
const doc = new Docxtemplater(zip, {
  delimiters: { start: '[[', end: ']]' },
  paragraphLoop: true,
  linebreaks: true,
  nullGetter: () => '',
});
```
This guarantees BoldSign's Text Tags inside any `.docx` template remain intact:
* **Signer 1 (Provider):** `{{sign|1|*}}`, `{{date|1|*}}`, `{{init|1|*}}`, `{{text|1|}}`
* **Signer 2 (Medical Director):** `{{sign|2|*}}`, `{{date|2|*}}`
* **Signer 3 (COO):** `{{sign|3|*}}`, `{{date|3|*}}`

*(All BoldSign tags in `.docx` templates should be formatted in white font so they are invisible until BoldSign converts them.)*

### Standard `[[Placeholder]]` Dictionary Passed to Every `.docx` Template
* **Provider Core:** `[[full_name]]`, `[[first_name]]`, `[[middle_name]]`, `[[last_name]]`, `[[provider_type]]`, `[[email]]`, `[[phone]]`, `[[npi]]`
* **Credentials (Auto-flattened):** `[[tmb_license_number]]`, `[[tmb_license_exp]]`, `[[bon_license_number]]`, `[[bon_license_exp]]`, `[[dea_number]]`, `[[dea_exp]]`, `[[board_cert_number]]`, `[[board_cert_exp]]`, `[[acls_exp]]`, `[[bls_exp]]`, `[[malpractice_carrier]]`, `[[malpractice_limits]]`, `[[malpractice_exp]]`
* **Facility & Signers:** `[[facility_name]]`, `[[facility_address]]`, `[[medical_director_name]]`, `[[coo_name]]`, `[[cycle_type]]`, `[[today_date]]`, `[[reappointment_due_date]]`
* **TSCA Fields:** All flattened keys from `providers.tsca_json` (e.g., `[[tsca_dob]]`, `[[tsca_ssn_last4]]`, `[[tsca_home_address]]`, `[[tsca_med_school]]`, `[[tsca_residency]]`, `[[tsca_grad_year]]`).
* **Dynamic Missing/Expiring Certs Array:** `[[#requested_attachments]]` ... `[[label]] (Status: [[status_note]])` ... `[[/requested_attachments]]`

### One-Click "Generate Signing Packet" Workflow
When the user clicks **Generate Signing Packet** (choosing `Initial` or `Recredentialing`):
1. **Scan Expirables:** Identify all required credentials for this provider that are **Missing**, **Expired**, or **Expiring within 120 days** (user can toggle checkboxes to add/remove items from the request list).
2. **Generate `01_Required_Uploads_Cover.docx`:** Programmatically created via `docx` library. Displays provider name, cycle type, instructions, and a clean bordered table listing *only* the requested certifications (e.g., ACLS, BLS, Malpractice COI) with generous whitespace boxes on the right where the user can drop BoldSign **Attachment** fields in 15 seconds.
3. **Render Selected `.docx` Templates & Prepare Fillable TSCA PDF:** Loop through active MD/CRNA `.docx` templates matching `provider_type` and `cycle_type`, filling all `[[...]]` fields via `docxtemplater`. Then append the blank fillable TSCA PDF from `Templates/TSCA/lhl234.pdf`:
   * **For `RECREDENTIALING`:** Validate `Templates/TSCA/lhl234.pdf` exists and has ≥ 12 pages. Load with `PDFDocument.load(bytes)`, remove pages outside indices `7..=11` **in place** (looping backward with `removePage(i)` — never `copyPages()` and never `form.flatten()`), and save as `03_TSCA_Recred_Pages_8_12.pdf`.
   * **For `INITIAL`:** Copy `Templates/TSCA/lhl234.pdf` (if present) into `Staging/<LastName>_<YYYY-MM-DD>/03_TSCA_Initial_Application.pdf`.
   * Staged files:
     * `01_Required_Uploads_Cover.docx`
     * `02_Attestations_and_Privileges.docx`
     * `03_TSCA_Recred_Pages_8_12.pdf` *(Recredentialing)* or `03_TSCA_Initial_Application.pdf` *(Initial)*
4. **Assisted BoldSign Handoff Modal + Automation:**
   * Record a `Staged` entry in `signing_cycles`.
   * Automatically open `Staging\<LastName>_<YYYY-MM-DD>\` in Windows Explorer.
   * Display the **BoldSign Handoff Drawer** with the 4-step hybrid checklist:
     1. Drag all staged `.docx` and `.pdf` files together into BoldSign **Create New Document**.
     2. Add Signer 1 (Provider), Signer 2 (Medical Director), and Signer 3 (COO) in sequential order.
     3. On the Configure Fields screen, click **Convert** (for Word Text Tags) and click **Create** on the auto-detect banner (for the PDF's fillable fields on pages 8–12).
     4. Drag required **Attachment** fields onto Page 1 and click **Send**.
     * **Signer 1:** Provider Name + Email
     * **Signer 2:** Medical Director Name + Email
     * **Signer 3:** COO Name + Email
     * **Document Title & Email Message** (pre-filled with the exact list of certs to attach)
   * Button: **Open BoldSign (Create New Document)** → launches `https://app.boldsign.com/document/create/` in default browser.
   * Button: **Mark as Sent to BoldSign**.

---

## 7. UI Screens & Feature Breakdown

### Layout Shell
* **Left Sidebar (`240px`):** Dashboard, Providers, Expirations & Alerts, Templates, Settings.
* **Top Header:** Quick search bar, **"Add Provider"** button, and **"Export Roster CSV"** button.
* **Color Coding for Expirations:**
  * Red badge: Expired or Missing
  * Amber badge: Expiring in ≤ 30 days
  * Yellow badge: Expiring in 31–90 days
  * Green badge: Current (> 90 days)

### Screen 1: Compliance Dashboard
* **Summary KPIs:** Total Active Providers (MD / CRNA split), Expiring Soon (≤ 90 days), Overdue/Missing, Packets In-Progress.
* **Action Queue Table:** Sorted by soonest expiration date. Each row has two inline actions:
  * **Draft Reminder (`.eml`):** Generates and opens a pre-addressed Outlook draft asking the provider for the specific expiring item.
  * **Verify (PSV):** Copies license/NPI/DEA number to clipboard and opens the relevant portal (TMB, Texas BON, NPDB, NBCRNA, OIG LEIE, SAM.gov).

### Screen 2: Provider Profile (Tabbed View)
1. **Overview & Credentials Tab:**
   * Grid of all tracked credentials (TMB/BON, DEA, NPDB, Board/NBCRNA, ACLS, BLS, Malpractice COI, OIG/SAM, Privileges).
   * Drag-and-drop file attachment on any row (auto-archives previous file).
   * Top-right primary CTA: **Generate Signing Packet** + **Complete Returned Packet** + **Export Surveyor Audit Binder (PDF)**.
2. **TSCA & Profile Data Tab:**
   * Structured form storing all Texas Standardized Credentialing Application fields (Demographics, Education, Training, Board/Licensing, Malpractice History, Peer References, Practice Info).
   * **"Auto-Fill from NPI"** button at the top (queries NPPES API).
   * Data persists in `tsca_json` so 3-year recredentialing reuses everything without re-typing.
3. **PSV Audit Log Tab:**
   * Chronological table of all verification checks + **"Log Verification"** modal (captures source, date, verifier, Clear/Flagged status, and attaches PDF printout).
   * **"Generate PSV Summary (.docx)"** button for audit binders.
4. **Files & Archive Tab:**
   * Clean file browser of `Active\` and `Archive\` folders with one-click "Open File" and "Open in Explorer".

### Screen 3: "Return from BoldSign" (Complete Cycle) Modal
* Triggered when the COO finishes signing and the user downloads the completed PDF + uploaded attachments from BoldSign.
* **Step 1:** Drop the final sealed **Signed Packet PDF** → auto-files into `Active\` and archives previous cycle packet.
* **Step 2:** Drop each returned attachment (e.g., new ACLS card, BLS card, Malpractice COI), map it to the matching credential dropdown, and type the new expiration date.
* **Step 3:** Click **Complete Cycle** → archives superseded certs, updates expiration dates, marks `signing_cycles` as `Completed`, advances `next_reappointment_due` by 3 years, and offers to clear `Staging\`.

### Screen 4: Template Manager
* Manage `.docx` templates for **TSCA**, **MD**, and **CRNA** (Initial vs. Recredentialing).
* Add/import `.docx` files, toggle active status, set sort order, and open directly in Microsoft Word for quick edits.
* Includes a **Copyable Placeholder Cheat Sheet** panel showing all `[[...]]` data fields and `{{...}}` BoldSign Text Tags so creating/editing Word templates is effortless.

---

## 8. Phased Build Plan for the AI Agent

Execute in these 5 verifiable milestones:

1. **Phase 1 — Portable Skeleton & DB:** Initialize Tauri v2 + React + Tailwind. Implement `current_exe()` root resolution, `%LOCALAPPDATA%` WebView2 cache override, auto-folder creation, SQLite `DELETE` journal mode, startup auto-backup, and full schema migration.
2. **Phase 2 — Provider Roster, NPPES & Credential Tracker:** Build Provider CRUD, NPPES NPI API lookup, TSCA JSON editor, Credential CRUD with drag-and-drop file filing + automatic `Archive\YYYY\` rotation, and Dashboard expiration alerts + `.eml` draft generator.
3. **Phase 3 — PSV Audit Logger & Launchers:** Build one-click PSV portal launchers (copy ID + open URL), PSV log CRUD, and 1-page PSV Summary `.docx` export.
4. **Phase 4 — All-Word Packet Engine & BoldSign Handoff:** Implement Template Manager, `docxtemplater` (`[[...]]`) renderer, programmatic `01_Required_Uploads_Cover.docx` generator, Staging folder handoff drawer, and the "Return from BoldSign" cycle-completion workflow.
5. **Phase 5 — Exports & Portable Build Verification:** Implement Master Roster CSV export and `pdf-lib` Surveyor Audit Binder export. Run `cargo tauri build`, copy `CredTrack.exe` alone into a fresh test folder, and verify zero-install startup, folder creation, `.docx` generation (confirming `{{sign|1|*}}` tags remain intact), and `.eml` launching.