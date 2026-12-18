import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { api } from "../api";
import type { ProviderDetail, SettingsMap } from "../types";
import { formatDateUs, formatProviderFullName, todayYmd } from "./dates";

/**
 * Compiles all active PDFs for a provider (credentials + PSV evidence) into a single
 * Surveyor Audit Binder PDF with a generated cover / table of contents page.
 */
export async function buildSurveyorAuditBinderPdf(
  detail: ProviderDetail,
  settings: SettingsMap
): Promise<{ bytes: Uint8Array; includedCount: number; skippedFiles: string[] }> {
  const master = await PDFDocument.create();
  const fontRegular = await master.embedFont(StandardFonts.Helvetica);
  const fontBold = await master.embedFont(StandardFonts.HelveticaBold);

  // Page 1: Surveyor Audit Cover Sheet & Index
  const page = master.addPage([612, 792]);
  const { height } = page.getSize();
  let y = height - 54;

  const drawLine = (
    text: string,
    size = 10,
    bold = false,
    color = rgb(0.06, 0.09, 0.16)
  ) => {
    if (y < 54) return;
    page.drawText(text.slice(0, 95), {
      x: 48,
      y,
      size,
      font: bold ? fontBold : fontRegular,
      color,
    });
    y -= size + 6;
  };

  drawLine(
    settings.facility_name || "CredTrack Credentialing",
    16,
    true,
    rgb(0.11, 0.23, 0.54)
  );
  drawLine("SURVEYOR AUDIT BINDER — PROVIDER CREDENTIALING FILE", 13, true);
  y -= 6;
  drawLine(
    `Provider: ${formatProviderFullName(detail.provider)}   |   NPI: ${detail.provider.npi || "N/A"}`,
    10,
    true
  );
  drawLine(
    `Status: ${detail.provider.status}   |   Initial Appt: ${formatDateUs(detail.provider.initial_appointment_date, "N/A")}   |   Next Reappt Due: ${formatDateUs(detail.provider.next_reappointment_due, "N/A")}`,
    9.5
  );
  drawLine(`Compiled On: ${formatDateUs(todayYmd())}`, 9.5, false, rgb(0.39, 0.45, 0.55));
  y -= 10;

  drawLine("ACTIVE CREDENTIALS INVENTORY", 11, true, rgb(0.11, 0.23, 0.54));
  const activeCreds = detail.credentials.filter((c) => c.status === "Active");
  for (const c of activeCreds) {
    const fileTag = c.file_path ? "[PDF Attached]" : "[No File]";
    drawLine(
      `• ${c.label} | #${c.license_number || "—"} | Exp: ${formatDateUs(c.expiration_date, "N/A")} | ${fileTag}`,
      9
    );
  }

  y -= 10;
  drawLine("PRIMARY SOURCE VERIFICATION (PSV) LOG", 11, true, rgb(0.11, 0.23, 0.54));
  if (detail.psv_logs.length === 0) {
    drawLine("• No PSV checks recorded.", 9);
  } else {
    for (const log of detail.psv_logs.slice(0, 12)) {
      drawLine(
        `• ${formatDateUs(log.verified_date)} | ${log.source_name} | ${log.verification_status} | By: ${log.verified_by}`,
        9
      );
    }
  }

  // Collect unique active PDFs to append
  const pdfPaths: { label: string; relPath: string }[] = [];
  const seen = new Set<string>();

  for (const c of activeCreds) {
    if (c.file_path && !seen.has(c.file_path)) {
      seen.add(c.file_path);
      pdfPaths.push({ label: c.label, relPath: c.file_path });
    }
  }
  for (const log of detail.psv_logs) {
    if (log.evidence_file_path && !seen.has(log.evidence_file_path)) {
      seen.add(log.evidence_file_path);
      pdfPaths.push({
        label: `PSV Evidence: ${log.source_name}`,
        relPath: log.evidence_file_path,
      });
    }
  }

  let includedCount = 0;
  const skippedFiles: string[] = [];

  for (const item of pdfPaths) {
    if (!item.relPath.toLowerCase().endsWith(".pdf")) {
      skippedFiles.push(`${item.label} (${item.relPath} — non-PDF)`);
      continue;
    }
    try {
      const bytes = await api.readFileBytes(item.relPath);
      const srcDoc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const copied = await master.copyPages(srcDoc, srcDoc.getPageIndices());
      for (const p of copied) {
        master.addPage(p);
      }
      includedCount++;
    } catch {
      skippedFiles.push(`${item.label} (${item.relPath})`);
    }
  }

  const outBytes = await master.save();
  return { bytes: outBytes, includedCount, skippedFiles };
}
