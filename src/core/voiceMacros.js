/**
 * Voice Macros & Smart Templates Engine for Pulmonary & Critical Care.
 * Supports spoken triggers ("insert normal respiratory exam") and user-defined macros.
 */

export const DEFAULT_MACROS = [
  {
    id: 'normal-resp-exam',
    name: 'Normal Respiratory Exam',
    triggers: ['insert normal respiratory exam', 'macro normal respiratory exam', 'normal lung exam'],
    section: 'physicalExam',
    content:
      'Pulmonary: Comfortable work of breathing on room air, no accessory muscle use, no pursed-lip breathing. Trachea midline. Chest wall symmetrical with equal excursion bilaterally. Breath sounds clear to auscultation bilaterally without wheezes, rhonchi, rales/crackles, or pleural friction rub. Tactile fremitus and percussion resonant throughout.'
  },
  {
    id: 'normal-icu-exam',
    name: 'Normal Critical Care Exam',
    triggers: ['insert normal critical care exam', 'insert normal icu exam', 'macro normal icu exam'],
    section: 'physicalExam',
    content:
      'General: Alert, calm, RASS 0, no acute distress. HEENT: Normocephalic, atraumatic, airway patent, no JVD. Cardiovascular: Regular rate and rhythm, S1/S2 normal, no murmurs/rubs/gallops, warm extremities with brisk capillary refill < 2 sec, 2+ peripheral pulses. Pulmonary: Symmetrical chest expansion, lungs clear to auscultation bilaterally without wheezes, rales, or rhonchi. Abdomen: Soft, non-tender, non-distended, normoactive bowel sounds. Extremities: No lower extremity edema, no calf tenderness or asymmetry.'
  },
  {
    id: 'ards-lung-protective',
    name: 'ARDS Lung-Protective Ventilation Protocol',
    triggers: ['insert ards lung protective template', 'insert ards protocol', 'macro ards protocol'],
    section: 'assessmentPlan',
    content:
      'ARDS Lung-Protective Ventilation: Maintain VT 4-6 mL/kg PBW, target Pplat <= 30 cmH2O and driving pressure < 15 cmH2O. Titrate PEEP/FiO2 per ARDSNet table targeting SpO2 88-95% (PaO2 55-80 mmHg). Permissive hypercapnia acceptable if pH >= 7.20. Evaluate for prone positioning >= 16 hr/day if P/F ratio < 150 on FiO2 >= 60% and PEEP >= 5 cmH2O. Conservative fluid strategy once shock resolved.'
  },
  {
    id: 'vent-weaning-sbt',
    name: 'Ventilator Weaning & SBT Protocol',
    triggers: ['insert ventilator weaning protocol', 'insert sbt protocol', 'macro vent weaning'],
    section: 'assessmentPlan',
    content:
      'Ventilator Liberation / SBT Protocol: Daily sedation interruption (SAT) paired with spontaneous breathing trial (SBT) on PSV 5/5 or T-piece for 30-120 min if hemodynamically stable off escalating pressors, FiO2 <= 40%, PEEP <= 8 cmH2O, and adequate mental status. Assess RSBI (< 105), cough strength, secretion burden, and cuff-leak test prior to extubation.'
  },
  {
    id: 'sepsis-bundle',
    name: 'Sepsis / Septic Shock ICU Bundle',
    triggers: ['insert sepsis bundle', 'insert septic shock bundle', 'macro sepsis bundle'],
    section: 'assessmentPlan',
    content:
      'Sepsis / Septic Shock Resuscitation: Obtain blood cultures x2, sputum/respiratory cultures, urinalysis/culture, and serum lactate (repeat in 2-4 hr if > 2 mmol/L). Administer broad-spectrum empiric IV antibiotics within 1 hr. Balanced crystalloid resuscitation (assess dynamic fluid responsiveness via passive leg raise / pulse pressure variation). Initiate norepinephrine (Levophed) targeting MAP >= 65 mmHg; add vasopressin 0.03 units/min if escalating.'
  },
  {
    id: 'copd-exacerbation',
    name: 'Acute COPD Exacerbation Plan',
    triggers: ['insert copd exacerbation plan', 'insert copd bundle', 'macro copd exacerbation'],
    section: 'assessmentPlan',
    content:
      'Acute COPD Exacerbation: Scheduled nebulized albuterol-ipratropium (DuoNeb) q4-6h PRN q2h, systemic corticosteroids (prednisone 40 mg PO daily x 5 days or methylprednisolone if NPO/severe), controlled O2 targeting SpO2 88-92% to avoid worsening hypercapnia. Obtain ABG/VBG; initiate BiPAP early if pH < 7.35 with PaCO2 > 45 mmHg or respiratory distress. Empiric antibiotics (e.g., azithromycin or doxycycline; cover Pseudomonas if bronchiectasis/prior isolation) for purulent sputum or severe exacerbation.'
  },
  {
    id: 'thoracentesis-note',
    name: 'Diagnostic/Therapeutic Thoracentesis Note',
    triggers: ['insert thoracentesis procedure note', 'macro thoracentesis'],
    section: 'procedures',
    content:
      'Ultrasound-Guided Thoracentesis: Informed consent obtained, time-out performed. Bedside thoracic ultrasound confirmed free-flowing pleural effusion and marked safe site above rib margin. Sterile prep/drape, 1% lidocaine local anesthesia. Catheter advanced cleanly with return of pleural fluid; sent for cell count/diff, total protein, LDH, glucose, pH, Gram stain/culture, AFB/fungal, and cytology (plus paired serum LDH and total protein for Light\'s criteria). Lung sliding confirmed post-procedure on ultrasound; post-procedure CXR ordered if indicated.'
  }
];

/**
 * Expands spoken macro triggers inside dictated text and returns expanded text + triggered macro metadata.
 * @param {string} text
 * @param {Array} customMacros
 */
export function applyVoiceMacros(text, customMacros = []) {
  if (!text || typeof text !== 'string') {
    return { text: '', appliedMacros: [] };
  }

  const allMacros = [...DEFAULT_MACROS, ...customMacros];
  let output = text;
  const appliedMacros = [];

  for (const macro of allMacros) {
    for (const trigger of macro.triggers || []) {
      const escaped = trigger.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(`\\b${escaped}\\b\\.?`, 'gi');
      if (regex.test(output)) {
        appliedMacros.push({
          id: macro.id,
          name: macro.name,
          section: macro.section,
          trigger
        });
        regex.lastIndex = 0;
        output = output.replace(regex, `\n${macro.content}\n`);
      }
    }
  }

  return {
    text: output.replace(/\n{3,}/g, '\n\n').trim(),
    appliedMacros
  };
}
