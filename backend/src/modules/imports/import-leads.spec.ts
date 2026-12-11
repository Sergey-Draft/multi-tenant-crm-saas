import { PrismaClient } from '@prisma/client';
import { parseCsv } from './csv';
import { readLeadRows, MAX_IMPORT_ROWS } from './lead-rows';
import { importLeads, ImportProgress } from './import-leads';

type ClientRow = { id: string; companyId: string; name: string; email: string | null };
type LeadRowDb = { companyId: string; importKey: string; clientId: string; title: string };

// In-memory stand-in for the Prisma calls the import makes.
function fakePrisma(clients: ClientRow[] = []) {
  const leads: LeadRowDb[] = [];
  const db = {
    client: {
      findMany: ({ where }: { where: { companyId: string; OR: [{ email: { in: string[] } }, { name: { in: string[] } }] } }) =>
        clients.filter(
          (c) =>
            c.companyId === where.companyId &&
            ((c.email !== null && where.OR[0].email.in.includes(c.email)) ||
              where.OR[1].name.in.includes(c.name)),
        ),
      createManyAndReturn: ({ data }: { data: Omit<ClientRow, 'id'>[] }) =>
        data.map((c) => {
          const row = { ...c, email: c.email ?? null, id: `client-${clients.length + 1}` };
          clients.push(row);
          return row;
        }),
    },
    lead: {
      createMany: ({ data }: { data: LeadRowDb[] }) => {
        let count = 0;
        for (const lead of data) {
          const taken = leads.some(
            (l) => l.companyId === lead.companyId && l.importKey === lead.importKey,
          );
          if (!taken) {
            leads.push(lead);
            count++;
          }
        }
        return { count };
      },
    },
  };
  return {
    leads,
    clients,
    prisma: {
      ...db,
      $transaction: (fn: (tx: typeof db) => Promise<number>) => fn(db),
    } as unknown as PrismaClient,
  };
}

const header = 'title,clientName,clientEmail,dateDue,status';
const csvWith = (lines: string[]) => [header, ...lines].join('\n');
const manyRows = (n: number) =>
  csvWith(Array.from({ length: n }, (_, i) => `Lead ${i + 1},Client ${i % 10},c${i % 10}@demo.crm,2026-12-31,NEW`));

describe('parseCsv', () => {
  it('handles quotes, commas and line breaks inside quotes', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi""\nbye"\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"\nbye'],
    ]);
  });

  it('reads Excel files with ; and a BOM', () => {
    expect(parseCsv('\uFEFFназвание;клиент\r\nСайт;ООО Ромашка\r\n')).toEqual([
      ['название', 'клиент'],
      ['Сайт', 'ООО Ромашка'],
    ]);
  });
});

describe('readLeadRows', () => {
  it('reports bad rows with the line number and keeps good ones', () => {
    const { rows, errors } = readLeadRows(
      csvWith([
        'Good,Acme,a@acme.io,2026-12-31,NEW',
        ',Acme,,,',
        'Bad email,Acme,not-an-email,,',
        'Bad date,Acme,,31.02.2026,',
        'Bad status,Acme,,,LOST',
        'Russian date,Acme,,15.01.2027,in_progress',
      ]),
    );

    expect(rows.map((r) => r.title)).toEqual(['Good', 'Russian date']);
    expect(rows[1].status).toBe('IN_PROGRESS');
    expect(errors).toEqual([
      { row: 3, reason: 'title is empty' },
      { row: 4, reason: 'bad email "not-an-email"' },
      { row: 5, reason: 'bad date "31.02.2026", use YYYY-MM-DD or DD.MM.YYYY' },
      { row: 6, reason: 'unknown status "LOST"' },
    ]);
  });

  it('needs the title and clientName columns', () => {
    expect(() => readLeadRows('name,email\nx,y')).toThrow('"title" and "clientName"');
  });

  it('refuses files over the row limit', () => {
    expect(() => readLeadRows(manyRows(MAX_IMPORT_ROWS + 1))).toThrow('Too many rows');
  });
});

describe('importLeads', () => {
  const input = { jobId: '42', companyId: 'company-1', csv: manyRows(100) };

  it('creates 100 leads in the right company and reports progress', async () => {
    const { prisma, leads, clients } = fakePrisma();
    const progress: ImportProgress[] = [];

    const result = await importLeads(prisma, input, (p) => {
      progress.push(p);
    });

    expect(result).toMatchObject({ processed: 100, created: 100, duplicates: 0, errors: 0 });
    expect(leads).toHaveLength(100);
    expect(leads.every((l) => l.companyId === 'company-1')).toBe(true);
    expect(clients).toHaveLength(10);
    expect(progress.at(-1)?.percent).toBe(100);
  });

  it('a re-run of the same job creates nothing new', async () => {
    const { prisma, leads } = fakePrisma();
    await importLeads(prisma, input, () => {});
    const second = await importLeads(prisma, input, () => {});

    expect(leads).toHaveLength(100);
    expect(second).toMatchObject({ created: 0, duplicates: 100 });
  });

  it('reuses clients that already exist in the company only', async () => {
    const { prisma, clients, leads } = fakePrisma([
      { id: 'own', companyId: 'company-1', name: 'Client 0', email: 'c0@demo.crm' },
      { id: 'foreign', companyId: 'company-2', name: 'Client 1', email: 'c1@demo.crm' },
    ]);

    await importLeads(prisma, input, () => {});

    expect(leads.filter((l) => l.clientId === 'own')).toHaveLength(10);
    expect(leads.some((l) => l.clientId === 'foreign')).toBe(false);
    expect(clients.filter((c) => c.companyId === 'company-1')).toHaveLength(10);
  });

  it('imports valid rows even when some rows are bad', async () => {
    const { prisma, leads } = fakePrisma();
    const result = await importLeads(
      prisma,
      { ...input, csv: csvWith(['One,Acme,,,', ',Acme,,,', 'Two,Acme,,,']) },
      () => {},
    );

    expect(leads.map((l) => l.title)).toEqual(['One', 'Two']);
    expect(result.errorRows).toEqual([{ row: 3, reason: 'title is empty' }]);
  });
});
