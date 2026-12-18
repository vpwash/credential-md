import PizZip from "pizzip";
import Docxtemplater from "docxtemplater";
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import type {
  Credential,
  CycleType,
  Provider,
  PsvLog,
  RequestedAttachment,
  SettingsMap,
  TscaData,
} from "../types";
import { formatDateUs, formatProviderFullName, todayYmd } from "./dates";

/**
 * Standard [[Placeholder]] Dictionary passed to every .docx template.
 * Keeps BoldSign {{sign|1|*}} double-curly tags completely untouched.
 */
export function buildPlaceholderDictionary(
  provider: Provider,
  credentials: Credential[],
  settings: SettingsMap,
  cycleType: CycleType,
  requestedAttachments: RequestedAttachment[]
): Record<string, unknown> {
  const findCred = (cat: string) =>
    credentials.find((c) => c.category === cat && c.status === "Active");

  const tmb = findCred("TMB_LICENSE");
  const bon = findCred("BON_LICENSE");
  const dea = findCred("DEA");
  const board = findCred("BOARD_CERT") || findCred("NBCRNA");
  const acls = findCred("ACLS");
  const bls = findCred("BLS");
  const mal = findCred("MALPRACTICE_COI");

  let tsca: TscaData = {};
  try {
    tsca = JSON.parse(provider.tsca_json || "{}");
  } catch {
    tsca = {};
  }

  const flattenedTsca: Record<string, string> = {};
  for (const [k, v] of Object.entries(tsca)) {
    if (typeof v !== "string") continue;
    const key = k.startsWith("tsca_") ? k : `tsca_${k}`;
    flattenedTsca[key] = v || "";
  }

  return {
    // Provider Core
    full_name: formatProviderFullName(provider),
    first_name: provider.first_name || "",
    middle_name: provider.middle_name || "",
    last_name: provider.last_name || "",
    suffix: provider.suffix || "",
    provider_type: provider.provider_type || "",
    email: provider.email || "",
    phone: provider.phone || "",
    npi: provider.npi || "",

    // Credentials (Auto-flattened)
    tmb_license_number: tmb?.license_number || "",
    tmb_license_exp: formatDateUs(tmb?.expiration_date),
    bon_license_number: bon?.license_number || "",
    bon_license_exp: formatDateUs(bon?.expiration_date),
    dea_number: dea?.license_number || "",
    dea_exp: formatDateUs(dea?.expiration_date),
    board_cert_number: board?.license_number || "",
    board_cert_exp: formatDateUs(board?.expiration_date),
    acls_exp: formatDateUs(acls?.expiration_date),
    bls_exp: formatDateUs(bls?.expiration_date),
    malpractice_carrier: mal?.issuing_body || tsca.malpractice_carrier || "",
    malpractice_limits: mal?.coverage_limits || "",
    malpractice_exp: formatDateUs(mal?.expiration_date),

    // Facility & Signers
    facility_name: settings.facility_name || "",
    facility_address: settings.facility_address || "",
    facility_phone: settings.facility_phone || "",
    medical_director_name: settings.medical_director_name || "",
    coo_name: settings.coo_name || "",
    cycle_type:
      cycleType === "INITIAL"
        ? "Initial Appointment"
        : "3-Year Recredentialing",
    today_date: formatDateUs(todayYmd()),
    reappointment_due_date: formatDateUs(provider.next_reappointment_due),

    // Flattened TSCA fields
    ...flattenedTsca,

    // Dynamic Missing / Expiring Certs Array
    requested_attachments: requestedAttachments.map((a) => ({
      label: a.label,
      status_note: a.status_note,
      expiration_date: formatDateUs(a.expiration_date, "N/A"),
    })),
  };
}

/**
 * Renders a .docx template using docxtemplater with strict [[ ... ]] delimiters.
 * BoldSign {{sign|1|*}}, {{date|1|*}}, etc. pass through completely untouched.
 */
export function renderDocxTemplate(
  templateBytes: Uint8Array,
  data: Record<string, unknown>
): Uint8Array {
  const zip = new PizZip(templateBytes);
  const doc = new Docxtemplater(zip, {
    delimiters: { start: "[[", end: "]]" },
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: () => "",
  });

  doc.render(data);

  const out = doc.getZip().generate({
    type: "uint8array",
    mimeType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  return out;
}

const thinBorder = {
  style: BorderStyle.SINGLE,
  size: 4,
  color: "CBD5E1",
};

const tableBorders = {
  top: thinBorder,
  bottom: thinBorder,
  left: thinBorder,
  right: thinBorder,
  insideHorizontal: thinBorder,
  insideVertical: thinBorder,
};

/**
 * Programmatically creates `01_Required_Uploads_Cover.docx` via `docx`.
 * Lists ONLY the requested certifications with generous whitespace boxes on the right
 * for dropping BoldSign Attachment fields in 15 seconds.
 */
export async function generateRequiredUploadsCoverDocx(
  provider: Provider,
  settings: SettingsMap,
  cycleType: CycleType,
  requestedAttachments: RequestedAttachment[]
): Promise<Uint8Array> {
  const fullName = formatProviderFullName(provider);
  const cycleLabel =
    cycleType === "INITIAL"
      ? "Initial Credentialing & Privileging"
      : "3-Year Recredentialing & Reappointment";

  const rows: TableRow[] = [
    new TableRow({
      tableHeader: true,
      children: [
        new TableCell({
          width: { size: 52, type: WidthType.PERCENTAGE },
          shading: { fill: "F1F5F9", type: ShadingType.CLEAR },
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: "Required Certification / Document",
                  bold: true,
                  size: 20,
                  font: "Calibri",
                  color: "0F172A",
                }),
              ],
            }),
          ],
        }),
        new TableCell({
          width: { size: 48, type: WidthType.PERCENTAGE },
          shading: { fill: "F1F5F9", type: ShadingType.CLEAR },
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: "Attach Document Here (BoldSign Attachment Field)",
                  bold: true,
                  size: 20,
                  font: "Calibri",
                  color: "0F172A",
                }),
              ],
            }),
          ],
        }),
      ],
    }),
  ];

  if (requestedAttachments.length === 0) {
    rows.push(
      new TableRow({
        children: [
          new TableCell({
            columnSpan: 2,
            children: [
              new Paragraph({
                spacing: { before: 160, after: 160 },
                children: [
                  new TextRun({
                    text: "All required certifications are currently on file and up to date. No additional document uploads are requested for this cycle.",
                    italics: true,
                    size: 20,
                    font: "Calibri",
                    color: "334155",
                  }),
                ],
              }),
            ],
          }),
        ],
      })
    );
  } else {
    for (const item of requestedAttachments) {
      rows.push(
        new TableRow({
          children: [
            new TableCell({
              width: { size: 52, type: WidthType.PERCENTAGE },
              children: [
                new Paragraph({
                  spacing: { before: 140, after: 60 },
                  children: [
                    new TextRun({
                      text: item.label,
                      bold: true,
                      size: 22,
                      font: "Calibri",
                      color: "0F172A",
                    }),
                  ],
                }),
                new Paragraph({
                  spacing: { after: 140 },
                  children: [
                    new TextRun({
                      text: `Status: ${item.status_note}`,
                      size: 18,
                      font: "Calibri",
                      color: "64748B",
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: 48, type: WidthType.PERCENTAGE },
              children: [
                // Generous whitespace box for BoldSign Attachment field placement
                new Paragraph({
                  spacing: { before: 260, after: 260 },
                  alignment: AlignmentType.CENTER,
                  children: [
                    new TextRun({
                      text: "[ Drop BoldSign Attachment Box Here ]",
                      size: 16,
                      color: "CBD5E1",
                      font: "Calibri",
                    }),
                  ],
                }),
              ],
            }),
          ],
        })
      );
    }
  }

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: settings.facility_name || "CredTrack Credentialing",
                bold: true,
                size: 32,
                font: "Calibri",
                color: "1E3A8A",
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 240 },
            children: [
              new TextRun({
                text: `${settings.facility_address || ""}  |  ${settings.facility_phone || ""}`,
                size: 18,
                font: "Calibri",
                color: "64748B",
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 120 },
            children: [
              new TextRun({
                text: "REQUIRED CREDENTIALING UPLOADS — COVER SHEET",
                bold: true,
                size: 26,
                font: "Calibri",
                color: "0F172A",
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 60 },
            children: [
              new TextRun({ text: "Provider: ", bold: true, size: 22, font: "Calibri" }),
              new TextRun({ text: fullName, size: 22, font: "Calibri" }),
              new TextRun({ text: "    |    NPI: ", bold: true, size: 22, font: "Calibri" }),
              new TextRun({ text: provider.npi || "Pending", size: 22, font: "Calibri" }),
            ],
          }),
          new Paragraph({
            spacing: { after: 200 },
            children: [
              new TextRun({ text: "Cycle Type: ", bold: true, size: 22, font: "Calibri" }),
              new TextRun({ text: cycleLabel, size: 22, font: "Calibri" }),
              new TextRun({ text: "    |    Date Issued: ", bold: true, size: 22, font: "Calibri" }),
              new TextRun({ text: todayYmd(), size: 22, font: "Calibri" }),
            ],
          }),
          new Paragraph({
            spacing: { after: 220 },
            children: [
              new TextRun({
                text: "Instructions for Provider: Please upload clear PDF or image copies of each requested document in the attachment boxes below, then review and electronically sign the attached credentialing packet.",
                size: 20,
                font: "Calibri",
                color: "334155",
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: tableBorders,
            rows,
          }),
          new Paragraph({
            spacing: { before: 320 },
            children: [
              new TextRun({
                text: "Provider Acknowledgment Signature: ___________________________    Date: _______________",
                size: 20,
                font: "Calibri",
                color: "0F172A",
              }),
            ],
          }),
          // White-font BoldSign Text Tags so they auto-convert in BoldSign
          new Paragraph({
            children: [
              new TextRun({
                text: "{{sign|1|*}}    {{date|1|*}}",
                size: 16,
                color: "FFFFFF",
                font: "Calibri",
              }),
            ],
          }),
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Generates a crisp 1-page Primary Source Verification (PSV) Summary Sheet (.docx)
 * for Surveyor Audit Binders.
 */
export async function generatePsvSummaryDocx(
  provider: Provider,
  psvLogs: PsvLog[],
  settings: SettingsMap
): Promise<Uint8Array> {
  const fullName = formatProviderFullName(provider);

  const headerRow = new TableRow({
    tableHeader: true,
    children: ["Source", "Verified Date", "Status", "Verified By", "Notes"].map(
      (title) =>
        new TableCell({
          shading: { fill: "F1F5F9", type: ShadingType.CLEAR },
          children: [
            new Paragraph({
              children: [
                new TextRun({
                  text: title,
                  bold: true,
                  size: 18,
                  font: "Calibri",
                  color: "0F172A",
                }),
              ],
            }),
          ],
        })
    ),
  });

  const dataRows = psvLogs.map(
    (log) =>
      new TableRow({
        children: [
          log.source_name,
          log.verified_date,
          log.verification_status,
          log.verified_by,
          log.notes || (log.evidence_file_path ? "Evidence PDF on file" : ""),
        ].map(
          (val) =>
            new TableCell({
              children: [
                new Paragraph({
                  spacing: { before: 60, after: 60 },
                  children: [
                    new TextRun({
                      text: val || "",
                      size: 18,
                      font: "Calibri",
                      color: "1E293B",
                    }),
                  ],
                }),
              ],
            })
        ),
      })
  );

  const doc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            spacing: { after: 60 },
            children: [
              new TextRun({
                text: settings.facility_name || "CredTrack",
                bold: true,
                size: 28,
                font: "Calibri",
                color: "1E3A8A",
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 180 },
            children: [
              new TextRun({
                text: "PRIMARY SOURCE VERIFICATION (PSV) AUDIT SUMMARY",
                bold: true,
                size: 24,
                font: "Calibri",
                color: "0F172A",
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 60 },
            children: [
              new TextRun({ text: "Provider: ", bold: true, size: 20, font: "Calibri" }),
              new TextRun({ text: fullName, size: 20, font: "Calibri" }),
              new TextRun({ text: "   |   NPI: ", bold: true, size: 20, font: "Calibri" }),
              new TextRun({ text: provider.npi || "N/A", size: 20, font: "Calibri" }),
            ],
          }),
          new Paragraph({
            spacing: { after: 200 },
            children: [
              new TextRun({ text: "Generated: ", bold: true, size: 20, font: "Calibri" }),
              new TextRun({ text: todayYmd(), size: 20, font: "Calibri" }),
              new TextRun({
                text: "   |   Next Reappointment Due: ",
                bold: true,
                size: 20,
                font: "Calibri",
              }),
              new TextRun({
                text: provider.next_reappointment_due || "Not set",
                size: 20,
                font: "Calibri",
              }),
            ],
          }),
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: tableBorders,
            rows: [
              headerRow,
              ...(dataRows.length > 0
                ? dataRows
                : [
                    new TableRow({
                      children: [
                        new TableCell({
                          columnSpan: 5,
                          children: [
                            new Paragraph({
                              children: [
                                new TextRun({
                                  text: "No PSV entries logged yet.",
                                  italics: true,
                                  size: 18,
                                  font: "Calibri",
                                }),
                              ],
                            }),
                          ],
                        }),
                      ],
                    }),
                  ]),
            ],
          }),
        ],
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  return new Uint8Array(await blob.arrayBuffer());
}

/**
 * Generates bundled starter .docx templates (copied on first run if Templates table is empty).
 * Demonstrates [[...]] placeholders alongside white-font BoldSign {{sign|1|*}} Text Tags.
 */
export async function buildStarterTemplates(): Promise<
  {
    name: string;
    provider_type: "ALL" | "MD" | "CRNA";
    cycle_type: "BOTH" | "INITIAL" | "RECREDENTIALING";
    file_path: string;
    sort_order: number;
    bytes: Uint8Array;
  }[]
> {
  const makeTemplate = async (
    title: string,
    paragraphs: string[],
    includeAllThreeSigners: boolean
  ): Promise<Uint8Array> => {
    const bodyChildren: Paragraph[] = [
      new Paragraph({
        spacing: { after: 80 },
        children: [
          new TextRun({
            text: "[[facility_name]]",
            bold: true,
            size: 28,
            font: "Calibri",
            color: "1E3A8A",
          }),
        ],
      }),
      new Paragraph({
        spacing: { after: 200 },
        children: [
          new TextRun({
            text: title,
            bold: true,
            size: 24,
            font: "Calibri",
            color: "0F172A",
          }),
        ],
      }),
      ...paragraphs.map(
        (text) =>
          new Paragraph({
            spacing: { after: 120 },
            children: [new TextRun({ text, size: 20, font: "Calibri" })],
          })
      ),
      new Paragraph({
        spacing: { before: 260, after: 40 },
        children: [
          new TextRun({
            text: "Signer 1 — Provider ([[full_name]]): __________________________   Date: ______________",
            size: 20,
            font: "Calibri",
          }),
        ],
      }),
      new Paragraph({
        children: [
          new TextRun({
            text: "{{sign|1|*}}          {{date|1|*}}",
            size: 16,
            color: "FFFFFF",
            font: "Calibri",
          }),
        ],
      }),
    ];

    if (includeAllThreeSigners) {
      bodyChildren.push(
        new Paragraph({
          spacing: { before: 220, after: 40 },
          children: [
            new TextRun({
              text: "Signer 2 — Medical Director ([[medical_director_name]]): ___________________   Date: ______________",
              size: 20,
              font: "Calibri",
            }),
          ],
        }),
        new Paragraph({
          children: [
            new TextRun({
              text: "{{sign|2|*}}          {{date|2|*}}",
              size: 16,
              color: "FFFFFF",
              font: "Calibri",
            }),
          ],
        }),
        new Paragraph({
          spacing: { before: 220, after: 40 },
          children: [
            new TextRun({
              text: "Signer 3 — Chief Operating Officer ([[coo_name]]): ______________________   Date: ______________",
              size: 20,
              font: "Calibri",
            }),
          ],
        }),
        new Paragraph({
          children: [
            new TextRun({
              text: "{{sign|3|*}}          {{date|3|*}}",
              size: 16,
              color: "FFFFFF",
              font: "Calibri",
            }),
          ],
        })
      );
    }

    const doc = new Document({ sections: [{ children: bodyChildren }] });
    const blob = await Packer.toBlob(doc);
    return new Uint8Array(await blob.arrayBuffer());
  };

  const mdDop = await makeTemplate(
    "MD/DO Attestations & Delineation of Privileges ([[cycle_type]])",
    [
      "Provider: [[full_name]]   |   NPI: [[npi]]   |   Email: [[email]]   |   Phone: [[phone]]",
      "Texas Medical License #: [[tmb_license_number]] (Exp: [[tmb_license_exp]])   |   DEA #: [[dea_number]] (Exp: [[dea_exp]])",
      "Board Certification #: [[board_cert_number]] (Exp: [[board_cert_exp]])   |   ACLS Exp: [[acls_exp]]   |   BLS Exp: [[bls_exp]]",
      "Malpractice Insurance: [[malpractice_carrier]] — Limits: [[malpractice_limits]] (Exp: [[malpractice_exp]])",
      "I hereby attest that all information provided for my [[cycle_type]] at [[facility_name]] is true, accurate, and complete as of [[today_date]]. I agree to abide by the Medical Staff Bylaws, Rules, and Regulations.",
    ],
    true
  );

  const crnaDop = await makeTemplate(
    "CRNA Attestations & Supervisory Delineation of Privileges ([[cycle_type]])",
    [
      "Provider: [[full_name]]   |   NPI: [[npi]]   |   Email: [[email]]   |   Phone: [[phone]]",
      "Texas BON RN/APRN License #: [[bon_license_number]] (Exp: [[bon_license_exp]])   |   NBCRNA #: [[board_cert_number]] (Exp: [[board_cert_exp]])",
      "DEA #: [[dea_number]] (Exp: [[dea_exp]])   |   ACLS Exp: [[acls_exp]]   |   BLS Exp: [[bls_exp]]",
      "Malpractice Insurance: [[malpractice_carrier]] — Limits: [[malpractice_limits]] (Exp: [[malpractice_exp]])",
      "I hereby attest that all information provided for my [[cycle_type]] at [[facility_name]] is true, accurate, and complete as of [[today_date]].",
    ],
    true
  );

  return [
    {
      name: "MD/DO Attestations & Delineation of Privileges",
      provider_type: "MD",
      cycle_type: "BOTH",
      file_path: "MD/MD_Attestations_DOP.docx",
      sort_order: 20,
      bytes: mdDop,
    },
    {
      name: "CRNA Attestations & Supervisory DOP",
      provider_type: "CRNA",
      cycle_type: "BOTH",
      file_path: "CRNA/CRNA_Attestations_DOP.docx",
      sort_order: 20,
      bytes: crnaDop,
    },
  ];
}
