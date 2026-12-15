/* ==========================================================================
   Smart Class — schedule engine.
   Pure functions: date/time maths, live day state, laboratory detection,
   subject/faculty roll-ups and reminder message construction.  No DOM, no
   storage — everything here is deterministic and unit-tested.
   ========================================================================== */

import { DAY_KEYS, CLASS_TYPES, subjectName, TYPE_META } from '../data/timetable.js';

const DAY_INDEX = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const INDEX_DAY = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/* ------------------------------ time helpers ------------------------------ */

/** '09:00' / '9:05 AM' → minutes since midnight. Returns null when invalid. */
export function parseHM(hm) {
  if (typeof hm !== 'string') return null;
  const m = hm.trim().match(/^(\d{1,2}):(\d{2})\s*(am|pm)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const ap = m[3] ? m[3].toLowerCase() : null;
  if (min > 59) return null;
  if (ap === 'pm' && h !== 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  if (h > 23) return null;
  return h * 60 + min;
}

/** Minutes → 'HH:MM' (24 h storage form). */
export function toHM(minutes) {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

/** '09:00' → '9:00 AM' for display. */
export function fmtTime(hm) {
  const mins = parseHM(hm);
  if (mins == null) return hm;
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const ap = h24 < 12 ? 'AM' : 'PM';
  const h = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h}:${String(m).padStart(2, '0')} ${ap}`;
}

/** Display range for a period, e.g. '11:00 AM – 12:40 PM'. */
export function fmtRange(p) {
  return `${fmtTime(p.start)} – ${fmtTime(p.end)}`;
}

/** Minutes duration of a period. */
export function durationMin(p) {
  const s = parseHM(p.start);
  const e = parseHM(p.end);
  if (s == null || e == null) return 0;
  return e >= s ? e - s : e + 1440 - s;
}

/** '15' → '15 minutes', '60' → '1 hour', '90' → '1 hour 30 minutes'. */
export function fmtDuration(minutes) {
  const m = Math.max(0, Math.round(minutes));
  if (m < 1) return 'less than a minute';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.floor(m / 60);
  const rest = m % 60;
  const hs = `${h} hour${h === 1 ? '' : 's'}`;
  return rest ? `${hs} ${rest} minute${rest === 1 ? '' : 's'}` : hs;
}

/**
 * Whole minutes for a gap — THE single rounding rule for every countdown
 * surface (hero counter, its "Starts in" subtitle, status card, lab cards):
 * round UP below one hour so the last minute never reads 0, round DOWN from
 * one hour so the h:mm display (1:59 → 1:00) stays sane.  Because the hero
 * derives its h:mm pair from this same value, the big number, the subtitle
 * and every `countdownText` label can never disagree.
 */
export function minutesUntil(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  return ms < 3600e3 ? Math.ceil(ms / 60000) : Math.floor(ms / 60000);
}

/** Human countdown label for a millisecond gap. */
export function countdownText(ms) {
  if (ms <= 0) return 'now';
  if (ms < 60000) return `in ${Math.max(1, Math.ceil(ms / 1000))} seconds`;
  const totalMin = Math.max(1, minutesUntil(ms));
  if (totalMin < 60) return `in ${totalMin} minute${totalMin === 1 ? '' : 's'}`;
  return `in ${fmtDuration(totalMin)}`;
}

export function ymd(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Date → 'mon' … 'fri', or null for weekends. */
export function dayKeyFor(date) {
  const k = INDEX_DAY[date.getDay()];
  return DAY_KEYS.includes(k) ? k : null;
}

export function dayKeyLabel(key) {
  return key ? key.charAt(0).toUpperCase() + key.slice(1) : null;
}

/** Start/end epoch-ms of a period on the given calendar date. */
export function periodMs(date, p) {
  const s = parseHM(p.start);
  const e = parseHM(p.end);
  const base = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  if (s == null || e == null) return null;
  const start = base + s * 60000;
  let end = base + e * 60000;
  if (end <= start) end += 24 * 3600 * 1000; // cross-midnight guard
  return { start, end };
}

export function greetingFor(date) {
  const h = date.getHours();
  if (h < 12) return 'Good Morning';
  if (h < 17) return 'Good Afternoon';
  return 'Good Evening';
}

export function greetingIconFor(date) {
  const h = date.getHours();
  if (h < 5) return 'night';
  if (h < 12) return 'morning';
  if (h < 17) return 'afternoon';
  if (h < 20) return 'evening';
  return 'night';
}

/* ------------------------------ holiday ---------------------------------- */

/** holiday = { enabled: bool, date: 'YYYY-MM-DD', label?: string } */
export function isHolidayOn(date, holiday) {
  return Boolean(holiday && holiday.enabled && holiday.date === ymd(date));
}

/* ------------------------------ day state -------------------------------- */

export function classesOf(periods) {
  return (periods || []).filter((p) => CLASS_TYPES.has(p.type));
}

export function statusAt(date, p, nowMs) {
  const ms = periodMs(date, p);
  if (!ms) return 'upcoming';
  if (nowMs >= ms.end) return 'completed';
  if (nowMs >= ms.start) return 'current';
  return 'upcoming';
}

/** Merge consecutive lab + labContd slots into single practical sessions. */
export function labSessionsOf(date, periods) {
  const out = [];
  let open = null;
  for (const p of periods || []) {
    const isLab = p.type === 'lab' || p.type === 'labContd';
    if (!isLab) { if (open) { out.push(open); open = null; } continue; }
    const ms = periodMs(date, p);
    if (!ms) continue;
    if (!open || p.type === 'lab') {
      if (open) out.push(open);
      open = {
        id: p.id,
        start: p.start,
        end: p.end,
        startMs: ms.start,
        endMs: ms.end,
        faculty: p.faculty || null,
        groups: (p.groups || []).map((x) => ({ ...x })),
        subjects: uniqueSubjects(p.groups),
        slots: [p],
      };
    } else {
      open.end = p.end;
      open.endMs = ms.end;
      open.slots.push(p);
      for (const grp of p.groups || []) {
        if (!open.groups.some((x) => x.batch === grp.batch && x.subject === grp.subject)) open.groups.push({ ...grp });
      }
      open.subjects = uniqueSubjects(open.groups);
    }
  }
  if (open) out.push(open);
  return out;
}

function uniqueSubjects(groups) {
  const seen = [];
  for (const g of groups || []) if (g.subject && !seen.includes(g.subject)) seen.push(g.subject);
  return seen;
}

/**
 * The merged practical session a raw lab / labContd slot belongs to (null for
 * non-lab slots).  Every surface that shows a practical's timing (home hero,
 * status card, lab cards, Labs screen) must resolve the session through this
 * helper so `15:00–15:45 + 15:45–16:30` always reads as one 3:00–4:30 PM,
 * 90-minute block instead of two 45-minute halves.
 */
export function sessionForSlot(snap, period) {
  if (!snap || !period || (period.type !== 'lab' && period.type !== 'labContd')) return null;
  return (snap.todayLabs || []).find((s) => s.slots.some((sl) => sl.id === period.id)) || null;
}

/**
 * Compute the complete live snapshot for one calendar day.
 *
 * state values:
 *   weekend | holiday | no-classes | before-class | current-class |
 *   lunch | break | upcoming-lab | next-class | after-college
 */
export function daySnapshot(now, periods, holiday) {
  const date = new Date(now.getTime());
  const nowMs = now.getTime();
  const key = dayKeyFor(date);
  const list = (periods || []).slice().sort((a, b) => (parseHM(a.start) ?? 0) - (parseHM(b.start) ?? 0));
  const annotated = list.map((p) => ({ period: p, status: statusAt(date, p, nowMs) }));

  const holidayNow = isHolidayOn(date, holiday);
  const cls = annotated.filter((x) => CLASS_TYPES.has(x.period.type));
  const total = cls.length;
  const completed = cls.filter((x) => x.status === 'completed').length;
  const current = annotated.find((x) => x.status === 'current')?.period || null;
  const currentIsClass = current ? CLASS_TYPES.has(current.type) : false;

  // Next class period strictly after now.
  const next = cls.find((x) => x.status === 'upcoming')?.period || null;
  const nextMs = next ? periodMs(date, next) : null;

  const todayLabs = labSessionsOf(date, list);
  const ongoingLab = todayLabs.find((s) => nowMs >= s.startMs && nowMs < s.endMs) || null;
  const nextLabToday = todayLabs.find((s) => s.startMs > nowMs) || null;

  const first = list[0] || null;
  const last = list[list.length - 1] || null;
  const firstMs = first ? periodMs(date, first) : null;
  const lastMs = last ? periodMs(date, last) : null;

  let state = 'after-college';
  if (!key) state = 'weekend';
  else if (holidayNow) state = 'holiday';
  else if (!list.length) state = 'no-classes';
  else if (currentIsClass) state = current.type === 'lab' || current.type === 'labContd' ? 'current-lab' : 'current-class';
  else if (current && current.type === 'lunch') state = 'lunch';
  else if (current) state = 'break';
  else if (nowMs < firstMs.start) state = 'before-class';
  else if (nowMs >= lastMs.end) state = 'after-college';
  else state = 'break';

  // Promote "next class" to "upcoming lab" when the very next teaching slot is
  // a practical starting within 30 minutes (or an ongoing lab just ended).
  if ((state === 'before-class' || state === 'break') && next && nextLabToday &&
      (next.type === 'lab' || next.type === 'labContd') && nextMs && nextMs.start - nowMs <= 30 * 60000) {
    state = 'upcoming-lab';
  }
  if (state === 'break' && ongoingLab) state = 'current-lab';
  if (state === 'after-college' && todayLabs.some((s) => nowMs < s.endMs)) state = 'current-lab';

  const gapToNext = nextMs ? Math.max(0, nextMs.start - nowMs) : null;
  const currentMs = current ? periodMs(date, current) : null;
  const currentLeft = currentMs ? Math.max(0, currentMs.end - nowMs) : null;

  return {
    date,
    dayKey: key,
    weekend: !key,
    holiday: holidayNow,
    holidayLabel: holidayNow ? (holiday.label || 'Holiday') : null,
    state,
    periods: annotated,
    total,
    completed,
    remaining: Math.max(0, total - completed),
    current,
    currentIsClass,
    currentLeftMs: currentLeft,
    next,
    nextStartMs: nextMs ? nextMs.start : null,
    gapToNextMs: gapToNext,
    todayLabs,
    ongoingLab,
    nextLabToday,
    firstStartMs: firstMs ? firstMs.start : null,
    lastEndMs: lastMs ? lastMs.end : null,
  };
}

/** Short human label + detail for the live status pill. */
export function stateCopy(snap) {
  switch (snap.state) {
    case 'weekend':
      return { label: 'WEEKEND', detail: 'No college today — enjoy your break.', tone: 'calm' };
    case 'holiday':
      return { label: 'HOLIDAY', detail: snap.holidayLabel ? `${snap.holidayLabel} — no classes today.` : 'Holiday mode is on.', tone: 'holiday' };
    case 'no-classes':
      return { label: 'NO CLASSES', detail: 'The timetable for today is empty.', tone: 'calm' };
    case 'before-class': {
      const first = snap.periods[0]?.period;
      const leftMs = snap.firstStartMs != null ? Math.max(0, snap.firstStartMs - snap.date.getTime()) : 0;
      const left = leftMs > 0 ? fmtDuration(Math.max(1, minutesUntil(leftMs))) : 'moments';
      return { label: 'NEXT CLASS', detail: `${displayName(first)} starts ${left} from now.`, tone: 'next' };
    }
    case 'current-class':
    case 'current-lab': {
      // A running practical shows its MERGED session (15:00–16:30), never the
      // single raw slot (15:00–15:45) the timetable is stored as.
      const session = sessionForSlot(snap, snap.current);
      const range = session ? fmtRange(session) : fmtRange(snap.current);
      const leftMs = session
        ? Math.max(0, session.endMs - snap.date.getTime())
        : snap.currentLeftMs;
      return {
        label: snap.state === 'current-lab' ? 'LAB IN PROGRESS' : 'CURRENT CLASS',
        detail: `${displayName(snap.current)} · ${range}${leftMs != null ? ` · ${fmtDuration(Math.max(1, minutesUntil(leftMs)))} left` : ''}`,
        tone: snap.state === 'current-lab' ? 'lab' : 'now',
      };
    }
    case 'lunch':
      return { label: 'LUNCH BREAK', detail: 'Recharge — classes resume at 1:20 PM.', tone: 'lunch' };
    case 'upcoming-lab':
      return { label: 'UPCOMING LAB', detail: `${displayName(snap.next)} practical starts ${snap.gapToNextMs != null ? countdownText(snap.gapToNextMs) : 'soon'}.`, tone: 'lab' };
    case 'break':
      return { label: 'BREAK TIME', detail: snap.next ? `${displayName(snap.next)} ${countdownText(snap.gapToNextMs)}.` : 'Short break between classes.', tone: 'break' };
    case 'after-college':
      return { label: 'COLLEGE FINISHED', detail: nextDayLine(snap), tone: 'calm' };
    default:
      return { label: 'SMART CLASS', detail: '', tone: 'calm' };
  }
}

function nextDayLine(snap) {
  if (!snap.dayKey) return 'Next college day: Monday.';
  return 'All done for today. See you tomorrow!';
}

/** Display name of a period (subject with friendly expansion). */
export function displayName(p) {
  if (!p) return '';
  if (p.type === 'lunch') return 'Lunch';
  if (p.type === 'library') return 'Library';
  if (p.type === 'counselling') return 'Counselling';
  if (p.type === 'break') return 'Break';
  return subjectName(String(p.subject || '').split(' / ')[0].trim());
}

/** Multi-line display title for a period (handles lab batch splits). */
export function periodTitle(p) {
  if (!p) return '';
  if (p.groups && p.groups.length) {
    return p.groups.map((g) => `${g.subject}${g.batch ? ` (${g.batch})` : ''}`).join(' / ');
  }
  return displayName(p);
}

/* -------------------------- week-wide roll-ups --------------------------- */

/** All practical sessions of the week, grouped by day. */
export function weekLabs(timetable) {
  const out = [];
  for (const day of DAY_KEYS) {
    for (const s of labSessionsOfDay(day, timetable[day] || [])) out.push({ day, ...s });
  }
  return out;
}

/** labSessionsOf but bound to a weekday key (uses a reference date at noon). */
export function labSessionsOfDay(dayKey, periods) {
  const ref = referenceDate(dayKey);
  return labSessionsOf(ref, periods).map((s) => ({ ...s, day: dayKey }));
}

function referenceDate(dayKey) {
  const idx = DAY_INDEX[dayKey] ?? 1;
  const d = new Date(2024, 0, 1); // Monday-based reference week
  const diff = idx - 1;
  d.setDate(1 + diff);
  return d;
}

/** Next lab session from `now`, scanning forward up to 8 days. */
export function nextLabFrom(now, timetable) {
  for (let i = 0; i < 8; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const key = dayKeyFor(d);
    if (!key) continue;
    for (const s of labSessionsOf(d, timetable[key] || [])) {
      if (s.startMs > now.getTime()) return { date: d, dayKey: key, session: s, startsInMs: s.startMs - now.getTime() };
    }
  }
  return null;
}

/** Subject → { code, name, faculty[], slots[] } roll-up. */
export function subjectSummaries(timetable) {
  const map = new Map();
  for (const day of DAY_KEYS) {
    for (const p of timetable[day] || []) {
      const codes = p.groups && p.groups.length
        ? uniqueSubjects(p.groups)
        : (CLASS_TYPES.has(p.type) ? [String(p.subject || '').trim()] : []);
      for (const code of codes) {
        if (!code) continue;
        if (!map.has(code)) map.set(code, { code, name: subjectName(code), faculty: [], slots: [] });
        const entry = map.get(code);
        const facs = p.groups && p.groups.length
          ? uniqueFaculty(p.groups)
          : (p.faculty ? [p.faculty] : []);
        for (const f of facs) if (f && !entry.faculty.includes(f)) entry.faculty.push(f);
        entry.slots.push({
          day,
          period: p,
          isLab: p.type === 'lab' || p.type === 'labContd',
        });
      }
    }
  }
  return [...map.values()].sort((a, b) => a.code.localeCompare(b.code));
}

function uniqueFaculty(groups) {
  const seen = [];
  for (const g of groups || []) if (g.faculty && !seen.includes(g.faculty)) seen.push(g.faculty);
  return seen;
}

/** Faculty initials → subjects + weekly slots. */
export function facultySummaries(timetable) {
  const map = new Map();
  const put = (fac, subject, day, p, isLab) => {
    if (!fac) return;
    if (!map.has(fac)) map.set(fac, { initials: fac, subjects: [], slots: [] });
    const e = map.get(fac);
    if (subject && !e.subjects.includes(subject)) e.subjects.push(subject);
    e.slots.push({ day, period: p, isLab });
  };
  for (const day of DAY_KEYS) {
    for (const p of timetable[day] || []) {
      if (p.groups && p.groups.length) {
        for (const g of p.groups) put(g.faculty, g.subject, day, p, true);
        if (p.faculty) put(p.faculty, uniqueSubjects(p.groups).join(' / '), day, p, true);
      } else if (CLASS_TYPES.has(p.type)) {
        put(p.faculty, subjectName(p.subject), day, p, p.type === 'lab' || p.type === 'labContd');
      }
    }
  }
  return [...map.values()].sort((a, b) => a.initials.localeCompare(b.initials));
}

/* --------------------------- reminder messages --------------------------- */

export const CLASS_OFFSETS = [30, 15, 5, 0];

/** Message for a class reminder at the given offset (minutes before start). */
export function classReminderMessage(period, offset) {
  const name = displayName(period);
  if (offset === 0) {
    return { title: `${name} starts now`, body: `Your ${name} class is starting now. Get to class!` };
  }
  if (offset === 5) {
    return { title: `Next: ${name}`, body: `Your next class is ${name}. Get ready!` };
  }
  return {
    title: `${name} in ${offset} min`,
    body: `Your ${name} class starts in ${offset} minutes.`,
  };
}

/** Build every class reminder due on `date` (caller filters past/fired). */
export function buildClassReminders(date, periods, offsets = CLASS_OFFSETS) {
  const out = [];
  const dayStr = ymd(date);
  for (const p of classesOf(periods)) {
    const ms = periodMs(date, p);
    if (!ms) continue;
    for (const off of offsets) {
      const at = ms.start - off * 60000;
      const { title, body } = classReminderMessage(p, off);
      out.push({
        key: `cls|${dayStr}|${p.id}|${off}`,
        at,
        title,
        body,
        category: 'class',
        day: dayKeyFor(date),
      });
    }
  }
  return out;
}

/**
 * Lab reminders for `date`:
 *  - evening before (19:00 the previous day): "Tomorrow you have a practical"
 *  - morning of (07:30): "Today you have N laboratory sessions."
 */
export function buildLabReminders(date, periods, holiday) {
  const out = [];
  if (isHolidayOn(date, holiday)) return out;
  const sessions = labSessionsOf(date, periods);
  if (!sessions.length) return out;
  const dayStr = ymd(date);

  const todayCount = {
    key: `labt|${dayStr}`,
    at: new Date(date.getFullYear(), date.getMonth(), date.getDate(), 7, 30).getTime(),
    title: sessions.length === 1 ? 'Lab day today' : `${sessions.length} labs today`,
    body: `Today you have ${sessions.length} laboratory session${sessions.length === 1 ? '' : 's'}${sessions[0].subjects.length ? ` — ${sessions[0].subjects.join(' + ')}` : ''}.`,
    category: 'lab',
    day: dayKeyFor(date),
  };
  out.push(todayCount);

  // Evening-before heads-up fires at 19:00 on the preceding calendar day
  // (even when that day is a weekend — the lab still happens tomorrow).
  const eve = {
    key: `labe|${dayStr}`,
    at: new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1, 19, 0).getTime(),
    title: 'Practical tomorrow',
    body: 'Reminder: Tomorrow you have a practical laboratory.',
    category: 'lab',
    day: dayKeyFor(date),
  };
  out.push(eve);
  return out;
}

/** Reminders for a custom (user-created) reminder object. */
export function customReminderOccurrence(rem) {
  if (!rem || !rem.date || !rem.time) return null;
  const mins = parseHM(rem.time);
  if (mins == null) return null;
  const [y, m, d] = rem.date.split('-').map(Number);
  if (!y || !m || !d) return null;
  return new Date(y, m - 1, d, Math.floor(mins / 60), mins % 60).getTime();
}

/** Type meta lookup for badges. */
export function typeMeta(type) {
  return TYPE_META[type] || TYPE_META.theory;
}
