import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef } from "pdf-lib";

export interface TscaPdfInfo {
  pageCount: number;
  fieldCount: number;
}

/**
 * Inspects a TSCA PDF (Master or blank lhl234.pdf) for page count and interactive AcroForm fields.
 */
export async function inspectTscaPdf(bytes: Uint8Array): Promise<TscaPdfInfo> {
  const pdfDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const pageCount = pdfDoc.getPageCount();
  let fieldCount = 0;
  try {
    fieldCount = pdfDoc.getForm().getFields().length;
  } catch {
    fieldCount = 0;
  }
  return { pageCount, fieldCount };
}

/**
 * Recursively prunes `/AcroForm /Fields` (and any `/Kids` arrays) so ONLY
 * fields/widgets belonging to `keptPageRefs` / `keptAnnotRefs` remain.
 *
 * Why this is essential for BoldSign:
 * `pdf-lib`'s `removePage(i)` removes pages from `/Pages` but leaves all deleted
 * pages' fields dangling in `/AcroForm /Fields` with broken `/P` page refs.
 * Pruning orphaned entries ensures 0 dangling widgets so BoldSign cleanly
 * auto-detects and converts every interactive field on pages 8–12.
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
    // Strip XFA if present so BoldSign uses pure AcroForm fields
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

  // Capture the 5 kept pages (indices 7..=11) and their annotation refs BEFORE removing pages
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

  // Remove unwanted pages IN PLACE (looping backward preserves indices and AcroForm catalog)
  for (let i = totalPages - 1; i >= 0; i--) {
    if (i < 7 || i > 11) {
      pdfDoc.removePage(i);
    }
  }

  // Prune orphaned fields from deleted pages so BoldSign sees ONLY pages 8–12 fields
  pruneOrphanedAcroFormFields(pdfDoc, keptPageRefs, keptAnnotRefs);

  // Save directly WITHOUT flattening the form, using classic xref for maximum BoldSign compatibility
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
 * Updates an existing Master TSCA PDF (`TSCA_Master.pdf`) by:
 * 1. Loading a copy of the existing Master TSCA PDF (must have >= 12 pages)
 * 2. Removing its current pages 8–12 (0-based indices 7..=11) and pruning their old widgets
 * 3. Inserting all pages from the new PDF at page 8 (0-based index 7)
 *
 * Caller is responsible for archiving the previous `TSCA_Master.pdf` before saving
 * the returned bytes (handled automatically by `api.importTscaMasterBytes`).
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
  const newIndices = newDoc.getPageIndices();
  if (newIndices.length === 0) {
    throw new Error("The selected PDF contains no pages.");
  }

  // Capture refs of pages we are keeping (pages 1–7 and 13+)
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

  // Remove current pages 8–12 (0-based indices 11 down to 7)
  for (let i = 11; i >= 7; i--) {
    masterDoc.removePage(i);
  }

  // Prune orphaned fields from the removed old pages 8–12
  pruneOrphanedAcroFormFields(masterDoc, keptPageRefs, keptAnnotRefs);

  // Copy pages from new PDF and insert them starting at index 7 (page 8)
  const copiedPages = await masterDoc.copyPages(newDoc, newIndices);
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
