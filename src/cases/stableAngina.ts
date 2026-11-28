import type { CaseFile } from '../shared/types'

// DRAFT medical content for the demo case. Ask the Avelios mentors on site to
// check the findings and the expected plan before the demo.
// Yousef: the `facts` list is a stub so the file type-checks. Replace it with
// your real history facts. Ou owns `exam` and `plan`.

export const stableAngina: CaseFile = {
  id: 'stable-angina-klaus',
  title: 'Chest tightness on exertion',
  patient: { name: 'Klaus Berger', age: 58, occupation: 'Truck driver' },

  facts: [
    { id: 'chest_tightness', truth: 'Chest tightness on exertion since Tuesday', lay: 'My chest gets tight on the stairs at the depot.', deflection: "Just a bit tired lately.", minTrust: 0 },
    { id: 'radiation_left_arm', truth: 'Pain radiates to the left arm', lay: 'Sometimes it goes into my left arm.', deflection: 'It stays put, mostly.', minTrust: 50 },
    { id: 'smoking', truth: '20 cigarettes a day for 30 years', lay: "Twenty a day, for thirty years. I'm very good at it.", deflection: 'Now and then.', minTrust: 60 },
    { id: 'bp_meds_adherence', truth: 'Takes blood-pressure tablets but often forgets them', lay: 'I have blood pressure tablets. I forget them a lot, to be honest.', deflection: 'Nothing special.', minTrust: 55 },
  ],

  exam: [
    {
      id: 'head',
      label: 'Head and neck',
      actions: [
        { id: 'general_look', label: 'General look', tool: 'look', finding: 'Overweight man, no distress at rest, breathing normally.', abnormal: false },
        { id: 'eyelids', label: 'Look at the eyelids', tool: 'look', finding: 'Small yellowish deposits on both upper eyelids (xanthelasma), a hint of high cholesterol.', abnormal: true, patientReaction: "My wife calls them my freckles." },
        { id: 'neck_veins', label: 'Check the neck veins', tool: 'look', finding: 'Neck veins not raised.', abnormal: false },
      ],
    },
    {
      id: 'chest',
      label: 'Chest',
      actions: [
        { id: 'heart_sounds', label: 'Listen to the heart', tool: 'listen', finding: 'Regular rhythm, normal heart sounds, no murmurs.', abnormal: false, patientReaction: 'Is it still ticking, doc?' },
        { id: 'lung_sounds', label: 'Listen to the lungs', tool: 'listen', finding: 'Clear on both sides, no crackles or wheeze.', abnormal: false, patientReaction: 'Deep breath? That I can still do.' },
        { id: 'chest_wall', label: 'Press on the chest wall', tool: 'press', finding: 'No tenderness. The pain is not coming from the chest wall.', abnormal: false },
      ],
    },
    {
      id: 'abdomen',
      label: 'Abdomen',
      actions: [
        { id: 'palpate_abdomen', label: 'Press the abdomen', tool: 'press', finding: 'Soft, not tender, no masses.', abnormal: false, patientReaction: 'Careful, that is twenty years of truck-stop schnitzel.' },
        { id: 'waist', label: 'Measure the waist', tool: 'measure', finding: 'Waist 104 cm (raised cardiovascular risk above 94 cm in men).', abnormal: true },
      ],
    },
    {
      id: 'arms',
      label: 'Arms and hands',
      actions: [
        { id: 'blood_pressure', label: 'Measure blood pressure', tool: 'measure', finding: 'Blood pressure 158/96 mmHg, high.', abnormal: true, patientReaction: 'That cuff is tighter than my chest.' },
        { id: 'pulse', label: 'Take the pulse', tool: 'measure', finding: 'Pulse 78 per minute, regular.', abnormal: false },
        { id: 'oxygen', label: 'Measure oxygen', tool: 'measure', finding: 'Oxygen saturation 97% on room air.', abnormal: false },
        { id: 'fingers', label: 'Look at the fingers', tool: 'look', finding: 'Yellow nicotine stains on the right index and middle finger.', abnormal: true, patientReaction: "That's from... the steering wheel." },
      ],
    },
    {
      id: 'legs',
      label: 'Legs',
      actions: [
        { id: 'ankle_swelling', label: 'Check the ankles for swelling', tool: 'press', finding: 'No swelling of the ankles.', abnormal: false },
        { id: 'foot_pulses', label: 'Feel the foot pulses', tool: 'press', finding: 'Foot pulses present on both sides.', abnormal: false, patientReaction: 'Ticklish. Sorry.' },
      ],
    },
  ],

  plan: {
    diagnosisKeywords: ['angina', 'coronary', 'cad', 'chd', 'ischemic heart', 'ischaemic heart', 'ihd'],
    diagnosisAnswer: 'Suspected stable angina (coronary artery disease)',
    expectedReferralUrgency: 'urgent',
    urgencyReason:
      'New chest pain on exertion that settles with rest should be seen by cardiology within about 2 weeks. Pain at rest or lasting longer would be an emergency.',
    options: {
      medication: [
        { id: 'gtn_spray', label: 'Nitroglycerin (GTN) spray for attacks', verdict: 'required', reason: 'Relieves angina attacks and tells you if the pain is cardiac.', patientReaction: 'A spray. Like for a sore throat?' },
        { id: 'aspirin', label: 'Low-dose aspirin', verdict: 'recommended', reason: 'Lowers the risk of a heart attack in suspected coronary disease (check bleeding risk first).' },
        { id: 'statin', label: 'Statin (cholesterol tablet)', verdict: 'recommended', reason: 'High cardiovascular risk, xanthelasma suggests raised cholesterol.', patientReaction: 'More tablets. I already forget the ones I have.' },
        { id: 'beta_blocker', label: 'Beta blocker (e.g. bisoprolol)', verdict: 'acceptable', reason: 'A first-line drug to prevent angina symptoms, often started by the cardiologist.' },
        { id: 'continue_bp', label: 'Take the BP tablets every day', verdict: 'required', reason: 'BP is 158/96 and he often forgets his tablets.', patientReaction: 'Every day. Fine. I will tape them to the steering wheel.' },
        { id: 'antibiotics', label: 'Antibiotics', verdict: 'wrong', reason: 'Nothing points to an infection.' , patientReaction: 'For what? I don\'t have a cold.'},
        { id: 'ibuprofen', label: 'Ibuprofen for the pain', verdict: 'wrong', reason: 'Raises blood pressure and cardiovascular risk, and does not treat angina.' },
      ],
      test: [
        { id: 'ecg', label: 'Resting ECG', verdict: 'required', reason: 'The basic first test for any chest pain.', patientReaction: 'The stickers? Go ahead.' },
        { id: 'bloods', label: 'Blood tests (cholesterol, HbA1c, kidney function)', verdict: 'recommended', reason: 'Checks his risk factors and is needed before starting statins.' },
        { id: 'chest_xray', label: 'Chest X-ray', verdict: 'acceptable', reason: 'Not needed for typical angina, but not harmful.' },
        { id: 'mri_brain', label: 'MRI scan', verdict: 'wrong', reason: 'MRI is not a first-line test for chest pain on exertion. The next step is an ECG and a cardiology work-up.', patientReaction: 'An MRI? Is it my head now?' },
        { id: 'troponin_ed', label: 'Send to the emergency department for troponin', verdict: 'wrong', reason: 'The pattern is stable (on exertion, settles with rest). Emergency only if pain at rest or lasting longer.', patientReaction: 'The hospital? Today? Who drives my route?' },
      ],
      referral: [
        { id: 'cardiology', label: 'Cardiology (stress test or CT coronary angiography)', verdict: 'required', reason: 'Confirms coronary disease and how severe it is.', patientReaction: "A stress test? I can't take a day off, the depot will kill me." },
        { id: 'smoking_program', label: 'Stop-smoking program', verdict: 'recommended', reason: '20 a day for 30 years is his biggest risk factor you can change.', patientReaction: 'Thirty years, doc. You are asking a lot.' },
        { id: 'neurology', label: 'Neurology', verdict: 'wrong', reason: 'The arm pain is radiating cardiac pain, not a nerve problem.' },
        { id: 'orthopedics', label: 'Orthopedics', verdict: 'wrong', reason: 'He blames the steering wheel, but the pattern is cardiac.', patientReaction: 'See, it IS the steering wheel!' },
      ],
      advice: [
        { id: 'stop_smoking', label: 'Stop smoking', verdict: 'required', reason: 'Biggest risk factor he can change.' },
        { id: 'safety_net', label: 'Call 112 if pain at rest or not going away after the spray', verdict: 'required', reason: 'The safety net for a heart attack. Must always be given.', patientReaction: 'Okay. That one I will remember.' },
        { id: 'lifestyle', label: 'Diet and regular gentle exercise', verdict: 'recommended', reason: 'Lowers weight, blood pressure and cholesterol.' },
        { id: 'follow_up', label: 'Follow-up appointment after the tests', verdict: 'recommended', reason: 'Checks the results and that he takes the medication.' },
        { id: 'driving', label: 'Talk about fitness to drive professionally', verdict: 'acceptable', reason: 'Relevant for a truck driver with heart disease. The rules depend on the country.', patientReaction: 'Driving is my job. Let us not go there yet.' },
        { id: 'bed_rest', label: 'Strict bed rest', verdict: 'wrong', reason: 'Not needed for stable angina, and it would make his fitness worse.' },
      ],
    },
  },
}
