/**
 * Multistep Order Extractor, HL7 FHIR R4 Bundle Builder, and Local Automation Engine.
 * Isomorphic ES module: runs identically in Node.js and modern browsers (GitHub Pages).
 */

function randomShortId() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID().slice(0, 8);
  }
  return Math.random().toString(16).slice(2, 10);
}

function utf8ToBase64(str) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(str, 'utf8').toString('base64');
  }
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

const ORDER_CATEGORIES = [
  {
    category: 'respiratory_vent',
    label: 'Respiratory & Ventilator',
    patterns: [
      /\b(?:set|change|increase|decrease|titrate|wean|start|initiate|continue|place\s+on)\s+(?:the\s+)?(?:vent(?:ilator)?|peep|fio2|vt|tidal\s+volume|rr|respiratory\s+rate|bipap|cpap|hfnc|prvc|ac\/vc|aprv|sbt|high\s+flow|oxygen|nc)\b/i,
      /\b(?:perform|do|run|obtain)\s+(?:an?\s+)?(?:sbt|spontaneous\s+breathing\s+trial|cuff\s+leak)\b/i,
      /\bextubate\b|\bintubate\b/i
    ]
  },
  {
    category: 'labs',
    label: 'Laboratory & Microbiology',
    patterns: [
      /\b(?:order|check|obtain|draw|send|repeat|stat)\s+(?:an?\s+)?(?:abg|vbg|cbc|cmp|bmp|lactate|procalcitonin|bnp|nt-probnp|troponin|d-dimer|blood\s+cultures?|sputum\s+culture|respiratory\s+(?:viral\s+)?panel|biofire|legionella|strep\s+pneumo|autoimmune|ana|anca|anti-gbm|alpha-1|ige|aspergillus|galactomannan|beta-d-glucan|pleural\s+fluid|light'?s\s+criteria)\b/i,
      /\b(?:abg|vbg|lactate|procalcitonin)\s+(?:stat|now|in\s+\d+\s*(?:min|minutes|hr|hours))\b/i
    ]
  },
  {
    category: 'imaging',
    label: 'Imaging & Diagnostics',
    patterns: [
      /\b(?:order|obtain|get|schedule|repeat|stat)\s+(?:a|an|portable)?\s*(?:cxr|chest\s+x-?ray|ct\s+chest|ctpa|hrct|v\/q\s+scan|tte|echo(?:cardiogram)?|lung\s+ultrasound|pleural\s+ultrasound|ultrasound|pfts?|pulmonary\s+function|6mwt|psg|sleep\s+study)\b/i
    ]
  },
  {
    category: 'medications',
    label: 'Medications & Infusions',
    patterns: [
      /\b(?:start|initiate|order|administer|give|continue|increase|decrease|titrate|hold|discontinue|stop|switch\s+to)\s+(?:iv\s+|po\s+|inhaled\s+|nebulized\s+)?(?:norepinephrine|levophed|vasopressin|epinephrine|phenylephrine|dobutamine|milrinone|dexmedetomidine|precedex|propofol|midazolam|fentanyl|cisatracurium|piperacillin-tazobactam|zosyn|cefepime|meropenem|vancomycin|linezolid|ceftriaxone|azithromycin|levofloxacin|doxycycline|voriconazole|micafungin|methylprednisolone|solu-medrol|prednisone|dexamethasone|albuterol|duoneb|tiotropium|budesonide|furosemide|lasix|heparin|enoxaparin|apixaban|alteplase|nintedanib|pirfenidone|broad-spectrum\s+antibiotics?|empiric\s+antibiotics?|steroids?)\b/i
    ]
  },
  {
    category: 'procedures',
    label: 'Procedures',
    patterns: [
      /\b(?:perform|schedule|prepare\s+for|consent\s+for|order)\s+(?:a|an)?\s*(?:thoracentesis|bronchoscopy|bal|ebus-tbna|tube\s+thoracostomy|chest\s+tube|pigtail\s+catheter|intubation|central\s+line|arterial\s+line|a-line|rhc|right\s+heart\s+catheterization|tracheostomy|pleurodesis)\b/i
    ]
  },
  {
    category: 'consults_followup',
    label: 'Consults & Follow-up',
    patterns: [
      /\b(?:consult|page|refer\s+to|follow\s+up\s+with)\s+(?:thoracic\s+surgery|interventional\s+pulmonology|infectious\s+disease|id\b|cardiology|pulmonary\s+hypertension|nephrology|palliative\s+care|rheumatology|respiratory\s+therapy|pulmonary\s+rehab|sleep\s+medicine)\b/i
    ]
  }
];

function detectPriority(sentence) {
  if (/\b(?:stat|emergent|immediately|now|code|crash)\b/i.test(sentence)) return 'stat';
  if (/\b(?:urgent|today|within\s+\d+\s*(?:min|hr|hour)|asap)\b/i.test(sentence)) return 'urgent';
  return 'routine';
}

function detectTimingOrCondition(sentence) {
  const condMatch = sentence.match(/\b(if\s+[^,;.]+|when\s+[^,;.]+|in\s+\d+\s*(?:min(?:utes?)?|hr|hours?|days?)|q\d+h|daily|bid|tid|prn)\b/i);
  return condMatch ? condMatch[1].trim() : null;
}

/**
 * Splits a sentence containing multistep sequence markers ("then", "followed by", "after which", ";")
 * into linked sequential step entries, plus splits parallel "and <action verb>" clauses into independent orders.
 */
function splitMultiStepClause(sentence) {
  const sequentialParts = sentence
    .split(/\s*(?:,\s*then\s+|\bthen\b|\bfollowed\s+by\b|\bafter\s+which\b|;\s*)\s*/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 3);

  const isSequential = sequentialParts.length > 1;
  const actionSplitRegex =
    /\s+(?:and|&)\s+(?=(?:order|start|initiate|obtain|check|draw|send|repeat|set|titrate|wean|increase|decrease|give|administer|schedule|consult|perform|hold|discontinue|stop|continue|place|prepare|consent)\b)/i;

  const expanded = [];
  for (let seqIdx = 0; seqIdx < sequentialParts.length; seqIdx++) {
    const subParts = sequentialParts[seqIdx]
      .split(actionSplitRegex)
      .map((s) => s.trim())
      .filter((s) => s.length > 3);
    for (const part of subParts) {
      expanded.push({
        text: part,
        seqIndex: seqIdx,
        isSequential
      });
    }
  }
  return expanded;
}

/**
 * Extracts flat orders and grouped multistep clinical order workflows from clinical text.
 * @param {string} text
 * @returns {{ orders: Array, multistepWorkflows: Array }}
 */
export function extractOrdersAndWorkflows(text) {
  if (!text || typeof text !== 'string') {
    return { orders: [], multistepWorkflows: [] };
  }

  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const orders = [];
  const multistepWorkflows = [];
  const seen = new Set();

  for (const sentence of sentences) {
    // Check whether sentence contains explicit order/action intent or matches clinical order patterns
    const hasActionVerb = /\b(?:order|start|initiate|obtain|check|draw|send|repeat|set|titrate|wean|increase|decrease|give|administer|schedule|consult|perform|hold|discontinue|stop|continue|place|prepare|consent|if\s+.+\s+(?:start|obtain|intubate|increase|switch|consult))\b/i.test(sentence);
    if (!hasActionVerb) continue;

    const subSteps = splitMultiStepClause(sentence);
    const workflowSteps = [];

    for (const sub of subSteps) {
      const clause = sub.text;
      let matchedCat = null;
      for (const cat of ORDER_CATEGORIES) {
        if (cat.patterns.some((re) => re.test(clause))) {
          matchedCat = cat;
          break;
        }
      }

      // If part of a multistep chain where another step matched, still preserve conditional step
      if (!matchedCat && sub.isSequential && /\b(?:if|repeat|reassess|de-escalate|wean|intubate|transfer|page)\b/i.test(clause)) {
        matchedCat = { category: 'clinical_decision', label: 'Conditional / Escalation Step' };
      }

      if (!matchedCat) continue;

      const key = `${matchedCat.category}:${clause.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const orderItem = {
        id: `ord-${orders.length + 1}`,
        category: matchedCat.category,
        categoryLabel: matchedCat.label,
        text: clause.replace(/\.$/, ''),
        priority: detectPriority(clause),
        conditionOrTiming: detectTimingOrCondition(clause),
        stepNumber: sub.isSequential ? sub.seqIndex + 1 : 1,
        dependsOn: sub.isSequential && sub.seqIndex > 0 ? `Step ${sub.seqIndex}` : null,
        status: 'pending_review'
      };

      orders.push(orderItem);
      if (sub.isSequential) {
        workflowSteps.push(orderItem);
      }
    }

    if (workflowSteps.length > 1) {
      multistepWorkflows.push({
        id: `wf-${multistepWorkflows.length + 1}`,
        title: `${workflowSteps[0].categoryLabel} Sequence (${workflowSteps.length} steps)`,
        sourceSentence: sentence,
        steps: workflowSteps
      });
    }
  }

  return { orders, multistepWorkflows };
}

/**
 * Generates an HL7 FHIR R4 Bundle containing a DocumentReference (Consult Note)
 * plus ServiceRequest and MedicationRequest resources for extracted orders.
 */
export function buildFhirR4Bundle(consultResult) {
  const timestamp = new Date().toISOString();
  const patientRef = 'Patient/local-consult-patient';
  const encounterId = `enc-${randomShortId()}`;

  const entries = [
    {
      fullUrl: `urn:uuid:${encounterId}`,
      resource: {
        resourceType: 'Encounter',
        id: encounterId,
        status: 'in-progress',
        class: {
          system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode',
          code: 'IMP',
          display: 'inpatient encounter'
        },
        serviceType: {
          coding: [
            {
              system: 'http://snomed.info/sct',
              code: '408448007',
              display: 'Pulmonary medicine / Critical care consult'
            }
          ]
        },
        subject: { reference: patientRef },
        period: { start: timestamp }
      }
    },
    {
      fullUrl: `urn:uuid:note-${randomShortId()}`,
      resource: {
        resourceType: 'DocumentReference',
        status: 'current',
        type: {
          coding: [
            {
              system: 'http://loinc.org',
              code: '11488-4',
              display: 'Consult note'
            }
          ]
        },
        subject: { reference: patientRef },
        date: timestamp,
        context: {
          encounter: [{ reference: `urn:uuid:${encounterId}` }]
        },
        content: [
          {
            attachment: {
              contentType: 'text/plain',
              data: utf8ToBase64(consultResult.ehrPlainText || ''),
              title: 'Pulmonary & Critical Care Consult Note'
            }
          }
        ]
      }
    }
  ];

  for (const order of consultResult.orders || []) {
    const isMed = order.category === 'medications';
    const resourceId = order.id || randomShortId();
    entries.push({
      fullUrl: `urn:uuid:${resourceId}`,
      resource: isMed
        ? {
            resourceType: 'MedicationRequest',
            id: resourceId,
            status: 'draft',
            intent: 'order',
            priority: order.priority || 'routine',
            medicationCodeableConcept: { text: order.text },
            subject: { reference: patientRef },
            encounter: { reference: `urn:uuid:${encounterId}` },
            authoredOn: timestamp,
            note: order.conditionOrTiming ? [{ text: `Timing/Condition: ${order.conditionOrTiming}` }] : undefined
          }
        : {
            resourceType: 'ServiceRequest',
            id: resourceId,
            status: 'draft',
            intent: 'order',
            category: [{ text: order.categoryLabel }],
            priority: order.priority || 'routine',
            code: { text: order.text },
            subject: { reference: patientRef },
            encounter: { reference: `urn:uuid:${encounterId}` },
            authoredOn: timestamp,
            note: [
              ...(order.dependsOn ? [{ text: `Depends on ${order.dependsOn}` }] : []),
              ...(order.conditionOrTiming ? [{ text: `Timing/Condition: ${order.conditionOrTiming}` }] : [])
            ]
          }
    });
  }

  return {
    resourceType: 'Bundle',
    id: `pulmcrit-${crypto.randomUUID().slice(0, 8)}`,
    type: 'collection',
    timestamp,
    entry: entries
  };
}

/**
 * Formats extracted orders as clean, EHR-ready plain text for hotkey auto-paste.
 */
export function formatOrdersPlainText(orders = [], multistepWorkflows = []) {
  if (!orders.length) return 'No discrete orders extracted.';

  const lines = ['=== PULMONARY & CRITICAL CARE ORDERS ==='];
  const byCategory = new Map();
  for (const ord of orders) {
    if (!byCategory.has(ord.categoryLabel)) byCategory.set(ord.categoryLabel, []);
    byCategory.get(ord.categoryLabel).push(ord);
  }

  for (const [label, items] of byCategory.entries()) {
    lines.push(`\n[${label}]`);
    for (const item of items) {
      const prio = item.priority !== 'routine' ? `[${item.priority.toUpperCase()}] ` : '';
      const cond = item.conditionOrTiming ? ` (${item.conditionOrTiming})` : '';
      const dep = item.dependsOn ? ` -> after ${item.dependsOn}` : '';
      lines.push(`- ${prio}${item.text}${cond}${dep}`);
    }
  }

  if (multistepWorkflows.length) {
    lines.push('\n[Multistep Conditional Sequences]');
    for (const wf of multistepWorkflows) {
      lines.push(`* ${wf.title}:`);
      for (const step of wf.steps) {
        lines.push(`  ${step.stepNumber}. ${step.text}`);
      }
    }
  }

  return lines.join('\n');
}
