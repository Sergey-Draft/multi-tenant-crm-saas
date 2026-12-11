import { Prisma, PrismaClient } from '@prisma/client';
import { LeadRow, RowError, readLeadRows } from './lead-rows';

const BATCH_SIZE = 100;
const MAX_REPORTED_ERRORS = 100;

export type ImportProgress = {
  percent: number;
  processed: number;
  created: number;
  duplicates: number;
  errors: number;
};

export type ImportResult = ImportProgress & { errorRows: RowError[] };

type ImportInput = { jobId: string; companyId: string; csv: string };

const clientKey = (email: string | null, name: string) =>
  email ? `email:${email}` : `name:${name.toLowerCase()}`;

/**
 * Reads the CSV and writes leads (and their clients) into one company.
 * Each lead gets importKey "<jobId>:<row>", so when BullMQ retries a job
 * that failed halfway, rows written before are skipped, not duplicated.
 */
export async function importLeads(
  prisma: PrismaClient,
  { jobId, companyId, csv }: ImportInput,
  onProgress: (progress: ImportProgress) => Promise<void> | void,
): Promise<ImportResult> {
  const { rows, errors } = readLeadRows(csv);
  const total = rows.length + errors.length;

  let created = 0;
  let duplicates = 0;
  let processed = errors.length;

  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    const batch = rows.slice(start, start + BATCH_SIZE);

    const inserted = await prisma.$transaction((tx) =>
      writeBatch(tx, companyId, jobId, batch),
    );

    created += inserted;
    duplicates += batch.length - inserted;
    processed += batch.length;

    await onProgress({
      percent: Math.round((processed / total) * 100),
      processed,
      created,
      duplicates,
      errors: errors.length,
    });
  }

  return {
    percent: 100,
    processed: total,
    created,
    duplicates,
    errors: errors.length,
    errorRows: errors.slice(0, MAX_REPORTED_ERRORS),
  };
}

async function writeBatch(
  tx: Prisma.TransactionClient,
  companyId: string,
  jobId: string,
  batch: LeadRow[],
): Promise<number> {
  const emails = [...new Set(batch.map((r) => r.clientEmail).filter((e) => e !== null))];
  const names = [...new Set(batch.filter((r) => !r.clientEmail).map((r) => r.clientName))];

  // Clients that already exist in this company: by email, or by name when there is no email.
  const existing = await tx.client.findMany({
    where: {
      companyId,
      OR: [{ email: { in: emails } }, { name: { in: names } }],
    },
    select: { id: true, name: true, email: true },
  });

  const clientIds = new Map<string, string>();
  for (const client of existing) {
    if (client.email) clientIds.set(clientKey(client.email.toLowerCase(), client.name), client.id);
    clientIds.set(clientKey(null, client.name), client.id);
  }

  const missing = new Map<string, LeadRow>();
  for (const row of batch) {
    const key = clientKey(row.clientEmail, row.clientName);
    if (!clientIds.has(key) && !missing.has(key)) missing.set(key, row);
  }

  if (missing.size > 0) {
    const newClients = await tx.client.createManyAndReturn({
      data: [...missing.values()].map((row) => ({
        companyId,
        name: row.clientName,
        email: row.clientEmail,
        phone: row.clientPhone,
      })),
      select: { id: true, name: true, email: true },
    });
    for (const client of newClients) {
      clientIds.set(clientKey(client.email, client.name), client.id);
    }
  }

  const { count } = await tx.lead.createMany({
    data: batch.map((row) => ({
      companyId,
      clientId: clientIds.get(clientKey(row.clientEmail, row.clientName)) as string,
      title: row.title,
      description: row.description,
      dateDue: row.dateDue,
      status: row.status,
      importKey: `${jobId}:${row.row}`,
    })),
    skipDuplicates: true,
  });

  return count;
}
