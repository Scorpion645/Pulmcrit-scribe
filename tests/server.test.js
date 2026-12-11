import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

import { createAppServer } from '../src/server/index.js';

test('Local Server API: structure consult, hotkey bridge, EHR payload, and webhook automation', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pulmcrit-test-'));
  const receivedHooks = [];

  // Mock local webhook receiver
  const hookServer = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    receivedHooks.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"accepted":true}');
  });

  await new Promise((resolve) => hookServer.listen(0, '127.0.0.1', resolve));
  const hookPort = hookServer.address().port;

  const { server } = await createAppServer({ dataDir: tmpDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Health check & static PWA serving
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.localOnly, true);

    const htmlRes = await fetch(`${baseUrl}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /PulmCrit Scribe/);

    // 2. Structure consult encounter
    const structRes = await fetch(`${baseUrl}/api/structure`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transcript:
          'Consult for COPD exacerbation. ABG pH 7.29 PaCO2 60 PaO2 68. ' +
          'Order STAT ABG, then initiate BiPAP, then repeat ABG in 60 minutes. Start prednisone 40 mg PO daily.'
      })
    });
    assert.equal(structRes.status, 200);
    const encounter = await structRes.json();
    assert.ok(encounter.id);
    assert.ok(encounter.orders.length >= 4);
    assert.equal(encounter.multistepWorkflows.length, 1);

    // 3. Hotkey latest EHR payload endpoint
    const ehrRes = await fetch(`${baseUrl}/api/ehr/latest?mode=note`);
    const ehrData = await ehrRes.json();
    assert.match(ehrData.text, /COPD exacerbation/i);

    const ordRes = await fetch(`${baseUrl}/api/ehr/latest?mode=orders`);
    const ordData = await ordRes.json();
    assert.match(ordData.text, /BiPAP/);

    // 4. Configure and run automation pipeline (FHIR export + webhook)
    await fetch(`${baseUrl}/api/automations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        autoExportFhir: true,
        webhooks: [{ name: 'Mock Local EHR', url: `http://127.0.0.1:${hookPort}/orders`, enabled: true }]
      })
    });

    const autoRes = await fetch(`${baseUrl}/api/automations/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ encounterId: encounter.id, triggerEhrPaste: true })
    });
    assert.equal(autoRes.status, 200);
    const autoResult = await autoRes.json();

    assert.equal(autoResult.ehrPasteTriggered, true);
    assert.equal(autoResult.webhookResults[0].ok, true);
    assert.equal(receivedHooks.length, 1);
    assert.equal(receivedHooks[0].fhirBundle.resourceType, 'Bundle');

    // Verify exported files exist on disk
    await fs.access(autoResult.exportedFiles.fhirPath);
    await fs.access(autoResult.exportedFiles.notePath);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => hookServer.close(resolve));
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
