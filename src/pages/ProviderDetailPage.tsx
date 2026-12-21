import { useEffect, useState } from "react";
import {
  ArrowLeft,
  FileSignature,
  CheckCircle2,
  BookOpen,
  Upload,
  Plus,
  ExternalLink,
  Mail,
  FolderOpen,
  FileText,
  Search,
  Loader2,
  Pencil,
  Trash2,
  ShieldCheck,
  Save,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  FileCheck2,
  Archive,
  Layers,
  ScanLine,
} from "lucide-react";
import { api } from "../api";
import type {
  Credential,
  FileEntry,
  ProviderDetail,
  ProviderStatus,
  ProviderType,
  SettingsMap,
  TemplateRecord,
  TscaData,
} from "../types";
import {
  CREDENTIAL_CATEGORIES,
  PSV_PORTALS,
  formatDateUs,
  formatProviderFullName,
  getCredentialSeverity,
  getPortalForCategory,
  todayYmd,
} from "../utils/dates";
import { generatePsvSummaryDocx } from "../utils/docxEngine";
import { buildSurveyorAuditBinderPdf } from "../utils/auditBinder";
import {
  buildMasterTscaFromTransfer,
  extractTscaDataFromPdf,
  extractTscaDataFromScannedPages,
  getTscaTemplateFields,
  inspectTscaPdf,
  populateMasterTscaFromFields,
  spliceTscaMasterPages8to12,
  type ExtractedTscaField,
  type TscaExtractionResult,
  type TscaPdfInfo,
  type TscaTemplateField,
} from "../utils/tscaPdf";
import {
  buildPdfFromPngPages,
  isConvertibleImageFilename,
} from "../utils/imageToPdf";
import { StatusBadge } from "../components/StatusBadge";
import { GeneratePacketModal } from "../components/GeneratePacketModal";
import { ReturnFromBoldSignModal } from "../components/ReturnFromBoldSignModal";
import { LogPsvModal } from "../components/LogPsvModal";
import { TscaTransferReviewModal } from "../components/TscaTransferReviewModal";
import { TscaFormFieldsEditor } from "../components/TscaFormFieldsEditor";
import { ScanDocumentModal } from "../components/ScanDocumentModal";

interface ProviderDetailPageProps {
  providerId: number;
  settings: SettingsMap;
  templates: TemplateRecord[];
  onBack: () => void;
  onDataChanged: () => void;
  onNotify: (msg: string) => void;
}

type ProfileTab = "credentials" | "tsca" | "psv" | "files";

export function ProviderDetailPage({
  providerId,
  settings,
  templates,
  onBack,
  onDataChanged,
  onNotify,
}: ProviderDetailPageProps) {
  const [detail, setDetail] = useState<ProviderDetail | null>(null);
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [tab, setTab] = useState<ProfileTab>("credentials");
  const [loading, setLoading] = useState(true);

  // Modals
  const [showPacketModal, setShowPacketModal] = useState(false);
  const [showReturnModal, setShowReturnModal] = useState(false);
  const [showPsvModal, setShowPsvModal] = useState(false);
  const [psvInitialSource, setPsvInitialSource] = useState<string | undefined>();
  const [psvInitialCredId, setPsvInitialCredId] = useState<number | null>(null);
  const [editingCred, setEditingCred] = useState<Partial<Credential> | null>(null);
  const [dragOverCredId, setDragOverCredId] = useState<number | null>(null);
  const [exportingBinder, setExportingBinder] = useState(false);

  // Master TSCA PDF state
  const [tscaPdfInfo, setTscaPdfInfo] = useState<TscaPdfInfo | null>(null);
  const [tscaDragOver, setTscaDragOver] = useState(false);
  const [tscaUploading, setTscaUploading] = useState(false);
  const [openingTscaPdf, setOpeningTscaPdf] = useState(false);
  const [showManualTsca, setShowManualTsca] = useState(false);
  const [tscaFieldSchema, setTscaFieldSchema] = useState<TscaTemplateField[]>(
    []
  );
  const [blankTemplateBytes, setBlankTemplateBytes] =
    useState<Uint8Array | null>(null);
  const [loadingTscaSchema, setLoadingTscaSchema] = useState(false);
  const [tscaFieldValues, setTscaFieldValues] = useState<
    Record<string, string>
  >({});
  const [tscaFieldsDirty, setTscaFieldsDirty] = useState(false);
  const [pendingTscaTransfer, setPendingTscaTransfer] = useState<{
    filename: string;
    uploadedBytes: Uint8Array;
    blankTemplateBytes: Uint8Array;
    extraction: TscaExtractionResult;
  } | null>(null);
  const [applyingTscaTransfer, setApplyingTscaTransfer] = useState(false);

  // Add Archived Document modal state
  const [showAddArchivedModal, setShowAddArchivedModal] = useState(false);
  const [archivedForm, setArchivedForm] = useState({
    category: "TSCA_APPLICATION",
    label: "",
    date_added: todayYmd(),
    expiration_date: "",
    notes: "",
    source_file_path: "",
  });
  const [savingArchived, setSavingArchived] = useState(false);
  const [pendingArchiveDelete, setPendingArchiveDelete] = useState<{
    kind: "record" | "file";
    label: string;
    credentialId?: number;
    relativePath?: string;
  } | null>(null);
  const [deletingArchive, setDeletingArchive] = useState(false);
  const [showDeleteProviderModal, setShowDeleteProviderModal] = useState(false);
  const [deleteProviderFiles, setDeleteProviderFiles] = useState(true);
  const [deletingProvider, setDeletingProvider] = useState(false);

  // Direct WIA Scanner modal state
  const [scanTarget, setScanTarget] = useState<
    | { kind: "credential"; cred: Credential }
    | { kind: "tsca_initial" }
    | { kind: "tsca_pages_8_12" }
    | { kind: "archive" }
    | null
  >(null);
  const [scanProgressLabel, setScanProgressLabel] = useState<string | null>(null);

  // TSCA & Profile form state
  const [profileForm, setProfileForm] = useState<{
    provider_type: ProviderType;
    status: ProviderStatus;
    first_name: string;
    middle_name: string;
    last_name: string;
    suffix: string;
    email: string;
    phone: string;
    npi: string;
    initial_appointment_date: string;
    last_reappointment_date: string;
    next_reappointment_due: string;
  } | null>(null);
  const [tscaForm, setTscaForm] = useState<TscaData>({});
  const [npiLoading, setNpiLoading] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  const warningDays = Number(settings.alert_days_warning || 90);
  const urgentDays = Number(settings.alert_days_urgent || 30);

  const loadDetail = async () => {
    setLoading(true);
    try {
      const d = await api.getProviderDetail(providerId);
      setDetail(d);
      setProfileForm({
        provider_type: d.provider.provider_type,
        status: d.provider.status,
        first_name: d.provider.first_name,
        middle_name: d.provider.middle_name || "",
        last_name: d.provider.last_name,
        suffix: d.provider.suffix || "",
        email: d.provider.email,
        phone: d.provider.phone || "",
        npi: d.provider.npi || "",
        initial_appointment_date: d.provider.initial_appointment_date || "",
        last_reappointment_date: d.provider.last_reappointment_date || "",
        next_reappointment_due: d.provider.next_reappointment_due || "",
      });
      let parsedTsca: TscaData = {};
      try {
        parsedTsca = JSON.parse(d.provider.tsca_json || "{}");
        setTscaForm(parsedTsca);
      } catch {
        setTscaForm({});
      }
      const savedFormFields =
        parsedTsca.form_fields && typeof parsedTsca.form_fields === "object"
          ? { ...parsedTsca.form_fields }
          : {};
      setTscaFieldValues(savedFormFields);
      setTscaFieldsDirty(false);

      const f = await api.listProviderFiles(providerId);
      setFiles(f);

      if (d.provider.tsca_master_path) {
        try {
          const pdfBytes = await api.readFileBytes(d.provider.tsca_master_path);
          const info = await inspectTscaPdf(pdfBytes);
          setTscaPdfInfo(info);

          // If provider already has a populated Master TSCA PDF from prior import
          // but form_fields wasn't saved yet, hydrate editable fields from it.
          if (
            Object.keys(savedFormFields).length === 0 &&
            info.filledFieldCount > 0
          ) {
            try {
              const blankBytes = await getBlankTemplateBytes();
              const existing = await extractTscaDataFromPdf(
                pdfBytes,
                blankBytes
              );
              if (existing.extractedFields.length > 0) {
                const hydrated: Record<string, string> = {};
                for (const ef of existing.extractedFields) {
                  hydrated[ef.name] = ef.value;
                }
                setTscaFieldValues(hydrated);
              }
            } catch {
              // Non-fatal
            }
          }
        } catch {
          setTscaPdfInfo(null);
        }
      } else {
        setTscaPdfInfo(null);
      }
    } catch (err) {
      onNotify(`Failed loading provider: ${String(err)}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDetail();
  }, [providerId]);

  // Load Form LHL234 editable field schema once when TSCA tab is opened
  useEffect(() => {
    if (tab !== "tsca" || tscaFieldSchema.length > 0) {
      return;
    }
    let cancelled = false;
    setLoadingTscaSchema(true);
    (async () => {
      try {
        const blankBytes = await getBlankTemplateBytes();
        const schema = await getTscaTemplateFields(blankBytes);
        if (!cancelled) {
          setBlankTemplateBytes(blankBytes);
          setTscaFieldSchema(schema);
        }
      } catch (err) {
        if (!cancelled) {
          onNotify(`Failed loading Form LHL234 field layout: ${String(err)}`);
        }
      } finally {
        if (!cancelled) {
          setLoadingTscaSchema(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tab, tscaFieldSchema.length]);

  const handleAttachClick = async (cred: Credential) => {
    const picked = await api.pickFile(`Attach file for ${cred.label}`, [
      {
        name: "Documents & Scanned Images",
        extensions: ["pdf", "bmp", "png", "jpg", "jpeg", "tif", "tiff", "docx"],
      },
    ]);
    if (!picked) return;
    try {
      if (isConvertibleImageFilename(picked)) {
        const pngs = await api.convertImageFileToPngs(picked);
        const pdfBytes = await buildPdfFromPngPages(pngs);
        await api.attachCredentialBytes(
          providerId,
          cred.id,
          `${cred.category}.pdf`,
          pdfBytes
        );
        onNotify(
          `Converted scanned image (${pngs.length} pg) to PDF and attached to ${cred.label}`
        );
      } else {
        await api.attachCredentialFile(providerId, cred.id, picked);
        onNotify(`Attached file to ${cred.label} (previous version archived if present)`);
      }
      await loadDetail();
      onDataChanged();
    } catch (err) {
      onNotify(`Attach failed: ${String(err)}`);
    }
  };

  const handleDropOnCred = async (e: React.DragEvent, cred: Credential) => {
    e.preventDefault();
    setDragOverCredId(null);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      if (isConvertibleImageFilename(file.name)) {
        const png = await api.convertImageBytesToPng(buf);
        const pdfBytes = await buildPdfFromPngPages([png]);
        await api.attachCredentialBytes(
          providerId,
          cred.id,
          file.name.replace(/\.[^.]+$/, ".pdf"),
          pdfBytes
        );
        onNotify(`Converted "${file.name}" to PDF and filed into Active/ for ${cred.label}`);
      } else {
        await api.attachCredentialBytes(providerId, cred.id, file.name, buf);
        onNotify(`Filed "${file.name}" into Active/ for ${cred.label}`);
      }
      await loadDetail();
      onDataChanged();
    } catch (err) {
      onNotify(`Drop upload failed: ${String(err)}`);
    }
  };

  const handleScanComplete = async (pngPages: Uint8Array[]) => {
    if (!scanTarget || pngPages.length === 0) return;
    setScanProgressLabel(null);

    if (scanTarget.kind === "credential") {
      setScanProgressLabel("Converting scanned pages to PDF...");
      const pdfBytes = await buildPdfFromPngPages(pngPages);
      await api.attachCredentialBytes(
        providerId,
        scanTarget.cred.id,
        `${scanTarget.cred.category}_Scanned.pdf`,
        pdfBytes
      );
      setScanTarget(null);
      setScanProgressLabel(null);
      onNotify(
        `Scanned ${pngPages.length} page(s) to PDF and filed for ${scanTarget.cred.label}`
      );
      await loadDetail();
      onDataChanged();
      return;
    }

    if (scanTarget.kind === "tsca_pages_8_12") {
      if (!detail?.provider.tsca_master_path) {
        throw new Error("A Master TSCA PDF is required before scanning pages 8–12.");
      }
      setScanProgressLabel("Converting pages 8–12 to PDF (no OCR)...");
      const newPagesPdf = await buildPdfFromPngPages(pngPages);
      const existingBytes = await api.readFileBytes(
        detail.provider.tsca_master_path
      );
      const merged = await spliceTscaMasterPages8to12(
        existingBytes,
        newPagesPdf
      );
      await api.importTscaMasterBytes(providerId, merged.bytes, {
        archiveExisting: true,
        archiveLabel: `Archived Master TSCA Application (Reappointment ${todayYmd()})`,
      });
      setScanTarget(null);
      setScanProgressLabel(null);
      onNotify(
        `Archived previous Master TSCA and replaced pages 8–12 with ${merged.insertedCount} scanned page(s)`
      );
      await loadDetail();
      onDataChanged();
      return;
    }

    if (scanTarget.kind === "tsca_initial") {
      setScanProgressLabel("Building PDF from scanned pages...");
      const [blankTemplateBytes, scannedPdfBytes] = await Promise.all([
        getBlankTemplateBytes(),
        buildPdfFromPngPages(pngPages),
      ]);
      const extraction = await extractTscaDataFromScannedPages(
        pngPages,
        blankTemplateBytes,
        (pagePng) => api.ocrImageBytes(pagePng),
        (done, total) =>
          setScanProgressLabel(
            `Running local Windows OCR on TSCA page ${done} of ${total} (skipping pages 8–12)...`
          )
      );
      setScanTarget(null);
      setScanProgressLabel(null);
      setPendingTscaTransfer({
        filename: `Scanned_TSCA_${todayYmd()}.pdf`,
        uploadedBytes: scannedPdfBytes,
        blankTemplateBytes,
        extraction,
      });
      return;
    }

    if (scanTarget.kind === "archive") {
      setScanProgressLabel("Converting scanned pages to PDF...");
      const pdfBytes = await buildPdfFromPngPages(pngPages);
      await api.addArchivedDocumentBytes({
        provider_id: providerId,
        category: archivedForm.category,
        label: archivedForm.label.trim() || `Scanned ${archivedForm.category}`,
        date_added: archivedForm.date_added || todayYmd(),
        expiration_date: archivedForm.expiration_date || null,
        notes: archivedForm.notes,
        bytes: pdfBytes,
      });
      setScanTarget(null);
      setScanProgressLabel(null);
      setShowAddArchivedModal(false);
      setArchivedForm({
        category: "TSCA_APPLICATION",
        label: "",
        date_added: todayYmd(),
        expiration_date: "",
        notes: "",
        source_file_path: "",
      });
      onNotify(`Scanned ${pngPages.length} page(s) to PDF and added to Archive`);
      await loadDetail();
      onDataChanged();
    }
  };

  const getBlankTemplateBytes = async (): Promise<Uint8Array> => {
    const status = await api.getBlankTscaPdfStatus();
    if (status) {
      return api.readFileBytes(status.relative_path);
    }
    const resp = await fetch("/lhl234.pdf");
    if (!resp.ok) {
      throw new Error(
        "Blank fillable Form LHL234 (lhl234.pdf) was not found. Import lhl234.pdf in the Templates tab first."
      );
    }
    const buf = new Uint8Array(await resp.arrayBuffer());
    await api.writeTemplateBytes("TSCA/lhl234.pdf", buf);
    return buf;
  };

  const startInitialTscaTransfer = async (
    uploadedBytes: Uint8Array,
    filename: string
  ) => {
    setTscaUploading(true);
    try {
      const blankTemplateBytes = await getBlankTemplateBytes();
      const extraction = await extractTscaDataFromPdf(
        uploadedBytes,
        blankTemplateBytes
      );
      setPendingTscaTransfer({
        filename,
        uploadedBytes,
        blankTemplateBytes,
        extraction,
      });
    } catch (err) {
      onNotify(`Failed reading uploaded TSCA PDF: ${String(err)}`);
    } finally {
      setTscaUploading(false);
    }
  };

  const handleConfirmTscaTransfer = async (
    confirmedFields: ExtractedTscaField[],
    syncProfileHints: boolean
  ) => {
    if (!pendingTscaTransfer) return;
    setApplyingTscaTransfer(true);
    try {
      const built = await buildMasterTscaFromTransfer(
        pendingTscaTransfer.blankTemplateBytes,
        pendingTscaTransfer.uploadedBytes,
        confirmedFields
      );

      // Do NOT archive the blank starter template on initial transfer;
      // archive only if replacing an already-populated Master TSCA.
      const shouldArchivePrior = Boolean(
        detail?.provider.tsca_master_path &&
          tscaPdfInfo &&
          !tscaPdfInfo.isBlankTemplate
      );

      await api.importTscaMasterBytes(providerId, built.bytes, {
        archiveExisting: shouldArchivePrior,
        archiveLabel: shouldArchivePrior
          ? `Archived Master TSCA Application (${todayYmd()})`
          : undefined,
      });

      // Always persist the extracted fields into the provider's editable TSCA application fields
      const newFormFields: Record<string, string> = {};
      for (const f of confirmedFields) {
        if (f.page >= 8 && f.page <= 12) continue;
        if (f.value && f.value !== "false") {
          newFormFields[f.name] = f.value;
        }
      }

      if (profileForm) {
        const mergedTsca: TscaData = {
          ...tscaForm,
          form_fields: newFormFields,
        };
        if (
          syncProfileHints &&
          Object.keys(pendingTscaTransfer.extraction.profileHints).length > 0
        ) {
          for (const [k, v] of Object.entries(
            pendingTscaTransfer.extraction.profileHints
          )) {
            if (typeof v === "string" && v && !mergedTsca[k]) {
              mergedTsca[k] = v;
            }
          }
        }
        await api.saveProvider({
          id: providerId,
          provider_type: profileForm.provider_type,
          status: profileForm.status,
          first_name: profileForm.first_name,
          middle_name: profileForm.middle_name,
          last_name: profileForm.last_name,
          suffix: profileForm.suffix,
          email: profileForm.email,
          phone: profileForm.phone,
          npi: profileForm.npi.trim() || null,
          initial_appointment_date:
            profileForm.initial_appointment_date || null,
          last_reappointment_date: profileForm.last_reappointment_date || null,
          next_reappointment_due: profileForm.next_reappointment_due || null,
          tsca_json: JSON.stringify(mergedTsca),
        });
      }

      setPendingTscaTransfer(null);
      onNotify(
        `Populated ${built.appliedFieldCount} editable TSCA field(s)${
          built.replacedPages8to12 ? " and replaced pages 8–12" : ""
        }. Raw upload discarded.`
      );
      await loadDetail();
      onDataChanged();
    } catch (err) {
      onNotify(`TSCA transfer failed: ${String(err)}`);
    } finally {
      setApplyingTscaTransfer(false);
    }
  };

  /**
   * Dynamically populates the blank fillable Form LHL234 PDF from the provider's
   * current editable TSCA fields (pages 1–7 & 13–20), splices in the provider's
   * uploaded pages 8–12 verbatim, writes Active/TSCA_Master.pdf (without archiving),
   * and opens it in the default PDF viewer.
   */
  const handleViewMasterTscaPdf = async () => {
    setOpeningTscaPdf(true);
    try {
      const blankBytes = await getBlankTemplateBytes();
      const existingMasterBytes = detail?.provider.tsca_master_path
        ? await api.readFileBytes(detail.provider.tsca_master_path)
        : null;

      // Persist any unsaved edits first
      if (tscaFieldsDirty && profileForm) {
        const mergedTsca: TscaData = {
          ...tscaForm,
          form_fields: tscaFieldValues,
        };
        await api.saveProvider({
          id: providerId,
          provider_type: profileForm.provider_type,
          status: profileForm.status,
          first_name: profileForm.first_name,
          middle_name: profileForm.middle_name,
          last_name: profileForm.last_name,
          suffix: profileForm.suffix,
          email: profileForm.email,
          phone: profileForm.phone,
          npi: profileForm.npi.trim() || null,
          initial_appointment_date:
            profileForm.initial_appointment_date || null,
          last_reappointment_date: profileForm.last_reappointment_date || null,
          next_reappointment_due: profileForm.next_reappointment_due || null,
          tsca_json: JSON.stringify(mergedTsca),
        });
        setTscaForm(mergedTsca);
        setTscaFieldsDirty(false);
      }

      const built = await populateMasterTscaFromFields(
        blankBytes,
        existingMasterBytes,
        tscaFieldValues
      );

      const saved = await api.importTscaMasterBytes(providerId, built.bytes, {
        archiveExisting: false,
      });

      const info = await inspectTscaPdf(built.bytes);
      setTscaPdfInfo(info);
      await api.openFileWithDefaultApp(saved.tsca_master_path);
    } catch (err) {
      onNotify(`Failed generating populated TSCA PDF: ${String(err)}`);
    } finally {
      setOpeningTscaPdf(false);
    }
  };

  const handleSaveTscaFields = async () => {
    if (!profileForm) return;
    setSavingProfile(true);
    try {
      const mergedTsca: TscaData = {
        ...tscaForm,
        form_fields: tscaFieldValues,
      };
      await api.saveProvider({
        id: providerId,
        provider_type: profileForm.provider_type,
        status: profileForm.status,
        first_name: profileForm.first_name,
        middle_name: profileForm.middle_name,
        last_name: profileForm.last_name,
        suffix: profileForm.suffix,
        email: profileForm.email,
        phone: profileForm.phone,
        npi: profileForm.npi.trim() || null,
        initial_appointment_date: profileForm.initial_appointment_date || null,
        last_reappointment_date: profileForm.last_reappointment_date || null,
        next_reappointment_due: profileForm.next_reappointment_due || null,
        tsca_json: JSON.stringify(mergedTsca),
      });

      // Keep Active/TSCA_Master.pdf synced with edited fields + uploaded pages 8–12
      try {
        const blankBytes = await getBlankTemplateBytes();
        const existingMasterBytes = detail?.provider.tsca_master_path
          ? await api.readFileBytes(detail.provider.tsca_master_path)
          : null;
        const built = await populateMasterTscaFromFields(
          blankBytes,
          existingMasterBytes,
          tscaFieldValues
        );
        await api.importTscaMasterBytes(providerId, built.bytes, {
          archiveExisting: false,
        });
      } catch {
        // Non-fatal: fields are still saved in SQLite and will populate on View PDF
      }

      setTscaFieldsDirty(false);
      await loadDetail();
      onDataChanged();
      onNotify("Saved edited TSCA fields and updated Master TSCA PDF");
    } catch (err) {
      onNotify(`Failed saving TSCA fields: ${String(err)}`);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleImportTscaMasterClick = async () => {
    const picked = await api.pickFile(
      "Select Provider TSCA PDF to Transfer into Master TSCA (Form LHL234)",
      [{ name: "PDF Documents", extensions: ["pdf"] }]
    );
    if (!picked) return;
    setTscaUploading(true);
    try {
      const uploadedBytes = await api.readExternalFileBytes(picked);
      const filename = picked.split(/[\\/]/).pop() || "TSCA.pdf";
      await startInitialTscaTransfer(uploadedBytes, filename);
    } catch (err) {
      onNotify(`TSCA PDF import failed: ${String(err)}`);
      setTscaUploading(false);
    }
  };

  const handleUpdateTscaPages8to12Click = async () => {
    if (!detail?.provider.tsca_master_path) {
      onNotify("A Master TSCA PDF is required before updating pages 8–12.");
      return;
    }
    const picked = await api.pickFile(
      "Select Reappointment Pages 8–12 PDF (Archives Entire Old Master TSCA)",
      [{ name: "PDF Documents", extensions: ["pdf"] }]
    );
    if (!picked) return;
    setTscaUploading(true);
    try {
      const existingBytes = await api.readFileBytes(
        detail.provider.tsca_master_path
      );
      const newPagesBytes = await api.readExternalFileBytes(picked);
      const merged = await spliceTscaMasterPages8to12(
        existingBytes,
        newPagesBytes
      );
      // Archive the ENTIRE previous TSCA_Master.pdf (including old pages 8–12, as-is) before saving the updated Master
      await api.importTscaMasterBytes(providerId, merged.bytes, {
        archiveExisting: true,
        archiveLabel: `Archived Master TSCA Application (Reappointment ${todayYmd()})`,
      });
      onNotify(
        `Archived entire previous Master TSCA (including old pages 8–12) and replaced pages 8–12 (${merged.pageCount} total pages)`
      );
      await loadDetail();
      onDataChanged();
    } catch (err) {
      onNotify(`Failed updating Master TSCA pages 8–12: ${String(err)}`);
    } finally {
      setTscaUploading(false);
    }
  };

  const handleDropTscaMaster = async (e: React.DragEvent) => {
    e.preventDefault();
    setTscaDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      onNotify("Please drop a .pdf file for the Master TSCA (Form LHL234).");
      return;
    }
    try {
      const droppedBytes = new Uint8Array(await file.arrayBuffer());
      // If Master TSCA is still blank (or missing), run Initial TSCA Transfer (extract data + replace pages 8–12, discard raw upload).
      // If Master TSCA is already populated, run 3-Year Reappointment Pages 8–12 replacement (archive entire old Master TSCA as-is).
      if (
        detail?.provider.tsca_master_path &&
        tscaPdfInfo &&
        !tscaPdfInfo.isBlankTemplate &&
        tscaPdfInfo.pageCount >= 12
      ) {
        setTscaUploading(true);
        const existingBytes = await api.readFileBytes(
          detail.provider.tsca_master_path
        );
        const merged = await spliceTscaMasterPages8to12(
          existingBytes,
          droppedBytes
        );
        await api.importTscaMasterBytes(providerId, merged.bytes, {
          archiveExisting: true,
          archiveLabel: `Archived Master TSCA Application (Reappointment ${todayYmd()})`,
        });
        onNotify(
          `Archived entire previous Master TSCA (including old pages 8–12) and spliced "${file.name}" (${merged.insertedCount} pages) as pages 8–12`
        );
        await loadDetail();
        onDataChanged();
        setTscaUploading(false);
      } else {
        await startInitialTscaTransfer(droppedBytes, file.name);
      }
    } catch (err) {
      onNotify(`TSCA PDF update failed: ${String(err)}`);
      setTscaUploading(false);
    }
  };

  const handleConfirmDeleteProvider = async () => {
    if (!detail) return;
    setDeletingProvider(true);
    try {
      const fullName = formatProviderFullName(detail.provider);
      await api.deleteProvider(providerId, deleteProviderFiles);
      setShowDeleteProviderModal(false);
      onNotify(
        `Deleted provider ${fullName}${
          deleteProviderFiles ? " and removed folder on disk" : ""
        }`
      );
      onDataChanged();
      onBack();
    } catch (err) {
      onNotify(`Failed deleting provider: ${String(err)}`);
    } finally {
      setDeletingProvider(false);
    }
  };

  const handleConfirmDeleteArchive = async () => {
    if (!pendingArchiveDelete) return;
    setDeletingArchive(true);
    try {
      if (
        pendingArchiveDelete.kind === "record" &&
        pendingArchiveDelete.credentialId !== undefined
      ) {
        await api.deleteArchivedDocument(pendingArchiveDelete.credentialId);
      } else if (
        pendingArchiveDelete.kind === "file" &&
        pendingArchiveDelete.relativePath
      ) {
        await api.deleteArchivedFile(
          providerId,
          pendingArchiveDelete.relativePath
        );
      }
      onNotify(`Deleted archived document "${pendingArchiveDelete.label}"`);
      setPendingArchiveDelete(null);
      await loadDetail();
      onDataChanged();
    } catch (err) {
      onNotify(`Failed deleting archived document: ${String(err)}`);
    } finally {
      setDeletingArchive(false);
    }
  };

  const handleSaveArchivedDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!archivedForm.source_file_path || !archivedForm.label.trim()) {
      onNotify("Please choose a file and enter a document label.");
      return;
    }
    setSavingArchived(true);
    try {
      await api.addArchivedDocument({
        provider_id: providerId,
        category: archivedForm.category,
        label: archivedForm.label.trim(),
        date_added: archivedForm.date_added || todayYmd(),
        expiration_date: archivedForm.expiration_date || null,
        notes: archivedForm.notes,
        source_file_path: archivedForm.source_file_path,
      });
      setShowAddArchivedModal(false);
      setArchivedForm({
        category: "TSCA_APPLICATION",
        label: "",
        date_added: todayYmd(),
        expiration_date: "",
        notes: "",
        source_file_path: "",
      });
      await loadDetail();
      onDataChanged();
      onNotify("Archived document added to provider record");
    } catch (err) {
      onNotify(`Failed adding archived document: ${String(err)}`);
    } finally {
      setSavingArchived(false);
    }
  };

  const handleSaveCredential = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCred) return;
    try {
      await api.saveCredential({
        id: editingCred.id ?? null,
        provider_id: providerId,
        category: editingCred.category || "OTHER",
        label: editingCred.label || "Document",
        license_number: editingCred.license_number || "",
        issuing_body: editingCred.issuing_body || "",
        coverage_limits: editingCred.coverage_limits || "",
        issue_date: editingCred.issue_date || null,
        expiration_date: editingCred.expiration_date || null,
        is_required_for_packet: editingCred.is_required_for_packet ?? true,
        notes: editingCred.notes || "",
      });
      setEditingCred(null);
      await loadDetail();
      onDataChanged();
      onNotify("Credential saved");
    } catch (err) {
      onNotify(`Failed saving credential: ${String(err)}`);
    }
  };

  const handleSaveProfileAndTsca = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileForm) return;
    setSavingProfile(true);
    try {
      await api.saveProvider({
        id: providerId,
        provider_type: profileForm.provider_type,
        status: profileForm.status,
        first_name: profileForm.first_name,
        middle_name: profileForm.middle_name,
        last_name: profileForm.last_name,
        suffix: profileForm.suffix,
        email: profileForm.email,
        phone: profileForm.phone,
        npi: profileForm.npi.trim() || null,
        initial_appointment_date: profileForm.initial_appointment_date || null,
        last_reappointment_date: profileForm.last_reappointment_date || null,
        next_reappointment_due: profileForm.next_reappointment_due || null,
        tsca_json: JSON.stringify({
          ...tscaForm,
          form_fields: tscaFieldValues,
        }),
      });
      await loadDetail();
      onDataChanged();
      onNotify("Provider profile & TSCA data saved");
    } catch (err) {
      onNotify(`Save failed: ${String(err)}`);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAutoFillNpi = async () => {
    if (!profileForm?.npi.trim()) {
      onNotify("Enter a 10-digit NPI first.");
      return;
    }
    setNpiLoading(true);
    try {
      const res = await api.lookupNppesNpi(profileForm.npi);
      setProfileForm((prev) =>
        prev
          ? {
              ...prev,
              first_name: res.first_name || prev.first_name,
              middle_name: res.middle_name || prev.middle_name,
              last_name: res.last_name || prev.last_name,
              phone: res.phone || prev.phone,
            }
          : prev
      );
      setTscaForm((prev) => ({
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
        state_license_state: res.state_license_state || prev.state_license_state,
      }));
      onNotify(`Auto-filled from NPPES Registry for NPI ${res.npi}`);
    } catch (err) {
      onNotify(`NPPES lookup failed: ${String(err)}`);
    } finally {
      setNpiLoading(false);
    }
  };

  const handleGeneratePsvSummary = async () => {
    if (!detail) return;
    try {
      const bytes = await generatePsvSummaryDocx(
        detail.provider,
        detail.psv_logs,
        settings
      );
      const fname = `PSV_Summary_${detail.provider.last_name}_${todayYmd()}.docx`;
      const rel = await api.writeStagingFile(
        `${detail.provider.last_name}_PSV`,
        fname,
        bytes
      );
      onNotify(`Generated ${fname} in Staging`);
      await api.openFileWithDefaultApp(rel);
    } catch (err) {
      onNotify(`Failed generating PSV Summary: ${String(err)}`);
    }
  };

  const handleExportAuditBinder = async () => {
    if (!detail) return;
    const defaultName = `Audit_Binder_${detail.provider.last_name}_${todayYmd()}.pdf`;
    const dest = await api.pickSavePath(
      "Save Surveyor Audit Binder PDF",
      defaultName,
      [{ name: "PDF Document", extensions: ["pdf"] }]
    );
    if (!dest) return;

    setExportingBinder(true);
    try {
      const { bytes, includedCount, skippedFiles } =
        await buildSurveyorAuditBinderPdf(detail, settings);
      await api.saveAuditBinderPdf(dest, bytes);
      const skipNote =
        skippedFiles.length > 0 ? ` (${skippedFiles.length} non-PDF skipped)` : "";
      onNotify(
        `Surveyor Audit Binder saved with cover page + ${includedCount} PDF(s)${skipNote}`
      );
    } catch (err) {
      onNotify(`Audit Binder export failed: ${String(err)}`);
    } finally {
      setExportingBinder(false);
    }
  };

  if (loading || !detail || !profileForm) {
    return (
      <div className="p-12 text-center text-sm text-slate-500">
        Loading provider profile...
      </div>
    );
  }

  const { provider, credentials, psv_logs } = detail;
  const activeCreds = credentials.filter((c) => c.status === "Active");
  const archivedCreds = credentials.filter((c) => c.status === "Archived");

  return (
    <div className="space-y-5">
      {/* Back + Header Bar */}
      <div className="bg-white rounded-xl border border-[#E2E8F0] p-5 shadow-2xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <button
              onClick={onBack}
              className="mt-1 p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              title="Back to Providers"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <div className="flex items-center gap-2.5">
                <h1 className="text-xl font-bold text-[#0F172A]">
                  {formatProviderFullName(provider)}
                </h1>
                <span
                  className={`px-2 py-0.5 rounded-full text-xs font-medium border ${
                    provider.status === "Active"
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : provider.status === "Onboarding"
                      ? "bg-blue-50 text-blue-700 border-blue-200"
                      : "bg-slate-100 text-slate-600 border-slate-200"
                  }`}
                >
                  {provider.status}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                <span>NPI: {provider.npi || "Not set"}</span>
                <span>Email: {provider.email}</span>
                <span>
                  Next Reappointment:{" "}
                  <strong className="text-slate-700">
                    {formatDateUs(provider.next_reappointment_due, "Not set")}
                  </strong>
                </span>
                <span className="font-mono text-[11px] text-slate-400">
                  Providers/{provider.folder_name}
                </span>
              </div>
            </div>
          </div>

          {/* Primary CTAs */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setShowPacketModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 shadow-xs cursor-pointer"
            >
              <FileSignature className="w-4 h-4" />
              Generate Signing Packet
            </button>
            <button
              onClick={() => setShowReturnModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              Complete Returned Packet
            </button>
            <button
              onClick={handleExportAuditBinder}
              disabled={exportingBinder}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
            >
              {exportingBinder ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <BookOpen className="w-4 h-4 text-slate-500" />
              )}
              Export Audit Binder (PDF)
            </button>
            <button
              onClick={() => {
                setDeleteProviderFiles(true);
                setShowDeleteProviderModal(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 cursor-pointer"
              title="Delete this provider"
            >
              <Trash2 className="w-4 h-4" />
              Delete
            </button>
          </div>
        </div>

        {/* Tabs */}
        <div className="mt-5 pt-3 border-t border-[#E2E8F0] flex items-center gap-1">
          {[
            { id: "credentials", label: `Overview & Credentials (${activeCreds.length})` },
            { id: "tsca", label: "TSCA & Profile Data" },
            { id: "psv", label: `PSV Audit Log (${psv_logs.length})` },
            { id: "files", label: `Files & Archive (${files.length})` },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as ProfileTab)}
              className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                tab === t.id
                  ? "bg-blue-50 text-blue-700"
                  : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Prominent Master TSCA PDF (Form LHL234) Upload / Dropzone Card */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setTscaDragOver(true);
        }}
        onDragLeave={() => setTscaDragOver(false)}
        onDrop={handleDropTscaMaster}
        className={`rounded-xl border p-4 transition-colors shadow-2xs ${
          tscaDragOver
            ? "bg-blue-50 border-blue-500 ring-2 ring-blue-300"
            : provider.tsca_master_path
            ? tscaPdfInfo && tscaPdfInfo.pageCount < 12
              ? "bg-amber-50/60 border-amber-300"
              : "bg-white border-[#E2E8F0]"
            : "bg-slate-50 border-dashed border-slate-300"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                provider.tsca_master_path
                  ? tscaPdfInfo && tscaPdfInfo.pageCount < 12
                    ? "bg-amber-100 text-amber-700"
                    : "bg-emerald-50 text-emerald-700"
                  : "bg-blue-50 text-blue-700"
              }`}
            >
              {provider.tsca_master_path ? (
                tscaPdfInfo && tscaPdfInfo.pageCount < 12 ? (
                  <AlertTriangle className="w-5 h-5" />
                ) : (
                  <FileCheck2 className="w-5 h-5" />
                )
              ) : (
                <Upload className="w-5 h-5" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Master TSCA PDF (Texas Form LHL234)
                </h2>
                {provider.tsca_master_path ? (
                  tscaPdfInfo && tscaPdfInfo.pageCount < 12 ? (
                    <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                      Too Short ({tscaPdfInfo.pageCount} pages — need ≥ 12)
                    </span>
                  ) : tscaPdfInfo?.isBlankTemplate ? (
                    <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                      Blank Starter TSCA · Ready for Initial Upload
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Populated · Ready for 3-Year Reappointment
                    </span>
                  )
                ) : (
                  <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-red-50 text-red-700 border border-red-200">
                    Not Initialized
                  </span>
                )}
              </div>
              {provider.tsca_master_path ? (
                <div className="mt-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs text-slate-600">
                    <span className="font-mono text-[11px] text-slate-500">
                      Active/TSCA_Master.pdf
                    </span>
                    {tscaPdfInfo && (
                      <span>
                        <strong>{tscaPdfInfo.pageCount}</strong> pages ·{" "}
                        <strong>{tscaPdfInfo.filledFieldCount}</strong> /{" "}
                        {tscaPdfInfo.fieldCount} fields populated
                      </span>
                    )}
                    {provider.tsca_master_updated_at && (
                      <span>
                        Updated:{" "}
                        <strong>{formatDateUs(provider.tsca_master_updated_at)}</strong>
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {tscaPdfInfo?.isBlankTemplate
                      ? "Upload or drop the provider's scanned/OCR TSCA PDF to transfer data into pages 1–7 & 13–20, replace pages 8–12 verbatim, and discard the raw upload."
                      : "On 3-year reappointment, upload or drop new pages 8–12 to archive this entire Master TSCA (as-is) and replace pages 8–12."}
                  </p>
                </div>
              ) : (
                <p className="mt-1 text-xs text-slate-500">
                  Drag and drop the provider&apos;s TSCA PDF here (or click Upload) to transfer data into{" "}
                  <code className="font-mono">Active/TSCA_Master.pdf</code> and replace pages 8–12.
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {provider.tsca_master_path && (
              <button
                type="button"
                onClick={handleViewMasterTscaPdf}
                disabled={openingTscaPdf}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
              >
                {openingTscaPdf ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ExternalLink className="w-3.5 h-3.5" />
                )}
                {openingTscaPdf
                  ? "Building PDF..."
                  : tscaPdfInfo?.isBlankTemplate &&
                    Object.keys(tscaFieldValues).length === 0
                  ? "View Blank PDF"
                  : "View Populated PDF"}
              </button>
            )}
            <button
              type="button"
              onClick={() => setTab("tsca")}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5" />
              Edit TSCA Fields
            </button>
            <button
              type="button"
              onClick={() =>
                setScanTarget(
                  provider.tsca_master_path && !tscaPdfInfo?.isBlankTemplate
                    ? { kind: "tsca_pages_8_12" }
                    : { kind: "tsca_initial" }
                )
              }
              disabled={tscaUploading}
              title={
                provider.tsca_master_path && !tscaPdfInfo?.isBlankTemplate
                  ? "Scan reappointment pages 8–12 directly from your scanner (no OCR)"
                  : "Scan initial TSCA directly from your scanner (local OCR runs only on pages 1–7 & 13–20)"
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50 cursor-pointer"
            >
              <ScanLine className="w-3.5 h-3.5" />
              {provider.tsca_master_path && !tscaPdfInfo?.isBlankTemplate
                ? "Scan Pages 8–12"
                : "Scan Initial TSCA"}
            </button>
            {provider.tsca_master_path && !tscaPdfInfo?.isBlankTemplate && (
              <button
                type="button"
                onClick={handleUpdateTscaPages8to12Click}
                disabled={tscaUploading}
                title="Archives the entire current Master TSCA (including old pages 8–12) as-is, then replaces pages 8–12 with the new PDF"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
              >
                {tscaUploading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Layers className="w-3.5 h-3.5" />
                )}
                Upload Reappointment Pages 8–12
              </button>
            )}
            <button
              type="button"
              onClick={handleImportTscaMasterClick}
              disabled={tscaUploading}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg disabled:opacity-50 cursor-pointer ${
                provider.tsca_master_path && !tscaPdfInfo?.isBlankTemplate
                  ? "text-slate-700 bg-white border border-[#E2E8F0] hover:bg-slate-50"
                  : "text-white bg-blue-700 hover:bg-blue-800"
              }`}
            >
              {tscaUploading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              {provider.tsca_master_path && !tscaPdfInfo?.isBlankTemplate
                ? "Re-Transfer Full TSCA"
                : "Upload & Transfer Initial TSCA"}
            </button>
          </div>
        </div>
      </div>

      {/* TAB 1: Overview & Credentials */}
      {tab === "credentials" && (
        <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Tracked Credentials & Compliance Documents
              </h2>
              <p className="text-xs text-slate-500">
                Drag and drop a PDF/image onto any row to file it into Active\ (superseded files auto-archive to Archive\{new Date().getFullYear()}\).
              </p>
            </div>
            <button
              onClick={() =>
                setEditingCred({
                  category: "OTHER",
                  label: "",
                  is_required_for_packet: true,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Credential
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Credential</th>
                  <th className="py-3 px-4">Number / Details</th>
                  <th className="py-3 px-4">Expiration</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Active File</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] text-sm">
                {activeCreds.map((cred) => {
                  const sev = getCredentialSeverity(cred, warningDays, urgentDays);
                  const isDragOver = dragOverCredId === cred.id;
                  return (
                    <tr
                      key={cred.id}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOverCredId(cred.id);
                      }}
                      onDragLeave={() => setDragOverCredId(null)}
                      onDrop={(e) => handleDropOnCred(e, cred)}
                      className={`transition-colors ${
                        isDragOver ? "bg-blue-50 ring-2 ring-inset ring-blue-400" : "hover:bg-slate-50/70"
                      }`}
                    >
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-800">
                          {cred.label}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {cred.issuing_body || cred.category}
                          {cred.coverage_limits ? ` · ${cred.coverage_limits}` : ""}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-700">
                        {cred.license_number || "—"}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium text-slate-700">
                        {formatDateUs(cred.expiration_date, "—")}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge severity={sev.severity} label={sev.label} />
                      </td>
                      <td className="py-3 px-4 text-xs">
                        {cred.file_path ? (
                          <button
                            onClick={() => api.openFileWithDefaultApp(cred.file_path)}
                            className="inline-flex items-center gap-1 text-blue-700 hover:underline font-medium cursor-pointer max-w-[190px] truncate"
                            title={cred.file_path}
                          >
                            <FileText className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              {cred.file_path.split("/").pop()}
                            </span>
                          </button>
                        ) : (
                          <span className="text-slate-400 italic">
                            Drop file here
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            onClick={() => setScanTarget({ kind: "credential", cred })}
                            className="p-1.5 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded-md cursor-pointer"
                            title="Scan Document Directly to PDF (WIA Scanner)"
                          >
                            <ScanLine className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleAttachClick(cred)}
                            className="p-1.5 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded-md cursor-pointer"
                            title="Attach / Replace File (Auto-converts BMP/JPG/PNG/TIF to PDF; archives old file)"
                          >
                            <Upload className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setEditingCred(cred)}
                            className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md cursor-pointer"
                            title="Edit Credential"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={async () => {
                              const portal = getPortalForCategory(cred.category);
                              const id =
                                cred.license_number ||
                                provider.npi ||
                                provider.last_name;
                              await api.openExternalUrlAndCopy(portal.url, id);
                              onNotify(`Copied "${id}" & opened ${portal.sourceName}`);
                              setPsvInitialSource(portal.sourceName);
                              setPsvInitialCredId(cred.id);
                            }}
                            className="p-1.5 text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 rounded-md cursor-pointer"
                            title="Verify (PSV): Copy ID & Open Portal"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={async () => {
                              await api.generateAndOpenEml(
                                provider.email,
                                settings.coordinator_email || "",
                                `Update Needed: ${cred.label}`,
                                `Hello ${provider.first_name},\n\nPlease send an updated copy of your ${cred.label}.\n\nThank you,\n${settings.coordinator_name || "Credentialing Team"}`
                              );
                              onNotify(`Opened email draft for ${cred.label}`);
                            }}
                            className="p-1.5 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded-md cursor-pointer"
                            title="Draft Reminder (.eml)"
                          >
                            <Mail className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={async () => {
                              await api.deleteCredential(cred.id);
                              await loadDetail();
                              onDataChanged();
                            }}
                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md cursor-pointer"
                            title="Delete Row"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: TSCA & Profile Data */}
      {tab === "tsca" && (
        <div className="space-y-5">
          <TscaFormFieldsEditor
            blankTemplateBytes={blankTemplateBytes}
            schema={tscaFieldSchema}
            loadingSchema={loadingTscaSchema}
            values={tscaFieldValues}
            dirty={tscaFieldsDirty}
            saving={savingProfile}
            openingPdf={openingTscaPdf}
            onChangeField={(name, value) => {
              setTscaFieldValues((prev) => {
                const next = { ...prev };
                if (value === "" || value === "false") {
                  delete next[name];
                } else {
                  next[name] = value;
                }
                return next;
              });
              setTscaFieldsDirty(true);
            }}
            onSave={handleSaveTscaFields}
            onViewPdf={handleViewMasterTscaPdf}
          />

          <form
            onSubmit={handleSaveProfileAndTsca}
            className="bg-white rounded-xl border border-[#E2E8F0] p-6 shadow-2xs space-y-6"
          >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E2E8F0]">
            <div>
              <h2 className="text-base font-semibold text-[#0F172A]">
                Core Provider Profile & Optional TSCA Data
              </h2>
              <p className="text-xs text-slate-500">
                Your imported <code className="font-mono">TSCA_Master.pdf</code> above is the primary source of truth for TSCA forms. Core profile fields below populate your MD/CRNA Word templates.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleAutoFillNpi}
                disabled={npiLoading}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50 cursor-pointer"
              >
                {npiLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Search className="w-3.5 h-3.5" />
                )}
                Auto-Fill from NPI
              </button>
              <button
                type="submit"
                disabled={savingProfile}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {savingProfile ? "Saving..." : "Save Profile"}
              </button>
            </div>
          </div>

          {/* Core Identity & Appointment Dates */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">First Name</label>
              <input
                type="text"
                value={profileForm.first_name}
                onChange={(e) => setProfileForm({ ...profileForm, first_name: e.target.value })}
                className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Middle Name</label>
              <input
                type="text"
                value={profileForm.middle_name}
                onChange={(e) => setProfileForm({ ...profileForm, middle_name: e.target.value })}
                className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Last Name</label>
              <input
                type="text"
                value={profileForm.last_name}
                onChange={(e) => setProfileForm({ ...profileForm, last_name: e.target.value })}
                className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">NPI</label>
              <input
                type="text"
                value={profileForm.npi}
                onChange={(e) => setProfileForm({ ...profileForm, npi: e.target.value })}
                className="w-full px-3 py-1.5 text-sm font-mono border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Provider Type</label>
              <select
                value={profileForm.provider_type}
                onChange={(e) => setProfileForm({ ...profileForm, provider_type: e.target.value as ProviderType })}
                className="w-full px-3 py-1.5 text-sm bg-white border border-[#E2E8F0] rounded-lg"
              >
                <option value="MD">MD</option>
                <option value="DO">DO</option>
                <option value="CRNA">CRNA</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
              <select
                value={profileForm.status}
                onChange={(e) => setProfileForm({ ...profileForm, status: e.target.value as ProviderStatus })}
                className="w-full px-3 py-1.5 text-sm bg-white border border-[#E2E8F0] rounded-lg"
              >
                <option value="Active">Active</option>
                <option value="Onboarding">Onboarding</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
              <input
                type="email"
                value={profileForm.email}
                onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
                className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
              <input
                type="text"
                value={profileForm.phone}
                onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Initial Appt Date</label>
              <input
                type="date"
                value={profileForm.initial_appointment_date}
                onChange={(e) => setProfileForm({ ...profileForm, initial_appointment_date: e.target.value })}
                className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Last Reappt Date</label>
              <input
                type="date"
                value={profileForm.last_reappointment_date}
                onChange={(e) => setProfileForm({ ...profileForm, last_reappointment_date: e.target.value })}
                className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Next Reappt Due</label>
              <input
                type="date"
                value={profileForm.next_reappointment_due}
                onChange={(e) => setProfileForm({ ...profileForm, next_reappointment_due: e.target.value })}
                className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">CAQH ID</label>
              <input
                type="text"
                value={tscaForm.caqh_id || ""}
                onChange={(e) => setTscaForm({ ...tscaForm, caqh_id: e.target.value })}
                className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
              />
            </div>
          </div>

          {/* Secondary / Optional Manual TSCA JSON Fields (Collapsible) */}
          <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
            <button
              type="button"
              onClick={() => setShowManualTsca((v) => !v)}
              className="w-full px-4 py-3 bg-[#F8FAFC] flex items-center justify-between text-left hover:bg-slate-100/70 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2">
                {showManualTsca ? (
                  <ChevronDown className="w-4 h-4 text-slate-500" />
                ) : (
                  <ChevronRight className="w-4 h-4 text-slate-500" />
                )}
                <span className="text-xs font-semibold text-slate-700">
                  Optional Manual TSCA Supplemental Fields (tsca_json)
                </span>
              </div>
              <span className="text-[11px] text-slate-400">
                Secondary — imported TSCA_Master.pdf is the primary source of truth
              </span>
            </button>

            {showManualTsca && (
              <div className="p-4 space-y-5 border-t border-[#E2E8F0]">
                {/* Demographics & Practice */}
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
                    Demographics & Practice Info
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Date of Birth</label>
                      <input
                        type="date"
                        value={tscaForm.dob || ""}
                        onChange={(e) => setTscaForm({ ...tscaForm, dob: e.target.value })}
                        className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">SSN (Last 4)</label>
                      <input
                        type="text"
                        maxLength={4}
                        value={tscaForm.ssn_last4 || ""}
                        onChange={(e) => setTscaForm({ ...tscaForm, ssn_last4: e.target.value })}
                        className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Specialty / Taxonomy</label>
                      <input
                        type="text"
                        value={tscaForm.specialty || ""}
                        onChange={(e) => setTscaForm({ ...tscaForm, specialty: e.target.value })}
                        placeholder="e.g., Anesthesiology"
                        className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-xs font-medium text-slate-700 mb-1">Home Address</label>
                      <input
                        type="text"
                        value={tscaForm.home_address || ""}
                        onChange={(e) => setTscaForm({ ...tscaForm, home_address: e.target.value })}
                        className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Home City, State, ZIP</label>
                      <input
                        type="text"
                        value={tscaForm.home_city_state_zip || ""}
                        onChange={(e) => setTscaForm({ ...tscaForm, home_city_state_zip: e.target.value })}
                        className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
                      />
                    </div>
                  </div>
                </div>

                {/* Education & Training */}
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
                    Education & Training
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Medical / Nursing School</label>
                      <input
                        type="text"
                        value={tscaForm.med_school || ""}
                        onChange={(e) => setTscaForm({ ...tscaForm, med_school: e.target.value })}
                        className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Degree</label>
                      <input
                        type="text"
                        value={tscaForm.degree || ""}
                        onChange={(e) => setTscaForm({ ...tscaForm, degree: e.target.value })}
                        placeholder="MD / DO / MSN / DNP"
                        className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Graduation Year</label>
                      <input
                        type="text"
                        value={tscaForm.grad_year || ""}
                        onChange={(e) => setTscaForm({ ...tscaForm, grad_year: e.target.value })}
                        className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-xs font-medium text-slate-700 mb-1">Residency / Clinical Program</label>
                      <input
                        type="text"
                        value={tscaForm.residency || ""}
                        onChange={(e) => setTscaForm({ ...tscaForm, residency: e.target.value })}
                        className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Residency Dates</label>
                      <input
                        type="text"
                        value={tscaForm.residency_dates || ""}
                        onChange={(e) => setTscaForm({ ...tscaForm, residency_dates: e.target.value })}
                        placeholder="2016–2020"
                        className="w-full px-3 py-1.5 text-sm border border-[#E2E8F0] rounded-lg"
                      />
                    </div>
                  </div>
                </div>

                {/* Peer References & Work History */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Work History Summary (Last 5 Years)
                    </label>
                    <textarea
                      rows={3}
                      value={tscaForm.work_history_summary || ""}
                      onChange={(e) => setTscaForm({ ...tscaForm, work_history_summary: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Malpractice History & Disclosure Notes
                    </label>
                    <textarea
                      rows={3}
                      value={tscaForm.disclosure_notes || ""}
                      onChange={(e) => setTscaForm({ ...tscaForm, disclosure_notes: e.target.value })}
                      placeholder="None / Explain any claims or disciplinary actions..."
                      className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </form>
        </div>
      )}

      {/* TAB 3: PSV Audit Log */}
      {tab === "psv" && (
        <div className="space-y-4">
          {/* Quick-Launch PSV Portals */}
          <div className="bg-white rounded-xl border border-[#E2E8F0] p-4 shadow-2xs">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2.5">
              One-Click PSV Portal Launchers (Auto-copies License / NPI to Clipboard)
            </div>
            <div className="flex flex-wrap gap-2">
              {PSV_PORTALS.map((portal) => (
                <button
                  key={portal.sourceName}
                  onClick={async () => {
                    const matchedCred = activeCreds.find((c) =>
                      portal.categories.includes(c.category)
                    );
                    const idToCopy =
                      matchedCred?.license_number ||
                      provider.npi ||
                      provider.last_name;
                    await api.openExternalUrlAndCopy(portal.url, idToCopy);
                    onNotify(`Copied "${idToCopy}" & opened ${portal.sourceName}`);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  {portal.sourceName}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Primary Source Verification Audit Trail
              </h2>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleGeneratePsvSummary}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5 text-blue-600" />
                  Generate PSV Summary (.docx)
                </button>
                <button
                  onClick={() => {
                    setPsvInitialSource(undefined);
                    setPsvInitialCredId(null);
                    setShowPsvModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Log Verification
                </button>
              </div>
            </div>

            {psv_logs.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No primary source verifications logged yet.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Source</th>
                    <th className="py-3 px-4">Result</th>
                    <th className="py-3 px-4">Verified By</th>
                    <th className="py-3 px-4">Evidence</th>
                    <th className="py-3 px-4">Notes</th>
                    <th className="py-3 px-4 text-right"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] text-sm">
                  {psv_logs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 text-xs font-medium text-slate-700">
                        {formatDateUs(log.verified_date)}
                      </td>
                      <td className="py-3 px-4 font-semibold text-slate-800">
                        {log.source_name}
                      </td>
                      <td className="py-3 px-4">
                        <StatusBadge
                          severity={
                            log.verification_status === "Clear"
                              ? "current"
                              : log.verification_status === "Flagged"
                              ? "expired"
                              : "urgent"
                          }
                          label={log.verification_status}
                        />
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {log.verified_by}
                      </td>
                      <td className="py-3 px-4 text-xs">
                        {log.evidence_file_path ? (
                          <button
                            onClick={() =>
                              api.openFileWithDefaultApp(log.evidence_file_path)
                            }
                            className="text-blue-700 hover:underline font-medium cursor-pointer"
                          >
                            View PDF
                          </button>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 max-w-xs truncate">
                        {log.notes || "—"}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          onClick={async () => {
                            await api.deletePsvLog(log.id);
                            await loadDetail();
                          }}
                          className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: Files & Archive */}
      {tab === "files" && (
        <div className="space-y-5">
          {/* Archived Historical Certifications & Applications (Tracked with Record Date) */}
          <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Archived Certifications &amp; Applications ({archivedCreds.length})
                </h2>
                <p className="text-xs text-slate-500">
                  Add historical certifications or past applications directly into <code className="font-mono">Archive/&lt;YYYY&gt;/</code> with the date added to the record.
                </p>
              </div>
              <button
                onClick={() => setShowAddArchivedModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                Add Archived Document
              </button>
            </div>

            {archivedCreds.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No historical archived documents logged yet. Click &quot;Add Archived Document&quot; to record prior certifications or applications with their record date.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4">Date Added</th>
                    <th className="py-3 px-4">Document</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Expiration</th>
                    <th className="py-3 px-4">Notes</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] text-sm">
                  {archivedCreds.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4 text-xs font-semibold text-slate-700">
                        {formatDateUs(c.issue_date || c.updated_at)}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-800">
                        {c.label}
                      </td>
                      <td className="py-3 px-4">
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600 border border-slate-200">
                          {c.category}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500">
                        {formatDateUs(c.expiration_date, "—")}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500 max-w-xs truncate">
                        {c.notes || "—"}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          {c.file_path && (
                            <button
                              onClick={() => api.openFileWithDefaultApp(c.file_path)}
                              className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                            >
                              Open File
                            </button>
                          )}
                          <button
                            onClick={() =>
                              setPendingArchiveDelete({
                                kind: "record",
                                label: c.label,
                                credentialId: c.id,
                                relativePath: c.file_path || undefined,
                              })
                            }
                            className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                            title="Delete archived record and file from disk"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Portable Folder File Browser */}
          <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-2xs overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#0F172A]">
                  Portable Provider Filing Cabinet (Active &amp; Archive Folders)
                </h2>
                <p className="text-xs text-slate-500">
                  Historical compliance files are never overwritten — superseded files automatically move to Archive/&lt;YYYY&gt;/.
                </p>
              </div>
              <button
                onClick={() =>
                  api.openFolderInExplorer(`Providers/${provider.folder_name}`)
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Open in Explorer
              </button>
            </div>

            {files.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No files stored in Active\ or Archive\ yet.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-4">Folder</th>
                    <th className="py-3 px-4">File Name</th>
                    <th className="py-3 px-4">Size</th>
                    <th className="py-3 px-4">Modified</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] text-sm">
                  {files.map((f) => (
                    <tr key={f.relative_path} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                            f.section === "Active"
                              ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                              : "bg-slate-100 text-slate-600 border border-slate-200"
                          }`}
                        >
                          {f.section}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-800">
                        {f.name}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500">
                        {(f.size_bytes / 1024).toFixed(1)} KB
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-500">
                        {f.modified_at}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            onClick={() => api.openFileWithDefaultApp(f.relative_path)}
                            className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer"
                          >
                            Open File
                          </button>
                          {f.section !== "Active" && (
                            <button
                              onClick={() =>
                                setPendingArchiveDelete({
                                  kind: "file",
                                  label: f.name,
                                  relativePath: f.relative_path,
                                })
                              }
                              className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                              title="Delete archived file from disk"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Credential Add/Edit Modal */}
      {editingCred && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-xl w-full max-w-lg p-6">
            <h3 className="text-base font-semibold text-[#0F172A] mb-4">
              {editingCred.id ? "Edit Credential" : "Add Credential"}
            </h3>
            <form onSubmit={handleSaveCredential} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Category
                  </label>
                  <select
                    value={editingCred.category || "OTHER"}
                    onChange={(e) => {
                      const cat = e.target.value;
                      const found = CREDENTIAL_CATEGORIES.find(
                        (c) => c.value === cat
                      );
                      setEditingCred({
                        ...editingCred,
                        category: cat,
                        label: editingCred.label || found?.label || "",
                      });
                    }}
                    className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg"
                  >
                    {CREDENTIAL_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Display Label *
                  </label>
                  <input
                    type="text"
                    required
                    value={editingCred.label || ""}
                    onChange={(e) =>
                      setEditingCred({ ...editingCred, label: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    License / Policy Number
                  </label>
                  <input
                    type="text"
                    value={editingCred.license_number || ""}
                    onChange={(e) =>
                      setEditingCred({
                        ...editingCred,
                        license_number: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Issuing Body / Carrier
                  </label>
                  <input
                    type="text"
                    value={editingCred.issuing_body || ""}
                    onChange={(e) =>
                      setEditingCred({
                        ...editingCred,
                        issuing_body: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Issue Date
                  </label>
                  <input
                    type="date"
                    value={editingCred.issue_date || ""}
                    onChange={(e) =>
                      setEditingCred({
                        ...editingCred,
                        issue_date: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Expiration Date
                  </label>
                  <input
                    type="date"
                    value={editingCred.expiration_date || ""}
                    onChange={(e) =>
                      setEditingCred({
                        ...editingCred,
                        expiration_date: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Coverage Limits
                  </label>
                  <input
                    type="text"
                    placeholder="$1M/$3M"
                    value={editingCred.coverage_limits || ""}
                    onChange={(e) =>
                      setEditingCred({
                        ...editingCred,
                        coverage_limits: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={editingCred.is_required_for_packet ?? true}
                  onChange={(e) =>
                    setEditingCred({
                      ...editingCred,
                      is_required_for_packet: e.target.checked,
                    })
                  }
                />
                Require this document in signing packet scan (Page 1 Cover Sheet)
              </label>

              <div className="pt-3 border-t border-[#E2E8F0] flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingCred(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
                >
                  Save Credential
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Archived Document Modal */}
      {showAddArchivedModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-xl w-full max-w-lg p-6">
            <h3 className="text-base font-semibold text-[#0F172A] mb-1">
              Add Archived Certification or Application
            </h3>
            <p className="text-xs text-slate-500 mb-4">
              Files the document directly into <code className="font-mono">Archive/&lt;YYYY&gt;/</code> based on the date added to the record.
            </p>
            <form onSubmit={handleSaveArchivedDoc} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  File (PDF, Image, or Word) *
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      const picked = await api.pickFile(
                        "Select Historical Certification or Application",
                        [
                          {
                            name: "Documents",
                            extensions: ["pdf", "png", "jpg", "jpeg", "docx"],
                          },
                        ]
                      );
                      if (picked) {
                        const base =
                          picked.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "") || "";
                        setArchivedForm((prev) => ({
                          ...prev,
                          source_file_path: picked,
                          label: prev.label || base.replace(/_/g, " "),
                        }));
                      }
                    }}
                    className="px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg cursor-pointer"
                  >
                    Choose File
                  </button>
                  <span className="text-xs text-slate-500 truncate flex-1">
                    {archivedForm.source_file_path
                      ? archivedForm.source_file_path.split(/[\\/]/).pop()
                      : "No file selected"}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Document Category *
                  </label>
                  <select
                    value={archivedForm.category}
                    onChange={(e) =>
                      setArchivedForm({ ...archivedForm, category: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm bg-white border border-[#E2E8F0] rounded-lg"
                  >
                    <option value="TSCA_APPLICATION">Historical TSCA Application</option>
                    <option value="SIGNED_PACKET">Prior Signed Credentialing Packet</option>
                    {CREDENTIAL_CATEGORIES.filter(
                      (c) => c.value !== "SIGNED_PACKET"
                    ).map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Document Title / Label *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g., 2022 Initial TSCA Application"
                    value={archivedForm.label}
                    onChange={(e) =>
                      setArchivedForm({ ...archivedForm, label: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Date Added to Record *
                  </label>
                  <input
                    type="date"
                    required
                    value={archivedForm.date_added}
                    onChange={(e) =>
                      setArchivedForm({ ...archivedForm, date_added: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Expiration Date (Optional)
                  </label>
                  <input
                    type="date"
                    value={archivedForm.expiration_date}
                    onChange={(e) =>
                      setArchivedForm({
                        ...archivedForm,
                        expiration_date: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  value={archivedForm.notes}
                  onChange={(e) =>
                    setArchivedForm({ ...archivedForm, notes: e.target.value })
                  }
                  placeholder="e.g., Prior 2020–2023 cycle record"
                  className="w-full px-3 py-2 text-sm border border-[#E2E8F0] rounded-lg"
                />
              </div>

              <div className="pt-3 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    if (!archivedForm.label.trim()) {
                      onNotify("Enter a document label before scanning to Archive.");
                      return;
                    }
                    setScanTarget({ kind: "archive" });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer"
                >
                  <ScanLine className="w-3.5 h-3.5" />
                  Scan to Archive (PDF)
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddArchivedModal(false)}
                    className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-lg cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingArchived || !archivedForm.source_file_path}
                    className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
                  >
                    {savingArchived ? "Archiving..." : "Add to Archive"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {scanTarget && (
        <ScanDocumentModal
          title={
            scanTarget.kind === "credential"
              ? `Scan Document — ${scanTarget.cred.label}`
              : scanTarget.kind === "tsca_initial"
              ? "Scan Initial TSCA Application (Form LHL234)"
              : scanTarget.kind === "tsca_pages_8_12"
              ? "Scan Reappointment TSCA Pages 8–12"
              : `Scan Archived Document — ${archivedForm.label}`
          }
          subtitle={
            scanTarget.kind === "tsca_initial"
              ? "Local Windows OCR will run ONLY on pages 1–7 & 13–20 to fill editable TSCA fields. Pages 8–12 skip OCR and are placed directly into the Master TSCA."
              : scanTarget.kind === "tsca_pages_8_12"
              ? "Pages are converted straight to PDF (no OCR) and spliced as pages 8–12 after archiving the entire previous Master TSCA."
              : "Scanned pages (or BMP/JPG/PNG/TIF files) are combined directly into a PDF with no OCR delay."
          }
          confirmLabel={
            scanTarget.kind === "tsca_initial"
              ? "Extract & Review TSCA"
              : scanTarget.kind === "tsca_pages_8_12"
              ? "Archive Old & Replace Pages 8–12"
              : "Save as PDF"
          }
          processingLabel={scanProgressLabel}
          onClose={() => {
            setScanTarget(null);
            setScanProgressLabel(null);
          }}
          onConfirmPages={handleScanComplete}
        />
      )}

      {showDeleteProviderModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-xl w-full max-w-md p-6">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-[#0F172A]">
                  Delete Provider?
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  This will permanently remove{" "}
                  <strong className="text-slate-800">
                    {formatProviderFullName(provider)}
                  </strong>{" "}
                  and all of their credentials, PSV logs, and signing cycles from
                  the database.
                </p>
                <label className="mt-3 flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={deleteProviderFiles}
                    onChange={(e) => setDeleteProviderFiles(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300"
                  />
                  <span>
                    Also permanently delete provider folder on disk (
                    <code className="font-mono text-[11px]">
                      Providers/{provider.folder_name}
                    </code>
                    )
                  </span>
                </label>
              </div>
            </div>
            <div className="mt-5 pt-3 border-t border-[#E2E8F0] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDeleteProviderModal(false)}
                disabled={deletingProvider}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteProvider}
                disabled={deletingProvider}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                {deletingProvider && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                {deletingProvider ? "Deleting..." : "Delete Provider"}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingArchiveDelete && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-xl w-full max-w-md p-6">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-[#0F172A]">
                  Delete Archived Document?
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  This will permanently delete{" "}
                  <strong className="text-slate-800">
                    {pendingArchiveDelete.label}
                  </strong>{" "}
                  from the provider&apos;s Archive folder and database record.
                  This cannot be undone.
                </p>
                {pendingArchiveDelete.relativePath && (
                  <p className="text-[11px] font-mono text-slate-400 mt-2 break-all">
                    {pendingArchiveDelete.relativePath}
                  </p>
                )}
              </div>
            </div>
            <div className="mt-5 pt-3 border-t border-[#E2E8F0] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingArchiveDelete(null)}
                disabled={deletingArchive}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-[#E2E8F0] rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteArchive}
                disabled={deletingArchive}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50 cursor-pointer"
              >
                {deletingArchive && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                {deletingArchive ? "Deleting..." : "Delete Permanently"}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingTscaTransfer && (
        <TscaTransferReviewModal
          filename={pendingTscaTransfer.filename}
          extraction={pendingTscaTransfer.extraction}
          applying={applyingTscaTransfer}
          onCancel={() => setPendingTscaTransfer(null)}
          onConfirm={handleConfirmTscaTransfer}
        />
      )}

      {/* Modals */}
      {showPacketModal && (
        <GeneratePacketModal
          detail={detail}
          settings={settings}
          templates={templates}
          onClose={() => setShowPacketModal(false)}
          onCycleUpdated={() => {
            loadDetail();
            onDataChanged();
          }}
        />
      )}

      {showReturnModal && (
        <ReturnFromBoldSignModal
          detail={detail}
          onClose={() => setShowReturnModal(false)}
          onCompleted={() => {
            loadDetail();
            onDataChanged();
          }}
        />
      )}

      {showPsvModal && (
        <LogPsvModal
          providerId={providerId}
          credentials={credentials}
          defaultVerifiedBy={settings.coordinator_name || "Credentialing Coordinator"}
          initialSourceName={psvInitialSource}
          initialCredentialId={psvInitialCredId}
          onClose={() => setShowPsvModal(false)}
          onSaved={() => {
            setShowPsvModal(false);
            loadDetail();
            onNotify("PSV verification logged");
          }}
        />
      )}
    </div>
  );
}
