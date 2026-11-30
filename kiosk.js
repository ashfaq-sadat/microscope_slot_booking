// BX53 check-in screen for the lab PC beside the microscope.
// Shows a QR code that changes every minute. Members scan it to check in / out.
// It also releases no-shows (frees the slot) and applies the no-show booking ban.
import { CONFIG } from "./config.js?v=10";
import qrcode from "./vendor/qrcode.mjs";

const $ = (s) => document.querySelector(s);
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const fmt = (m) => { const h = Math.floor(m / 60), mm = m % 60; return `${((h + 11) % 12) + 1}:${pad(mm)} ${h >= 12 ? "PM" : "AM"}`; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const tsMs = (v) => v == null ? null : typeof v === "number" ? v : v.toMillis ? v.toMillis() : v.seconds != null ? v.seconds * 1000 : null;
const minuteAt = (dateStr, min) => { const d = parseYmd(dateStr); d.setMinutes(min); return d.getTime(); };
const CI = CONFIG.checkIn, NS = CONFIG.noShowPolicy, STEP = CONFIG.stepMinutes;
const needsCheckIn = (b) => b.type === "booking" && b.date >= CI.startDate;
const noShowDue = (b, t = Date.now()) => needsCheckIn(b) && !tsMs(b.checkInAt) && t > minuteAt(b.date, b.start + CI.graceMinutes);
const lockIds = (b) => { const ids = []; for (let m = b.start; m < b.end; m += STEP) ids.push(`${b.date}_${m}`); return ids; };
const ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => { const r = crypto.getRandomValues(new Uint8Array(8)); return [...r].map((x) => ALPHA[x % ALPHA.length]).join(""); };
const DEMO = !CONFIG.firebase || String(CONFIG.firebase.apiKey).startsWith("YOUR");

$("#ksub").textContent = `${CONFIG.location} · ${CONFIG.labName}`;
$("#kfoot").textContent = `Developed & supported by ${CONFIG.developer}, ${CONFIG.provider}`;
$("#demoBanner").hidden = !DEMO;

/* ---------- backends ---------- */
function demoBackend() {
  const K = { b: "bx53-demo-bookings", m: "bx53-demo-members", k: "bx53-demo-kiosk", n: "bx53-demo-noshows", ks: "bx53-demo-kiosk-session" };
  const load = (k, d) => JSON.parse(localStorage.getItem(k) || d);
  const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  return {
    async start(cb) { cb(!!localStorage.getItem(K.ks)); },
    async setup(email, pw) { if (!CONFIG.adminEmails.includes(email) || pw !== "demo") throw new Error("Not an admin (demo password is “demo”)."); localStorage.setItem(K.ks, "1"); },
    async turnOff() { localStorage.removeItem(K.ks); },
    async publish(code, prev) { save(K.k, { code, prev, updatedAt: Date.now() }); },
    watchToday(day, cb) { const run = () => cb(load(K.b, "[]").filter((b) => b.date === day)); run(); const t = setInterval(run, 3000); window.addEventListener("storage", run); return () => clearInterval(t); },
    async releaseNoShow(b) { const n = load(K.n, "[]"); n.push({ ...b, noShowAt: Date.now(), banChecked: false }); save(K.n, n); save(K.b, load(K.b, "[]").filter((x) => x.id !== b.id)); },
    async uncheckedNoShows() { return load(K.n, "[]").filter((n) => !n.banChecked); },
    async noShowsFor(u) { return load(K.n, "[]").filter((n) => n.username === u); },
    async ban(u, until) { const ms = load(K.m, "[]"); ms.filter((m) => m.username === u && m.active).forEach((m) => { m.banUntil = until; }); save(K.m, ms); },
    async markChecked(n) { const all = load(K.n, "[]"); const x = all.find((y) => y.id === n.id); if (x) x.banChecked = true; save(K.n, all); },
  };
}

async function firebaseBackend() {
  const V = "10.12.2";
  const { initializeApp, deleteApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
  const A = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
  const F = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`);
  const app = initializeApp(CONFIG.firebase);
  const auth = A.getAuth(app);
  const db = F.getFirestore(app);
  return {
    start(cb) {
      A.onAuthStateChanged(auth, async (u) => {
        if (!u) return cb(false);
        try { const s = await F.getDoc(F.doc(db, "kiosks", u.uid)); cb(s.exists() && s.data().active === true); }
        catch { cb(false); }
      });
    },
    // Admin signs in once; we create a screen-only account for this PC and switch to it.
    async setup(email, pw) {
      if (!CONFIG.adminEmails.includes(email)) throw new Error("That email is not an admin.");
      await A.signInWithEmailAndPassword(auth, email, pw);
      const kEmail = `kiosk-${newCode().toLowerCase()}@${CONFIG.userDomain}`;
      const kPass = newCode() + newCode() + newCode();
      const tmp = initializeApp(CONFIG.firebase, "kiosk-creator-" + Date.now());
      let uid;
      try { uid = (await A.createUserWithEmailAndPassword(A.getAuth(tmp), kEmail, kPass)).user.uid; await A.signOut(A.getAuth(tmp)); }
      finally { await deleteApp(tmp); }
      await F.setDoc(F.doc(db, "kiosks", uid), { active: true, label: "Microscope PC", email: kEmail, createdAt: F.serverTimestamp(), createdBy: email });
      await A.signOut(auth);
      await A.signInWithEmailAndPassword(auth, kEmail, kPass);
    },
    async turnOff() { await A.signOut(auth); },
    async publish(code, prev) { await F.setDoc(F.doc(db, "kiosk", "current"), { code, prev, updatedAt: F.serverTimestamp() }); },
    watchToday(day, cb) {
      return F.onSnapshot(F.query(F.collection(db, "bookings"), F.where("date", "==", day)),
        (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))), (e) => console.warn(e));
    },
    async releaseNoShow(b) {
      const { id, ...rest } = b;
      const batch = F.writeBatch(db);
      batch.set(F.doc(db, "noshows", id), { ...rest, noShowAt: F.serverTimestamp(), banChecked: false });
      batch.delete(F.doc(db, "bookings", id));
      for (const lid of lockIds(b)) batch.delete(F.doc(db, "locks", lid));
      await batch.commit();
    },
    async uncheckedNoShows() {
      const s = await F.getDocs(F.query(F.collection(db, "noshows"), F.where("banChecked", "==", false)));
      return s.docs.map((d) => ({ id: d.id, ...d.data() }));
    },
    async noShowsFor(u) {
      const s = await F.getDocs(F.query(F.collection(db, "noshows"), F.where("username", "==", u)));
      return s.docs.map((d) => ({ id: d.id, ...d.data() }));
    },
    async ban(u, until) {
      const s = await F.getDocs(F.query(F.collection(db, "members"), F.where("username", "==", u)));
      const batch = F.writeBatch(db);
      s.docs.filter((d) => d.data().active).forEach((d) => batch.update(d.ref, { banUntil: F.Timestamp.fromMillis(until) }));
      await batch.commit();
    },
    async markChecked(n) { await F.updateDoc(F.doc(db, "noshows", n.id), { banChecked: true }); },
  };
}

/* ---------- screen ---------- */
let backend, code = null, prev = null, nextAt = 0, today = [], unwatch = null, day = null;
const base = new URL("./", location.href).href;

function drawQr() {
  const qr = qrcode(0, "M");
  qr.addData(`${base}?checkin=${code}`);
  qr.make();
  $("#qr").innerHTML = qr.createSvgTag({ cellSize: 8, margin: 2, scalable: true });
  $("#codeTxt").textContent = code.slice(0, 4) + "-" + code.slice(4);
}
async function rotate() {
  prev = code; code = newCode();
  try { await backend.publish(code, prev); $("#pubWarn").hidden = true; drawQr(); }
  catch (e) { code = prev; $("#pubWarn").hidden = false; $("#pubWarn").textContent = "Can't update the check-in code (" + (e.code || e.message) + "). Check the internet connection."; }
  nextAt = Date.now() + CI.codeSeconds * 1000;
}
function watchDay() {
  const d = ymd(new Date());
  if (d === day) return;
  day = d; unwatch?.(); unwatch = backend.watchToday(day, (list) => { today = list; renderToday(); });
}
function statusOf(b, now) {
  const ci = tsMs(b.checkInAt), co = tsMs(b.checkOutAt);
  if (b.type === "maintenance") return ["Maintenance", "pill noout"];
  if (co) return ["Finished", "pill att"];
  if (ci) return ["Checked in", "pill use"];
  if (!needsCheckIn(b)) return ["Booked", "pill up"];
  if (now < minuteAt(b.date, b.start - CI.earlyMinutes)) return ["Booked", "pill up"];
  if (now <= minuteAt(b.date, b.start + CI.graceMinutes)) return ["Waiting for check-in", "pill late"];
  return ["No-show", "pill ns"];
}
function renderToday() {
  const now = Date.now();
  const list = [...today].sort((a, b) => a.start - b.start);
  $("#todayTitle").textContent = "Today · " + new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  $("#todayList").innerHTML = list.length ? list.map((b) => { const [t, c] = statusOf(b, now); return `<li><span class="t">${fmt(b.start)}–${fmt(b.end)}</span><span>${esc(b.type === "maintenance" ? "Maintenance" : b.name)}</span><span class="${c}">${t}</span></li>`; }).join("")
    : `<li class="empty">No bookings today.</li>`;
  const cur = list.find((b) => now >= minuteAt(b.date, b.start - CI.earlyMinutes) && now < minuteAt(b.date, b.end));
  const nxt = list.find((b) => minuteAt(b.date, b.start) > now);
  if (cur) {
    const [t] = statusOf(cur, now);
    $("#nowBox").innerHTML = `<div class="lbl">Now</div><div class="who">${esc(cur.type === "maintenance" ? "Maintenance" : cur.name)}</div><div class="st">${fmt(cur.start)}–${fmt(cur.end)} · <b>${t}</b>${t === "Waiting for check-in" ? ` · check in by ${fmt(cur.start + CI.graceMinutes)}` : ""}</div>`;
  } else {
    $("#nowBox").innerHTML = `<div class="lbl">Now</div><div class="who">Microscope is free</div><div class="st">${nxt ? `Next: ${esc(nxt.name)} at ${fmt(nxt.start)}` : "No more bookings today."}</div>`;
  }
}
const releasing = new Set();
async function housekeeping() {
  const now = Date.now();
  for (const b of today) {
    if (!noShowDue(b, now) || releasing.has(b.id)) continue;
    releasing.add(b.id);
    try { await backend.releaseNoShow(b); } catch (e) { console.warn("release", e); }
  }
  try {
    const pending = await backend.uncheckedNoShows();
    for (const n of pending) {
      const since = ymd(new Date(now - NS.windowDays * 86400000));
      const recent = (await backend.noShowsFor(n.username)).filter((x) => x.date >= since);
      if (recent.length >= NS.limit) await backend.ban(n.username, now + NS.banDays * 86400000);
      await backend.markChecked(n);
    }
  } catch (e) { console.warn("bans", e); }
}
function tick() {
  const now = new Date();
  $("#clock").innerHTML = `${now.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true }).toUpperCase()}<small>${now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" })}</small>`;
  if (!code) return;
  const left = Math.max(0, nextAt - Date.now());
  $("#timerBar").style.width = `${(left / (CI.codeSeconds * 1000)) * 100}%`;
  if (left <= 0) rotate();
}
async function runKiosk() {
  $("#setup").hidden = true; $("#kiosk").hidden = false; $("#resetPc").hidden = false;
  try { await navigator.wakeLock?.request("screen"); } catch {}
  document.addEventListener("visibilitychange", async () => { if (document.visibilityState === "visible") { try { await navigator.wakeLock?.request("screen"); } catch {} } });
  watchDay();
  await rotate();
  setInterval(tick, 1000); tick();
  setInterval(() => { watchDay(); renderToday(); }, 30000);
  setInterval(housekeeping, 60000); housekeeping();
}

(async function boot() {
  backend = DEMO ? demoBackend() : await firebaseBackend();
  setInterval(() => { if (!code) tick(); }, 1000); tick();
  let running = false;
  backend.start((ok) => {
    if (ok && !running) { running = true; runKiosk(); }
    else if (!ok && !running) { $("#setup").hidden = false; $("#kiosk").hidden = true; }
  });
  $("#setup").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.target; $("#setupErr").textContent = ""; $("#setupBtn").disabled = true;
    try {
      await backend.setup(f.email.value.trim(), f.password.value);
      f.reset();
      if (DEMO && !running) { running = true; runKiosk(); }
    } catch (ex) {
      $("#setupErr").textContent = /invalid-credential|wrong-password/.test(ex.code || "") ? "Wrong email or password." : (ex.message || String(ex));
    } finally { $("#setupBtn").disabled = false; }
  });
  $("#resetPc").addEventListener("click", async () => {
    if ($("#resetPc").dataset.confirm !== "1") { $("#resetPc").dataset.confirm = "1"; $("#resetPc").textContent = "Click again to turn off (an admin must set it up again)"; return; }
    await backend.turnOff(); location.reload();
  });
})();
