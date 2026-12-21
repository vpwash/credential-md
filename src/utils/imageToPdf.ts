import { PDFDocument } from "pdf-lib";

const IMAGE_EXT_RE = /\.(bmp|jpe?g|png|tiff?)$/i;

export function isConvertibleImageFilename(filename: string): boolean {
  return IMAGE_EXT_RE.test(filename.trim());
}

/**
 * Converts one or more PNG page images into a single clean PDF document.
 * Each page is sized to US Letter (612x792 portrait, or 792x612 landscape)
 * with the scanned image fitted edge-to-edge preserving aspect ratio.
 *
 * Runs purely in memory with zero OCR overhead — ideal for credentials,
 * PSV evidence, archived documents, and TSCA pages 8–12.
 */
export async function buildPdfFromPngPages(
  pngPages: Uint8Array[]
): Promise<Uint8Array> {
  if (pngPages.length === 0) {
    throw new Error("No scanned pages to convert to PDF.");
  }

  const pdfDoc = await PDFDocument.create();

  for (const pngBytes of pngPages) {
    const embedded = await pdfDoc.embedPng(pngBytes);
    const imgW = embedded.width;
    const imgH = embedded.height;
    const isLandscape = imgW > imgH;
    const pageW = isLandscape ? 792 : 612;
    const pageH = isLandscape ? 612 : 792;

    const page = pdfDoc.addPage([pageW, pageH]);
    const scale = Math.min(pageW / imgW, pageH / imgH);
    const drawW = imgW * scale;
    const drawH = imgH * scale;
    const drawX = (pageW - drawW) / 2;
    const drawY = (pageH - drawH) / 2;

    page.drawImage(embedded, {
      x: drawX,
      y: drawY,
      width: drawW,
      height: drawH,
    });
  }

  return pdfDoc.save({ useObjectStreams: false });
}
