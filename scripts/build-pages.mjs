/**
 * Syncs isomorphic core modules into web/core/ and generates a complete,
 * zero-dependency static GitHub Pages site in docs/.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC_CORE = path.join(ROOT, 'src', 'core');
const WEB_DIR = path.join(ROOT, 'web');
const WEB_CORE = path.join(WEB_DIR, 'core');
const DOCS_DIR = path.join(ROOT, 'docs');

async function copyDir(src, dest) {
  await fs.mkdir(dest, { recursive: true });
  const entries = await fs.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const sPath = path.join(src, entry.name);
    const dPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      await copyDir(sPath, dPath);
    } else {
      await fs.copyFile(sPath, dPath);
    }
  }
}

async function main() {
  // 1. Sync src/core -> web/core
  await fs.rm(WEB_CORE, { recursive: true, force: true });
  await copyDir(SRC_CORE, WEB_CORE);

  // 2. Rebuild docs/ from web/ for GitHub Pages (main -> /docs)
  await fs.rm(DOCS_DIR, { recursive: true, force: true });
  await copyDir(WEB_DIR, DOCS_DIR);
  await fs.writeFile(path.join(DOCS_DIR, '.nojekyll'), '', 'utf8');

  console.log('Synced src/core -> web/core and built static GitHub Pages bundle in docs/.');
}

await main();
