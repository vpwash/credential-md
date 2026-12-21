import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type {
  AddArchivedDocInput,
  AppInfo,
  Credential,
  FileEntry,
  GithubReleaseInfo,
  LogPsvInput,
  NppesResult,
  OcrPageResult,
  Provider,
  ProviderDetail,
  ProviderWithCredentials,
  PsvLog,
  SaveCredentialInput,
  SaveProviderInput,
  SaveTemplateInput,
  SettingsMap,
  SigningCycle,
  TemplateRecord,
  UpdatedCredPayload,
  WiaScannerDevice,
} from "./types";

export const api = {
  getAppInfo: () => invoke<AppInfo>("get_app_info"),
  getSettings: () => invoke<SettingsMap>("get_settings"),
  saveSettings: (settings: SettingsMap) =>
    invoke<SettingsMap>("save_settings", { settings }),

  listProviders: () => invoke<ProviderWithCredentials[]>("list_providers"),
  getProviderDetail: (providerId: number) =>
    invoke<ProviderDetail>("get_provider_detail", { providerId }),
  saveProvider: (input: SaveProviderInput) =>
    invoke<Provider>("save_provider", { input }),
  deleteProvider: (providerId: number, deleteFiles = false) =>
    invoke<void>("delete_provider", { providerId, deleteFiles }),
  lookupNppesNpi: (npi: string) =>
    invoke<NppesResult>("lookup_nppes_npi", { npi }),

  saveCredential: (input: SaveCredentialInput) =>
    invoke<Credential>("save_credential", { input }),
  deleteCredential: (credentialId: number) =>
    invoke<void>("delete_credential", { credentialId }),
  attachCredentialFile: (
    providerId: number,
    credentialId: number,
    sourceFilePath: string
  ) =>
    invoke<Credential>("attach_credential_file", {
      providerId,
      credentialId,
      sourceFilePath,
    }),
  attachCredentialBytes: (
    providerId: number,
    credentialId: number,
    originalFilename: string,
    bytes: Uint8Array
  ) =>
    invoke<Credential>("attach_credential_bytes", {
      providerId,
      credentialId,
      originalFilename,
      bytes: Array.from(bytes),
    }),

  logPsvCheck: (input: LogPsvInput) =>
    invoke<PsvLog>("log_psv_check", { input }),
  listPsvLogs: (providerId?: number) =>
    invoke<PsvLog[]>("list_psv_logs", { providerId: providerId ?? null }),
  deletePsvLog: (psvLogId: number) =>
    invoke<void>("delete_psv_log", { psvLogId }),
  openExternalUrlAndCopy: (url: string, textToCopy: string) =>
    invoke<void>("open_external_url_and_copy", { url, textToCopy }),

  listTemplates: () => invoke<TemplateRecord[]>("list_templates"),
  saveTemplateRecord: (input: SaveTemplateInput) =>
    invoke<TemplateRecord>("save_template_record", { input }),
  deleteTemplateRecord: (templateId: number) =>
    invoke<void>("delete_template_record", { templateId }),
  importTemplateFile: (
    sourceFilePath: string,
    name: string,
    providerType: string,
    cycleType: string,
    sortOrder: number,
    subfolder?: string
  ) =>
    invoke<TemplateRecord>("import_template_file", {
      sourceFilePath,
      name,
      providerType,
      cycleType,
      sortOrder,
      subfolder: subfolder ?? null,
    }),
  writeTemplateBytes: (relativePathInTemplates: string, bytes: Uint8Array) =>
    invoke<string>("write_template_bytes", {
      relativePathInTemplates,
      bytes: Array.from(bytes),
    }),
  readFileBytes: async (relativePath: string): Promise<Uint8Array> => {
    const arr = await invoke<number[]>("read_file_bytes", { relativePath });
    return new Uint8Array(arr);
  },
  readExternalFileBytes: async (sourceFilePath: string): Promise<Uint8Array> => {
    const arr = await invoke<number[]>("read_external_file_bytes", {
      sourceFilePath,
    });
    return new Uint8Array(arr);
  },
  writeStagingFile: (
    subFolder: string,
    filename: string,
    bytes: Uint8Array
  ) =>
    invoke<string>("write_staging_file", {
      subFolder,
      filename,
      bytes: Array.from(bytes),
    }),
  clearProviderStaging: (prefix: string) =>
    invoke<number>("clear_provider_staging", { prefix }),
  openFolderInExplorer: (relativePath: string) =>
    invoke<void>("open_folder_in_explorer", { relativePath }),
  openFileWithDefaultApp: (relativePath: string) =>
    invoke<void>("open_file_with_default_app", { relativePath }),
  listProviderFiles: (providerId: number) =>
    invoke<FileEntry[]>("list_provider_files", { providerId }),

  generateAndOpenEml: (
    to: string,
    cc: string,
    subject: string,
    body: string
  ) => invoke<string>("generate_and_open_eml", { to, cc, subject, body }),

  createSigningCycle: (
    providerId: number,
    cycleType: string,
    missingItemsJson: string
  ) =>
    invoke<SigningCycle>("create_signing_cycle", {
      providerId,
      cycleType,
      missingItemsJson,
    }),
  updateSigningCycleStatus: (cycleId: number, status: string) =>
    invoke<SigningCycle>("update_signing_cycle_status", { cycleId, status }),
  completeSigningCycle: (
    providerId: number,
    cycleId: number | null,
    signedPdfPath: string,
    updatedCredsPayload: UpdatedCredPayload[]
  ) =>
    invoke<ProviderDetail>("complete_signing_cycle", {
      providerId,
      cycleId,
      signedPdfPath,
      updatedCredsPayload,
    }),

  exportMasterRosterCsv: (destPath: string) =>
    invoke<string>("export_master_roster_csv", { destPath }),
  saveAuditBinderPdf: (destPath: string, bytes: Uint8Array) =>
    invoke<string>("save_audit_binder_pdf", {
      destPath,
      bytes: Array.from(bytes),
    }),

  importTscaMasterFile: (
    providerId: number,
    sourceFilePath: string,
    archiveExisting = true
  ) =>
    invoke<Provider>("import_tsca_master_file", {
      providerId,
      sourceFilePath,
      archiveExisting,
    }),
  importTscaMasterBytes: (
    providerId: number,
    bytes: Uint8Array,
    options?: { archiveExisting?: boolean; archiveLabel?: string }
  ) =>
    invoke<Provider>("import_tsca_master_bytes", {
      providerId,
      bytes: Array.from(bytes),
      archiveExisting: options?.archiveExisting ?? true,
      archiveLabel: options?.archiveLabel ?? null,
    }),
  importBlankTscaPdf: (sourceFilePath: string) =>
    invoke<FileEntry>("import_blank_tsca_pdf", { sourceFilePath }),
  getBlankTscaPdfStatus: () =>
    invoke<FileEntry | null>("get_blank_tsca_pdf_status"),
  addArchivedDocument: (input: AddArchivedDocInput) =>
    invoke<Credential>("add_archived_document", { input }),
  deleteArchivedDocument: (credentialId: number) =>
    invoke<void>("delete_archived_document", { credentialId }),
  deleteArchivedFile: (providerId: number, relativePath: string) =>
    invoke<void>("delete_archived_file", { providerId, relativePath }),
  checkGithubRelease: () => invoke<GithubReleaseInfo>("check_github_release"),
  installPortableUpdate: (downloadUrl: string) =>
    invoke<void>("install_portable_update", { downloadUrl }),

  listWiaScanners: () => invoke<WiaScannerDevice[]>("list_wia_scanners"),
  scanWiaPages: async (
    deviceId?: string | null,
    useFeeder = false,
    dpi = 200
  ): Promise<Uint8Array[]> => {
    const pages = await invoke<number[][]>("scan_wia_pages", {
      deviceId: deviceId ?? null,
      useFeeder,
      dpi,
    });
    return pages.map((p) => new Uint8Array(p));
  },
  convertImageFileToPngs: async (
    sourceFilePath: string
  ): Promise<Uint8Array[]> => {
    const pages = await invoke<number[][]>("convert_image_file_to_pngs", {
      sourceFilePath,
    });
    return pages.map((p) => new Uint8Array(p));
  },
  convertImageBytesToPng: async (bytes: Uint8Array): Promise<Uint8Array> => {
    const out = await invoke<number[]>("convert_image_bytes_to_png", {
      bytes: Array.from(bytes),
    });
    return new Uint8Array(out);
  },
  ocrImageBytes: (bytes: Uint8Array) =>
    invoke<OcrPageResult>("ocr_image_bytes", { bytes: Array.from(bytes) }),
  addArchivedDocumentBytes: (input: {
    provider_id: number;
    category: string;
    label: string;
    date_added: string;
    expiration_date?: string | null;
    notes?: string;
    bytes: Uint8Array;
  }) =>
    invoke<Credential>("add_archived_document_bytes", {
      providerId: input.provider_id,
      category: input.category,
      label: input.label,
      dateAdded: input.date_added,
      expirationDate: input.expiration_date ?? null,
      notes: input.notes ?? null,
      bytes: Array.from(input.bytes),
    }),

  // Native dialogs
  pickFile: async (
    title: string,
    filters?: { name: string; extensions: string[] }[]
  ): Promise<string | null> => {
    const selected = await open({
      title,
      multiple: false,
      directory: false,
      filters,
    });
    return typeof selected === "string" ? selected : null;
  },
  pickSavePath: async (
    title: string,
    defaultPath: string,
    filters?: { name: string; extensions: string[] }[]
  ): Promise<string | null> => {
    const selected = await save({
      title,
      defaultPath,
      filters,
    });
    return typeof selected === "string" ? selected : null;
  },
};
