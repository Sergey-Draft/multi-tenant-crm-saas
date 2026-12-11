import { LeadStatus } from '@prisma/client';
import { parseCsv } from './csv';

export const MAX_IMPORT_ROWS = 5000;

export type LeadRow = {
  row: number;
  title: string;
  description: string;
  dateDue: Date;
  status: LeadStatus;
  clientName: string;
  clientEmail: string | null;
  clientPhone: string | null;
};

export type RowError = { row: number; reason: string };

// Column name in the file (lowercase) -> field. English and Russian headers both work.
const COLUMNS: Record<string, keyof Omit<LeadRow, 'row'>> = {
  title: 'title',
  название: 'title',
  description: 'description',
  описание: 'description',
  datedue: 'dateDue',
  срок: 'dateDue',
  status: 'status',
  статус: 'status',
  clientname: 'clientName',
  client: 'clientName',
  клиент: 'clientName',
  clientemail: 'clientEmail',
  email: 'clientEmail',
  clientphone: 'clientPhone',
  phone: 'clientPhone',
  телефон: 'clientPhone',
};

const STATUSES = Object.values(LeadStatus) as string[];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEFAULT_DUE_DAYS = 7;

function parseDate(value: string): Date | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const ru = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value);
  const parts = iso
    ? [iso[1], iso[2], iso[3]]
    : ru
      ? [ru[3], ru[2], ru[1]]
      : null;
  if (!parts) return null;

  const [year, month, day] = parts.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  // 2026-02-31 turns into March 3rd in JS; treat it as invalid.
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date
    : null;
}

/**
 * Turns CSV text into lead rows. Bad rows do not stop the import:
 * they go to `errors` with the line number as the user sees it in Excel.
 */
export function readLeadRows(csv: string): { rows: LeadRow[]; errors: RowError[] } {
  const [header, ...lines] = parseCsv(csv);
  if (!header) {
    throw new Error('The file is empty');
  }

  const fields = header.map((name) => COLUMNS[name.trim().toLowerCase()]);
  if (!fields.includes('title') || !fields.includes('clientName')) {
    throw new Error('The file needs the columns "title" and "clientName"');
  }

  const dataLines = lines.filter((cells) => cells.some((c) => c.trim() !== ''));
  if (dataLines.length > MAX_IMPORT_ROWS) {
    throw new Error(`Too many rows: ${dataLines.length}, the limit is ${MAX_IMPORT_ROWS}`);
  }

  const rows: LeadRow[] = [];
  const errors: RowError[] = [];

  lines.forEach((cells, index) => {
    const row = index + 2; // line 1 is the header
    if (cells.every((c) => c.trim() === '')) return;

    const value: Partial<Record<keyof LeadRow, string>> = {};
    fields.forEach((field, i) => {
      if (field) value[field] = (cells[i] ?? '').trim();
    });

    const title = value.title ?? '';
    const clientName = value.clientName ?? '';
    const email = value.clientEmail?.toLowerCase() || null;
    const status = (value.status ?? '').toUpperCase() || 'NEW';
    const dateDue = value.dateDue
      ? parseDate(value.dateDue)
      : new Date(Date.now() + DEFAULT_DUE_DAYS * 24 * 60 * 60 * 1000);

    let reason = '';
    if (!title) reason = 'title is empty';
    else if (title.length > 200) reason = 'title is longer than 200 characters';
    else if (!clientName) reason = 'clientName is empty';
    else if (email && !EMAIL.test(email)) reason = `bad email "${email}"`;
    else if (!dateDue) reason = `bad date "${value.dateDue}", use YYYY-MM-DD or DD.MM.YYYY`;
    else if (!STATUSES.includes(status)) reason = `unknown status "${value.status}"`;

    if (reason) {
      errors.push({ row, reason });
      return;
    }

    rows.push({
      row,
      title,
      description: value.description ?? '',
      dateDue: dateDue as Date,
      status: status as LeadStatus,
      clientName,
      clientEmail: email,
      clientPhone: value.clientPhone || null,
    });
  });

  return { rows, errors };
}
