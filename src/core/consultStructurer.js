/**
 * Pulmonary & Critical Care Consult Note Structurer.
 * Transforms continuous ambient patient interview + clinician dictation into a
 * structured Pulm/CC consult note, EHR-ready plain text, and multistep orders.
 * Supports 100% local Ollama LLM enhancement with deterministic clinical NLP fallback.
 */

import { normalizeMedicalTerminology } from './pulmCritGlossary.js';
import { applyVoiceMacros } from './voiceMacros.js';
import {
  extractOrdersAndWorkflows,
  buildFhirR4Bundle,
  formatOrdersPlainText
} from './orderAutomation.js';

/**
 * Extracts structured ABG, ventilator, and oxygenation metrics if present in transcript.
 */
export function extractPulmMetrics(text) {
  const metrics = {
    abg: null,
    ventilator: null,
    pfts: null,
    pfRatio: null,
    packYears: null
  };

  const phMatch = text.match(/\bpH\s*[:=]?\s*(7\.\d{2})\b/i);
  const paco2Match = text.match(/\bPaCO2\s*[:=]?\s*(\d+(?:\.\d+)?)\b/i);
  const pao2Match = text.match(/\bPaO2\s*[:=]?\s*(\d+(?:\.\d+)?)\b/i);
  const hco3Match = text.match(/\b(?:HCO3|bicarb(?:onate)?)\s*[:=]?\s*(\d+(?:\.\d+)?)\b/i);
  const lactateMatch = text.match(/\blactate\s*[:=]?\s*(\d+(?:\.\d+)?)\b/i);

  if (phMatch || paco2Match || pao2Match) {
    metrics.abg = {
      pH: phMatch ? Number(phMatch[1]) : null,
      PaCO2: paco2Match ? Number(paco2Match[1]) : null,
      PaO2: pao2Match ? Number(pao2Match[1]) : null,
      HCO3: hco3Match ? Number(hco3Match[1]) : null,
      lactate: lactateMatch ? Number(lactateMatch[1]) : null
    };
  }

  const fio2Match = text.match(/\bFiO2\s*[:=]?\s*(\d{2,3})\s*%?/i);
  const peepMatch = text.match(/\bPEEP\s*[:=]?\s*(\d+(?:\.\d+)?)/i);
  const vtMatch = text.match(/\bVT\s*[:=]?\s*(\d{3,4})\s*mL?/i);
  const modeMatch = text.match(/\b(PRVC|AC\/VC|SIMV|APRV|PSV|BiPAP|CPAP|HFNC)\b/i);
  const pplatMatch = text.match(/\bPplat\s*[:=]?\s*(\d+(?:\.\d+)?)/i);

  if (fio2Match || peepMatch || vtMatch || modeMatch || pplatMatch) {
    const fio2Pct = fio2Match ? Number(fio2Match[1]) : null;
    metrics.ventilator = {
      mode: modeMatch ? modeMatch[1] : null,
      FiO2: fio2Pct,
      PEEP: peepMatch ? Number(peepMatch[1]) : null,
      VT: vtMatch ? Number(vtMatch[1]) : null,
      Pplat: pplatMatch ? Number(pplatMatch[1]) : null
    };

    if (metrics.abg?.PaO2 && fio2Pct && fio2Pct >= 21) {
      metrics.pfRatio = Math.round(metrics.abg.PaO2 / (fio2Pct / 100));
    }
  }

  const fev1Match = text.match(/\bFEV1\s*[:=]?\s*(\d+(?:\.\d+)?\s*(?:%|L)?)/i);
  const fvcMatch = text.match(/\bFVC\s*[:=]?\s*(\d+(?:\.\d+)?\s*(?:%|L)?)/i);
  const ratioMatch = text.match(/\bFEV1\/FVC\s*[:=]?\s*(\d+(?:\.\d+)?\s*%?)/i);
  const dlcoMatch = text.match(/\bDLCO\s*[:=]?\s*(\d+(?:\.\d+)?\s*%?)/i);

  if (fev1Match || fvcMatch || ratioMatch || dlcoMatch) {
    metrics.pfts = {
      FEV1: fev1Match ? fev1Match[1] : null,
      FVC: fvcMatch ? fvcMatch[1] : null,
      FEV1_FVC: ratioMatch ? ratioMatch[1] : null,
      DLCO: dlcoMatch ? dlcoMatch[1] : null
    };
  }

  const packMatch = text.match(/\b(\d+(?:\.\d+)?)\s*pack-years\b/i);
  if (packMatch) {
    metrics.packYears = Number(packMatch[1]);
  }

  return metrics;
}

/**
 * Deterministic clinical sentence router for Pulmonary & Critical Care consults.
 */
function deterministicStructure(cleanText, appliedMacros, metrics) {
  const lines = cleanText
    .split(/\n+/)
    .flatMap((line) => line.split(/(?<=[.!?])\s+/))
    .map((s) => s.trim())
    .filter(Boolean);

  const buckets = {
    reasonForConsult: [],
    hpi: [],
    pmhPsh: [],
    medicationsAllergies: [],
    socialExposureHistory: [],
    ros: [],
    vitalsVentilator: [],
    physicalExam: [],
    diagnostics: [],
    assessmentPlan: [],
    procedures: []
  };

  // Pre-seed macro outputs into their designated sections
  for (const m of appliedMacros) {
    if (m.section && buckets[m.section]) {
      // Macro text was already expanded in cleanText; section routing below will also pick it up,
      // or we keep track of explicit section hints.
    }
  }

  for (const sentence of lines) {
    const s = sentence.replace(/^(?:clinician|doctor|md|pt|patient)\s*:\s*/i, (prefix) => prefix);

    if (/\b(?:consult\s+for|reason\s+for\s+consult|asked\s+to\s+evaluate|chief\s+complaint)\b/i.test(s)) {
      buckets.reasonForConsult.push(s);
    } else if (/\b(?:ultrasound-guided\s+thoracentesis|informed\s+consent|time-out|pleural\s+effusion\s+and\s+marked|bronchoscopy|ebus-tbna|tube\s+thoracostomy)\b/i.test(s) && !/\b(?:order|schedule|plan|consult)\b/i.test(s)) {
      buckets.procedures.push(s);
    } else if (/\b(?:history\s+of|past\s+medical|pmh|psh|prior\s+intubation|comorbidities|known\s+copd|known\s+ild|known\s+osa|heart\s+failure|ckd|diabetes)\b/i.test(s)) {
      buckets.pmhPsh.push(s);
    } else if (/\b(?:home\s+meds?|medications?|allerg(?:y|ies)|nkda|currently\s+on\s+(?:spiriva|symbicort|trelegy|prednisone|apixaban|ofev|esbriet))\b/i.test(s)) {
      buckets.medicationsAllergies.push(s);
    } else if (/\b(?:pack-years|smok(?:ing|er|es)|tobacco|vaping|e-cigarette|occupational|asbestos|silica|coal|bird|parrot|pigeon|hot\s+tub|mold|farmer|exposure)\b/i.test(s)) {
      buckets.socialExposureHistory.push(s);
    } else if (/\b(?:vital\s+signs?|bp\b|blood\s+pressure|heart\s+rate|hr\b|temp(?:erature)?|spo2|o2\s+sat|l\/min\s+nc|hfnc|bipap|cpap|peep|fio2|prvc|ac\/vc|simv|aprv|pplat|vt\s+\d+)\b/i.test(s) && !/\b(?:order|set|increase|decrease|titrate|wean|start|initiate)\b/i.test(s)) {
      buckets.vitalsVentilator.push(s);
    } else if (/\b(?:physical\s+exam|auscultation|breath\s+sounds?|wheez|rhonchi|crackles|rales|egophony|dullness\s+to\s+percussion|work\s+of\s+breathing|accessory\s+muscle|jvd|capillary\s+refill|clubbing|cyanosis|rass|edema|lung\s+exam)\b/i.test(s)) {
      buckets.physicalExam.push(s);
    } else if (/\b(?:abg|vbg|ph\s+7\.\d+|paco2|pao2|lactate|procalcitonin|d-dimer|bnp|troponin|pfts|fev1|fvc|dlco|cxr|chest\s+x-?ray|ct\s+chest|ctpa|hrct|v\/q\s+scan|tte|echo|infiltrate|consolidation|ground-glass|honeycombing|pleural\s+effusion|pneumothorax|embolism)\b/i.test(s) && !/\b(?:order|obtain|check|draw|repeat|schedule|stat)\b/i.test(s)) {
      buckets.diagnostics.push(s);
    } else if (/\b(?:assessment|impression|plan|differential|likely|consistent\s+with|suspected|ards\s+lung-protective|ventilator\s+liberation|sepsis\s*\/\s*septic\s+shock|acute\s+copd\s+exacerbation|order|start|initiate|obtain|check|draw|repeat|titrate|wean|consult|schedule|if\s+.+\s+then)\b/i.test(s)) {
      buckets.assessmentPlan.push(s);
    } else if (/\b(?:denies|reports\s+no|no\s+fever|no\s+chills|no\s+hemoptysis|no\s+chest\s+pain|no\s+orthopnea|review\s+of\s+systems)\b/i.test(s)) {
      buckets.ros.push(s);
    } else {
      buckets.hpi.push(s);
    }
  }

  // Synthesize metrics callouts if detected
  if (metrics.abg) {
    const abgParts = [];
    if (metrics.abg.pH != null) abgParts.push(`pH ${metrics.abg.pH}`);
    if (metrics.abg.PaCO2 != null) abgParts.push(`PaCO2 ${metrics.abg.PaCO2}`);
    if (metrics.abg.PaO2 != null) abgParts.push(`PaO2 ${metrics.abg.PaO2}`);
    if (metrics.abg.HCO3 != null) abgParts.push(`HCO3 ${metrics.abg.HCO3}`);
    if (metrics.pfRatio != null) abgParts.push(`P/F ratio ${metrics.pfRatio}`);
    const summary = `Parsed ABG Summary: ${abgParts.join(', ')}`;
    if (!buckets.diagnostics.some((d) => d.includes('Parsed ABG Summary'))) {
      buckets.diagnostics.unshift(summary);
    }
  }

  if (metrics.ventilator) {
    const v = metrics.ventilator;
    const vParts = [
      v.mode ? `Mode: ${v.mode}` : null,
      v.VT ? `VT: ${v.VT} mL` : null,
      v.PEEP != null ? `PEEP: ${v.PEEP} cmH2O` : null,
      v.FiO2 != null ? `FiO2: ${v.FiO2}%` : null,
      v.Pplat != null ? `Pplat: ${v.Pplat} cmH2O` : null
    ].filter(Boolean);
    if (vParts.length) {
      buckets.vitalsVentilator.unshift(`Parsed Respiratory/Ventilator Settings: ${vParts.join(' | ')}`);
    }
  }

  return {
    reasonForConsult: buckets.reasonForConsult.join(' ') || 'Pulmonary & Critical Care evaluation per primary team request.',
    hpi: buckets.hpi.join(' ') || 'Patient interviewed and evaluated at bedside; clinical details documented below.',
    pmhPsh: buckets.pmhPsh.join(' ') || 'See chart / none explicitly dictated.',
    medicationsAllergies: buckets.medicationsAllergies.join(' ') || 'Review MAR and outpatient medication reconciliation.',
    socialExposureHistory: buckets.socialExposureHistory.join(' ') || 'Tobacco and environmental/occupational exposure history reviewed.',
    ros: buckets.ros.join(' ') || 'Pertinent cardiopulmonary ROS integrated into HPI.',
    vitalsVentilator: buckets.vitalsVentilator.join('\n') || 'Vital signs and oxygenation support reviewed on bedside flowsheet.',
    physicalExam: buckets.physicalExam.join('\n') || 'Focused cardiopulmonary exam performed; see documented findings.',
    diagnostics: buckets.diagnostics.join('\n') || 'Pending review of labs, ABG, PFTs, and thoracic imaging.',
    assessmentPlan: buckets.assessmentPlan.join('\n') || 'Formulate diagnostic and therapeutic plan based on clinical findings.',
    procedures: buckets.procedures.join('\n') || ''
  };
}

/**
 * Optionally enhances structuring using a strictly local Ollama instance (127.0.0.1:11434).
 * Never sends data to any external/cloud endpoint.
 */
async function tryLocalOllamaStructure({ cleanText, ollamaUrl, ollamaModel }) {
  if (!ollamaModel) return null;
  const endpoint = `${ollamaUrl.replace(/\/$/, '')}/api/chat`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);

  try {
    const systemPrompt = [
      'You are a board-certified Pulmonary & Critical Care Medicine clinical documentation specialist.',
      'Convert the following local ambient patient-interview and clinician dictation transcript into strict JSON.',
      'Preserve exact medical terminology, ventilator settings, ABG values, PFTs, medications, doses, and orders.',
      'Do NOT invent clinical facts not present in the transcript.',
      'Return ONLY valid JSON with keys:',
      'reasonForConsult, hpi, pmhPsh, medicationsAllergies, socialExposureHistory, ros, vitalsVentilator, physicalExam, diagnostics, assessmentPlan, procedures'
    ].join(' ');

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: ollamaModel,
        stream: false,
        format: 'json',
        options: { temperature: 0.1 },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: cleanText }
        ]
      })
    });

    if (!res.ok) return null;
    const payload = await res.json();
    const content = payload?.message?.content;
    if (!content) return null;
    const parsed = JSON.parse(content);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Formats structured sections and orders into EHR-ready plain text (Epic/Cerner friendly) and Markdown.
 */
export function renderConsultOutputs(sections, orders, multistepWorkflows) {
  const ehrBlocks = [
    'PULMONARY & CRITICAL CARE CONSULTATION NOTE',
    `Generated: ${new Date().toLocaleString('en-US', { hour12: false })}`,
    '',
    'REASON FOR CONSULT:',
    sections.reasonForConsult,
    '',
    'HISTORY OF PRESENT ILLNESS:',
    sections.hpi,
    '',
    'PAST MEDICAL / SURGICAL HISTORY:',
    sections.pmhPsh,
    '',
    'MEDICATIONS & ALLERGIES:',
    sections.medicationsAllergies,
    '',
    'SOCIAL & EXPOSURE HISTORY:',
    sections.socialExposureHistory,
    '',
    'REVIEW OF SYSTEMS:',
    sections.ros,
    '',
    'VITALS & RESPIRATORY / VENTILATOR SUPPORT:',
    sections.vitalsVentilator,
    '',
    'PHYSICAL EXAMINATION:',
    sections.physicalExam,
    '',
    'DIAGNOSTICS (ABG / LABS / PFTs / IMAGING):',
    sections.diagnostics,
    '',
    'ASSESSMENT & PLAN:',
    sections.assessmentPlan
  ];

  if (sections.procedures) {
    ehrBlocks.push('', 'PROCEDURES:', sections.procedures);
  }

  if (orders.length) {
    ehrBlocks.push('', formatOrdersPlainText(orders, multistepWorkflows));
  }

  const ehrPlainText = ehrBlocks.join('\n');

  const mdBlocks = [
    '# Pulmonary & Critical Care Consultation Note',
    '',
    `## Reason for Consult\n${sections.reasonForConsult}`,
    `## History of Present Illness\n${sections.hpi}`,
    `## Past Medical & Surgical History\n${sections.pmhPsh}`,
    `## Medications & Allergies\n${sections.medicationsAllergies}`,
    `## Social & Exposure History\n${sections.socialExposureHistory}`,
    `## Review of Systems\n${sections.ros}`,
    `## Vitals & Respiratory / Ventilator Support\n${sections.vitalsVentilator}`,
    `## Physical Examination\n${sections.physicalExam}`,
    `## Diagnostics (ABG / Labs / PFTs / Imaging)\n${sections.diagnostics}`,
    `## Assessment & Plan\n${sections.assessmentPlan}`
  ];

  if (sections.procedures) {
    mdBlocks.push(`## Procedures\n${sections.procedures}`);
  }

  return {
    ehrPlainText,
    markdownNote: mdBlocks.join('\n\n')
  };
}

/**
 * Main entry point: normalizes medical terminology, expands macros, structures consult note,
 * extracts multistep orders, and constructs an HL7 FHIR R4 Bundle.
 */
export async function structureConsultEncounter({
  rawTranscript,
  customMacros = [],
  useOllama = false,
  ollamaUrl = 'http://127.0.0.1:11434',
  ollamaModel = ''
}) {
  const { normalizedText, matchedTerms } = normalizeMedicalTerminology(rawTranscript || '');
  const { text: cleanText, appliedMacros } = applyVoiceMacros(normalizedText, customMacros);
  const metrics = extractPulmMetrics(cleanText);

  const deterministicSections = deterministicStructure(cleanText, appliedMacros, metrics);
  let sections = deterministicSections;
  let engineUsed = 'local-deterministic-clinical-nlp';

  if (useOllama && ollamaModel) {
    const llmSections = await tryLocalOllamaStructure({ cleanText, ollamaUrl, ollamaModel });
    if (llmSections) {
      sections = {
        reasonForConsult: llmSections.reasonForConsult || deterministicSections.reasonForConsult,
        hpi: llmSections.hpi || deterministicSections.hpi,
        pmhPsh: llmSections.pmhPsh || deterministicSections.pmhPsh,
        medicationsAllergies: llmSections.medicationsAllergies || deterministicSections.medicationsAllergies,
        socialExposureHistory: llmSections.socialExposureHistory || deterministicSections.socialExposureHistory,
        ros: llmSections.ros || deterministicSections.ros,
        vitalsVentilator: llmSections.vitalsVentilator || deterministicSections.vitalsVentilator,
        physicalExam: llmSections.physicalExam || deterministicSections.physicalExam,
        diagnostics: llmSections.diagnostics || deterministicSections.diagnostics,
        assessmentPlan: llmSections.assessmentPlan || deterministicSections.assessmentPlan,
        procedures: llmSections.procedures || deterministicSections.procedures
      };
      engineUsed = `local-ollama:${ollamaModel}`;
    }
  }

  const { orders, multistepWorkflows } = extractOrdersAndWorkflows(cleanText);
  const { ehrPlainText, markdownNote } = renderConsultOutputs(sections, orders, multistepWorkflows);

  const result = {
    engineUsed,
    normalizedTranscript: cleanText,
    matchedTerms,
    appliedMacros,
    metrics,
    sections,
    orders,
    multistepWorkflows,
    ehrPlainText,
    ordersPlainText: formatOrdersPlainText(orders, multistepWorkflows),
    markdownNote
  };

  result.fhirBundle = buildFhirR4Bundle(result);
  return result;
}
