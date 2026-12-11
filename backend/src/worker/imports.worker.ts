import { Worker } from 'bullmq';
import IORedis from 'ioredis';
import { redisConnectionOptions } from '../redis/redis.config';
import { PrismaService } from '../prisma/prisma.service';
import { importLeads } from '../modules/imports/import-leads';

type ImportJobData = { name: string; csv: string; companyId: string };

const connection = new IORedis(redisConnectionOptions);
const prisma = new PrismaService();

const heartbeatInterval = setInterval(() => {
  void connection.set('imports:worker:heartbeat', Date.now().toString(), 'EX', 20);
}, 5000);

void connection.set('imports:worker:heartbeat', Date.now().toString(), 'EX', 20);

const worker = new Worker<ImportJobData>(
  'leads',
  async (job) => {
    if (job.name !== 'import-leads-csv') {
      throw new Error(`Unknown job type: ${job.name}`);
    }

    return importLeads(
      prisma,
      { jobId: job.id as string, companyId: job.data.companyId, csv: job.data.csv },
      (progress) => job.updateProgress(progress),
    );
  },
  // One job at a time: imports are heavy on the database, and order is easier to follow.
  { connection: redisConnectionOptions, concurrency: 1 },
);

worker.on('completed', (job) => {
  console.log(`Job ${job.id} completed`, job.returnvalue);
});

worker.on('failed', (job, err) => {
  console.error(`Job ${job?.id} failed (attempt ${job?.attemptsMade}):`, err.message);
});

const shutdown = async () => {
  clearInterval(heartbeatInterval);
  // close() lets the current job finish before the process exits.
  await worker.close();
  await prisma.$disconnect();
  await connection.quit();
  process.exit(0);
};

process.on('SIGINT', () => {
  void shutdown();
});
process.on('SIGTERM', () => {
  void shutdown();
});
