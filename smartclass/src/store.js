/* ==========================================================================
   Smart Class — persistent store.
   Everything the app remembers lives in localStorage:
     timetable edits · reminder settings · holiday mode · custom reminders ·
     notification history · fired-keys (dedupe) · theme
   Storage failures never crash the UI: reads fall back to defaults and
   writes surface a soft error the caller can show as a toast.
   ========================================================================== */

import { defaultTimetable, cloneTimetable, DAY_KEYS } from '../data/timetable.js';

const KEY = 'smartclass.v1';
const MAX_HISTORY = 120;
const MAX_FIRED = 400;

export const DEFAULT_SETTINGS = {
  enabled: true,
  classReminders: true,
  labReminders: true,
  customEnabled: true,
  offsets: { 30: true, 15: true, 5: true, 0: true },
};

export const DEFAULT_THEME = 'auto'; // auto | light | dark

function freshState() {
  return {
    version: 1,
    timetable: defaultTimetable(),
    settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
    holiday: { enabled: false, date: todayYmd(), label: '' },
    custom: [],
    history: [],
    fired: {},
    theme: DEFAULT_THEME,
  };
}

function todayYmd() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function safeParse(raw) {
  try { return JSON.parse(raw); } catch { return null; }
}

export class Store {
  constructor() {
    this.state = freshState();
    this.lastError = null;
    this._load();
  }

  _load() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { this.lastError = 'Storage unavailable'; return; }
    if (!raw) return;
    const parsed = safeParse(raw);
    if (!parsed || parsed.version !== 1) {
      // Corrupt or unknown version → keep defaults, but do not wipe the user's
      // other keys; we simply overwrite on the next save().
      this.lastError = 'Saved data was unreadable — using defaults';
      return;
    }
    this.state = {
      ...freshState(),
      ...parsed,
      settings: {
        ...DEFAULT_SETTINGS,
        ...(parsed.settings || {}),
        offsets: { ...DEFAULT_SETTINGS.offsets, ...(parsed.settings?.offsets || {}) },
      },
      holiday: { ...freshState().holiday, ...(parsed.holiday || {}) },
      timetable: sanitizeTimetable(parsed.timetable),
      custom: Array.isArray(parsed.custom) ? parsed.custom : [],
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, MAX_HISTORY) : [],
      fired: parsed.fired && typeof parsed.fired === 'object' ? parsed.fired : {},
      theme: ['auto', 'light', 'dark'].includes(parsed.theme) ? parsed.theme : DEFAULT_THEME,
    };
  }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.state));
      this.lastError = null;
      return true;
    } catch (e) {
      this.lastError = 'Could not save — storage may be full';
      return false;
    }
  }

  /* ------------------------------ timetable ----------------------------- */

  get timetable() { return this.state.timetable; }

  setTimetable(tt) {
    this.state.timetable = sanitizeTimetable(tt);
    return this.save();
  }

  resetTimetable() {
    this.state.timetable = defaultTimetable();
    return this.save();
  }

  resetDay(day) {
    const def = defaultTimetable();
    if (!DAY_KEYS.includes(day)) return false;
    this.state.timetable[day] = def[day];
    return this.save();
  }

  /* ------------------------------ settings ------------------------------ */

  get settings() { return this.state.settings; }

  patchSettings(patch) {
    this.state.settings = { ...this.state.settings, ...patch };
    if (patch.offsets) this.state.settings.offsets = { ...this.state.settings.offsets, ...patch.offsets };
    return this.save();
  }

  get theme() { return this.state.theme; }
  setTheme(theme) { this.state.theme = theme; return this.save(); }

  /* ------------------------------ holiday ------------------------------- */

  get holiday() { return this.state.holiday; }
  setHoliday(h) { this.state.holiday = { ...this.state.holiday, ...h }; return this.save(); }

  /* --------------------------- custom reminders -------------------------- */

  get custom() { return this.state.custom; }

  addCustom(rem) {
    const item = {
      id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      title: String(rem.title || 'Reminder').slice(0, 80),
      date: rem.date,
      time: rem.time,
      note: String(rem.note || '').slice(0, 140),
      enabled: rem.enabled !== false,
    };
    this.state.custom.unshift(item);
    this.save();
    return item;
  }

  patchCustom(id, patch) {
    const item = this.state.custom.find((c) => c.id === id);
    if (!item) return false;
    Object.assign(item, patch);
    return this.save();
  }

  removeCustom(id) {
    this.state.custom = this.state.custom.filter((c) => c.id !== id);
    return this.save();
  }

  /* --------------------------- notification log -------------------------- */

  get history() { return this.state.history; }

  pushHistory(entry) {
    this.state.history.unshift({
      id: `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
      at: entry.at || Date.now(),
      title: entry.title || '',
      body: entry.body || '',
      category: entry.category || 'class',
      delivered: entry.delivered !== false,
    });
    if (this.state.history.length > MAX_HISTORY) this.state.history.length = MAX_HISTORY;
    return this.save();
  }

  clearHistory() {
    this.state.history = [];
    return this.save();
  }

  /* -------------------------------- dedupe ------------------------------ */

  isFired(key) { return Boolean(this.state.fired[key]); }

  markFired(key) {
    this.state.fired[key] = Date.now();
    const keys = Object.keys(this.state.fired);
    if (keys.length > MAX_FIRED) {
      // Drop the oldest ~20% so the set can never grow unbounded.
      keys.sort((a, b) => this.state.fired[a] - this.state.fired[b]);
      for (const k of keys.slice(0, Math.ceil(keys.length * 0.2))) delete this.state.fired[k];
    }
    return this.save();
  }

  clearFired() { this.state.fired = {}; return this.save(); }

  /** Wipe everything (used by Settings → Reset all data). */
  resetAll() {
    this.state = freshState();
    return this.save();
  }
}

/** Validate + normalize a timetable coming from the editor. */
export function sanitizeTimetable(tt) {
  const out = defaultTimetable();
  if (!tt || typeof tt !== 'object') return out;
  for (const day of DAY_KEYS) {
    const list = Array.isArray(tt[day]) ? tt[day] : null;
    if (!list) continue;
    const cleaned = [];
    for (const p of list) {
      if (!p || typeof p !== 'object') continue;
      if (!/^\d{1,2}:\d{2}$/.test(String(p.start || '')) || !/^\d{1,2}:\d{2}$/.test(String(p.end || ''))) continue;
      const type = ['theory', 'lab', 'labContd', 'lunch', 'library', 'counselling', 'break'].includes(p.type) ? p.type : 'theory';
      cleaned.push({
        id: p.id || `${day}-${cleaned.length + 1}`,
        start: normalizeHM(p.start),
        end: normalizeHM(p.end),
        type,
        subject: String(p.subject || (type === 'lunch' ? 'LUNCH' : '')).slice(0, 60),
        faculty: p.faculty ? String(p.faculty).slice(0, 24) : null,
        groups: Array.isArray(p.groups) && p.groups.length
          ? p.groups.map((g) => ({
              subject: String(g.subject || '').slice(0, 40),
              batch: g.batch ? String(g.batch).slice(0, 12) : null,
              faculty: g.faculty ? String(g.faculty).slice(0, 24) : null,
            }))
          : null,
        contd: Boolean(p.contd),
        note: p.note ? String(p.note).slice(0, 80) : undefined,
      });
    }
    out[day] = cleaned;
  }
  return out;
}

function normalizeHM(hm) {
  const [h, m] = String(hm).split(':').map(Number);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export { cloneTimetable };
