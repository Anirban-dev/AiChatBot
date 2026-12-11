#!/usr/bin/env node
/**
 * Smoke test for Speech (STT) through the running site (Backend -> AiCalls).
 *
 * Usage:
 *   node scripts/test_speech.mjs
 *   BASE_URL=http://localhost:3000/api node scripts/test_speech.mjs
 *
 * Requires .env with JWT_SECRET and a running Backend + AiCalls.
 */
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(__dirname, '../Backend/package.json'));
const dotenv = require('dotenv');
const jwt = require('jsonwebtoken');

dotenv.config({ path: path.resolve(__dirname, '../.env'), quiet: true });

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000/api';
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.error('Missing JWT_SECRET in .env');
  process.exit(1);
}

const token = jwt.sign({ id: '000000000000000000000000', tier: 'free', role: 'admin' }, JWT_SECRET);
const auth = { Authorization: `Bearer ${token}` };

function makeSilentWav(seconds = 1, sampleRate = 16000) {
  const numSamples = seconds * sampleRate;
  const buf = Buffer.alloc(44 + numSamples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + numSamples * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); // PCM chunk size
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(numSamples * 2, 40);
  return buf;
}

async function main() {
  console.log('Base URL:', BASE_URL);

  // 1) Status
  const statusRes = await fetch(`${BASE_URL}/speech/status`, { headers: auth });
  const status = await statusRes.json().catch(() => ({}));
  console.log('\n[status]', statusRes.status, status);
  if (!status.configured) {
    console.error('Speech is not configured (no enabled speechllm provider with a working key).');
    process.exit(1);
  }

  // 2) Admin provider pings (per model, through site)
  const provRes = await fetch(`${BASE_URL}/admin/ai-providers`, { headers: auth });
  const provData = await provRes.json().catch(() => ({}));
  const speechProviders = (provData.providers || []).filter(p => p.tier === 'speechllm');
  console.log(`\n[providers] ${speechProviders.length} speechllm provider(s)`);

  let anyPingOk = false;
  for (const p of speechProviders) {
    const pingRes = await fetch(`${BASE_URL}/admin/ai-providers/test-ping`, {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: JSON.stringify({ id: p._id || p.id, tier: p.tier, provider: p.provider, model: p.model, api_base: p.api_base || '' }),
    });
    const ping = await pingRes.json().catch(() => ({}));
    const ok = Boolean(ping.ok);
    if (ok) anyPingOk = true;
    console.log(` - ${ok ? 'OK' : 'FAIL'} ${p.provider}/${p.model} enabled=${p.enabled} hasKey=${p.has_key} :: ${ping.detail || ping.error || ''}`);
  }

  // 3) Real STT through site endpoint
  console.log('\n[stt] POST /speech/stt (1s silent wav through full site flow)');
  const wav = makeSilentWav(1);
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'test.wav');
  const sttRes = await fetch(`${BASE_URL}/speech/stt`, { method: 'POST', headers: auth, body: form });
  const stt = await sttRes.json().catch(() => ({}));
  console.log('[stt]', sttRes.status, stt);

  if (sttRes.ok) {
    console.log('\nPASS: STT endpoint responded through the site.');
    process.exit(0);
  }

  console.error('\nFAIL: STT endpoint did not return success.');
  if (anyPingOk) console.error('Note: at least one provider pinged OK; check router/model routing or logs.');
  process.exit(1);
}

main().catch(err => { console.error(err); process.exit(1); });
