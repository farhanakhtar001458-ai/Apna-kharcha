/* ==========================================================================
   Smart Class — reminder engine.
   Schedules real notifications for class offsets (30/15/5/0 min), lab
   heads-ups and user-made custom reminders.  Delivery order:
     1. Service Worker  registration.showNotification()  (best on Android)
     2. window Notification constructor                 (desktop fallback)
     3. in-app glass toast                              (permission denied)
   Every delivery is de-duplicated through persisted keys, logged to the
   Notification Center, and missed "class starting now" reminders are caught
   up the next time the app opens while the class is still running.
   ========================================================================== */

import { Store } from './store.js';
import {
  ymd, dayKeyFor, isHolidayOn, periodMs, buildClassReminders, buildLabReminders,
  customReminderOccurrence, displayName, fmtTime,
} from './engine.js';

const TICK_MS = 15000;          // re-evaluate the schedule every 15 s
const HORIZON_MS = 26 * 3600e3; // schedule up to 26 h ahead
const CATCHUP_MS = 2 * 3600e3;  // catch missed "starts now" up to 2 h late

export class ReminderEngine {
  /**
   * @param {object} opts
   * @param {Store} opts.store
   * @param {(title:string, body:string, opts:object)=>void} opts.onNotify
   *        always called so the Notification Center history is complete even
   *        when the OS blocks delivery.
   * @param {(msg:string, kind?:string)=>void} [opts.onToast]
   * @param {()=>void} [opts.onChange] fired after settings/history change
   */
  constructor({ store, onNotify, onToast, onChange }) {
    this.store = store;
    this.onNotify = onNotify;
    this.onToast = onToast || (() => {});
    this.onChange = onChange || (() => {});
    this.timers = new Map(); // key → timeout id
    this.tickHandle = null;
    this.swRegistration = null;
    this.permissionNote = null;
  }

  /* --------------------------- permission ------------------------------- */

  /** Native bridge present (Android wrapper) → notifications are the OS's. */
  get bridge() {
    return (typeof window !== 'undefined' && window.SmartClassAndroid) || null;
  }

  get permission() {
    if (this.bridge) return 'granted';
    return typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
  }

  async requestPermission() {
    if (this.bridge) return 'granted';
    if (typeof Notification === 'undefined') {
      this.permissionNote = 'This browser does not support notifications.';
      this.onChange();
      return 'unsupported';
    }
    if (Notification.permission === 'granted') return 'granted';
    try {
      const res = await Notification.requestPermission();
      if (res === 'granted') this.reschedule();
      this.onChange();
      return res;
    } catch (err) {
      this.permissionNote = 'Permission request failed — check browser site settings.';
      this.onChange();
      return 'denied';
    }
  }

  async registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return null;
    try {
      // Relative paths so the same bundle works at the site root and inside /dist.
      const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
      this.swRegistration = reg;
      return reg;
    } catch (err) {
      this.permissionNote = 'Offline worker unavailable — notifications still work in-app.';
      return null;
    }
  }

  /* --------------------------- scheduling -------------------------------- */

  start() {
    this.stop();
    this.reschedule();
    this.tickHandle = setInterval(() => this.reschedule(), TICK_MS);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.reschedule();
    });
  }

  stop() {
    if (this.tickHandle) clearInterval(this.tickHandle);
    this.tickHandle = null;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  /** Compute every reminder due in the next window and arm timers for them. */
  reschedule() {
    const now = Date.now();
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();

    const items = this.upcoming(now, now + HORIZON_MS);
    for (const item of items) {
      if (this.store.isFired(item.key)) continue;
      const delay = Math.max(0, item.at - now);
      const handle = setTimeout(() => this.fire(item), delay);
      this.timers.set(item.key, handle);
    }
    this.catchUp(now);
  }

  /** All reminders inside [from, to) that pass the current settings. */
  upcoming(from, to) {
    const out = [];
    const s = this.store.settings;
    if (!s.enabled) return out;

    for (let i = -1; i <= 1; i++) {
      const d = new Date(from + i * 24 * 3600e3);
      const key = dayKeyFor(d);
      if (!key) continue;
      if (isHolidayOn(d, this.store.holiday)) continue;
      const periods = this.store.timetable[key] || [];

      if (s.classReminders) {
        const offsets = Object.entries(s.offsets).filter(([, on]) => on).map(([m]) => Number(m));
        for (const item of buildClassReminders(d, periods, offsets)) out.push(item);
      }
      if (s.labReminders) {
        for (const item of buildLabReminders(d, periods, this.store.holiday)) out.push(item);
      }
    }

    if (s.customEnabled) {
      for (const c of this.store.custom) {
        if (!c.enabled) continue;
        const at = customReminderOccurrence(c);
        if (at == null) continue;
        out.push({
          key: `cus|${c.id}|${c.date}|${c.time}`,
          at,
          title: c.title,
          body: c.note || 'Custom reminder from Smart Class.',
          category: 'custom',
        });
      }
    }

    return out.filter((x) => x.at >= from && x.at < to);
  }

  /* ---------------------------- delivery --------------------------------- */

  async fire(item) {
    if (this.store.isFired(item.key)) return;
    // Holiday switcheroo: never notify for a day that became a holiday.
    if (item.category !== 'custom') {
      const d = new Date(item.at);
      if (isHolidayOn(d, this.store.holiday)) {
        this.store.markFired(item.key);
        return;
      }
    }
    this.store.markFired(item.key);
    await this.deliver(item);
  }

  async deliver(item) {
    const opts = {
      body: item.body,
      tag: item.key,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      renotify: false,
    };
    let delivered = false;
    const iconUrl = typeof document !== 'undefined'
      ? new URL('icons/icon-192.png', document.baseURI).href
      : '/icons/icon-192.png';
    try {
      // 1) Android wrapper: real status-bar notification via the JS bridge.
      if (this.bridge) {
        delivered = this.bridge.notify(item.title, item.body) !== false;
      }
      // 2) Browser: service worker → Notification constructor.
      if (!delivered && this.permission === 'granted') {
        if (this.swRegistration) {
          await this.swRegistration.showNotification(item.title, { ...opts, icon: iconUrl, badge: iconUrl });
          delivered = true;
        } else if (typeof Notification !== 'undefined') {
          new Notification(item.title, { ...opts, icon: iconUrl, badge: iconUrl });
          delivered = true;
        }
      }
    } catch (err) {
      delivered = false;
    }
    this.store.pushHistory({ at: Date.now(), title: item.title, body: item.body, category: item.category, delivered });
    this.onNotify(item.title, item.body, { ...opts, delivered });
    this.onChange();
  }

  /**
   * If the app was closed while a "class starts now" reminder passed, and the
   * class is still running, deliver it late instead of silently dropping it.
   */
  async catchUp(now) {
    const s = this.store.settings;
    if (!s.enabled || !s.classReminders || !s.offsets[0]) return;
    const items = this.upcoming(now - CATCHUP_MS, now);
    for (const item of items) {
      if (!item.key.startsWith('cls|') || !item.key.endsWith('|0')) continue;
      if (this.store.isFired(item.key)) continue;
      // Only catch up while the class itself is still in progress.
      const [, dateStr, periodId] = item.key.split('|');
      let d;
      try { d = new Date(`${dateStr}T00:00:00`); } catch { continue; }
      const key = dayKeyFor(d);
      if (!key) continue;
      const period = (this.store.timetable[key] || []).find((p) => p.id === periodId);
      if (!period) continue;
      const ms = periodMs(d, period);
      if (!ms || now > ms.end) continue;
      this.store.markFired(item.key);
      await this.deliver({ ...item, title: `Happening now: ${item.title}`, body: `${item.body} (started ${fmtTime(period.start)})` });
    }
  }

  /* ------------------------- convenience API ------------------------------ */

  async testNotification() {
    await this.requestPermission();
    await this.deliver({
      key: `test|${Date.now()}`,
      at: Date.now(),
      title: 'Smart Class is live',
      body: `Reminders are working. Next up: ${this.nextUpcomingLine()}`,
      category: 'test',
    });
    this.onToast('Test notification sent', 'ok');
  }

  nextUpcomingLine() {
    const items = this.upcoming(Date.now(), Date.now() + 7 * 24 * 3600e3)
      .filter((x) => !this.store.isFired(x.key))
      .sort((a, b) => a.at - b.at);
    const it = items[0];
    if (!it) return 'nothing scheduled';
    return `${it.title} · ${new Date(it.at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`;
  }

  /** Next class/lab reminder that has not fired yet (for the Alerts screen). */
  nextItem() {
    const items = this.upcoming(Date.now(), Date.now() + HORIZON_MS)
      .filter((x) => !this.store.isFired(x.key) && x.at > Date.now())
      .sort((a, b) => a.at - b.at);
    return items[0] || null;
  }
}

/** Convenience for tests: build the reminder set for a given date. */
export function remindersForDay(store, date) {
  const key = dayKeyFor(date);
  if (!key) return [];
  const s = store.settings;
  const offsets = Object.entries(s.offsets).filter(([, on]) => on).map(([m]) => Number(m));
  return [
    ...(s.classReminders ? buildClassReminders(date, store.timetable[key], offsets) : []),
    ...(s.labReminders ? buildLabReminders(date, store.timetable[key], store.holiday) : []),
  ];
}

export { ymd, displayName };
