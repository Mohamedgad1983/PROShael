#!/usr/bin/env node

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';

const { Pool } = pg;

const CAMPAIGN_ID = 'initiative-frjt-app-link-20260904';
const EXPECTED_RECIPIENTS = 359;
const MESSAGE = [
  'مبادرة فرجت:',
  'https://api.alshailfund.com/i/frjt',
  'صندوق الشعيل:',
  'https://apps.apple.com/app/id6757306315',
].join('\n');
const API_BASE_URL = String(process.env.SMS_API_BASE_URL || 'https://app.mobile.net.sa/api/v1')
  .replace(/\/+$/, '');
const SEND_MODE = process.argv.includes('--send');
const CONCURRENCY = 6;
const CAMPAIGN_DIR = '/var/lib/alshuail/sms-campaigns';
const RESULT_PATH = path.join(CAMPAIGN_DIR, `${CAMPAIGN_ID}.jsonl`);

const poolConfig = process.env.DATABASE_URL ? {
  connectionString: process.env.DATABASE_URL,
} : {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME || 'alshuail_db',
  user: process.env.DB_USER || 'alshuail',
  password: process.env.DB_PASSWORD,
};

const hashPhone = (phone) => crypto.createHash('sha256').update(phone).digest('hex');

function normalizePhone(value) {
  const arabicDigits = '٠١٢٣٤٥٦٧٨٩';
  const easternDigits = '۰۱۲۳۴۵۶۷۸۹';
  let phone = String(value || '')
    .replace(/[\u0660-\u0669]/g, (digit) => String(arabicDigits.indexOf(digit)))
    .replace(/[\u06f0-\u06f9]/g, (digit) => String(easternDigits.indexOf(digit)))
    .replace(/\D/g, '');

  if (phone.startsWith('00966')) phone = phone.slice(2);
  if (phone.startsWith('00965')) phone = phone.slice(2);
  if (phone.startsWith('05') && phone.length === 10) phone = `966${phone.slice(1)}`;
  if (/^[24569]\d{7}$/.test(phone)) phone = `965${phone}`;

  return /^(9665\d{8}|965\d{8})$/.test(phone) ? phone : null;
}

function loadCompletedHashes() {
  const completed = new Set();
  if (!fs.existsSync(RESULT_PATH)) return completed;
  for (const line of fs.readFileSync(RESULT_PATH, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line);
    if (entry.outcome === 'accepted') completed.add(entry.phoneHash);
  }
  return completed;
}

function appendResult(entry) {
  fs.appendFileSync(RESULT_PATH, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
}

async function providerRequest(endpoint, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${process.env.SMS_API_KEY}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => ({}));
    return { response, payload };
  } finally {
    clearTimeout(timer);
  }
}

async function getBalance() {
  const { response, payload } = await providerRequest('/get-balance');
  const balance = Number(payload?.data?.balance);
  if (!response.ok || String(payload?.status || '').toLowerCase() !== 'success' || !Number.isFinite(balance)) {
    throw new Error(`Balance check failed with HTTP ${response.status}`);
  }
  return balance;
}

async function sendOne(recipient) {
  const phoneHash = hashPhone(recipient.phone);
  try {
    const { response, payload } = await providerRequest('/send', {
      number: recipient.phone,
      senderName: process.env.SMS_SENDER,
      sendAtOption: 'NOW',
      messageBody: MESSAGE,
      allow_duplicate: false,
    });
    const messageId = String(payload?.data?.message?.id || '').trim();
    const accepted = response.ok && String(payload?.status || '').toLowerCase() === 'success' && messageId;
    const outcome = accepted ? 'accepted' : 'rejected';
    appendResult({
      campaignId: CAMPAIGN_ID,
      memberId: recipient.id,
      phoneHash,
      outcome,
      httpStatus: response.status,
      messageId: accepted ? messageId : null,
      providerStatus: String(payload?.data?.message?.status || payload?.status || '').slice(0, 40),
      recordedAt: new Date().toISOString(),
    });
    return { outcome, httpStatus: response.status };
  } catch (error) {
    appendResult({
      campaignId: CAMPAIGN_ID,
      memberId: recipient.id,
      phoneHash,
      outcome: 'uncertain',
      errorCode: error?.name === 'AbortError' ? 'timeout' : 'network_error',
      recordedAt: new Date().toISOString(),
    });
    return { outcome: 'uncertain', httpStatus: null };
  }
}

async function main() {
  if (!process.env.SMS_API_KEY || !process.env.SMS_SENDER) {
    throw new Error('SMS provider is not configured');
  }
  fs.mkdirSync(CAMPAIGN_DIR, { recursive: true, mode: 0o700 });

  const pool = new Pool({ ...poolConfig, max: 2, connectionTimeoutMillis: 5_000 });
  try {
    const result = await pool.query(`
      SELECT id::text, phone
      FROM members
      WHERE membership_status = 'active'
      ORDER BY id
    `);
    const normalized = result.rows
      .map((row) => ({ id: row.id, phone: normalizePhone(row.phone) }))
      .filter((row) => row.phone);
    const unique = [...new Map(normalized.map((row) => [row.phone, row])).values()];
    if (unique.length !== EXPECTED_RECIPIENTS || normalized.length !== EXPECTED_RECIPIENTS) {
      throw new Error(`Recipient safety check failed: valid=${normalized.length}, unique=${unique.length}`);
    }

    const completed = loadCompletedHashes();
    const pending = unique.filter((recipient) => !completed.has(hashPhone(recipient.phone)));
    const balanceBefore = await getBalance();
    const summary = {
      campaignId: CAMPAIGN_ID,
      mode: SEND_MODE ? 'send' : 'dry-run',
      recipients: unique.length,
      alreadyAccepted: completed.size,
      pending: pending.length,
      countries: {
        SA: unique.filter((recipient) => recipient.phone.startsWith('966')).length,
        KW: unique.filter((recipient) => recipient.phone.startsWith('965')).length,
      },
      messageCharacters: [...MESSAGE].length,
      estimatedSegments: unique.length * 2,
      balanceBefore,
    };
    console.log(JSON.stringify(summary));
    if (!SEND_MODE || pending.length === 0) return;

    let accepted = 0;
    let rejected = 0;
    let uncertain = 0;
    let rateLimited = false;
    for (let index = 0; index < pending.length && !rateLimited; index += CONCURRENCY) {
      const batch = pending.slice(index, index + CONCURRENCY);
      const outcomes = await Promise.all(batch.map(sendOne));
      for (const item of outcomes) {
        if (item.outcome === 'accepted') accepted += 1;
        else if (item.outcome === 'rejected') rejected += 1;
        else uncertain += 1;
        if (item.httpStatus === 429) rateLimited = true;
      }
      if ((index + batch.length) % 60 === 0 || index + batch.length === pending.length) {
        console.log(JSON.stringify({ progress: index + batch.length, accepted, rejected, uncertain }));
      }
    }

    const balanceAfter = await getBalance();
    console.log(JSON.stringify({
      complete: !rateLimited && accepted + rejected + uncertain === pending.length,
      accepted,
      rejected,
      uncertain,
      rateLimited,
      balanceAfter,
      debited: balanceBefore - balanceAfter,
    }));
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(JSON.stringify({ error: error.message }));
  process.exitCode = 1;
});
