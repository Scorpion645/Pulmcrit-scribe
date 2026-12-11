import { saveAudioChunk, getSessionAudioChunks, clearSessionAudio } from './audioStore.js';
import { transcribeBlobInBrowser, getBrowserWhisperPipeline } from './browserWhisper.js';
import {
  getSavedBridgeUrl,
  setSavedBridgeUrl,
  probeBridgeServer,
  probeBrowserLocalOllama,
  normalizeInBrowser,
  getMacrosInBrowser,
  saveCustomMacroInBrowser,
  listEncountersInBrowser,
  getEncounterInBrowser,
  structureAndSaveInBrowser,
  getAutomationsInBrowser,
  saveAutomationsInBrowser,
  runAutomationsInBrowser,
  downloadTextFile,
  getWhisperMedicalPrompt
} from './localClientEngine.js';

const state = {
  sessionId: `sess-${Date.now()}`,
  recording: false,
  recStartTime: 0,
  timerInterval: null,
  mediaStream: null,
  mediaRecorder: null,
  audioContext: null,
  analyser: null,
  vuRaf: null,
  recognition: null,
  lastInterimText: '',
  wakeLock: null,
  chunkCount: 0,
  currentEncounter: null,
  automationsConfig: { webhooks: [], autoExportFhir: true },
  bridgeUrl: getSavedBridgeUrl(),
  bridgeOnline: false,
  sseSource: null
};

const $ = (id) => document.getElementById(id);

const SAMPLE_INTERVIEW = `Consult for acute hypoxemic and hypercapnic respiratory failure in the ICU.
Clinician: Can you tell me when your shortness of breath started and if you have had fevers or sputum?
Patient: It got much worse over the past 3 days with thick yellow phlegm, chills, and I can barely walk to the bathroom without gasping.
Clinician: History of COPD GOLD stage 3, 45 pack-years smoking history, and prior hospitalization for pneumonia last winter. Home medications include Trelegy daily, albuterol PRN, and no known drug allergies. Occupational history negative for asbestos or bird exposure.
Vital signs: BP 92/54, HR 116, Temp 38.6, SpO2 88% on HFNC FiO2 60% at 50 L/min.
Physical exam: Tachypneic with accessory muscle use, bilateral expiratory wheezes and coarse crackles at the right lung base, trace bilateral ankle edema.
Diagnostics: ABG shows pH 7.28, PaCO2 58, PaO2 64, lactate 2.9, procalcitonin 4.2. CXR shows right lower lobe consolidation with hyperinflated lungs.
Assessment and Plan: Acute hypercapnic and hypoxemic respiratory failure secondary to severe COPD exacerbation and community-acquired pneumonia with sepsis.
Order STAT ABG, then if pH < 7.25 or worsening encephalopathy initiate BiPAP or intubate, then repeat ABG in 45 minutes.
Order blood cultures x2 and sputum culture, then start ceftriaxone 2 g IV daily and azithromycin 500 mg IV daily, then de-escalate antibiotics based on 48h cultures and procalcitonin.
Start methylprednisolone 40 mg IV q12h and scheduled DuoNeb q4h. Order CTPA if D-dimer elevated or refractory hypoxemia.
insert copd exacerbation plan`;

function setDictationStatus(msg, tone = 'normal') {
  const el = $('dictationStatus');
  if (!el) return;
  el.textContent = msg;
  if (tone === 'error') {
    el.style.color = '#fca5a5';
    el.style.borderColor = 'rgba(239, 68, 68, 0.6)';
  } else if (tone === 'ok') {
    el.style.color = '#6ee7b7';
    el.style.borderColor = 'rgba(52, 211, 153, 0.5)';
  } else {
    el.style.color = 'var(--muted)';
    el.style.borderColor = 'var(--border)';
  }
}

function formatElapsed(ms) {
  const sec = Math.floor(ms / 1000);
  const mm = String(Math.floor(sec / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function updateRecUI() {
  const btn = $('btnRecord');
  const pill = $('pillRec');
  if (state.recording) {
    btn.textContent = 'Stop Dictation (Ctrl+Shift+D)';
    btn.classList.add('active');
    pill.className = 'pill recording';
    pill.textContent = `REC • ${formatElapsed(Date.now() - state.recStartTime)}`;
  } else {
    btn.textContent = 'Start Dictation (Ctrl+Shift+D)';
    btn.classList.remove('active');
    pill.className = 'pill';
    pill.textContent = 'Idle • 00:00';
  }
}

function drawVuMeter() {
  const canvas = $('vuCanvas');
  const ctx = canvas.getContext('2d');
  if (!state.analyser || !state.recording) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, canvas.height / 2 - 2, canvas.width, 4);
    return;
  }

  const data = new Uint8Array(state.analyser.frequencyBinCount);
  state.analyser.getByteFrequencyData(data);
  const avg = data.reduce((a, b) => a + b, 0) / data.length;
  const pct = Math.min(1, avg / 90);

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const grad = ctx.createLinearGradient(0, 0, canvas.width, 0);
  grad.addColorStop(0, '#38bdf8');
  grad.addColorStop(0.7, '#34d399');
  grad.addColorStop(1, '#ef4444');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 4, canvas.width * pct, canvas.height - 8);

  state.vuRaf = requestAnimationFrame(drawVuMeter);
}

async function normalizeLiveSegment(segment) {
  if (state.bridgeOnline) {
    try {
      const res = await fetch(`${state.bridgeUrl}/api/normalize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: segment })
      });
      if (res.ok) return await res.json();
    } catch {}
  }
  return normalizeInBrowser(segment);
}

async function appendNormalizedTranscript(rawText) {
  if (!rawText || !rawText.trim()) return;
  const norm = await normalizeLiveSegment(rawText);
  const box = $('transcriptInput');
  const spacer = box.value && !box.value.endsWith('\n') && !box.value.endsWith(' ') ? ' ' : '';
  box.value += spacer + (norm.normalizedText || rawText.trim());
  renderMatchedTerms(norm.matchedTerms || []);
}

async function sendBlobToLocalWhisper(blob) {
  const whisperUrl = ($('whisperUrlInput').value.trim() || 'http://127.0.0.1:8080').replace(/\/$/, '');
  try {
    let data = null;
    if (state.bridgeOnline) {
      const res = await fetch(`${state.bridgeUrl}/api/transcribe?whisperUrl=${encodeURIComponent(whisperUrl)}`, {
        method: 'POST',
        headers: { 'Content-Type': blob.type || 'audio/webm' },
        body: blob
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        setDictationStatus(errBody.error || `Local Whisper returned HTTP ${res.status}`, 'error');
        return false;
      }
      data = await res.json();
    } else {
      const form = new FormData();
      form.append('file', blob, 'dictation.webm');
      form.append('temperature', '0.0');
      form.append('response_format', 'json');
      form.append('prompt', getWhisperMedicalPrompt());
      const res = await fetch(`${whisperUrl}/inference`, { method: 'POST', body: form });
      if (!res.ok) {
        setDictationStatus(`Local Whisper returned HTTP ${res.status}`, 'error');
        return false;
      }
      const raw = await res.json();
      const norm = normalizeInBrowser(raw.text || '');
      data = { normalizedText: norm.normalizedText, matchedTerms: norm.matchedTerms };
    }

    if (data?.normalizedText) {
      const box = $('transcriptInput');
      const spacer = box.value && !box.value.endsWith('\n') && !box.value.endsWith(' ') ? ' ' : '';
      box.value += spacer + data.normalizedText;
      renderMatchedTerms(data.matchedTerms || []);
      setDictationStatus('Transcribed via Local Whisper Server.', 'ok');
      return true;
    }
  } catch (err) {
    setDictationStatus(
      `Local Whisper unreachable at ${whisperUrl} (${err.message}). Audio saved locally — switch engine to "On-Device Browser Whisper" or "Browser Speech".`,
      'error'
    );
  }
  return false;
}

async function transcribeSavedSessionAudio() {
  const chunks = await getSessionAudioChunks(state.sessionId);
  if (!chunks.length) {
    setDictationStatus('No saved audio chunks in this session yet.', 'error');
    return;
  }
  const combined = new Blob(chunks.map((c) => c.blob), { type: chunks[0].mimeType || 'audio/webm' });
  const engine = $('captureEngine').value;

  if (engine === 'whisper') {
    setDictationStatus('Sending saved audio to Local Whisper Server...');
    await sendBlobToLocalWhisper(combined);
    return;
  }

  // Run 100% offline in-browser Whisper (Transformers.js)
  try {
    setDictationStatus('Loading/running On-Device Browser Whisper (first load caches ~75 MB model locally)...');
    const text = await transcribeBlobInBrowser(combined, {
      onProgress: (info) => {
        if (info?.status === 'progress' && typeof info.progress === 'number') {
          setDictationStatus(`Downloading local Whisper model: ${Math.round(info.progress)}% (${info.file || ''})`);
        }
      }
    });
    if (text) {
      await appendNormalizedTranscript(text);
      setDictationStatus('On-Device Browser Whisper transcription complete.', 'ok');
    } else {
      setDictationStatus('No speech detected in the recorded audio.', 'error');
    }
  } catch (err) {
    setDictationStatus(
      `In-browser Whisper could not run (${err.message}). Your network may block model download or WebAudio decoding; try Browser Speech or Local Whisper Server.`,
      'error'
    );
  }
}

async function startRecording() {
  if (state.recording) return;

  try {
    state.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
  } catch (err) {
    setDictationStatus(`Microphone access denied or unavailable: ${err.message}`, 'error');
    return;
  }

  state.recording = true;
  state.lastInterimText = '';
  state.recStartTime = Date.now();
  updateRecUI();
  state.timerInterval = setInterval(updateRecUI, 500);

  if ('wakeLock' in navigator) {
    navigator.wakeLock.request('screen').then((wl) => (state.wakeLock = wl)).catch(() => {});
  }

  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  state.audioContext = new AudioCtx();
  const source = state.audioContext.createMediaStreamSource(state.mediaStream);
  state.analyser = state.audioContext.createAnalyser();
  state.analyser.fftSize = 128;
  source.connect(state.analyser);
  drawVuMeter();

  const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : MediaRecorder.isTypeSupported('audio/mp4')
      ? 'audio/mp4'
      : '';

  state.mediaRecorder = mimeType
    ? new MediaRecorder(state.mediaStream, { mimeType })
    : new MediaRecorder(state.mediaStream);

  state.mediaRecorder.ondataavailable = async (ev) => {
    if (!ev.data || ev.data.size === 0) return;
    await saveAudioChunk({
      sessionId: state.sessionId,
      blob: ev.data,
      mimeType: ev.data.type || mimeType || 'audio/webm',
      durationMs: 10000
    });
    state.chunkCount += 1;
    $('chunkBadge').textContent = `${state.chunkCount} audio chunk(s) saved locally`;
  };

  state.mediaRecorder.onstop = async () => {
    const engine = $('captureEngine').value;
    if (engine === 'browser-whisper' || engine === 'whisper') {
      await transcribeSavedSessionAudio();
    }
  };

  state.mediaRecorder.start(10000);

  const engine = $('captureEngine').value;
  if (engine === 'browser-whisper') {
    setDictationStatus('Recording audio locally... Preloading On-Device Browser Whisper (will transcribe on Stop).', 'ok');
    getBrowserWhisperPipeline().catch(() => {});
    return;
  }

  if (engine === 'whisper') {
    setDictationStatus('Recording audio locally... Will transcribe via Local Whisper Server on Stop.', 'ok');
    return;
  }

  // Hybrid Browser SpeechRecognition mode
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    setDictationStatus(
      'This browser does not support live Web Speech API. Recording audio locally — click Stop or switch to "On-Device Browser Whisper" to transcribe!',
      'error'
    );
    return;
  }

  const rec = new SpeechRec();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = 'en-US';

  rec.onstart = () => {
    setDictationStatus('Listening live (Browser Speech + Local Audio Backup)... Speak now.', 'ok');
  };

  rec.onresult = async (event) => {
    let finalSegment = '';
    let interimSegment = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const transcriptPart = event.results[i][0].transcript;
      if (event.results[i].isFinal) {
        finalSegment += transcriptPart + ' ';
      } else {
        interimSegment += transcriptPart;
      }
    }
    state.lastInterimText = interimSegment.trim();
    if (state.lastInterimText) {
      setDictationStatus(`Hearing: "${state.lastInterimText}"`, 'ok');
    }
    if (finalSegment.trim()) {
      state.lastInterimText = '';
      await appendNormalizedTranscript(finalSegment);
      setDictationStatus('Listening live... Captured phrase.', 'ok');
    }
  };

  rec.onerror = (event) => {
    if (event.error === 'no-speech') return;
    const hint =
      event.error === 'network' || event.error === 'service-not-allowed'
        ? 'Browser speech service blocked by work firewall/browser. Switch engine to "On-Device Browser Whisper" and click "Transcribe Audio".'
        : `Speech recognition error (${event.error}). Audio is still being saved locally — you can click "Transcribe Audio" after stopping.`;
    setDictationStatus(hint, 'error');
  };

  rec.onend = () => {
    if (state.recording && state.recognition === rec) {
      try { rec.start(); } catch {}
    }
  };

  try {
    rec.start();
    state.recognition = rec;
  } catch (err) {
    setDictationStatus(`Could not start Browser Speech (${err.message}). Audio still recording locally.`, 'error');
  }
}

async function stopRecording() {
  if (!state.recording) return;
  state.recording = false;
  clearInterval(state.timerInterval);
  cancelAnimationFrame(state.vuRaf);

  if (state.recognition) {
    const rec = state.recognition;
    state.recognition = null;
    try { rec.stop(); } catch {}
    // Flush any unfinalized interim speech if user clicked Stop immediately after speaking
    if (state.lastInterimText) {
      const flushed = state.lastInterimText;
      state.lastInterimText = '';
      await appendNormalizedTranscript(flushed);
    }
  }

  if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
    try { state.mediaRecorder.stop(); } catch {}
  }
  if (state.mediaStream) {
    state.mediaStream.getTracks().forEach((t) => t.stop());
    state.mediaStream = null;
  }
  if (state.audioContext) {
    state.audioContext.close().catch(() => {});
    state.audioContext = null;
  }
  if (state.wakeLock) {
    state.wakeLock.release().catch(() => {});
    state.wakeLock = null;
  }

  updateRecUI();
  drawVuMeter();
}

function toggleRecording() {
  if (state.recording) stopRecording();
  else startRecording();
}

function renderMatchedTerms(terms) {
  const container = $('termTags');
  if (!terms || !terms.length) return;
  const existing = new Set(Array.from(container.children).map((el) => el.textContent));
  for (const t of terms) {
    if (!existing.has(t)) {
      const chip = document.createElement('span');
      chip.className = 'term-chip';
      chip.textContent = t;
      container.appendChild(chip);
    }
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderEncounter(encounter) {
  state.currentEncounter = encounter;
  $('engineBadge').textContent = `Engine: ${encounter.engineUsed}`;
  renderMatchedTerms(encounter.matchedTerms || []);

  const s = encounter.sections || {};
  const sectionOrder = [
    ['Reason for Consult', s.reasonForConsult],
    ['History of Present Illness', s.hpi],
    ['Past Medical / Surgical History', s.pmhPsh],
    ['Medications & Allergies', s.medicationsAllergies],
    ['Social & Exposure History', s.socialExposureHistory],
    ['Review of Systems', s.ros],
    ['Vitals & Respiratory / Ventilator Support', s.vitalsVentilator],
    ['Physical Examination', s.physicalExam],
    ['Diagnostics (ABG / Labs / PFTs / Imaging)', s.diagnostics],
    ['Assessment & Plan', s.assessmentPlan],
    ['Procedures', s.procedures]
  ];

  const noteHost = $('noteSections');
  noteHost.innerHTML = '';
  for (const [title, content] of sectionOrder) {
    if (!content) continue;
    const card = document.createElement('div');
    card.className = 'section-card';
    card.innerHTML = `<h3>${title}</h3><p></p>`;
    card.querySelector('p').textContent = content;
    noteHost.appendChild(card);
  }

  const wfHost = $('workflowsContainer');
  wfHost.innerHTML = '';
  for (const wf of encounter.multistepWorkflows || []) {
    const box = document.createElement('div');
    box.className = 'section-card';
    const stepsHtml = wf.steps
      .map((st) => `<li><strong>Step ${st.stepNumber}:</strong> ${escapeHtml(st.text)} ${st.conditionOrTiming ? `<em>(${escapeHtml(st.conditionOrTiming)})</em>` : ''}</li>`)
      .join('');
    box.innerHTML = `<h3>${escapeHtml(wf.title)}</h3><ol style="margin:4px 0 0 18px; padding:0; font-size:0.86rem; line-height:1.45;">${stepsHtml}</ol>`;
    wfHost.appendChild(box);
  }

  const ordHost = $('ordersContainer');
  ordHost.innerHTML = '';
  for (const ord of encounter.orders || []) {
    const card = document.createElement('div');
    card.className = `order-card ${ord.priority || 'routine'}`;
    card.innerHTML = `
      <div style="font-weight:600; font-size:0.9rem;">${escapeHtml(ord.text)}</div>
      <div class="order-meta">
        <span>Category: ${escapeHtml(ord.categoryLabel)}</span>
        <span>Priority: ${escapeHtml((ord.priority || 'routine').toUpperCase())}</span>
        ${ord.conditionOrTiming ? `<span>Timing/Condition: ${escapeHtml(ord.conditionOrTiming)}</span>` : ''}
        ${ord.dependsOn ? `<span>Depends on: ${escapeHtml(ord.dependsOn)}</span>` : ''}
      </div>`;
    ordHost.appendChild(card);
  }

  $('fhirPreview').textContent = JSON.stringify(encounter.fhirBundle || {}, null, 2);
}

async function structureConsult() {
  const transcript = $('transcriptInput').value.trim();
  if (!transcript) {
    alert('Dictate or enter clinical text first.');
    return;
  }

  const ollamaModel = $('ollamaModelSelect').value;
  let data = null;

  if (state.bridgeOnline) {
    const res = await fetch(`${state.bridgeUrl}/api/structure`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        encounterId: state.currentEncounter?.id,
        transcript,
        useOllama: Boolean(ollamaModel),
        ollamaModel
      })
    });
    if (res.ok) data = await res.json();
  }

  if (!data) {
    data = await structureAndSaveInBrowser({
      encounterId: state.currentEncounter?.id,
      transcript,
      useOllama: Boolean(ollamaModel),
      ollamaModel
    });
  }

  renderEncounter(data);
  await loadEncounters();
}

async function normalizeInputNow() {
  const box = $('transcriptInput');
  const data = await normalizeLiveSegment(box.value);
  box.value = data.normalizedText || box.value;
  renderMatchedTerms(data.matchedTerms || []);
}

async function copyText(text, label) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    $('engineBadge').textContent = `${label} copied to clipboard!`;
  } catch {
    alert('Clipboard copy blocked by browser permissions.');
  }
}

async function runAutomations() {
  if (!state.currentEncounter?.id) {
    alert('Generate a structured consult first.');
    return;
  }

  if (state.bridgeOnline) {
    const res = await fetch(`${state.bridgeUrl}/api/automations/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        encounterId: state.currentEncounter.id,
        triggerEhrPaste: false
      })
    });
    if (res.ok) {
      const data = await res.json();
      const parts = [];
      if (data.exportedFiles) parts.push('Exported FHIR R4 + EHR text + Markdown to data/exports/');
      if (data.webhookResults?.length) {
        const okCount = data.webhookResults.filter((w) => w.ok).length;
        parts.push(`Webhooks dispatched: ${okCount}/${data.webhookResults.length} succeeded`);
      }
      $('automationStatus').textContent = parts.join(' • ') || 'Automation complete.';
      return;
    }
  }

  const browserRes = await runAutomationsInBrowser(state.currentEncounter);
  const parts = [];
  if (browserRes.downloadedBrowserFiles) parts.push('Downloaded FHIR R4 (.json) & EHR Note (.txt) locally');
  if (browserRes.webhookResults?.length) {
    const okCount = browserRes.webhookResults.filter((w) => w.ok).length;
    parts.push(`Webhooks dispatched: ${okCount}/${browserRes.webhookResults.length} succeeded`);
  }
  $('automationStatus').textContent = parts.join(' • ') || 'Browser automation complete.';
}

async function triggerHotkeyBridge(action) {
  if (state.bridgeOnline) {
    await fetch(`${state.bridgeUrl}/api/hotkey/trigger`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, source: 'pwa-ui' })
    });
    return;
  }
  if (action === 'paste-orders' && state.currentEncounter?.ordersPlainText) {
    await copyText(state.currentEncounter.ordersPlainText, 'EHR Orders');
  } else if (state.currentEncounter?.ehrPlainText) {
    await copyText(state.currentEncounter.ehrPlainText, 'EHR Consult Note');
  }
}

async function loadMacros() {
  let data = null;
  if (state.bridgeOnline) {
    try {
      const res = await fetch(`${state.bridgeUrl}/api/macros`);
      if (res.ok) data = await res.json();
    } catch {}
  }
  if (!data) data = getMacrosInBrowser();

  const host = $('macrosList');
  host.innerHTML = '';
  const all = [...(data.builtIn || []), ...(data.custom || [])];
  for (const m of all) {
    const card = document.createElement('div');
    card.className = 'section-card';
    card.innerHTML = `
      <div class="panel-header">
        <h3>${escapeHtml(m.name)} (${escapeHtml(m.section)})</h3>
        <button class="small">Insert into Transcript</button>
      </div>
      <div class="hint" style="margin-bottom:6px;">Voice triggers: ${escapeHtml((m.triggers || []).join(' | '))}</div>
      <p>${escapeHtml(m.content)}</p>`;
    card.querySelector('button').onclick = () => {
      const box = $('transcriptInput');
      box.value += (box.value ? '\n' : '') + m.content;
    };
    host.appendChild(card);
  }
}

async function loadEncounters() {
  let data = null;
  if (state.bridgeOnline) {
    try {
      const res = await fetch(`${state.bridgeUrl}/api/encounters`);
      if (res.ok) data = await res.json();
    } catch {}
  }
  if (!data) data = { encounters: listEncountersInBrowser() };

  const host = $('encountersList');
  host.innerHTML = '';
  if (!data.encounters?.length) {
    host.innerHTML = '<div class="hint">No saved encounters yet.</div>';
    return;
  }
  for (const item of data.encounters) {
    const row = document.createElement('div');
    row.className = 'controls-row';
    row.style.justifyContent = 'space-between';
    row.innerHTML = `
      <span class="hint"><strong>${escapeHtml(item.title)}</strong> (${item.orderCount} orders)</span>
      <button class="small">Load</button>`;
    row.querySelector('button').onclick = async () => {
      let enc = null;
      if (state.bridgeOnline) {
        const r = await fetch(`${state.bridgeUrl}/api/encounters/${item.id}`);
        if (r.ok) enc = await r.json();
      }
      if (!enc) enc = getEncounterInBrowser(item.id);
      if (enc) {
        $('transcriptInput').value = enc.rawTranscript || '';
        renderEncounter(enc);
      }
    };
    host.appendChild(row);
  }
}

async function loadAutomations() {
  let cfg = null;
  if (state.bridgeOnline) {
    try {
      const res = await fetch(`${state.bridgeUrl}/api/automations`);
      if (res.ok) cfg = await res.json();
    } catch {}
  }
  if (!cfg) cfg = getAutomationsInBrowser();
  state.automationsConfig = cfg;

  const list = $('webhooksList');
  if (!state.automationsConfig.webhooks?.length) {
    list.textContent = 'No custom local webhooks configured (FHIR R4 + EHR export is active).';
    return;
  }
  list.innerHTML = state.automationsConfig.webhooks
    .map((w) => `• ${escapeHtml(w.name)}: ${escapeHtml(w.url)} [${w.enabled ? 'enabled' : 'disabled'}]`)
    .join('<br/>');
}

function populateOllamaModels(models) {
  const sel = $('ollamaModelSelect');
  const existing = new Set(Array.from(sel.options).map((o) => o.value));
  for (const model of models || []) {
    if (!existing.has(model)) {
      const opt = document.createElement('option');
      opt.value = model;
      opt.textContent = `Local Ollama: ${model}`;
      sel.appendChild(opt);
    }
  }
}

async function initConnectionAndHealth() {
  $('bridgeUrlInput').value = state.bridgeUrl;
  const probe = await probeBridgeServer(state.bridgeUrl);

  if (probe.available && probe.data) {
    state.bridgeOnline = true;
    const data = probe.data;
    const wPill = $('pillWhisper');
    if (data.localEngines?.whisperServer?.available) {
      wPill.className = 'pill ok';
      wPill.textContent = 'Local Whisper: Online';
    } else {
      wPill.className = 'pill warn';
      wPill.textContent = 'Local Whisper: Offline (Hybrid Active)';
    }

    const oPill = $('pillOllama');
    if (data.localEngines?.ollama?.available) {
      oPill.className = 'pill ok';
      oPill.textContent = `Local Ollama: ${data.localEngines.ollama.models.length} model(s)`;
      populateOllamaModels(data.localEngines.ollama.models);
    } else {
      oPill.className = 'pill warn';
      oPill.textContent = 'Local Ollama: Offline (NLP Active)';
    }

    $('lanUrlsBox').innerHTML =
      '<strong>Local Bridge Connected! Open on iPhone / Mac / PC:</strong><br/>' +
      (data.urls || []).map((u) => `<code>${escapeHtml(u)}</code>`).join(' • ');
    connectSseBridge();
  } else {
    state.bridgeOnline = false;
    $('pillBridge').className = 'pill ok';
    $('pillBridge').textContent = 'Standalone Web Mode (On-Device)';
    $('pillWhisper').className = 'pill warn';
    $('pillWhisper').textContent = 'Local Whisper: Optional';

    const ollamaDirect = await probeBrowserLocalOllama();
    const oPill = $('pillOllama');
    if (ollamaDirect.available) {
      oPill.className = 'pill ok';
      oPill.textContent = `Local Ollama: ${ollamaDirect.models.length} model(s)`;
      populateOllamaModels(ollamaDirect.models);
    } else {
      oPill.className = 'pill ok';
      oPill.textContent = 'Clinical NLP: Built-in Ready';
    }

    $('lanUrlsBox').innerHTML =
      '<strong>Standalone GitHub Pages / Browser Mode Active:</strong> All audio, transcripts, notes, and FHIR R4 exports stay strictly in your local browser. ' +
      'To enable OS-wide Epic/Cerner auto-paste hotkeys, run the local bridge on your PC/Mac and click <em>Reconnect Bridge</em>.';
  }
}

function connectSseBridge() {
  if (state.sseSource) {
    state.sseSource.close();
    state.sseSource = null;
  }
  const es = new EventSource(`${state.bridgeUrl}/api/events`);
  state.sseSource = es;
  es.addEventListener('connected', () => {
    $('pillBridge').className = 'pill ok';
    $('pillBridge').textContent = 'Hotkey Bridge: Connected';
  });
  es.addEventListener('hotkey', (ev) => {
    const payload = JSON.parse(ev.data || '{}');
    if (payload.action === 'toggle-dictation') {
      toggleRecording();
    } else if (payload.action === 'paste-note' && payload.ehrPlainText) {
      copyText(payload.ehrPlainText, 'EHR Consult Note');
    } else if (payload.action === 'paste-orders' && payload.ordersPlainText) {
      copyText(payload.ordersPlainText, 'EHR Orders');
    }
  });
  es.onerror = () => {
    $('pillBridge').className = 'pill warn';
    $('pillBridge').textContent = 'Hotkey Bridge: Offline';
  };
}

// Tabs
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-pane').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    $(btn.dataset.tab).classList.add('active');
  });
});

// Controls
$('btnRecord').onclick = toggleRecording;
$('btnTranscribeSaved').onclick = transcribeSavedSessionAudio;
$('btnSample').onclick = () => {
  $('transcriptInput').value = SAMPLE_INTERVIEW;
  normalizeInputNow();
  setDictationStatus('Loaded ICU COPD/Sepsis sample. Click "Structure Consult & Extract Orders".', 'ok');
};
$('btnNormalize').onclick = normalizeInputNow;
$('btnGenerate').onclick = structureConsult;
$('btnClear').onclick = async () => {
  await clearSessionAudio(state.sessionId);
  state.sessionId = `sess-${Date.now()}`;
  state.chunkCount = 0;
  state.currentEncounter = null;
  $('chunkBadge').textContent = '0 audio chunks saved locally';
  $('transcriptInput').value = '';
  $('termTags').innerHTML = '';
  setDictationStatus('Ready for new encounter.');
};

$('btnSpeakerClinician').onclick = () => {
  $('transcriptInput').value += ($('transcriptInput').value ? '\n' : '') + 'Clinician: ';
};
$('btnSpeakerPatient').onclick = () => {
  $('transcriptInput').value += ($('transcriptInput').value ? '\n' : '') + 'Patient: ';
};

$('btnDownloadAudio').onclick = async () => {
  const chunks = await getSessionAudioChunks(state.sessionId);
  if (!chunks.length) {
    alert('No audio recorded in this session yet.');
    return;
  }
  const combined = new Blob(chunks.map((c) => c.blob), { type: chunks[0].mimeType || 'audio/webm' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(combined);
  a.download = `${state.sessionId}.webm`;
  a.click();
};

$('btnCopyEhr').onclick = () => copyText(state.currentEncounter?.ehrPlainText, 'EHR Plain Text');
$('btnCopyMd').onclick = () => copyText(state.currentEncounter?.markdownNote, 'Markdown Note');
$('btnDownloadEhr').onclick = () => {
  if (!state.currentEncounter?.ehrPlainText) return;
  downloadTextFile(`${state.currentEncounter.id || 'consult'}-ehr.txt`, state.currentEncounter.ehrPlainText);
};
$('btnCopyOrders').onclick = () => copyText(state.currentEncounter?.ordersPlainText, 'Orders Text');
$('btnDownloadFhir').onclick = () => {
  if (!state.currentEncounter?.fhirBundle) return;
  downloadTextFile(
    `${state.currentEncounter.id || 'consult'}-fhir-r4.json`,
    JSON.stringify(state.currentEncounter.fhirBundle, null, 2),
    'application/json;charset=utf-8'
  );
};
$('btnTriggerPaste').onclick = () => triggerHotkeyBridge('paste-note');
$('btnTriggerPasteOrders').onclick = () => triggerHotkeyBridge('paste-orders');
$('btnRunAutomation').onclick = runAutomations;

$('btnSaveMacro').onclick = async () => {
  const name = $('macroName').value.trim();
  const triggers = $('macroTriggers').value.trim();
  const section = $('macroSection').value;
  const content = $('macroContent').value.trim();
  if (!name || !triggers || !content) return;
  if (state.bridgeOnline) {
    await fetch(`${state.bridgeUrl}/api/macros`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, triggers, section, content })
    });
  } else {
    saveCustomMacroInBrowser({ name, triggers, section, content });
  }
  $('macroName').value = '';
  $('macroTriggers').value = '';
  $('macroContent').value = '';
  await loadMacros();
};

$('btnSaveWebhook').onclick = async () => {
  const name = $('webhookName').value.trim();
  const url = $('webhookUrl').value.trim();
  if (!url) return;
  const webhooks = [...(state.automationsConfig.webhooks || []), { name: name || 'Local Webhook', url, enabled: true }];
  if (state.bridgeOnline) {
    await fetch(`${state.bridgeUrl}/api/automations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...state.automationsConfig, webhooks })
    });
  } else {
    saveAutomationsInBrowser({ ...state.automationsConfig, webhooks });
  }
  $('webhookName').value = '';
  $('webhookUrl').value = '';
  await loadAutomations();
};

$('btnSaveBridgeUrl').onclick = async () => {
  state.bridgeUrl = $('bridgeUrlInput').value.trim().replace(/\/$/, '');
  setSavedBridgeUrl(state.bridgeUrl);
  await initConnectionAndHealth();
  await loadMacros();
  await loadEncounters();
  await loadAutomations();
};

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
    e.preventDefault();
    toggleRecording();
  }
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

await initConnectionAndHealth();
await loadMacros();
await loadEncounters();
await loadAutomations();
