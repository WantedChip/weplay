const FORMULA_PREFIX = /^[=+\-@\t\r]/;

/**
 * Escapes a single CSV field and neutralizes spreadsheet formula injection prefixes.
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) {
    return '';
  }
  let text = String(value);
  if (FORMULA_PREFIX.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export interface ArchivedLedgerCsvRow {
  entryId: string;
  sessionId: string;
  tableCode: string;
  actionType: string;
  description: string;
  amountPaise: number;
  status: string;
  paymentMode: string;
  createdAt: number;
  settledAt: number;
}

const CSV_HEADER = [
  'entry_id',
  'session_id',
  'table_code',
  'action_type',
  'description',
  'amount_paise',
  'amount_inr',
  'status',
  'payment_mode',
  'created_at_iso',
  'settled_at_iso',
].join(',');

export function formatArchivedLedgerCsv(rows: readonly ArchivedLedgerCsvRow[]): string {
  const lines = [CSV_HEADER];
  for (const row of rows) {
    const amountInr = (row.amountPaise / 100).toFixed(2);
    lines.push(
      [
        escapeCsvCell(row.entryId),
        escapeCsvCell(row.sessionId),
        escapeCsvCell(row.tableCode),
        escapeCsvCell(row.actionType),
        escapeCsvCell(row.description),
        escapeCsvCell(row.amountPaise),
        escapeCsvCell(amountInr),
        escapeCsvCell(row.status),
        escapeCsvCell(row.paymentMode),
        escapeCsvCell(new Date(row.createdAt).toISOString()),
        escapeCsvCell(new Date(row.settledAt).toISOString()),
      ].join(',')
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}
