/* ==========================================================================
   Smart Class — application shell.
   Renders the five screens (Home · Week · Labs · Alerts · Settings), keeps
   them live-ticking against the schedule engine, and wires the reminder
   engine, theme, editor sheets and ripple interactions.
   ========================================================================== */

import { DAY_KEYS, DAY_LABELS, DAY_SHORT, PERIOD_TYPES, TYPE_META, CLASS_TYPES, subjectName, defaultTimetable } from '../data/timetable.js';
import * as E from './engine.js';
import { Store } from './store.js';
import { ReminderEngine } from './reminders.js';
import { createAttendanceScreen } from './attendance-ui.js';

/* ------------------------------- utilities ------------------------------- */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function icon(id, cls = '') {
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-${id}"/></svg>`;
}

function badge(type) {
  const m = E.typeMeta(type);
  return `<span class="badge badge--${m.badge}">${m.label}</span>`;
}

function announce(msg, kind = 'info') { showToast(msg, kind); }

function showToast(msg, kind = 'info', opts = {}) {
  const root = $('#toasts');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast glass ${kind}${opts.clickable ? ' notif' : ''}`;
  const ic = kind === 'err' ? 'alert' : kind === 'ok' ? 'check' : kind === 'notif' ? 'bell' : 'info';
  el.innerHTML = `${icon(ic)}<span>${esc(msg)}</span>`;
  if (opts.onClick) el.addEventListener('click', () => { opts.onClick(); dismiss(); });
  root.appendChild(el);
  const dismiss = () => {
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 320);
  };
  setTimeout(dismiss, opts.duration || 3600);
}

/* --------------------------------- state --------------------------------- */

const store = new Store();
const ui = {
  tab: 'home',
  weekMode: 'days',
  weekDay: E.dayKeyFor(new Date()) || 'mon',
  homeFilter: 'all',
  editor: null,
  lastAlertsView: 0,
  dataVersion: 0,
};
let lastStructSig = '';
let lastTickMinute = -1;
let switching = false;

const reminders = new ReminderEngine({
  store,
  onNotify: (title) => {
    showToast(title, 'notif', {
      clickable: true,
      duration: 5200,
      onClick: () => switchTab('alerts'),
    });
    updateAlertsDot();
    if (ui.tab === 'alerts') renderScreen(ui.tab);
  },
  onToast: (msg, kind) => announce(msg, kind),
  onChange: () => {
    updateAlertsDot();
    if (ui.tab === 'alerts') renderScreen(ui.tab);
  },
});

/* --------------------------------- theme --------------------------------- */

const themeMQ = window.matchMedia('(prefers-color-scheme: light)');

function applyTheme() {
  const pref = store.theme;
  const resolved = pref === 'auto' ? (themeMQ.matches ? 'light' : 'dark') : pref;
  document.documentElement.dataset.theme = resolved;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = resolved === 'light' ? '#e9edf9' : '#070b18';
}
themeMQ.addEventListener?.('change', () => { if (store.theme === 'auto') applyTheme(); });

/* ------------------------------- clock chrome ----------------------------- */

/* --------------------------------------------------------------------------
   Isolated live clock — a memoized leaf updater.  It runs on its own 1 Hz
   loop and touches ONLY #greeting / #dateLine / #clockTime (each write
   guarded by a string compare), so the dashboard, countdown cards and class
   list are never re-rendered by the ticking clock.
   -------------------------------------------------------------------------- */
let clockDateKey = '';
let clockDateStr = '';
function updateClockChrome() {
  const now = new Date();
  const g = E.greetingFor(now);
  const gEl = $('#greeting');
  if (gEl && gEl.textContent !== g) gEl.textContent = g;

  // Intl date formatting is memoized per calendar day; only the HH:MM:SS
  // string below is built every second.
  const dateKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
  if (dateKey !== clockDateKey) {
    clockDateKey = dateKey;
    clockDateStr = now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  }
  const dEl = $('#dateLine');
  if (dEl && dEl.textContent !== clockDateStr) dEl.textContent = clockDateStr;

  let h = now.getHours();
  const ap = h < 12 ? 'AM' : 'PM';
  h = h % 12 === 0 ? 12 : h % 12;
  const time = `${h}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')} ${ap}`;
  const tEl = $('#clockTime');
  if (tEl && tEl.textContent !== time) tEl.textContent = time;
}

/* ------------------------------ HOME screen ------------------------------ */

function nextCollegeDay(now) {
  for (let i = 1; i <= 8; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    const key = E.dayKeyFor(d);
    if (!key) continue;
    if (isHoliday(d)) continue;
    const periods = store.timetable[key] || [];
    const first = periods[0] || null;
    return { date: d, key, first };
  }
  return null;
}

function isHoliday(d) { return E.isHolidayOn(d, store.holiday); }

function statusTimeCopy(snap) {
  const now = snap.date.getTime();
  switch (snap.state) {
    case 'current-class':
    case 'current-lab': {
      // Show the merged practical's end (4:30 PM), not the raw slot's (3:45 PM).
      const session = E.sessionForSlot(snap, snap.current);
      return snap.currentLeftMs != null ? `till ${E.fmtTime(session ? session.end : snap.current.end)}` : '';
    }
    case 'lunch':
    case 'break':
    case 'before-class':
    case 'upcoming-lab':
    case 'next-class':
      return snap.nextStartMs ? `at ${E.fmtTime(snap.next.start)}` : '';
    default:
      return '';
  }
}

function heroMarkup(snap, now) {
  if (snap.holiday) {
    return `
      <div class="hero glass sheen glass-edge" id="heroCard">
        <div class="hero-orb"></div>
        <div class="hero-kicker">${icon('vacation')} HOLIDAY MODE</div>
        <div class="hero-title">${esc(snap.holidayLabel || 'Day Off')}
          <small>Classes and reminders are paused for today.</small>
        </div>
        <div class="countdown-sub" style="margin-top:14px">Switch it off from <strong>Settings → Holiday mode</strong> when college resumes.</div>
      </div>`;
  }
  if (snap.next) {
    const p = snap.next;
    const ms = E.periodMs(snap.date, p);
    const lab = p.type === 'lab' || p.type === 'labContd';
    // Practicals are stored as lab + labContd halves; always present the
    // MERGED session so this card and "TODAY'S PRACTICAL" agree
    // (3:00 PM – 4:30 PM · 90 min, never 3:00 – 3:45 · 45 min).
    const session = lab ? E.sessionForSlot(snap, p) : null;
    const ongoing = Boolean(session && now.getTime() >= session.startMs && now.getTime() < session.endMs);
    const range = session ? E.fmtRange(session) : E.fmtRange(p);
    const mins = session ? Math.round((session.endMs - session.startMs) / 60000) : E.durationMin(p);
    const title = session ? `${session.subjects.join(' + ')} Laboratory` : E.periodTitle(p);
    const batches = p.groups && p.groups.length
      ? p.groups.map((g) => `<span class="meta-chip"><b>${esc(g.batch || '')}</b> ${esc(g.subject)}</span>`).join('')
      : '';
    const fac = p.faculty ? `<span class="meta-chip">${icon('users')} Faculty <strong>${esc(p.faculty)}</strong></span>` : '';
    return `
      <div class="hero glass sheen glass-edge" id="heroCard">
        <div class="hero-orb"></div>
        <div class="hero-kicker">${icon('clock')} ${ongoing ? 'PRACTICAL IN PROGRESS' : lab ? 'NEXT PRACTICAL' : 'NEXT CLASS'}</div>
        <div class="hero-title">${esc(title)}
          <small>${DAY_LABELS[snap.dayKey]} · ${esc(range)}</small>
        </div>
        <div class="hero-meta">
          ${badge(p.type)}
          ${fac}
          <span class="meta-chip">${icon('zap')} ${mins} min</span>
          ${batches}
        </div>
        <div class="countdown">
          <span class="countdown-num" id="cdNum">–</span>
          <span class="countdown-unit" id="cdUnit"></span>
        </div>
        <div class="countdown-sub" id="cdSub"></div>
      </div>`;
  }

  const ncd = nextCollegeDay(now);
  const sub = ncd
    ? `Next college day · <strong>${DAY_LABELS[ncd.key]}</strong>${ncd.first ? ` · first class ${E.fmtTime(ncd.first.start)} (${esc(E.displayName(ncd.first))})` : ''}`
    : 'Your timetable has no upcoming classes.';
  return `
    <div class="hero glass sheen glass-edge" id="heroCard">
      <div class="hero-orb"></div>
      <div class="hero-kicker">${icon('check')} ${snap.weekend ? 'WEEKEND' : snap.holiday ? 'DAY OFF' : 'DAY COMPLETE'}</div>
      <div class="hero-title">${snap.weekend ? 'No College Today' : snap.holiday ? 'Enjoy Your Holiday' : 'College Finished'}
        <small>${snap.periods.length ? 'All classes for today are done.' : 'Nothing scheduled for today.'}</small>
      </div>
      <div class="countdown-sub" style="margin-top:14px">${sub}</div>
    </div>`;
}

function classRowMarkup(ann, snap) {
  const p = ann.period;
  const cls = ['class-row'];
  if (ann.status === 'completed') cls.push('is-done');
  if (ann.status === 'current') cls.push('is-current');
  if (snap.next && p.id === snap.next.id) cls.push('is-next');
  const lab = p.type === 'lab' || p.type === 'labContd';
  const subBits = [];
  if (lab && p.groups && p.groups.length) {
    subBits.push(p.groups.map((g) => `${esc(g.batch || '')} · ${esc(g.subject)}`).join('  |  '));
  } else if (p.faculty) {
    subBits.push(`Faculty ${esc(p.faculty)}`);
  }
  subBits.push(`${E.durationMin(p)} min`);
  return `
    <button class="${cls.join(' ')}" data-action="period" data-day="${snap.dayKey}" data-id="${esc(p.id)}" data-status="${ann.status}">
      <div class="row-time"><b>${esc(E.fmtTime(p.start).replace(/ (AM|PM)/, ''))}</b><small>${esc(E.fmtTime(p.end))}</small></div>
      <div class="row-main">
        <div class="row-title">${esc(E.periodTitle(p))}</div>
        <div class="row-sub">${badge(p.type)}<span class="dot"></span>${subBits.join('<span class="dot"></span>')}</div>
      </div>
      <div class="row-end">
        ${ann.status === 'completed' ? `<span class="check-orb">${icon('check')}</span>` : ''}
        ${ann.status === 'current' ? nowBadge() : ''}
      </div>
    </button>`;
}

function nowBadge() {
  return `<span class="badge" style="color:var(--tone-now);background:rgba(79,227,165,.14);border-color:rgba(79,227,165,.45)">NOW</span>`;
}

function labCardMarkup(session, snap, now) {
  const subjects = session.subjects.length ? session.subjects : ['Lab'];
  const title = `${subjects.join(' + ')} Laboratory`;
  const mins = Math.round((session.endMs - session.startMs) / 60000);
  let footLeft;
  if (now >= session.endMs) footLeft = `<strong>Completed</strong>`;
  else if (now >= session.startMs) footLeft = `<strong>In progress</strong> · ends ${E.fmtTime(session.end)}`;
  else footLeft = `<strong>Starts ${E.countdownText(session.startMs - now)}</strong>`;
  const chips = session.groups.map((g) => `
    <span class="batch-chip"><b>${esc(g.batch || '—')}</b> ${esc(subjectName(g.subject))}${g.faculty ? ` · ${esc(g.faculty)}` : ''}</span>`).join('');
  return `
    <div class="lab-card glass sheen">
      <span class="lab-badge">${icon('flask')} ${now >= session.endMs ? "TODAY'S PRACTICAL · DONE" : "TODAY'S PRACTICAL"}</span>
      <div class="lab-title">${esc(title)}</div>
      <div class="lab-time">${esc(E.fmtTime(session.start))} – ${esc(E.fmtTime(session.end))} · ${mins} minutes${session.faculty ? ` · Faculty ${esc(session.faculty)}` : ''}</div>
      <div class="batch-list">${chips}</div>
      <div class="lab-foot">
        <span>Batch: <strong>${session.groups.map((g) => `${esc(g.batch || '')} – ${esc(subjectName(g.subject))}`).join(', ') || '—'}</strong></span>
        <span>${footLeft}</span>
      </div>
    </div>`;
}

function renderHome() {
  const now = new Date();
  const key = E.dayKeyFor(now);
  const periods = key ? (store.timetable[key] || []) : [];
  const snap = E.daySnapshot(now, periods, store.holiday);
  const root = $('#screen-home');
  if (!root) return;

  const filtered = snap.periods.filter((a) => {
    if (ui.homeFilter === 'done') return a.status === 'completed';
    if (ui.homeFilter === 'left') return a.status !== 'completed';
    return true;
  });

  const status = E.stateCopy(snap);
  const stTime = statusTimeCopy(snap);

  root.innerHTML = `
    ${snap.holiday ? `
      <div class="holiday-banner glass sheen glass-edge">
        <div class="hb-icon">${icon('vacation')}</div>
        <h3>${esc(snap.holidayLabel || 'Holiday Mode')}</h3>
        <p>No classes today — reminders are paused automatically.</p>
        <button class="btn btn--ghost btn--sm" data-action="goto-settings">Manage holiday</button>
      </div>` : `
      <div class="status-card glass sheen" data-tone="${status.tone}" id="statusCard">
        <div class="status-head">
          <span class="status-orb"></span>
          <span class="status-label" id="statusLabel">${esc(status.label)}</span>
          <span class="status-time" id="statusTime"${stTime ? '' : ' hidden'}>${esc(stTime)}</span>
        </div>
        <p class="status-detail" id="statusDetail">${esc(status.detail)}</p>
      </div>`}

    ${heroMarkup(snap, now)}

    <div class="stats-row">
      <div class="stat glass-soft" data-tone="next"><div class="stat-value" id="statTotal">${snap.total}</div><div class="stat-label">Classes</div></div>
      <div class="stat glass-soft" data-tone="now"><div class="stat-value" id="statDone">${snap.completed}<em>/${snap.total}</em></div><div class="stat-label">Done</div></div>
      <div class="stat glass-soft" data-tone="lunch"><div class="stat-value" id="statLeft">${snap.remaining}</div><div class="stat-label">Left</div></div>
      <div class="stat glass-soft" data-tone="lab"><div class="stat-value" id="statLabs">${snap.todayLabs.length}</div><div class="stat-label">Practicals</div></div>
    </div>

    ${snap.todayLabs.map((s) => labCardMarkup(s, snap, now.getTime())).join('')}

    <div class="section-head">
      <h3>${icon('calendar')} ${snap.weekend || !key ? 'SCHEDULE' : "TODAY'S CLASSES"}</h3>
      <button class="link-btn" data-action="goto-week">Full week →</button>
    </div>

    ${!snap.periods.length ? `
      <div class="empty glass">
        <div class="e-icon">${icon('calendar')}</div>
        <h4>${snap.weekend ? 'Weekend — no classes' : 'No classes today'}</h4>
        <p>${snap.holiday ? 'Holiday mode is on for today.' : snap.weekend ? 'The college timetable runs Monday to Friday.' : 'Add periods from the timetable editor.'}</p>
        <button class="btn btn--ghost btn--sm" data-action="open-editor">Edit timetable</button>
      </div>` : `
      <div class="segmented glass-soft" role="tablist">
        ${[['all', 'All'], ['done', `Done ${snap.completed}`], ['left', `Left ${snap.remaining}`]].map(([id, label]) => `
          <button class="seg-btn ${ui.homeFilter === id ? 'is-active' : ''}" data-action="filter" data-filter="${id}">${label}</button>`).join('')}
      </div>
      ${filtered.length ? `
        <div class="list glass">
          ${filtered.map((a) => classRowMarkup(a, snap)).join('')}
        </div>` : `
        <div class="empty glass">
          <div class="e-icon">${icon('check')}</div>
          <h4>${ui.homeFilter === 'done' ? 'Nothing completed yet' : 'Nothing left'}</h4>
          <p>${ui.homeFilter === 'done' ? 'Finished classes will appear here.' : 'You are free — enjoy the break!'}</p>
        </div>`}
    `}
    <p class="about-line">Smart Class · <b>Liquid Glass Edition</b><br/>Timetable data stays on this device.</p>
  `;
}

function tickHome() {
  const now = new Date();
  const key = E.dayKeyFor(now);
  const periods = key ? (store.timetable[key] || []) : [];
  const snap = E.daySnapshot(now, periods, store.holiday);

  // status card
  const card = $('#statusCard');
  if (card) {
    const copy = E.stateCopy(snap);
    if (card.dataset.tone !== copy.tone) card.dataset.tone = copy.tone;
    const label = $('#statusLabel');
    if (label && label.textContent !== copy.label) label.textContent = copy.label;
    const detail = $('#statusDetail');
    if (detail && detail.textContent !== copy.detail) detail.textContent = copy.detail;
    const t = statusTimeCopy(snap);
    const timeEl = $('#statusTime');
    if (timeEl) {
      timeEl.hidden = !t;
      if (timeEl.textContent !== t) timeEl.textContent = t;
    }
  }

  // countdown — ONE gap, ONE rounding (E.minutesUntil) feeding the big
  // number, its unit and the "Starts in …" subtitle, so they can never
  // disagree (e.g. "37 MINUTES" vs "Starts in 36 minutes").
  const num = $('#cdNum');
  if (num && snap.next && snap.nextStartMs != null) {
    // A practical counts down to its MERGED session (start before it opens,
    // end while it runs) — the same source "TODAY'S PRACTICAL" renders.
    const labNext = snap.next.type === 'lab' || snap.next.type === 'labContd';
    const session = labNext ? E.sessionForSlot(snap, snap.next) : null;
    const ongoing = Boolean(session && now.getTime() >= session.startMs && now.getTime() < session.endMs);
    const targetMs = ongoing ? session.endMs : snap.nextStartMs;
    const targetHm = ongoing ? session.end : snap.next.start;
    const verb = ongoing ? 'Ends' : 'Starts';
    const ms = Math.max(0, targetMs - now.getTime());
    const mins = Math.max(1, E.minutesUntil(ms));
    let n; let u;
    if (ms >= 3600e3) {
      n = `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`;
      u = 'hrs : min';
    } else {
      n = String(mins);
      u = mins === 1 ? 'minute' : 'minutes';
    }
    if (num.textContent !== n) {
      num.textContent = n;
      num.classList.remove('tick');
      void num.offsetWidth;
      num.classList.add('tick');
    }
    const unit = $('#cdUnit');
    if (unit && unit.textContent !== u) unit.textContent = u;
    const sub = $('#cdSub');
    const subText = ms >= 3600e3
      ? `${verb} ${E.fmtDuration(mins)} from now · <strong>${esc(E.fmtTime(targetHm))}</strong>`
      : `${verb} in ${E.fmtDuration(mins)} · <strong>${esc(E.fmtTime(targetHm))}</strong>`;
    if (sub && sub.innerHTML !== subText) sub.innerHTML = subText;
  }

  // stats
  const set = (id, html) => { const el = $(id); if (el && el.innerHTML !== html) el.innerHTML = html; };
  set('#statTotal', String(snap.total));
  set('#statDone', `${snap.completed}<em>/${snap.total}</em>`);
  set('#statLeft', String(snap.remaining));
  set('#statLabs', String(snap.todayLabs.length));

  // rows
  $$('#screen-home .class-row').forEach((row) => {
    const p = periods.find((x) => x.id === row.dataset.id);
    if (!p) return;
    const st = E.statusAt(now, p, now.getTime());
    row.classList.toggle('is-done', st === 'completed');
    row.classList.toggle('is-current', st === 'current');
    row.classList.toggle('is-next', Boolean(snap.next && snap.next.id === p.id));
    const end = $('.row-end', row);
    if (end) {
      const want = `${st === 'completed' ? `<span class="check-orb">${icon('check')}</span>` : ''}${st === 'current' ? nowBadge() : ''}`;
      if (end.innerHTML !== want) end.innerHTML = want;
    }
  });
}

/* ------------------------------ WEEK screen ------------------------------ */

function weekDayTabsMarkup() {
  const now = new Date();
  const todayKey = E.dayKeyFor(now);
  return `
    <div class="day-tabs" role="tablist">
      ${DAY_KEYS.map((k) => `
        <button class="day-tab ${ui.weekDay === k ? 'is-active' : ''} ${k === todayKey ? 'is-today' : ''}" data-action="day" data-day="${k}">
          ${DAY_SHORT[k]}<span>${dayNumFor(k, now, todayKey)}</span>
        </button>`).join('')}
    </div>`;
}

function dayNumFor(k, now, todayKey) {
  if (!todayKey) {
    const idx = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5 }[k];
    const d = new Date(now.getFullYear(), now.getMonth(), 1);
    while (d.getDay() !== idx) d.setDate(d.getDate() + 1);
    return d.getDate();
  }
  const delta = (DAY_KEYS.indexOf(k) - DAY_KEYS.indexOf(todayKey) + 7) % 7;
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + delta);
  return d.getDate();
}

function ttRowMarkup(p, snap, dayKey) {
  const status = snap && dayKey === snap.dayKey ? E.statusAt(snap.date, p, snap.date.getTime()) : 'upcoming';
  const cls = ['tt-row'];
  if (status === 'completed') cls.push('is-done');
  if (status === 'current') cls.push('is-current');
  if (p.type === 'lunch' || p.type === 'break' || p.type === 'library') cls.push('is-break-row');
  const lab = p.type === 'lab' || p.type === 'labContd';
  const subBits = [];
  if (lab && p.groups && p.groups.length) {
    subBits.push(p.groups.map((g) => `<span class="faculty-tag">${g.faculty ? `<b>${esc(g.faculty)}</b>` : ''}${esc(g.batch || '')} · ${esc(g.subject)}</span>`).join(' '));
  } else if (p.faculty) {
    subBits.push(`<span class="faculty-tag"><b>${esc(p.faculty)}</b></span>`);
  } else {
    subBits.push('<span style="opacity:.6">—</span>');
  }
  return `
    <button class="${cls.join(' ')}" data-action="period" data-day="${dayKey}" data-id="${esc(p.id)}">
      <div class="tt-time">${esc(E.fmtTime(p.start).replace(/ (AM|PM)/, ''))}<small>${esc(E.fmtTime(p.end))}</small><span class="dur">${E.durationMin(p)}m</span></div>
      <div class="tt-body">
        <div class="tt-title">${esc(E.periodTitle(p))}</div>
        <div class="tt-sub">${subBits.join('')}</div>
        <div class="tt-badges">${badge(p.type)}${p.contd && p.type !== 'labContd' ? '<span class="badge badge--contd">CONTINUED</span>' : ''}${p.note ? `<span class="badge badge--counselling">COUNSELLING</span>` : ''}</div>
      </div>
    </button>`;
}

function renderWeek() {
  const root = $('#screen-week');
  if (!root) return;
  const now = new Date();
  const snap = E.daySnapshot(now, store.timetable[E.dayKeyFor(now)] || [], store.holiday);

  let body = '';
  if (ui.weekMode === 'days') {
    const periods = store.timetable[ui.weekDay] || [];
    const isToday = ui.weekDay === snap.dayKey;
    let rows = '';
    let dividerDone = false;
    periods.forEach((p) => {
      if (isToday && !dividerDone && snap.current) {
        const curIdx = periods.findIndex((x) => x.id === snap.current.id);
        if (periods.indexOf(p) === curIdx) {
          rows += `<div class="now-divider">NOW · ${esc(E.fmtTime(snap.current.start))}</div>`;
          dividerDone = true;
        }
      }
      rows += ttRowMarkup(p, isToday ? snap : null, ui.weekDay);
    });
    if (isToday && !dividerDone && snap.current) {
      rows += `<div class="now-divider">NOW · ${esc(E.fmtTime(snap.current.start))}</div>`;
    }
    body = periods.length
      ? `<div class="tt-list glass">${rows}</div>`
      : `<div class="empty glass"><div class="e-icon">${icon('calendar')}</div><h4>No periods</h4><p>${DAY_LABELS[ui.weekDay]} is empty. Use the editor to add classes.</p><button class="btn btn--ghost btn--sm" data-action="open-editor">Edit timetable</button></div>`;
  } else if (ui.weekMode === 'subjects') {
    const subs = E.subjectSummaries(store.timetable);
    body = `<div class="card-grid">${subs.map((s, i) => `
      <div class="mini-card glass sheen" style="animation-delay:${i * 40}ms">
        <h4>${esc(s.name)}${s.name !== s.code ? ` <span class="badge badge--theory">${esc(s.code)}</span>` : ''}</h4>
        <div class="sub">${s.faculty.length ? `Faculty: ${s.faculty.map((f) => `<b>${esc(f)}</b>`).join(', ')}` : 'Faculty not listed'}</div>
        <div class="slot-list">
          ${s.slots.map((sl) => `
            <div class="slot">
              <span class="day-chip">${DAY_SHORT[sl.day]}</span>
              <b>${esc(E.fmtTime(sl.period.start))}</b> – <b>${esc(E.fmtTime(sl.period.end))}</b>
              <span style="margin-left:auto">${badge(sl.period.type)}</span>
            </div>`).join('')}
        </div>
      </div>`).join('')}</div>`;
  } else {
    const facs = E.facultySummaries(store.timetable);
    body = `<div class="card-grid">${facs.map((f, i) => `
      <div class="mini-card glass sheen" style="animation-delay:${i * 40}ms">
        <div class="head-row">
          <div class="avatar">${esc(f.initials)}</div>
          <div style="min-width:0">
            <h4>${esc(f.initials)}</h4>
            <div class="sub">${f.subjects.map((s) => esc(s)).join(' · ') || '—'}</div>
          </div>
        </div>
        <div class="slot-list">
          ${f.slots.map((sl) => `
            <div class="slot">
              <span class="day-chip">${DAY_SHORT[sl.day]}</span>
              <b>${esc(E.fmtTime(sl.period.start))}</b> – <b>${esc(E.fmtTime(sl.period.end))}</b>
              <span style="margin-left:auto">${sl.isLab ? '<span class="badge badge--lab">LAB</span>' : `<span class="badge badge--theory">CLASS</span>`}</span>
            </div>`).join('')}
        </div>
      </div>`).join('')}</div>`;
  }

  root.innerHTML = `
    <div class="segmented glass-soft" role="tablist" style="margin-top:10px">
      ${[['days', 'Days'], ['subjects', 'Subjects'], ['faculty', 'Faculty']].map(([id, label]) => `
        <button class="seg-btn ${ui.weekMode === id ? 'is-active' : ''}" data-action="weekmode" data-mode="${id}">${label}</button>`).join('')}
    </div>
    ${ui.weekMode === 'days' ? weekDayTabsMarkup() : ''}
    ${body}
    ${ui.weekMode === 'days' ? `<p class="about-line">Tap any period for details · <b>${DAY_LABELS[ui.weekDay]}</b></p>` : ''}
  `;
}

function tickWeek() {
  if (ui.weekMode !== 'days') return;
  const now = new Date();
  const key = E.dayKeyFor(now);
  const snap = E.daySnapshot(now, store.timetable[key] || [], store.holiday);
  $$('#screen-week .tt-row').forEach((row) => {
    if (row.dataset.day && row.dataset.day !== key) return;
    const p = (store.timetable[row.dataset.day] || []).find((x) => x.id === row.dataset.id);
    if (!p) return;
    const st = E.statusAt(now, p, now.getTime());
    row.classList.toggle('is-done', st === 'completed');
    row.classList.toggle('is-current', st === 'current');
  });
}

/* ------------------------------ LABS screen ------------------------------ */

function renderLabs() {
  const root = $('#screen-labs');
  if (!root) return;
  const now = new Date();
  const key = E.dayKeyFor(now);
  const periods = key ? (store.timetable[key] || []) : [];
  const todayLabs = E.labSessionsOf(now, periods);
  const upcoming = E.nextLabFrom(now, store.timetable);
  const week = E.weekLabs(store.timetable);

  let hero = '';
  const live = todayLabs.find((s) => now.getTime() >= s.startMs && now.getTime() < s.endMs);
  const nextToday = todayLabs.find((s) => s.startMs > now.getTime());
  const doneToday = todayLabs.filter((s) => s.endMs <= now.getTime());

  if (live) {
    hero = labHeroMarkup({
      kicker: 'LAB IN PROGRESS',
      title: `${live.subjects.join(' + ')} Laboratory`,
      time: `${E.fmtTime(live.start)} – ${E.fmtTime(live.end)} · ends in ${E.fmtDuration(Math.max(1, E.minutesUntil(live.endMs - now.getTime())))}`,
      groups: live.groups,
      faculty: live.faculty,
    });
  } else if (nextToday) {
    hero = labHeroMarkup({
      kicker: "TODAY'S PRACTICAL",
      title: `${nextToday.subjects.join(' + ')} Laboratory`,
      time: `${E.fmtTime(nextToday.start)} – ${E.fmtTime(nextToday.end)} · starts ${E.countdownText(nextToday.startMs - now.getTime())}`,
      groups: nextToday.groups,
      faculty: nextToday.faculty,
    });
  } else if (doneToday.length) {
    const s = doneToday[doneToday.length - 1];
    hero = labHeroMarkup({
      kicker: 'PRACTICALS DONE',
      title: `${s.subjects.join(' + ')} Laboratory`,
      time: `${E.fmtTime(s.start)} – ${E.fmtTime(s.end)} · completed`,
      groups: s.groups,
      faculty: s.faculty,
    });
  } else if (upcoming) {
    hero = labHeroMarkup({
      kicker: 'NEXT PRACTICAL',
      title: `${upcoming.session.subjects.join(' + ')} Laboratory`,
      time: `${DAY_LABELS[upcoming.dayKey]} · ${E.fmtTime(upcoming.session.start)} – ${E.fmtTime(upcoming.session.end)} · ${E.countdownText(upcoming.startsInMs)}`,
      groups: upcoming.session.groups,
      faculty: upcoming.session.faculty,
    });
  } else {
    hero = `
      <div class="empty glass" style="margin-top:14px">
        <div class="e-icon">${icon('flask')}</div>
        <h4>No laboratories scheduled</h4>
        <p>Practical blocks marked in the timetable will appear here automatically.</p>
        <button class="btn btn--ghost btn--sm" data-action="open-editor">Edit timetable</button>
      </div>`;
  }

  root.innerHTML = `
    ${hero}
    <div class="section-head"><h3>${icon('flask')} THIS WEEK'S LABORATORIES</h3></div>
    ${week.length ? `
      <div class="card-grid">
        ${week.map((s, i) => {
          const mins = Math.round((E.parseHM(s.end) - E.parseHM(s.start)) || 0);
          const isToday = s.day === key;
          return `
            <div class="week-lab glass sheen" style="animation-delay:${i * 50}ms">
              <div class="head-row">
                <span class="day-chip-lg">${DAY_SHORT[s.day]}${isToday ? ' · TODAY' : ''}</span>
                <span class="when">${esc(E.fmtTime(s.start))} – ${esc(E.fmtTime(s.end))}</span>
              </div>
              <h4>${esc(s.subjects.join(' + '))} Laboratory</h4>
              <div class="meta">
                ${s.groups.map((g) => `<span class="batch-chip"><b>${esc(g.batch || '—')}</b> ${esc(subjectName(g.subject))}${g.faculty ? ` · ${esc(g.faculty)}` : ''}</span>`).join('')}
              </div>
              <div class="meta">
                <span>${icon('clock', 'inline-ic')} ${mins} min</span>
                <span>· Faculty: <strong>${esc(s.faculty || '—')}</strong></span>
                <span>· ${s.groups.map((g) => `${esc(g.batch || '')} – ${esc(subjectName(g.subject))}`).join(', ')}</span>
              </div>
            </div>`;
        }).join('')}
      </div>` : `
      <div class="empty glass"><div class="e-icon">${icon('flask')}</div><h4>Nothing this week</h4><p>Add a Lab period from the editor to enable batch tracking.</p></div>`}
    <p class="about-line">Lab detection scans for <b>Lab / Contd.</b> blocks — theory classes are never counted.</p>
  `;
}

function labHeroMarkup({ kicker, title, time, groups, faculty }) {
  return `
    <div class="lab-hero glass sheen glass-edge">
      <div class="big-flask">${icon('flask')}</div>
      <h3>${esc(kicker)}</h3>
      <div class="lab-title">${esc(title)}</div>
      <div class="lab-time">${esc(time)}</div>
      <div class="batch-list">
        ${(groups || []).map((g) => `<span class="batch-chip"><b>${esc(g.batch || '—')}</b> ${esc(subjectName(g.subject))}${g.faculty ? ` · ${esc(g.faculty)}` : ''}</span>`).join('')}
      </div>
      <div class="lab-foot">
        <span>${groups && groups.length ? `Batch: <strong>${groups.map((g) => `${esc(g.batch || '')} – ${esc(subjectName(g.subject))}`).join(', ')}</strong>` : 'No batches listed'}</span>
        <span>${faculty ? `Faculty <strong>${esc(faculty)}</strong>` : ''}</span>
      </div>
    </div>`;
}

function tickLabs() {
  // Lab hero countdowns are re-rendered on structural change only; refresh the
  // whole screen every minute so "starts in X" stays honest.
  const min = new Date().getMinutes();
  if (min !== tickLabs._last) {
    tickLabs._last = min;
    renderLabs();
  }
}

/* ----------------------------- ALERTS screen ----------------------------- */

function permState() {
  if (typeof window !== 'undefined' && window.SmartClassAndroid) return 'granted'; // Android wrapper
  if (typeof Notification === 'undefined') return 'unsupported';
  return Notification.permission; // default | granted | denied
}

function renderAlerts() {
  const root = $('#screen-alerts');
  if (!root) return;

  // Keep anything the user already typed in the custom-reminder form.
  const oldForm = root.querySelector('#customForm');
  let saved = null;
  if (oldForm) {
    const g = (n) => oldForm.elements.namedItem(n)?.value ?? '';
    const title = g('title');
    if (title) saved = { title, date: g('date'), time: g('time'), note: g('note') };
  }

  const s = store.settings;
  const perm = permState();
  const next = reminders.nextItem();

  const permCopy = {
    granted: { cls: 'is-granted', title: 'Notifications are enabled', body: 'Smart Class can alert you about classes, labs and custom reminders — even when the tab sits in the background.' },
    denied: { cls: 'is-blocked', title: 'Notifications are blocked', body: 'Open your browser’s site settings for this page and allow notifications, then tap Retry.' },
    default: { cls: '', title: 'Turn on class reminders', body: 'Get a nudge 30, 15 and 5 minutes before every class, plus a ping the moment it starts.' },
    unsupported: { cls: 'is-blocked', title: 'Notifications unsupported', body: 'This browser has no Notification API. In-app alert toasts will still appear while Smart Class is open.' },
  }[perm];

  root.innerHTML = `
    <div class="perm-card glass sheen ${permCopy.cls}">
      <div class="perm-head">
        <div class="perm-icon">${icon(perm === 'granted' ? 'bell' : 'alert')}</div>
        <div>
          <h4>${esc(permCopy.title)}</h4>
          <p>${esc(permCopy.body)}</p>
        </div>
      </div>
      <div class="perm-actions">
        ${perm !== 'granted' && perm !== 'unsupported' ? `<button class="btn btn--sm" data-action="request-perm">${icon('bell')} Enable notifications</button>` : ''}
        <button class="btn btn--ghost btn--sm" data-action="test-notif">${icon('zap')} Send test</button>
      </div>
      ${reminders.permissionNote ? `<p style="margin-top:10px;font-size:12px;color:var(--text-dim)">${esc(reminders.permissionNote)}</p>` : ''}
    </div>

    ${next ? `
      <div class="next-up glass-soft">
        <span class="pulse"></span>
        <div>
          <b>${esc(next.title)}</b>
          <span>${esc(next.body)} · ${new Date(next.at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span>
        </div>
      </div>` : `
      <div class="next-up glass-soft">
        <span class="pulse" style="background:radial-gradient(circle at 32% 30%,#fff,var(--tone-calm) 55%);box-shadow:0 0 18px rgba(var(--tone-calm-rgb),.7)"></span>
        <div><b>Nothing scheduled</b><span>${s.enabled ? 'All upcoming reminders have fired or are paused.' : 'Reminders are switched off.'}</span></div>
      </div>`}

    <div class="section-head"><h3>${icon('sliders')} REMINDER SETTINGS</h3></div>
    <div class="settings-card glass">
      ${settingRow({ icon: 'bell', tone: 'tone-now', title: 'All reminders', sub: 'Master switch for every notification', control: switchMarkup(s.enabled, 'toggle-setting', { key: 'enabled' }) })}
      ${settingRow({ icon: 'clock', tone: '', title: 'Class countdown', sub: '30 / 15 / 5 min before + start time', control: switchMarkup(s.classReminders, 'toggle-setting', { key: 'classReminders' }) })}
      ${settingRow({ icon: 'flask', tone: 'tone-lab', title: 'Laboratory alerts', sub: 'Evening-before + morning lab count', control: switchMarkup(s.labReminders, 'toggle-setting', { key: 'labReminders' }) })}
      ${settingRow({ icon: 'sparkle', tone: 'tone-lunch', title: 'Custom reminders', sub: `${store.custom.filter((c) => c.enabled).length} active`, control: switchMarkup(s.customEnabled, 'toggle-setting', { key: 'customEnabled' }) })}
      <div style="padding:4px 12px 6px;font-size:10.5px;font-weight:780;letter-spacing:.14em;text-transform:uppercase;color:var(--text-faint)">Class reminder timing</div>
      <div class="offset-chips">
        ${E.CLASS_OFFSETS.map((m) => `
          <button class="offset-chip ${s.offsets[m] ? 'is-on' : ''}" data-action="toggle-offset" data-offset="${m}">
            ${m === 0 ? 'At start' : `${m} min before`}
          </button>`).join('')}
      </div>
    </div>

    <div class="section-head"><h3>${icon('plus')} CUSTOM REMINDERS</h3></div>
    <form class="custom-form glass" id="customForm" novalidate>
      <div class="field">
        <label for="crTitle">Title</label>
        <input id="crTitle" name="title" type="text" maxlength="80" placeholder="Submit assignment" required />
      </div>
      <div class="field-row">
        <div class="field">
          <label for="crDate">Date</label>
          <input id="crDate" name="date" type="date" value="${E.ymd(new Date())}" required />
        </div>
        <div class="field">
          <label for="crTime">Time</label>
          <input id="crTime" name="time" type="time" value="09:00" required />
        </div>
      </div>
      <div class="field">
        <label for="crNote">Note (optional)</label>
        <textarea id="crNote" name="note" maxlength="140" placeholder="Anything to remember"></textarea>
      </div>
      <div class="field"><p class="err" id="crErr" hidden></p></div>
      <button class="btn btn--block" type="submit">${icon('plus')} Add reminder</button>
    </form>

    ${store.custom.length ? `
      <div class="card-grid">
        ${store.custom.map((c) => `
          <div class="custom-item glass-soft ${c.enabled ? '' : 'is-off'}">
            <div class="ci-body">
              <b>${esc(c.title)}</b>
              <span>${esc(c.date)} · ${esc(E.fmtTime(c.time))}${c.note ? ` — ${esc(c.note)}` : ''}</span>
            </div>
            ${switchMarkup(c.enabled, 'toggle-custom', { id: c.id })}
            <button class="er-del" data-action="del-custom" data-id="${c.id}" aria-label="Delete">${icon('trash')}</button>
          </div>`).join('')}
      </div>` : ''}

    <div class="section-head">
      <h3>${icon('bell')} NOTIFICATION CENTER</h3>
      ${store.history.length ? `<button class="link-btn" data-action="clear-history">Clear</button>` : ''}
    </div>
    ${store.history.length ? `
      <div class="history-list">
        ${store.history.map((h) => `
          <div class="history-item glass-soft" data-cat="${esc(h.category)}">
            <span class="h-dot"></span>
            <div class="h-body">
              <b>${esc(h.title)}</b>
              <p>${esc(h.body)}</p>
              <time>${new Date(h.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}${h.delivered ? '' : ' · <span class="undelivered">in-app only</span>'}</time>
            </div>
          </div>`).join('')}
      </div>` : `
      <div class="empty glass">
        <div class="e-icon">${icon('bell')}</div>
        <h4>No notifications yet</h4>
        <p>When reminders fire they land here with a full history — nothing is faked.</p>
      </div>`}
    <p class="about-line">Reminders are scheduled locally. <b>Keep a tab open</b> (or the installed app) so they can fire on time;<br/>missed “starts now” pings are delivered the next time you open Smart Class.</p>
  `;

  if (saved) {
    const form = root.querySelector('#customForm');
    if (form) {
      for (const [k, v] of Object.entries(saved)) {
        const field = form.elements.namedItem(k);
        if (field) field.value = v;
      }
    }
  }
}

function settingRow({ icon: ic, tone = '', title, sub, control = '', action = '', chevron = false }) {
  const tag = action ? 'button' : 'div';
  return `
    <${tag} class="set-row ${action ? 'tappable' : ''}" ${action ? `data-action="${action}"` : ''}>
      <span class="set-icon ${tone}">${icon(ic)}</span>
      <span class="set-text"><b>${esc(title)}</b><span>${sub}</span></span>
      ${control}
      ${chevron ? icon('chevron-r', 'chev') : ''}
    </${tag}>`;
}

function switchMarkup(on, action, data = {}) {
  const attrs = Object.entries(data).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ');
  return `<button class="switch ${on ? 'is-on' : ''}" role="switch" aria-checked="${on}" data-action="${action}" ${attrs}></button>`;
}

function tickAlerts() {
  // "next up" ages quickly; refresh the screen once a minute while visible —
  // but never yank focus out of the custom-reminder form mid-typing.
  const min = new Date().getMinutes();
  if (min !== tickAlerts._last) {
    tickAlerts._last = min;
    const active = document.activeElement;
    if (active && active.closest && active.closest('#customForm')) return;
    renderScreen(ui.tab);
  }
}

/* ---------------------------- SETTINGS screen ---------------------------- */

function renderSettings() {
  const root = $('#screen-settings');
  if (!root) return;
  const hol = store.holiday;
  const theme = store.theme;
  root.innerHTML = `
    <div class="section-head" style="margin-top:12px"><h3>${icon('sun')} APPEARANCE</h3></div>
    <div class="settings-card glass">
      <div style="padding:12px 12px 4px">
        <div class="segmented glass-soft" style="margin-top:0">
          ${[['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([id, label]) => `
            <button class="seg-btn ${theme === id ? 'is-active' : ''}" data-action="theme" data-theme="${id}">${label}</button>`).join('')}
        </div>
        <p style="margin-top:10px;font-size:12px;color:var(--text-dim)">Auto follows your phone’s light / dark mode. Glass adapts its refraction automatically.</p>
      </div>
    </div>

    <div class="section-head"><h3>${icon('vacation')} HOLIDAY MODE</h3></div>
    <div class="settings-card glass">
      ${settingRow({
        icon: 'vacation',
        tone: 'tone-holiday',
        title: 'Holiday mode',
        sub: hol.enabled ? `On for ${esc(hol.date)}` : 'Pause classes & reminders for a day',
        control: switchMarkup(hol.enabled, 'toggle-holiday'),
      })}
      ${hol.enabled ? `
        <div style="padding:4px 12px 14px;display:grid;gap:10px">
          <div class="field-row">
            <div class="field">
              <label for="holDate">Date</label>
              <input id="holDate" type="date" value="${esc(hol.date)}" data-action="holiday-date" />
            </div>
            <div class="field">
              <label for="holLabel">Label</label>
              <input id="holLabel" type="text" maxlength="40" placeholder="Diwali break" value="${esc(hol.label || '')}" data-action="holiday-label" />
            </div>
          </div>
          <p class="hint" style="font-size:11.5px;color:var(--text-faint)">On the holiday date the dashboard shows a day-off card and class/lab reminders are suppressed.</p>
        </div>` : ''}
    </div>

    <div class="section-head"><h3>${icon('edit')} TIMETABLE</h3></div>
    <div class="settings-card glass">
      ${settingRow({ icon: 'edit', tone: '', title: 'Edit timetable', sub: 'Change times, subjects, faculty, labs & batches', action: 'open-editor', chevron: true })}
      ${settingRow({ icon: 'refresh', tone: 'tone-now', title: 'Reset to college default', sub: 'Restore the original Mon–Fri sheet', action: 'reset-timetable', chevron: true })}
      ${settingRow({ icon: 'bell', tone: 'tone-lab', title: 'Notification settings', sub: 'Permissions, timing & history', action: 'goto-alerts', chevron: true })}
    </div>

    <div class="section-head"><h3>${icon('shield')} DATA & PRIVACY</h3></div>
    <div class="settings-card glass">
      ${settingRow({ icon: 'info', tone: '', title: 'Storage', sub: store.lastError ? esc(store.lastError) : 'Everything is saved locally on this device', control: '' })}
      ${settingRow({ icon: 'trash', tone: 'tone-danger', title: 'Reset all data', sub: 'Timetable, reminders, history — back to fresh', action: 'reset-all', chevron: true })}
    </div>

    <p class="about-line">
      <b>Smart Class</b> · Liquid Glass Edition<br/>
      Offline-first PWA · no accounts · no tracking · no network calls<br/>
      Timetable, settings & history live in your browser storage
    </p>
  `;
}

/* --------------------------------- sheets -------------------------------- */

function openSheet(title, html) {
  const sheet = $('#sheet');
  const backdrop = $('#sheetBackdrop');
  $('#sheetTitle').textContent = title;
  $('#sheetBody').innerHTML = html;
  sheet.hidden = false;
  backdrop.hidden = false;
  requestAnimationFrame(() => {
    sheet.classList.add('is-open');
    backdrop.classList.add('is-open');
  });
}

function closeSheet() {
  const sheet = $('#sheet');
  const backdrop = $('#sheetBackdrop');
  sheet.classList.remove('is-open');
  backdrop.classList.remove('is-open');
  ui.editor = null;
  setTimeout(() => {
    sheet.hidden = true;
    backdrop.hidden = true;
    $('#sheetBody').innerHTML = '';
  }, 420);
}

function openPeriodSheet(dayKey, periodId) {
  const p = (store.timetable[dayKey] || []).find((x) => x.id === periodId);
  if (!p) return;
  const now = new Date();
  const isToday = E.dayKeyFor(now) === dayKey;
  const status = isToday ? E.statusAt(now, p, now.getTime()) : null;
  const lab = p.type === 'lab' || p.type === 'labContd';

  const rows = [
    ['Day', DAY_LABELS[dayKey]],
    ['Time', E.fmtRange(p)],
    ['Duration', `${E.durationMin(p)} minutes`],
    ['Type', E.typeMeta(p.type).label],
    ['Faculty', p.faculty || (p.groups ? p.groups.map((g) => g.faculty).filter(Boolean).join(', ') || '—' : '—')],
    ...(isToday ? [['Status', status === 'completed' ? 'Completed ✓' : status === 'current' ? 'Happening now' : 'Upcoming']] : []),
    ...(p.note ? [['Note', p.note]] : []),
  ];

  openSheet(E.periodTitle(p) || 'Period', `
    <div class="detail-hero">
      ${badge(p.type)}
      <h3>${esc(E.periodTitle(p))}</h3>
      <p>${DAY_LABELS[dayKey]} · ${esc(E.fmtRange(p))}</p>
    </div>
    ${lab && p.groups && p.groups.length ? `
      <div class="batch-list" style="justify-content:center;margin-top:14px">
        ${p.groups.map((g) => `<span class="batch-chip"><b>${esc(g.batch || '—')}</b> ${esc(subjectName(g.subject))}${g.faculty ? ` · ${esc(g.faculty)}` : ''}</span>`).join('')}
      </div>` : ''}
    <div class="detail-rows">
      ${rows.map(([k, v]) => `<div class="detail-row"><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`).join('')}
    </div>
    <div class="editor-actions">
      <button class="btn btn--ghost" data-action="open-editor" data-day="${dayKey}">${icon('edit')} Edit this day</button>
      <button class="btn" data-action="close-sheet">Done</button>
    </div>
  `);
}

/* --------------------------- timetable editor ---------------------------- */

function openEditorSheet(day) {
  const draft = JSON.parse(JSON.stringify(store.timetable));
  ui.editor = { day: day || ui.weekDay || 'mon', draft, error: null };
  renderEditorSheet();
}

function renderEditorSheet() {
  const ed = ui.editor;
  if (!ed) return;
  const periods = ed.draft[ed.day] || [];
  openSheet('Edit Timetable', `
    <div class="editor-day-tabs">
      ${DAY_KEYS.map((k) => `
        <button class="day-tab ${ed.day === k ? 'is-active' : ''}" data-action="ed-day" data-day="${k}" style="flex:none;min-width:58px">
          ${DAY_SHORT[k]}<span>${(ed.draft[k] || []).length} rows</span>
        </button>`).join('')}
    </div>
    ${ed.error ? `<div class="detail-row" style="border-color:rgba(255,125,146,.5);color:var(--danger);margin-bottom:10px"><span class="v" style="text-align:left">${esc(ed.error)}</span></div>` : ''}
    <div class="editor-list">
      ${periods.map((p, i) => editorRowMarkup(p, i)).join('') || '<p style="color:var(--text-dim);font-size:13.5px;padding:8px 2px">No periods yet — add the first one below.</p>'}
    </div>
    <div class="editor-actions">
      <button class="btn btn--ghost" data-action="ed-add">${icon('plus')} Add period</button>
      <button class="btn btn--ghost" data-action="ed-reset-day">${icon('refresh')} Reset day</button>
    </div>
    <div class="editor-actions">
      <button class="btn" data-action="ed-save">${icon('check')} Save changes</button>
      <button class="btn btn--ghost" data-action="close-sheet">Cancel</button>
    </div>
    <p class="about-line">Changes save to this device only and reschedule reminders instantly.</p>
  `);
}

function editorRowMarkup(p, i) {
  const isLab = p.type === 'lab' || p.type === 'labContd';
  return `
    <div class="editor-row glass-soft">
      <div class="er-head">
        <span class="er-idx">#${i + 1}</span>
        ${badge(p.type)}
        <button class="er-del" data-action="ed-del" data-idx="${i}" aria-label="Remove period">${icon('trash')}</button>
      </div>
      <div class="field-row">
        <div class="field"><label>Start</label><input type="time" value="${esc(p.start)}" data-ed-idx="${i}" data-ed-field="start" /></div>
        <div class="field"><label>End</label><input type="time" value="${esc(p.end)}" data-ed-idx="${i}" data-ed-field="end" /></div>
      </div>
      <div class="field-row">
        <div class="field"><label>Subject</label><input type="text" maxlength="60" value="${esc(p.subject || '')}" placeholder="PHY" data-ed-idx="${i}" data-ed-field="subject" /></div>
        <div class="field"><label>Faculty</label><input type="text" maxlength="24" value="${esc(p.faculty || '')}" placeholder="DA" data-ed-idx="${i}" data-ed-field="faculty" /></div>
      </div>
      <div class="field">
        <label>Type</label>
        <select data-ed-idx="${i}" data-ed-field="type">
          ${PERIOD_TYPES.map((t) => `<option value="${t.id}" ${p.type === t.id ? 'selected' : ''}>${t.label}</option>`).join('')}
        </select>
      </div>
      ${isLab ? `
        <div class="field">
          <label>Lab batches</label>
          ${(p.groups || []).map((g, gi) => `
            <div class="field-row" style="grid-template-columns:1.2fr .7fr .7fr auto;gap:6px;align-items:center;margin-bottom:6px">
              <input type="text" maxlength="40" value="${esc(g.subject)}" placeholder="Subject" data-ed-idx="${i}" data-ed-gi="${gi}" data-ed-gfield="subject" />
              <input type="text" maxlength="12" value="${esc(g.batch || '')}" placeholder="B1" data-ed-idx="${i}" data-ed-gi="${gi}" data-ed-gfield="batch" />
              <input type="text" maxlength="24" value="${esc(g.faculty || '')}" placeholder="Faculty" data-ed-idx="${i}" data-ed-gi="${gi}" data-ed-gfield="faculty" />
              <button class="er-del" data-action="ed-del-group" data-idx="${i}" data-gi="${gi}" aria-label="Remove batch">${icon('x')}</button>
            </div>`).join('')}
          <button class="btn btn--ghost btn--sm" data-action="ed-add-group" data-idx="${i}" style="margin-top:2px">${icon('plus')} Add batch</button>
        </div>` : ''}
    </div>`;
}

function validateEditor() {
  const ed = ui.editor;
  if (!ed) return false;
  for (const day of DAY_KEYS) {
    for (const [i, p] of (ed.draft[day] || []).entries()) {
      const s = E.parseHM(p.start);
      const e = E.parseHM(p.end);
      if (s == null || e == null) {
        ed.error = `${DAY_LABELS[day]} row ${i + 1}: invalid time.`;
        ed.day = day;
        return false;
      }
      if (e <= s) {
        ed.error = `${DAY_LABELS[day]} row ${i + 1}: end must be after start.`;
        ed.day = day;
        return false;
      }
      if (CLASS_TYPES.has(p.type) && !String(p.subject || '').trim() && !(p.groups && p.groups.length)) {
        ed.error = `${DAY_LABELS[day]} row ${i + 1}: subject is required.`;
        ed.day = day;
        return false;
      }
    }
  }
  ed.error = null;
  return true;
}

function saveEditor() {
  if (!validateEditor()) {
    renderEditorSheet();
    announce(ui.editor.error, 'err');
    return;
  }
  const ok = store.setTimetable(ui.editor.draft);
  if (!ok) {
    announce(store.lastError || 'Could not save timetable', 'err');
    return;
  }
  bumpData();
  closeSheet();
  announce('Timetable saved — reminders rescheduled', 'ok');
  reminders.reschedule();
}

function bumpData() {
  ui.dataVersion += 1;
  refresh();
}

/* ------------------------------ navigation -------------------------------- */

const SCREENS = {
  attendance: createAttendanceScreen({
    store,
    getContainer: () => $('#screen-attendance'),
    toast: (msg, kind) => showToast(msg, kind),
  }),
  home: { render: renderHome, tick: tickHome },
  week: { render: renderWeek, tick: tickWeek },
  labs: { render: renderLabs, tick: tickLabs },
  alerts: { render: renderAlerts, tick: tickAlerts },
  settings: { render: renderSettings, tick: null },
};

function switchTab(name) {
  if (!SCREENS[name] || switching) return;
  if (name === ui.tab) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  switching = true;
  const cur = $(`.screen[data-screen="${ui.tab}"]`);
  const next = $(`.screen[data-screen="${name}"]`);
  if (cur) cur.classList.add('is-leaving');
  setTimeout(() => {
    if (cur) cur.classList.remove('is-active', 'is-leaving');
    ui.tab = name;
    if (next) {
      next.classList.remove('is-leaving');
      next.classList.add('is-active');
    }
    $$('.tab').forEach((t) => {
      const on = t.dataset.tab === name;
      t.classList.toggle('is-active', on);
      if (on) t.setAttribute('aria-current', 'page');
      else t.removeAttribute('aria-current');
    });
    moveTabIndicator();
    if (name === 'alerts') ui.lastAlertsView = Date.now();
    renderScreen(name);
    window.scrollTo({ top: 0 });
    switching = false;
  }, 190);
}

function moveTabIndicator() {
  const ind = $('#tabIndicator');
  const active = $('.tab.is-active');
  if (!ind || !active) return;
  ind.style.width = `${active.offsetWidth}px`;
  ind.style.transform = `translateX(${active.offsetLeft - 7}px)`;
}

function renderScreen(tab) {
  try {
    SCREENS[tab].render();
  } catch (err) {
    console.error(err);
    showToast('Could not render this screen', 'err');
  }
  lastStructSig = structuralSig();
}

function refresh() {
  renderScreen(ui.tab);
}

function updateAlertsDot() {
  const dot = $('#alertsDot');
  if (!dot) return;
  const latest = store.history[0]?.at || 0;
  const unseen = latest > ui.lastAlertsView;
  dot.hidden = !(unseen && ui.tab !== 'alerts' && store.history.length);
}

/* --------------------------------- tick ---------------------------------- */

function structuralSig() {
  const now = new Date();
  const key = E.dayKeyFor(now);
  const snap = E.daySnapshot(now, key ? (store.timetable[key] || []) : [], store.holiday);
  return [
    ui.tab, ui.weekMode, ui.weekDay, ui.homeFilter, ui.dataVersion,
    snap.state, snap.current?.id || '-', snap.next?.id || '-',
    snap.completed, snap.todayLabs.length, snap.holiday,
    store.theme, store.history.length, store.custom.length,
    JSON.stringify(store.settings),
  ].join('|');
}

function tick() {
  // The clock has its own leaf loop (init).  Every period in the timetable
  // is HH:MM-granular, so dashboard state can only change when the minute
  // changes — skip the snapshot + DOM work entirely otherwise.
  const minute = new Date().getMinutes();
  if (minute === lastTickMinute) return;
  lastTickMinute = minute;
  const sig = structuralSig();
  if (sig !== lastStructSig) {
    lastStructSig = sig;
    renderScreen(ui.tab);
  } else {
    // minute rolled over: refresh countdown ("Starts in X minutes"), status
    // copy and row states without rebuilding the whole screen
    try { SCREENS[ui.tab].tick?.(); } catch (err) { console.error(err); }
  }
  updateAlertsDot();
}

/* ------------------------------ interactions ------------------------------ */

function attachRipple(e) {
  const target = e.target.closest('.btn, .glass-btn, .tab, .seg-btn, .day-tab, .stat, .offset-chip, .link-btn');
  if (!target) return;
  const rect = target.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height) * 2.2;
  const span = document.createElement('span');
  span.className = 'ripple';
  span.style.width = span.style.height = `${size}px`;
  span.style.left = `${e.clientX - rect.left - size / 2}px`;
  span.style.top = `${e.clientY - rect.top - size / 2}px`;
  target.appendChild(span);
  setTimeout(() => span.remove(), 600);
}

function handleAction(action, el, e) {
  switch (action) {
    case 'filter':
      ui.homeFilter = el.dataset.filter;
      renderScreen(ui.tab);
      break;
    case 'day':
      ui.weekDay = el.dataset.day;
      renderScreen(ui.tab);
      break;
    case 'weekmode':
      ui.weekMode = el.dataset.mode;
      renderScreen(ui.tab);
      break;
    case 'period':
      openPeriodSheet(el.dataset.day, el.dataset.id);
      break;
    case 'goto-week': switchTab('week'); break;
    case 'goto-settings': switchTab('settings'); break;
    case 'goto-alerts': switchTab('alerts'); break;
    case 'request-perm':
      reminders.requestPermission().then((res) => {
        renderScreen(ui.tab);
        announce(res === 'granted' ? 'Notifications enabled' : res === 'denied' ? 'Permission denied by browser' : 'Unsupported browser', res === 'granted' ? 'ok' : 'err');
      });
      break;
    case 'test-notif':
      reminders.testNotification().then(() => { if (ui.tab === 'alerts') renderScreen(ui.tab); });
      break;
    case 'toggle-setting': {
      const key = el.dataset.key;
      const val = !store.settings[key];
      store.patchSettings({ [key]: val });
      reminders.reschedule();
      renderScreen(ui.tab);
      const rowName = el.closest('.set-row')?.querySelector('b')?.textContent || 'Setting';
      announce(`${rowName} ${val ? 'on' : 'off'}`, 'ok');
      break;
    }
    case 'toggle-offset': {
      const m = Number(el.dataset.offset);
      const val = !store.settings.offsets[m];
      store.patchSettings({ offsets: { [m]: val } });
      reminders.reschedule();
      renderScreen(ui.tab);
      break;
    }
    case 'toggle-custom': {
      const val = !store.custom.find((c) => c.id === el.dataset.id)?.enabled;
      store.patchCustom(el.dataset.id, { enabled: val });
      reminders.reschedule();
      renderScreen(ui.tab);
      break;
    }
    case 'del-custom':
      store.removeCustom(el.dataset.id);
      reminders.reschedule();
      renderScreen(ui.tab);
      announce('Reminder deleted', 'ok');
      break;
    case 'clear-history':
      store.clearHistory();
      renderScreen(ui.tab);
      updateAlertsDot();
      break;
    case 'theme':
      store.setTheme(el.dataset.theme);
      applyTheme();
      renderScreen(ui.tab);
      break;
    case 'toggle-holiday':
      store.setHoliday({ enabled: !store.holiday.enabled });
      reminders.reschedule();
      renderScreen(ui.tab);
      announce(store.holiday.enabled ? 'Holiday mode on' : 'Holiday mode off', 'ok');
      break;
    case 'open-editor':
      openEditorSheet(el.dataset.day);
      break;
    case 'reset-timetable':
      store.resetTimetable();
      bumpData();
      reminders.reschedule();
      announce('Timetable restored to the college default', 'ok');
      break;
    case 'reset-all':
      if (el.dataset.confirm === '1') {
        store.resetAll();
        applyTheme();
        bumpData();
        reminders.reschedule();
        announce('All data reset', 'ok');
      } else {
        el.dataset.confirm = '1';
        el.closest('.set-row').querySelector('b').textContent = 'Tap again to confirm';
        setTimeout(() => {
          if (el.dataset.confirm === '1') {
            el.dataset.confirm = '';
            const b = el.closest('.set-row')?.querySelector('b');
            if (b) b.textContent = 'Reset all data';
          }
        }, 4000);
      }
      break;
    case 'close-sheet':
      closeSheet();
      break;
    case 'ed-day':
      ui.editor.day = el.dataset.day;
      ui.editor.error = null;
      renderEditorSheet();
      break;
    case 'ed-add': {
      const list = ui.editor.draft[ui.editor.day];
      list.push({
        id: `${ui.editor.day}-${Date.now().toString(36)}`,
        start: '09:00', end: '10:00', type: 'theory',
        subject: '', faculty: null, groups: null, contd: false,
      });
      ui.editor.error = null;
      renderEditorSheet();
      break;
    }
    case 'ed-del':
      ui.editor.draft[ui.editor.day].splice(Number(el.dataset.idx), 1);
      renderEditorSheet();
      break;
    case 'ed-add-group': {
      const p = ui.editor.draft[ui.editor.day][Number(el.dataset.idx)];
      p.groups = p.groups || [];
      p.groups.push({ subject: p.subject || '', batch: `B${p.groups.length + 1}`, faculty: null });
      renderEditorSheet();
      break;
    }
    case 'ed-del-group': {
      const p = ui.editor.draft[ui.editor.day][Number(el.dataset.idx)];
      p.groups.splice(Number(el.dataset.gi), 1);
      renderEditorSheet();
      break;
    }
    case 'ed-save':
      saveEditor();
      break;
    case 'ed-reset-day':
      ui.editor.draft[ui.editor.day] = JSON.parse(JSON.stringify(defaultTimetable()[ui.editor.day] || []));
      ui.editor.error = null;
      renderEditorSheet();
      announce(`${DAY_LABELS[ui.editor.day]} reset — press Save to apply`, 'ok');
      break;
    default:
      break;
  }
}

function wireEvents() {
  document.addEventListener('pointerdown', attachRipple, { passive: true });

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el) return;
    // Never swallow native behaviour of form controls (date/time pickers,
    // text fields) — their actions are handled on input/change instead.
    if (el.matches('input, select, textarea, option')) return;
    e.preventDefault();
    handleAction(el.dataset.action, el, e);
  });

  $$('.tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));
  $('#btnProfile').addEventListener('click', () => switchTab('settings'));
  $('#sheetClose').addEventListener('click', closeSheet);
  $('#sheetBackdrop').addEventListener('click', closeSheet);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet();
  });

  // editor inputs
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.dataset && t.dataset.edField != null && ui.editor) {
      const p = ui.editor.draft[ui.editor.day][Number(t.dataset.edIdx)];
      if (!p) return;
      const f = t.dataset.edField;
      if (f === 'start' || f === 'end') p[f] = t.value;
      else if (f === 'subject') p.subject = t.value;
      else if (f === 'faculty') p.faculty = t.value || null;
      return;
    }
    if (t.dataset && t.dataset.edGfield != null && ui.editor) {
      const p = ui.editor.draft[ui.editor.day][Number(t.dataset.edIdx)];
      if (!p || !p.groups) return;
      const g = p.groups[Number(t.dataset.edGi)];
      if (g) g[t.dataset.edGfield] = t.value;
      return;
    }
    if (t.dataset && t.dataset.action === 'holiday-label') {
      store.setHoliday({ label: t.value });
      return;
    }
  });

  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset && t.dataset.edField === 'type' && ui.editor) {
      const p = ui.editor.draft[ui.editor.day][Number(t.dataset.edIdx)];
      if (!p) return;
      p.type = t.value;
      if ((p.type === 'lab' || p.type === 'labContd') && !p.groups) p.groups = [];
      if (p.type === 'lunch') p.subject = 'LUNCH';
      if (p.type === 'library') p.subject = 'LIB';
      renderEditorSheet();
      return;
    }
    if (t.dataset && t.dataset.action === 'holiday-date') {
      store.setHoliday({ date: t.value });
      reminders.reschedule();
      renderScreen(ui.tab);
      announce('Holiday date updated', 'ok');
    }
  });

  // custom reminder form
  document.addEventListener('submit', (e) => {
    if (e.target.id !== 'customForm') return;
    e.preventDefault();
    const fd = new FormData(e.target);
    const title = String(fd.get('title') || '').trim();
    const date = String(fd.get('date') || '');
    const time = String(fd.get('time') || '');
    const note = String(fd.get('note') || '').trim();
    const err = $('#crErr');
    const fail = (msg) => {
      if (err) { err.hidden = false; err.textContent = msg; }
    };
    if (err) err.hidden = true;
    if (!title) return fail('Please enter a title.');
    if (!date || !time) return fail('Pick a date and time.');
    const at = E.customReminderOccurrence({ date, time });
    if (at == null) return fail('That date/time looks invalid.');
    store.addCustom({ title, date, time, note, enabled: true });
    reminders.reschedule();
    renderScreen(ui.tab);
    announce(`Reminder set for ${new Date(at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`, 'ok');
  });

  window.addEventListener('resize', moveTabIndicator, { passive: true });
  window.addEventListener('focus', () => reminders.reschedule(), { passive: true });
}

/* ---------------------------------- init ---------------------------------- */

function init() {
  applyTheme();
  updateClockChrome();
  renderScreen(ui.tab);
  moveTabIndicator();
  wireEvents();
  updateAlertsDot();

  reminders.registerServiceWorker();
  reminders.start();

  // Pre-warm other screens so tab switches are instant.
  requestAnimationFrame(() => {
    ['week', 'labs', 'alerts', 'settings'].forEach((t) => {
      try { SCREENS[t].render(); } catch { /* ignore */ }
    });
    renderScreen(ui.tab);
  });

  // 1 Hz clock loop — standalone and memoized (updateClockChrome).
  setInterval(updateClockChrome, 1000);
  // Minute-level dashboard sync (see tick()).
  setInterval(tick, 1000);
}

init();
