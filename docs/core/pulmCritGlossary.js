/**
 * Pulmonary & Critical Care Medical Terminology & Phonetic Normalization Engine.
 * Runs 100% locally/offline to eliminate ASR errors on high-risk Pulm/CC terms,
 * ventilators, ABGs, PFTs, hemodynamics, antimicrobials, and vasopressors.
 */

export const PULM_CRIT_VOCABULARY = [
  'ARDS', 'PEEP', 'FiO2', 'PaO2', 'PaCO2', 'SpO2', 'SaO2', 'SvO2', 'ScvO2',
  'PaO2/FiO2', 'P/F ratio', 'PRVC', 'AC/VC', 'SIMV', 'APRV', 'PSV', 'BiPAP',
  'CPAP', 'HFNC', 'NIPPV', 'SBT', 'RSBI', 'VT', 'IBW', 'PBW', 'Pplat', 'PIP',
  'driving pressure', 'COPD', 'GOLD', 'IPF', 'ILD', 'NSIP', 'UIP', 'COP',
  'HP', 'CTD-ILD', 'LAM', 'PLCH', 'BAL', 'EBUS-TBNA', 'TBNA', 'cryobiopsy',
  'PFTs', 'FEV1', 'FVC', 'FEV1/FVC', 'TLC', 'RV', 'FRC', 'DLCO', 'KCO',
  '6MWT', 'mMRC', 'CAT', 'BODE', 'CURB-65', 'PSI', 'SOFA', 'qSOFA', 'APACHE II',
  'PESI', 'sPESI', 'Wells', 'OSA', 'OHS', 'CSA', 'AHI', 'RDI', 'ODI', 'PSG',
  'PAH', 'CTEPH', 'mPAP', 'PCWP', 'PVR', 'RHC', 'V/Q scan', 'CTPA', 'HRCT',
  'TTE', 'TEE', 'VV-ECMO', 'VA-ECMO', 'CVP', 'MAP', 'CRRT', 'CVVH', 'iNO',
  'epoprostenol', 'norepinephrine', 'Levophed', 'vasopressin', 'epinephrine',
  'phenylephrine', 'dobutamine', 'milrinone', 'dexmedetomidine', 'Precedex',
  'propofol', 'midazolam', 'fentanyl', 'cisatracurium', 'rocuronium',
  'piperacillin-tazobactam', 'Zosyn', 'cefepime', 'meropenem', 'vancomycin',
  'linezolid', 'daptomycin', 'ceftriaxone', 'azithromycin', 'levofloxacin',
  'moxifloxacin', 'voriconazole', 'posaconazole', 'micafungin', 'amphotericin',
  'pirfenidone', 'nintedanib', 'dupilumab', 'mepolizumab', 'benralizumab',
  'omalizumab', 'tezepelumab', 'tiotropium', 'umeclidinium', 'budesonide-formoterol',
  'fluticasone-umeclidinium-vilanterol', 'methylprednisolone', 'dexamethasone',
  'prednisone', 'furosemide', 'bumetanide', 'heparin', 'enoxaparin', 'apixaban',
  'rivaroxaban', 'alteplase', 'tenecteplase', 'thoracentesis', 'tube thoracostomy',
  'pigtail catheter', 'pleurodesis', 'empyema', 'chylothorax', 'hemothorax',
  'pneumothorax', 'hydropneumothorax', 'bronchiectasis', 'MAC', 'NTM', 'ABPA',
  'sarcoidosis', 'granulomatosis with polyangiitis', 'EGPA', 'Goodpasture',
  'diffuse alveolar hemorrhage', 'DAH', 'TRALI', 'TACO'
];

/**
 * Ordered list of [RegExp, replacement, canonicalTerm] rules.
 * Designed for spoken/dictated ASR output without breaking valid words.
 */
const TERM_RULES = [
  // Ventilator & oxygenation acronyms
  [/\b(?:f\s*i\s*o\s*2|ef\s+eye\s+oh\s+(?:two|2)|fio\s*two|fio2)\b/gi, 'FiO2', 'FiO2'],
  [/\b(?:p\s*a\s*o\s*2|pa\s+oh\s+(?:two|2)|pao2)\b/gi, 'PaO2', 'PaO2'],
  [/\b(?:p\s*a\s*c\s*o\s*2|pa\s+co\s+(?:two|2)|paco2)\b/gi, 'PaCO2', 'PaCO2'],
  [/\b(?:s\s*p\s*o\s*2|sp\s+oh\s+(?:two|2)|spo2|o2\s*sat|oh\s+two\s+sat)\b/gi, 'SpO2', 'SpO2'],
  [/\b(?:s\s*v\s*o\s*2|svo2)\b/gi, 'SvO2', 'SvO2'],
  [/\b(?:s\s*c\s*v\s*o\s*2|scvo2)\b/gi, 'ScvO2', 'ScvO2'],
  [/\b(?:p\s*f\s*ratio|p\s*to\s*f\s*ratio|p\s*\/\s*f\s*ratio)\b/gi, 'P/F ratio', 'P/F ratio'],
  [/\b(?:peep|p\s*e\s*e\s*p)\b/gi, 'PEEP', 'PEEP'],
  [/\b(?:p\s*plat|plateau\s+pressure)\b/gi, 'Pplat', 'Pplat'],
  [/\b(?:bee\s*pap|bi\s*[-\s]?pap|bipap)\b/gi, 'BiPAP', 'BiPAP'],
  [/\b(?:cee\s*pap|c\s*[-\s]?pap|cpap)\b/gi, 'CPAP', 'CPAP'],
  [/\b(?:h\s*f\s*n\s*c|high\s+flow\s+nasal\s+cannula)\b/gi, 'HFNC', 'HFNC'],
  [/\b(?:n\s*i\s*p\s*p\s*v|non[-\s]?invasive\s+positive\s+pressure\s+ventilation)\b/gi, 'NIPPV', 'NIPPV'],
  [/\b(?:p\s*r\s*v\s*c|pressure\s+regulated\s+volume\s+control)\b/gi, 'PRVC', 'PRVC'],
  [/\b(?:a\s*c\s*[\/\s]?v\s*c|assist\s+control\s+volume\s+control)\b/gi, 'AC/VC', 'AC/VC'],
  [/\b(?:s\s*i\s*m\s*v)\b/gi, 'SIMV', 'SIMV'],
  [/\b(?:a\s*p\s*r\s*v|airway\s+pressure\s+release\s+ventilation)\b/gi, 'APRV', 'APRV'],
  [/\b(?:p\s*s\s*v|pressure\s+support\s+ventilation)\b/gi, 'PSV', 'PSV'],
  [/\b(?:s\s*b\s*t|spontaneous\s+breathing\s+trial)\b/gi, 'SBT', 'SBT'],
  [/\b(?:r\s*s\s*b\s*i|rapid\s+shallow\s+breathing\s+index)\b/gi, 'RSBI', 'RSBI'],
  [/\b(?:v\s*v\s*[-\s]?ecmo|veno[-\s]?venous\s+ecmo)\b/gi, 'VV-ECMO', 'VV-ECMO'],
  [/\b(?:v\s*a\s*[-\s]?ecmo|veno[-\s]?arterial\s+ecmo)\b/gi, 'VA-ECMO', 'VA-ECMO'],
  [/\b(?:ecmo|e\s*c\s*m\s*o)\b/gi, 'ECMO', 'ECMO'],

  // Diseases, syndromes & scores
  [/\b(?:a\s*r\s*d\s*s|ards|acute\s+respiratory\s+distress\s+syndrome)\b/gi, 'ARDS', 'ARDS'],
  [/\b(?:c\s*o\s*p\s*d|copd)\b/gi, 'COPD', 'COPD'],
  [/\b(?:i\s*p\s*f|idiopathic\s+pulmonary\s+fibrosis)\b/gi, 'IPF', 'IPF'],
  [/\b(?:i\s*l\s*d|interstitial\s+lung\s+disease)\b/gi, 'ILD', 'ILD'],
  [/\b(?:c\s*t\s*d\s*[-\s]?i\s*l\s*d)\b/gi, 'CTD-ILD', 'CTD-ILD'],
  [/\b(?:n\s*s\s*i\s*p)\b/gi, 'NSIP', 'NSIP'],
  [/\b(?:u\s*i\s*p)\b/gi, 'UIP', 'UIP'],
  [/\b(?:a\s*b\s*p\s*a)\b/gi, 'ABPA', 'ABPA'],
  [/\b(?:d\s*a\s*h|diffuse\s+alveolar\s+hemorrhage)\b/gi, 'DAH', 'DAH'],
  [/\b(?:o\s*s\s*a|obstructive\s+sleep\s+apnea)\b/gi, 'OSA', 'OSA'],
  [/\b(?:o\s*h\s*s|obesity\s+hypoventilation\s+syndrome)\b/gi, 'OHS', 'OHS'],
  [/\b(?:p\s*a\s*h|pulmonary\s+arterial\s+hypertension)\b/gi, 'PAH', 'PAH'],
  [/\b(?:c\s*t\s*e\s*p\s*h)\b/gi, 'CTEPH', 'CTEPH'],
  [/\b(?:curb\s*[-\s]?65)\b/gi, 'CURB-65', 'CURB-65'],
  [/\b(?:q\s*sofa)\b/gi, 'qSOFA', 'qSOFA'],
  [/\b(?:sofa\s+score|s\s*o\s*f\s*a)\b/gi, 'SOFA', 'SOFA'],
  [/\b(?:apache\s+(?:two|2|ii))\b/gi, 'APACHE II', 'APACHE II'],
  [/\b(?:wells\s*(?:score|criteria)?)\b/gi, 'Wells score', 'Wells score'],
  [/\b(?:m\s*m\s*r\s*c)\b/gi, 'mMRC', 'mMRC'],
  [/\b(?:gold\s+(?:stage|group|class))\b/gi, 'GOLD', 'GOLD'],

  // PFTs, labs, imaging & procedures
  [/\b(?:p\s*f\s*t\s*s?|pfts)\b/gi, 'PFTs', 'PFTs'],
  [/\b(?:f\s*e\s*v\s*1|fev\s+one|fev1)\b/gi, 'FEV1', 'FEV1'],
  [/\b(?:f\s*v\s*c|fvc)\b/gi, 'FVC', 'FVC'],
  [/\b(?:fev1\s*(?:to|over|\/)\s*fvc)\b/gi, 'FEV1/FVC', 'FEV1/FVC'],
  [/\b(?:d\s*l\s*c\s*o|dlco)\b/gi, 'DLCO', 'DLCO'],
  [/\b(?:t\s*l\s*c)\b/gi, 'TLC', 'TLC'],
  [/\b(?:a\s*b\s*g|arterial\s+blood\s+gas)\b/gi, 'ABG', 'ABG'],
  [/\b(?:v\s*b\s*g|venous\s+blood\s+gas)\b/gi, 'VBG', 'VBG'],
  [/\b(?:e\s*[-\s]?bus|ebus\s*[-\s]?tbna|ebus)\b/gi, 'EBUS-TBNA', 'EBUS-TBNA'],
  [/\b(?:b\s*a\s*l|bronchoalveolar\s+lavage)\b/gi, 'BAL', 'BAL'],
  [/\b(?:v\s*[\/\s]?q\s+scan|ventilation\s+perfusion\s+scan)\b/gi, 'V/Q scan', 'V/Q scan'],
  [/\b(?:c\s*t\s*p\s*a|ct\s+pulmonary\s+angiogram)\b/gi, 'CTPA', 'CTPA'],
  [/\b(?:h\s*r\s*c\s*t|high\s+resolution\s+ct)\b/gi, 'HRCT', 'HRCT'],
  [/\b(?:c\s*x\s*r|chest\s+x\s*[-\s]?ray)\b/gi, 'CXR', 'CXR'],
  [/\b(?:r\s*h\s*c|right\s+heart\s+catheterization)\b/gi, 'RHC', 'RHC'],
  [/\b(?:p\s*c\s*w\s*p|pulmonary\s+capillary\s+wedge\s+pressure)\b/gi, 'PCWP', 'PCWP'],
  [/\b(?:m\s*p\s*a\s*p)\b/gi, 'mPAP', 'mPAP'],
  [/\b(?:p\s*v\s*r)\b/gi, 'PVR', 'PVR'],
  [/\b(?:c\s*v\s*p)\b/gi, 'CVP', 'CVP'],
  [/\b(?:t\s*t\s*e)\b/gi, 'TTE', 'TTE'],
  [/\b(?:a\s*h\s*i)\b/gi, 'AHI', 'AHI'],
  [/\b(?:6\s*m\s*w\s*t|six\s+minute\s+walk\s+test)\b/gi, '6MWT', '6MWT'],
  [/\b(?:c\s*r\s*r\s*t)\b/gi, 'CRRT', 'CRRT'],

  // High-risk ICU & Pulmonary medications (brand + generic clarity)
  [/\b(?:levo\s*fed|levophed|norepinephrine)\b/gi, 'norepinephrine (Levophed)', 'norepinephrine (Levophed)'],
  [/\b(?:neo\s*[-\s]?synephrine|neosynephrine|phenylephrine)\b/gi, 'phenylephrine', 'phenylephrine'],
  [/\b(?:precedex|dexmedetomidine)\b/gi, 'dexmedetomidine (Precedex)', 'dexmedetomidine (Precedex)'],
  [/\b(?:zosyn|piperacillin\s*[-\s]?tazobactam)\b/gi, 'piperacillin-tazobactam (Zosyn)', 'piperacillin-tazobactam (Zosyn)'],
  [/\b(?:vanc\b|vancomycin)\b/gi, 'vancomycin', 'vancomycin'],
  [/\b(?:azithro\b|azithromycin)\b/gi, 'azithromycin', 'azithromycin'],
  [/\b(?:solu\s*[-\s]?medrol|solumedrol|methylprednisolone)\b/gi, 'methylprednisolone (Solu-Medrol)', 'methylprednisolone (Solu-Medrol)'],
  [/\b(?:decadron|dexamethasone)\b/gi, 'dexamethasone', 'dexamethasone'],
  [/\b(?:duoneb|duo\s+neb|albuterol\s+ipratropium)\b/gi, 'albuterol-ipratropium (DuoNeb)', 'albuterol-ipratropium (DuoNeb)'],
  [/\b(?:spiriva|tiotropium)\b/gi, 'tiotropium (Spiriva)', 'tiotropium (Spiriva)'],
  [/\b(?:symbicort|budesonide\s*[-\s]?formoterol)\b/gi, 'budesonide-formoterol (Symbicort)', 'budesonide-formoterol (Symbicort)'],
  [/\b(?:trelegy)\b/gi, 'fluticasone-umeclidinium-vilanterol (Trelegy)', 'fluticasone-umeclidinium-vilanterol (Trelegy)'],
  [/\b(?:ofev|nintedanib)\b/gi, 'nintedanib (Ofev)', 'nintedanib (Ofev)'],
  [/\b(?:esbriet|pirfenidone)\b/gi, 'pirfenidone (Esbriet)', 'pirfenidone (Esbriet)'],
  [/\b(?:lasix|furosemide)\b/gi, 'furosemide (Lasix)', 'furosemide (Lasix)'],
  [/\b(?:merrem|meropenem)\b/gi, 'meropenem', 'meropenem'],
  [/\b(?:maxipime|cefepime)\b/gi, 'cefepime', 'cefepime'],
  [/\b(?:rocephin|ceftriaxone)\b/gi, 'ceftriaxone', 'ceftriaxone'],
  [/\b(?:procalcitonin|procal)\b/gi, 'procalcitonin', 'procalcitonin']
];

/**
 * Normalizes spoken clinical text into standard Pulmonary & Critical Care terminology.
 * Also applies spoken punctuation & correction commands when dictated.
 * @param {string} rawText
 * @returns {{ normalizedText: string, matchedTerms: string[] }}
 */
export function normalizeMedicalTerminology(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    return { normalizedText: '', matchedTerms: [] };
  }

  let text = rawText;

  // Handle common spoken punctuation & self-corrections before term replacement
  text = text
    .replace(/\b(?:new\s+paragraph|next\s+paragraph)\b/gi, '\n\n')
    .replace(/\b(?:new\s+line|next\s+line)\b/gi, '\n')
    .replace(/\s*\b(?:period|full\s+stop)\b/gi, '.')
    .replace(/\s*\b(?:comma)\b/gi, ',')
    .replace(/\s*\b(?:colon)\b/gi, ':')
    .replace(/\bscratch\s+that\b/gi, '');

  const matchedSet = new Set();
  for (const [pattern, replacement, canonical] of TERM_RULES) {
    if (pattern.test(text)) {
      matchedSet.add(canonical);
      pattern.lastIndex = 0;
      text = text.replace(pattern, replacement);
    }
  }

  // Normalize common spoken units & clinical phrasing after canonical term replacement
  text = text
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:liters?|l)\s*(?:per\s*min(?:ute)?|lpm)?\s*(?:nasal\s+cannula|nc)\b/gi, '$1 L/min NC')
    .replace(/\b(\d+)\s*(?:percent|%)\s*FiO2\b/gi, 'FiO2 $1%')
    .replace(/\bFiO2\s*(?:of\s*)?(\d+)\s*(?:percent|%)?/gi, 'FiO2 $1%')
    .replace(/\bPEEP\s*(?:of\s*)?(\d+)\b(?!\s*cmH2O)/gi, 'PEEP $1 cmH2O')
    .replace(/\b(?:tidal\s+volume|VT)\s*(?:of\s*)?(\d+)\s*(?:ml|mLs|cc)?\b(?!\s*mL)/gi, 'VT $1 mL')
    .replace(/\b(\d+)\s*pack\s*[-\s]?years?\b/gi, '$1 pack-years')
    .replace(/\bp\s*h\s*(?:of\s*)?(7\.\d{1,2})\b/gi, 'pH $1');

  // Clean extra spaces around newlines/punctuation
  text = text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\s+([.,;:])/g, '$1')
    .trim();

  return {
    normalizedText: text,
    matchedTerms: Array.from(matchedSet)
  };
}

/**
 * Generates a compact domain-biasing prompt for local Whisper.cpp / faster-whisper / Ollama.
 */
export function getWhisperMedicalPrompt() {
  return (
    'Pulmonary and Critical Care consult dictation and patient interview. ' +
    'Key terminology: ' +
    PULM_CRIT_VOCABULARY.slice(0, 55).join(', ') +
    '. Preserve exact ventilator settings, ABG values, PFT measurements, and medication doses.'
  );
}
