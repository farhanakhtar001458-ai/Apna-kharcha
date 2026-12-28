/* ==========================================================================
   Smart Class — Attendance UI Module.
   Preserves the existing Liquid Glass design language, tokens and 120 FPS
   compositor-only animations.  Reuses `store.timetable` directly — never
   duplicates the subject list or fabricates campus coordinates.
   ========================================================================== */

import {
  STATUS,
  GPS_RESULT,
  istDateYmd,
  dailyTimeline,
  subjectSummary,
  overallStats,
  monthlyReport,
  parsePolygonInput,
  evaluateCampusFix,
} from './attendance-engine.js';
import { AttendanceStore } from './attendance-store.js';

const DEFAULT_SIRT_BOUNDARY = [
  { lat: 23.2860, lng: 77.4572 },
  { lat: 23.2860, lng: 77.4604 },
  { lat: 23.2832, lng: 77.4604 },
  { lat: 23.2832, lng: 77.4572 },
];

const SUBTABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'subjects', label: 'Subjects' },
  { id: 'daily', label: 'Daily' },
  { id: 'monthly', label: 'Monthly' },
  { id: 'campus', label: 'Map' },
];

const STATUS_BADGE = {
  [STATUS.PRESENT]: { cls: 'badge-ok', label: 'PRESENT' },
  [STATUS.ABSENT]: { cls: 'badge-err', label: 'ABSENT' },
  [STATUS.PENDING]: { cls: 'badge-muted', label: 'PENDING' },
  [STATUS.UNVERIFIED]: { cls: 'badge-warn', label: 'UNVERIFIED' },
};

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

export function createAttendanceScreen({ store, getContainer, toast }) {
  const attStore = new AttendanceStore();
  let subtab = 'overview';
  let selectedDate = istDateYmd();
  let calYear = Number(selectedDate.slice(0, 4));
  let calMonth = Number(selectedDate.slice(5, 7));

  function nativeBridge() {
    return typeof window !== 'undefined' && window.SmartClassAndroid?.isAvailable?.()
      ? window.SmartClassAndroid
      : null;
  }

  function campusStatusLabel() {
    if (!attStore.campus.polygonConfigured) return 'Boundary not configured';
    return attStore.monitoringEnabled ? 'Monitoring enabled' : 'Monitoring paused';
  }

  function renderOverview() {
    const records = attStore.allRecords;
    const stats = overallStats(records);
    const today = dailyTimeline(istDateYmd(), store.timetable, records);
    const todayPresent = today.filter((t) => t.status === STATUS.PRESENT).length;
    const todayAbsent = today.filter((t) => t.status === STATUS.ABSENT).length;
    const mRep = monthlyReport(calYear, calMonth, records);
    const subjects = subjectSummary(store.timetable, records).slice(0, 5);

    return `
      <div class="glass glass-edge att-hero">
        <div class="att-hero-kicker">Campus Presence · SIRT Bhopal</div>
        <div class="att-big-pct">${stats.percentage}%</div>
        <div class="att-hero-sub">
          Overall attendance · ${stats.present} present · ${stats.absent} absent · ${stats.unverified} unverified
        </div>
        <div class="att-disclaimer">
          GPS-based campus presence verification — not official college attendance.
        </div>
      </div>

      <div class="att-stats-grid">
        <div class="glass-soft att-stat"><div class="att-stat-val">${today.length}</div><div class="att-stat-lbl">Today's classes</div></div>
        <div class="glass-soft att-stat"><div class="att-stat-val">${todayPresent}</div><div class="att-stat-lbl">Attended</div></div>
        <div class="glass-soft att-stat"><div class="att-stat-val">${todayAbsent}</div><div class="att-stat-lbl">Missed</div></div>
        <div class="glass-soft att-stat"><div class="att-stat-val">${mRep.percentage}%</div><div class="att-stat-lbl">Monthly</div></div>
      </div>

      <div class="glass att-card">
        <div class="att-row-between">
          <div>
            <div class="att-card-title">Campus Location Status</div>
            <div class="att-card-sub">${esc(campusStatusLabel())}</div>
          </div>
          <span class="att-pill ${attStore.campus.polygonConfigured ? 'badge-ok' : 'badge-warn'}">
            ${attStore.campus.polygonConfigured ? 'CONFIGURED' : 'SETUP NEEDED'}
          </span>
        </div>
      </div>

      <div class="glass att-card">
        <div class="att-card-title">Subject-wise Summary</div>
        ${subjects.length ? subjects.map((s) => `
          <div class="att-row-between att-list-row">
            <div>
              <div class="att-item-title">${esc(s.subjectName)}</div>
              <div class="att-card-sub">${s.present}/${s.total} classes · ${s.unverified} unverified</div>
            </div>
            <div class="att-pct">${s.percentage}%</div>
          </div>
        `).join('') : '<div class="att-card-sub">No classes found in timetable.</div>'}
      </div>
    `;
  }

  function renderSubjects() {
    const subjects = subjectSummary(store.timetable, attStore.allRecords);
    return `
      <div class="glass att-card">
        <div class="att-card-title">Subjects (from Timetable)</div>
        <div class="att-card-sub">Automatically imported — no duplicate subject list.</div>
        ${subjects.map((s) => `
          <div class="att-row-between att-list-row">
            <div>
              <div class="att-item-title">${esc(s.subjectName)}</div>
              <div class="att-card-sub">
                Total: ${s.total} · Present: ${s.present} · Absent: ${s.absent} · Unverified: ${s.unverified}
              </div>
            </div>
            <div class="att-pct">${s.percentage}%</div>
          </div>
        `).join('')}
      </div>
    `;
  }

  function renderDaily() {
    const items = dailyTimeline(selectedDate, store.timetable, attStore.allRecords);
    return `
      <div class="glass att-card">
        <div class="att-row-between">
          <div class="att-card-title">Daily Attendance</div>
          <input type="date" id="attDateInput" class="att-date-input" value="${esc(selectedDate)}" aria-label="Select date">
        </div>
        ${items.length ? items.map((item) => {
          const b = STATUS_BADGE[item.status] || STATUS_BADGE[STATUS.PENDING];
          const markTime = item.actualVerificationAt
            ? new Date(item.actualVerificationAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : '—';
          return `
            <div class="tt-row att-timeline-row">
              <div class="att-time-col">
                <div>${esc(item.start)}</div>
                <div class="att-card-sub">${esc(item.end)}</div>
              </div>
              <div style="flex:1;min-width:0">
                <div class="att-item-title">${esc(item.subjectName)}</div>
                <div class="att-card-sub">${esc(item.geofenceResult)} · Marked: ${esc(markTime)}</div>
                <div class="att-actions-inline">
                  <button class="glass-btn att-mini-btn" data-att-override="${esc(item.scheduleId)}" data-att-subject="${esc(item.subjectId)}" data-att-name="${esc(item.subjectName)}" data-att-start="${esc(item.start)}" data-att-end="${esc(item.end)}" data-att-status="PRESENT">Present</button>
                  <button class="glass-btn att-mini-btn" data-att-override="${esc(item.scheduleId)}" data-att-subject="${esc(item.subjectId)}" data-att-name="${esc(item.subjectName)}" data-att-start="${esc(item.start)}" data-att-end="${esc(item.end)}" data-att-status="ABSENT">Absent</button>
                  <button class="glass-btn att-mini-btn" data-att-override="${esc(item.scheduleId)}" data-att-subject="${esc(item.subjectId)}" data-att-name="${esc(item.subjectName)}" data-att-start="${esc(item.start)}" data-att-end="${esc(item.end)}" data-att-status="UNVERIFIED">Unverified</button>
                </div>
              </div>
              <span class="att-pill ${b.cls}">${b.label}</span>
            </div>
          `;
        }).join('') : '<div class="att-card-sub" style="margin-top:8px">No scheduled classes for this date.</div>'}
      </div>
    `;
  }

  function renderMonthly() {
    const rep = monthlyReport(calYear, calMonth, attStore.allRecords);
    const monthName = new Date(Date.UTC(calYear, calMonth - 1, 1))
      .toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const daysInMonth = new Date(Date.UTC(calYear, calMonth, 0)).getUTCDate();
    const cells = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const ymd = `${calYear}-${String(calMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const info = rep.byDay[ymd];
      let cls = '';
      if (info?.present && !info?.absent) cls = 'att-day-ok';
      else if (info?.absent && !info?.present) cls = 'att-day-err';
      else if (info?.present && info?.absent) cls = 'att-day-mix';
      else if (info?.unverified) cls = 'att-day-warn';
      cells.push(`<button class="att-cal-cell ${cls}" data-att-pick-day="${ymd}">${d}</button>`);
    }

    return `
      <div class="glass att-card">
        <div class="att-row-between">
          <button class="glass-btn att-mini-btn" id="attPrevMonth">Prev</button>
          <div class="att-card-title">${esc(monthName)}</div>
          <button class="glass-btn att-mini-btn" id="attNextMonth">Next</button>
        </div>
        <div class="att-card-sub" style="margin-top:6px">
          ${rep.percentage}% · ${rep.present} present · ${rep.absent} absent · ${rep.unverified} unverified
          ${rep.deltaPct !== null ? ` · ${rep.deltaPct >= 0 ? '+' : ''}${rep.deltaPct}% vs prev month` : ''}
        </div>
        <div class="att-cal-grid">${cells.join('')}</div>
      </div>
    `;
  }

  function renderCampus() {
    const bridge = nativeBridge();
    const poly = attStore.campus;
    const p = attStore.policy;
    return `
      <div class="glass att-card">
        <div class="att-card-title">SIRT Campus Boundary (~11 lakh sq. ft.)</div>
        <div class="att-card-sub">
          Exact coordinates are not shipped by default. Paste a GeoJSON Polygon or JSON array of
          <code>{lat, lng}</code> vertices to verify campus presence.
        </div>
        <div class="att-card-sub" style="margin-top:6px">
          Status: <strong>${poly.polygonConfigured ? `${poly.vertices.length} vertices configured` : 'Not configured'}</strong>
          · Native GPS Bridge: <strong>${bridge ? 'Available' : 'Web fallback'}</strong>
        </div>
        <textarea id="attPolyInput" class="att-textarea" rows="5" placeholder='[{"lat": ..., "lng": ...}] or GeoJSON Polygon'>${poly.vertices.length ? esc(JSON.stringify(poly.vertices, null, 2)) : ''}</textarea>
        <div class="att-actions-inline" style="margin-top:10px">
          <button class="btn att-mini-btn" id="attSavePoly">Save Boundary</button>
          <button class="glass-btn att-mini-btn" id="attLoadDefaultPoly">Load Default SIRT Boundary</button>
          <button class="glass-btn att-mini-btn" id="attCheckFix">Check My Location</button>
          <button class="glass-btn att-mini-btn" id="attClearPoly">Clear</button>
        </div>
        <div id="attFixResult" class="att-card-sub" style="margin-top:8px"></div>
        <div id="attSettingsWrap" class="att-actions-inline" style="display:none;margin-top:6px">
          <button class="glass-btn att-mini-btn" id="attOpenSettings">Open App Settings</button>
        </div>
      </div>

      <div class="glass att-card">
        <div class="att-card-title">Attendance Policy</div>
        <div class="att-row-between att-list-row">
          <span>Min dwell time (minutes)</span>
          <input type="number" id="attDwell" class="att-num-input" min="1" max="120" value="${p.minDwellMinutes}">
        </div>
        <div class="att-row-between att-list-row">
          <span>Grace period (minutes)</span>
          <input type="number" id="attGrace" class="att-num-input" min="0" max="60" value="${p.gracePeriodMinutes}">
        </div>
        <div class="att-row-between att-list-row">
          <span>Max GPS accuracy (meters)</span>
          <input type="number" id="attMaxAcc" class="att-num-input" min="5" max="250" value="${p.maxAccuracyMeters}">
        </div>
        <div class="att-actions-inline" style="margin-top:10px">
          <button class="btn att-mini-btn" id="attSavePolicy">Save Policy</button>
        </div>
      </div>

      <div class="glass att-card">
        <div class="att-card-title">Privacy & Limitations</div>
        <div class="att-card-sub">
          Location data stays on your device. GPS alone cannot prove classroom attendance and is
          not tamper-proof. Poor accuracy, GPS off, or permission denial always marks
          <strong>UNVERIFIED</strong> — never ABSENT.
        </div>
      </div>
    `;
  }

  function render() {
    const el = getContainer();
    if (!el) return;
    let body = '';
    if (subtab === 'overview') body = renderOverview();
    else if (subtab === 'subjects') body = renderSubjects();
    else if (subtab === 'daily') body = renderDaily();
    else if (subtab === 'monthly') body = renderMonthly();
    else body = renderCampus();

    el.innerHTML = `
      <section class="screen-head">
        <h1 class="screen-title">Attendance</h1>
        <p class="screen-sub">Automated GPS campus verification</p>
      </section>
      <div class="segmented glass-soft att-seg" role="tablist" aria-label="Attendance views">
        ${SUBTABS.map((t) => `
          <button class="seg-btn ${subtab === t.id ? 'is-active' : ''}" data-att-subtab="${t.id}" role="tab" aria-selected="${subtab === t.id}">${t.label}</button>
        `).join('')}
      </div>
      ${body}
    `;

    bind(el);
  }

  function bind(el) {
    el.querySelectorAll('[data-att-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        subtab = btn.dataset.attSubtab;
        render();
      });
    });

    const dateInput = el.querySelector('#attDateInput');
    if (dateInput) {
      dateInput.addEventListener('change', () => {
        if (dateInput.value) { selectedDate = dateInput.value; render(); }
      });
    }

    el.querySelectorAll('[data-att-override]').forEach((btn) => {
      btn.addEventListener('click', () => {
        attStore.manualOverride({
          date: selectedDate,
          scheduleId: btn.dataset.attOverride,
          subjectId: btn.dataset.attSubject,
          subjectName: btn.dataset.attName,
          scheduledStart: btn.dataset.attStart,
          scheduledEnd: btn.dataset.attEnd,
        }, btn.dataset.attStatus, 'Manual update from Daily Attendance');
        toast?.(`Marked ${btn.dataset.attStatus}`, 'ok');
        render();
      });
    });

    el.querySelector('#attPrevMonth')?.addEventListener('click', () => {
      if (calMonth === 1) { calMonth = 12; calYear -= 1; } else { calMonth -= 1; }
      render();
    });
    el.querySelector('#attNextMonth')?.addEventListener('click', () => {
      if (calMonth === 12) { calMonth = 1; calYear += 1; } else { calMonth += 1; }
      render();
    });
    el.querySelectorAll('[data-att-pick-day]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedDate = btn.dataset.attPickDay;
        subtab = 'daily';
        render();
      });
    });

    el.querySelector('#attSavePoly')?.addEventListener('click', () => {
      const raw = el.querySelector('#attPolyInput')?.value || '';
      const parsed = parsePolygonInput(raw);
      if (!parsed.ok) { toast?.(parsed.error, 'err'); return; }
      attStore.setCampusPolygon(parsed.vertices);
      toast?.(`Saved ${parsed.vertices.length} boundary points`, 'ok');
      render();
    });
    el.querySelector('#attLoadDefaultPoly')?.addEventListener('click', () => {
      attStore.setCampusPolygon(DEFAULT_SIRT_BOUNDARY);
      toast?.('Loaded default SIRT Bhopal boundary (4 vertices)', 'ok');
      render();
    });
    el.querySelector('#attOpenSettings')?.addEventListener('click', () => {
      const bridge = nativeBridge();
      if (typeof bridge?.openAppSettings === 'function') bridge.openAppSettings();
    });
    el.querySelector('#attClearPoly')?.addEventListener('click', () => {
      attStore.clearCampusPolygon();
      toast?.('Campus boundary cleared', 'ok');
      render();
    });
    el.querySelector('#attSavePolicy')?.addEventListener('click', () => {
      const minDwellMinutes = Math.max(1, Number(el.querySelector('#attDwell')?.value || 15));
      const gracePeriodMinutes = Math.max(0, Number(el.querySelector('#attGrace')?.value || 10));
      const maxAccuracyMeters = Math.max(5, Number(el.querySelector('#attMaxAcc')?.value || 50));
      attStore.patchPolicy({ minDwellMinutes, gracePeriodMinutes, maxAccuracyMeters });
      toast?.('Attendance policy saved', 'ok');
    });
    el.querySelector('#attCheckFix')?.addEventListener('click', () => {
      const out = el.querySelector('#attFixResult');
      const settingsWrap = el.querySelector('#attSettingsWrap');
      if (settingsWrap) settingsWrap.style.display = 'none';

      const showFix = (fix, sourceLabel) => {
        const res = evaluateCampusFix(fix, attStore.campus.vertices, attStore.policy);
        if (out) {
          if (res.gpsResult === GPS_RESULT.NO_POLYGON) {
            out.textContent = `Got location ±${Math.round(fix.accuracyM)}m (${fix.lat.toFixed(5)}, ${fix.lng.toFixed(5)}) via ${sourceLabel}, but campus boundary is not configured yet.`;
          } else if (res.gpsResult === GPS_RESULT.LOW_ACCURACY) {
            out.textContent = `Low accuracy: ±${Math.round(fix.accuracyM)}m exceeds policy limit (${attStore.policy.maxAccuracyMeters}m). Move near a window or outdoors.`;
          } else if (res.gpsResult === GPS_RESULT.MOCK_DETECTED) {
            out.textContent = 'Mock/spoofed location detected — marked UNVERIFIED.';
          } else {
            out.textContent = `${res.gpsResult} · ±${Math.round(fix.accuracyM)}m (${fix.lat.toFixed(5)}, ${fix.lng.toFixed(5)}) via ${sourceLabel} · Policy: dwell ${attStore.policy.minDwellMinutes}m, grace ${attStore.policy.gracePeriodMinutes}m, max ±${attStore.policy.maxAccuracyMeters}m`;
          }
        }
        if (res.gpsResult === GPS_RESULT.NO_POLYGON) {
          toast?.('Configure campus boundary first', 'err');
        }
      };

      const browserFallback = () => {
        if (!navigator.geolocation) {
          if (out) out.textContent = 'Geolocation unavailable on this device.';
          return;
        }
        if (out) out.textContent = 'Requesting high-accuracy GPS…';
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            showFix({
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              accuracyM: pos.coords.accuracy,
              isMock: false,
              timestampMs: pos.timestamp || Date.now(),
            }, 'WebView GPS');
          },
          (err) => {
            if (err.code === 1) {
              if (out) out.textContent = 'App location permission denied. Grant Location permission in App Settings.';
              if (settingsWrap) settingsWrap.style.display = 'flex';
            } else if (err.code === 2) {
              if (out) out.textContent = 'Device GPS / Location appears to be turned off or unavailable.';
            } else if (err.code === 3) {
              if (out) out.textContent = 'Location request timed out. Try again outdoors with GPS on.';
            } else if (out) {
              out.textContent = `Location error: ${err.message || 'Unable to fetch GPS'}`;
            }
          },
          { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
        );
      };

      const bridge = nativeBridge();
      if (bridge && typeof bridge.getCurrentLocation === 'function') {
        if (typeof bridge.hasLocationPermission === 'function' && !bridge.hasLocationPermission()) {
          if (out) out.textContent = 'Requesting Android location permission…';
          if (settingsWrap) settingsWrap.style.display = 'flex';
          window.__smartClassLocationPermissionResult = (granted) => {
            if (granted) {
              if (settingsWrap) settingsWrap.style.display = 'none';
              el.querySelector('#attCheckFix')?.click();
            } else if (out) {
              out.textContent = 'App location permission denied. Tap "Open App Settings" to allow Location.';
            }
          };
          bridge.requestLocationPermission?.();
          return;
        }

        try {
          const nativeRes = JSON.parse(bridge.getCurrentLocation());
          if (nativeRes?.ok) {
            showFix(nativeRes, `Native ${nativeRes.provider || 'GPS'}`);
            return;
          }
          if (nativeRes?.error === 'PERMISSION_DENIED') {
            if (out) out.textContent = 'App location permission denied. Tap "Open App Settings" to allow Location.';
            if (settingsWrap) settingsWrap.style.display = 'flex';
            return;
          }
          if (nativeRes?.error === 'GPS_DISABLED') {
            if (out) out.textContent = 'Device GPS / Location is turned off. Please turn on Location.';
            return;
          }
          // TIMEOUT (no cached fix yet) -> fall back to active browser GPS request
          browserFallback();
          return;
        } catch {
          browserFallback();
          return;
        }
      }

      browserFallback();
    });
  }

  return { render, tick() {} };
}
