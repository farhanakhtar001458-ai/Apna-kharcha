/* ==========================================================================
   Smart Class — canonical college timetable data.
   This file is pure data + tiny helpers.  It never touches the DOM, so the
   same module is used by the UI, the reminder engine and the unit tests.

   Classification rules used below:
     - type "theory"     → lecture / tutorial period
     - type "lab"        → first slot of a practical laboratory block
     - type "labContd"   → continuation slot of the same practical block
     - type "lunch"      → lunch break (never counted as a class)
     - type "library"    → library period (LIB)
     - type "counselling"→ counselling period
     - type "break"      → any other free period
   Lab batches are expressed through `groups`: each group carries its own
   subject + batch (B1/B2) and, when the college sheet lists one, its faculty.
   ========================================================================== */

export const DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri'];

export const DAY_LABELS = {
  mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday',
  sat: 'Saturday', sun: 'Sunday',
};

export const DAY_SHORT = {
  mon: 'MON', tue: 'TUE', wed: 'WED', thu: 'THU', fri: 'FRI',
  sat: 'SAT', sun: 'SUN',
};

/** All period types the editor offers. */
export const PERIOD_TYPES = [
  { id: 'theory', label: 'Theory' },
  { id: 'lab', label: 'Lab' },
  { id: 'labContd', label: 'Continued Lab' },
  { id: 'lunch', label: 'Lunch' },
  { id: 'library', label: 'Library' },
  { id: 'counselling', label: 'Counselling' },
  { id: 'break', label: 'Break' },
];

/** Human names for subject codes we are sure about (from the college sheet). */
export const SUBJECT_NAMES = {
  PHY: 'Physics',
  'M-I': 'Mathematics I',
};

/** Short one-line description per period type, used in detail sheets. */
export const TYPE_META = {
  theory:     { label: 'THEORY',        badge: 'theory' },
  lab:        { label: 'LAB',           badge: 'lab' },
  labContd:   { label: 'CONTINUED LAB', badge: 'contd' },
  lunch:      { label: 'LUNCH',         badge: 'lunch' },
  library:    { label: 'LIBRARY',       badge: 'library' },
  counselling:{ label: 'COUNSELLING',   badge: 'counselling' },
  break:      { label: 'BREAK',         badge: 'break' },
};

/** Periods that count towards "total / completed / remaining classes". */
export const CLASS_TYPES = new Set(['theory', 'lab', 'labContd']);

function g(subject, batch, faculty = null) { return { subject, batch, faculty }; }

function lab(start, end, groups, faculty) {
  return { start, end, type: 'lab', faculty, groups, subject: groups.map((x) => x.subject).join(' / ') };
}
function labContd(start, end, groups, faculty) {
  return { start, end, type: 'labContd', faculty, groups, subject: groups.map((x) => x.subject).join(' / ') };
}
function t(start, end, subject, faculty, opts = {}) {
  return { start, end, type: 'theory', subject, faculty, groups: null, ...opts };
}

/* --------------------------------------------------------------------------
   The original college timetable (columns = Monday … Friday).
   -------------------------------------------------------------------------- */

export const DEFAULT_TIMETABLE = {
  mon: [
    t('09:00', '10:00', 'BCEM', 'SB'),
    t('10:10', '11:00', 'M-I', 'RS'),
    lab('11:00', '11:50', [g('PHY', 'B1', 'AB'), g('BME', 'B2', 'AB')], 'AB'),
    labContd('11:50', '12:40', [g('PHY', 'B1', 'AB'), g('BME', 'B2', 'AB')], 'AB'),
    { start: '12:40', end: '13:20', type: 'lunch', subject: 'LUNCH', faculty: null, groups: null },
    t('13:20', '14:10', 'BCEM', 'SB'),
    t('14:10', '15:00', 'BCE', 'SR'),
    t('15:00', '15:45', 'PHY', 'DA'),
    // Second half of the day's BME session — the college sheet marks it (Contd.)
    t('15:45', '16:30', 'BME', 'SS', { contd: true }),
  ],
  tue: [
    t('09:00', '10:00', 'PHY', 'DA'),
    t('10:10', '11:00', 'BCEM', 'SB'),
    t('11:00', '11:50', 'SPI', null),
    { start: '11:50', end: '12:40', type: 'library', subject: 'LIB', faculty: null, groups: null, note: 'Library / Counselling' },
    { start: '12:40', end: '13:20', type: 'lunch', subject: 'LUNCH', faculty: null, groups: null },
    t('13:20', '14:10', 'BCE', 'SR'),
    t('14:10', '15:00', 'M-I', 'RS'),
    lab('15:00', '15:45', [g('BCEM', 'B1'), g('BCE', 'B2')], null),
    labContd('15:45', '16:30', [g('BCEM', 'B1'), g('BCE', 'B2')], null),
  ],
  wed: [
    t('09:00', '10:00', 'BCE', 'SR'),
    t('10:10', '11:00', 'BME', 'SS'),
    t('11:00', '11:50', 'PHY', 'DA'),
    t('11:50', '12:40', 'PHY', 'DA'),
    { start: '12:40', end: '13:20', type: 'lunch', subject: 'LUNCH', faculty: null, groups: null },
    t('13:20', '14:10', 'M-I', 'RS'),
    t('14:10', '15:00', 'LL', 'RP'),
    lab('15:00', '15:45', [g('BME', 'B1'), g('PHY', 'B2', 'AB')], 'AB'),
    labContd('15:45', '16:30', [g('BME', 'B1'), g('PHY', 'B2', 'AB')], 'AB'),
  ],
  thu: [
    t('09:00', '10:00', 'M-I', 'RS'),
    t('10:10', '11:00', 'LL', 'RP'),
    t('11:00', '11:50', 'BCE', 'SR'),
    t('11:50', '12:40', 'M-I', 'RS', { contd: true }),
    { start: '12:40', end: '13:20', type: 'lunch', subject: 'LUNCH', faculty: null, groups: null },
    t('13:20', '14:10', 'BME', 'SS'),
    t('14:10', '15:00', 'PHY', 'DA'),
    t('15:00', '15:45', 'BCEM', 'SB'),
    t('15:45', '16:30', 'BCEM', 'SB'),
  ],
  fri: [
    t('09:00', '10:00', 'BME', 'SS'),
    t('10:10', '11:00', 'PHY', 'DA'),
    lab('11:00', '11:50', [g('BCE', 'B1'), g('BCEM', 'B2')], null),
    labContd('11:50', '12:40', [g('BCE', 'B1'), g('BCEM', 'B2')], null),
    { start: '12:40', end: '13:20', type: 'lunch', subject: 'LUNCH', faculty: null, groups: null },
    t('13:20', '14:10', 'BCEM', 'SB'),
    t('14:10', '15:00', 'BME', 'SS'),
    t('15:00', '15:45', 'BCE', 'SR'),
    t('15:45', '16:30', 'M-I', 'RS'),
  ],
};

/** Deep-clone the default timetable and stamp stable ids on every period. */
export function defaultTimetable() {
  const out = {};
  for (const day of DAY_KEYS) {
    out[day] = (DEFAULT_TIMETABLE[day] || []).map((p, i) => ({
      ...p,
      id: `${day}-${i + 1}`,
      groups: p.groups ? p.groups.map((x) => ({ ...x })) : null,
    }));
  }
  return out;
}

/** Display name for a subject code (falls back to the code itself). */
export function subjectName(code) {
  return SUBJECT_NAMES[code] || code;
}

/**
 * Merge a (possibly user-edited) timetable back to a plain object shaped like
 * the default one — used by tests and by "reset" flows.
 */
export function cloneTimetable(tt) {
  const out = {};
  for (const day of DAY_KEYS) {
    out[day] = (tt?.[day] || []).map((p) => ({
      ...p,
      groups: p.groups ? p.groups.map((x) => ({ ...x })) : null,
    }));
  }
  return out;
}
