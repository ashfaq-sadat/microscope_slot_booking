import { CONFIG } from "./config.js?v=12";
import { planWalkIn, upcomingDays, walkInFormHtml, earlyEnd } from "./walkin.js?v=12";

/* ---------------- helpers ---------------- */
const $ = (s) => document.querySelector(s);
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const fmt = (m) => { const h = Math.floor(m / 60), mm = m % 60; const ap = h >= 12 ? "PM" : "AM"; return `${((h + 11) % 12) + 1}:${pad(mm)} ${ap}`; };
const fmtDate = (s, opts = { weekday: "short", day: "numeric", month: "short" }) => parseYmd(s).toLocaleDateString("en-GB", opts);
const nowMin = () => { const n = new Date(); return n.getHours() * 60 + n.getMinutes(); };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const normUser = (u) => String(u || "").trim().toLowerCase();
const STEP = CONFIG.stepMinutes;
const SPAN = CONFIG.dayEnd - CONFIG.dayStart;

function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 2600);
}
function friendlyAuthError(e) {
  const c = e?.code || "";
  if (/invalid-credential|wrong-password|user-not-found|invalid-email|unknown-user/.test(c) || e?.message === "unknown-user") return "Wrong username or password.";
  if (/too-many-requests/.test(c)) return "Too many attempts. Wait a few minutes and try again.";
  if (/weak-password/.test(c)) return "Password must be at least 6 characters.";
  if (/network/.test(c)) return "No internet connection.";
  if (/operation-not-allowed/.test(c)) return "Email/Password sign-in is not enabled in Firebase.";
  return e?.message || String(e);
}
// Firestore Timestamp | ms number | {seconds} → ms (or null)
const tsMs = (v) => v == null ? null : typeof v === "number" ? v : v.toMillis ? v.toMillis() : v.seconds != null ? v.seconds * 1000 : null;
const minuteAt = (dateStr, min) => { const d = parseYmd(dateStr); d.setMinutes(min); return d.getTime(); };
const CI = CONFIG.checkIn;
const needsCheckIn = (b) => b.type === "booking" && b.date >= CI.startDate;
const checkInOpen = (b, t = Date.now()) => t >= minuteAt(b.date, b.start - CI.earlyMinutes) && t <= minuteAt(b.date, b.start + CI.graceMinutes);
const checkOutOpen = (b, t = Date.now()) => !!tsMs(b.checkInAt) && !tsMs(b.checkOutAt) && t <= minuteAt(b.date, b.end + CI.checkOutAfterEndMinutes);
const noShowDue = (b, t = Date.now()) => needsCheckIn(b) && !tsMs(b.checkInAt) && t > minuteAt(b.date, b.start + CI.graceMinutes);
const randSuffix = () => Math.random().toString(36).slice(2, 6);
const hiddenEmail = (u) => `${u}.${randSuffix()}@${CONFIG.userDomain}`;

/* ---------------- backends ---------------- */
const DEMO = !CONFIG.firebase || String(CONFIG.firebase.apiKey).startsWith("YOUR");

// Demo backend: everything in this browser's localStorage. Admin password: "demo".
function demoBackend() {
  const K = { b: "bx53-demo-bookings", m: "bx53-demo-members", s: "bx53-demo-session", k: "bx53-demo-kiosk", n: "bx53-demo-noshows" };
  const load = (k, d) => JSON.parse(localStorage.getItem(k) || d);
  const save = (k, v) => { localStorage.setItem(k, JSON.stringify(v)); fire(); };
  const subs = new Set(); let authCb = () => {};
  const fire = () => subs.forEach((s) => s());
  window.addEventListener("storage", fire);
  const current = () => {
    const s = load(K.s, "null"); if (!s) return null;
    if (s.admin) return { uid: "admin", email: s.email, isAdmin: true, member: null };
    const m = load(K.m, "[]").find((x) => x.uid === s.uid && x.active);
    return m ? { uid: m.uid, email: m.email, isAdmin: false, member: m } : null;
  };
  const mkErr = (code) => Object.assign(new Error(code), { code });
  return {
    onAuth(cb) { authCb = cb; setTimeout(() => cb(current())); },
    subscribe(from, to, cb) {
      const run = () => cb(load(K.b, "[]").filter((b) => b.date >= from && b.date <= to));
      subs.add(run); run(); return () => subs.delete(run);
    },
    async create(b) {
      const a = load(K.b, "[]");
      if (a.some((x) => x.date === b.date && x.start < b.end && b.start < x.end)) throw new Error("conflict");
      const id = randSuffix() + randSuffix();
      a.push({ ...b, id, uid: current().uid }); save(K.b, a); return id;
    },
    async remove(b) { save(K.b, load(K.b, "[]").filter((x) => x.id !== b.id)); },
    async login(u, pw) {
      if (u.includes("@")) {
        if (CONFIG.adminEmails.includes(u) && pw === "demo") { localStorage.setItem(K.s, JSON.stringify({ admin: true, email: u })); return authCb(current()); }
        throw mkErr("auth/invalid-credential");
      }
      const m = load(K.m, "[]").find((x) => x.username === normUser(u) && x.active);
      if (!m || m.password !== pw) throw mkErr("auth/invalid-credential");
      localStorage.setItem(K.s, JSON.stringify({ uid: m.uid })); authCb(current());
    },
    async logout() { localStorage.removeItem(K.s); authCb(null); },
    async changePassword(old, nw) {
      const ms = load(K.m, "[]"); const me = ms.find((x) => x.uid === current().uid);
      if (me.password !== old) throw mkErr("auth/wrong-password"); me.password = nw; save(K.m, ms);
    },
    subscribeMembers(cb) { const run = () => cb(load(K.m, "[]").filter((m) => m.active)); subs.add(run); run(); return () => subs.delete(run); },
    async addMember({ username, name, gender, password }) {
      const ms = load(K.m, "[]");
      if (ms.some((m) => m.username === username && m.active)) throw new Error(`Username “${username}” is already taken.`);
      ms.push({ uid: "u" + randSuffix() + randSuffix(), username, name, gender, password, email: hiddenEmail(username), active: true }); save(K.m, ms);
    },
    async resetPassword(m, pw) { const ms = load(K.m, "[]"); ms.find((x) => x.uid === m.uid).password = pw; save(K.m, ms); },
    async removeMember(m) { const ms = load(K.m, "[]"); ms.find((x) => x.uid === m.uid).active = false; save(K.m, ms); },
    async historyFor(username) { return load(K.b, "[]").filter((b) => b.username === username); },
    async allBookings() { return load(K.b, "[]"); },
    async allMembers() { return load(K.m, "[]"); },
    // --- check-in (the demo imitates the security rules) ---
    async memberDoc() { return current()?.member || null; },
    async checkIn(b, code) { demoStamp(b, code, "in"); },
    async checkOut(b, code) { demoStamp(b, code, "out"); },
    async noShowsFor(username) { return load(K.n, "[]").filter((n) => n.username === username); },
    async allNoShows() { return load(K.n, "[]"); },
    async forgiveNoShow(n) { save(K.n, load(K.n, "[]").filter((x) => x.id !== n.id)); },
    async liftBan(m) { const ms = load(K.m, "[]"); ms.filter((x) => x.username === m.username).forEach((x) => { x.banUntil = null; }); save(K.m, ms); },
    async releaseNoShow(b) {
      if (!noShowDue(b)) throw mkErr("permission-denied");
      const n = load(K.n, "[]"); n.push({ ...b, noShowAt: Date.now(), banChecked: false }); localStorage.setItem(K.n, JSON.stringify(n));
      save(K.b, load(K.b, "[]").filter((x) => x.id !== b.id));
    },
  };
  function demoStamp(b, code, kind) {
    const k = load(K.k, "null"), now = Date.now();
    const okCode = k && (code === k.code || code === k.prev) && now - k.updatedAt < 3 * 60000;
    const all = load(K.b, "[]"); const x = all.find((y) => y.id === b.id);
    const okTime = kind === "in" ? x && !x.checkInAt && checkInOpen(x, now) : x && checkOutOpen(x, now);
    if (!okCode || !okTime) throw mkErr("permission-denied");
    if (kind === "in") { x.checkInAt = now; x.checkInCode = code; }
    else { x.checkOutAt = now; x.checkOutCode = code; const ne = earlyEnd(x, new Date().getHours() * 60 + new Date().getMinutes(), STEP); if (ne) { x.bookedEnd = x.end; x.end = ne; } }
    save(K.b, all);
  }
}

async function firebaseBackend() {
  const V = "10.12.2";
  const { initializeApp, deleteApp } = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
  const A = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`);
  const F = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`);
  const app = initializeApp(CONFIG.firebase);
  const auth = A.getAuth(app);
  const db = F.getFirestore(app);
  const lockIds = (b) => { const ids = []; for (let m = b.start; m < b.end; m += STEP) ids.push(`${b.date}_${m}`); return ids; };

  // Create a Firebase Auth account without signing the admin out (uses a throwaway app instance)
  async function createAuthUser(email, password) {
    const tmp = initializeApp(CONFIG.firebase, "creator-" + Date.now());
    try {
      const cred = await A.createUserWithEmailAndPassword(A.getAuth(tmp), email, password);
      await A.signOut(A.getAuth(tmp));
      return cred.user.uid;
    } finally { await deleteApp(tmp); }
  }

  return {
    onAuth(cb) {
      A.onAuthStateChanged(auth, async (u) => {
        if (!u) return cb(null);
        if (u.isAnonymous) { await A.signOut(auth); return; } // leftovers from the old version
        const isAdmin = CONFIG.adminEmails.includes(u.email);
        let member = null;
        try {
          const s = await F.getDoc(F.doc(db, "members", u.uid));
          if (s.exists() && s.data().active) member = { uid: u.uid, ...s.data() };
        } catch (e) { console.warn(e); }
        if (!isAdmin && !member) { await A.signOut(auth); toast("This account has been removed. Ask the lab admin."); return cb(null); }
        cb({ uid: u.uid, email: u.email, isAdmin, member });
      });
    },
    subscribe(from, to, cb) {
      const q = F.query(F.collection(db, "bookings"), F.where("date", ">=", from), F.where("date", "<=", to));
      return F.onSnapshot(q, (snap) => cb(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
        (e) => toast("Could not load bookings: " + e.code));
    },
    async create(b) {
      const ref = F.doc(F.collection(db, "bookings"));
      const uid = auth.currentUser.uid;
      const batch = F.writeBatch(db);
      batch.set(ref, { ...b, uid, createdAt: F.serverTimestamp() });
      // One lock per 15-min step: the rules only allow creating a lock that doesn't exist yet,
      // so two people can never hold the same time even if they press "Confirm" at the same moment.
      for (const id of lockIds(b)) batch.set(F.doc(db, "locks", id), { bookingId: ref.id, uid, date: b.date, m: Number(id.split("_")[1]) });
      try { await batch.commit(); return ref.id; }
      catch (e) { if (e.code === "permission-denied") throw new Error("conflict"); throw e; }
    },
    async remove(b) {
      const batch = F.writeBatch(db);
      batch.delete(F.doc(db, "bookings", b.id));
      for (const id of lockIds(b)) batch.delete(F.doc(db, "locks", id));
      await batch.commit();
    },
    async login(u, pw) {
      let email = u;
      if (!u.includes("@")) {
        const s = await F.getDoc(F.doc(db, "usernames", normUser(u)));
        if (!s.exists()) throw Object.assign(new Error("unknown-user"), { code: "unknown-user" });
        email = s.data().email;
      }
      await A.signInWithEmailAndPassword(auth, email, pw);
    },
    async logout() { await A.signOut(auth); },
    async changePassword(old, nw) {
      const u = auth.currentUser;
      await A.reauthenticateWithCredential(u, A.EmailAuthProvider.credential(u.email, old));
      await A.updatePassword(u, nw);
    },
    subscribeMembers(cb) {
      return F.onSnapshot(F.query(F.collection(db, "members"), F.where("active", "==", true)),
        (snap) => cb(snap.docs.map((d) => ({ uid: d.id, ...d.data() }))),
        (e) => toast("Could not load members: " + e.code));
    },
    async addMember({ username, name, gender, password }) {
      const taken = await F.getDoc(F.doc(db, "usernames", username));
      if (taken.exists()) throw new Error(`Username “${username}” is already taken.`);
      const email = hiddenEmail(username);
      const uid = await createAuthUser(email, password);
      const batch = F.writeBatch(db);
      batch.set(F.doc(db, "members", uid), { username, name, gender, email, active: true, createdAt: F.serverTimestamp() });
      batch.set(F.doc(db, "usernames", username), { email, uid });
      await batch.commit();
    },
    // Without a paid server we can't overwrite someone's password, so a reset gives the member
    // a fresh account under the same username and retires the old one. Their bookings stay theirs.
    async resetPassword(m, password) {
      const email = hiddenEmail(m.username);
      const uid = await createAuthUser(email, password);
      const batch = F.writeBatch(db);
      batch.set(F.doc(db, "members", uid), { username: m.username, name: m.name, gender: m.gender, email, active: true, banUntil: m.banUntil ?? null, createdAt: F.serverTimestamp() });
      batch.update(F.doc(db, "members", m.uid), { active: false });
      batch.set(F.doc(db, "usernames", m.username), { email, uid });
      await batch.commit();
    },
    async historyFor(username) {
      const snap = await F.getDocs(F.query(F.collection(db, "bookings"), F.where("username", "==", username)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    },
    async allBookings() {
      const snap = await F.getDocs(F.collection(db, "bookings"));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    },
    async allMembers() {
      const snap = await F.getDocs(F.collection(db, "members"));
      return snap.docs.map((d) => ({ uid: d.id, ...d.data() }));
    },
    // --- check-in ---
    async memberDoc() {
      const s = await F.getDoc(F.doc(db, "members", auth.currentUser.uid));
      return s.exists() ? { uid: s.id, ...s.data() } : null;
    },
    async checkIn(b, code) {
      try { await F.updateDoc(F.doc(db, "bookings", b.id), { checkInAt: F.serverTimestamp(), checkInCode: code }); }
      catch (e) { throw Object.assign(new Error(e.code || e.message), { code: e.code }); }
    },
    async checkOut(b, code) {
      const base = { checkOutAt: F.serverTimestamp(), checkOutCode: code };
      const now = new Date(), ne = earlyEnd(b, now.getHours() * 60 + now.getMinutes(), STEP);
      if (ne) { // finished early: shorten the booking and release the rest of the slot
        try {
          const batch = F.writeBatch(db);
          batch.update(F.doc(db, "bookings", b.id), { ...base, end: ne, bookedEnd: b.end });
          for (let m = ne; m < b.end; m += STEP) batch.delete(F.doc(db, "locks", `${b.date}_${m}`));
          await batch.commit(); return;
        } catch (e) { console.warn("early release failed, plain check-out", e.code); }
      }
      try { await F.updateDoc(F.doc(db, "bookings", b.id), base); }
      catch (e) { throw Object.assign(new Error(e.code || e.message), { code: e.code }); }
    },
    async noShowsFor(username) {
      const snap = await F.getDocs(F.query(F.collection(db, "noshows"), F.where("username", "==", username)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    },
    async allNoShows() {
      const snap = await F.getDocs(F.collection(db, "noshows"));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    },
    async forgiveNoShow(n) { await F.deleteDoc(F.doc(db, "noshows", n.id)); },
    async liftBan(m) {
      const snap = await F.getDocs(F.query(F.collection(db, "members"), F.where("username", "==", m.username)));
      const batch = F.writeBatch(db);
      snap.docs.forEach((d) => batch.update(d.ref, { banUntil: null }));
      await batch.commit();
    },
    // Move a booking nobody checked in to into "noshows" and free its time
    async releaseNoShow(b) {
      const { id, ...rest } = b;
      const batch = F.writeBatch(db);
      batch.set(F.doc(db, "noshows", id), { ...rest, noShowAt: F.serverTimestamp(), banChecked: false });
      batch.delete(F.doc(db, "bookings", id));
      for (const lid of lockIds(b)) batch.delete(F.doc(db, "locks", lid));
      await batch.commit();
    },
    async removeMember(m) {
      const batch = F.writeBatch(db);
      batch.update(F.doc(db, "members", m.uid), { active: false });
      batch.delete(F.doc(db, "usernames", m.username));
      await batch.commit();
    },
  };
}

/* ---------------- state ---------------- */
let backend;
let user = null; // { uid, email, isAdmin, member: {username, name, gender} | null }
let weekStart = new Date(); weekStart.setHours(0, 0, 0, 0);
let bookings = [];
let unsub = null;
const windowCache = new Map(); // every booking from today to the end of the booking window
let unsubWindow = null;

const groupLabel = (key) => CONFIG.groups[key]?.label ?? (key === "admin" ? "Admin" : "—");
const isOffDay = (dateStr) => CONFIG.offDays.includes(parseYmd(dateStr).getDay());
const isClosed = (dateStr) => CONFIG.closedWeekdays.includes(parseYmd(dateStr).getDay());
const todayStr = () => ymd(new Date());
const maxDateStr = () => ymd(addDays(new Date(), CONFIG.bookingWindowDays - 1));
function accessFor(group, dateStr) {
  const w = (isOffDay(dateStr) ? CONFIG.offDayAccess : CONFIG.workdayAccess)[group];
  return w ? { start: w[0], end: w[1] } : null;
}
const isMine = (b) => !!user && (b.uid === user.uid || (user.member && b.username === user.member.username));
const canBook = () => !!user && (user.member || user.isAdmin);

/* ---------------- static UI ---------------- */
$("#subtitle").textContent = `${CONFIG.instrument} · ${CONFIG.labName}`;
const newUserHtml = `<b>New user?</b> Contact ${esc(CONFIG.accessContact)}, email: <a href="mailto:${esc(CONFIG.accessEmail)}?subject=${encodeURIComponent("BX53 microscope booking access")}">${esc(CONFIG.accessEmail)}</a> for your access.`;
$("#newUserNote").innerHTML = newUserHtml;
$("#footerInfo").innerHTML =
  `<div class="finfo"><span><b>Location</b> ${esc(CONFIG.location)}, ${esc(CONFIG.labName)}</span></div>` +
  `<div class="fprov">` +
  `<a href="${esc(CONFIG.providerUrl)}" target="_blank" rel="noopener"><img src="nexalyze-lab-logo.png" alt="${esc(CONFIG.provider)}" /></a>` +
  `<span>Developed &amp; supported by <b>${esc(CONFIG.developer)}</b>, ${esc(CONFIG.provider)}` +
  ` · <a href="tel:${esc(CONFIG.developerPhone)}">${esc(CONFIG.developerPhone)}</a>` +
  ` · <a href="${esc(CONFIG.providerUrl)}" target="_blank" rel="noopener">${esc(CONFIG.providerUrl.replace(/^https?:\/\//, ""))}</a></span>` +
  `</div>`;
$("#demoBanner").hidden = !DEMO;
if (DEMO) $("#demoBanner").innerHTML = 'Demo mode: data is saved only in this browser. Admin sign-in: an email from <code>adminEmails</code> with password <code>demo</code>.';
$("#legend").innerHTML =
  `<span><i class="sw" style="background:var(--sess-a)"></i>${fmt(CONFIG.dayStart)}–${fmt(CONFIG.firstHalfEnd)}: female priority (males may book free slots)</span>` +
  `<span><i class="sw" style="background:var(--sess-b)"></i>${fmt(CONFIG.firstHalfEnd)}–${fmt(CONFIG.dayEnd)} & off days: male members</span>` +
  `<span><i class="sw" style="background:var(--book-mine)"></i>Mine</span><span><i class="sw" style="background:var(--book)"></i>Booked</span>`;
$("#addGender").innerHTML = `<option value="">Group…</option>` + Object.entries(CONFIG.groups).map(([k, g]) => `<option value="${k}">${esc(g.label)}</option>`).join("");

const OTHER = "Other";
$("#purposeOpts").innerHTML = [...CONFIG.purposes, OTHER].map((p) =>
  `<label><input type="checkbox" name="purposes" value="${esc(p)}" /> ${esc(p)}</label>`).join("");
const purposeBoxes = () => [...document.querySelectorAll('#purposeOpts input[name="purposes"]')];
const checkedPurposes = () => purposeBoxes().filter((x) => x.checked).map((x) => x.value);
function updateSpecHint() {
  const other = checkedPurposes().includes(OTHER);
  $("#specHint").textContent = other ? "(required for “Other”: say what you'll do)" : "(optional: samples, no. of slides, magnification…)";
  $("#bookForm").spec.required = other;
}
$("#purposeOpts").addEventListener("change", () => { updateSpecHint(); $(".purposes").classList.remove("invalid"); $("#bookError").textContent = ""; });
// Old bookings only have a single purpose string; newer ones also store the list and the specification
const purposeList = (b) => (Array.isArray(b.purposes) && b.purposes.length ? b.purposes : [b.purpose].filter(Boolean));
const purposeShort = (b) => b.type === "maintenance" ? (b.spec || b.purpose || "") : purposeList(b).join(", ") + (b.spec ? ` · ${b.spec}` : "");

document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));

function renderMe() {
  const signedIn = !!user;
  $("#loginBtn").hidden = signedIn;
  $("#logoutBtn").hidden = !signedIn;
  $("#pwBtn").hidden = !signedIn || !user.member; // admin changes their password in Firebase
  $("#membersBtn").hidden = !user?.isAdmin;
  $("#dashBtn").hidden = !signedIn;
  $("#scanBtn").hidden = !user?.member;
  $("#meLabel").hidden = !signedIn;
  if (signedIn) {
    const who = user.member ? `${user.member.name} · ${groupLabel(user.member.gender)}` : "Lab admin";
    $("#meLabel").textContent = who + (user.isAdmin && user.member ? " · Admin" : "");
  }
  $("#newBooking").textContent = signedIn ? "+ Book a slot" : "Sign in to book";
}

/* ---------------- sign in / out ---------------- */
const lf = $("#loginForm");
function openLogin() { lf.reset(); $("#loginError").textContent = ""; $("#loginDlg").showModal(); lf.username.focus(); }
$("#loginBtn").addEventListener("click", openLogin);
lf.addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#loginSubmit").disabled = true; $("#loginError").textContent = "";
  try { await backend.login(lf.username.value.trim(), lf.password.value); $("#loginDlg").close(); toast("Signed in"); }
  catch (ex) { $("#loginError").textContent = friendlyAuthError(ex); }
  finally { $("#loginSubmit").disabled = false; }
});
$("#logoutBtn").addEventListener("click", async () => { await backend.logout(); toast("Signed out"); });

const pf = $("#pwForm");
$("#pwBtn").addEventListener("click", () => { pf.reset(); $("#pwError").textContent = ""; $("#pwDlg").showModal(); });
pf.addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#pwError"); err.textContent = "";
  if (pf.new1.value !== pf.new2.value) return (err.textContent = "The new passwords don't match.");
  $("#pwSubmit").disabled = true;
  try { await backend.changePassword(pf.old.value, pf.new1.value); $("#pwDlg").close(); toast("Password changed"); }
  catch (ex) { err.textContent = /invalid-credential|wrong-password/.test(ex.code || "") ? "Current password is wrong." : friendlyAuthError(ex); }
  finally { $("#pwSubmit").disabled = false; }
});

/* ---------------- members (admin) ---------------- */
let members = [];
let unsubMembers = null;
const af = $("#addForm");
function genPassword() {
  const words = ["slide", "lens", "focus", "stage", "prism", "cell", "gill", "scale", "fin", "algae"];
  return words[Math.floor(Math.random() * words.length)] + (1000 + Math.floor(Math.random() * 9000));
}
function showCreds(username, password, verb) {
  const text = `BX53 booking: ${location.origin + location.pathname}\nUsername: ${username}\nPassword: ${password}`;
  const box = $("#newCreds");
  box.hidden = false;
  box.innerHTML = `<span>${verb} — username <code>${esc(username)}</code> password <code>${esc(password)}</code></span><button class="ghost" type="button" id="copyCreds">Copy login message</button>`;
  $("#copyCreds").onclick = async () => { try { await navigator.clipboard.writeText(text); toast("Copied. Paste it to the member"); } catch { toast("Couldn't copy"); } };
}
function renderMembers() {
  const rows = [...members].sort((a, b) => a.name.localeCompare(b.name));
  $("#membersBody").innerHTML = rows.length ? rows.map((m) => `<tr>
    <td>${esc(m.name)}</td><td><code>${esc(m.username)}</code></td><td>${esc(groupLabel(m.gender))}</td>
    <td>${tsMs(m.banUntil) > Date.now() ? `<span class="pill ban" title="Paused until ${fmtWhen(tsMs(m.banUntil))}">paused</span><button class="link" data-unban="${m.uid}">Lift ban</button>` : ""}<button class="link" data-reset="${m.uid}">Reset password</button><button class="link del" data-del="${m.uid}">Remove</button></td></tr>`).join("")
    : `<tr><td colspan="4" class="empty">No members yet. Add the first one above.</td></tr>`;
}
$("#membersBtn").addEventListener("click", () => {
  af.reset(); $("#membersError").textContent = ""; $("#newCreds").hidden = true;
  af.password.value = genPassword();
  unsubMembers?.(); unsubMembers = backend.subscribeMembers((list) => { members = list; renderMembers(); });
  $("#membersDlg").showModal();
});
$("#membersDlg").addEventListener("close", () => { unsubMembers?.(); unsubMembers = null; });
$("#genPw").addEventListener("click", () => { af.password.value = genPassword(); });
af.addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#membersError"); err.textContent = "";
  const m = { name: af.name.value.trim(), username: normUser(af.username.value), gender: af.gender.value, password: af.password.value };
  if (!/^[a-z0-9_-]{3,20}$/.test(m.username)) return (err.textContent = "Username: 3–20 lowercase letters, numbers, - or _.");
  $("#addSubmit").disabled = true;
  try {
    await backend.addMember(m);
    showCreds(m.username, m.password, `Added ${m.name}`);
    af.reset(); af.password.value = genPassword();
  } catch (ex) { err.textContent = friendlyAuthError(ex); }
  finally { $("#addSubmit").disabled = false; }
});
$("#membersBody").addEventListener("click", async (e) => {
  const err = $("#membersError"); err.textContent = "";
  const resetId = e.target.dataset.reset, delId = e.target.dataset.del, unbanId = e.target.dataset.unban;
  const m = members.find((x) => x.uid === (resetId || delId || unbanId)); if (!m) return;
  if (unbanId) { try { await backend.liftBan(m); toast(`Ban lifted for ${m.name}`); } catch (ex) { err.textContent = friendlyAuthError(ex); } return; }
  try {
    if (resetId) {
      const pw = genPassword();
      e.target.disabled = true;
      await backend.resetPassword(m, pw);
      showCreds(m.username, pw, `New password for ${m.name}`);
    } else if (delId) {
      if (e.target.dataset.confirm !== "1") { e.target.dataset.confirm = "1"; e.target.textContent = "Click again to remove"; return; }
      await backend.removeMember(m);
      toast(`${m.name} removed`);
    }
  } catch (ex) { err.textContent = friendlyAuthError(ex); }
  finally { e.target.disabled = false; }
});

/* ---------------- dashboard ---------------- */
const dur = (b) => (b.bookedEnd ?? b.end) - b.start;
const fmtHM = (m) => { m = Math.round(m); const h = Math.floor(m / 60), mm = m % 60; return h ? `${h} h${mm ? ` ${mm} min` : ""}` : `${mm} min`; };
const endAt = (b) => new Date(minuteAt(b.date, b.end));
const isDone = (b) => endAt(b) <= new Date();
const hhmm = (ms) => new Date(ms).toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase();
function periodRange(p) {
  const n = new Date(); let f = null, t = null;
  if (p === "month") { f = new Date(n.getFullYear(), n.getMonth(), 1); t = new Date(n.getFullYear(), n.getMonth() + 1, 0); }
  else if (p === "lastmonth") { f = new Date(n.getFullYear(), n.getMonth() - 1, 1); t = new Date(n.getFullYear(), n.getMonth(), 0); }
  else if (p === "year") { f = new Date(n.getFullYear(), 0, 1); t = new Date(n.getFullYear(), 11, 31); }
  return { from: f && ymd(f), to: t && ymd(t) };
}
const inRange = (b, r) => (!r.from || b.date >= r.from) && (!r.to || b.date <= r.to);
const userKey = (b) => b.username || ("name:" + (b.name || "?"));

// Attendance status of one booking (or a released no-show record)
function att(b) {
  const now = Date.now();
  if (b._noshow) return { key: "noshow", label: "No-show", cls: "ns", used: 0, final: true };
  if (!needsCheckIn(b)) return isDone(b) ? { key: "done", label: "Completed", cls: "att", used: dur(b), final: true } : { key: "up", label: "Upcoming", cls: "up", used: null };
  const ci = tsMs(b.checkInAt), co = tsMs(b.checkOutAt), st = minuteAt(b.date, b.start), en = minuteAt(b.date, b.end);
  if (ci) {
    const late = !b.walkIn && ci > st + CI.lateAfterMinutes * 60000;
    if (co) return { key: late ? "late" : "att", label: late ? "Attended · late" : "Attended", cls: late ? "late" : "att", used: Math.max(0, (co - ci) / 60000), final: true, ci, co };
    if (now <= minuteAt(b.date, b.end + CI.checkOutAfterEndMinutes)) return { key: "use", label: "In use", cls: "use", used: null, ci };
    return { key: "noout", label: "No check-out", cls: "noout", used: Math.max(0, (en - ci) / 60000), final: true, ci };
  }
  if (noShowDue(b)) return { key: "noshow", label: "No-show", cls: "ns", used: 0, final: true };
  return { key: "up", label: checkInOpen(b) ? "Check-in open" : "Upcoming", cls: "up", used: null };
}
const ATTENDED = new Set(["att", "late", "noout", "done"]);
function summarize(list, r) {
  let used = 0, booked = 0, sessions = 0, late = 0, noshows = 0, tracked = 0, last = null, walkins = 0;
  for (const b of list) {
    if (b.type === "maintenance") continue;
    const s = att(b);
    if (!s.final || !inRange(b, r)) continue;
    if (s.key === "noshow") { noshows++; tracked++; continue; }
    if (ATTENDED.has(s.key)) {
      sessions++; used += s.used; booked += dur(b); if (b.walkIn) walkins++;
      if (s.key === "late") late++;
      if (needsCheckIn(b)) tracked++;
      if (!last || b.date > last) last = b.date;
    }
  }
  const attendedTracked = tracked - noshows;
  return { used, booked, sessions, late, noshows, walkins, rate: tracked ? Math.round((attendedTracked / tracked) * 100) : null, last };
}
function banUntilFor(username) {
  const ms = dash.members.filter((m) => m.username === username && m.active).map((m) => tsMs(m.banUntil) || 0);
  const u = Math.max(0, ...ms);
  return u > Date.now() ? u : 0;
}
const fmtWhen = (ms) => new Date(ms).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

let dash = { all: [], members: [], view: "me", user: null };
function statCards(cards) {
  return `<div class="stats">${cards.map(([k, v, sub]) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div>${sub ? `<div class="s">${sub}</div>` : ""}</div>`).join("")}</div>`;
}
function historyHtml(list, r, username) {
  const S = summarize(list, r);
  const upcoming = list.filter((b) => !b._noshow && b.type !== "maintenance" && !att(b).final).sort((a, b) => (a.date + pad(a.start)).localeCompare(b.date + pad(b.start)));
  let h = "";
  const ban = username ? banUntilFor(username) : 0;
  if (ban) h += `<p class="banbox">Booking paused until <b>${fmtWhen(ban)}</b> (${CONFIG.noShowPolicy.limit} no-shows in ${CONFIG.noShowPolicy.windowDays} days).${user?.isAdmin ? ` <button type="button" class="link" data-lift="${esc(username)}">Lift ban</button>` : ""}</p>`;
  h += statCards([
    ["Time used", fmtHM(S.used), `booked ${fmtHM(S.booked)}${r.from ? " · this period" : ""}`],
    ["Sessions attended", S.sessions, S.sessions ? `avg ${fmtHM(S.used / S.sessions)}${S.walkins ? ` · ${S.walkins} walk-in${S.walkins > 1 ? "s" : ""}` : ""}${S.late ? ` · ${S.late} late` : ""}` : ""],
    ["Attendance", S.rate == null ? "—" : S.rate + "%", `${S.noshows} no-show${S.noshows === 1 ? "" : "s"}`],
    ["Upcoming", upcoming.length, upcoming[0] ? `next: ${fmtDate(upcoming[0].date)}, ${fmt(upcoming[0].start)}` : ""],
  ]);
  const past = list.filter((b) => b.type !== "maintenance" && att(b).final && inRange(b, r)).sort((a, b) => (b.date + pad(b.start)).localeCompare(a.date + pad(a.start)));
  const rows = [...upcoming, ...past];
  h += `<div class="tbl-wrap"><table class="mtable hist"><thead><tr><th>Date</th><th>Booked</th><th>In – Out</th><th>Used</th><th>Purpose</th><th>Status</th></tr></thead><tbody>` +
    (rows.length ? rows.map((b) => { const s = att(b); return `<tr><td>${fmtDate(b.date, { day: "numeric", month: "short", year: "numeric" })}</td><td>${fmt(b.start)}–${fmt(b.bookedEnd ?? b.end)}${b.bookedEnd ? `<div class="sub">freed from ${fmt(b.end)}</div>` : ""}</td>
      <td>${s.ci ? hhmm(s.ci) + " – " + (s.co ? hhmm(s.co) : "…") : "—"}</td><td>${s.used == null ? "—" : fmtHM(s.used)}</td>
      <td>${esc(purposeList(b).join(", "))}${b.spec ? `<div class="sub">${esc(b.spec)}</div>` : ""}</td>
      <td>${b.walkIn ? `<span class="pill wi">Walk-in</span> ` : ""}<span class="pill ${s.cls}">${s.label}</span>${b._noshow && user?.isAdmin ? ` <button type="button" class="link" data-forgive="${esc(b.id)}">Forgive</button>` : ""}</td></tr>`; }).join("")
      : `<tr><td colspan="6" class="empty">No bookings ${r.from ? "in this period" : "yet"}.</td></tr>`) +
    `</tbody></table></div><p class="hint">“Used” is check-in to check-out time. If someone forgets to check out, the booking end counts. Bookings before ${fmtDate(CI.startDate, { day: "numeric", month: "short", year: "numeric" })} count their booked time. Cancelled bookings aren't counted.</p>`;
  return h;
}
function usersHtml(r) {
  const groups = new Map();
  for (const m of dash.members) if (m.active && !groups.has(m.username)) groups.set(m.username, { key: m.username, name: m.name, username: m.username, group: m.gender, list: [], active: true });
  let maint = 0;
  for (const b of dash.all) {
    if (b.type === "maintenance") { if (isDone(b) && inRange(b, r)) maint += dur(b); continue; }
    const k = userKey(b);
    if (!groups.has(k)) groups.set(k, { key: k, name: b.name, username: b.username || "—", group: b.gender, list: [], active: false });
    groups.get(k).list.push(b);
  }
  const rows = [...groups.values()].map((g) => ({ ...g, S: summarize(g.list, r), up: g.list.filter((b) => !att(b).final).length, ban: banUntilFor(g.username) }))
    .sort((a, b) => b.S.used - a.S.used || a.name.localeCompare(b.name));
  const T = summarize(dash.all, r);
  const byGroup = (g) => fmtHM(rows.filter((x) => x.group === g).reduce((s, x) => s + x.S.used, 0));
  let h = statCards([
    ["Total time used", fmtHM(T.used), `maintenance ${fmtHM(maint)}${r.from ? " · this period" : ""}`],
    ["Sessions attended", T.sessions, `${rows.filter((x) => x.S.sessions).length} active users${T.walkins ? ` · ${T.walkins} walk-in${T.walkins > 1 ? "s" : ""}` : ""}`],
    ["Attendance", T.rate == null ? "—" : T.rate + "%", `${T.noshows} no-show${T.noshows === 1 ? "" : "s"} · ${rows.filter((x) => x.ban).length} paused`],
    ["By group", `${byGroup("female")} · ${byGroup("male")}`, "female · male"],
  ]);
  const maxM = Math.max(1, ...rows.map((x) => x.S.used));
  h += `<div class="tbl-wrap"><table class="mtable users"><thead><tr><th>Name</th><th>Group</th><th>Sessions</th><th>Time used</th><th>Attendance</th><th>No-shows</th><th>Last used</th><th>Upcoming</th><th></th></tr></thead><tbody>` +
    (rows.length ? rows.map((x) => `<tr data-user="${esc(x.key)}">
      <td>${esc(x.name)}<div class="sub"><code>${esc(x.username)}</code>${x.active ? "" : " · removed"}</div></td><td>${esc(groupLabel(x.group))}</td>
      <td>${x.S.sessions}${x.S.walkins ? `<div class="sub">${x.S.walkins} walk-in${x.S.walkins > 1 ? "s" : ""}</div>` : ""}</td><td><div class="bar"><i style="width:${Math.round((x.S.used / maxM) * 100)}%"></i></div>${fmtHM(x.S.used)}</td>
      <td>${x.S.rate == null ? "—" : x.S.rate + "%"}</td><td>${x.S.noshows || "—"}${x.ban ? ` <span class="pill ban" title="Paused until ${fmtWhen(x.ban)}">paused</span>` : ""}</td>
      <td>${x.S.last ? fmtDate(x.S.last, { day: "numeric", month: "short" }) : "—"}</td><td>${x.up || "—"}</td>
      <td><button class="link" data-view="${esc(x.key)}">History</button></td></tr>`).join("")
      : `<tr><td colspan="9" class="empty">No members yet.</td></tr>`) + `</tbody></table></div>`;
  return h;
}
function renderDash() {
  const r = periodRange($("#dashPeriod").value);
  const tabs = [];
  if (user?.isAdmin) tabs.push(["users", "All users"]);
  if (user?.member && user?.isAdmin) tabs.push(["me", "My history"]);
  $("#dashTabs").innerHTML = tabs.length > 1 ? tabs.map(([k, l]) => `<button type="button" class="${dash.view === k || (k === "users" && dash.view === "user") ? "on" : ""}" data-tab="${k}">${l}</button>`).join("") : "";
  $("#dashCsv").hidden = !user?.isAdmin;
  let html = "";
  if (dash.view === "users") { $("#dashTitle").textContent = "Usage dashboard"; html = usersHtml(r); }
  else if (dash.view === "user") {
    const list = dash.all.filter((b) => userKey(b) === dash.user && b.type !== "maintenance");
    const m = dash.members.find((x) => x.username === dash.user);
    $("#dashTitle").textContent = m?.name || list[0]?.name || dash.user;
    html = `<button type="button" class="link back-users" data-tab="users">← All users</button>` + historyHtml(list, r, dash.user);
  } else {
    $("#dashTitle").textContent = "My dashboard";
    const me = user?.member?.username;
    html = historyHtml(dash.all.filter((b) => b.username === me && b.type !== "maintenance"), r, me);
  }
  $("#dashBody").innerHTML = html;
}
async function loadDash() {
  if (user?.isAdmin) {
    const [bk, ms, ns] = await Promise.all([backend.allBookings(), backend.allMembers(), backend.allNoShows()]);
    dash.all = [...bk, ...ns.map((n) => ({ ...n, _noshow: true }))]; dash.members = ms;
  } else {
    const u = user.member.username;
    const [bk, ns, me] = await Promise.all([backend.historyFor(u), backend.noShowsFor(u), backend.memberDoc()]);
    dash.all = [...bk, ...ns.map((n) => ({ ...n, _noshow: true }))]; dash.members = me ? [me] : [];
  }
}
async function openDash() {
  dash.view = user?.isAdmin ? "users" : "me";
  $("#dashBody").innerHTML = `<p class="hint">Loading…</p>`;
  $("#dashDlg").showModal();
  try { await loadDash(); renderDash(); }
  catch (e) { $("#dashBody").innerHTML = `<p class="error">Could not load history: ${esc(e.message)}</p>`; }
}
$("#dashBtn").addEventListener("click", openDash);
$("#dashPeriod").addEventListener("change", renderDash);
$("#dashDlg").addEventListener("click", async (e) => {
  const act = e.target.closest("[data-forgive],[data-lift]");
  if (act) {
    try {
      if (act.dataset.forgive) { const n = dash.all.find((b) => b._noshow && b.id === act.dataset.forgive); await backend.forgiveNoShow(n); toast("No-show removed"); }
      else { await backend.liftBan({ username: act.dataset.lift }); toast("Ban lifted"); }
      await loadDash(); renderDash();
    } catch (err) { toast("Couldn't update: " + (err.code || err.message)); }
    return;
  }
  const t = e.target.closest("[data-tab],[data-view],tr[data-user]");
  if (!t) return;
  if (t.dataset.tab) { dash.view = t.dataset.tab; dash.user = null; }
  else { dash.view = "user"; dash.user = t.dataset.view || t.dataset.user; }
  renderDash();
});
$("#dashCsv").addEventListener("click", () => {
  const r = periodRange($("#dashPeriod").value);
  const head = ["date", "start", "end", "booked_min", "check_in", "check_out", "used_min", "status", "walk_in", "name", "username", "group", "purposes", "specification", "type"];
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const rows = dash.all.filter((b) => inRange(b, r)).sort((a, b) => (a.date + pad(a.start)).localeCompare(b.date + pad(b.start)))
    .map((b) => { const s = att(b); return [b.date, fmt(b.start), fmt(b.bookedEnd ?? b.end), dur(b), s.ci ? hhmm(s.ci) : "", s.co ? hhmm(s.co) : "", s.used == null ? "" : Math.round(s.used), b.type === "maintenance" ? "maintenance" : s.label, b.walkIn ? "yes" : "no",
      b.name, b.username || "", b.gender, purposeList(b).join("; "), b.spec || "", b.type].map(q).join(","); });
  const blob = new Blob(["﻿" + [head.join(","), ...rows].join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
  a.download = `bx53-usage-${$("#dashPeriod").value}-${todayStr()}.csv`; a.click(); URL.revokeObjectURL(a.href);
});

/* ---------------- calendar ---------------- */
function weekDates() { return Array.from({ length: 7 }, (_, i) => ymd(addDays(weekStart, i))); }

function subscribeWeek() {
  unsub?.();
  const d = weekDates();
  $("#rangeLabel").textContent = `${fmtDate(d[0], { day: "numeric", month: "short" })} – ${fmtDate(d[6], { day: "numeric", month: "short", year: "numeric" })}`;
  unsub = backend.subscribe(d[0], d[6], (list) => { bookings = list; render(); releaseNoShows(list); });
}
const releaseTried = new Set();
function releaseNoShows(list) {
  if (!user) return;
  for (const b of list) {
    if (!noShowDue(b) || releaseTried.has(b.id)) continue;
    releaseTried.add(b.id);
    backend.releaseNoShow(b).catch((e) => console.warn("no-show release", b.id, e.code || e.message));
  }
}
function subscribeWindow() {
  unsubWindow?.();
  unsubWindow = backend.subscribe(todayStr(), maxDateStr(), (list) => {
    windowCache.clear(); list.forEach((b) => windowCache.set(b.id, b)); renderMine();
  });
}

const px = (min) => `calc(${(min - CONFIG.dayStart) / 60} * var(--hour))`;

function render() {
  const dates = weekDates();
  const today = todayStr();
  let html = `<div class="head"></div>`;
  for (const d of dates) {
    const dt = parseYmd(d);
    html += `<div class="head ${d === today ? "today" : ""} ${isClosed(d) ? "closed" : ""}">
      <div class="dow">${dt.toLocaleDateString("en-GB", { weekday: "short" })}</div>
      <div class="dnum">${dt.getDate()}</div></div>`;
  }
  html += `<div class="times">`;
  for (let m = CONFIG.dayStart; m < CONFIG.dayEnd; m += 60) html += `<div>${fmt(m).replace(":00", "")}</div>`;
  html += `</div>`;
  const nm = nowMin();
  for (const d of dates) {
    const tooFar = d > maxDateStr() && !user?.isAdmin;
    html += `<div class="col ${isClosed(d) ? "closed" : ""} ${tooFar ? "locked" : ""}" data-date="${d}" style="height:calc(${SPAN / 60} * var(--hour))">`;
    const bands = isOffDay(d)
      ? [{ start: CONFIG.dayStart, end: CONFIG.dayEnd, c: "b", tag: "Off day · male only" }]
      : [{ start: CONFIG.dayStart, end: CONFIG.firstHalfEnd, c: "a", tag: "Female priority" },
         { start: CONFIG.firstHalfEnd, end: CONFIG.dayEnd, c: "b", tag: "Male" }];
    for (const s of bands) {
      html += `<div class="band" style="top:${px(s.start)};height:calc(${(s.end - s.start) / 60} * var(--hour));background:var(--sess-${s.c})">
        <span class="tag" style="color:var(--sess-${s.c}-ink)">${s.tag}</span></div>`;
    }
    for (let m = CONFIG.dayStart + 30; m < CONFIG.dayEnd; m += 30) html += `<div class="hline ${m % 60 ? "half" : ""}" style="top:${px(m)}"></div>`;
    if (d < today) html += `<div class="past" style="bottom:0"></div>`;
    else if (d === today && nm > CONFIG.dayStart) {
      html += `<div class="past" style="height:${px(Math.min(nm, CONFIG.dayEnd))}"></div>`;
      if (nm < CONFIG.dayEnd) html += `<div class="now" style="top:${px(nm)}"></div>`;
    }
    for (const b of bookings.filter((x) => x.date === d).sort((a, z) => a.start - z.start)) {
      const h = b.end - b.start;
      const inUse = tsMs(b.checkInAt) && !tsMs(b.checkOutAt);
      const mark = tsMs(b.checkOutAt) ? `<span class="ck" title="Checked in and out">✓✓</span>` : inUse ? `<span class="ck" title="Checked in">✓</span>` : "";
      html += `<button class="bk ${isMine(b) ? "mine" : ""} ${b.type === "maintenance" ? "maint" : ""} ${inUse ? "in" : ""}" data-id="${b.id}"
        style="top:calc(${px(b.start)} + 1px);height:calc(${h / 60} * var(--hour) - 2px)" title="${esc(b.name)} · ${fmt(b.start)}–${fmt(b.end)}">
        <span class="t">${mark}${fmt(b.start)}–${fmt(b.end)}</span>
        <span class="n">${b.type === "maintenance" ? "Maintenance" : esc(b.name)}${b.walkIn ? ` <span class="wi">walk-in</span>` : ""}</span>
        ${h >= 60 ? `<span class="p">${esc(purposeShort(b))}</span>` : ""}</button>`;
    }
    html += `</div>`;
  }
  $("#calendar").innerHTML = html;
  renderMine();
}

function upcomingMine() {
  const now = todayStr(), nm = nowMin();
  return [...windowCache.values()]
    .filter((b) => isMine(b) && b.type !== "maintenance" && (b.date > now || (b.date === now && b.end > nm)))
    .sort((a, b) => (a.date + pad(a.start)).localeCompare(b.date + pad(b.start)));
}
function renderMine() {
  if (!user) { $("#myList").innerHTML = `<li class="empty"><span>Sign in to see and manage your bookings.<br><span class="newuser">${newUserHtml}</span></span></li>`; return; }
  const mine = upcomingMine();
  $("#myList").innerHTML = mine.length
    ? mine.map((b) => `<li><div><div class="when">${fmtDate(b.date)} · ${fmt(b.start)}–${fmt(b.end)}</div><div class="what">${esc(purposeShort(b))}</div></div>
        <button class="ghost" data-mine="${b.id}">Details</button></li>`).join("")
    : `<li class="empty">No upcoming bookings.</li>`;
}

$("#calendar").addEventListener("click", (e) => {
  const bk = e.target.closest(".bk");
  if (bk) return openDetail(bookings.find((b) => b.id === bk.dataset.id));
  const col = e.target.closest(".col");
  if (!col || col.classList.contains("closed") || col.classList.contains("locked")) return;
  const rect = col.getBoundingClientRect();
  const min = CONFIG.dayStart + Math.floor(((e.clientY - rect.top) / rect.height) * SPAN / STEP) * STEP;
  openBooking(col.dataset.date, min);
});
$("#myList").addEventListener("click", (e) => { const id = e.target.dataset.mine; if (id) openDetail(windowCache.get(id)); });

$("#prevWeek").onclick = () => { weekStart = addDays(weekStart, -7); subscribeWeek(); };
$("#nextWeek").onclick = () => { weekStart = addDays(weekStart, 7); subscribeWeek(); };
$("#todayBtn").onclick = () => { weekStart = new Date(); weekStart.setHours(0, 0, 0, 0); subscribeWeek(); };
$("#newBooking").onclick = () => openBooking(todayStr(), null);

/* ---------------- booking dialog ---------------- */
const bf = $("#bookForm");
const myGroup = () => user?.member?.gender ?? null;

function windowFor(isMaint) {
  if (isMaint || (user?.isAdmin && !user.member)) return { start: CONFIG.dayStart, end: CONFIG.dayEnd };
  return accessFor(myGroup(), bf.date.value) || { start: 0, end: 0 };
}
let dialogDay = [];
function bookingsFor(date) {
  return [...bookings, ...dialogDay, ...windowCache.values()].filter((b, i, a) => b.date === date && a.findIndex((x) => x.id === b.id) === i);
}
function fillTimes(prefStart) {
  const isMaint = bf.maintenance.checked;
  const w = windowFor(isMaint);
  const d = bf.date.value;
  const minStart = d === todayStr() ? Math.max(w.start, Math.ceil(nowMin() / STEP) * STEP) : w.start;
  const keepStart = prefStart ?? Number(bf.start.value);
  const taken = bookingsFor(d);
  const starts = [];
  for (let m = minStart; m < w.end; m += STEP) if (!taken.some((b) => b.start <= m && m < b.end)) starts.push(m);
  bf.start.innerHTML = starts.map((m) => `<option value="${m}">${fmt(m)}</option>`).join("") || `<option value="">Not available</option>`;
  if (starts.includes(keepStart)) bf.start.value = keepStart;
  else if (keepStart && starts.length) bf.start.value = starts.find((m) => m >= keepStart) ?? starts[0];
  fillEnds(w, isMaint);
  $("#bookHint").textContent = isMaint ? "Blocks the instrument for everyone."
    : !w.end ? `${fmtDate(d)} is an off day: open to male members only.`
    : `You can book ${fmt(w.start)}–${fmt(w.end)} on this day · max ${CONFIG.maxBookingMinutes / 60} h per booking · up to ${CONFIG.maxDaysPerPerson} days in the next ${CONFIG.bookingWindowDays}`;
}
function fillEnds(w, isMaint) {
  const s = Number(bf.start.value);
  const prev = Number(bf.end.value);
  const maxLen = isMaint || (user?.isAdmin && !user.member) ? SPAN : CONFIG.maxBookingMinutes;
  const nextBk = Math.min(w.end, ...bookingsFor(bf.date.value).filter((b) => b.start > s).map((b) => b.start));
  const ends = [];
  if (s) for (let m = s + STEP; m <= Math.min(w.end, s + maxLen, nextBk); m += STEP) ends.push(m);
  bf.end.innerHTML = ends.map((m) => `<option value="${m}">${fmt(m)} (${(m - s) / 60} h)</option>`).join("");
  bf.end.value = ends.includes(prev) ? prev : (ends.find((m) => m === s + 60) ?? ends[ends.length - 1] ?? "");
}

let dlgUnsub = null;
function banText(until) {
  return `You can't book until ${new Date(until).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })} ` +
    `because of ${CONFIG.noShowPolicy.limit} no-shows in ${CONFIG.noShowPolicy.windowDays} days. Contact ${CONFIG.accessContact} (${CONFIG.accessEmail}) if this is a mistake.`;
}
async function openBooking(date, start) {
  if (!user) return openLogin();
  if (!canBook()) return toast("Your account can't book. Ask the lab admin.");
  if (user.member && !user.isAdmin) {
    try { const m = await backend.memberDoc(); if (m) user.member = { ...user.member, banUntil: m.banUntil }; } catch {}
    const until = tsMs(user.member.banUntil);
    if (until && until > Date.now()) { $("#ckTitle").textContent = "Booking paused"; $("#ckText").innerHTML = `<p class="banbox">${esc(banText(until))}</p>`; $("#ckError").textContent = ""; $("#ckGo").hidden = true; $("#checkDlg").showModal(); return; }
  }
  bf.reset();
  updateSpecHint(); $(".purposes").classList.remove("invalid");
  $("#bookError").textContent = "";
  $("#maintWrap").hidden = !user.isAdmin;
  bf.date.min = todayStr(); bf.date.max = user.isAdmin ? "" : maxDateStr();
  if (!user.isAdmin && date > maxDateStr()) date = maxDateStr();
  bf.date.value = date < todayStr() ? todayStr() : date;
  watchDialogDate();
  fillTimes(start);
  $("#bookDlg").showModal();
}
function watchDialogDate() {
  dlgUnsub?.(); dialogDay = [];
  const d = bf.date.value; if (!d) return;
  dlgUnsub = backend.subscribe(d, d, (list) => { dialogDay = list; fillTimes(); });
}
$("#bookDlg").addEventListener("close", () => { dlgUnsub?.(); dlgUnsub = null; });
bf.date.addEventListener("change", () => { watchDialogDate(); fillTimes(); });
bf.start.addEventListener("change", () => fillEnds(windowFor(bf.maintenance.checked), bf.maintenance.checked));
bf.maintenance.addEventListener("change", () => fillTimes());

bf.addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#bookError"); err.textContent = "";
  const isMaint = user.isAdmin && bf.maintenance.checked;
  const m = user.member;
  const b = {
    date: bf.date.value, start: Number(bf.start.value), end: Number(bf.end.value),
    name: isMaint ? "Maintenance" : (m ? m.name : "Lab admin"),
    username: isMaint ? "admin" : (m ? m.username : "admin"),
    gender: isMaint || !m ? "admin" : m.gender,
    purposes: isMaint ? [] : checkedPurposes(),
    spec: bf.spec.value.trim(),
    purpose: "",
    type: isMaint ? "maintenance" : "booking",
  };
  if (!b.start || !b.end || b.end <= b.start) return (err.textContent = "Pick a valid start and end time.");
  if (isMaint) {
    if (!b.spec) return (err.textContent = "Add a note in Specification (e.g. servicing, lamp change).");
    b.purpose = "Maintenance: " + b.spec;
  } else {
    if (!b.purposes.length) { $(".purposes").classList.add("invalid"); return (err.textContent = "Tick at least one purpose."); }
    if (b.purposes.includes(OTHER) && !b.spec) return (err.textContent = "You ticked “Other”, so please describe it in Specification.");
    b.purpose = (b.purposes.join(", ") + (b.spec ? " — " + b.spec : "")).slice(0, 400);
  }
  if (bookingsFor(b.date).some((x) => x.start < b.end && b.start < x.end)) return (err.textContent = "That overlaps an existing booking.");
  if (m && !isMaint) {
    if (isClosed(b.date)) return (err.textContent = "The lab is closed on this day.");
    if (!user.isAdmin && b.date > maxDateStr()) return (err.textContent = `Booking is open only for the next ${CONFIG.bookingWindowDays} days.`);
    const w = accessFor(m.gender, b.date);
    if (!w || b.start < w.start || b.end > w.end) return (err.textContent = "That time isn't open to your group on this day.");
    const myDays = new Set(upcomingMine().map((x) => x.date));
    if (!user.isAdmin && !myDays.has(b.date) && myDays.size >= CONFIG.maxDaysPerPerson)
      return (err.textContent = `You already have bookings on ${CONFIG.maxDaysPerPerson} days (the limit). Cancel one to book another day.`);
  }
  $("#bookSubmit").disabled = true;
  try {
    await backend.create(b);
    $("#bookDlg").close();
    toast(`Booked ${fmtDate(b.date)}, ${fmt(b.start)}–${fmt(b.end)}`);
    const d = parseYmd(b.date);
    if (d < weekStart || d > addDays(weekStart, 6)) { weekStart = d; subscribeWeek(); }
  } catch (ex) {
    err.textContent = ex.message === "conflict"
      ? "Someone just booked part of that time (or it isn't allowed for your group). Pick another slot."
      : "Booking failed: " + ex.message;
  } finally { $("#bookSubmit").disabled = false; }
});

/* ---------------- detail dialog ---------------- */
let current = null;
function openDetail(b) {
  if (!b) return;
  current = b;
  $("#dError").textContent = "";
  $("#dTitle").textContent = b.type === "maintenance" ? "Maintenance block" : b.name;
  const rows = [
    ["Date", fmtDate(b.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })],
    ["Time", `${fmt(b.start)} – ${fmt(b.end)} (${(b.end - b.start) / 60} h)`],
  ];
  const pl = purposeList(b);
  if (b.type !== "maintenance") rows.push(["Group", groupLabel(b.gender)]);
  if (b.walkIn) rows.push(["Type", "Walk-in (no advance booking)"]);
  let html = rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("");
  if (b.type === "maintenance") html += `<dt>Note</dt><dd>${esc(b.spec || b.purpose)}</dd>`;
  else {
    html += `<dt>Purpose</dt><dd>${pl.length > 1 ? `<ul>${pl.map((p) => `<li>${esc(p)}</li>`).join("")}</ul>` : esc(pl[0] || "—")}</dd>`;
    if (b.spec) html += `<dt>Specification</dt><dd>${esc(b.spec)}</dd>`;
  }
  if (needsCheckIn(b)) {
    const ci = tsMs(b.checkInAt), co = tsMs(b.checkOutAt);
    const t = (ms) => new Date(ms).toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: true }).toUpperCase();
    html += `<dt>Check-in</dt><dd>${ci ? `In ${t(ci)}${co ? ` · Out ${t(co)}` : " · not checked out yet"}` : checkInOpen(b) ? "Open now: scan the QR at the microscope" : endAt(b) > new Date() ? `Opens ${fmt(b.start - CI.earlyMinutes)}` : "—"}</dd>`;
  }
  $("#dList").innerHTML = html;
  $("#dCancel").hidden = !(isMine(b) || user?.isAdmin) || !!tsMs(b.checkInAt);
  const mineNow = isMine(b) && user?.member && needsCheckIn(b);
  $("#dCheck").hidden = !(mineNow && ((!tsMs(b.checkInAt) && checkInOpen(b)) || checkOutOpen(b)));
  $("#dCheck").textContent = tsMs(b.checkInAt) ? "📷 Check out" : "📷 Check in";
  $("#detailDlg").showModal();
}
$("#dCancel").addEventListener("click", async () => {
  if (!current) return;
  $("#dCancel").disabled = true;
  try { await backend.remove(current); $("#detailDlg").close(); toast("Booking cancelled"); }
  catch (e) { $("#dError").textContent = "Could not cancel: " + e.message; }
  finally { $("#dCancel").disabled = false; }
});

/* ---------------- QR check-in / check-out ---------------- */
let scanStream = null, scanLoop = null, pendingCode = null;
const codeFromText = (txt) => {
  const s = String(txt || "").trim();
  try { const u = new URL(s); const c = u.searchParams.get("checkin"); if (c) return c.toUpperCase(); } catch {}
  const m = s.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return m.length >= 6 && m.length <= 12 ? m : null;
};
function stopScan() {
  if (scanLoop) cancelAnimationFrame(scanLoop); scanLoop = null;
  scanStream?.getTracks().forEach((t) => t.stop()); scanStream = null;
}
async function loadJsQR() {
  if (window.jsQR) return window.jsQR;
  await new Promise((ok, bad) => { const s = document.createElement("script"); s.src = "vendor/jsQR.js"; s.onload = ok; s.onerror = bad; document.head.append(s); });
  return window.jsQR;
}
async function openScanner() {
  if (!user) return openLogin();
  $("#manualForm").reset();
  $("#scanStatus").textContent = "Starting camera…";
  $("#scanDlg").showModal();
  const video = $("#scanVideo");
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
    video.srcObject = scanStream; await video.play();
  } catch (e) {
    $("#scanStatus").textContent = "Couldn't open the camera. Allow camera access, or type the code shown under the QR.";
    $(".manual").open = true; return;
  }
  $("#scanStatus").textContent = "Looking for the QR code…";
  let detector = null;
  try { if ("BarcodeDetector" in window && (await BarcodeDetector.getSupportedFormats()).includes("qr_code")) detector = new BarcodeDetector({ formats: ["qr_code"] }); } catch {}
  const jsQR = detector ? null : await loadJsQR().catch(() => null);
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
  const tick = async () => {
    if (!scanStream) return;
    try {
      let text = null;
      if (detector) { const r = await detector.detect(video); text = r[0]?.rawValue; }
      else if (jsQR && video.videoWidth) {
        const w = 480, h = Math.round(video.videoHeight * 480 / video.videoWidth);
        canvas.width = w; canvas.height = h; ctx.drawImage(video, 0, 0, w, h);
        text = jsQR(ctx.getImageData(0, 0, w, h).data, w, h)?.data;
      }
      const code = text && codeFromText(text);
      if (code) { stopScan(); $("#scanDlg").close(); return handleCode(code); }
      if (text) $("#scanStatus").textContent = "That QR isn't the microscope check-in code.";
    } catch {}
    scanLoop = requestAnimationFrame(tick);
  };
  tick();
}
$("#scanDlg").addEventListener("close", stopScan);
$("#scanBtn").addEventListener("click", openScanner);
$("#dCheck").addEventListener("click", () => { $("#detailDlg").close(); openScanner(); });
$("#manualForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = codeFromText(e.target.code.value);
  if (!code) { $("#scanStatus").textContent = "That code doesn't look right. It's the 8 letters/numbers under the QR."; return; }
  stopScan(); $("#scanDlg").close(); handleCode(code);
});

let ckAction = null;
function myBookingsToday() {
  const t = todayStr();
  return [...windowCache.values(), ...bookings].filter((b, i, arr) => arr.findIndex((x) => x.id === b.id) === i && b.date === t && isMine(b) && needsCheckIn(b));
}
async function handleCode(code) {
  if (!user) { pendingCode = code; toast("Sign in to check in"); return openLogin(); }
  if (!user.member) { toast("Admin accounts don't check in. Use a member account."); return; }
  try { const m = await backend.memberDoc(); if (m) user.member = { ...user.member, banUntil: m.banUntil }; } catch {}
  const mine = myBookingsToday().sort((a, b) => a.start - b.start);
  const out = mine.find((b) => checkOutOpen(b));
  const inn = mine.find((b) => !tsMs(b.checkInAt) && checkInOpen(b));
  $("#ckError").textContent = ""; $("#ckGo").hidden = false; $("#ckGo").disabled = false;
  if (inn) {
    ckAction = { kind: "in", b: inn, code };
    $("#ckTitle").textContent = "Check in";
    $("#ckText").innerHTML = `Start your session <b>${fmt(inn.start)}–${fmt(inn.end)}</b> today?<br><span class="hint">Remember: start with the 4x objective.</span>`;
    $("#ckGo").textContent = "✓ Check in";
  } else if (out) {
    const early = Date.now() < minuteAt(out.date, out.end);
    ckAction = { kind: "out", b: out, code };
    $("#ckTitle").textContent = "Check out";
    $("#ckText").innerHTML = `Finish your session <b>${fmt(out.start)}–${fmt(out.end)}</b>${early ? " early" : ""}?<br><span class="hint">Leave the microscope on 4x, light off, dust cover on.</span>`;
    $("#ckGo").textContent = "✓ Check out";
  } else if (walkInOffer(code)) {
    return;
  } else {
    ckAction = null; $("#ckGo").hidden = true;
    $("#ckTitle").textContent = "Nothing to check in";
    const next = mine.find((b) => minuteAt(b.date, b.start) > Date.now());
    $("#ckText").innerHTML = next
      ? `Your next booking today is <b>${fmt(next.start)}–${fmt(next.end)}</b>. Check-in opens at ${fmt(next.start - CI.earlyMinutes)}.`
      : `You don't have a booking open for check-in right now.${walkInBlock ? ` A walk-in isn't possible either: ${esc(walkInBlock)}` : ""}`;
  }
  $("#checkDlg").showModal();
}
// No booking open, but the microscope is free → offer a walk-in session (same rules as booking)
let walkInBlock = "";
function walkInOffer(code) {
  const m = user.member, t = todayStr(), nm = nowMin();
  const until = tsMs(m.banUntil);
  if (until && until > Date.now()) { walkInBlock = banText(until); return false; }
  const days = upcomingDays([...windowCache.values(), ...bookings], m.username, t, nm);
  if (!days.has(t) && days.size >= CONFIG.maxDaysPerPerson) { walkInBlock = `You already have bookings on ${CONFIG.maxDaysPerPerson} days, so a walk-in today isn't possible.`; return false; }
  const plan = planWalkIn(CONFIG, bookingsFor(t), m.gender, parseYmd(t).getDay(), nm);
  if (!plan.ok) { walkInBlock = plan.why; return false; }
  walkInBlock = "";
  ckAction = { kind: "walkin", code, plan };
  $("#ckTitle").textContent = "Walk-in session";
  $("#ckText").innerHTML = `You have no booking right now, but the microscope is free. Use it as a <b>walk-in</b> from <b>${fmt(plan.start)}</b>?` +
    walkInFormHtml(CONFIG, plan, esc) + `<span class="hint">Remember: start with the 4x objective.</span>`;
  $("#ckGo").textContent = "✓ Start walk-in";
  $("#checkDlg").showModal();
  return true;
}
async function startWalkIn() {
  const box = $("#ckText"), m = user.member, p = ckAction.plan;
  const end = Number(box.querySelector("[name=wiEnd]").value), purpose = box.querySelector("[name=wiPurpose]").value, spec = box.querySelector("[name=wiSpec]").value.trim();
  if (!purpose) throw new Error("Choose a purpose.");
  if (purpose === "Other" && !spec) throw new Error("You chose “Other”, so please add a specification.");
  const b = { date: todayStr(), start: p.start, end, name: m.name, username: m.username, gender: m.gender, purposes: [purpose], spec,
    purpose: (purpose + (spec ? " — " + spec : "")).slice(0, 400), type: "booking", walkIn: true };
  const id = await backend.create(b);
  try { await backend.checkIn({ ...b, id }, ckAction.code); }
  catch (e) { try { await backend.remove({ ...b, id }); } catch {} throw e; }
  toast(`Walk-in started until ${fmt(end)}. Check out when you finish.`);
}
$("#ckGo").addEventListener("click", async () => {
  if (!ckAction) return;
  $("#ckGo").disabled = true; $("#ckError").textContent = "";
  try {
    if (ckAction.kind === "walkin") { await startWalkIn(); $("#checkDlg").close(); return; }
    if (ckAction.kind === "in") { await backend.checkIn(ckAction.b, ckAction.code); toast("Checked in. Enjoy your session"); }
    else { await backend.checkOut(ckAction.b, ckAction.code); toast("Checked out. Thank you! Any unused time is free for others now."); }
    $("#checkDlg").close();
  } catch (e) {
    $("#ckError").textContent = /permission/.test(e.code || e.message)
      ? "That QR code has expired or the time window has closed. Scan the code on the PC screen again."
      : e.message === "conflict" ? "Someone just booked that time. Scan again to see what's free."
      : /purpose|specification/.test(e.message) ? e.message : "Couldn't save: " + (e.message || e);
  } finally { $("#ckGo").disabled = false; }
});
// Opening the app from the QR (phone camera) → ?checkin=CODE
(() => {
  const p = new URLSearchParams(location.search); const c = p.get("checkin");
  if (!c) return;
  pendingCode = c.toUpperCase();
  p.delete("checkin"); history.replaceState(null, "", location.pathname + (p.toString() ? "?" + p : "") + location.hash);
})();

/* ---------------- boot ---------------- */
(async function boot() {
  try { backend = DEMO ? demoBackend() : await firebaseBackend(); }
  catch (e) { toast("Failed to start: " + e.message); console.error(e); return; }
  let first = true;
  backend.onAuth((u) => {
    user = u; renderMe();
    if (first) { first = false; subscribeWeek(); subscribeWindow(); }
    else render();
    releaseNoShows(bookings);
    if (pendingCode) {
      if (!user) { if (!$("#loginDlg").open) { toast("Sign in to check in"); openLogin(); } return; }
      const c = pendingCode; pendingCode = null;
      setTimeout(() => handleCode(c), 900); // let today's bookings load first
    }
  });
  setInterval(() => { render(); releaseNoShows(bookings); }, 60_000);
})();
