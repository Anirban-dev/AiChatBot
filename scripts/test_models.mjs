#!/usr/bin/env node
/**
 * Test configured AI providers through the site (admin API -> backend -> AiCalls).
 *
 * Usage:
 *   npm run test:models
 *   npm run test:models -- --tier speechllm
 *   npm run test:models -- --tier large --tier thinking
 *   npm run test:models -- --enabled-only
 *   npm run test:models -- --json
 *
 * Env:
 *   BASE_URL=http://localhost:3000/api
 */
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(__dirname, '../Backend/package.json'));
const dotenv = require('dotenv');
const jwt = require('jsonwebtoken');

// Backend/scripts -> ../.env is Backend/.env? no, root is ../../.env
dotenv.config({ path: path.resolve(__dirname, '../.env'), quiet: true });

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000/api';
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.error('Missing JWT_SECRET in .env');
  process.exit(1);
}

const args = process.argv.slice(2);
const wantJson = args.includes('--json');
const enabledOnly = args.includes('--enabled-only');
const all = args.includes('--all') || (!args.includes('--model') && !args.some((a,i)=>a==='--tier' && args[i+1]) && !args.includes('--help'));
const tiers = [];
const models = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--tier' && args[i + 1]) tiers.push(String(args[++i]).toLowerCase());
  if (args[i] === '--model' && args[i + 1]) models.push(String(args[++i]).toLowerCase());
}
if (args.includes('--help')) {
  console.log(`Usage:
  node Backend/scripts/test_models.mjs --all
  node Backend/scripts/test_models.mjs --model <model-name>
  node Backend/scripts/test_models.mjs --tier <tier> [--model <model-name>]
Options:
  --all            Test all configured providers (default when no filter given)
  --model <name>   Test only providers whose model matches (substring, case-insensitive)
  --tier <tier>    Filter by tier (small|large|thinking|critiq|summaryllm|visionllm|speechllm|free-embed)
  --enabled-only   Skip disabled providers
  --json           JSON output`);
  process.exit(0);
}

const token = jwt.sign({ id: '000000000000000000000000', tier: 'free', role: 'admin' }, JWT_SECRET);
const auth = { Authorization: `Bearer ${token}`, 'content-type': 'application/json' };

async function api(method, url, body) {
  const res = await fetch(`${BASE_URL}${url}`, {
    method,
    headers: auth,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  return { status: res.status, ok: res.ok, data };
}

function pad(s, n) { s = String(s ?? ''); return s.length >= n ? s : s + ' '.repeat(n - s.length); }

async function main() {
  if (!wantJson) {
    console.log('Base URL:', BASE_URL);
    if (tiers.length) console.log('Tier filter:', tiers.join(', '));
    if (enabledOnly) console.log('Filter: enabled only');
  }

  const prov = await api('GET', '/admin/ai-providers');
  if (!prov.ok) {
    console.error('Failed to load providers:', prov.status, prov.data);
    process.exit(1);
  }

  let providers = prov.data.providers || [];
  if (tiers.length) providers = providers.filter(p => tiers.includes(String(p.tier).toLowerCase()));
  if (models.length) providers = providers.filter(p => models.some(m => String(p.model).toLowerCase().includes(m)));
  if (enabledOnly) providers = providers.filter(p => p.enabled);
  if (!all && tiers.length === 0 && models.length === 0) {
    console.error('No filter specified. Use --all or --model <name> or --tier <tier>.');
    process.exit(2);
  }

  // Stable order by tier then priority
  providers.sort((a,b) => String(a.tier).localeCompare(String(b.tier)) || (a.priority||0)-(b.priority||0) || String(a.model).localeCompare(String(b.model)));

  const results = [];
  let passed = 0;
  let failed = 0;

  for (const p of providers) {
    const body = {
      id: p._id || p.id,
      tier: p.tier,
      provider: p.provider,
      model: p.model,
      api_base: p.api_base || '',
    };
    const started = Date.now();
    const res = await api('POST', '/admin/ai-providers/test-ping', body);
    const ms = Date.now() - started;
    const out = res.data || {};
    const ok = Boolean(out.ok);
    if (ok) passed++; else failed++;

    const row = {
      tier: p.tier,
      provider: p.provider,
      model: p.model,
      enabled: Boolean(p.enabled),
      hasKey: Boolean(p.has_key),
      ok,
      latencyMs: out.latency_ms ?? ms,
      detail: out.detail || out.error || (res.ok ? '' : JSON.stringify(out).slice(0, 200)),
    };
    results.push(row);

    if (!wantJson) {
      const status = ok ? 'OK  ' : 'FAIL';
      console.log(
        `${status}  ${pad(row.tier, 10)} ${pad(row.provider, 10)} ${pad(row.model, 34)} enabled=${String(row.enabled).padEnd(5)} key=${row.hasKey ? 'yes' : 'no '} ${row.latencyMs}ms  ${row.detail}`
      );
    }
  }

  // Optional real STT flow test when speechllm is included
  const hasSpeech = providers.some(p => p.tier === 'speechllm' && p.enabled && p.has_key);
  if (hasSpeech && (tiers.length === 0 || tiers.includes('speechllm'))) {
    const wav = makeSilentWav(1);
    const form = new FormData();
    form.append('file', new Blob([wav], { type: 'audio/wav' }), 'test.wav');
    const res = await fetch(`${BASE_URL}/speech/stt`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    const data = await res.json().catch(() => ({}));
    const ok = res.ok;
    if (ok) passed++; else failed++;
    const row = { tier: 'speechllm', provider: 'site-flow', model: 'POST /api/speech/stt', enabled: true, hasKey: true, ok, latencyMs: null, detail: ok ? `text=${JSON.stringify(data.text ?? '')}` : (data.error || JSON.stringify(data)) };
    results.push(row);
    if (!wantJson) {
      console.log(`${ok ? 'OK  ' : 'FAIL'}  ${pad('speechllm', 10)} ${pad('site-flow', 10)} ${pad('POST /api/speech/stt', 34)} enabled=true  key=yes  -    ${row.detail}`);
    }
  }

  if (wantJson) {
    console.log(JSON.stringify({ baseUrl: BASE_URL, passed, failed, results }, null, 2));
  } else {
    console.log(`\nSummary: ${passed} passed, ${failed} failed, ${results.length} checks`);
  }

  process.exit(failed > 0 ? 1 : 0);
}

function makeSilentWav(seconds = 1, sampleRate = 16000) {
  const numSamples = seconds * sampleRate;
  const buf = Buffer.alloc(44 + numSamples * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + numSamples * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(numSamples * 2, 40);
  return buf;
}

main().catch(err => { console.error(err); process.exit(1); });
