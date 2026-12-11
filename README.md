# PulmCrit Scribe

**100% Local Pulmonary & Critical Care Medical Dictation, Ambient Consult Structurer, and Multistep Order Automation** for **PC (Windows)**, **Mac (macOS)**, **iPhone (iOS PWA)**, and **GitHub Pages (access from work)**.

## GitHub Pages Deployment (Access from Work & iPhone over HTTPS)
All clinical NLP, Pulm/CC terminology normalization, voice macros, multistep order extraction, HL7 FHIR R4 bundle generation, and IndexedDB audio recording run **100% inside your browser** — GitHub Pages only hosts the static HTML/JS/CSS files, so no patient data ever leaves your device.

### Publish in 2 Minutes:
1. Create a new repository on GitHub (e.g., `pulmcrit-scribe`).
2. Upload this project folder (or push via `git`) so the `docs/` folder is in your `main` branch.
3. In your GitHub repo, go to **Settings → Pages**:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main` and folder `/docs` → click **Save**
   *(Or select **GitHub Actions** — `.github/workflows/deploy-pages.yml` is already included.)*
4. Open your live HTTPS URL from any PC, Mac, or iPhone:
   `https://<your-github-username>.github.io/pulmcrit-scribe/`
   - Because GitHub Pages serves over **HTTPS**, iPhone Safari microphone capture and **Add to Home Screen** PWA installation work automatically!

## Optional Local Desktop Hotkeys & AI (PC / Mac)
If you also run the local bridge on your workstation, the GitHub Pages app automatically connects to `http://127.0.0.1:3847` for global Epic/Cerner hotkeys:
- Start local server: `npm start`
- Start Windows tray hotkey helper (`Ctrl+Shift+D` record, `Ctrl+Shift+V` paste note, `Ctrl+Shift+O` paste orders): `npm run helper:win`
- Build & run macOS menu-bar helper (`Cmd+Shift+D / V / O`):
  ```bash
  chmod +x desktop-helper/mac/build_and_run_mac.sh
  ./desktop-helper/mac/build_and_run_mac.sh
  ./desktop-helper/mac/PulmCritHelper
  ```
- Optional local models: `whisper.cpp` on port `8080` and `Ollama` on port `11434`.

## Development & Tests
```bash
npm run build:pages   # Syncs src/core -> web/core and rebuilds docs/
npm test              # Runs unit & server integration tests
```
