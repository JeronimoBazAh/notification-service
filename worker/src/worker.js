require('dotenv').config();
const Redis = require('ioredis');
const mysql = require('mysql2/promise');
const nodemailer = require('nodemailer');

const QUEUE_KEY = 'notification:queue';
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 5000;

// ── Redis ────────────────────────────────────────────────────────────────────
const redis = new Redis({
  host: process.env.REDIS_HOST || 'redis',
  port: process.env.REDIS_PORT || 6379,
});

redis.on('connect', () => console.log('[Redis] Connected'));
redis.on('error', (err) => console.error('[Redis] Error:', err.message));

// ── MySQL ────────────────────────────────────────────────────────────────────
async function getDb() {
  return mysql.createConnection({
    host: process.env.DB_HOST || 'mysql',
    port: process.env.DB_PORT || 3306,
    user: process.env.DB_USERNAME || 'root',
    password: process.env.DB_PASSWORD || 'root',
    database: process.env.DB_NAME || 'notifications_db',
  });
}

// ── Mailer ───────────────────────────────────────────────────────────────────
const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'mailhog',
  port: process.env.SMTP_PORT || 1025,
  secure: false,
  // For production, use real credentials:
  // auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
});

// ── DB helpers ───────────────────────────────────────────────────────────────
async function updateStatus(db, id, status, extra = {}) {
  const fields = ['status = ?'];
  const values = [status];

  if (extra.sentAt) { fields.push('sent_at = ?'); values.push(extra.sentAt); }
  if (extra.errorMessage !== undefined) { fields.push('error_message = ?'); values.push(extra.errorMessage); }
  if (extra.retryCount !== undefined) { fields.push('retry_count = ?'); values.push(extra.retryCount); }

  values.push(id);
  await db.execute(`UPDATE notifications SET ${fields.join(', ')} WHERE id = ?`, values);
}

// ── Send email ───────────────────────────────────────────────────────────────
async function sendEmail(job) {
  await transporter.sendMail({
    from: process.env.MAIL_FROM || 'no-reply@notification-service.local',
    to: job.recipient,
    subject: job.subject,
    text: job.body,
  });
}

// ── Process job ──────────────────────────────────────────────────────────────
async function processJob(jobJson) {
  const job = JSON.parse(jobJson);
  const db = await getDb();

  console.log(`[Worker] Processing notification id=${job.id} to=${job.recipient}`);

  let attempt = 0;

  while (attempt < MAX_RETRIES) {
    try {
      await sendEmail(job);

      await updateStatus(db, job.id, 'SENT', { sentAt: new Date() });
      console.log(`[Worker] ✓ Notification id=${job.id} sent successfully`);
      break;

    } catch (err) {
      attempt++;
      console.error(`[Worker] ✗ Attempt ${attempt} failed for id=${job.id}: ${err.message}`);

      if (attempt < MAX_RETRIES) {
        console.log(`[Worker] Retrying in ${RETRY_DELAY_MS}ms...`);
        await updateStatus(db, job.id, 'QUEUED', { retryCount: attempt, errorMessage: err.message });
        await new Promise(r => setTimeout(r, RETRY_DELAY_MS));
      } else {
        await updateStatus(db, job.id, 'FAILED', { retryCount: attempt, errorMessage: err.message });
        console.error(`[Worker] ✗ Notification id=${job.id} permanently failed after ${MAX_RETRIES} attempts`);
      }
    }
  }

  await db.end();
}

// ── Main loop ────────────────────────────────────────────────────────────────
async function run() {
  console.log('[Worker] Started — listening on queue:', QUEUE_KEY);

  while (true) {
    try {
      // Blocking pop: waits up to 5s for a new job
      const result = await redis.brpop(QUEUE_KEY, 5);

      if (result) {
        const [, jobJson] = result;
        await processJob(jobJson);
      }
    } catch (err) {
      console.error('[Worker] Unexpected error:', err.message);
      await new Promise(r => setTimeout(r, 2000));
    }
  }
}

run();
