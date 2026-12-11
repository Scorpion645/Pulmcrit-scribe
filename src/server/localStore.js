/**
 * Local JSON persistence store for encounters, custom voice macros, automations, and EHR exports.
 * Everything stays strictly on-device inside the local data/ directory.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export class LocalStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.encountersDir = path.join(dataDir, 'encounters');
    this.exportsDir = path.join(dataDir, 'exports');
    this.macrosFile = path.join(dataDir, 'macros.json');
    this.automationsFile = path.join(dataDir, 'automations.json');
    this.latestPayloadFile = path.join(dataDir, 'latest-ehr-payload.txt');
  }

  async init() {
    await fs.mkdir(this.encountersDir, { recursive: true });
    await fs.mkdir(this.exportsDir, { recursive: true });

    try {
      await fs.access(this.macrosFile);
    } catch {
      await fs.writeFile(this.macrosFile, '[]', 'utf8');
    }

    try {
      await fs.access(this.automationsFile);
    } catch {
      const defaults = {
        webhooks: [],
        autoExportFhir: true,
        autoCopyLatestToBridgeFile: true
      };
      await fs.writeFile(this.automationsFile, JSON.stringify(defaults, null, 2), 'utf8');
    }
  }

  async saveEncounter(encounter) {
    const id = encounter.id || `enc-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const record = {
      ...encounter,
      id,
      updatedAt: new Date().toISOString(),
      createdAt: encounter.createdAt || new Date().toISOString()
    };
    const filePath = path.join(this.encountersDir, `${id}.json`);
    await fs.writeFile(filePath, JSON.stringify(record, null, 2), 'utf8');

    if (record.ehrPlainText) {
      await fs.writeFile(this.latestPayloadFile, record.ehrPlainText, 'utf8');
    }
    return record;
  }

  async listEncounters() {
    const files = await fs.readdir(this.encountersDir);
    const items = [];
    for (const file of files) {
      if (!file.endsWith('.json')) continue;
      try {
        const raw = await fs.readFile(path.join(this.encountersDir, file), 'utf8');
        const parsed = JSON.parse(raw);
        items.push({
          id: parsed.id,
          title: parsed.title || parsed.sections?.reasonForConsult?.slice(0, 72) || 'Pulm/CC Consult',
          createdAt: parsed.createdAt,
          updatedAt: parsed.updatedAt,
          orderCount: parsed.orders?.length || 0,
          workflowCount: parsed.multistepWorkflows?.length || 0,
          engineUsed: parsed.engineUsed
        });
      } catch {
        // Ignore malformed file
      }
    }
    return items.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }

  async getEncounter(id) {
    const safeId = path.basename(id).replace(/[^a-zA-Z0-9_-]/g, '');
    const filePath = path.join(this.encountersDir, `${safeId}.json`);
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  }

  async deleteEncounter(id) {
    const safeId = path.basename(id).replace(/[^a-zA-Z0-9_-]/g, '');
    const filePath = path.join(this.encountersDir, `${safeId}.json`);
    await fs.unlink(filePath);
  }

  async getCustomMacros() {
    const raw = await fs.readFile(this.macrosFile, 'utf8');
    return JSON.parse(raw);
  }

  async saveCustomMacro(macro) {
    const macros = await this.getCustomMacros();
    const entry = {
      id: macro.id || `custom-${crypto.randomBytes(3).toString('hex')}`,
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
    await fs.writeFile(this.macrosFile, JSON.stringify(macros, null, 2), 'utf8');
    return entry;
  }

  async getAutomationsConfig() {
    const raw = await fs.readFile(this.automationsFile, 'utf8');
    return JSON.parse(raw);
  }

  async saveAutomationsConfig(config) {
    const merged = {
      webhooks: Array.isArray(config.webhooks) ? config.webhooks : [],
      autoExportFhir: config.autoExportFhir !== false,
      autoCopyLatestToBridgeFile: config.autoCopyLatestToBridgeFile !== false
    };
    await fs.writeFile(this.automationsFile, JSON.stringify(merged, null, 2), 'utf8');
    return merged;
  }

  async exportEncounterArtifacts(encounter) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const baseName = `${encounter.id || 'consult'}-${stamp}`;
    const notePath = path.join(this.exportsDir, `${baseName}-ehr.txt`);
    const mdPath = path.join(this.exportsDir, `${baseName}.md`);
    const fhirPath = path.join(this.exportsDir, `${baseName}-fhir-r4.json`);

    await fs.writeFile(notePath, encounter.ehrPlainText || '', 'utf8');
    await fs.writeFile(mdPath, encounter.markdownNote || '', 'utf8');
    await fs.writeFile(fhirPath, JSON.stringify(encounter.fhirBundle || {}, null, 2), 'utf8');

    return { notePath, mdPath, fhirPath };
  }
}
