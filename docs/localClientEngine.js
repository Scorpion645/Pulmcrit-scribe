/**
 * Standalone Browser Engine & LocalStorage Persistence Adapter.
 * Enables PulmCrit Scribe to run 100% client-side on GitHub Pages (zero backend required)
 * while optionally connecting to a local Desktop Hotkey Bridge (http://127.0.0.1:3847).
 */

import { normalizeMedicalTerminology, getWhisperMedicalPrompt } from './core/pulmCritGlossary.js';
import { DEFAULT_MACROS } from './core/voiceMacros.js';
import { structureConsultEncounter } from './core/consultStructurer.js';

const KEYS = {
  encounters: 'pulmcrit_encounters_v1',
  macros: 'pulmcrit_custom_macros_v1',
  automations: 'pulmcrit_automations_v1',
  bridgeUrl: 'pulmcrit_bridge_url_v1'
};

function readJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota issues
  }
}

export function getSavedBridgeUrl() {
  const saved = localStorage.getItem(KEYS.bridgeUrl);
  if (saved !== null) return saved;
  // If opened from localhost/LAN Node server, use same origin; if on GitHub Pages, default to local bridge
  if (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost') {
    return window.location.origin;
  }
  return 'http://127.0.0.1:3847';
}

export function setSavedBridgeUrl(url) {
  localStorage.setItem(KEYS.bridgeUrl, (url || '').trim().replace(/\/$/, ''));
}

export async function probeBridgeServer(bridgeUrl) {
  if (!bridgeUrl) return { available: false };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1200);
  try {
    const res = await fetch(`${bridgeUrl}/api/health`, { signal: controller.signal });
    if (!res.ok) return { available: false };
    const data = await res.json();
    return { available: true, data };
  } catch {
    return { available: false };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeBrowserLocalOllama(ollamaUrl = 'http://127.0.0.1:11434') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1000);
  try {
    const res = await fetch(`${ollamaUrl.replace(/\/$/, '')}/api/tags`, { signal: controller.signal });
    if (!res.ok) return { available: false, models: [] };
    const data = await res.json();
    return {
      available: true,
      models: Array.isArray(data?.models) ? data.models.map((m) => m.name) : []
    };
  } catch {
    return { available: false, models: [] };
  } finally {
    clearTimeout(timer);
  }
}

export function normalizeInBrowser(text) {
  return normalizeMedicalTerminology(text);
}

export function getMacrosInBrowser() {
  return {
    builtIn: DEFAULT_MACROS,
    custom: readJson(KEYS.macros, [])
  };
}

export function saveCustomMacroInBrowser(macro) {
  const macros = readJson(KEYS.macros, []);
  const entry = {
    id: macro.id || `custom-${Date.now().toString(36)}`,
    name: String(macro.name || 'Custom Macro').trim(),
    triggers: Array.isArray(macro.triggers)
      ? macro.triggers.map((t) => t.trim().toLowerCase()).filter(Boolean)
      : String(macro.triggers || '')
          .split(',')
          .map((t) => t.trim().toLowerCase())
          .filter(Boolean),
    section: macro.section || 'assessmentPlan',
    content: String(macro.content || '').trim()
  };
  const idx = macros.findIndex((m) => m.id === entry.id);
  if (idx >= 0) macros[idx] = entry;
  else macros.push(entry);
  writeJson(KEYS.macros, macros);
  return entry;
}

export function listEncountersInBrowser() {
  const all = readJson(KEYS.encounters, []);
  return all.map((enc) => ({
    id: enc.id,
    title: enc.title || enc.sections?.reasonForConsult?.slice(0, 72) || 'Pulm/CC Consult',
    createdAt: enc.createdAt,
    updatedAt: enc.updatedAt,
    orderCount: enc.orders?.length || 0,
    workflowCount: enc.multistepWorkflows?.length || 0,
    engineUsed: enc.engineUsed
  }));
}

export function getEncounterInBrowser(id) {
  const all = readJson(KEYS.encounters, []);
  return all.find((e) => e.id === id) || null;
}

export async function structureAndSaveInBrowser({
  encounterId,
  title,
  transcript,
  useOllama = false,
  ollamaUrl = 'http://127.0.0.1:11434',
  ollamaModel = ''
}) {
  const customMacros = readJson(KEYS.macros, []);
  const structured = await structureConsultEncounter({
    rawTranscript: transcript || '',
    customMacros,
    useOllama,
    ollamaUrl,
    ollamaModel
  });

  const all = readJson(KEYS.encounters, []);
  const id = encounterId || `enc-${Date.now()}`;
  const existing = all.find((e) => e.id === id);
  const record = {
    ...structured,
    id,
    title: title || structured.sections?.reasonForConsult?.slice(0, 72) || 'Pulm/CC Consult',
    rawTranscript: transcript || '',
    createdAt: existing?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  const next = [record, ...all.filter((e) => e.id !== id)].slice(0, 50);
  writeJson(KEYS.encounters, next);
  return record;
}

export function getAutomationsInBrowser() {
  return readJson(KEYS.automations, {
    webhooks: [],
    autoExportFhir: true
  });
}

export function saveAutomationsInBrowser(config) {
  const merged = {
    webhooks: Array.isArray(config.webhooks) ? config.webhooks : [],
    autoExportFhir: config.autoExportFhir !== false
  };
  writeJson(KEYS.automations, merged);
  return merged;
}

export function downloadTextFile(filename, content, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

export async function runAutomationsInBrowser(encounter) {
  if (!encounter) throw new Error('No encounter available to automate.');
  const config = getAutomationsInBrowser();
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

  if (config.autoExportFhir) {
    downloadTextFile(
      `${encounter.id}-${stamp}-fhir-r4.json`,
      JSON.stringify(encounter.fhirBundle || {}, null, 2),
      'application/json;charset=utf-8'
    );
    downloadTextFile(`${encounter.id}-${stamp}-ehr.txt`, encounter.ehrPlainText || '');
  }

  const webhookResults = [];
  for (const hook of config.webhooks || []) {
    if (!hook?.enabled || !hook?.url) continue;
    try {
      const res = await fetch(hook.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'PulmCrit Scribe Web',
          encounterId: encounter.id,
          timestamp: new Date().toISOString(),
          orders: encounter.orders || [],
          multistepWorkflows: encounter.multistepWorkflows || [],
          fhirBundle: encounter.fhirBundle,
          ehrPlainText: encounter.ehrPlainText
        })
      });
      webhookResults.push({ name: hook.name || hook.url, ok: res.ok, status: res.status });
    } catch (err) {
      webhookResults.push({ name: hook.name || hook.url, ok: false, error: err.message });
    }
  }

  return {
    encounterId: encounter.id,
    downloadedBrowserFiles: Boolean(config.autoExportFhir),
    webhookResults
  };
}

export { getWhisperMedicalPrompt };
