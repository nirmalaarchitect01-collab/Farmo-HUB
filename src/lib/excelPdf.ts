import ExcelJS from 'exceljs';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { AppSettings, InvoiceRecord, UserAccount } from '../types/ims';
import { formatIDR } from './accountingEngine';

export interface ExcelColumnDef {
  key: string;
  header: string;
  width?: number;
  isCurrency?: boolean;
  isNumber?: boolean;
}

function triggerBrowserDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function exportRowsToExcel(params: {
  fileName: string;
  sheetName: string;
  columns: ExcelColumnDef[];
  rows: Record<string, unknown>[];
  summaryRow?: Record<string, unknown>;
}): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'FARMO HUB — Tiramo Farm IMS';
  wb.created = new Date();
  const ws = wb.addWorksheet(params.sheetName.slice(0, 31));

  ws.columns = params.columns.map((c) => ({
    header: c.header,
    key: c.key,
    width: c.width || 20,
  }));

  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0C3B2E' } };
  headerRow.alignment = { vertical: 'middle', horizontal: 'left' };

  for (const r of params.rows) {
    const added = ws.addRow(r);
    params.columns.forEach((col, idx) => {
      const cell = added.getCell(idx + 1);
      if (col.isCurrency) {
        cell.numFmt = '"Rp"#,##0;("Rp"#,##0);"-"';
        cell.alignment = { horizontal: 'right' };
      } else if (col.isNumber) {
        cell.numFmt = '#,##0.##';
        cell.alignment = { horizontal: 'right' };
      }
    });
  }

  if (params.summaryRow) {
    const sumRow = ws.addRow(params.summaryRow);
    sumRow.font = { bold: true };
    sumRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDF2EE' } };
    params.columns.forEach((col, idx) => {
      const cell = sumRow.getCell(idx + 1);
      if (col.isCurrency) {
        cell.numFmt = '"Rp"#,##0;("Rp"#,##0);"-"';
        cell.alignment = { horizontal: 'right' };
      }
    });
  }

  const buffer = await wb.xlsx.writeBuffer();
  triggerBrowserDownload(
    new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    params.fileName.endsWith('.xlsx') ? params.fileName : `${params.fileName}.xlsx`
  );
}

export async function buildMultiSheetExcelBuffer(params: {
  sheets: {
    sheetName: string;
    columns: ExcelColumnDef[];
    rows: Record<string, unknown>[];
  }[];
}): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'FARMO HUB';
  wb.created = new Date();

  for (const sh of params.sheets) {
    const ws = wb.addWorksheet(sh.sheetName.slice(0, 31));
    ws.columns = sh.columns.map((c) => ({
      header: c.header,
      key: c.key,
      width: c.width || 20,
    }));
    const headerRow = ws.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0C3B2E' } };
    headerRow.alignment = { vertical: 'middle', horizontal: 'left' };

    for (const r of sh.rows) {
      const added = ws.addRow(r);
      sh.columns.forEach((col, idx) => {
        const cell = added.getCell(idx + 1);
        if (col.isCurrency) {
          cell.numFmt = '"Rp"#,##0;("Rp"#,##0);"-"';
          cell.alignment = { horizontal: 'right' };
        } else if (col.isNumber) {
          cell.numFmt = '#,##0.##';
          cell.alignment = { horizontal: 'right' };
        }
      });
    }
  }

  return wb.xlsx.writeBuffer();
}

export async function downloadExcelTemplate(
  templateName: string,
  headers: string[],
  exampleRow: (string | number)[]
): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Template');
  ws.addRow(headers);
  ws.addRow(exampleRow);
  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF6D9773' } };
  ws.columns.forEach((col) => {
    col.width = 22;
  });
  const buffer = await wb.xlsx.writeBuffer();
  triggerBrowserDownload(
    new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    `Template_${templateName}.xlsx`
  );
}

export interface ParsedExcelWorkbook {
  fileName: string;
  sheets: {
    name: string;
    headers: string[];
    rows: Record<string, unknown>[];
  }[];
}

export async function parseExcelFile(file: File): Promise<ParsedExcelWorkbook> {
  const wb = new ExcelJS.Workbook();
  const buffer = await file.arrayBuffer();
  await wb.xlsx.load(buffer);

  const sheets: ParsedExcelWorkbook['sheets'] = [];
  wb.eachSheet((ws) => {
    let headerRowIndex = 1;
    let headers: string[] = [];

    for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
      const vals = ws.getRow(r).values as unknown[];
      const nonEmpty = vals.filter((v) => v !== undefined && v !== null && String(v).trim() !== '');
      if (nonEmpty.length >= 2) {
        headerRowIndex = r;
        headers = [];
        for (let c = 1; c <= ws.columnCount; c++) {
          const raw = ws.getRow(r).getCell(c).text?.trim() || `Kolom_${c}`;
          headers.push(raw);
        }
        break;
      }
    }

    const rows: Record<string, unknown>[] = [];
    for (let r = headerRowIndex + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const obj: Record<string, unknown> = {};
      let hasData = false;
      for (let c = 1; c <= headers.length; c++) {
        const cell = row.getCell(c);
        let val: unknown = cell.value;
        if (val && typeof val === 'object' && 'result' in val) {
          val = (val as { result: unknown }).result;
        }
        if (val instanceof Date) {
          val = val.toISOString().slice(0, 10);
        }
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          hasData = true;
        }
        obj[headers[c - 1]] = val ?? '';
      }
      if (hasData) rows.push(obj);
    }

    sheets.push({ name: ws.name, headers, rows });
  });

  return { fileName: file.name, sheets };
}

export function exportTableToPdf(params: {
  title: string;
  periodLabel: string;
  settings: AppSettings;
  user: UserAccount;
  headers: string[];
  rows: (string | number)[][];
  totalsLine?: string;
  fileName: string;
}): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Brand header bar
  doc.setFillColor(12, 59, 46);
  doc.rect(0, 0, pageWidth, 24, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.text(`FARMO HUB · ${params.settings.farmName.toUpperCase()}`, 14, 11);
  doc.setFontSize(10);
  doc.text(params.title, 14, 18);

  doc.setTextColor(40, 40, 40);
  doc.setFontSize(8.5);
  doc.text(`Periode: ${params.periodLabel}`, 14, 31);
  doc.text(
    `Dicetak: ${new Date().toLocaleString('id-ID')} · Oleh: ${params.user.displayName} (${params.user.role})`,
    pageWidth - 14,
    31,
    { align: 'right' }
  );

  autoTable(doc, {
    startY: 36,
    head: [params.headers],
    body: params.rows,
    styles: { fontSize: 8, cellPadding: 2.5 },
    headStyles: { fillColor: [109, 151, 115], textColor: 255, fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [246, 248, 246] },
    didDrawPage: (data) => {
      const pageCount = doc.getNumberOfPages();
      doc.setFontSize(8);
      doc.setTextColor(110, 110, 110);
      doc.text(
        `Halaman ${data.pageNumber} dari ${pageCount}`,
        pageWidth - 14,
        doc.internal.pageSize.getHeight() - 8,
        { align: 'right' }
      );
    },
  });

  if (params.totalsLine) {
    const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 45;
    doc.setFontSize(9.5);
    doc.setTextColor(12, 59, 46);
    doc.text(params.totalsLine, 14, finalY + 8);
  }

  doc.save(params.fileName.endsWith('.pdf') ? params.fileName : `${params.fileName}.pdf`);
}

export function exportInvoiceA4Pdf(
  invoice: InvoiceRecord,
  settings: AppSettings,
  user: UserAccount
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFillColor(12, 59, 46);
  doc.rect(0, 0, pageWidth, 34, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(18);
  doc.text(settings.farmName.toUpperCase(), 16, 15);
  doc.setFontSize(9);
  doc.text(settings.farmAddress || 'Budidaya Jamur Tiram', 16, 22);
  doc.text(`WhatsApp: ${settings.farmWhatsapp || '-'}`, 16, 27);

  doc.setFontSize(16);
  doc.text('INVOICE', pageWidth - 16, 16, { align: 'right' });
  doc.setFontSize(9.5);
  doc.text(invoice.invoiceNumber, pageWidth - 16, 23, { align: 'right' });
  doc.text(`Status: ${invoice.status}`, pageWidth - 16, 29, { align: 'right' });

  doc.setTextColor(25, 35, 30);
  doc.setFontSize(9.5);
  doc.text('Kepada Yth:', 16, 46);
  doc.setFontSize(11);
  doc.text(invoice.customerName, 16, 52);
  doc.setFontSize(9);
  doc.text(invoice.customerAddress || '-', 16, 58);
  doc.text(`WhatsApp: ${invoice.customerWhatsapp || '-'}`, 16, 63);

  doc.text(`Tanggal Invoice: ${invoice.invoiceDate}`, pageWidth - 16, 48, { align: 'right' });
  doc.text(`Jatuh Tempo: ${invoice.dueDate}`, pageWidth - 16, 54, { align: 'right' });
  let nextStartY = 72;
  if (invoice.periodStart || invoice.periodEnd) {
    doc.text(
      `Periode: ${invoice.periodStart || '-'} s.d. ${invoice.periodEnd || '-'}`,
      pageWidth - 16,
      60,
      { align: 'right' }
    );
    doc.text(`Metode: ${invoice.paymentMethod || '-'}`, pageWidth - 16, 66, { align: 'right' });
    nextStartY = 76;
  } else {
    doc.text(`Metode: ${invoice.paymentMethod || '-'}`, pageWidth - 16, 60, { align: 'right' });
  }

  const hasItemDates = invoice.items.some((it) => Boolean(it.date));
  autoTable(doc, {
    startY: nextStartY,
    head: [
      hasItemDates
        ? ['No', 'Tanggal', 'Produk / Item', 'Qty', 'Satuan', 'Harga Satuan', 'Subtotal']
        : ['No', 'Produk / Item', 'Qty', 'Satuan', 'Harga Satuan', 'Subtotal'],
    ],
    body: invoice.items.map((it, idx) =>
      hasItemDates
        ? [
            idx + 1,
            it.date || '-',
            it.product,
            it.quantity,
            it.unit,
            formatIDR(it.unitPrice),
            formatIDR(it.subtotal),
          ]
        : [
            idx + 1,
            it.product,
            it.quantity,
            it.unit,
            formatIDR(it.unitPrice),
            formatIDR(it.subtotal),
          ]
    ),
    headStyles: { fillColor: [109, 151, 115], textColor: 255 },
    styles: { fontSize: 9, cellPadding: 2.8 },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 120;
  doc.setFontSize(12);
  doc.setTextColor(12, 59, 46);
  doc.text(`TOTAL TAGIHAN: ${formatIDR(invoice.total)}`, pageWidth - 16, finalY + 12, { align: 'right' });

  doc.setFontSize(9);
  doc.setTextColor(60, 60, 60);
  doc.text('Informasi Rekening Pembayaran:', 16, finalY + 22);
  doc.text(invoice.bankInfo || settings.bankInfo || '-', 16, finalY + 28);
  if (invoice.notes) {
    doc.text(`Catatan: ${invoice.notes}`, 16, finalY + 36);
  }

  doc.setFontSize(8);
  doc.setTextColor(120, 120, 120);
  doc.text(
    `Dicetak oleh ${user.displayName} pada ${new Date().toLocaleString('id-ID')}`,
    16,
    284
  );

  doc.save(`${invoice.invoiceNumber}.pdf`);
}
