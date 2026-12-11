import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOCS_DIR = path.resolve(__dirname, '..', 'docs');

test('GitHub Pages docs/ static bundle is complete and browser-compatible', async () => {
  const requiredFiles = [
    '.nojekyll',
    'index.html',
    'styles.css',
    'app.js',
    'audioStore.js',
    'browserWhisper.js',
    'localClientEngine.js',
    'manifest.webmanifest',
    'sw.js',
    'icons/icon.svg',
    'core/pulmCritGlossary.js',
    'core/voiceMacros.js',
    'core/orderAutomation.js',
    'core/consultStructurer.js'
  ];

  for (const rel of requiredFiles) {
    await fs.access(path.join(DOCS_DIR, rel));
  }

  // Verify index.html uses relative paths for GitHub Pages project subpaths
  const html = await fs.readFile(path.join(DOCS_DIR, 'index.html'), 'utf8');
  assert.match(html, /href="\.\/manifest\.webmanifest"/);
  assert.match(html, /href="\.\/styles\.css"/);
  assert.match(html, /src="\.\/app\.js"/);

  // Verify core modules in docs/core have zero Node-only imports
  const coreFiles = await fs.readdir(path.join(DOCS_DIR, 'core'));
  for (const f of coreFiles) {
    const content = await fs.readFile(path.join(DOCS_DIR, 'core', f), 'utf8');
    assert.doesNotMatch(content, /from\s+['"]node:/);
    assert.doesNotMatch(content, /require\s*\(/);
  }
});
