import {
  PDFArray,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFName,
  PDFRadioGroup,
  PDFRef,
  PDFTextField,
} from "pdf-lib";
import * as pdfjsLib from "pdfjs-dist";
import pdfjsWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { OcrPageResult, TscaData } from "../types";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

export interface TscaPdfInfo {
  pageCount: number;
  fieldCount: number;
  filledFieldCount: number;
  isBlankTemplate: boolean;
}

export interface ExtractedTscaField {
  name: string;
  page: number; // 1-indexed (1..7, 13..20 — never 8..12)
  kind: "text" | "checkbox" | "dropdown" | "radio";
  value: string;
  confidence: "form" | "ocr";
}

export interface TscaTemplateField {
  id: string; // Unique per widget (name + widgetIndex)
  name: string;
  page: number; // 1-indexed (1..7, 13..20 — never 8..12)
  kind: "text" | "checkbox" | "dropdown" | "radio";
  options?: string[];
  optionValue?: string; // For radio widgets: the exact option value this box selects (e.g. "Yes" / "No")
  multiline?: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  pageWidth: number;
  pageHeight: number;
}

export const TSCA_PAGE_LABELS: Record<number, string> = {
  1: "Personal & Education",
  2: "Training & Licenses",
  3: "Specialty & Boards",
  4: "Work History & Hospitals",
  5: "References & Malpractice",
  6: "Practice Location",
  7: "Coverage & Services",
  13: "Att. A · Other Degrees",
  14: "Att. B · Postgrad Training",
  15: "Att. C · Work History",
  16: "Att. D · Current Hospitals",
  17: "Att. E · Prior Hospitals",
  18: "Att. F · Practice Loc. (1)",
  19: "Att. F · Practice Loc. (2)",
  20: "Att. G · Malpractice Claims",
};

export interface TscaExtractionResult {
  sourceMode: "fillable" | "ocr" | "empty";
  uploadedPageCount: number;
  hasPages8to12: boolean;
  extractedFields: ExtractedTscaField[];
  ocrWordCount: number;
  profileHints: Partial<TscaData>;
}

interface WidgetRect {
  name: string;
  pageIndex: number; // 0-based
  kind: "text" | "checkbox" | "dropdown" | "radio";
  x: number;
  y: number;
  width: number;
  height: number;
}

interface PdfTextBox {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Inspects a TSCA PDF (Master or blank lhl234.pdf) for page count, interactive AcroForm fields,
 * and how many fields on non-attestation pages (1–7, 13+) currently contain values.
 */
export async function inspectTscaPdf(bytes: Uint8Array): Promise<TscaPdfInfo> {
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pageCount = pdfDoc.getPageCount();
  let fieldCount = 0;
  let filledFieldCount = 0;
  try {
    const fields = pdfDoc.getForm().getFields();
    fieldCount = fields.length;
    for (const f of fields) {
      if (f instanceof PDFTextField) {
        const val = (f.getText() || "").trim();
        if (val.length > 0) filledFieldCount++;
      } else if (f instanceof PDFCheckBox) {
        if (f.isChecked()) filledFieldCount++;
      } else if (f instanceof PDFDropdown) {
        if (f.getSelected().length > 0) filledFieldCount++;
      } else if (f instanceof PDFRadioGroup) {
        if (f.getSelected()) filledFieldCount++;
      }
    }
  } catch {
    fieldCount = 0;
    filledFieldCount = 0;
  }
  return {
    pageCount,
    fieldCount,
    filledFieldCount,
    isBlankTemplate: pageCount >= 12 && fieldCount > 0 && filledFieldCount === 0,
  };
}

/**
 * Recursively prunes `/AcroForm /Fields` (and any `/Kids` arrays) so ONLY
 * fields/widgets belonging to `keptPageRefs` / `keptAnnotRefs` remain.
 */
function pruneOrphanedAcroFormFields(
  pdfDoc: PDFDocument,
  keptPageRefs: Set<string>,
  keptAnnotRefs: Set<string>
): void {
  const pruneFieldArray = (arr: PDFArray) => {
    for (let i = arr.size() - 1; i >= 0; i--) {
      const ref = arr.get(i);
      const dict = pdfDoc.context.lookup(ref);
      if (!(dict instanceof PDFDict)) {
        arr.remove(i);
        continue;
      }
      const kids = dict.lookup(PDFName.of("Kids"));
      if (kids instanceof PDFArray) {
        pruneFieldArray(kids);
        if (kids.size() === 0) {
          arr.remove(i);
        }
      } else {
        const pRef = dict.get(PDFName.of("P"));
        const isKept =
          (ref instanceof PDFRef && keptAnnotRefs.has(ref.toString())) ||
          (pRef instanceof PDFRef && keptPageRefs.has(pRef.toString()));
        if (!isKept) {
          arr.remove(i);
        }
      }
    }
  };

  const acroForm = pdfDoc.catalog.lookup(PDFName.of("AcroForm"));
  if (acroForm instanceof PDFDict) {
    const fieldsArr = acroForm.lookup(PDFName.of("Fields"));
    if (fieldsArr instanceof PDFArray) {
      pruneFieldArray(fieldsArr);
    }
    if (acroForm.has(PDFName.of("XFA"))) {
      acroForm.delete(PDFName.of("XFA"));
    }
  }
}

/**
 * Extracts ONLY pages 8–12 (1-indexed; 0-based indices 7..=11) from a
 * blank Form LHL234 PDF while strictly preserving the PDF's interactive AcroForm
 * catalog and pruning orphaned fields from deleted pages so BoldSign auto-detects
 * and converts all fillable form fields cleanly.
 */
export async function extractTscaRecredPages(
  sourcePdfBytes: Uint8Array
): Promise<{ bytes: Uint8Array; pageCount: number; fieldCount: number }> {
  const pdfDoc = await PDFDocument.load(sourcePdfBytes, {
    ignoreEncryption: true,
  });

  const allPages = pdfDoc.getPages();
  const totalPages = allPages.length;
  if (totalPages < 12) {
    throw new Error(
      `TSCA PDF only has ${totalPages} page${
        totalPages === 1 ? "" : "s"
      }. A full Texas Standardized Credentialing Application (Form LHL234) requires at least 12 pages to extract pages 8–12.`
    );
  }

  const keptPages = allPages.slice(7, 12);
  const keptPageRefs = new Set(keptPages.map((p) => p.ref.toString()));
  const keptAnnotRefs = new Set<string>();
  for (const p of keptPages) {
    const annots = p.node.Annots();
    if (annots) {
      for (let j = 0; j < annots.size(); j++) {
        const ref = annots.get(j);
        if (ref instanceof PDFRef) keptAnnotRefs.add(ref.toString());
      }
    }
  }

  for (let i = totalPages - 1; i >= 0; i--) {
    if (i < 7 || i > 11) {
      pdfDoc.removePage(i);
    }
  }

  pruneOrphanedAcroFormFields(pdfDoc, keptPageRefs, keptAnnotRefs);

  const outBytes = await pdfDoc.save({ useObjectStreams: false });

  let fieldCount = 0;
  try {
    fieldCount = pdfDoc.getForm().getFields().length;
  } catch {
    fieldCount = 0;
  }

  return {
    bytes: outBytes,
    pageCount: 5,
    fieldCount,
  };
}

/**
 * Updates an existing Master TSCA PDF (`TSCA_Master.pdf`) on 3-year reappointment by:
 * 1. Loading the existing Master TSCA PDF (must have >= 12 pages)
 * 2. Removing its current pages 8–12 (0-based indices 7..=11) and pruning their old widgets
 * 3. Inserting the new pages 8–12 at page 8 (0-based index 7)
 *    - If `newPagesBytes` has >= 12 pages (full TSCA), only its pages 8–12 are spliced in.
 *    - Otherwise (e.g. a 5-page pages 8–12 upload), all pages of `newPagesBytes` are spliced in.
 *
 * Caller is responsible for archiving the previous `TSCA_Master.pdf` as-is before saving
 * the returned bytes (handled automatically by `api.importTscaMasterBytes(..., { archiveExisting: true })`).
 */
export async function spliceTscaMasterPages8to12(
  existingMasterBytes: Uint8Array,
  newPagesBytes: Uint8Array
): Promise<{ bytes: Uint8Array; pageCount: number; insertedCount: number }> {
  const masterDoc = await PDFDocument.load(existingMasterBytes, {
    ignoreEncryption: true,
  });
  const existingPages = masterDoc.getPages();
  const existingCount = existingPages.length;
  if (existingCount < 12) {
    throw new Error(
      `Existing TSCA_Master.pdf has only ${existingCount} page(s). At least 12 pages are required to replace pages 8–12.`
    );
  }

  const newDoc = await PDFDocument.load(newPagesBytes, {
    ignoreEncryption: true,
  });
  const totalNew = newDoc.getPageCount();
  if (totalNew === 0) {
    throw new Error("The selected PDF contains no pages.");
  }

  // If the user uploaded a full >=12-page TSCA, take only its pages 8–12; otherwise take all pages
  const indicesToCopy =
    totalNew >= 12 ? [7, 8, 9, 10, 11] : newDoc.getPageIndices();

  const keptPages = [
    ...existingPages.slice(0, 7),
    ...existingPages.slice(12),
  ];
  const keptPageRefs = new Set(keptPages.map((p) => p.ref.toString()));
  const keptAnnotRefs = new Set<string>();
  for (const p of keptPages) {
    const annots = p.node.Annots();
    if (annots) {
      for (let j = 0; j < annots.size(); j++) {
        const ref = annots.get(j);
        if (ref instanceof PDFRef) keptAnnotRefs.add(ref.toString());
      }
    }
  }

  for (let i = 11; i >= 7; i--) {
    masterDoc.removePage(i);
  }

  pruneOrphanedAcroFormFields(masterDoc, keptPageRefs, keptAnnotRefs);

  const copiedPages = await masterDoc.copyPages(newDoc, indicesToCopy);
  for (let offset = 0; offset < copiedPages.length; offset++) {
    masterDoc.insertPage(7 + offset, copiedPages[offset]);
  }

  const outBytes = await masterDoc.save({ useObjectStreams: false });
  return {
    bytes: outBytes,
    pageCount: existingCount - 5 + copiedPages.length,
    insertedCount: copiedPages.length,
  };
}

/**
 * Collects all AcroForm widget rectangles from the blank `lhl234.pdf` template
 * for pages OTHER than 8–12 (0-based indices 7..=11 are excluded because
 * pages 8–12 are replaced directly rather than field-transferred).
 */
function collectTemplateWidgets(templateDoc: PDFDocument): WidgetRect[] {
  const pages = templateDoc.getPages();
  const pageIndexByRef = new Map<string, number>();
  pages.forEach((p, idx) => pageIndexByRef.set(p.ref.toString(), idx));

  const widgetsOut: WidgetRect[] = [];
  const form = templateDoc.getForm();
  for (const field of form.getFields()) {
    let kind: WidgetRect["kind"] | null = null;
    if (field instanceof PDFTextField) kind = "text";
    else if (field instanceof PDFCheckBox) kind = "checkbox";
    else if (field instanceof PDFDropdown) kind = "dropdown";
    else if (field instanceof PDFRadioGroup) kind = "radio";
    if (!kind) continue;

    const name = field.getName();
    const widgets = field.acroField.getWidgets();
    for (const w of widgets) {
      const pRef = w.P();
      const pageIndex = pRef ? pageIndexByRef.get(pRef.toString()) : undefined;
      if (pageIndex === undefined) continue;
      // Skip pages 8–12 (0-based indices 7..=11)
      if (pageIndex >= 7 && pageIndex <= 11) continue;

      const rect = w.getRectangle();
      widgetsOut.push({
        name,
        pageIndex,
        kind,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      });
    }
  }
  return widgetsOut;
}

/**
 * Uses pdfjs-dist to extract positioned text items `(str, x, y, width, height)` per page.
 */
async function extractPositionedTextByPage(
  pdfBytes: Uint8Array,
  pageIndices: number[]
): Promise<
  Map<number, { width: number; height: number; items: PdfTextBox[] }>
> {
  // Pass a cloned Uint8Array because pdfjs transfers/detaches the underlying ArrayBuffer
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(pdfBytes),
    useSystemFonts: true,
  });
  const doc = await loadingTask.promise;
  const result = new Map<
    number,
    { width: number; height: number; items: PdfTextBox[] }
  >();

  try {
    for (const idx of pageIndices) {
      if (idx < 0 || idx >= doc.numPages) continue;
      const page = await doc.getPage(idx + 1);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();
      const items: PdfTextBox[] = [];

      for (const raw of textContent.items) {
        if (!("str" in raw)) continue;
        const str = raw.str;
        if (!str || !str.trim()) continue;
        const tx = raw.transform; // [scaleX, skewY, skewX, scaleY, x, y]
        const x = tx[4];
        const y = tx[5];
        const height = Math.abs(tx[3]) || raw.height || 10;
        const width = raw.width || Math.max(4, str.length * (height * 0.45));
        items.push({ str, x, y, width, height });
      }

      result.set(idx, {
        width: viewport.width,
        height: viewport.height,
        items,
      });
    }
  } finally {
    await loadingTask.destroy();
  }

  return result;
}

function normalizeToken(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

interface TextLine {
  text: string;
  norm: string;
  x: number;
  y: number;
  width: number;
}

/**
 * Groups raw pdfjs text items on a page into horizontal lines (merging kerning splits).
 */
function groupItemsIntoLines(items: PdfTextBox[]): TextLine[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => {
    if (Math.abs(a.y - b.y) > 3.5) return b.y - a.y;
    return a.x - b.x;
  });

  const rows: PdfTextBox[][] = [];
  for (const it of sorted) {
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow[0].y - it.y) <= 3.5) {
      lastRow.push(it);
    } else {
      rows.push([it]);
    }
  }

  const lines: TextLine[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let text = "";
    let prevEnd = row[0].x;
    for (let i = 0; i < row.length; i++) {
      const it = row[i];
      if (i > 0) {
        const gap = it.x - prevEnd;
        if (gap > 2.2) text += " ";
      }
      text += it.str;
      prevEnd = it.x + it.width;
    }
    const clean = text.replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const minX = row[0].x;
    const maxX = Math.max(...row.map((r) => r.x + r.width));
    const avgY = row.reduce((s, r) => s + r.y, 0) / row.length;
    lines.push({
      text: clean,
      norm: normalizeToken(clean),
      x: minX,
      y: avgY,
      width: maxX - minX,
    });
  }
  return lines;
}

const INLINE_LABEL_PREFIXES: RegExp[] = [
  /(?:^|.*?\b)Issuing\s+Institution\s*:\s*/i,
  /(?:^|.*?\b)DEA\s+Number\s*:\s*/i,
  /(?:^|.*?\b)DPS\s+Number\s*:\s*/i,
  /(?:^|.*?\b)Name\s+of\s+Certifying\s+Board\s*:\s*/i,
  /(?:^|.*?\b)Medicare\s+Provider\s+Number\s*:\s*/i,
  /(?:^|.*?\b)Medicaid\s+Provider\s+Number\s*:\s*/i,
  /(?:^|.*?\b)ECFMG\s+Number\s*:\s*/i,
  /(?:^|.*?\b)Gap\s+Dates\s*:\s*/i,
  /(?:^|.*?\b)Explanation\s*:\s*/i,
  /(?:^|.*?\b)Provider\s+Exp\s*:\s*/i,
  /(?:^|.*?\b)Specialty\s*:\s*/i,
  /(?:^|.*?\b)Name\s*:\s*/i,
  /(?:^|.*?\b)Morning\s*:\s*/i,
  /(?:^|.*?\b)Afternoon\s*:\s*/i,
  /(?:^|.*?\b)Evening\s*:\s*/i,
  /(?:^|.*?\b)Age\s*:\s*/i,
  /(?:^|.*?\b)Other\s*:\s*/i,
];

const STATIC_FORM_PHRASES = new Set<string>([
  "yes",
  "no",
  "na",
  "male",
  "female",
  "primary",
  "staff",
  "none",
  "of",
  "hmo",
  "ppo",
  "pos",
  "address",
  "city",
  "statecountry",
  "postalcode",
  "phonenumber",
  "faxnumber",
  "fax",
  "email",
  "degree",
  "institution",
  "specialty",
  "upin",
  "number",
  "name",
  "nametitle",
  "1nametitle",
  "2nametitle",
  "3nametitle",
  "lastname",
  "first",
  "middle",
  "jrsretc",
  "maidenname",
  "othername",
  "citizenship",
  "placeofbirth",
  "lastlocation",
  "branchofservice",
  "licensetype",
  "licensenumber",
  "stateofregistration",
  "policynumber",
  "individual",
  "shared",
  "internship",
  "residency",
  "fellowship",
  "teachingappointment",
  "programdirector",
  "currentprogramdirectorifknown",
  "programsuccessfullycompleted",
  "reasonfordiscontinuance",
  "texasdepartmentofinsurance",
  "texasstandardizedcredentialingapplication",
  "pleasetypeorprint",
  "sectioniindividualinformation",
  "education",
  "educationcontinued",
  "typeofprofessional",
  "homemailingaddress",
  "homephonenumber",
  "socialsecuritynumber",
  "correspondenceaddress",
  "dateofbirthmmddyyyy",
  "datesofservicemmddyyyytommddyyyy",
  "attendancedatesmmyyyytommyyyy",
  "startdateenddatemmyyyytommyyyy",
  "startdatemmyyyy",
  "affiliationdatesmmyyyytommyyyy",
  "originaldateofissuemmddyyyy",
  "expirationdatemmddyyyy",
  "effectivedatemmddyyyy",
  "initialcertificationdatemmyyyy",
  "recertificationdatesifapplicablemmyyyy",
  "expirationdateifapplicablemmyyyy",
  "issuinginstitution",
  "deanumber",
  "dpsnumber",
  "medicareprovidernumber",
  "medicaidprovidernumber",
  "ecfmgnnumber",
  "ecfmgnumber",
  "nameofcertifyingboard",
  "gapdates",
  "explanation",
  "providerexp",
  "morning",
  "afternoon",
  "evening",
  "noofficehours",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
  "building",
  "parking",
  "restroom",
  "bus",
  "subway",
  "regionaltrain",
  "other",
  "0ther",
  "age",
  "board",
  "exam",
  "date",
  "ekg",
  "dismissed",
]);

function isFooterOrFormBoilerplate(text: string, norm: string): boolean {
  if (!norm) return true;
  if (/^lhl234/i.test(norm)) return true;
  if (/^\d{1,2}of\d{1,2}$/.test(norm)) return true;
  if (/^_+$/.test(text.trim())) return true;
  if (/^\$+$/.test(text.trim())) return true;
  return false;
}

const STATIC_INSTRUCTION_SUBSTRINGS: string[] = [
  "pleaseprovideachronologicalworkhistory",
  "youmaysubmitacurriculumvitae",
  "pleaseexplainallgapsinemployment",
  "pleaseanswerthefollowingquestionsforeachpracticelocation",
  "doyouwantthislocationlistedinthedirectory",
  "datesofservicemmddyyyy",
];

/**
 * Builds static-label lookup structures from all template pages
 * so static printed labels on ANY revision of Form LHL234 (e.g. Eff.08/02 or Rev.01/07)
 * are never mistaken for provider data, even when shifted or line-wrapped differently,
 * while avoiding single-word false positives (e.g. "Physician").
 */
function buildGlobalStaticLabels(
  templateTextMap: Map<number, { width: number; height: number; items: PdfTextBox[] }>
): { exactSet: Set<string>; lineList: string[]; allStaticBlob: string } {
  const exactSet = new Set<string>(STATIC_FORM_PHRASES);
  const lineSet = new Set<string>();
  const blobParts: string[] = [];

  for (const pageData of templateTextMap.values()) {
    const lines = groupItemsIntoLines(pageData.items);
    for (const ln of lines) {
      if (ln.norm.length >= 4) {
        exactSet.add(ln.norm);
        lineSet.add(ln.norm);
      }
      if (ln.norm.length >= 2) {
        blobParts.push(ln.norm);
      }
    }
  }
  return {
    exactSet,
    lineList: Array.from(lineSet),
    allStaticBlob: blobParts.join(""),
  };
}

function isGlobalStaticLabel(
  text: string,
  staticLabels: { exactSet: Set<string>; lineList: string[]; allStaticBlob: string }
): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  const norm = normalizeToken(trimmed);
  if (isFooterOrFormBoilerplate(trimmed, norm)) return true;
  if (staticLabels.exactSet.has(norm)) return true;

  for (const sub of STATIC_INSTRUCTION_SUBSTRINGS) {
    if (norm.includes(sub)) return true;
  }

  // Line-wrap-independent check for longer static form instructions/labels
  if (norm.length >= 16 && staticLabels.allStaticBlob.includes(norm)) {
    return true;
  }

  // Check if a longer OCR chunk (>= 10 chars) is a substring of a static template line
  if (norm.length >= 10) {
    for (const ln of staticLabels.lineList) {
      if (ln.includes(norm) || (ln.length >= 14 && norm.includes(ln))) {
        return true;
      }
    }
  }

  // Check if all words in an ALL-CAPS label-like chunk are known static form phrases
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length >= 2 && trimmed === trimmed.toUpperCase() && /[A-Z]{3,}/.test(trimmed)) {
    const allKnown = words.every((w) => {
      const wn = normalizeToken(w);
      return !wn || wn.length <= 1 || STATIC_FORM_PHRASES.has(wn);
    });
    if (allKnown) return true;
  }

  return false;
}

interface HorizontalTransform {
  mapX: (xUp: number) => number;
  scaleX: number;
}

/**
 * Computes an affine horizontal transform (x_up -> x_tpl) from the form's left and right
 * content edges on each page, compensating for margin differences between LHL234 Eff.08/02
 * and LHL234 Rev.01/07 (e.g. left margin at x=24 vs x=42 on pages 2–5).
 */
function buildHorizontalTransform(
  tplItems: PdfTextBox[],
  upItems: PdfTextBox[],
  tplWidth: number,
  upWidth: number
): HorizontalTransform {
  const defaultSx = tplWidth / (upWidth || tplWidth);
  const getBounds = (items: PdfTextBox[], pageW: number) => {
    const lefts: number[] = [];
    const rights: number[] = [];
    for (const it of items) {
      if (!it.str.trim()) continue;
      if (it.x >= 5 && it.x <= pageW * 0.4) lefts.push(it.x);
      const r = it.x + it.width;
      if (r >= pageW * 0.6 && r <= pageW - 5) rights.push(r);
    }
    if (lefts.length < 3 || rights.length < 3) return null;
    lefts.sort((a, b) => a - b);
    rights.sort((a, b) => a - b);
    // Use 5th percentile for left edge and 95th percentile for right edge to ignore stray marks
    const minX = lefts[Math.floor(lefts.length * 0.05)];
    const maxX = rights[Math.min(rights.length - 1, Math.floor(rights.length * 0.95))];
    if (maxX - minX < pageW * 0.5) return null;
    return { minX, maxX };
  };

  const tplB = getBounds(tplItems, tplWidth);
  const upB = getBounds(upItems, upWidth);
  if (!tplB || !upB) {
    return { mapX: (x) => x * defaultSx, scaleX: defaultSx };
  }

  const scaleX = (tplB.maxX - tplB.minX) / Math.max(1, upB.maxX - upB.minX);
  if (scaleX < 0.75 || scaleX > 1.35) {
    return { mapX: (x) => x * defaultSx, scaleX: defaultSx };
  }

  return {
    mapX: (xUp: number) => tplB.minX + (xUp - upB.minX) * scaleX,
    scaleX,
  };
}

/**
 * Strips known inline label prefixes (e.g. "Issuing Institution: Harvard Medical School" -> "Harvard Medical School")
 * and adjusts x/width proportionally so the remaining provider value aligns with the input box.
 */
function stripInlineLabelPrefix(item: PdfTextBox): PdfTextBox | null {
  const original = item.str;
  for (const re of INLINE_LABEL_PREFIXES) {
    const m = original.match(re);
    if (m) {
      const remainder = original.slice(m[0].length).trim();
      if (!remainder) return null;
      const ratio = m[0].length / Math.max(1, original.length);
      return {
        str: remainder,
        x: item.x + item.width * ratio,
        y: item.y,
        width: Math.max(4, item.width * (1 - ratio)),
        height: item.height,
      };
    }
  }
  return item;
}

interface YAnchor {
  yTpl: number;
  yUp: number;
}

/**
 * Computes piecewise-linear vertical anchor pairs `(yTpl, yUp)` by matching unique
 * static label lines between the blank `lhl234.pdf` page and the uploaded PDF page.
 * This automatically compensates for revision differences (e.g. LHL234 Eff.08/02 vs Rev.01/07),
 * header height differences, and scanner vertical shifts/scaling.
 */
function buildVerticalAnchors(
  tplItems: PdfTextBox[],
  upItems: PdfTextBox[],
  tplHeight: number,
  upHeight: number
): YAnchor[] {
  const tplLines = groupItemsIntoLines(tplItems);
  const upLines = groupItemsIntoLines(upItems);

  // Count occurrences of normalized lines on each page (only match unique 1-to-1 lines)
  const tplByNorm = new Map<string, TextLine[]>();
  for (const ln of tplLines) {
    if (ln.norm.length < 8) continue;
    const arr = tplByNorm.get(ln.norm) || [];
    arr.push(ln);
    tplByNorm.set(ln.norm, arr);
  }

  const upByNorm = new Map<string, TextLine[]>();
  for (const ln of upLines) {
    if (ln.norm.length < 8) continue;
    const arr = upByNorm.get(ln.norm) || [];
    arr.push(ln);
    upByNorm.set(ln.norm, arr);
  }

  const candidates: YAnchor[] = [];
  for (const [norm, tList] of tplByNorm.entries()) {
    if (tList.length !== 1) continue;
    const uList = upByNorm.get(norm);
    if (uList && uList.length === 1) {
      candidates.push({ yTpl: tList[0].y, yUp: uList[0].y });
    } else {
      // Fuzzy prefix match for lines that slightly differ between Eff.08/02 and Rev.01/07
      // (e.g. "Work History - Please provide a chronological work history...")
      const prefix = norm.slice(0, 18);
      if (prefix.length >= 14) {
        const fuzzyMatches = upLines.filter((u) => u.norm.startsWith(prefix));
        if (fuzzyMatches.length === 1) {
          candidates.push({ yTpl: tList[0].y, yUp: fuzzyMatches[0].y });
        }
      }
    }
  }

  // Sort from top of page (highest y) to bottom of page (lowest y)
  candidates.sort((a, b) => b.yTpl - a.yTpl);

  // Filter to strictly monotonic sequence (yUp descending as yTpl descends) and reject wild jumps
  const monotonic: YAnchor[] = [];
  for (const c of candidates) {
    const prev = monotonic[monotonic.length - 1];
    if (!prev) {
      monotonic.push(c);
      continue;
    }
    if (c.yUp < prev.yUp - 4 && c.yTpl < prev.yTpl - 4) {
      const dTpl = prev.yTpl - c.yTpl;
      const dUp = prev.yUp - c.yUp;
      const ratio = dUp / Math.max(1, dTpl);
      if (ratio >= 0.5 && ratio <= 1.8) {
        monotonic.push(c);
      }
    }
  }

  if (monotonic.length === 0) {
    const sy = tplHeight / (upHeight || tplHeight);
    return [
      { yTpl: tplHeight, yUp: upHeight },
      { yTpl: 0, yUp: 0 },
    ].map((a) => ({ yTpl: a.yTpl, yUp: a.yUp / (sy || 1) * (sy || 1) }));
  }

  return monotonic;
}

function mapUploadedYToTemplate(
  yUp: number,
  anchors: YAnchor[],
  defaultSy: number
): number {
  if (anchors.length === 0) return yUp * defaultSy;
  if (anchors.length === 1) {
    return anchors[0].yTpl + (yUp - anchors[0].yUp) * defaultSy;
  }

  // anchors are sorted top-to-bottom (yUp descending)
  if (yUp >= anchors[0].yUp) {
    const slope =
      (anchors[0].yTpl - anchors[1].yTpl) /
      Math.max(1, anchors[0].yUp - anchors[1].yUp);
    return anchors[0].yTpl + (yUp - anchors[0].yUp) * Math.min(1.4, Math.max(0.7, slope));
  }
  const last = anchors.length - 1;
  if (yUp <= anchors[last].yUp) {
    const slope =
      (anchors[last - 1].yTpl - anchors[last].yTpl) /
      Math.max(1, anchors[last - 1].yUp - anchors[last].yUp);
    return anchors[last].yTpl + (yUp - anchors[last].yUp) * Math.min(1.4, Math.max(0.7, slope));
  }

  for (let i = 0; i < last; i++) {
    const hi = anchors[i];
    const lo = anchors[i + 1];
    if (yUp <= hi.yUp && yUp >= lo.yUp) {
      const t = (yUp - lo.yUp) / Math.max(0.001, hi.yUp - lo.yUp);
      return lo.yTpl + t * (hi.yTpl - lo.yTpl);
    }
  }

  return yUp * defaultSy;
}

function deriveProfileHints(fields: ExtractedTscaField[]): Partial<TscaData> {
  const hints: Partial<TscaData> = {};
  const findVal = (patterns: RegExp[]): string | undefined => {
    for (const f of fields) {
      if (f.kind !== "text" || !f.value.trim()) continue;
      const n = f.name.toLowerCase();
      if (patterns.some((p) => p.test(n))) {
        return f.value.trim();
      }
    }
    return undefined;
  };

  hints.dob = findVal([/date of birth/, /\bdob\b/]);
  hints.home_address = findVal([/home.*address/, /^address$/]);
  hints.practice_name = findVal([/group.*corporate name/, /practice.*name/]);
  hints.practice_address = findVal([/practice location address/]);
  hints.specialty = findVal([/primary specialty/, /^specialty/]);
  hints.med_school = findVal([/medical.*school/, /professional.*school/, /issuing institution/]);
  hints.malpractice_carrier = findVal([/malpractice insurance carrier/]);
  hints.malpractice_policy_number = findVal([/policy number_18/, /policy number/]);
  hints.caqh_id = findVal([/caqh/]);

  // Remove undefined keys
  for (const k of Object.keys(hints)) {
    if (!hints[k]) delete hints[k];
  }
  return hints;
}

/**
 * Pulls data from an uploaded TSCA PDF (either fillable AcroForm OR scanned PDF with OCR)
 * for all pages EXCEPT pages 8–12, mapped directly onto the blank `lhl234.pdf` fields.
 */
export async function extractTscaDataFromPdf(
  uploadedBytes: Uint8Array,
  blankTemplateBytes: Uint8Array
): Promise<TscaExtractionResult> {
  const templateDoc = await PDFDocument.load(blankTemplateBytes, {
    ignoreEncryption: true,
  });
  const uploadedDoc = await PDFDocument.load(uploadedBytes, {
    ignoreEncryption: true,
  });

  const uploadedPageCount = uploadedDoc.getPageCount();
  const hasPages8to12 = uploadedPageCount >= 12;

  const templateWidgets = collectTemplateWidgets(templateDoc);
  const templateFieldPageMap = new Map<string, number>();
  const templateFieldKindMap = new Map<string, WidgetRect["kind"]>();
  for (const w of templateWidgets) {
    if (!templateFieldPageMap.has(w.name)) {
      templateFieldPageMap.set(w.name, w.pageIndex + 1);
      templateFieldKindMap.set(w.name, w.kind);
    }
  }

  // 1. First try reading AcroForm fields directly (if uploaded PDF is fillable)
  const formExtracted: ExtractedTscaField[] = [];
  try {
    const upForm = uploadedDoc.getForm();
    for (const f of upForm.getFields()) {
      const name = f.getName();
      const page = templateFieldPageMap.get(name);
      if (!page) continue; // Skip pages 8–12 or unknown fields

      if (f instanceof PDFTextField) {
        const val = (f.getText() || "").trim();
        if (val) {
          formExtracted.push({
            name,
            page,
            kind: "text",
            value: val,
            confidence: "form",
          });
        }
      } else if (f instanceof PDFCheckBox) {
        if (f.isChecked()) {
          formExtracted.push({
            name,
            page,
            kind: "checkbox",
            value: "true",
            confidence: "form",
          });
        }
      } else if (f instanceof PDFDropdown) {
        const sel = f.getSelected()[0];
        if (sel) {
          formExtracted.push({
            name,
            page,
            kind: "dropdown",
            value: sel,
            confidence: "form",
          });
        }
      } else if (f instanceof PDFRadioGroup) {
        const sel = f.getSelected();
        if (sel) {
          formExtracted.push({
            name,
            page,
            kind: "radio",
            value: sel,
            confidence: "form",
          });
        }
      }
    }
  } catch {
    // Non-fillable PDF — proceed to OCR extraction
  }

  if (formExtracted.length > 0) {
    formExtracted.sort((a, b) => a.page - b.page || a.name.localeCompare(b.name));
    return {
      sourceMode: "fillable",
      uploadedPageCount,
      hasPages8to12,
      extractedFields: formExtracted,
      ocrWordCount: 0,
      profileHints: deriveProfileHints(formExtracted),
    };
  }

  // 2. Scanned / Flattened PDF with OCR: extract positioned OCR text per page (excluding pages 8–12)
  const maxPages = Math.min(templateDoc.getPageCount(), uploadedPageCount);
  const targetPageIndices: number[] = [];
  for (let i = 0; i < maxPages; i++) {
    if (i >= 7 && i <= 11) continue; // Never extract fields from pages 8–12
    targetPageIndices.push(i);
  }

  const [templateTextMap, uploadedTextMap] = await Promise.all([
    extractPositionedTextByPage(blankTemplateBytes, targetPageIndices),
    extractPositionedTextByPage(uploadedBytes, targetPageIndices),
  ]);

  let ocrWordCount = 0;
  const widgetsByPage = new Map<number, WidgetRect[]>();
  for (const w of templateWidgets) {
    const list = widgetsByPage.get(w.pageIndex) || [];
    list.push(w);
    widgetsByPage.set(w.pageIndex, list);
  }

  // Build global static-label dictionary from the blank lhl234.pdf template
  const staticLabels = buildGlobalStaticLabels(templateTextMap);
  const ocrExtractedMap = new Map<string, ExtractedTscaField>();

  for (const pageIdx of targetPageIndices) {
    const upPage = uploadedTextMap.get(pageIdx);
    const tplPage = templateTextMap.get(pageIdx);
    if (!upPage || !tplPage) continue;

    ocrWordCount += upPage.items.length;

    const sy = tplPage.height / (upPage.height || tplPage.height);

    // Compute horizontal margin alignment and piecewise-linear vertical anchors
    const xform = buildHorizontalTransform(
      tplPage.items,
      upPage.items,
      tplPage.width,
      upPage.width
    );
    const anchors = buildVerticalAnchors(
      tplPage.items,
      upPage.items,
      tplPage.height,
      upPage.height
    );

    const pageWidgets = widgetsByPage.get(pageIdx) || [];
    const textWidgets = pageWidgets.filter((w) => w.kind === "text");
    const checkboxWidgets = pageWidgets.filter((w) => w.kind === "checkbox");

    // Map each uploaded OCR item into template space, strip inline label prefixes,
    // and discard all static form labels
    const mappedDataItems: PdfTextBox[] = [];
    const mappedCheckMarks: PdfTextBox[] = [];

    for (const rawItem of upPage.items) {
      const stripped = stripInlineLabelPrefix(rawItem);
      if (!stripped) continue;

      const trimmed = stripped.str.trim();
      if (!trimmed) continue;

      const mappedX = xform.mapX(stripped.x);
      const mappedW = stripped.width * xform.scaleX;
      const mappedH = stripped.height * sy;
      const rawCenterY = stripped.y + stripped.height * 0.4;
      const mappedCenterY = mapUploadedYToTemplate(rawCenterY, anchors, sy);

      const mappedBox: PdfTextBox = {
        str: trimmed,
        x: mappedX,
        y: mappedCenterY - mappedH * 0.4,
        width: mappedW,
        height: mappedH,
      };

      if (/^[xX✓✔☑☒]$/.test(trimmed)) {
        mappedCheckMarks.push(mappedBox);
        continue;
      }

      if (isGlobalStaticLabel(trimmed, staticLabels)) {
        continue;
      }

      mappedDataItems.push(mappedBox);
    }

    // Assign each provider data item to its single best-matching text widget
    const itemsByWidget = new Map<string, PdfTextBox[]>();
    for (const it of mappedDataItems) {
      const anchorX = it.x + Math.min(8, it.width / 2);
      const centerY = it.y + it.height * 0.4;

      let bestWidget: WidgetRect | null = null;
      let bestScore = Infinity;

      for (const w of textWidgets) {
        if (anchorX < w.x - 6 || anchorX > w.x + w.width + 6) continue;
        if (centerY < w.y - 7 || centerY > w.y + w.height + 7) continue;

        const wMidY = w.y + w.height / 2;
        const dy = Math.abs(centerY - wMidY);
        const dxPenalty =
          anchorX < w.x ? w.x - anchorX : anchorX > w.x + w.width ? anchorX - (w.x + w.width) : 0;
        const score = dy + dxPenalty * 0.5;
        if (score < bestScore) {
          bestScore = score;
          bestWidget = w;
        }
      }

      if (bestWidget) {
        const list = itemsByWidget.get(bestWidget.name) || [];
        list.push(it);
        itemsByWidget.set(bestWidget.name, list);
      }
    }

    for (const [widgetName, assigned] of itemsByWidget.entries()) {
      assigned.sort((a, b) => {
        if (Math.abs(a.y - b.y) > 5) return b.y - a.y;
        return a.x - b.x;
      });

      const joined = assigned
        .map((it) => it.str.trim())
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      if (
        joined &&
        !isGlobalStaticLabel(joined, staticLabels) &&
        !ocrExtractedMap.has(widgetName)
      ) {
        ocrExtractedMap.set(widgetName, {
          name: widgetName,
          page: pageIdx + 1,
          kind: "text",
          value: joined,
          confidence: "ocr",
        });
      }
    }

    // Checkmarks inside checkbox widgets (when OCR emits X / ☑ / ☒)
    for (const w of checkboxWidgets) {
      const markInside = mappedCheckMarks.find((it) => {
        const cx = it.x + it.width / 2;
        const cy = it.y + it.height * 0.4;
        return (
          cx >= w.x - 5 &&
          cx <= w.x + w.width + 5 &&
          cy >= w.y - 5 &&
          cy <= w.y + w.height + 5
        );
      });

      if (markInside && !ocrExtractedMap.has(w.name)) {
        ocrExtractedMap.set(w.name, {
          name: w.name,
          page: pageIdx + 1,
          kind: "checkbox",
          value: "true",
          confidence: "ocr",
        });
      }
    }
  }

  const extractedFields = Array.from(ocrExtractedMap.values()).sort(
    (a, b) => a.page - b.page || a.name.localeCompare(b.name)
  );

  return {
    sourceMode: ocrWordCount > 0 ? "ocr" : "empty",
    uploadedPageCount,
    hasPages8to12,
    extractedFields,
    ocrWordCount,
    profileHints: deriveProfileHints(extractedFields),
  };
}

/**
 * Pulls data from freshly scanned TSCA PNG pages by running local offline Windows OCR
 * ONLY on pages 1–7 & 13–20 (skipping pages 8–12 completely for speed), then mapping
 * the positioned OCR words onto the blank `lhl234.pdf` fields using the exact same
 * horizontal + vertical anchor alignment and static-label filtering.
 */
export async function extractTscaDataFromScannedPages(
  pngPages: Uint8Array[],
  blankTemplateBytes: Uint8Array,
  ocrPageFn: (pngBytes: Uint8Array) => Promise<OcrPageResult>,
  onProgress?: (completed: number, total: number) => void
): Promise<TscaExtractionResult> {
  const templateDoc = await PDFDocument.load(blankTemplateBytes, {
    ignoreEncryption: true,
  });

  const uploadedPageCount = pngPages.length;
  const hasPages8to12 = uploadedPageCount >= 12;
  const maxPages = Math.min(templateDoc.getPageCount(), uploadedPageCount);

  const targetPageIndices: number[] = [];
  for (let i = 0; i < maxPages; i++) {
    if (i >= 7 && i <= 11) continue; // Skip pages 8–12 completely — NO OCR
    targetPageIndices.push(i);
  }

  const templateWidgets = collectTemplateWidgets(templateDoc);
  const templateTextMap = await extractPositionedTextByPage(
    blankTemplateBytes,
    targetPageIndices
  );

  // Run local Windows OCR only on pages 1–7 & 13–20
  const uploadedTextMap = new Map<
    number,
    { width: number; height: number; items: PdfTextBox[] }
  >();
  let completed = 0;
  for (const idx of targetPageIndices) {
    const res = await ocrPageFn(pngPages[idx]);
    completed++;
    onProgress?.(completed, targetPageIndices.length);

    const imgW = res.image_width || 1;
    const imgH = res.image_height || 1;
    // Convert top-left pixel coordinates to bottom-left PDF coordinate convention
    const items: PdfTextBox[] = res.words.map((w) => ({
      str: w.text,
      x: w.x,
      y: imgH - (w.y + w.height),
      width: w.width,
      height: w.height,
    }));
    uploadedTextMap.set(idx, { width: imgW, height: imgH, items });
  }

  let ocrWordCount = 0;
  const widgetsByPage = new Map<number, WidgetRect[]>();
  for (const w of templateWidgets) {
    const list = widgetsByPage.get(w.pageIndex) || [];
    list.push(w);
    widgetsByPage.set(w.pageIndex, list);
  }

  const staticLabels = buildGlobalStaticLabels(templateTextMap);
  const ocrExtractedMap = new Map<string, ExtractedTscaField>();

  for (const pageIdx of targetPageIndices) {
    const upPage = uploadedTextMap.get(pageIdx);
    const tplPage = templateTextMap.get(pageIdx);
    if (!upPage || !tplPage) continue;

    ocrWordCount += upPage.items.length;

    const sy = tplPage.height / (upPage.height || tplPage.height);
    const xform = buildHorizontalTransform(
      tplPage.items,
      upPage.items,
      tplPage.width,
      upPage.width
    );
    const anchors = buildVerticalAnchors(
      tplPage.items,
      upPage.items,
      tplPage.height,
      upPage.height
    );

    const pageWidgets = widgetsByPage.get(pageIdx) || [];
    const textWidgets = pageWidgets.filter((w) => w.kind === "text");
    const checkboxWidgets = pageWidgets.filter((w) => w.kind === "checkbox");

    const mappedDataItems: PdfTextBox[] = [];
    const mappedCheckMarks: PdfTextBox[] = [];

    for (const rawItem of upPage.items) {
      const stripped = stripInlineLabelPrefix(rawItem);
      if (!stripped) continue;
      const trimmed = stripped.str.trim();
      if (!trimmed) continue;

      const mappedX = xform.mapX(stripped.x);
      const mappedW = stripped.width * xform.scaleX;
      const mappedH = stripped.height * sy;
      const rawCenterY = stripped.y + stripped.height * 0.4;
      const mappedCenterY = mapUploadedYToTemplate(rawCenterY, anchors, sy);

      const mappedBox: PdfTextBox = {
        str: trimmed,
        x: mappedX,
        y: mappedCenterY - mappedH * 0.4,
        width: mappedW,
        height: mappedH,
      };

      if (/^[xX✓✔☑☒]$/.test(trimmed)) {
        mappedCheckMarks.push(mappedBox);
        continue;
      }
      if (isGlobalStaticLabel(trimmed, staticLabels)) {
        continue;
      }
      mappedDataItems.push(mappedBox);
    }

    const itemsByWidget = new Map<string, PdfTextBox[]>();
    for (const it of mappedDataItems) {
      const anchorX = it.x + Math.min(8, it.width / 2);
      const centerY = it.y + it.height * 0.4;

      let bestWidget: WidgetRect | null = null;
      let bestScore = Infinity;

      for (const w of textWidgets) {
        if (anchorX < w.x - 6 || anchorX > w.x + w.width + 6) continue;
        if (centerY < w.y - 7 || centerY > w.y + w.height + 7) continue;

        const wMidY = w.y + w.height / 2;
        const dy = Math.abs(centerY - wMidY);
        const dxPenalty =
          anchorX < w.x
            ? w.x - anchorX
            : anchorX > w.x + w.width
            ? anchorX - (w.x + w.width)
            : 0;
        const score = dy + dxPenalty * 0.5;
        if (score < bestScore) {
          bestScore = score;
          bestWidget = w;
        }
      }

      if (bestWidget) {
        const list = itemsByWidget.get(bestWidget.name) || [];
        list.push(it);
        itemsByWidget.set(bestWidget.name, list);
      }
    }

    for (const [widgetName, assigned] of itemsByWidget.entries()) {
      assigned.sort((a, b) => {
        if (Math.abs(a.y - b.y) > 5) return b.y - a.y;
        return a.x - b.x;
      });
      const joined = assigned
        .map((it) => it.str.trim())
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();

      if (
        joined &&
        !isGlobalStaticLabel(joined, staticLabels) &&
        !ocrExtractedMap.has(widgetName)
      ) {
        ocrExtractedMap.set(widgetName, {
          name: widgetName,
          page: pageIdx + 1,
          kind: "text",
          value: joined,
          confidence: "ocr",
        });
      }
    }

    for (const w of checkboxWidgets) {
      const markInside = mappedCheckMarks.find((it) => {
        const cx = it.x + it.width / 2;
        const cy = it.y + it.height * 0.4;
        return (
          cx >= w.x - 5 &&
          cx <= w.x + w.width + 5 &&
          cy >= w.y - 5 &&
          cy <= w.y + w.height + 5
        );
      });
      if (markInside && !ocrExtractedMap.has(w.name)) {
        ocrExtractedMap.set(w.name, {
          name: w.name,
          page: pageIdx + 1,
          kind: "checkbox",
          value: "true",
          confidence: "ocr",
        });
      }
    }
  }

  const extractedFields = Array.from(ocrExtractedMap.values()).sort(
    (a, b) => a.page - b.page || a.name.localeCompare(b.name)
  );

  return {
    sourceMode: ocrWordCount > 0 ? "ocr" : "empty",
    uploadedPageCount,
    hasPages8to12,
    extractedFields,
    ocrWordCount,
    profileHints: deriveProfileHints(extractedFields),
  };
}

/**
 * Builds the provider's Master TSCA PDF from the blank fillable `lhl234.pdf` template by:
 * 1. Writing all confirmed extracted field values into pages 1–7 & 13–20 (preserving fillability)
 * 2. Directly replacing pages 8–12 (0-based indices 7..=11) with pages 8–12 from the uploaded TSCA
 *    (pruning orphaned widgets from the replaced blank pages 8–12)
 *
 * The raw uploaded TSCA file is never saved anywhere (discarded except for its pages 8–12).
 */
export async function buildMasterTscaFromTransfer(
  blankTemplateBytes: Uint8Array,
  uploadedBytes: Uint8Array,
  fieldsToApply: ExtractedTscaField[]
): Promise<{
  bytes: Uint8Array;
  pageCount: number;
  appliedFieldCount: number;
  replacedPages8to12: boolean;
}> {
  const masterDoc = await PDFDocument.load(blankTemplateBytes, {
    ignoreEncryption: true,
  });
  const form = masterDoc.getForm();

  let appliedFieldCount = 0;
  for (const field of fieldsToApply) {
    // Safety guard: never write fields onto pages 8–12
    if (field.page >= 8 && field.page <= 12) continue;
    try {
      if (field.kind === "text") {
        const tf = form.getTextField(field.name);
        if (field.value.trim()) {
          tf.setText(field.value.trim());
          appliedFieldCount++;
        }
      } else if (field.kind === "checkbox") {
        const cb = form.getCheckBox(field.name);
        if (field.value === "true") {
          cb.check();
          appliedFieldCount++;
        } else {
          cb.uncheck();
        }
      } else if (field.kind === "dropdown") {
        const dd = form.getDropdown(field.name);
        if (field.value.trim()) {
          dd.select(field.value.trim());
          appliedFieldCount++;
        }
      } else if (field.kind === "radio") {
        const rg = form.getRadioGroup(field.name);
        if (field.value.trim()) {
          rg.select(field.value.trim());
          appliedFieldCount++;
        }
      }
    } catch {
      // Ignore individual field mismatch so the rest of the transfer succeeds
    }
  }

  // Replace pages 8–12 directly with pages 8–12 from the uploaded TSCA
  const uploadedDoc = await PDFDocument.load(uploadedBytes, {
    ignoreEncryption: true,
  });
  let replacedPages8to12 = false;

  if (uploadedDoc.getPageCount() >= 12 && masterDoc.getPageCount() >= 12) {
    const existingPages = masterDoc.getPages();
    const keptPages = [
      ...existingPages.slice(0, 7),
      ...existingPages.slice(12),
    ];
    const keptPageRefs = new Set(keptPages.map((p) => p.ref.toString()));
    const keptAnnotRefs = new Set<string>();
    for (const p of keptPages) {
      const annots = p.node.Annots();
      if (annots) {
        for (let j = 0; j < annots.size(); j++) {
          const ref = annots.get(j);
          if (ref instanceof PDFRef) keptAnnotRefs.add(ref.toString());
        }
      }
    }

    for (let i = 11; i >= 7; i--) {
      masterDoc.removePage(i);
    }
    pruneOrphanedAcroFormFields(masterDoc, keptPageRefs, keptAnnotRefs);

    const copiedPages = await masterDoc.copyPages(uploadedDoc, [7, 8, 9, 10, 11]);
    for (let offset = 0; offset < copiedPages.length; offset++) {
      masterDoc.insertPage(7 + offset, copiedPages[offset]);
    }
    replacedPages8to12 = true;
  }

  const outBytes = await masterDoc.save({ useObjectStreams: false });
  return {
    bytes: outBytes,
    pageCount: masterDoc.getPageCount(),
    appliedFieldCount,
    replacedPages8to12,
  };
}

let cachedTemplateFields: TscaTemplateField[] | null = null;

/**
 * Extracts the complete schema of editable AcroForm fields on pages 1–7 & 13–20
 * of the blank Form LHL234 template (explicitly excluding pages 8–12).
 * Results are sorted in reading order (page asc, top-to-bottom, left-to-right).
 */
export async function getTscaTemplateFields(
  blankTemplateBytes: Uint8Array
): Promise<TscaTemplateField[]> {
  if (cachedTemplateFields) return cachedTemplateFields;

  const templateDoc = await PDFDocument.load(blankTemplateBytes, {
    ignoreEncryption: true,
  });
  const pages = templateDoc.getPages();
  const pageIndexByRef = new Map<string, number>();
  pages.forEach((p, idx) => pageIndexByRef.set(p.ref.toString(), idx));

  const fieldsOut: TscaTemplateField[] = [];
  const form = templateDoc.getForm();

  for (const field of form.getFields()) {
    let kind: TscaTemplateField["kind"] | null = null;
    let options: string[] | undefined;
    let multiline = false;
    if (field instanceof PDFTextField) {
      kind = "text";
      try {
        multiline = field.isMultiline();
      } catch {
        multiline = false;
      }
    } else if (field instanceof PDFCheckBox) kind = "checkbox";
    else if (field instanceof PDFDropdown) {
      kind = "dropdown";
      try {
        options = field.getOptions();
      } catch {
        options = undefined;
      }
    } else if (field instanceof PDFRadioGroup) {
      kind = "radio";
      try {
        options = field.getOptions();
      } catch {
        options = undefined;
      }
    }
    if (!kind) continue;

    const name = field.getName();
    const widgets = field.acroField.getWidgets();

    for (let wi = 0; wi < widgets.length; wi++) {
      const w = widgets[wi];
      const pRef = w.P();
      const pageIndex = pRef ? pageIndexByRef.get(pRef.toString()) : undefined;
      if (pageIndex === undefined) continue;
      // Exclude pages 8–12 (0-based indices 7..=11)
      if (pageIndex >= 7 && pageIndex <= 11) continue;

      const rawRect = w.getRectangle();
      // Normalize negative width/height rectangles (e.g. Page 2 radio buttons with height: -7)
      const normX = Math.min(rawRect.x, rawRect.x + rawRect.width);
      const normY = Math.min(rawRect.y, rawRect.y + rawRect.height);
      const normW = Math.abs(rawRect.width);
      const normH = Math.abs(rawRect.height);
      if (normW < 1 || normH < 1) continue;

      // Determine the exact option value for each radio button widget
      let optionValue: string | undefined;
      if (kind === "radio") {
        let onVal: string | undefined;
        try {
          onVal = w.getOnValue()?.decodeText();
        } catch {
          onVal = undefined;
        }
        if (onVal && options && options.includes(onVal)) {
          optionValue = onVal;
        } else if (options && options[wi]) {
          optionValue = options[wi];
        } else if (onVal) {
          optionValue = onVal;
        } else {
          optionValue = "Yes";
        }
      }

      const { width: pageWidth, height: pageHeight } = pages[pageIndex].getSize();
      fieldsOut.push({
        id: `${name}__w${wi}`,
        name,
        page: pageIndex + 1,
        kind,
        options,
        optionValue,
        multiline: multiline || normH > 28,
        x: normX,
        y: normY,
        width: normW,
        height: normH,
        pageWidth,
        pageHeight,
      });
    }
  }

  fieldsOut.sort((a, b) => {
    if (a.page !== b.page) return a.page - b.page;
    if (Math.abs(a.y - b.y) > 8) return b.y - a.y;
    return a.x - b.x;
  });

  cachedTemplateFields = fieldsOut;
  return fieldsOut;
}

/**
 * Generates a freshly populated fillable Master TSCA PDF from:
 * 1. The blank fillable `lhl234.pdf` template
 * 2. The provider's current editable `fieldValues` (applied to pages 1–7 & 13–20 only)
 * 3. Pages 8–12 taken directly from `pages8to12SourceBytes` (the provider's current Master TSCA
 *    or uploaded PDF) so uploaded pages 8–12 are preserved verbatim.
 */
export async function populateMasterTscaFromFields(
  blankTemplateBytes: Uint8Array,
  pages8to12SourceBytes: Uint8Array | null,
  fieldValues: Record<string, string>
): Promise<{
  bytes: Uint8Array;
  pageCount: number;
  appliedFieldCount: number;
  preservedPages8to12: boolean;
}> {
  const schema = await getTscaTemplateFields(blankTemplateBytes);
  const appliedNames = new Set<string>();
  const fieldsToApply: ExtractedTscaField[] = [];
  for (const sf of schema) {
    if (appliedNames.has(sf.name)) continue;
    const rawVal = fieldValues[sf.name];
    if (rawVal === undefined || rawVal === "") continue;
    appliedNames.add(sf.name);
    fieldsToApply.push({
      name: sf.name,
      page: sf.page,
      kind: sf.kind,
      value: rawVal,
      confidence: "form",
    });
  }

  const masterDoc = await PDFDocument.load(blankTemplateBytes, {
    ignoreEncryption: true,
  });
  const form = masterDoc.getForm();

  let appliedFieldCount = 0;
  for (const field of fieldsToApply) {
    if (field.page >= 8 && field.page <= 12) continue;
    try {
      if (field.kind === "text") {
        const tf = form.getTextField(field.name);
        if (field.value.trim()) {
          tf.setText(field.value);
          appliedFieldCount++;
        }
      } else if (field.kind === "checkbox") {
        const cb = form.getCheckBox(field.name);
        if (field.value === "true") {
          cb.check();
          appliedFieldCount++;
        } else {
          cb.uncheck();
        }
      } else if (field.kind === "dropdown") {
        const dd = form.getDropdown(field.name);
        if (field.value.trim()) {
          dd.select(field.value.trim());
          appliedFieldCount++;
        }
      } else if (field.kind === "radio") {
        const rg = form.getRadioGroup(field.name);
        if (field.value.trim()) {
          rg.select(field.value.trim());
          appliedFieldCount++;
        }
      }
    } catch {
      // Skip individual field mismatch
    }
  }

  let preservedPages8to12 = false;
  if (pages8to12SourceBytes && masterDoc.getPageCount() >= 12) {
    const srcDoc = await PDFDocument.load(pages8to12SourceBytes, {
      ignoreEncryption: true,
    });
    const srcCount = srcDoc.getPageCount();
    const indicesToCopy =
      srcCount >= 12
        ? [7, 8, 9, 10, 11]
        : srcCount > 0
        ? srcDoc.getPageIndices()
        : [];

    if (indicesToCopy.length > 0) {
      const existingPages = masterDoc.getPages();
      const keptPages = [
        ...existingPages.slice(0, 7),
        ...existingPages.slice(12),
      ];
      const keptPageRefs = new Set(keptPages.map((p) => p.ref.toString()));
      const keptAnnotRefs = new Set<string>();
      for (const p of keptPages) {
        const annots = p.node.Annots();
        if (annots) {
          for (let j = 0; j < annots.size(); j++) {
            const ref = annots.get(j);
            if (ref instanceof PDFRef) keptAnnotRefs.add(ref.toString());
          }
        }
      }

      for (let i = 11; i >= 7; i--) {
        masterDoc.removePage(i);
      }
      pruneOrphanedAcroFormFields(masterDoc, keptPageRefs, keptAnnotRefs);

      const copiedPages = await masterDoc.copyPages(srcDoc, indicesToCopy);
      for (let offset = 0; offset < copiedPages.length; offset++) {
        masterDoc.insertPage(7 + offset, copiedPages[offset]);
      }
      preservedPages8to12 = true;
    }
  }

  const outBytes = await masterDoc.save({ useObjectStreams: false });
  return {
    bytes: outBytes,
    pageCount: masterDoc.getPageCount(),
    appliedFieldCount,
    preservedPages8to12,
  };
}

let cachedPdfjsDocPromise: Promise<pdfjsLib.PDFDocumentProxy> | null = null;

function getCachedBlankPdfjsDoc(
  blankTemplateBytes: Uint8Array
): Promise<pdfjsLib.PDFDocumentProxy> {
  if (!cachedPdfjsDocPromise) {
    const task = pdfjsLib.getDocument({
      data: new Uint8Array(blankTemplateBytes),
      useSystemFonts: true,
    });
    cachedPdfjsDocPromise = task.promise.catch((err) => {
      cachedPdfjsDocPromise = null;
      throw err;
    });
  }
  return cachedPdfjsDocPromise;
}

/**
 * Renders a 1-indexed page of the blank Form LHL234 PDF onto an HTML canvas
 * at crisp HiDPI resolution, suppressing raw PDF widget annotations so live
 * HTML form inputs can sit cleanly on top of the form layout.
 */
export async function renderBlankTscaPageToCanvas(
  blankTemplateBytes: Uint8Array,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  scale = 1.5
): Promise<{ width: number; height: number; cancel: () => void }> {
  const doc = await getCachedBlankPdfjsDoc(blankTemplateBytes);
  const page = await doc.getPage(pageNumber);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const viewport = page.getViewport({ scale });
  const hiDpiViewport = page.getViewport({ scale: scale * dpr });

  canvas.width = Math.floor(hiDpiViewport.width);
  canvas.height = Math.floor(hiDpiViewport.height);
  canvas.style.width = `${Math.floor(viewport.width)}px`;
  canvas.style.height = `${Math.floor(viewport.height)}px`;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not acquire 2D canvas context");
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const renderTask = page.render({
    canvas,
    canvasContext: ctx,
    viewport: hiDpiViewport,
    annotationMode: pdfjsLib.AnnotationMode.DISABLE,
  });

  await renderTask.promise;
  return {
    width: viewport.width,
    height: viewport.height,
    cancel: () => {
      try {
        renderTask.cancel();
      } catch {
        // ignore
      }
    },
  };
}
