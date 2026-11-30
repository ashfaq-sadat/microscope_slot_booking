// Walk-in sessions: a member checks in with no booking while the microscope is free.
// Shared by the booking app (app.js) and the lab PC screen (kiosk.js) so both follow the same rules.

const fmt = (m) => { const h = Math.floor(m / 60), mm = m % 60; return `${((h + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`; };

/**
 * Work out whether a walk-in can start now and which end times are allowed.
 * @param CONFIG      the app config
 * @param dayBookings all bookings on today's date
 * @param group       member's group ("female" / "male")
 * @param weekday     0 = Sunday … 6 = Saturday
 * @param nowMin      minutes since midnight, now
 * @returns {ok:true, start, ends:[...]} or {ok:false, why}
 */
export function planWalkIn(CONFIG, dayBookings, group, weekday, nowMin) {
  const STEP = CONFIG.stepMinutes;
  if (CONFIG.closedWeekdays.includes(weekday)) return { ok: false, why: "The lab is closed today." };
  const access = (CONFIG.offDays.includes(weekday) ? CONFIG.offDayAccess : CONFIG.workdayAccess)[group];
  if (!access) return { ok: false, why: "Your group can't use the microscope today." };
  // someone who already checked out has left: their (shortened) booking only blocks the current quarter
  const cur = dayBookings.find((b) => b.start <= nowMin && nowMin < b.end && !b.checkOutAt);
  if (cur) return { ok: false, why: `The microscope is booked now (${fmt(cur.start)}–${fmt(cur.end)}).` };
  const busy = (a, b) => dayBookings.some((x) => x.start < b && a < x.end);
  let start = Math.floor(nowMin / STEP) * STEP;
  if (busy(start, start + STEP)) start += STEP;             // the previous booking ends inside this quarter
  if (start - nowMin > CONFIG.checkIn.earlyMinutes) return { ok: false, why: `The microscope is free from ${fmt(start)}.` };
  const lo = Math.max(access[0], CONFIG.dayStart), hi = Math.min(access[1], CONFIG.dayEnd);
  if (start < lo || start >= hi) return { ok: false, why: `Walk-ins for your group are possible ${fmt(lo)}–${fmt(hi)} today.` };
  const next = Math.min(hi, start + CONFIG.maxBookingMinutes, ...dayBookings.filter((b) => b.start >= start).map((b) => b.start));
  const ends = [];
  for (let e = start + STEP; e <= next; e += STEP) ends.push(e);
  if (!ends.length) return { ok: false, why: "There's no free time before the next booking." };
  return { ok: true, start, ends };
}

/** Days (yyyy-mm-dd) on which this member already holds an upcoming or ongoing booking. */
export function upcomingDays(list, username, todayStr, nowMin) {
  return new Set(list.filter((b) => b.username === username && b.type === "booking" && (b.date > todayStr || (b.date === todayStr && b.end > nowMin))).map((b) => b.date));
}

/** HTML for the walk-in form (end time + purpose). */
export function walkInFormHtml(CONFIG, plan, esc) {
  const opts = plan.ends.map((e) => `<option value="${e}">${fmt(e)} (${(e - plan.start) / 60} h)</option>`).join("");
  const pre = plan.ends.includes(plan.start + 60) ? plan.start + 60 : plan.ends[plan.ends.length - 1];
  return `<div class="walkin">
    <label>Use until <select name="wiEnd">${opts.replace(`value="${pre}"`, `value="${pre}" selected`)}</select></label>
    <label>Purpose <select name="wiPurpose" required><option value="">Choose…</option>${[...CONFIG.purposes, "Other"].map((p) => `<option>${esc(p)}</option>`).join("")}</select></label>
    <label>Specification <span class="opt">(required for “Other”)</span><input name="wiSpec" maxlength="150" placeholder="e.g. 6 gill slides, 10×" /></label>
  </div>`;
}

/** On early check-out: the new end (next 15-min mark), or null if nothing to free. */
export function earlyEnd(b, nowMin, step) {
  const e = Math.ceil(nowMin / step) * step;
  return e > b.start && e < b.end ? e : null;
}

export { fmt as fmtMin };
