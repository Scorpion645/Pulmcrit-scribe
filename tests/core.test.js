import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeMedicalTerminology, getWhisperMedicalPrompt } from '../src/core/pulmCritGlossary.js';
import { applyVoiceMacros } from '../src/core/voiceMacros.js';
import { extractOrdersAndWorkflows, buildFhirR4Bundle } from '../src/core/orderAutomation.js';
import { structureConsultEncounter } from '../src/core/consultStructurer.js';

test('normalizeMedicalTerminology fixes high-risk Pulm/CC terms and units', () => {
  const raw =
    'Patient on bee pap with ef eye oh two 60 percent and peep of 10, ' +
    'tidal volume 420 ml, p h 7.28, p a c o 2 58, p a o 2 64. ' +
    'Started levo fed and zosyn plus vanc. Prior e bus and b a l, 40 pack years smoking.';

  const { normalizedText, matchedTerms } = normalizeMedicalTerminology(raw);

  assert.match(normalizedText, /BiPAP/);
  assert.match(normalizedText, /FiO2 60%/);
  assert.match(normalizedText, /PEEP 10 cmH2O/);
  assert.match(normalizedText, /VT 420 mL/);
  assert.match(normalizedText, /pH 7\.28/);
  assert.match(normalizedText, /PaCO2 58/);
  assert.match(normalizedText, /PaO2 64/);
  assert.match(normalizedText, /norepinephrine \(Levophed\)/);
  assert.match(normalizedText, /piperacillin-tazobactam \(Zosyn\)/);
  assert.match(normalizedText, /vancomycin/);
  assert.match(normalizedText, /EBUS-TBNA/);
  assert.match(normalizedText, /BAL/);
  assert.match(normalizedText, /40 pack-years/);
  assert.ok(matchedTerms.includes('BiPAP'));
  assert.ok(matchedTerms.includes('EBUS-TBNA'));
});

test('applyVoiceMacros expands built-in and custom Pulm/CC templates', () => {
  const input = 'Physical exam: insert normal respiratory exam. Plan: insert custom weaning note.';
  const custom = [
    {
      id: 'custom-1',
      name: 'Custom Weaning',
      triggers: ['insert custom weaning note'],
      section: 'assessmentPlan',
      content: 'Attempt SBT at 06:00 if FiO2 <= 40%.'
    }
  ];

  const { text, appliedMacros } = applyVoiceMacros(input, custom);
  assert.match(text, /Breath sounds clear to auscultation bilaterally/);
  assert.match(text, /Attempt SBT at 06:00/);
  assert.equal(appliedMacros.length, 2);
});

test('extractOrdersAndWorkflows parses multistep conditional clinical sequences and FHIR R4', () => {
  const text =
    'Order STAT ABG, then if pH < 7.25 initiate BiPAP, then repeat ABG in 45 minutes. ' +
    'Order blood cultures x2 and start cefepime 2 g IV q8h. Consult thoracic surgery for persistent air leak.';

  const { orders, multistepWorkflows } = extractOrdersAndWorkflows(text);

  assert.ok(orders.length >= 5);
  assert.equal(multistepWorkflows.length, 1);
  assert.equal(multistepWorkflows[0].steps.length, 3);
  assert.equal(orders[0].priority, 'stat');
  assert.equal(orders[1].dependsOn, 'Step 1');

  const fhir = buildFhirR4Bundle({
    ehrPlainText: 'Consult Note Text',
    orders
  });

  assert.equal(fhir.resourceType, 'Bundle');
  assert.ok(fhir.entry.some((e) => e.resource.resourceType === 'DocumentReference'));
  assert.ok(fhir.entry.some((e) => e.resource.resourceType === 'ServiceRequest'));
  assert.ok(fhir.entry.some((e) => e.resource.resourceType === 'MedicationRequest'));
});

test('structureConsultEncounter computes P/F ratio and builds full consult note', async () => {
  const transcript = `
    Consult for severe ARDS evaluation.
    Patient: I started getting short of breath 4 days ago after a viral illness.
    Clinician: History of asthma, 10 pack years smoking.
    Vital signs: SpO2 89% on PRVC VT 420 ml, PEEP 12, FiO2 60%.
    ABG shows pH 7.31, PaCO2 49, PaO2 72.
    insert normal respiratory exam
    Order CTPA STAT and start dexamethasone 6 mg IV daily.
  `;

  const result = await structureConsultEncounter({ rawTranscript: transcript });

  assert.equal(result.metrics.abg.pH, 7.31);
  assert.equal(result.metrics.ventilator.mode, 'PRVC');
  assert.equal(result.metrics.pfRatio, 120); // 72 / 0.60 = 120
  assert.match(result.ehrPlainText, /PULMONARY & CRITICAL CARE CONSULTATION NOTE/);
  assert.match(result.ehrPlainText, /P\/F ratio 120/);
  assert.ok(result.orders.length >= 2);
  assert.ok(getWhisperMedicalPrompt().includes('PEEP'));
});
