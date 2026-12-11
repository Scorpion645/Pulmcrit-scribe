/**
 * PulmCrit Scribe Local Server & Hotkey/Mobile Sync Bridge.
 * Serves the cross-platform PWA (PC, Mac, iPhone), proxies local Whisper/Ollama,
 * broadcasts global hotkey events over SSE, and runs multistep order automations.
 */

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import { LocalStore } from './localStore.js';
import { structureConsultEncounter } from '../core/consultStructurer.js';
import { normalizeMedicalTerminology, getWhisperMedicalPrompt } from '../core/pulmCritGlossary.js';
import { DEFAULT_MACROS } from '../core/voiceMacros.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8'
};

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

async function readBodyBuffer(req, maxBytes = 25 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw new Error('Request payload exceeds maximum limit');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody(req) {
  const buf = await readBodyBuffer(req, 5 * 1024 * 1024);
  if (!buf.length) return {};
  return JSON.parse(buf.toString('utf8'));
}

function getLanAddresses(port) {
  const nets = os.networkInterfaces();
  const urls = [`http://127.0.0.1:${port}`];
  for (const entries of Object.values(nets)) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        urls.push(`http://${entry.address}:${port}`);
      }
    }
  }
  return urls;
}

async function probeLocalEndpoint(url, timeoutMs = 1200) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return { available: false, status: res.status };
    const text = await res.text();
    try {
      return { available: true, data: JSON.parse(text) };
    } catch {
      return { available: true };
    }
  } catch {
    return { available: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function createAppServer({
  dataDir = path.join(PROJECT_ROOT, 'data'),
  webDir = path.join(PROJECT_ROOT, 'web'),
  ollamaUrl = process.env.OLLAMA_URL || 'http://127.0.0.1:11434',
  whisperUrl = process.env.WHISPER_URL || 'http://127.0.0.1:8080'
} = {}) {
  const store = new LocalStore(dataDir);
  await store.init();

  const sseClients = new Set();
  let latestEncounter = null;

  function broadcastEvent(eventName, data) {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const clientRes of sseClients) {
      try {
        clientRes.write(payload);
      } catch {
        sseClients.delete(clientRes);
      }
    }
  }

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = urlObj.pathname;

    // Basic CORS for local LAN / PWA usage
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Audio-Format');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      // 1. SSE Event Stream for real-time Hotkey & Multi-device sync
      if (req.method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive'
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, timestamp: new Date().toISOString() })}\n\n`);
        sseClients.add(res);
        const keepAlive = setInterval(() => {
          try {
            res.write(': keepalive\n\n');
          } catch {
            clearInterval(keepAlive);
          }
        }, 20000);
        req.on('close', () => {
          clearInterval(keepAlive);
          sseClients.delete(res);
        });
        return;
      }

      // 2. Health & Local AI Status Probe
      if (req.method === 'GET' && pathname === '/api/health') {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3847;
        const [ollamaProbe, whisperProbe] = await Promise.all([
          probeLocalEndpoint(`${ollamaUrl}/api/tags`),
          probeLocalEndpoint(`${whisperUrl}/`)
        ]);

        const ollamaModels = Array.isArray(ollamaProbe.data?.models)
          ? ollamaProbe.data.models.map((m) => m.name)
          : [];

        return sendJson(res, 200, {
          status: 'ok',
          app: 'PulmCrit Scribe',
          localOnly: true,
          urls: getLanAddresses(port),
          whisperPrompt: getWhisperMedicalPrompt(),
          localEngines: {
            ollama: {
              url: ollamaUrl,
              available: ollamaProbe.available,
              models: ollamaModels
            },
            whisperServer: {
              url: whisperUrl,
              available: whisperProbe.available
            }
          }
        });
      }

      // 3. Global Hotkey Bridge (called by Windows/Mac Desktop Helper or PWA)
      if (req.method === 'POST' && pathname === '/api/hotkey/trigger') {
        const body = await readJsonBody(req);
        const action = body.action || 'toggle-dictation';
        const payload = {
          action,
          source: body.source || 'desktop-hotkey',
          timestamp: new Date().toISOString(),
          ehrPlainText: latestEncounter?.ehrPlainText || '',
          ordersPlainText: latestEncounter?.ordersPlainText || ''
        };
        broadcastEvent('hotkey', payload);
        return sendJson(res, 200, { ok: true, ...payload });
      }

      // 4. Latest EHR Payload endpoint (used by Windows/Mac auto-paste hotkey helper)
      if (req.method === 'GET' && pathname === '/api/ehr/latest') {
        const mode = urlObj.searchParams.get('mode') || 'note';
        const text =
          mode === 'orders'
            ? latestEncounter?.ordersPlainText || ''
            : latestEncounter?.ehrPlainText || '';
        return sendJson(res, 200, {
          mode,
          text,
          encounterId: latestEncounter?.id || null
        });
      }

      // 5. Local Whisper.cpp / faster-whisper audio proxy + terminology normalizer
      if (req.method === 'POST' && pathname === '/api/transcribe') {
        const audioBuffer = await readBodyBuffer(req, 30 * 1024 * 1024);
        const contentType = req.headers['content-type'] || 'audio/webm';
        const ext = contentType.includes('wav') ? 'wav' : contentType.includes('mp4') ? 'm4a' : 'webm';

        const targetWhisper = urlObj.searchParams.get('whisperUrl') || whisperUrl;
        const form = new FormData();
        form.append('file', new Blob([audioBuffer], { type: contentType }), `dictation.${ext}`);
        form.append('temperature', '0.0');
        form.append('response_format', 'json');
        form.append('prompt', getWhisperMedicalPrompt());

        try {
          const whisperRes = await fetch(`${targetWhisper.replace(/\/$/, '')}/inference`, {
            method: 'POST',
            body: form
          });
          if (!whisperRes.ok) {
            return sendJson(res, 502, {
              error: `Local Whisper server returned HTTP ${whisperRes.status}`,
              hint: 'Ensure local whisper.cpp server is running on 127.0.0.1:8080 or use Browser/In-App Offline Whisper.'
            });
          }
          const data = await whisperRes.json();
          const rawText = data.text || '';
          const { normalizedText, matchedTerms } = normalizeMedicalTerminology(rawText);
          return sendJson(res, 200, {
            rawText,
            normalizedText,
            matchedTerms,
            engine: 'local-whisper-server'
          });
        } catch (err) {
          return sendJson(res, 503, {
            error: 'Local Whisper server unreachable (127.0.0.1:8080)',
            details: err.message,
            hint: 'Start whisper.cpp server locally or use the built-in Offline Browser Whisper / Web Speech engine.'
          });
        }
      }

      // 6. Terminology Normalization endpoint (real-time live stream cleanup)
      if (req.method === 'POST' && pathname === '/api/normalize') {
        const body = await readJsonBody(req);
        const result = normalizeMedicalTerminology(body.text || '');
        return sendJson(res, 200, result);
      }

      // 7. Structure Consult Note + Extract Multistep Orders
      if (req.method === 'POST' && pathname === '/api/structure') {
        const body = await readJsonBody(req);
        const customMacros = await store.getCustomMacros();

        const structured = await structureConsultEncounter({
          rawTranscript: body.transcript || '',
          customMacros,
          useOllama: Boolean(body.useOllama),
          ollamaUrl: body.ollamaUrl || ollamaUrl,
          ollamaModel: body.ollamaModel || ''
        });

        const saved = await store.saveEncounter({
          id: body.encounterId,
          title: body.title,
          rawTranscript: body.transcript || '',
          ...structured
        });
        latestEncounter = saved;
        broadcastEvent('encounter-updated', { id: saved.id, title: saved.title });

        return sendJson(res, 200, saved);
      }

      // 8. Encounter CRUD
      if (req.method === 'GET' && pathname === '/api/encounters') {
        const encounters = await store.listEncounters();
        return sendJson(res, 200, { encounters });
      }

      if (req.method === 'GET' && pathname.startsWith('/api/encounters/')) {
        const id = pathname.replace('/api/encounters/', '');
        const encounter = await store.getEncounter(id);
        latestEncounter = encounter;
        return sendJson(res, 200, encounter);
      }

      if (req.method === 'DELETE' && pathname.startsWith('/api/encounters/')) {
        const id = pathname.replace('/api/encounters/', '');
        await store.deleteEncounter(id);
        return sendJson(res, 200, { deleted: true, id });
      }

      // 9. Voice Macros API
      if (req.method === 'GET' && pathname === '/api/macros') {
        const custom = await store.getCustomMacros();
        return sendJson(res, 200, {
          builtIn: DEFAULT_MACROS,
          custom
        });
      }

      if (req.method === 'POST' && pathname === '/api/macros') {
        const body = await readJsonBody(req);
        const saved = await store.saveCustomMacro(body);
        return sendJson(res, 200, saved);
      }

      // 10. Multistep Order Automations (Local FHIR Export + Webhook Dispatch + EHR Paste Signal)
      if (req.method === 'GET' && pathname === '/api/automations') {
        const config = await store.getAutomationsConfig();
        return sendJson(res, 200, config);
      }

      if (req.method === 'POST' && pathname === '/api/automations') {
        const body = await readJsonBody(req);
        const saved = await store.saveAutomationsConfig(body);
        return sendJson(res, 200, saved);
      }

      if (req.method === 'POST' && pathname === '/api/automations/run') {
        const body = await readJsonBody(req);
        const encounter = body.encounterId
          ? await store.getEncounter(body.encounterId)
          : latestEncounter;

        if (!encounter) {
          return sendJson(res, 400, { error: 'No encounter available to automate.' });
        }

        const config = await store.getAutomationsConfig();
        const results = {
          encounterId: encounter.id,
          exportedFiles: null,
          webhookResults: [],
          ehrPasteTriggered: false
        };

        if (config.autoExportFhir) {
          results.exportedFiles = await store.exportEncounterArtifacts(encounter);
        }

        const selectedOrderIds = Array.isArray(body.orderIds) ? new Set(body.orderIds) : null;
        const ordersToDispatch = selectedOrderIds
          ? (encounter.orders || []).filter((o) => selectedOrderIds.has(o.id))
          : encounter.orders || [];

        for (const hook of config.webhooks || []) {
          if (!hook?.enabled || !hook?.url) continue;
          try {
            const hookRes = await fetch(hook.url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                source: 'PulmCrit Scribe',
                encounterId: encounter.id,
                timestamp: new Date().toISOString(),
                orders: ordersToDispatch,
                multistepWorkflows: encounter.multistepWorkflows || [],
                fhirBundle: encounter.fhirBundle,
                ehrPlainText: encounter.ehrPlainText
              })
            });
            results.webhookResults.push({
              name: hook.name || hook.url,
              url: hook.url,
              ok: hookRes.ok,
              status: hookRes.status
            });
          } catch (err) {
            results.webhookResults.push({
              name: hook.name || hook.url,
              url: hook.url,
              ok: false,
              error: err.message
            });
          }
        }

        if (body.triggerEhrPaste) {
          broadcastEvent('hotkey', {
            action: body.pasteMode === 'orders' ? 'paste-orders' : 'paste-note',
            source: 'automation-pipeline',
            timestamp: new Date().toISOString(),
            ehrPlainText: encounter.ehrPlainText,
            ordersPlainText: encounter.ordersPlainText
          });
          results.ehrPasteTriggered = true;
        }

        return sendJson(res, 200, results);
      }

      // 11. Serve Static PWA Files
      let relPath = pathname === '/' ? '/index.html' : pathname;
      relPath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
      const filePath = path.join(webDir, relPath);
      if (!filePath.startsWith(webDir)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      try {
        const content = await fs.readFile(filePath);
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': ext === '.html' || ext === '.js' ? 'no-cache' : 'public, max-age=3600'
        });
        res.end(content);
      } catch {
        res.writeHead(404);
        res.end('Not Found');
      }
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Internal Server Error' });
    }
  });

  return { server, store, broadcastEvent };
}

// Start server when run directly
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT || 3847);
  const host = process.env.HOST || '0.0.0.0';
  const { server } = await createAppServer();
  server.listen(port, host, () => {
    console.log(`PulmCrit Scribe running locally on:`);
    for (const url of getLanAddresses(port)) {
      console.log(`  - ${url}`);
    }
    console.log('100% local mode active. Press Ctrl+C to stop.');
  });
}
