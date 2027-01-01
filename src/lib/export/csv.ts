import { emitToast } from "@/components/ui/ToastProvider";

export type CsvCellValue = string | number | boolean | null | undefined;

export function escapeCsvCell(value: CsvCellValue): string {
  if (value === null || value === undefined) return '""';
  const raw = String(value);
  // Normalize embedded newlines so Excel rows never fracture unexpectedly
  const clean = raw.replace(/\r?\n/g, " ");
  return `"${clean.replace(/"/g, '""')}"`;
}

/**
 * Builds an RFC-4180 compliant CSV string prefixed with a UTF-8 BOM (`\uFEFF`)
 * and CRLF (`\r\n`) line endings so Windows Excel & Google Sheets display
 * special characters (em-dashes, dots, symbols) cleanly with zero garbling.
 */
export function buildCsvString(params: {
  headers: string[];
  rows: CsvCellValue[][];
  summaryRow?: CsvCellValue[];
}): string {
  const { headers, rows, summaryRow } = params;
  const allRows: CsvCellValue[][] = [headers, ...rows];
  if (summaryRow && summaryRow.length > 0) {
    allRows.push(summaryRow);
  }
  const body = allRows
    .map((row) => row.map(escapeCsvCell).join(","))
    .join("\r\n");
  return `\uFEFF${body}\r\n`;
}

/**
 * Triggers a clean browser CSV download and emits a floating toast confirmation.
 */
export function downloadCsv(params: {
  filename: string;
  headers: string[];
  rows: CsvCellValue[][];
  summaryRow?: CsvCellValue[];
  toastMessage?: string;
}): void {
  const csv = buildCsvString(params);
  const safeName = params.filename.endsWith(".csv")
    ? params.filename
    : `${params.filename}.csv`;
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  if (params.toastMessage) {
    emitToast(params.toastMessage, "success");
  }
}
