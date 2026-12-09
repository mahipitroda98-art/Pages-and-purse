// Pages & Purse — reading + money tracker (PWA)
import { ALLOWED_EMAIL, firebaseConfig, CURRENCY, SMS_SECRET } from "./config.js";
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  initializeAuth, indexedDBLocalPersistence, browserLocalPersistence, browserPopupRedirectResolver,
  GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, setDoc, deleteDoc, onSnapshot, query, where, getDocs, writeBatch,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// ---------- setup ----------
const app = initializeApp(firebaseConfig);
// Google's sign-in frame: on iPhone Firebase loads it before showing anything. Load it in the background instead,
// once the app is up, so a tap on Sign in / Back up can open Google's window straight away (iPhone blocks late pop-ups).
Object.defineProperty(browserPopupRedirectResolver.prototype, "_shouldInitProactively", { get: () => false, configurable: true });
const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence], popupRedirectResolver: browserPopupRedirectResolver });
let signInReady = false, warming = null, signInWaiting = false, readyAfterWait = false;
function warmSignIn() {
  if (signInReady || warming || !auth._popupRedirectResolver?._initialize) return warming;
  warming = auth._popupRedirectResolver._initialize(auth)
    .then(() => { signInReady = true; if (signInWaiting) { readyAfterWait = true; toast("✓ Google is ready. Tap again to continue"); } })
    .catch(() => { if (signInWaiting) toast("Couldn't reach Google. Check your signal and tap again"); })
    .finally(() => { warming = null; signInWaiting = false; signInButtons(); });
  return warming;
}
function signInButtons() {   // Back up / Sign in buttons say what's happening while Google gets ready
  const label = signInWaiting ? "Getting ready…" : readyAfterWait ? "✓ Tap to back up" : null;
  const b = document.getElementById("btnBannerBackup"); if (b) b.textContent = label || "Back up";
  const s = document.getElementById("btnBackup"); if (s) s.textContent = label || "☁️ Back up to Google Drive now";
  const l = document.getElementById("btnLogin"); if (l) l.textContent = signInWaiting ? "Getting Google ready…" : readyAfterWait ? "✓ Tap to sign in with Google" : "Sign in with Google";
}
function signInNotReady(msg) {   // true if Google's window can't open yet; starts getting it ready
  if (signInReady || !auth._popupRedirectResolver?._initialize) return false;
  signInWaiting = true; warmSignIn(); signInButtons(); toast(msg); return true;
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") warmSignIn(); });
// Open straight away for the user saved on this phone; Google re-checks the account in the background.
// (Firebase otherwise waits for two network calls on every launch before showing anything.)
if (typeof auth.reloadAndSetCurrentUserOrClear === "function") {
  auth.reloadAndSetCurrentUserOrClear = async function (user) {
    await this.directlySetCurrentUser(user);
    setTimeout(() => user.reload().catch((e) => { if (e?.code !== "auth/network-request-failed") signOut(auth); }), 0);
  };
}
const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const COLS = ["books", "reads", "expenses", "income", "quotes", "journal", "notes", "goals", "adjust", "months", "words"];
const RANGED = ["reads", "expenses", "income", "journal", "adjust"];   // date-based collections

// ---------- helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");
const dstr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => dstr(new Date());
const addDays = (ds, n) => { const d = new Date(ds + "T00:00:00"); d.setDate(d.getDate() + n); return dstr(d); };
const mkey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const money = (n) => (n < 0 ? "−" : "") + CURRENCY + Math.round(Math.abs(n)).toLocaleString("en-IN");
const short = (n) => n >= 1e5 ? CURRENCY + (n / 1e5).toFixed(1) + "L" : n >= 1e3 ? CURRENCY + (n / 1e3).toFixed(1) + "k" : CURRENCY + Math.round(n);
const fmtDate = (s, o = { weekday: "short", day: "numeric", month: "short" }) => new Date(s + "T00:00:00").toLocaleDateString("en-IN", o);
const monthLabel = (mk, o = { month: "long", year: "numeric" }) => new Date(mk + "-01T00:00:00").toLocaleDateString("en-IN", o);
const shiftMonth = (mk, n) => { const d = new Date(mk + "-01T00:00:00"); d.setMonth(d.getMonth() + n); return mkey(d); };
const daysInMonth = (mk) => { const [y, m] = mk.split("-").map(Number); return new Date(y, m, 0).getDate(); };
const sum = (arr, f) => arr.reduce((a, x) => a + (Number(f(x)) || 0), 0);
const groupSum = (arr, k, f) => arr.reduce((o, x) => ((o[x[k]] = (o[x[k]] || 0) + (Number(f(x)) || 0)), o), {});

const CATS = [["Food", "🍜"], ["Groceries", "🛒"], ["Transport", "🛺"], ["Shopping", "🛍️"], ["Bills", "🧾"], ["Books", "📚"], ["Health", "💊"], ["Fun", "🎬"], ["Other", "✨"]];
const catEmoji = (c) => (CATS.find((x) => x[0] === c) || ["", "✨"])[1];
const METHODS = [["Cash", "💵"], ["UPI", "📱"], ["Card", "💳"], ["Net banking", "🏦"]];   // everything except Cash counts as Online
const methodEmoji = (m) => (METHODS.find((x) => x[0] === m) || ["", "🔁"])[1];
const isCash = (m) => m === "Cash";
const kindOf = (m) => (isCash(m) ? "Cash" : "Online");
const SOURCES = [["Salary", "💼"], ["Freelance", "🧑‍💻"], ["Gift", "🎁"], ["Refund", "↩️"], ["Other", "💰"]];
const MOODS = [["happy", "😊"], ["meh", "😐"], ["regret", "😩"]];
const SPINES = ["#E8B23A", "#C9962B", "#F5D78E", "#A87A1E", "#FFE8A8", "#D4A537"];
const GOLD = "#E8B23A", GOLD2 = "#F5D78E", RED = "#e5484d", GREEN = "#46a758";

// ---------- state ----------
const S = {
  uid: null, email: null,
  settings: { pageGoal: 20, yearGoal: 12, dailyBudget: 500, bookPrice: 400, method: "UPI", lastBackup: null, startDate: null },
  books: [], quotes: [], notes: [], words: [], reads: [], expenses: [], income: [], journal: [], inbox: [], goals: [], adjust: [], months: [],
  goalSpent: {}, ready: false,
  moneyFilter: "all", smsPrompted: false,
  liveStart: null, viewMonth: mkey(new Date()), insMode: "month", insYear: new Date().getFullYear(), monthCache: {}, unsub: [],
};
const col = (name) => collection(db, "users", S.uid, name);
const userDoc = () => doc(db, "users", S.uid);
// ---------- data layer: Firestore, or memory only in sample mode ----------
const DEMO = { on: new URLSearchParams(location.search).has("demo"), mem: {} };
const memAll = (c) => Object.values(DEMO.mem[c] || {});
function demoSync(name) { if (name in S) S[name] = memAll(name); render(); }
function save(name, data, id) {
  let rid;
  if (DEMO.on) {
    rid = id || "d" + Math.random().toString(36).slice(2, 11);
    DEMO.mem[name] = DEMO.mem[name] || {};
    DEMO.mem[name][rid] = { ...(DEMO.mem[name][rid] || {}), ...data, id: rid };
    demoSync(name);
  } else {
    const ref = id ? doc(col(name), id) : doc(col(name)); rid = ref.id;
    setDoc(ref, { ...data, id: rid }, { merge: true }).catch((e) => toast("Save failed: " + e.code));
  }
  S.monthCache = {}; if (name === "adjust") S.investAll = null; moneyChanged(name, data, id && (S[name] || []).find((x) => x.id === id));
  return rid;
}
function remove(name, id) {
  const old = (S[name] || []).find((x) => x.id === id);
  if (DEMO.on) { delete (DEMO.mem[name] || {})[id]; demoSync(name); }
  else deleteDoc(doc(col(name), id)).catch((e) => toast("Delete failed: " + e.code));
  S.monthCache = {}; if (name === "adjust") S.investAll = null; moneyChanged(name, old);
}
function saveSettings(patch) {
  Object.assign(S.settings, patch);
  if (DEMO.on) return render();
  setDoc(userDoc(), patch, { merge: true }).catch((e) => toast("Save failed: " + e.code));
}
async function fetchAll(c) { return DEMO.on ? memAll(c) : (await getDocs(col(c))).docs.map((x) => x.data()); }
async function fetchWhere(c, conds) {
  if (DEMO.on) return memAll(c).filter((x) => conds.every(([f, op, v]) => (op === ">=" ? x[f] >= v : op === "<=" ? x[f] <= v : x[f] === v)));
  return (await getDocs(query(col(c), ...conds.map(([f, op, v]) => where(f, op, v))))).docs.map((x) => x.data());
}
function inboxDelete(id) {
  S.inbox = S.inbox.filter((x) => x.id !== id);
  if (DEMO.on) { delete (DEMO.mem.inbox || {})[id]; render(); return Promise.resolve(); }
  return deleteDoc(doc(db, "inbox", id));
}
let recalcT, goalT;
function moneyChanged(name, a, b) {
  if (["expenses", "income", "adjust"].includes(name)) {
    const curStart = mkey(new Date()) + "-01";
    if ([a?.date, b?.date].some((d) => d && d < curStart)) { clearTimeout(recalcT); recalcT = setTimeout(() => recalcMonths(), 700); }
  }
  if (name === "expenses" || name === "goals") { clearTimeout(goalT); goalT = setTimeout(refreshGoalSpent, 400); }
}

// ---------- ui helpers ----------
let toastT;
function toast(msg) { const t = $("toast"); t.textContent = msg; t.style.display = "block"; clearTimeout(toastT); toastT = setTimeout(() => (t.style.display = "none"), 2800); }
const SHEET_X = `<div class="sheetXbar"><button type="button" class="sheetX" aria-label="Close">✕</button></div>`;
function setSheet(html) { $("sheet").innerHTML = SHEET_X + html; }
function openSheet(html, onMount) { setSheet(html); $("overlay").classList.add("show"); $("sheet").scrollTop = 0; onMount && onMount($("sheet")); }
function closeSheet() { $("overlay").classList.remove("show"); }
$("overlay").addEventListener("click", (e) => { if (e.target.id === "overlay" || e.target.closest(".sheetX")) closeSheet(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("overlay").classList.contains("show")) closeSheet(); });
function chips(el, options, selected, onPick) {
  el.innerHTML = options.map(([v, label]) => `<button type="button" class="chip ${v === selected ? "on" : ""}" data-v="${esc(v)}">${label}</button>`).join("");
  el.querySelectorAll(".chip").forEach((b) => b.onclick = () => { el.querySelectorAll(".chip").forEach((x) => x.classList.remove("on")); b.classList.add("on"); onPick(b.dataset.v); });
}
function ringSVG(pct, color, label) {
  const r = 50, c = 2 * Math.PI * r, p = Math.max(0, Math.min(1, pct));
  return `<circle cx="60" cy="60" r="${r}" fill="none" stroke="#1a1a1a" stroke-width="12"/>
  <circle cx="60" cy="60" r="${r}" fill="none" stroke="${color}" stroke-width="12" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - p)}" transform="rotate(-90 60 60)" style="transition:stroke-dashoffset .6s ease"/>
  <text x="60" y="68" text-anchor="middle" font-size="26">${label}</text>`;
}

// ---------- navigation ----------
document.querySelectorAll("nav button").forEach((b) => b.onclick = () => {
  document.querySelectorAll("nav button").forEach((x) => x.classList.remove("on")); b.classList.add("on");
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  $("s-" + b.dataset.s).classList.add("active"); window.scrollTo(0, 0); render();
});
const activeTab = () => document.querySelector(".screen.active").id.slice(2);

// ---------- auth ----------
function provider(forDrive) {
  const p = new GoogleAuthProvider(); p.addScope(DRIVE_SCOPE);
  p.setCustomParameters(forDrive && S.email ? { login_hint: S.email } : { prompt: "select_account" }); return p;
}
function keepToken(r) { const c = GoogleAuthProvider.credentialFromResult(r); if (c?.accessToken) sessionStorage.setItem("driveToken", JSON.stringify({ t: c.accessToken, exp: Date.now() + 50 * 60e3 })); }
function cachedToken() { try { const o = JSON.parse(sessionStorage.getItem("driveToken")); return o && o.exp > Date.now() ? o.t : null; } catch { return null; } }
const isOwner = (u) => (u?.email || "").toLowerCase() === ALLOWED_EMAIL.toLowerCase();

$("btnLogin").onclick = async () => {
  $("loginMsg").textContent = "";
  if (signInNotReady("Getting Google ready… the button will tell you when to tap again")) return;
  try { keepToken(await signInWithPopup(auth, provider(false), browserPopupRedirectResolver)); }
  catch (e) { $("loginMsg").textContent = e.code === "auth/popup-blocked" ? "Google sign-in is ready now. Tap Sign in again." : "Sign-in failed: " + (e.code || e.message); }
};
$("btnLogout").onclick = async () => { if (confirm("Sign out?")) { sessionStorage.clear(); await signOut(auth); } };

onAuthStateChanged(auth, async (user) => {
  if (DEMO.on) return;
  S.unsub.forEach((u) => u()); S.unsub = [];
  $("loading").style.display = "none";
  setTimeout(warmSignIn, 0);   // straight after the app appears (starting it earlier holds up the start)
  if (!user) { $("app").style.display = "none"; $("login").style.display = "flex"; return; }
  if (!isOwner(user)) {
    await signOut(auth); $("loginMsg").textContent = "This app is private. Only its owner can sign in.";
    $("login").style.display = "flex"; $("app").style.display = "none"; return;
  }
  S.uid = user.uid; S.email = user.email;
  $("login").style.display = "none"; $("app").style.display = "block";
  startListeners();
});

function startListeners() {
  const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 6);   // ~6 months live: heatmaps, trends, insights
  S.liveStart = dstr(d);
  const waiting = new Set(["settings", "books", "quotes", "notes", "words", "goals", "months", ...RANGED]);
  const arrived = (k) => { if (waiting.delete(k) && !waiting.size) onReady(); };
  let first = true;
  S.unsub.push(onSnapshot(userDoc(), (snap) => {
    if (snap.exists()) Object.assign(S.settings, snap.data());
    if (!S.settings.startDate) saveSettings({ startDate: today() });
    render(); if (first) { first = false; maybeAutoBackup(); } arrived("settings");
  }));
  for (const c of ["books", "quotes", "notes", "words", "goals", "months"]) S.unsub.push(onSnapshot(col(c), (q) => { S[c] = q.docs.map((x) => x.data()); render(); arrived(c); }));
  for (const c of RANGED)
    S.unsub.push(onSnapshot(query(col(c), where("date", ">=", S.liveStart)), (q) => { S[c] = q.docs.map((x) => x.data()); render(); arrived(c); }));
  S.unsub.push(onSnapshot(collection(db, "inbox"), (q) => {          // bank SMS dropped in by your iPhone Shortcut
    S.inbox = q.docs.map((x) => ({ ...x.data(), id: x.id })).sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
    render();
  }, () => {}));
}
async function onReady() { S.ready = true; await closeMonths(); refreshGoalSpent(); refreshCarry(); render(); }

async function rangeData(from, to) {           // inclusive date strings
  if (from >= S.liveStart) return Object.fromEntries(RANGED.map((c) => [c, S[c].filter((x) => x.date >= from && x.date <= to)]));
  const key = from + to;
  if (!S.monthCache[key]) {
    const res = await Promise.all(RANGED.map((c) => fetchWhere(c, [["date", ">=", from], ["date", "<=", to]])));
    S.monthCache[key] = Object.fromEntries(RANGED.map((c, i) => [c, res[i]]));
  }
  return S.monthCache[key];
}
const monthData = (mk) => rangeData(mk + "-01", mk + "-31");

// ---------- calculations ----------
const spentOn = (ds, ex = S.expenses) => sum(ex.filter((e) => e.date === ds), (e) => e.amount);
// online expenses you mark "outside budget" (rent, a phone, a gift…) still count as spending, but not against the daily budget
const inBudget = (e) => !(e.outsideBudget && !isCash(e.method));
const budgetSpentOn = (ds, ex = S.expenses) => sum(ex.filter((e) => e.date === ds && inBudget(e)), (e) => e.amount);
const pagesOn = (ds, rd = S.reads) => sum(rd.filter((r) => r.date === ds), (r) => r.pages);
const tracked = (ds) => !S.settings.startDate || ds >= S.settings.startDate;

function readStreak() {
  const days = new Set(S.reads.filter((r) => r.pages > 0).map((r) => r.date));
  let ds = today(), n = 0;
  if (!days.has(ds)) ds = addDays(ds, -1);
  while (days.has(ds)) { n++; ds = addDays(ds, -1); }
  return n;
}
function noSpendStreak() {
  let ds = today(), n = 0;
  while (tracked(ds) && ds >= S.liveStart && spentOn(ds) === 0) { n++; ds = addDays(ds, -1); }
  return n;
}
function longestStreak(dates) {
  const s = [...new Set(dates)].sort(); let best = 0, cur = 0, prev = null;
  for (const d of s) { cur = prev && addDays(prev, 1) === d ? cur + 1 : 1; best = Math.max(best, cur); prev = d; }
  return best;
}
function monthDays(mk) {             // tracked days of this month up to today
  const out = [], t = today();
  for (let i = 1; i <= daysInMonth(mk); i++) { const ds = `${mk}-${pad(i)}`; if (ds <= t && tracked(ds)) out.push(ds); }
  return out;
}
// ---- daily budget carry-over: unspent (or overspent) budget rolls into the next day and the next month ----
const budgetStart = () => S.settings.budgetStart || today();   // the day the budget started counting
function budgetDays(mk) {   // days of mk, up to today, that the budget counts
  const days = monthDays(mk).filter((ds) => ds >= budgetStart()), t = today();
  if (mk === mkey(new Date()) && t >= budgetStart() && !days.includes(t)) days.push(t);
  return days;
}
const monthBudget = (mk) => Number((S.settings.budgetMonths || {})[mk] ?? S.settings.dailyBudget) || 0;
async function carryBefore(mk) {   // budget balance handed into mk by the months before it
  let total = 0;
  for (let m = budgetStart().slice(0, 7); m < mk; m = shiftMonth(m, 1)) total += monthCarry(m, m + "-01" >= S.liveStart ? S.expenses : (await monthData(m)).expenses);
  return total;
}
function monthCarry(mk, ex = S.expenses) {   // budget for the counted days of mk, minus what was spent on them
  const b = monthBudget(mk), days = budgetDays(mk);
  return b * days.length - sum(days, (ds) => budgetSpentOn(ds, ex));
}
function carryIn() {   // what earlier months hand over to this one
  const from = budgetStart().slice(0, 7), cur = mkey(new Date());
  let total = S.carryOld || 0;
  for (let mk = from; mk < cur; mk = shiftMonth(mk, 1)) if (mk + "-01" >= S.liveStart) total += monthCarry(mk);
  return total;
}
async function refreshCarry() {
  const cur = mkey(new Date());
  if (!S.settings.budgetStart) saveSettings({ budgetStart: today() });
  const frozen = { ...(S.settings.budgetMonths || {}) }; let changed = false, old = 0;
  for (let mk = budgetStart().slice(0, 7); mk < cur; mk = shiftMonth(mk, 1)) {
    if (!(mk in frozen)) { frozen[mk] = Number(S.settings.dailyBudget) || 0; changed = true; }   // a finished month keeps its budget
    if (mk + "-01" < S.liveStart) old += monthCarry(mk, (await monthData(mk)).expenses);
  }
  if (changed) saveSettings({ budgetMonths: frozen });
  S.carryOld = old; render();
}
function bookFund(mk, expenses) {
  const budget = Number(S.settings.dailyBudget) || 0; if (!budget) return 0;
  return monthDays(mk).filter((ds) => ds < today()).reduce((a, ds) => a + Math.max(0, budget - spentOn(ds, expenses)), 0);
}
function finishEstimate(b) {
  if (!b.startedAt || !b.totalPages) return "";
  const days = Math.max(1, (Date.now() - new Date(b.startedAt + "T00:00:00")) / 864e5);
  const pace = ((b.currentPage || 0) - (b.startPage || 0)) / days; if (pace <= 0) return "";
  const d = new Date(); d.setDate(d.getDate() + Math.ceil((b.totalPages - (b.currentPage || 0)) / pace));
  return ` · finish ≈ ${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`;
}
const backupAgeDays = () => S.settings.lastBackup ? (Date.now() - S.settings.lastBackup) / 864e5 : Infinity;
const backupDue = () => backupAgeDays() > 20 / 24;

// ---------- actions ----------
function logReading(b, page, minutes, date, note) {
  const pages = page - (b.currentPage || 0);
  if (!page || pages <= 0) { toast(`Enter a page after ${b.currentPage || 0}`); return false; }
  const done = b.totalPages && page >= b.totalPages;
  save("reads", { bookId: b.id, bookTitle: b.title, pages, minutes: minutes || 0, date: date || today(), ts: Date.now() });
  save("books", { currentPage: done ? b.totalPages : page, ...(done ? { status: "finished", finishedAt: today() } : {}) }, b.id);
  if (note) save("notes", { bookId: b.id, bookTitle: b.title, text: note, date: date || today(), ts: Date.now() });
  toast(done ? `🎉 You finished “${b.title}”! It's on your shelf.` : `+${pages} pages ✓`);
  if (done) setTimeout(() => reviewSheet(S.books.find((x) => x.id === b.id) || b), 900);
  return true;
}
function addExpense(x, id) {
  const extra = {}; if ("goalId" in x) extra.goalId = x.goalId || null; if ("outsideBudget" in x) extra.outsideBudget = !!x.outsideBudget && !isCash(x.method); if (x.smsAt) Object.assign(extra, { smsAt: x.smsAt, smsLinked: true });
  return save("expenses", { amount: x.amount, category: x.category, note: x.note || "", mood: x.mood || "happy", method: x.method || S.settings.method || "UPI", date: x.date || today(), ts: x.ts || Date.now(), ...extra }, id);
}

// ---------- quick add ----------
const KEYWORDS = {
  Food: "lunch dinner breakfast food chai tea coffee snack snacks swiggy zomato restaurant pizza burger biryani juice cafe meal dosa samosa",
  Groceries: "grocery groceries vegetables veggies sabzi milk fruits fruit blinkit zepto bigbasket dmart instamart eggs bread",
  Transport: "auto uber ola cab taxi bus metro train petrol diesel fuel rapido parking toll flight",
  Shopping: "shopping clothes shoes amazon flipkart myntra shirt jeans dress gift",
  Bills: "bill bills rent electricity recharge wifi internet phone emi netflix spotify prime subscription gas water",
  Books: "book books kindle novel bookstore",
  Health: "medicine medicines doctor pharmacy gym hospital tablets clinic",
  Fun: "movie movies cinema game games party outing concert trip",
};
const METHOD_WORDS = { upi: "UPI", gpay: "UPI", phonepe: "UPI", paytm: "UPI", online: "UPI", cash: "Cash", card: "Card", credit: "Card", debit: "Card", neft: "Net banking", imps: "Net banking", netbanking: "Net banking" };
function parseQuick(raw) {
  const t = raw.trim(); if (!t) return null; const low = t.toLowerCase();
  let m;
  if ((m = t.match(/^(?:j|journal)\s*[:\-]\s*(.+)$/i))) return { kind: "journal", text: m[1], label: `✍️ Today's line: “${m[1]}”` };
  if ((m = t.match(/^(?:n|note)\s*[:\-]\s*(.+)$/i))) {
    const b = S.books.find((x) => x.status === "reading");
    return b ? { kind: "note", text: m[1], book: b, label: `🗒️ Note on ${b.title}: “${m[1]}”` } : { kind: "err", label: "Add the book you're reading first" };
  }
  if ((m = t.match(/^(?:q|quote)\s*[:\-]\s*(.+?)(?:\s+(?:p|pg|page)\.?\s*(\d+))?$/i))) {
    const b = S.books.find((x) => x.status === "reading");
    return { kind: "quote", text: m[1].replace(/^["“]|["”]$/g, ""), page: Number(m[2]) || null, book: b, label: `❝ Quote${b ? " from " + b.title : ""}${m[2] ? ", p. " + m[2] : ""}` };
  }
  const reading = S.books.filter((x) => x.status === "reading");
  const pickBook = (rest) => reading.find((b) => rest && b.title.toLowerCase().split(/\s+/).some((w) => w.length > 3 && rest.toLowerCase().includes(w))) || reading[0];
  const mins = (low.match(/(\d+)\s*(?:m|min|mins|minutes)\b/) || [])[1];
  if ((m = low.match(/^(?:read|r)\s+(\d+)\s*(?:pages?|pgs?|p)?\b(.*)$/))) {
    const b = pickBook(m[2]); if (!b) return { kind: "err", label: "Add the book you're reading first" };
    return { kind: "read", book: b, page: (b.currentPage || 0) + Number(m[1]), minutes: Number(mins) || 0, label: `📖 +${m[1]} pages of ${b.title}${mins ? ` · ${mins} min` : ""}` };
  }
  if ((m = low.match(/^(?:on\s+)?page\s+(\d+)(.*)$/))) {
    const b = pickBook(m[2]); if (!b) return { kind: "err", label: "Add the book you're reading first" };
    return { kind: "read", book: b, page: Number(m[1]), minutes: Number(mins) || 0, label: `📖 ${b.title}: now on page ${m[1]} (+${Number(m[1]) - (b.currentPage || 0)})` };
  }
  const amtMatch = low.match(/(\d[\d,]*(?:\.\d+)?)\s*(k)?\b/);
  if (!amtMatch) return { kind: "err", label: "Add an amount, e.g. 250 lunch" };
  const amount = Number(amtMatch[1].replace(/,/g, "")) * (amtMatch[2] ? 1000 : 1);
  const date = /\byesterday\b/.test(low) ? addDays(today(), -1) : today();
  let note = t.replace(amtMatch[0].trim(), "").replace(/\byesterday\b/i, "").replace(/^\+/, "").replace(/\s+/g, " ").trim();
  if (/^(?:sip|invest(?:ed|ment)?|mutual fund|mf)\b/.test(low)) {
    note = note.replace(/^(sip|invest(ed|ment)?|mutual fund|mf)\b/i, "").trim() || "SIP";
    return { kind: "invest", amount, note, date, label: `📈 Invest ${money(amount)} · from bank · not spending, not in budget${note !== "SIP" ? " · " + note : ""}` };
  }
  if ((m = low.match(/^(?:\+|salary|income|earned|got|received|refund|freelance|gift)/))) {
    const src = /salary/.test(low) ? "Salary" : /refund/.test(low) ? "Refund" : /gift/.test(low) ? "Gift" : /earned|freelance/.test(low) ? "Freelance" : "Other";
    note = note.replace(/^(salary|income|earned|got|received|refund|freelance|gift)\b/i, "").trim();
    return { kind: "income", amount, source: src, note, date, label: `💰 Income +${money(amount)} · ${src}${note ? " · " + note : ""}${date !== today() ? " · yesterday" : ""}` };
  }
  let method = S.settings.method || "UPI";
  for (const [w, mth] of Object.entries(METHOD_WORDS)) if (new RegExp(`\\b${w}\\b`).test(low)) { method = mth; note = note.replace(new RegExp(`\\b(via |by |on )?${w}\\b`, "i"), "").trim(); }
  const mood = /regret|😩/.test(low) ? "regret" : /\bmeh\b|😐/.test(low) ? "meh" : "happy";
  note = note.replace(/\b(regret|meh)\b|😩|😐/gi, "").trim();
  let category = "Other";
  for (const [c, words] of Object.entries(KEYWORDS)) if (words.split(" ").some((w) => new RegExp(`\\b${w}\\b`).test(low))) { category = c; break; }
  return { kind: "expense", amount, category, method, mood, note, date,
    label: `💸 ${money(amount)} · ${catEmoji(category)} ${category} · ${isCash(method) ? "💵 from cash wallet" : `${methodEmoji(method)} ${method} · from bank`}${note ? " · " + note : ""}${mood !== "happy" ? " · " + (mood === "regret" ? "😩" : "😐") : ""}${date !== today() ? " · yesterday" : ""}` };
}
function applyQuick() {
  const p = parseQuick($("qaInput").value);
  if (!p) return;
  if (p.kind === "err") return toast(p.label);
  if (p.kind === "journal") { save("journal", { date: today(), text: p.text, ts: Date.now() }, today()); toast("Today's line saved ✍️"); }
  if (p.kind === "note") { save("notes", { bookId: p.book.id, bookTitle: p.book.title, text: p.text, date: today(), ts: Date.now() }); toast("Note saved 🗒️"); }
  if (p.kind === "quote") { save("quotes", { bookId: p.book?.id || null, bookTitle: p.book?.title || "", text: p.text, page: p.page, date: today(), ts: Date.now() }); toast("Quote saved ❝"); }
  if (p.kind === "read" && !logReading(p.book, p.page, p.minutes, today())) return;
  if (p.kind === "invest") { save("adjust", { type: "invest", account: "bank", amount: -p.amount, note: p.note, date: p.date, ts: Date.now() }); toast(`📈 ${money(p.amount)} invested ✓`); }
  if (p.kind === "income") { save("income", { amount: p.amount, source: p.source, to: /cash/i.test(p.note) ? "Cash" : "Bank", note: p.note.replace(/\bcash\b/i, "").trim(), date: p.date, ts: Date.now() }); toast(`+${money(p.amount)} income ✓`); }
  if (p.kind === "expense") {
    addExpense(p);
    const price = Number(S.settings.bookPrice) || 400;
    toast(p.amount >= price / 2 ? `Saved · that's about ${(p.amount / price).toFixed(1)} books 📚` : "Saved ✓");
  }
  $("qaInput").value = ""; $("qaPreview").textContent = ""; $("qaInput").blur();
}
$("qaInput").addEventListener("input", () => { const p = parseQuick($("qaInput").value); $("qaPreview").textContent = p ? "→ " + p.label : ""; });
$("qaInput").addEventListener("keydown", (e) => { if (e.key === "Enter") applyQuick(); });
$("qaAdd").onclick = applyQuick;

// ---------- render ----------
let raf;
function render() { cancelAnimationFrame(raf); raf = requestAnimationFrame(renderNow); }
function renderNow() {
  if (!S.uid) return;
  renderToday(); renderMe();
  const t = activeTab();
  if (t === "books") renderBooks(); if (t === "money") renderMoney(); if (t === "insights") renderInsights();
}

function renderToday() {
  const now = new Date(), t = today();
  const dayOfYear = Math.floor((now - new Date(now.getFullYear(), 0, 0)) / 864e5);
  $("todayDate").textContent = now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });
  $("pageTitle").textContent = `Page ${dayOfYear} of ${now.getFullYear()}`;

  // backup banner
  const age = backupAgeDays();
  $("backupBanner").innerHTML = age >= 3
    ? `<div class="banner warn row between"><div class="small">⚠️ ${age === Infinity ? "Your data isn't backed up to Drive yet" : `No Drive backup for ${Math.floor(age)} days`}</div><button class="primary sm" id="btnBannerBackup">Back up</button></div>`
    : backupDue() && !cachedToken()
      ? `<div class="banner row between"><div class="small">☁️ Today's Drive backup is ready</div><button class="primary sm" id="btnBannerBackup">Back up</button></div>` : "";
  if ($("btnBannerBackup")) { $("btnBannerBackup").onclick = () => backup(true); signInButtons(); }
  const nSms = S.inbox.length;
  $("smsBanner").innerHTML = nSms ? `<div class="banner row between"><div class="small">📩 ${nSms} transaction${nSms > 1 ? "s" : ""} from SMS need${nSms > 1 ? "" : "s"} a note</div><button class="primary sm" id="btnSms">Review</button></div>` : "";
  if (nSms) $("btnSms").onclick = () => smsSheet();
  if (nSms && !S.smsPrompted && !$("overlay").classList.contains("show")) { S.smsPrompted = true; setTimeout(() => smsSheet(), 400); }

  const goal = Number(S.settings.pageGoal) || 1, pages = pagesOn(t);
  // daily budget carries over: each counted day adds the budget, spending on those days is taken off, and the
  // balance rolls into the next month
  const budget = Number(S.settings.dailyBudget) || 0, spent = budgetSpentOn(t), outside = spentOn(t) - spent;
  const carry = carryIn(), left = carry + monthCarry(mkey(now));
  $("ringRead").innerHTML = ringSVG(pages / goal, GOLD, pages >= goal ? "🏆" : "📖");
  $("readBig").textContent = `${pages}/${goal}`;
  $("ringMoney").innerHTML = ringSVG(budget ? Math.max(0, Math.min(1, left / budget)) : 0, left >= 0 ? GOLD2 : RED, left >= 0 ? "💰" : "⚠️");
  $("moneyBig").textContent = money(left);
  $("moneySub").textContent = `${left >= 0 ? "left to spend" : "over budget"} · ${money(spent)} spent today${outside ? ` (+${money(outside)} outside budget)` : ""}${carry ? ` · ${carry > 0 ? "+" : ""}${money(carry)} from last month` : ""}`;
  $("stRead").textContent = readStreak();
  $("stSpend").textContent = noSpendStreak();

  // timer
  const ts = Number(localStorage.getItem("timerStart") || 0);
  if (ts) {
    const sec = Math.floor((Date.now() - ts) / 1e3);
    $("timerCard").innerHTML = `<div class="muted small" style="text-align:center">Reading…</div><div class="timer">${pad(Math.floor(sec / 60))}:${pad(sec % 60)}</div><button class="primary full" id="btnStopTimer">Stop and log pages</button>`;
    $("btnStopTimer").onclick = () => { const m = Math.max(1, Math.round((Date.now() - ts) / 60e3)); localStorage.removeItem("timerStart"); render(); readSheet(m); };
  } else {
    $("timerCard").innerHTML = `<button class="ghost full" id="btnStartTimer">⏱️ Start a reading session</button>`;
    $("btnStartTimer").onclick = () => { localStorage.setItem("timerStart", Date.now()); render(); };
  }

  // journal
  const j = S.journal.find((x) => x.date === t);
  if (j && !S.editJournal) {
    $("journalCard").innerHTML = `<div class="row between"><div class="muted small">✍️ Today in one line</div><button class="ghost sm" id="jEdit">Edit</button></div><div class="quote" style="margin-top:6px">${esc(j.text)}</div>`;
    $("jEdit").onclick = () => { S.editJournal = true; render(); };
  } else if (document.activeElement?.id !== "jText") {
    $("journalCard").innerHTML = `<div class="muted small">✍️ Today in one line</div><div class="qa" style="margin-top:6px"><input id="jText" maxlength="200" placeholder="What made today worth remembering?" value="${esc(j?.text || "")}"><button class="primary" id="jSave">Save</button></div>`;
    const go = () => { const v = $("jText").value.trim(); if (!v) return; save("journal", { date: t, text: v, ts: Date.now() }, t); S.editJournal = false; $("jText").blur(); toast("Today's line saved ✍️"); };
    $("jSave").onclick = go; $("jText").onkeydown = (e) => { if (e.key === "Enter") go(); };
  }

  // quote of the day
  if (S.quotes.length) {
    const h = [...t].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
    const q = [...S.quotes].sort((a, b) => (a.ts || 0) - (b.ts || 0))[h % S.quotes.length];
    $("qotd").innerHTML = `<div class="card"><div class="muted small">❝ Quote of the day</div><div class="quote" style="margin:8px 0">“${esc(q.text)}”</div><div class="muted small">${esc(q.bookTitle || "")}${q.page ? ", p. " + q.page : ""}</div></div>`;
  } else $("qotd").innerHTML = "";

  renderSaveCards();
  const items = [...S.reads.filter((r) => r.date === t).map((r) => ({ ...r, kind: "read" })),
    ...S.expenses.filter((e) => e.date === t).map((e) => ({ ...e, kind: "exp" })),
    ...S.income.filter((e) => e.date === t).map((e) => ({ ...e, kind: "inc" }))].sort((a, b) => (b.ts || 0) - (a.ts || 0));
  $("todayList").innerHTML = items.length ? items.map(itemHTML).join("") : `<div class="empty">A blank page. Write something today ✍️</div>`;
  bindItems($("todayList"));
}
setInterval(() => { if (localStorage.getItem("timerStart") && activeTab() === "today") renderToday(); }, 1000);

function itemHTML(x) {
  if (x.kind === "adj") { const t = ADJ[x.type] || ["✍️", "Adjustment"]; const shown = x.type === "atm" ? -x.amount : x.amount;
    return `<div class="item" data-kind="adj" data-id="${x.id}"><div class="emoji">${t[0]}</div><div class="grow"><div>${esc(x.note || t[1])}</div><div class="muted small">${t[1]} · ${x.account === "cash" ? "💵 cash wallet" : "🏦 bank"} · ${fmtDate(x.date)}</div></div><div class="amt muted">${x.type === "atm" ? "⇄ " + money(x.amount) : (shown > 0 ? "+" : "") + money(shown)}</div></div>`; }
  if (x.kind === "read") return `<div class="item" data-kind="read" data-id="${x.id}"><div class="emoji">📖</div><div class="grow"><div>${esc(x.bookTitle)}</div><div class="muted small">${x.minutes ? x.minutes + " min · " : ""}${fmtDate(x.date)}</div></div><div class="amt">+${x.pages} p</div></div>`;
  if (x.kind === "inc") return `<div class="item" data-kind="inc" data-id="${x.id}"><div class="emoji">${(SOURCES.find((s) => s[0] === x.source) || [, "💰"])[1]}</div><div class="grow"><div>${esc(x.note || x.source)}</div><div class="muted small">${esc(x.source)} · ${fmtDate(x.date)}</div></div><div class="amt plus">+${money(x.amount)}</div></div>`;
  const mood = (MOODS.find((m) => m[0] === x.mood) || [, ""])[1];
  return `<div class="item" data-kind="exp" data-id="${x.id}"><div class="emoji">${catEmoji(x.category)}</div><div class="grow"><div>${esc(x.note || x.category)} ${mood === "😊" ? "" : mood}</div><div class="muted small">${esc(x.category)} · ${methodEmoji(x.method)} ${esc(x.method || "")} · ${fmtDate(x.date)}${inBudget(x) ? "" : ` · <span class="tag">outside budget</span>`}</div></div><div class="amt">${money(x.amount)}</div></div>`;
}
function findEntry(kind, id) {
  const pool = (k) => [...S[k], ...Object.values(S.monthCache).flatMap((m) => m[k] || [])];
  return pool({ read: "reads", exp: "expenses", inc: "income", adj: "adjust" }[kind]).find((x) => x.id === id);
}
function bindItems(el) {
  el.querySelectorAll(".item[data-kind]").forEach((it) => it.onclick = () => {
    const x = findEntry(it.dataset.kind, it.dataset.id); if (!x) return;
    if (it.dataset.kind === "exp") return expenseSheet(x);
    if (it.dataset.kind === "inc") return incomeSheet(x);
    if (it.dataset.kind === "adj" && x.type === "invest") return investSheet(x);
    if (it.dataset.kind === "adj") return openSheet(`<h3>${(ADJ[x.type] || ["", "Adjustment"])[1]}</h3><p class="muted">${money(Math.abs(x.amount))} · ${fmtDate(x.date)}${x.note ? "<br>" + esc(x.note) : ""}</p><button class="danger full" id="del">Delete</button>`, () => { $("del").onclick = () => { remove("adjust", x.id); closeSheet(); }; });
    openSheet(`<h3>${esc(x.bookTitle)}</h3><p class="muted">${x.pages} pages on ${fmtDate(x.date)}</p><button class="danger full" id="del">Delete this entry</button>`, () => {
      $("del").onclick = () => {
        const b = S.books.find((y) => y.id === x.bookId);
        if (b) save("books", { currentPage: Math.max(0, (b.currentPage || 0) - x.pages), status: b.status === "finished" ? "reading" : b.status, finishedAt: null }, b.id);
        remove("reads", x.id); closeSheet();
      };
    });
  });
}

// ---------- books ----------
function renderBooks() {
  const by = (s) => S.books.filter((b) => b.status === s);
  const done = by("finished").sort((a, b) => (a.finishedAt || "").localeCompare(b.finishedAt || ""));
  const year = String(new Date().getFullYear()), goal = Number(S.settings.yearGoal) || 12;
  const thisYear = done.filter((b) => (b.finishedAt || "").startsWith(year)).length;
  // a year you started partway through gets a fair share of the yearly goal, and pace is measured from that day
  const y0 = new Date(+year, 0, 1), y1 = new Date(+year + 1, 0, 1), st = S.settings.startDate ? new Date(S.settings.startDate + "T00:00:00") : y0;
  const from = st > y0 ? st : y0, elapsed = Math.max(0, (Date.now() - from) / 864e5), span = (y1 - from) / 864e5;
  const partial = from > y0, goalNow = partial ? Math.max(1, Math.round((goal * span) / 365)) : goal;
  const expected = goalNow * elapsed / span, diff = thisYear - expected;
  const nowReading = by("reading")[0], est = nowReading ? finishEstimate(nowReading).replace(" · finish ≈ ", "") : "";
  const pct = Math.min(1, thisYear / goalNow), r = 34, c = 2 * Math.PI * r;
  $("goalCard").innerHTML = `<div class="row" style="gap:16px">
      <svg viewBox="0 0 84 84" width="84" height="84" style="flex:none"><circle cx="42" cy="42" r="${r}" fill="none" stroke="#1a1a1a" stroke-width="8"/>
        <circle cx="42" cy="42" r="${r}" fill="none" stroke="${GOLD}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct)}" transform="rotate(-90 42 42)"/>
        <text x="42" y="40" text-anchor="middle" font-size="20" fill="#f5f2ea" font-family="Georgia,serif">${thisYear}</text><text x="42" y="56" text-anchor="middle" font-size="10" fill="#8c877c">of ${goalNow}</text></svg>
      <div class="grow"><div class="row between"><div class="muted small">${year} reading goal</div>
        <span class="tag">${thisYear >= goalNow ? "Done 🏆" : Math.abs(diff) < 0.5 ? "On track ✓" : diff > 0 ? `${diff.toFixed(1)} ahead 🚀` : `${(-diff).toFixed(1)} behind`}</span></div>
        <div style="font-family:var(--serif);font-size:19px;margin-top:4px">${thisYear >= goalNow ? "Goal reached!" : `${goalNow - thisYear} book${goalNow - thisYear === 1 ? "" : "s"} to go`}</div>
        <div class="muted small" style="margin-top:4px">${thisYear >= goalNow ? "Raise it in Settings?" : nowReading && est ? `Finish <b style="color:var(--ink)">${esc(nowReading.title)}</b> by ${est} and you're at ${thisYear + 1} of ${goalNow}.` : `${goalNow - thisYear} to go by 31 Dec.`}</div></div></div>
    ${partial ? `<div class="muted small" style="margin-top:10px">You started on ${fmtDate(S.settings.startDate, { day: "numeric", month: "short" })}, so this year's goal is ${goalNow} (your ${goal} a year, for the weeks left). The full ${goal} counts from 1 Jan.</div>` : ""}`;
  const card = (b) => `<div class="card" data-book="${b.id}"><div class="row" style="align-items:flex-start;gap:12px">${coverImg(b, 52, 78)}<div class="grow">
      <div class="row between"><div class="grow"><h3>${esc(b.title)}</h3><div class="muted small">${esc(b.author || "")}${b.publisher ? " · " + esc(b.publisher) : ""}</div></div><div class="amt gold">${b.totalPages ? Math.round(((b.currentPage || 0) / b.totalPages) * 100) + "%" : ""}</div></div>
      ${b.totalPages ? `<div class="bar"><div style="width:${Math.min(100, ((b.currentPage || 0) / b.totalPages) * 100)}%"></div></div><div class="muted small" style="margin-top:6px">p. ${b.currentPage || 0} of ${b.totalPages}${finishEstimate(b)}</div>` : ""}</div></div></div>`;
  const hero = (b) => {
    const p = b.totalPages ? Math.min(1, (b.currentPage || 0) / b.totalPages) : 0, rr = 26, cc = 2 * Math.PI * rr, left = b.totalPages ? b.totalPages - (b.currentPage || 0) : 0;
    const days = b.startedAt ? Math.max(1, (Date.now() - new Date(b.startedAt + "T00:00:00")) / 864e5) : 0, pace = days ? ((b.currentPage || 0) - (b.startPage || 0)) / days : 0;
    const fe = finishEstimate(b).replace(" · finish ≈ ", "");
    return `<div class="card hero" data-book="${b.id}">
      <div class="row" style="align-items:flex-start;gap:14px">${coverImg(b, 92, 138)}
        <div class="grow" style="min-width:0"><h3 style="font-size:19px;line-height:1.25">${esc(b.title)}</h3><div class="muted small">${esc(b.author || "")}</div>
          ${b.totalPages ? `<div class="row" style="gap:10px;margin-top:10px">
            <svg viewBox="0 0 64 64" width="58" height="58" style="flex:none"><circle cx="32" cy="32" r="${rr}" fill="none" stroke="#1a1a1a" stroke-width="7"/><circle cx="32" cy="32" r="${rr}" fill="none" stroke="${GOLD}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${cc}" stroke-dashoffset="${cc * (1 - p)}" transform="rotate(-90 32 32)"/><text x="32" y="37" text-anchor="middle" font-size="14" font-weight="700" fill="#f5f2ea">${Math.round(p * 100)}%</text></svg>
            <div class="small"><div>p. ${b.currentPage || 0} of ${b.totalPages}</div><div class="muted">${left} pages left</div></div></div>` : ""}
        </div></div>
      ${pace > 0 && fe ? `<div class="pace">At ~${Math.round(pace)} pages a day you'll finish around <b>${fe}</b>${left ? `. ${Math.ceil(left / 7)} pages a day would finish it in a week.` : ""}</div>` : b.totalPages ? `<div class="pace">Log your pages to see when you'll finish.</div>` : ""}
      <div class="heroBtns"><button class="primary sm" data-act="read">📖 Log pages</button><button class="ghost sm" data-act="word">🔤 Word</button><button class="ghost sm" data-act="quote">❝ Quote</button><button class="ghost sm" data-act="note">🗒️ Note</button></div>
    </div>`;
  };
  $("readingList").innerHTML = by("reading").map(hero).join("") || `<div class="card empty">Nothing open right now. Add a book ↑</div>`;
  $("readingList").querySelectorAll("[data-act]").forEach((btn) => btn.onclick = (ev) => {
    ev.stopPropagation(); const id = btn.closest("[data-book]").dataset.book;
    ({ read: () => readSheet(null, id), word: () => wordSheet(null, id), quote: () => quoteSheet(null, id), note: () => noteSheet(null, id) })[btn.dataset.act]();
  });
  $("nextList").innerHTML = by("next").map(card).join("") || `<div class="card empty">Your to-read pile is empty.</div>`;
  const fund = booksGoal() ? goalAvail(booksGoal()) : 0;
  $("wishList").innerHTML = by("wish").length ? `<div class="card">${by("wish").map((b) => `<div class="item" data-book="${b.id}">${coverImg(b, 36, 54)}<div class="grow"><div>${esc(b.title)}</div><div class="muted small">${esc(b.author || "")}</div></div>
      <div style="text-align:right"><div class="amt">${b.price ? money(b.price) : ""}</div>${b.price && b.price <= fund ? `<span class="tag">Books goal covers it</span>` : ""}</div></div>`).join("")}</div>`
    : `<div class="card empty">Books you want to buy go here.</div>`;
  $("shelf").innerHTML = done.map((b, i) => {
    if (b.cover || b.coverUrl) return `<img class="shelfcover" data-book="${b.id}" src="${esc(b.cover || b.coverUrl)}" alt="${esc(b.title)}" loading="lazy">`;
    const h = Math.max(60, Math.min(100, 50 + (b.totalPages || 200) / 10)), w = Math.max(18, Math.min(34, (b.totalPages || 200) / 18));
    return `<div class="spine" data-book="${b.id}" style="height:${h}px;width:${w}px;background:${SPINES[i % SPINES.length]}">${esc(b.title)}</div>`;
  }).join("") + (done.length < 6 ? [70, 88, 62, 96, 76, 84, 66].slice(0, done.length ? 6 - done.length : 7).map((h, i) => `<div class="ghostspine" style="height:${h}px;width:${[24, 30, 20, 28, 26, 22, 30, 24, 26][i]}px"></div>`).join("") : "");
  $("shelfEmpty").innerHTML = done.length ? "" : `<div class="shelfMsg">📚 Your first finished book goes here.<br><span class="muted">Tap a book on the shelf later to see your review, notes and quotes.</span></div>`;
  $("shelfNote").textContent = done.length ? `${done.length} finished · ${thisYear} in ${year} · ${sum(done, (b) => b.totalPages).toLocaleString("en-IN")} pages total` : "";
  document.querySelectorAll("#s-books [data-book]").forEach((el) => el.onclick = () => bookDetail(S.books.find((b) => b.id === el.dataset.book)));
  renderQuotes();
  renderBookCal();
}
function renderQuotes() {
  const q = ($("quoteSearch").value || "").toLowerCase();
  const list = S.quotes.filter((x) => !q || (x.text + " " + x.bookTitle + " " + (x.note || "")).toLowerCase().includes(q)).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  $("quoteList").innerHTML = list.length ? list.map((x) => `<div class="insight" data-q="${x.id}"><div class="quote" style="font-size:16px">“${esc(x.text)}”</div>
      <div class="muted small" style="margin-top:4px">${esc(x.bookTitle || "")}${x.page ? ", p. " + x.page : ""}${x.note ? " · " + esc(x.note) : ""}</div></div>`).join("")
    : `<div class="empty">${q ? "No quotes match." : "Save lines you love. Type “q: …” in quick add."}</div>`;
  $("quoteList").querySelectorAll("[data-q]").forEach((el) => el.onclick = () => quoteSheet(S.quotes.find((x) => x.id === el.dataset.q)));
}
$("quoteSearch").oninput = renderQuotes;

// ---------- money ----------
async function renderMoney() {
  const view = S.moneyView || "spend";
  chips($("mSeg"), [["spend", "💸 Spending"], ["save", "🏦 Savings"]], view, (v) => { S.moneyView = v; renderMoney(); });
  $("spendView").style.display = view === "spend" ? "" : "none"; $("saveView").style.display = view === "save" ? "" : "none";
  if (view === "save") return renderSavings();
  const mk = S.viewMonth, f = S.moneyFilter; $("mLabel").textContent = monthLabel(mk);
  chips($("mFilter"), [["all", "All"], ["online", "🌐 Online"], ["cash", "💵 Cash"]], f, (v) => { S.moneyFilter = v; renderMoney(); });
  const { expenses: allEx, income, adjust } = await monthData(mk); if (mk !== S.viewMonth) return;
  const fx = (e) => f === "all" || (f === "cash") === isCash(e.method);
  const expenses = allEx.filter(fx);
  const spentAll = sum(allEx, (e) => e.amount), spent = sum(expenses, (e) => e.amount), inc = sum(income, (e) => e.amount);
  $("mIncome").textContent = money(inc); $("mTotal").textContent = money(spent);
  $("mTotalLbl").textContent = f === "all" ? "Spent" : f === "cash" ? "Spent in cash" : "Spent online";
  $("mSaved").textContent = inc ? money(inc - spentAll) : "—";
  const invested = sum(adjust.filter((a) => a.type === "invest"), (a) => Math.abs(a.amount));
  $("mInvested").innerHTML = invested ? (inc ? `📈 incl. ${money(invested)} invested` : `📈 ${money(invested)} invested this month`) : "";
  $("mRate").textContent = inc ? Math.round(((inc - spentAll) / inc) * 100) + "%" : "—";
  $("mRegret").textContent = money(sum(expenses.filter((e) => e.mood === "regret"), (e) => e.amount));
  const days = monthDays(mk);
  $("mNoSpend").textContent = `${days.filter((ds) => spentOn(ds, allEx) === 0).length}/${days.length}`;
  const cash = sum(allEx.filter((e) => isCash(e.method)), (e) => e.amount), online = spentAll - cash;
  $("mSplit").innerHTML = `<div class="row between small"><span>🌐 Online <b class="gold">${money(online)}</b></span><span>💵 Cash <b style="color:var(--gold2)">${money(cash)}</b></span></div>
    <div class="bar" style="height:10px;display:flex;background:#1a1a1a"><div style="width:${spentAll ? (online / spentAll) * 100 : 0}%;background:${GOLD}"></div><div style="width:${spentAll ? (cash / spentAll) * 100 : 0}%;background:${GOLD2}"></div></div>
    <div class="muted small" style="margin-top:6px">${spentAll ? `${Math.round((online / spentAll) * 100)}% online · ${Math.round((cash / spentAll) * 100)}% cash` : "No spending yet"}</div>`;
  const split = (arr) => [f === "cash" ? 0 : sum(arr.filter((e) => !isCash(e.method)), (e) => e.amount), f === "online" ? 0 : sum(arr.filter((e) => isCash(e.method)), (e) => e.amount)];
  const key = (c, l) => `<span style="display:inline-flex;align-items:center;gap:4px;margin-right:10px"><i style="width:10px;height:10px;border-radius:2px;background:${c};display:inline-block"></i>${l}</span>`;
  const legend = (f !== "cash" ? key(GOLD, "online") : "") + (f !== "online" ? key(GOLD2, "cash") : "");
  // spending calendar: each day's spending, coloured against the daily budget (follows the All / Online / Cash filter)
  $("mCalTitle").textContent = f === "all" ? "Spending calendar" : f === "cash" ? "Cash spending calendar" : "Online spending calendar";
  const bal = f === "all" ? await budgetBalances(mk, allEx) : {}; if (mk !== S.viewMonth) return;
  const cal = spendCalBody(mk, expenses, monthBudget(mk), bal);
  $("mChartMonth").innerHTML = cal.html; cal.wire($("mChartMonth"));
  // biggest expenses this month
  const topEx = expenses.slice().sort((a, b) => b.amount - a.amount).slice(0, 5);
  $("mTop").innerHTML = topEx.length ? topEx.map((e) => itemHTML({ ...e, kind: "exp" })).join("") + `<div class="muted small" style="padding-top:8px">${spent ? `These ${topEx.length} make up ${Math.round((sum(topEx, (e) => e.amount) / spent) * 100)}% of the month's spending.` : ""}</div>`
    : `<div class="empty">No spending here this month.</div>`;
  bindItems($("mTop"));
  // month by month, once there are 3 months to compare; one huge month can't flatten the rest
  const y = mk.slice(0, 4);
  $("mYearTitle").textContent = `${y}, month by month`;
  const yd = await rangeData(`${y}-01-01`, `${y}-12-31`); if (mk !== S.viewMonth) return;
  const yEx = yd.expenses, mTotals = Array.from({ length: 12 }, (_, i) => sum(yEx.filter((e) => fx(e) && e.date.startsWith(`${y}-${pad(i + 1)}`)), (e) => e.amount));
  const used = mTotals.filter(Boolean).sort((a, b) => a - b), showYear = used.length >= 3;
  $("mYearTitle").style.display = $("mChartYear").style.display = showYear ? "" : "none";
  if (showYear) $("mChartYear").innerHTML = stackChart(Array.from({ length: 12 }, (_, i) => ({ label: "JFMAMJJASOND"[i], vals: split(yEx.filter((e) => e.date.startsWith(`${y}-${pad(i + 1)}`))) })), [GOLD, GOLD2], short, legend, { totals: true, cap: used[Math.floor(used.length / 2)] * 2.5 })
    + `<div class="muted small" style="margin-top:4px">${y} total: ${money(sum(yEx.filter(fx), (e) => e.amount))}${f === "all" ? ` · income ${money(sum(yd.income, (e) => e.amount))}` : ""}</div>`;
  const breakdown = (obj, emojiOf) => { const e = Object.entries(obj).sort((a, b) => b[1] - a[1]); return e.length ? e.map(([k, v]) => `<div style="margin-bottom:10px"><div class="row between small"><span>${emojiOf(k)} ${esc(k)}</span><span>${money(v)} · ${Math.round((v / spent) * 100)}%</span></div><div class="bar"><div style="width:${(v / e[0][1]) * 100}%"></div></div></div>`).join("") : `<div class="empty">No expenses here.</div>`; };
  $("mCats").innerHTML = breakdown(groupSum(expenses, "category", (e) => e.amount), catEmoji);
  $("mMethods").innerHTML = breakdown(groupSum(expenses.map((e) => ({ ...e, method: e.method || "UPI" })), "method", (e) => e.amount), methodEmoji);
  const all = [...expenses.map((e) => ({ ...e, kind: "exp" })), ...(f === "all" ? [...income.map((e) => ({ ...e, kind: "inc" })), ...adjust.map((e) => ({ ...e, kind: "adj" }))] : [])].sort((a, b) => b.date.localeCompare(a.date) || (b.ts || 0) - (a.ts || 0));
  $("mList").innerHTML = all.length ? all.map(itemHTML).join("") : `<div class="empty">Nothing logged here this month.</div>`;
  bindItems($("mList"));
}
for (const [id, n] of [["mPrev", -1], ["mNext", 1]]) $(id).onclick = () => { S.viewMonth = shiftMonth(S.viewMonth, n); render(); };
for (const [id, n] of [["rPrev", -1], ["rNext", 1]]) $(id).onclick = () => { if (S.insMode === "year") S.insYear += n; else S.viewMonth = shiftMonth(S.viewMonth, n); render(); };

// ---------- insights ----------
function daysIn(from, to) {   // tracked days from..to, up to today
  const out = [], t = today(); for (let d = from; d <= to && d <= t; d = addDays(d, 1)) if (tracked(d)) out.push(d);
  return out;
}
function insPeriod() {   // the month or year Insights is showing, and the same stretch of the period before it
  const t = today();
  if (S.insMode === "year") {
    const y = S.insYear, cur = y === new Date().getFullYear(), py = y - 1;
    const pTo = cur ? `${py}-${t.slice(5) === "02-29" ? "02-28" : t.slice(5)}` : `${py}-12-31`;
    return { key: String(y), noun: "year", label: String(y), from: `${y}-01-01`, to: `${y}-12-31`, cur, total: daysIn(`${y}-01-01`, `${y}-12-31`).length || 365,
      pFrom: `${py}-01-01`, pTo, vs: cur ? `vs same time ${py}` : `vs ${py}`, title: cur ? `${y} so far` : `${y} in short`, firstMonth: `${y}-01`, lastMonth: `${y}-12` };
  }
  const mk = S.viewMonth, cur = mk === mkey(new Date()), pm = shiftMonth(mk, -1), cutDay = cur ? Number(t.slice(8)) : 31;
  const pTo = `${pm}-${pad(Math.min(cutDay, daysInMonth(pm)))}`, pName = monthLabel(pm, { month: "short" });
  return { key: mk, noun: "month", label: monthLabel(mk), from: `${mk}-01`, to: `${mk}-${pad(daysInMonth(mk))}`, cur, total: daysInMonth(mk),
    pFrom: `${pm}-01`, pTo, vs: cur ? `vs 1–${cutDay} ${pName}` : `vs ${pName}`, title: `${monthLabel(mk, { month: "long" })} ${cur ? "so far" : "in short"}`, firstMonth: mk, lastMonth: mk };
}
async function renderInsights() {
  const P = insPeriod(), stale = () => insPeriod().key !== P.key || insPeriod().noun !== P.noun;
  $("rLabel").textContent = P.label;
  chips($("rMode"), [["month", "Month"], ["year", "Year"]], S.insMode, (v) => { S.insMode = v; renderInsights(); });
  $("journalTitle").textContent = `✍️ Your lines this ${P.noun}`;
  const year = new Date().getFullYear();
  $("btnYear").textContent = `✨ Play your ${year} in review`;
  const { reads, expenses, income, journal } = await rangeData(P.from, P.to); if (stale()) return;
  const pages = sum(reads, (r) => r.pages), mins = sum(reads, (r) => r.minutes);
  const inRange = (d, a, b) => d && d >= a && d <= b;
  const finished = S.books.filter((b) => inRange(b.finishedAt, P.from, P.to));
  const spent = sum(expenses, (e) => e.amount), inc = sum(income, (e) => e.amount);
  const regret = sum(expenses.filter((e) => e.mood === "regret"), (e) => e.amount);
  const top = Object.entries(groupSum(expenses, "category", (e) => e.amount)).sort((a, b) => b[1] - a[1])[0];
  const topBook = Object.entries(groupSum(reads, "bookTitle", (r) => r.pages)).sort((a, b) => b[1] - a[1])[0];
  const days = daysIn(P.from, P.to);
  // the period before, cut to the same point while this one is still running, so the comparison is fair
  const pd = await rangeData(P.pFrom, P.pTo); if (stale()) return;
  const pDays = daysIn(P.pFrom, P.pTo);
  const hasPrev = pd.reads.length + pd.expenses.length + pd.income.length > 0;
  const pSpent = sum(pd.expenses, (e) => e.amount), pInc = sum(pd.income, (e) => e.amount);
  const rate = (i, sp) => (i ? Math.round(((i - sp) / i) * 100) : null);
  const delta = (cur, prev, goodUp, points) => {
    if (!hasPrev || prev == null || cur == null) return "";
    const d = cur - prev; if (!d) return `<div class="delta">same ${P.vs}</div>`;
    const txt = points ? `${Math.abs(d)} pts` : prev ? `${Math.abs(Math.round((d / prev) * 100))}%` : `+${Math.round(Math.abs(d)).toLocaleString("en-IN")}`;
    return `<div class="delta" style="color:${(d > 0) === goodUp ? GREEN : RED}">${d > 0 ? "▲" : "▼"} ${txt} ${P.vs}</div>`;
  };
  const daysRead = new Set(reads.map((r) => r.date)).size, pDaysRead = new Set(pd.reads.map((r) => r.date)).size;
  const pFinished = S.books.filter((b) => inRange(b.finishedAt, P.pFrom, P.pTo)).length;
  const noSpend = days.filter((ds) => spentOn(ds, expenses) === 0).length, pNoSpend = pDays.filter((ds) => spentOn(ds, pd.expenses) === 0).length;
  const tile = (e, big, small, d = "", id = "") => `<div class="card${id ? " tap" : ""}" ${id ? `id="${id}"` : ""} style="text-align:center"><div style="font-size:24px">${e}</div><div class="stat">${big}</div><div class="muted small">${small}</div>${d}${id ? `<div class="tapHint">${P.noun === "year" ? "See each month" : "See each day"} ›</div>` : ""}</div>`;

  // summary: budget balance at the end of the period, pages against goal, one-line verdict
  const nowMk = mkey(new Date()), lastMk = P.lastMonth < nowMk ? P.lastMonth : nowMk;
  const firstMk = [P.firstMonth, budgetStart().slice(0, 7)].sort().pop();
  const tracked = firstMk <= lastMk && daysIn(P.from, P.to).some((d) => d >= budgetStart());
  let bal = null, chart = "";
  if (tracked) {
    const start = await carryBefore(firstMk); if (stale()) return;
    let run = start; const pts = [];
    for (let m = firstMk; m <= lastMk; m = shiftMonth(m, 1)) for (const ds of budgetDays(m)) { const sp = budgetSpentOn(ds, expenses); run += monthBudget(m) - sp; pts.push({ ds, v: run, sp }); }
    bal = run; chart = budgetChart(pts, P);
  }
  const goalPages = (Number(S.settings.pageGoal) || 20) * (days.length || P.total), rp = pages / goalPages;
  const empty = !reads.length && !expenses.length && !income.length;
  const readPart = empty ? `Nothing logged in ${P.noun === "year" ? P.label : monthLabel(P.key, { month: "long" })}${P.cur ? " yet" : ""}` : !pages ? "No reading logged" : rp >= 1 ? `Great reading ${P.noun}` : rp >= 0.7 ? `Good reading ${P.noun}` : `Light reading ${P.noun}`;
  const r = rate(inc, spent);
  const moneyPart = bal != null ? (bal >= 0 ? `${money(bal)} under budget` : `${money(-bal)} over budget`) : r != null ? `saving ${r}% of income` : "";
  const sumCard = `<div class="card summary"><div class="muted small">${P.title}</div>
    <div class="verdict">${readPart}${moneyPart ? `, ${moneyPart}` : ""}.</div>
    <div class="grid2" style="gap:12px">
      <div><div class="muted small">Budget balance</div>${bal != null ? `<div class="stat" style="color:${bal >= 0 ? GOLD : RED}">${money(bal)}</div><div class="muted small">${money(monthBudget(lastMk))}/day · carries over</div>` : `<div class="stat muted">—</div><div class="muted small">budget not tracked</div>`}</div>
      <div><div class="muted small">Pages vs goal</div><div class="stat">${pages.toLocaleString("en-IN")}<span class="muted" style="font-size:15px"> / ${goalPages.toLocaleString("en-IN")}</span></div><div class="bar" style="margin-top:8px"><div style="width:${Math.min(100, Math.round(rp * 100))}%"></div></div></div>
    </div></div>`;

  $("recap").innerHTML = `${sumCard}${chart}<div class="grid2">
      ${tile("📖", pages.toLocaleString("en-IN"), "pages read", delta(pages, sum(pd.reads, (x) => x.pages), true), "tPages")}${tile("📅", `${daysRead}/${days.length || P.total}`, "days you read", delta(daysRead, pDaysRead, true))}
      ${tile("📚", finished.length, finished.length === 1 ? "book finished" : "books finished", delta(finished.length, pFinished, true))}${tile("⏱️", mins >= 60 ? Math.round(mins / 6) / 10 + "h" : mins + "m", "time reading", delta(mins, sum(pd.reads, (x) => x.minutes), true))}
      ${tile("💸", money(spent), "spent", delta(spent, pSpent, false), "tSpent")}${tile("💰", r != null ? r + "%" : "—", "savings rate", delta(r, rate(pInc, pSpent), true, true))}
      ${tile("😩", money(regret), "regret spending", delta(regret, sum(pd.expenses.filter((e) => e.mood === "regret"), (e) => e.amount), false))}${tile("🧊", noSpend, "no-spend days", delta(noSpend, pNoSpend, true))}
    </div><div style="height:12px"></div>
    ${topBook ? `<div class="card"><div class="muted small">Book of the ${P.noun}</div><h3>${esc(topBook[0])}</h3><div class="muted small">${topBook[1].toLocaleString("en-IN")} pages</div></div>` : ""}
    ${top ? `<div class="card"><div class="muted small">Biggest spending category</div><h3>${catEmoji(top[0])} ${esc(top[0])}</h3><div class="muted small">${money(top[1])} · ${Math.round((top[1] / spent) * 100)}% of the ${P.noun}</div></div>` : ""}`;
  wireBudgetChart();
  $("tPages").onclick = () => (P.noun === "year" ? pagesYear(S.insYear) : pagesCalendar(P.key));
  $("tSpent").onclick = () => (P.noun === "year" ? spendYear(S.insYear) : spendCalendar(P.key));
  $("journalList").innerHTML = journal.length ? [...journal].sort((a, b) => b.date.localeCompare(a.date)).map((j) => `<div class="insight"><div class="muted small">${fmtDate(j.date)}</div><div class="quote" style="font-size:16px">${esc(j.text)}</div></div>`).join("") : `<div class="empty">No lines yet this ${P.noun}.</div>`;
  $("moodCard").innerHTML = moodInsights();
  const priced = S.books.filter((b) => b.price && b.totalPages && b.status === "finished").map((b) => ({ b, cpp: b.price / b.totalPages })).sort((a, c) => a.cpp - c.cpp);
  $("valueCard").innerHTML = priced.length ? priced.slice(0, 6).map(({ b, cpp }, i) => `<div class="insight row" data-vb="${b.id}" style="gap:12px;cursor:pointer">${coverImg(b, 34, 51)}<div class="grow"><div>${i === 0 ? "🏅 " : ""}${esc(b.title)}</div><div class="muted small">${money(b.price)} · ${b.totalPages} pages${b.rating ? " · " + "★".repeat(b.rating) : ""}</div></div><div class="amt gold">${CURRENCY}${cpp.toFixed(2)}<span class="muted small">/page</span></div></div>`).join("")
    + (priced.length > 1 ? `<div class="muted small" style="padding-top:8px">Average ${CURRENCY}${(sum(priced, (x) => x.b.price) / sum(priced, (x) => x.b.totalPages)).toFixed(2)} per page across ${priced.length} books.</div>` : "")
    : `<div class="empty">Add the price you paid to finished books to see your best-value reads.</div>`;
  $("valueCard").querySelectorAll("[data-vb]").forEach((el) => el.onclick = () => bookDetail(S.books.find((b) => b.id === el.dataset.vb)));
  $("heatRead").innerHTML = heatmap("read"); $("heatSpend").innerHTML = heatmap("spend");
  renderTrends();
}

function moodInsights() {
  const t = today(), from = [addDays(t, -60), S.liveStart, S.settings.startDate || S.liveStart].sort().pop();
  const days = []; for (let d = from; d < t; d = addDays(d, 1)) days.push(d);
  if (days.length < 7) return `<div class="empty">Keep logging for a week and patterns will appear here 🌱<br><span class="small">(${days.length}/7 days so far)</span></div>`;
  const ex = S.expenses.filter((e) => e.date >= from && e.date < t);
  const readSet = new Set(S.reads.filter((r) => r.pages > 0).map((r) => r.date));
  const rd = days.filter((d) => readSet.has(d)), nr = days.filter((d) => !readSet.has(d));
  const avg = (ds, f) => ds.length ? sum(ds, (d) => sum(ex.filter((e) => e.date === d && f(e)), (e) => e.amount)) / ds.length : 0;
  const out = [];
  if (rd.length >= 3 && nr.length >= 3) {
    const a = avg(rd, () => true), b = avg(nr, () => true);
    if (a && b && Math.abs(a - b) / Math.max(a, b) > 0.1) out.push(a < b ? `📖 On days you read, you spend <b class="gold">${Math.round((1 - a / b) * 100)}% less</b> (${short(a)} vs ${short(b)} a day).` : `📖 You spend <b class="gold">${Math.round((a / b - 1) * 100)}% more</b> on reading days (${short(a)} vs ${short(b)}). Café reading sessions?`);
    const ra = avg(rd, (e) => e.mood === "regret"), rb = avg(nr, (e) => e.mood === "regret");
    if (rb > 0 && ra < rb) out.push(`😩 Regret spending is <b class="gold">${ra ? (rb / ra).toFixed(1) + "×" : "much"} higher</b> on days you don't read.`);
    else if (ra > 0 && ra > rb) out.push(`😩 Regret spending is a bit higher on reading days (${short(ra)} vs ${short(rb)} a day).`);
  }
  const regret = ex.filter((e) => e.mood === "regret"), total = sum(ex, (e) => e.amount);
  if (regret.length) {
    const [c, v] = Object.entries(groupSum(regret, "category", (e) => e.amount)).sort((a, b) => b[1] - a[1])[0];
    out.push(`🎯 Most regretted: <b class="gold">${catEmoji(c)} ${esc(c)}</b> (${money(v)}). ${Math.round((sum(regret, (e) => e.amount) / total) * 100)}% of all spending felt like regret.`);
  }
  const wk = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"], byW = Array(7).fill(0), cntW = Array(7).fill(0);
  days.forEach((d) => { const w = new Date(d + "T00:00:00").getDay(); byW[w] += spentOn(d, ex); cntW[w]++; });
  const avgW = byW.map((v, i) => (cntW[i] ? v / cntW[i] : 0)), maxW = avgW.indexOf(Math.max(...avgW));
  if (avgW[maxW] > 0) out.push(`📅 <b class="gold">${wk[maxW]}</b> are your most expensive: ${short(avgW[maxW])} on average.`);
  const byM = groupSum(ex, "method", (e) => e.amount), cash = byM.Cash || 0;
  if (cash && total) out.push(`💵 Cash is ${Math.round((cash / total) * 100)}% of your spending. Cash is the easiest money to lose track of.`);
  const ns = days.filter((d) => spentOn(d, ex) === 0).length;
  out.push(`🧊 ${ns} no-spend day${ns === 1 ? "" : "s"} in the last ${days.length} days. Best run: ${longestStreak(days.filter((d) => spentOn(d, ex) === 0)) } days.`);
  return out.map((s) => `<div class="insight">${s}</div>`).join("");
}

// ---------- pages calendar: tap "pages read" in Insights ----------
const pageLevel = (p, goal) => (p <= 0 ? 0 : p >= goal * 1.5 ? 1 : p >= goal ? 0.75 : p >= goal / 2 ? 0.5 : 0.28);
function pageCell(op, inner, extra = "", cls = "") {   // gold cell whose strength follows the reading goal
  const dark = op >= 0.75;
  return `<div class="pcell${op ? "" : " none"}${cls ? " " + cls : ""}" ${extra} style="${op ? `background:rgba(232,178,58,${op});color:${dark ? "#000" : "var(--ink)"}` : ""}">${inner}</div>`;
}
const pageLegend = () => `<div class="row small muted" style="gap:12px;flex-wrap:wrap;margin-top:12px">${[[0, "none"], [0.28, "some"], [0.75, "goal"], [1, "1.5× goal"]].map(([o, l]) => `<span class="row" style="gap:5px"><i class="lg" style="background:${o ? `rgba(232,178,58,${o})` : "#141414"}"></i>${l}</span>`).join("")}</div>`;
function pageCalBody(mk, reads) {   // calendar grid + a day panel; used in Insights and on the Books tab
  const goal = Number(S.settings.pageGoal) || 20, t = today();
  const by = {}; for (const r of reads) if (r.pages > 0) (by[r.date] = by[r.date] || []).push(r);
  const pagesOf = (ds) => sum(by[ds] || [], (r) => r.pages);
  const n = daysInMonth(mk), first = (new Date(mk + "-01T00:00:00").getDay() + 6) % 7;   // Monday = 0
  const best = Object.keys(by).sort((a, b) => pagesOf(b) - pagesOf(a))[0];
  let cells = "";
  for (let i = 0; i < first; i++) cells += `<div></div>`;
  for (let d = 1; d <= n; d++) {
    const ds = `${mk}-${pad(d)}`, pg = pagesOf(ds);
    cells += ds > t ? `<div class="pcell future"><span class="pd">${d}</span></div>`
      : pageCell(pageLevel(pg, goal), `<span class="pd">${d}</span><b>${pg || ""}</b>`, `data-day="${ds}"${ds === t ? ' data-today="1"' : ""}`);
  }
  const dayInfo = (ds) => {
    const rs = by[ds] || [];
    return `<b>${fmtDate(ds, { weekday: "long", day: "numeric", month: "long" })}</b><div class="muted small" style="margin-top:2px">${rs.length
      ? `${pagesOf(ds)} pages${pagesOf(ds) >= goal ? " · goal reached 🏆" : ` · ${goal - pagesOf(ds)} short of your ${goal}-page goal`}` : ds > t ? "Still to come" : "No reading logged"}</div>`
      + rs.map((r) => `<div class="row between small" style="margin-top:8px"><span>📖 ${esc(r.bookTitle || "")}</span><span>${r.pages} p${r.minutes ? ` · ${r.minutes} min` : ""}</span></div>`).join("");
  };
  const startDay = mk === mkey(new Date()) ? t : best || `${mk}-01`;
  const html = `<div class="pcal">${["M", "T", "W", "T", "F", "S", "S"].map((x) => `<div class="pdow">${x}</div>`).join("")}${cells}</div>
    ${pageLegend()}<div class="muted small" style="margin-top:6px">Colours compare each day with your ${goal}-page daily goal.</div>
    <div class="card dayInfo" style="margin-top:12px;background:#0a0a0a">${dayInfo(startDay)}</div>`;
  const wire = (el) => {
    const info = el.querySelector(".dayInfo");
    const pick = (cell) => { el.querySelectorAll(".pcell.sel").forEach((c) => c.classList.remove("sel")); cell.classList.add("sel"); info.innerHTML = dayInfo(cell.dataset.day); };
    el.querySelectorAll("[data-day]").forEach((c) => c.onclick = () => pick(c));
    const st = el.querySelector(`[data-day="${startDay}"]`); if (st) st.classList.add("sel");
  };
  return { html, wire, pagesOf, best, total: sum(reads, (r) => r.pages), daysRead: Object.keys(by).length };
}
async function pagesCalendar(mk) {
  const { reads } = await monthData(mk), cal = pageCalBody(mk, reads), best = cal.best;
  openSheet(`<div class="row between" style="padding-right:44px"><button class="ghost sm" id="pcPrev">‹</button><h3>${monthLabel(mk)}</h3><button class="ghost sm" id="pcNext" ${mk >= mkey(new Date()) ? "disabled style=\"opacity:.3\"" : ""}>›</button></div>
    <div class="grid3" style="margin-top:12px">
      <div><div class="stat">${cal.total.toLocaleString("en-IN")}</div><div class="muted small">pages</div></div>
      <div><div class="stat">${cal.daysRead}</div><div class="muted small">days read</div></div>
      <div><div class="stat">${best ? cal.pagesOf(best) : "—"}</div><div class="muted small">${best ? "best · " + fmtDate(best, { day: "numeric", month: "short" }) : "best day"}</div></div>
    </div>
    <div style="margin-top:14px">${cal.html}</div>`, (el) => {
    $("pcPrev").onclick = () => pagesCalendar(shiftMonth(mk, -1));
    if (mk < mkey(new Date())) $("pcNext").onclick = () => pagesCalendar(shiftMonth(mk, 1));
    cal.wire(el);
  });
}
// reading calendar on the Books tab, with its own month switch
async function renderBookCal() {
  const cur = mkey(new Date()), mk = S.bookCalMonth = S.bookCalMonth && S.bookCalMonth <= cur ? S.bookCalMonth : cur;
  const { reads } = await monthData(mk); if (mk !== S.bookCalMonth) return;
  const cal = pageCalBody(mk, reads), el = $("bookCal");
  el.innerHTML = `<div class="row between"><button class="ghost sm" id="bcPrev">‹</button><b style="font-family:var(--serif);font-size:17px">${monthLabel(mk)}</b><button class="ghost sm" id="bcNext" ${mk >= cur ? "disabled style=\"opacity:.3\"" : ""}>›</button></div>
    <div class="grid3" style="margin:12px 0 14px">
      <div><div class="stat">${cal.total.toLocaleString("en-IN")}</div><div class="muted small">pages</div></div>
      <div><div class="stat">${cal.daysRead}</div><div class="muted small">days read</div></div>
      <div><div class="stat">${cal.best ? cal.pagesOf(cal.best) : "—"}</div><div class="muted small">${cal.best ? "best · " + fmtDate(cal.best, { day: "numeric", month: "short" }) : "best day"}</div></div>
    </div>${cal.html}`;
  cal.wire(el);
  $("bcPrev").onclick = () => { S.bookCalMonth = shiftMonth(mk, -1); renderBookCal(); };
  if (mk < cur) $("bcNext").onclick = () => { S.bookCalMonth = shiftMonth(mk, 1); renderBookCal(); };
}
async function pagesYear(y) {
  const { reads } = await rangeData(`${y}-01-01`, `${y}-12-31`), goal = Number(S.settings.pageGoal) || 20;
  const cur = mkey(new Date());
  let cells = "";
  for (let m = 1; m <= 12; m++) {
    const mk = `${y}-${pad(m)}`, rs = reads.filter((r) => r.date.startsWith(mk)), pg = sum(rs, (r) => r.pages);
    const days = monthDays(mk).length || daysInMonth(mk), dr = new Set(rs.filter((r) => r.pages > 0).map((r) => r.date)).size;
    cells += mk > cur ? `<div class="pcell future mcell"><span class="pd">${monthLabel(mk, { month: "short" })}</span></div>`
      : pageCell(pageLevel(pg / days, goal), `<span class="pd">${monthLabel(mk, { month: "short" })}</span><b>${pg ? pg.toLocaleString("en-IN") : ""}</b><span class="pd2">${dr ? dr + " days" : ""}</span>`, `data-month="${mk}"`, "mcell");
  }
  openSheet(`<div class="row between" style="padding-right:44px"><button class="ghost sm" id="pyPrev">‹</button><h3>${y}</h3><button class="ghost sm" id="pyNext">›</button></div>
    <div class="grid3" style="margin-top:12px">
      <div><div class="stat">${sum(reads, (r) => r.pages).toLocaleString("en-IN")}</div><div class="muted small">pages</div></div>
      <div><div class="stat">${new Set(reads.filter((r) => r.pages > 0).map((r) => r.date)).size}</div><div class="muted small">days read</div></div>
      <div><div class="stat">${S.books.filter((b) => (b.finishedAt || "").startsWith(String(y))).length}</div><div class="muted small">books finished</div></div>
    </div>
    <div class="pyear" style="margin-top:14px">${cells}</div>
    <div class="muted small" style="margin-top:10px">Colour shows your average pages a day against your goal. Tap a month to see each day.</div>
    ${pageLegend()}`, (el) => {
    $("pyPrev").onclick = () => pagesYear(y - 1); $("pyNext").onclick = () => pagesYear(y + 1);
    el.querySelectorAll("[data-month]").forEach((c) => c.onclick = () => pagesCalendar(c.dataset.month));
  });
}
// ---------- spending calendar: tap "spent" in Insights ----------
const kAmt = (n) => (n >= 1e5 ? (n / 1e5).toFixed(1).replace(/\.0$/, "") + "L" : n >= 1e3 ? (n / 1e3).toFixed(1).replace(/\.0$/, "") + "k" : String(Math.round(n)));
function spendColor(sp, budget) {   // same scale as the spending heatmap
  if (sp <= 0) return null;
  if (budget && sp > budget) return { bg: RED, dark: false };
  const op = !budget ? 0.5 : sp > budget * 0.66 ? 0.75 : sp > budget * 0.33 ? 0.5 : 0.28;
  return { bg: `rgba(232,178,58,${op})`, dark: op >= 0.75 };
}
function spendCell(sp, budget, inner, extra = "", cls = "") {
  const c = spendColor(sp, budget);
  return `<div class="pcell${c ? "" : " none"}${cls ? " " + cls : ""}" ${extra} style="${c ? `background:${c.bg};color:${c.dark ? "#000" : "var(--ink)"}` : ""}">${inner}</div>`;
}
const spendLegend = () => `<div class="row small muted" style="gap:12px;flex-wrap:wrap;margin-top:12px">${[["#141414", "no spend"], ["rgba(232,178,58,.28)", "low"], ["rgba(232,178,58,.75)", "high"], [RED, "over budget"]].map(([c, l]) => `<span class="row" style="gap:5px"><i class="lg" style="background:${c}"></i>${l}</span>`).join("")}</div>`;
function spendCalBody(mk, expenses, budget, bal = {}) {   // calendar grid + a day panel; used in Insights and on the Money tab
  const t = today(), by = {}; for (const e of expenses) (by[e.date] = by[e.date] || []).push(e);
  const spOf = (ds) => sum(by[ds] || [], (e) => e.amount), inOf = (ds) => sum((by[ds] || []).filter(inBudget), (e) => e.amount);
  const n = daysInMonth(mk), first = (new Date(mk + "-01T00:00:00").getDay() + 6) % 7;
  let cells = "";
  for (let i = 0; i < first; i++) cells += `<div></div>`;
  for (let d = 1; d <= n; d++) {
    const ds = `${mk}-${pad(d)}`, sp = spOf(ds);
    cells += ds > t ? `<div class="pcell future"><span class="pd">${d}</span></div>`
      : spendCell(inOf(ds), budget, `<span class="pd">${d}</span><b>${sp ? kAmt(sp) : tracked(ds) ? "🧊" : ""}</b>${sp > inOf(ds) ? `<span class="obDot" title="has spending outside budget"></span>` : ""}`, `data-day="${ds}"${ds === t ? ' data-today="1"' : ""}`);
  }
  const big = Object.keys(by).sort((a, b) => spOf(b) - spOf(a))[0];
  const dayInfo = (ds) => {
    const es = (by[ds] || []).slice().sort((a, b) => (a.ts || 0) - (b.ts || 0)), sp = inOf(ds), out = spOf(ds) - sp;
    const vs = budget ? (sp > budget ? ` · <span style="color:${RED}">${money(sp - budget)} over the day's ${money(budget)}</span>` : ` · ${money(budget - sp)} under the day's ${money(budget)}`) : "";
    return `<b>${fmtDate(ds, { weekday: "long", day: "numeric", month: "long" })}</b>
      <div class="muted small" style="margin-top:2px">${ds > t ? "Still to come" : sp || out ? `Spent ${money(sp)}${vs}${out ? ` · plus ${money(out)} outside budget` : ""}` : "No spending 🧊"}</div>
      ${ds in bal ? `<div class="small" style="margin-top:4px">Budget balance after this day: <b style="color:${bal[ds] >= 0 ? GOLD : RED}">${money(bal[ds])}</b></div>` : ""}`
      + es.map((e) => `<div class="row between small" style="margin-top:8px;gap:10px"><span class="grow">${catEmoji(e.category)} ${esc(e.note || e.category)} <span class="muted">${methodEmoji(e.method)}${e.mood === "regret" ? " 😩" : ""}</span>${inBudget(e) ? "" : ` <span class="tag">outside budget</span>`}</span><span>${money(e.amount)}</span></div>`).join("");
  };
  const startDay = mk === mkey(new Date()) ? t : big || `${mk}-01`;
  const html = `<div class="pcal">${["M", "T", "W", "T", "F", "S", "S"].map((x) => `<div class="pdow">${x}</div>`).join("")}${cells}</div>
    ${spendLegend()}${budget ? `<div class="muted small" style="margin-top:6px">Colours compare each day with your ${money(budget)} daily budget. 🧊 = no spending. <span class="obDot" style="position:static;display:inline-block"></span> = has spending outside budget.</div>` : ""}
    <div class="card dayInfo" style="margin-top:12px;background:#0a0a0a">${dayInfo(startDay)}</div>`;
  const wire = (el) => {
    const info = el.querySelector(".dayInfo");
    const pick = (cell) => { el.querySelectorAll(".pcell.sel").forEach((c) => c.classList.remove("sel")); cell.classList.add("sel"); info.innerHTML = dayInfo(cell.dataset.day); };
    el.querySelectorAll("[data-day]").forEach((c) => c.onclick = () => pick(c));
    const st = el.querySelector(`[data-day="${startDay}"]`); if (st) st.classList.add("sel");
  };
  return { html, wire, spOf, big };
}
async function budgetBalances(mk, expenses) {   // budget balance after each counted day of mk
  const bal = {}, budget = monthBudget(mk);
  if (budgetDays(mk).length) { let run = await carryBefore(mk); for (const ds of budgetDays(mk)) { run += budget - budgetSpentOn(ds, expenses); bal[ds] = run; } }
  return bal;
}
async function spendCalendar(mk) {
  const { expenses } = await monthData(mk), budget = monthBudget(mk);
  const cal = spendCalBody(mk, expenses, budget, await budgetBalances(mk, expenses));
  const total = sum(expenses, (e) => e.amount), noSpend = monthDays(mk).filter((ds) => !cal.spOf(ds)).length;
  openSheet(`<div class="row between" style="padding-right:44px"><button class="ghost sm" id="scPrev">‹</button><h3>${monthLabel(mk)}</h3><button class="ghost sm" id="scNext" ${mk >= mkey(new Date()) ? "disabled style=\"opacity:.3\"" : ""}>›</button></div>
    <div class="grid3" style="margin-top:12px">
      <div><div class="stat">${money(total)}</div><div class="muted small">spent</div></div>
      <div><div class="stat">${noSpend}</div><div class="muted small">no-spend days</div></div>
      <div><div class="stat">${cal.big ? money(cal.spOf(cal.big)) : "—"}</div><div class="muted small">${cal.big ? "biggest · " + fmtDate(cal.big, { day: "numeric", month: "short" }) : "biggest day"}</div></div>
    </div><div style="margin-top:14px">${cal.html}</div>`, (el) => {
    $("scPrev").onclick = () => spendCalendar(shiftMonth(mk, -1));
    if (mk < mkey(new Date())) $("scNext").onclick = () => spendCalendar(shiftMonth(mk, 1));
    cal.wire(el);
  });
}
async function spendYear(y) {
  const { expenses } = await rangeData(`${y}-01-01`, `${y}-12-31`), cur = mkey(new Date());
  let cells = "";
  for (let m = 1; m <= 12; m++) {
    const mk = `${y}-${pad(m)}`, es = expenses.filter((e) => e.date.startsWith(mk)), sp = sum(es, (e) => e.amount);
    const days = monthDays(mk), ns = days.filter((ds) => !es.some((e) => e.date === ds)).length;
    cells += mk > cur ? `<div class="pcell future mcell"><span class="pd">${monthLabel(mk, { month: "short" })}</span></div>`
      : spendCell(days.length ? sum(es.filter(inBudget), (e) => e.amount) / days.length : 0, monthBudget(mk), `<span class="pd">${monthLabel(mk, { month: "short" })}</span><b>${sp ? kAmt(sp) : ""}</b><span class="pd2">${days.length && ns ? ns + " no-spend" : ""}</span>`, `data-month="${mk}"`, "mcell");
  }
  const tot = sum(expenses, (e) => e.amount);
  const months = [...new Set(expenses.map((e) => e.date.slice(0, 7)))];
  openSheet(`<div class="row between" style="padding-right:44px"><button class="ghost sm" id="syPrev">‹</button><h3>${y}</h3><button class="ghost sm" id="syNext">›</button></div>
    <div class="grid3" style="margin-top:12px">
      <div><div class="stat">${money(tot)}</div><div class="muted small">spent</div></div>
      <div><div class="stat">${months.length ? money(tot / months.length) : "—"}</div><div class="muted small">a month on average</div></div>
      <div><div class="stat">${daysIn(`${y}-01-01`, `${y}-12-31`).filter((ds) => !expenses.some((e) => e.date === ds)).length}</div><div class="muted small">no-spend days</div></div>
    </div>
    <div class="pyear" style="margin-top:14px">${cells}</div>
    <div class="muted small" style="margin-top:10px">Colour shows your average spend a day against your daily budget. Tap a month to see each day.</div>
    ${spendLegend()}`, (el) => {
    $("syPrev").onclick = () => spendYear(y - 1); $("syNext").onclick = () => spendYear(y + 1);
    el.querySelectorAll("[data-month]").forEach((c) => c.onclick = () => spendCalendar(c.dataset.month));
  });
}
function heatmap(kind) {
  const weeks = 26, t = today(), tDow = (new Date().getDay() + 6) % 7;   // Monday = 0
  const start = addDays(t, -(weeks - 1) * 7 - tDow);
  const goal = Number(S.settings.pageGoal) || 20, budget = Number(S.settings.dailyBudget) || 500;
  const cs = 11, gap = 2, W = weeks * (cs + gap) + 22, H = 7 * (cs + gap) + 16;
  let cells = "", labels = "";
  for (let i = 0; i < weeks * 7; i++) {
    const ds = addDays(start, i); if (ds > t) break;
    const col = Math.floor(i / 7), row = i % 7, x = 22 + col * (cs + gap), y = 14 + row * (cs + gap);
    if (row === 0 && Number(ds.slice(8)) <= 7) labels += `<text x="${x}" y="9" font-size="9" fill="#8c877c">${monthLabel(ds.slice(0, 7), { month: "short" })}</text>`;
    let fill = "#141414", op = 1;
    if (tracked(ds) && ds >= S.liveStart) {
      if (kind === "read") { const p = pagesOn(ds); if (p > 0) { fill = GOLD; op = p >= goal * 1.5 ? 1 : p >= goal ? 0.75 : p >= goal / 2 ? 0.5 : 0.28; } }
      else { const s = budgetSpentOn(ds); if (spentOn(ds) === 0) { fill = "#1f1f1f"; } else if (s > budget) fill = RED; else { fill = GOLD; op = s > budget * 0.66 ? 0.75 : s > budget * 0.33 ? 0.5 : 0.28; } }
    } else fill = "#0a0a0a";
    cells += `<rect x="${x}" y="${y}" width="${cs}" height="${cs}" rx="2" fill="${fill}" fill-opacity="${op}"><title>${fmtDate(ds)}: ${kind === "read" ? pagesOn(ds) + " pages" : money(spentOn(ds))}</title></rect>`;
  }
  ["M", "", "W", "", "F", "", ""].forEach((l, r) => l && (labels += `<text x="6" y="${14 + r * (cs + gap) + 9}" font-size="9" fill="#8c877c">${l}</text>`));
  const sw = (c, o, l) => `<span style="display:inline-flex;align-items:center;gap:4px;margin-right:10px"><i style="width:10px;height:10px;border-radius:2px;background:${c};opacity:${o};display:inline-block"></i>${l}</span>`;
  const legend = kind === "read" ? sw("#1f1f1f", 1, "none") + sw(GOLD, 0.28, "some") + sw(GOLD, 0.75, "goal") + sw(GOLD, 1, "1.5× goal")
    : sw("#1f1f1f", 1, "no spend") + sw(GOLD, 0.28, "low") + sw(GOLD, 0.75, "high") + sw(RED, 1, "over budget");
  const cnt = kind === "read" ? new Set(S.reads.map((r) => r.date)).size : "";
  return `<div style="overflow-x:auto"><svg viewBox="0 0 ${W} ${H}" width="100%" style="min-width:300px">${labels}${cells}</svg></div><div class="muted small" style="margin-top:8px">${legend}</div>${kind === "read" ? `<div class="muted small" style="margin-top:6px">${cnt} reading days in the last 6 months · longest streak ${longestStreak(S.reads.map((r) => r.date))} days</div>` : ""}`;
}

function budgetChart(pts, P) {   // running budget balance, one point per counted day
  const b = monthBudget(pts.length ? pts[pts.length - 1].ds.slice(0, 7) : P.lastMonth);
  const head = `<h3>Budget balance, day by day</h3><div class="muted small">Each day adds ${money(b)}; spending takes it away. Aim for the line to finish at 0 or above.</div>`;
  if (pts.length < 2) return `<div class="card">${head}<div class="empty" style="padding:14px 0 4px">The line appears once you have two days of budget.</div></div>`;
  const W = 340, H = 170, L = 8, Rr = 52, T = 14, B = 22, d0 = P.noun === "year" ? pts[0].ds : P.from, dn = (ds) => Math.round((new Date(ds + "T00:00:00") - new Date(d0 + "T00:00:00")) / 864e5), n = dn(P.to);
  const lo = Math.min(0, ...pts.map((p) => p.v)), hi = Math.max(0, ...pts.map((p) => p.v)), span = hi - lo || 1;
  const x = (ds) => L + (dn(ds) / Math.max(1, n)) * (W - L - Rr), y = (v) => T + ((hi - v) / span) * (H - T - B);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p.ds).toFixed(1)},${y(p.v).toFixed(1)}`).join("");
  const y0 = y(0), x1 = x(pts[0].ds), xn = x(pts[pts.length - 1].ds), last = pts[pts.length - 1];
  const area = `${line}L${xn.toFixed(1)},${y0.toFixed(1)}L${x1.toFixed(1)},${y0.toFixed(1)}Z`;
  const dm = (ds) => fmtDate(ds, { day: "numeric", month: "short" }), mid = addDays(d0, Math.round(n / 2));
  const tk = P.noun === "year" ? [[d0, dm(d0)], [mid, dm(mid)], [P.to, dm(P.to)]]
    : [[P.from, "1"], [`${P.key}-${pad(Math.ceil(P.total / 2))}`, String(Math.ceil(P.total / 2))], [P.to, String(P.total)]].map(([d, l]) => [d, `${l} ${monthLabel(P.key, { month: "short" })}`]);
  const ticks = tk.map(([d, l], i) => `<text x="${i === 2 ? W - Rr : x(d)}" y="${H - 6}" font-size="10" fill="#8c877c" text-anchor="${["start", "middle", "end"][i]}">${l}</text>`).join("");
  const svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" class="bchart" style="margin-top:10px;touch-action:pan-y">
    <defs><clipPath id="bcUp"><rect x="0" y="0" width="${W}" height="${y0}"/></clipPath><clipPath id="bcDn"><rect x="0" y="${y0}" width="${W}" height="${H}"/></clipPath></defs>
    <path d="${area}" fill="${GOLD}" opacity=".14" clip-path="url(#bcUp)"/><path d="${area}" fill="${RED}" opacity=".10" clip-path="url(#bcDn)"/>
    <line x1="${L}" x2="${W - Rr}" y1="${y0}" y2="${y0}" stroke="#8c877c" stroke-dasharray="3 4" stroke-width="1"/>
    <text x="${W - Rr + 6}" y="${y0 + 3.5}" font-size="10" fill="#8c877c">0</text>
    <path d="${line}" fill="none" stroke="${GOLD}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${xn}" cy="${y(last.v)}" r="4" fill="${last.v >= 0 ? GOLD : RED}" stroke="#0f0f0f" stroke-width="2"/>
    <text x="${xn + 8}" y="${y(last.v) + (Math.abs(y(last.v) - y0) < 12 ? (last.v >= 0 ? -6 : 14) : 4)}" font-size="11" fill="#f5f2ea" font-weight="600">${short(Math.abs(last.v)).replace(CURRENCY, last.v < 0 ? "−" + CURRENCY : CURRENCY)}</text>
    ${ticks}
    <g class="bhover" style="display:none"><line y1="${T}" y2="${H - B}" stroke="#8c877c" stroke-width="1"/><circle r="4" stroke="#0f0f0f" stroke-width="2"/></g>
  </svg><div class="btip muted small" style="min-height:18px;margin-top:4px">Tap the line to see any day.</div>`;
  S.bchart = { pts: pts.map((p) => ({ ...p, cx: x(p.ds), cy: y(p.v) })), W };
  return `<div class="card">${head}${svg}</div>`;
}
function wireBudgetChart() {
  const svg = document.querySelector("#recap .bchart"); if (!svg || !S.bchart) return;
  const g = svg.querySelector(".bhover"), tip = svg.parentElement.querySelector(".btip"), { pts, W } = S.bchart;
  const show = (ev) => {
    const r = svg.getBoundingClientRect(), mx = ((ev.clientX - r.left) / r.width) * W;
    const p = pts.reduce((a, c) => (Math.abs(c.cx - mx) < Math.abs(a.cx - mx) ? c : a));
    g.style.display = ""; g.querySelector("line").setAttribute("x1", p.cx); g.querySelector("line").setAttribute("x2", p.cx);
    const c = g.querySelector("circle"); c.setAttribute("cx", p.cx); c.setAttribute("cy", p.cy); c.setAttribute("fill", p.v >= 0 ? GOLD : RED);
    tip.innerHTML = `<b style="color:var(--ink)">${fmtDate(p.ds)}</b> · balance <b style="color:${p.v >= 0 ? GOLD : RED}">${money(p.v)}</b> · spent ${money(p.sp)}`;
  };
  svg.addEventListener("pointerdown", show); svg.addEventListener("pointermove", show);
}
function barChart(groups, colors, fmt, legend) {          // groups: [{label, vals:[...]}]
  const W = 340, H = 150, top = 14, bottom = 22, n = groups.length, k = groups[0]?.vals.length || 1;
  const max = Math.max(1, ...groups.flatMap((g) => g.vals));
  const gw = (W - 10) / n, bw = Math.min(22, (gw - 8) / k);
  let s = "";
  groups.forEach((g, i) => {
    const gx = 5 + i * gw + (gw - bw * k) / 2;
    g.vals.forEach((v, j) => {
      const h = (v / max) * (H - top - bottom), x = gx + j * bw, y = H - bottom - h;
      s += `<rect x="${x}" y="${y}" width="${bw - 2}" height="${Math.max(h, v ? 2 : 0)}" rx="3" fill="${colors[j]}"><title>${g.label}: ${fmt(v)}</title></rect>`;
      if (v && k === 1) s += `<text x="${x + (bw - 2) / 2}" y="${y - 3}" font-size="9" fill="#8c877c" text-anchor="middle">${fmt(v)}</text>`;
    });
    s += `<text x="${5 + i * gw + gw / 2}" y="${H - 6}" font-size="10" fill="#8c877c" text-anchor="middle">${g.label}</text>`;
  });
  s += `<line x1="0" x2="${W}" y1="${H - bottom}" y2="${H - bottom}" stroke="#242424"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="margin-top:8px">${s}</svg>${legend ? `<div class="muted small">${legend}</div>` : ""}`;
}
function renderTrends() {
  const cur = mkey(new Date()), months = [5, 4, 3, 2, 1, 0].map((i) => shiftMonth(cur, -i));
  const inM = (arr, mk) => arr.filter((x) => x.date.startsWith(mk));
  const lab = (mk) => monthLabel(mk, { month: "short" });
  const key = (c, l) => `<span style="display:inline-flex;align-items:center;gap:4px;margin-right:10px"><i style="width:10px;height:10px;border-radius:2px;background:${c};display:inline-block"></i>${l}</span>`;
  $("chMoney").innerHTML = barChart(months.map((mk) => ({ label: lab(mk), vals: [sum(inM(S.income, mk), (e) => e.amount), sum(inM(S.expenses, mk), (e) => e.amount)] })), [GOLD2, GOLD], short, key(GOLD2, "income") + key(GOLD, "spent"));
  $("chPages").innerHTML = barChart(months.map((mk) => ({ label: lab(mk), vals: [sum(inM(S.reads, mk), (r) => r.pages)] })), [GOLD], (v) => String(Math.round(v)));
  const from = addDays(today(), -56), ex = S.expenses.filter((e) => e.date >= from);
  const wk = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], tot = Array(7).fill(0), cnt = Array(7).fill(0);
  for (let d = from; d < today(); d = addDays(d, 1)) { if (!tracked(d)) continue; const w = (new Date(d + "T00:00:00").getDay() + 6) % 7; tot[w] += spentOn(d, ex); cnt[w]++; }
  $("chWeek").innerHTML = barChart(wk.map((l, i) => ({ label: l, vals: [cnt[i] ? tot[i] / cnt[i] : 0] })), [GOLD], short, "Last 8 weeks");
  const six = S.expenses.filter((e) => e.date >= months[0] + "-01");
  const topCats = Object.entries(groupSum(six, "category", (e) => e.amount)).sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]);
  const cc = [GOLD, GOLD2, "#8a6a1f"];
  $("chCats").innerHTML = topCats.length ? barChart(months.map((mk) => ({ label: lab(mk), vals: topCats.map((c) => sum(inM(six, mk).filter((e) => e.category === c), (e) => e.amount)) })), cc, short, topCats.map((c, i) => key(cc[i], catEmoji(c) + " " + c)).join(""))
    : `<div class="empty">No spending yet.</div>`;
}

// ---------- year in review ----------
$("btnYear").onclick = async () => {
  const y = new Date().getFullYear(), from = `${y}-01-01`, to = `${y}-12-31`;
  toast("Gathering your year…");
  let d; try { d = await rangeData(from, to); } catch (e) { return toast("Couldn't load your year: " + (e.code || e.message)); }
  const done = S.books.filter((b) => (b.finishedAt || "").startsWith(String(y)));
  const pages = sum(d.reads, (r) => r.pages), mins = sum(d.reads, (r) => r.minutes);
  const spent = sum(d.expenses, (e) => e.amount), inc = sum(d.income, (e) => e.amount);
  const regret = sum(d.expenses.filter((e) => e.mood === "regret"), (e) => e.amount);
  const topBook = Object.entries(groupSum(d.reads, "bookTitle", (r) => r.pages)).sort((a, b) => b[1] - a[1])[0];
  const topCat = Object.entries(groupSum(d.expenses, "category", (e) => e.amount)).sort((a, b) => b[1] - a[1])[0];
  const yq = S.quotes.filter((q) => (q.date || "").startsWith(String(y)));
  const fav = yq.length ? yq[Math.floor(Math.random() * yq.length)] : null;
  const days = []; for (let ds = [from, S.settings.startDate || from].sort().pop(); ds <= today() && ds <= to; ds = addDays(ds, 1)) days.push(ds);
  const noSpend = days.filter((ds) => spentOn(ds, d.expenses) === 0);
  const firstLine = [...d.journal].sort((a, b) => a.date.localeCompare(b.date))[0];
  const slides = [
    { em: "📖", big: String(y), lbl: "Your year, in chapters", sub: "Tap to turn the page →" },
    { em: "📄", big: pages.toLocaleString("en-IN"), lbl: "pages read", sub: mins ? `That's ${Math.round(mins / 60)} hours with a book in your hands.` : `About ${Math.round(pages / 300)} average-sized books' worth.` },
    { em: "📚", big: done.length, lbl: done.length === 1 ? "book finished" : "books finished", sub: done.length ? done.slice(0, 5).map((b) => b.title).join(" · ") + (done.length > 5 ? " …" : "") : "Next year's shelf is waiting." },
    (() => { const r = done.filter((b) => b.rating).sort((a, b) => b.rating - a.rating)[0]; return r && { em: "⭐", big: esc(r.title), lbl: `your top-rated book · ${"★".repeat(r.rating)}`, sub: r.review ? `“${esc(r.review.slice(0, 140))}${r.review.length > 140 ? "…" : ""}”` : "", small: true }; })(),
    topBook && { em: "🏆", big: esc(topBook[0]), lbl: "your book of the year", sub: `${topBook[1]} pages read`, small: true },
    { em: "🔥", big: longestStreak(d.reads.map((r) => r.date)), lbl: "day longest reading streak", sub: `${new Set(d.reads.map((r) => r.date)).size} days with reading this year` },
    fav && { em: "❝", big: `“${esc(fav.text)}”`, lbl: "", sub: `${esc(fav.bookTitle || "")}${fav.page ? ", p. " + fav.page : ""}`, quote: true },
    { em: "💸", big: money(spent), lbl: "spent", sub: topCat ? `Most of it on ${catEmoji(topCat[0])} ${topCat[0]} (${money(topCat[1])})` : "" },
    inc && { em: "💰", big: Math.round(((inc - spent) / inc) * 100) + "%", lbl: "of your income saved", sub: `${money(inc - spent)} kept out of ${money(inc)}` },
    setUp() && (() => { const nb = nowBalances(); const ms = S.months.filter((m) => m.id.startsWith(String(y))); const saved = sum(ms, (m) => m.saved) + (nb ? nb.f.bank : 0);
      return { em: "🏦", big: (saved >= 0 ? "+" : "") + money(saved), lbl: "added to your savings", sub: nb ? `Bank balance now ${money(nb.bank)}${activeGoals().length ? " · " + activeGoals().map((g) => g.emoji + " " + money(goalAvail(g))).join(" · ") : ""}` : "" }; })(),
    { em: "🧊", big: noSpend.length, lbl: "no-spend days", sub: `Best run: ${longestStreak(noSpend)} days in a row` },
    { em: "😩", big: money(regret), lbl: "regret spending", sub: spent ? `${Math.round((regret / spent) * 100)}% of everything. Next year's chapter?` : "" },
    d.journal.length && { em: "✍️", big: d.journal.length, lbl: "days written in one line", sub: firstLine ? `Your first: “${esc(firstLine.text)}”` : "" },
    { em: "✨", big: "The end", lbl: `of ${y}'s chapter`, sub: "Screenshot any page to share it. Tap to close." },
  ].filter(Boolean);
  $("toast").style.display = "none"; playStory(slides);
};
function playStory(slides) {
  let i = 0; const el = $("story");
  const draw = () => {
    const s = slides[i];
    el.innerHTML = `<div class="bars">${slides.map((_, k) => `<div class="${k <= i ? "on" : ""}"></div>`).join("")}</div>
      <div class="row between" style="margin-top:10px"><span class="muted small">Pages & Purse · ${new Date().getFullYear()}</span><button class="ghost sm" id="storyX">✕</button></div>
      <div class="slide"><div class="em">${s.em}</div><div class="big" style="${s.quote ? "font-size:26px;font-style:italic;line-height:1.4" : s.small ? "font-size:34px" : ""}">${s.big}</div><div class="lbl">${s.lbl}</div><div class="sub">${s.sub}</div></div>
      <div class="muted small" style="text-align:center">${i + 1} / ${slides.length}</div>`;
    $("storyX").onclick = (e) => { e.stopPropagation(); el.classList.remove("show"); };
  };
  el.onclick = (e) => { const back = e.clientX < window.innerWidth * 0.3; if (back) i = Math.max(0, i - 1); else if (i === slides.length - 1) return el.classList.remove("show"); else i++; draw(); };
  draw(); el.classList.add("show");
}

// ---------- settings ----------
function renderMe() {
  $("meEmail").textContent = "Signed in as " + S.email;
  if (!$("setMethod").options.length) $("setMethod").innerHTML = METHODS.map(([m, e]) => `<option value="${m}">${e} ${m}</option>`).join("");
  if (!["INPUT", "SELECT"].includes(document.activeElement?.tagName) || activeTab() !== "me") {
    $("setPages").value = S.settings.pageGoal; $("setYearGoal").value = S.settings.yearGoal; $("setBudget").value = S.settings.dailyBudget; $("setBudgetStart").value = budgetStart();
    $("setBookPrice").value = S.settings.bookPrice; $("setMethod").value = S.settings.method || "UPI";
  }
  const age = backupAgeDays();
  $("backupInfo").innerHTML = S.settings.lastBackup
    ? `Last backup: ${new Date(S.settings.lastBackup).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}${age >= 3 ? ` <span style="color:var(--red)">(${Math.floor(age)} days ago)</span>` : ""} · folder “Pages & Purse Backup” in your Drive`
    : `<span style="color:var(--red)">No backup yet.</span>`;
  renderSmsSetup();
}
$("btnSaveSettings").onclick = () => {
  saveSettings({ pageGoal: Number($("setPages").value) || 20, yearGoal: Number($("setYearGoal").value) || 12, dailyBudget: Number($("setBudget").value) || 0, budgetStart: $("setBudgetStart").value || budgetStart(), bookPrice: Number($("setBookPrice").value) || 400, method: $("setMethod").value }); refreshCarry();
  toast("Saved ✓");
};

// ---------- sheets ----------
$("btnReadNow").onclick = () => readSheet();
$("btnSpendNow").onclick = () => expenseSheet();
$("btnAddExp").onclick = () => expenseSheet();
$("btnAddInc").onclick = () => incomeSheet();
$("btnAddSip").onclick = () => investSheet();
$("btnAddBook").onclick = () => bookSheet();
$("btnAddWish").onclick = () => bookSheet(null, "wish");
$("btnAddQuote").onclick = () => quoteSheet();

function readSheet(minutes, bookId) {
  const reading = S.books.filter((b) => b.status === "reading");
  if (!reading.length) { toast("Add the book you're reading first"); return bookSheet(null, "reading"); }
  openSheet(`<h3>Log reading</h3><p class="muted small">Which page are you on now?</p>
    <label>Book</label><select id="rBook">${reading.map((b) => `<option value="${b.id}" ${b.id === bookId ? "selected" : ""}>${esc(b.title)}</option>`).join("")}</select>
    <label>Now on page</label><input id="rPage" type="number" inputmode="numeric">
    <label>Minutes (optional)</label><input id="rMin" type="number" inputmode="numeric" value="${minutes || ""}">
    <label>A few lines about today's reading (optional)</label><textarea id="rNote" rows="3" placeholder="What stayed with you?"></textarea>
    <label>Date</label><input id="rDate" type="date" value="${today()}">
    <button class="primary full" id="rSave">Save</button>`, () => {
    const hint = () => { const b = S.books.find((x) => x.id === $("rBook").value); $("rPage").placeholder = `last: p. ${b.currentPage || 0}${b.totalPages ? " of " + b.totalPages : ""}`; };
    hint(); $("rBook").onchange = hint; setTimeout(() => $("rPage").focus(), 250);
    $("rSave").onclick = () => { if (logReading(S.books.find((x) => x.id === $("rBook").value), Number($("rPage").value), Number($("rMin").value), $("rDate").value, $("rNote").value.trim())) closeSheet(); };
  });
}

function expenseSheet(e, pre = {}) {
  let cat = e?.category || pre.category || "Food", mood = e?.mood || "happy", method = e?.method || pre.method || S.settings.method || "UPI";
  const goals = activeGoals();
  openSheet(`<h3>${e ? "Edit expense" : pre.title || "Add expense"}</h3>${pre.hint ? `<p class="muted small" style="margin-top:4px">${pre.hint}</p>` : ""}
    <label>Amount (${CURRENCY})</label><input id="eAmt" type="number" inputmode="decimal" value="${e?.amount ?? pre.amount ?? ""}" style="font-size:28px;font-family:var(--serif)">
    <label>Where did you spend it?</label><input id="eNote" placeholder="Lunch at Café Mocha" value="${esc(e?.note || pre.note || "")}">
    <label>Category</label><div class="chips" id="eCats"></div>
    <label>Paid from</label><div class="grid2" id="eFrom" style="margin:4px 0 10px"></div>
    <div id="eHowWrap"><label>How did you pay online?</label><div class="chips" id="eMeth"></div>
      <label class="obToggle"><input type="checkbox" id="eOut" ${e?.outsideBudget || pre.outsideBudget ? "checked" : ""}><span><b>Outside my daily budget</b><br><span class="muted small">For one-offs like rent, a phone or a gift. Still counted in Money and savings, just not against your ${money(Number(S.settings.dailyBudget) || 0)} a day.</span></span></label></div>
    <label>How do you feel about it?</label><div class="chips" id="eMood"></div>
    ${goals.length ? `<label>Paid from a savings goal? (optional)</label><select id="eGoal"><option value="">No, regular spending</option>${goals.map((g) => `<option value="${g.id}" ${g.id === (e?.goalId || pre.goalId) ? "selected" : ""}>${g.emoji} ${esc(g.name)} (${money(goalAvail(g))} left)</option>`).join("")}</select>` : ""}
    <label>Date</label><input id="eDate" type="date" value="${e?.date || pre.date || today()}">
    <button class="primary full" id="eSave">Save</button>
    ${e ? `<button class="danger full" id="eDel" style="margin-top:8px">Delete</button>` : ""}`, () => {
    chips($("eCats"), CATS.map(([c, em]) => [c, `${em} ${c}`]), cat, (v) => (cat = v));
    let online = isCash(method) ? (isCash(S.settings.method) ? "UPI" : S.settings.method || "UPI") : method;
    const drawFrom = () => {
      const nb = nowBalances(), cash = isCash(method);
      $("eFrom").innerHTML = [["bank", "🏦 Bank (online)", nb?.bank], ["cash", "💵 Cash wallet", nb?.cash]].map(([k, l, bal]) =>
        `<button type="button" class="fromBtn ${(k === "cash") === cash ? "on" : ""}" data-k="${k}"><div>${l}</div>${bal != null ? `<div class="small" style="opacity:.75">${money(bal)} left</div>` : ""}</button>`).join("");
      $("eFrom").querySelectorAll("button").forEach((b) => b.onclick = () => { method = b.dataset.k === "cash" ? "Cash" : online; drawFrom(); });
      $("eHowWrap").style.display = cash ? "none" : "";
      chips($("eMeth"), METHODS.filter((m) => !isCash(m[0])).map(([m, em]) => [m, `${em} ${m}`]), online, (v) => { online = method = v; });
    };
    drawFrom();
    chips($("eMood"), MOODS.map(([m, em]) => [m, em + " " + m]), mood, (v) => (mood = v));
    $("eNote").oninput = () => { const g = guessCategory($("eNote").value); if (g !== "Other" && g !== cat) { cat = g; chips($("eCats"), CATS.map(([c, em]) => [c, `${em} ${c}`]), cat, (v) => (cat = v)); } };
    if (!e) setTimeout(() => (pre.amount ? $("eNote") : $("eAmt")).focus(), 250);
    $("eSave").onclick = () => {
      const amount = Number($("eAmt").value); if (!amount || amount <= 0) return toast("Enter an amount");
      addExpense({ amount, category: cat, method, mood, note: $("eNote").value.trim(), date: $("eDate").value || today(), ts: e?.ts, goalId: $("eGoal")?.value || null, smsAt: e?.smsAt, outsideBudget: $("eOut").checked }, e?.id);
      closeSheet();
      const price = Number(S.settings.bookPrice) || 400;
      toast(`${isCash(method) ? "💵 From cash wallet" : "🏦 From bank"} ✓${amount >= price / 2 ? ` · about ${(amount / price).toFixed(1)} books 📚` : ""}`);
      pre.after && setTimeout(pre.after, 500);
    };
    if (e) $("eDel").onclick = () => { if (confirm("Delete this expense?")) { remove("expenses", e.id); closeSheet(); } };
  });
}

function incomeSheet(x, pre = {}) {
  let src = x?.source || pre.source || "Salary", to = x?.to || pre.to || "Bank";
  openSheet(`<h3>${x ? "Edit income" : pre.title || "Add income"}</h3>
    <label>Amount (${CURRENCY})</label><input id="iAmt" type="number" inputmode="decimal" value="${x?.amount ?? pre.amount ?? ""}" style="font-size:28px;font-family:var(--serif)">
    <label>Source</label><div class="chips" id="iSrc"></div>
    <label>Received in</label><div class="chips" id="iTo"></div>
    <label>Note</label><input id="iNote" placeholder="November salary" value="${esc(x?.note || pre.note || "")}">
    <label>Date</label><input id="iDate" type="date" value="${x?.date || pre.date || today()}">
    <button class="primary full" id="iSave">Save</button>
    ${x ? `<button class="danger full" id="iDel" style="margin-top:8px">Delete</button>` : ""}`, () => {
    chips($("iSrc"), SOURCES.map(([s, em]) => [s, `${em} ${s}`]), src, (v) => (src = v));
    chips($("iTo"), [["Bank", "🏦 Bank"], ["Cash", "💵 Cash"]], to, (v) => (to = v));
    if (!x) setTimeout(() => $("iAmt").focus(), 250);
    $("iSave").onclick = () => {
      const amount = Number($("iAmt").value); if (!amount || amount <= 0) return toast("Enter an amount");
      save("income", { amount, source: src, to, note: $("iNote").value.trim(), date: $("iDate").value || today(), ts: x?.ts || Date.now(), ...(x?.smsAt ? { smsAt: x.smsAt } : {}) }, x?.id);
      closeSheet(); toast(`+${money(amount)} income ✓`); pre.after && setTimeout(pre.after, 500);
    };
    if (x) $("iDel").onclick = () => { if (confirm("Delete this income entry?")) { remove("income", x.id); closeSheet(); } };
  });
}

function quoteSheet(q, bookId, back) {
  const books = S.books.filter((b) => b.status !== "wish");
  const sel = q?.bookId || bookId || S.books.find((b) => b.status === "reading")?.id || "";
  openSheet(`<h3>${q ? "Edit quote" : "Save a quote"}</h3>
    <label>The line</label><textarea id="qText" rows="4" placeholder="Type or paste the line you loved">${esc(q?.text || "")}</textarea>
    <label>Book</label><select id="qBook"><option value="">—</option>${books.map((b) => `<option value="${b.id}" ${b.id === sel ? "selected" : ""}>${esc(b.title)}</option>`).join("")}</select>
    <label>Page (optional)</label><input id="qPage" type="number" inputmode="numeric" value="${q?.page || ""}">
    <label>Your note (optional)</label><input id="qNote" value="${esc(q?.note || "")}" placeholder="Why it hit you">
    <button class="primary full" id="qSave">Save</button>
    ${q ? `<button class="danger full" id="qDel" style="margin-top:8px">Delete</button>` : ""}`, () => {
    if (!q) setTimeout(() => $("qText").focus(), 250);
    $("qSave").onclick = () => {
      const text = $("qText").value.trim(); if (!text) return toast("Add the line first");
      const b = S.books.find((x) => x.id === $("qBook").value);
      save("quotes", { text, bookId: b?.id || null, bookTitle: b?.title || "", page: Number($("qPage").value) || null, note: $("qNote").value.trim(), date: q?.date || today(), ts: q?.ts || Date.now() }, q?.id);
      closeSheet(); toast("Quote saved ❝"); back && setTimeout(back, 80);
    };
    if (q) $("qDel").onclick = () => { if (confirm("Delete this quote?")) { remove("quotes", q.id); closeSheet(); back && setTimeout(back, 80); } };
  });
}

function bookSheet(b, defaultStatus) {
  let status = b?.status || defaultStatus || "reading";
  let cover = b?.cover || "", coverUrl = b?.coverUrl || "";
  openSheet(`<h3>${b ? "Edit book" : status === "wish" ? "Add to wishlist" : "Add a book"}</h3>
    <label>Title (or ISBN)</label><input id="bTitle" value="${esc(b?.title || "")}" placeholder="Atomic Habits">
    <label>Author</label><input id="bAuthor" value="${esc(b?.author || "")}" placeholder="James Clear">
    <label>Publisher</label><input id="bPub" value="${esc(b?.publisher || "")}" placeholder="Penguin">
    <button class="ghost full" id="bFind">🔍 Find cover and details online</button>
    <div id="bResults" style="margin-top:10px"></div>
    <label>Cover</label>
    <div class="row" style="align-items:flex-end;margin:6px 0 12px"><div id="bCover"></div>
      <div class="grow" style="display:flex;flex-direction:column;gap:8px">
        <button class="ghost sm" id="bPhotoBtn">📷 Use my own photo</button>
        <button class="ghost sm" id="bNoCover">Remove cover</button>
        <input type="file" id="bPhoto" accept="image/*" style="display:none">
      </div></div>
    <div class="grid2"><div><label>Total pages</label><input id="bTotal" type="number" inputmode="numeric" value="${b?.totalPages || ""}"></div>
    <div><label>Current page</label><input id="bCur" type="number" inputmode="numeric" value="${b?.currentPage || 0}"></div></div>
    <label>Price (what you paid, or wishlist price)</label><input id="bPrice" type="number" inputmode="decimal" value="${b?.price || ""}" placeholder="${CURRENCY}">
    <label>Status</label><div class="chips" id="bStatus"></div>
    <button class="primary full" id="bSave">Save</button>
    ${b && b.status === "wish" ? `<button class="ghost full" id="bBought" style="margin-top:8px">🎉 Bought it, move to Up next</button>` : ""}
    ${b ? `<button class="danger full" id="bDel" style="margin-top:8px">Delete book</button>` : ""}`, () => {
    const showCover = () => { $("bCover").innerHTML = coverImg({ title: $("bTitle").value || "?", cover, coverUrl }, 72, 108); };
    showCover();
    chips($("bStatus"), [["reading", "📖 Reading"], ["next", "🔖 Up next"], ["finished", "✔︎ Finished"], ["wish", "🛒 Wishlist"]], status, (v) => (status = v));
    $("bFind").onclick = async () => {
      const t = $("bTitle").value.trim(); if (!t) return toast("Type the title first");
      $("bResults").innerHTML = `<div class="muted small">Searching…</div>`;
      const res = await searchBooks(t, $("bAuthor").value.trim(), $("bPub").value.trim());
      if (!res.length) { $("bResults").innerHTML = `<div class="muted small">Nothing found online. Add your own photo below.</div>`; return; }
      $("bResults").innerHTML = `<div class="muted small" style="margin-bottom:6px">Tap the right one. None of these? Use your own photo below.</div><div class="results">${res.map((r, i) => `<div class="res" data-i="${i}">${coverImg({ title: r.title, coverUrl: r.cover }, 72, 108)}<div class="small" style="margin-top:4px">${esc(r.title)}</div><div class="muted" style="font-size:11px">${esc(r.author || "")}${r.publisher ? " · " + esc(r.publisher) : ""}${r.pages ? " · " + r.pages + "p" : ""}</div></div>`).join("")}</div>`;
      $("bResults").querySelectorAll(".res").forEach((el) => el.onclick = () => {
        const r = res[+el.dataset.i];
        $("bResults").querySelectorAll(".res").forEach((x) => x.classList.remove("on")); el.classList.add("on");
        $("bTitle").value = r.title; if (r.author) $("bAuthor").value = r.author; if (r.publisher) $("bPub").value = r.publisher;
        if (r.pages && !Number($("bTotal").value)) $("bTotal").value = r.pages;
        if (r.cover) { coverUrl = r.cover; cover = ""; } showCover(); toast("Got it ✓");
      });
    };
    $("bPhotoBtn").onclick = () => $("bPhoto").click();
    $("bPhoto").onchange = async () => {
      const file = $("bPhoto").files[0]; if (!file) return;
      try { cover = await compressImage(file); coverUrl = ""; showCover(); toast("Photo added ✓"); } catch { toast("Couldn't read that photo"); }
    };
    $("bNoCover").onclick = () => { cover = ""; coverUrl = ""; showCover(); };
    $("bSave").onclick = () => {
      const title = $("bTitle").value.trim(); if (!title) return toast("Add a title");
      const cur = Number($("bCur").value) || 0;
      const data = { title, author: $("bAuthor").value.trim(), publisher: $("bPub").value.trim(), cover, coverUrl, totalPages: Number($("bTotal").value) || 0, currentPage: cur, price: Number($("bPrice").value) || 0, status };
      if (!b) Object.assign(data, { createdAt: today(), startedAt: today(), startPage: cur });
      if (b && b.status !== "reading" && status === "reading") Object.assign(data, { startedAt: today(), startPage: cur });
      const justFinished = status === "finished" && !b?.finishedAt;
      if (justFinished) Object.assign(data, { finishedAt: today(), currentPage: data.totalPages || cur });
      if (status !== "finished") data.finishedAt = null;
      const id = save("books", data, b?.id); closeSheet(); toast("Saved ✓");
      if (justFinished) setTimeout(() => reviewSheet(S.books.find((x) => x.id === id) || { ...data, id }), 600);
    };
    if ($("bBought")) $("bBought").onclick = () => {
      save("books", { status: "next" }, b.id);
      if (b.price && confirm(`Log ${money(b.price)} as a 📚 Books expense${booksGoal() ? " paid from your Books goal" : ""}?`)) addExpense({ amount: b.price, category: "Books", note: b.title, mood: "happy", goalId: booksGoal()?.id || null });
      closeSheet(); toast("Enjoy your new book 📚");
    };
    if (b) $("bDel").onclick = () => { if (confirm(`Delete “${b.title}”? Reading logs, notes and quotes stay.`)) { remove("books", b.id); closeSheet(); } };
  });
}

// ---------- backup: Google Drive ----------
async function getToken(interactive) {
  const t = cachedToken(); if (t || !interactive) return t;
  if (signInNotReady("Getting Google ready… the button will tell you when to tap again")) return null;
  const r = await signInWithPopup(auth, provider(true), browserPopupRedirectResolver);
  if (!isOwner(r.user)) { await signOut(auth); throw new Error("wrong account"); }
  keepToken(r); return cachedToken();
}
async function gfetch(token, url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { Authorization: "Bearer " + token, ...(opts.headers || {}) } });
  if (r.status === 401) { sessionStorage.removeItem("driveToken"); throw new Error("expired"); }
  if (!r.ok) throw new Error("Drive error " + r.status);
  return r;
}
async function findFile(token, name, parent) {
  const q = encodeURIComponent(`name='${name}' and trashed=false${parent ? ` and '${parent}' in parents` : ""}`);
  const j = await (await gfetch(token, `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc`)).json();
  return j.files?.[0];
}
async function ensureFolder(token) {
  const f = await findFile(token, "Pages & Purse Backup"); if (f) return f.id;
  const r = await gfetch(token, "https://www.googleapis.com/drive/v3/files", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Pages & Purse Backup", mimeType: "application/vnd.google-apps.folder" }) });
  return (await r.json()).id;
}
async function upsertFile(token, folder, name, text) {
  const f = await findFile(token, name, folder);
  if (f) return gfetch(token, `https://www.googleapis.com/upload/drive/v3/files/${f.id}?uploadType=media`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: text });
  const bd = "chapters" + Date.now();
  const body = `--${bd}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [folder], mimeType: "application/json" })}\r\n--${bd}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${bd}--`;
  return gfetch(token, "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart", { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${bd}` }, body });
}
async function buildBackup() {
  const snaps = await Promise.all(COLS.map((c) => fetchAll(c)));
  const { lastBackup, ...settings } = S.settings;
  const out = { app: "pages-and-purse", version: 3, exportedAt: new Date().toISOString(), email: S.email, settings };
  COLS.forEach((c, i) => (out[c] = snaps[i]));
  return out;
}
let backingUp = false;
async function backup(interactive) {
  if (DEMO.on) return interactive && toast("Sample mode: nothing is saved or backed up");
  if (backingUp) return; backingUp = true;
  try {
    const token = await getToken(interactive); if (!token) return;
    const text = JSON.stringify(await buildBackup(), null, 1), folder = await ensureFolder(token);
    await upsertFile(token, folder, "pages-purse-backup-latest.json", text);
    await upsertFile(token, folder, `pages-purse-backup-${mkey(new Date())}.json`, text);
    saveSettings({ lastBackup: Date.now() }); render();
    if (interactive) toast("Backed up to Google Drive ☁️");
  } catch (err) {
    if (interactive) toast(err.message === "expired" ? "Drive session expired. Tap Back up again." : err.code === "auth/popup-blocked" ? "Google sign-in is ready now. Tap Back up again."
      : err.code === "auth/popup-closed-by-user" || err.code === "auth/cancelled-popup-request" || err.code === "auth/user-cancelled" ? "Backup cancelled: Google's window was closed before you picked your account."
      : err.code === "auth/network-request-failed" || err.message === "Failed to fetch" || err.message === "Load failed" ? "Backup failed: no internet connection. Try again when you have signal."
      : "Backup failed: " + (err.code || err.message));
  } finally { backingUp = false; }
}
function maybeAutoBackup() { if (!DEMO.on && backupDue() && cachedToken()) backup(false); }
$("btnBackup").onclick = () => backup(true);

$("btnRestore").onclick = async () => {
  if (DEMO.on) return toast("Not available in sample mode");
  try {
    const token = await getToken(true); if (!token) return;
    const folder = await findFile(token, "Pages & Purse Backup");
    const f = folder && await findFile(token, "pages-purse-backup-latest.json", folder.id);
    if (!f) return toast("No backup found in your Drive");
    const data = await (await gfetch(token, `https://www.googleapis.com/drive/v3/files/${f.id}?alt=media`)).json();
    const counts = COLS.map((c) => `${(data[c] || []).length} ${c}`).join(" · ");
    if (!confirm(`Restore backup from ${new Date(data.exportedAt).toLocaleString("en-IN")}?\n${counts}\nEntries with the same ID are overwritten. Nothing is deleted.`)) return;
    const ops = [[null, null, data.settings || {}]];
    for (const c of COLS) (data[c] || []).forEach((x) => ops.push([c, x.id, x]));
    for (let i = 0; i < ops.length; i += 400) {
      const batch = writeBatch(db);
      ops.slice(i, i + 400).forEach(([c, id, x]) => batch.set(c ? doc(col(c), id) : userDoc(), x, { merge: true }));
      await batch.commit();
    }
    S.monthCache = {}; toast("Restored ✓");
  } catch (err) { toast(err.code === "auth/popup-blocked" ? "Google sign-in is ready now. Tap Restore again." : "Restore failed: " + (err.code || err.message)); }
};

// ---------- export ----------
async function saveFile(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file] }); } catch {} return; }
  const a = document.createElement("a"); a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
$("btnExport").onclick = async () => saveFile(`pages-purse-${today()}.json`, JSON.stringify(await buildBackup(), null, 1), "application/json");
$("btnCsv").onclick = async () => {
  const [e, i, a] = await Promise.all([fetchAll("expenses"), fetchAll("income"), fetchAll("adjust")]);
  const q = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const rows = [...e.map((x) => ["Expense", x.date, x.amount, q(x.category), q(x.method || ""), kindOf(x.method), q(x.note), x.mood || "", q(goalName(x.goalId))]),
    ...i.map((x) => ["Income", x.date, x.amount, q(x.source), x.to === "Cash" ? "Cash" : "Bank", "", q(x.note), "", ""]),
    ...a.map((x) => ["Bank/Cash adjustment", x.date, x.amount, q(ADJ[x.type]?.[1] || x.type), x.account === "cash" ? "Cash" : "Bank", "", q(x.note), "", ""])].sort((a, b) => a[1].localeCompare(b[1]));
  saveFile(`pages-purse-money-${today()}.csv`, ["Type,Date,Amount,Category/Source,Method,Cash/Online,Where/Note,Mood,Goal", ...rows.map((r) => r.join(","))].join("\n"), "text/csv");
};

// ================= v3 additions =================

// ---------- covers ----------
function coverImg(b, w, h) {
  const src = b.cover || b.coverUrl;
  if (src) return `<img src="${esc(src)}" alt="" loading="lazy" style="width:${w}px;height:${h}px;object-fit:cover;border-radius:4px;flex:0 0 auto;background:#1a1a1a" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'nocover',style:'width:${w}px;height:${h}px',textContent:'📖'}))">`;
  return `<div class="nocover" style="width:${w}px;height:${h}px;font-size:${Math.round(w / 2.6)}px">${esc((b.title || "?").trim()[0] || "?").toUpperCase()}</div>`;
}
async function searchBooks(title, author, publisher) {
  const out = [], seen = new Set();
  const add = (r) => { const k = (r.title + "|" + (r.author || "")).toLowerCase(); if (!seen.has(k) && r.title) { seen.add(k); out.push(r); } };
  const isbn = title.replace(/[-\s]/g, "");
  try {   // Google Books (no key needed)
    const q = /^\d{10}(\d{3})?$/.test(isbn) ? `isbn:${isbn}` : [`intitle:${title}`, author && `inauthor:${author}`, publisher && `inpublisher:${publisher}`].filter(Boolean).join(" ");
    const j = await (await fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=8&printType=books`)).json();
    (j.items || []).forEach(({ volumeInfo: v }) => add({ title: v.title + (v.subtitle && v.title.length < 25 ? ": " + v.subtitle : ""), author: (v.authors || []).join(", "), publisher: v.publisher || "", pages: v.pageCount || 0,
      cover: v.imageLinks?.thumbnail ? v.imageLinks.thumbnail.replace("http://", "https://").replace("&edge=curl", "").replace("zoom=1", "zoom=2") : "" }));
  } catch {}
  try {   // Open Library as backup
    const p = new URLSearchParams({ title, limit: 8 }); if (author) p.set("author", author); if (publisher) p.set("publisher", publisher);
    const j = await (await fetch(`https://openlibrary.org/search.json?${p}`)).json();
    (j.docs || []).forEach((d) => add({ title: d.title, author: (d.author_name || [])[0] || "", publisher: (d.publisher || [])[0] || "", pages: d.number_of_pages_median || 0, cover: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-L.jpg` : "" }));
  } catch {}
  return out.sort((a, b) => !!b.cover - !!a.cover).slice(0, 9);
}
async function compressImage(file) {     // phone photo -> small JPEG stored with the book (no paid storage needed)
  const url = URL.createObjectURL(file);
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  let W = 420, out = "";
  for (const q of [0.78, 0.65, 0.5]) {
    const s = Math.min(1, W / img.width), c = document.createElement("canvas");
    c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    out = c.toDataURL("image/jpeg", q); if (out.length < 250000) break; W = 340;
  }
  URL.revokeObjectURL(url); return out;
}

// ---------- book detail: everything about one book ----------
const stars = (n) => n ? `<span class="gold">${"★".repeat(n)}</span><span class="muted">${"★".repeat(5 - n)}</span>` : "";
const STATUS = { reading: "📖 Reading", next: "🔖 Up next", finished: "✔︎ Finished", wish: "🛒 Wishlist" };
async function bookDetail(b) {
  if (!b) return;
  const id = b.id, again = () => bookDetail(S.books.find((x) => x.id === id));
  const notes = S.notes.filter((n) => n.bookId === id).sort((a, c) => c.date.localeCompare(a.date) || (c.ts || 0) - (a.ts || 0));
  const quotes = S.quotes.filter((q) => q.bookId === id || (!q.bookId && q.bookTitle === b.title)).sort((a, c) => (a.page || 0) - (c.page || 0));
  const words = S.words.filter((w) => w.bookId === id).sort((a, c) => (c.ts || 0) - (a.ts || 0));
  const draw = (reads) => `
    <div class="row" style="align-items:flex-start;gap:14px">${coverImg(b, 96, 144)}
      <div class="grow"><h3 style="font-size:22px;line-height:1.25">${esc(b.title)}</h3>
        <div class="muted">${esc(b.author || "")}</div>${b.publisher ? `<div class="muted small">${esc(b.publisher)}</div>` : ""}
        <div style="margin-top:8px"><span class="tag">${STATUS[b.status] || ""}</span> ${stars(b.rating)}</div>
        ${b.totalPages ? `<div class="bar" style="margin-top:10px"><div style="width:${Math.min(100, ((b.currentPage || 0) / b.totalPages) * 100)}%"></div></div><div class="muted small" style="margin-top:4px">p. ${b.currentPage || 0} of ${b.totalPages}</div>` : ""}
      </div></div>
    ${reads ? `<div class="grid2" style="margin-top:14px">
      <div class="card" style="text-align:center"><div class="stat">${sum(reads, (r) => r.pages)}</div><div class="muted small">pages logged</div></div>
      <div class="card" style="text-align:center"><div class="stat">${new Set(reads.map((r) => r.date)).size}</div><div class="muted small">reading days</div></div>
      <div class="card" style="text-align:center"><div class="stat">${(() => { const m = sum(reads, (r) => r.minutes); return m >= 60 ? (m / 60).toFixed(1) + "h" : m + "m"; })()}</div><div class="muted small">time</div></div>
      ${b.price && b.totalPages ? `<div class="card" style="text-align:center"><div class="stat gold">${CURRENCY}${(b.price / b.totalPages).toFixed(2)}</div><div class="muted small">per page (${money(b.price)})</div></div>
      <div class="card" style="text-align:center"><div class="stat gold">${(() => { const h = sum(reads, (r) => r.minutes) / 60; return h >= 0.5 ? money(b.price / h) : "—"; })()}</div><div class="muted small">per hour of reading</div></div>` : ""}
      <div class="card" style="text-align:center"><div class="stat" style="font-size:16px;padding:5px 0">${b.startedAt ? fmtDate(b.startedAt, { day: "numeric", month: "short" }) : "—"}${b.finishedAt ? " → " + fmtDate(b.finishedAt, { day: "numeric", month: "short" }) : ""}</div><div class="muted small">${b.finishedAt ? "started → finished" : "started"}</div></div>
    </div>` : `<div class="muted small" style="margin:14px 0">Loading reading history…</div>`}
    <div class="chips" style="margin-top:14px">
      ${b.status === "reading" ? `<button class="chip on" id="dRead">📖 Log reading</button>` : ""}
      <button class="chip" id="dNote">🗒️ Add note</button><button class="chip" id="dQuote">❝ Add quote</button><button class="chip" id="dWord">🔤 Add word</button>
      <button class="chip" id="dReview">⭐ ${b.review || b.rating ? "Edit review" : "Write review"}</button><button class="chip" id="dEdit">✏️ Edit details</button>
    </div>
    <h2>⭐ My review</h2>
    <div class="card">${b.review || b.rating ? `<div>${stars(b.rating)}</div>${b.review ? `<div class="quote" style="font-size:16px;margin-top:6px;white-space:pre-wrap">${esc(b.review)}</div>` : ""}<div class="muted small" style="margin-top:6px">${b.reviewedAt ? fmtDate(b.reviewedAt) : ""}</div>`
      : `<div class="muted small">${b.status === "finished" ? "You finished this one. What did you think?" : "Write your review when you finish. You'll be asked automatically."}</div>`}</div>
    <h2>🗒️ My notes <span class="muted small" style="font-family:var(--sans)">${notes.length || ""}</span></h2>
    <div class="card">${notes.length ? notes.map((n) => `<div class="insight" data-note="${n.id}"><div class="muted small">${fmtDate(n.date)}</div><div style="white-space:pre-wrap">${esc(n.text)}</div></div>`).join("") : `<div class="muted small">Your daily lines about this book will collect here.</div>`}</div>
    <h2>❝ Quotes <span class="muted small" style="font-family:var(--sans)">${quotes.length || ""}</span></h2>
    <div class="card">${quotes.length ? quotes.map((q) => `<div class="insight" data-quote="${q.id}"><div class="quote" style="font-size:16px">“${esc(q.text)}”</div><div class="muted small">${q.page ? "p. " + q.page : ""}${q.note ? " · " + esc(q.note) : ""}</div></div>`).join("") : `<div class="muted small">No quotes saved from this book yet.</div>`}</div>
    <h2>🔤 Words <span class="muted small" style="font-family:var(--sans)">${words.length || ""}</span></h2>
    <div class="card">${words.length ? words.map((w) => `<div class="insight" data-word="${w.id}" style="cursor:pointer"><div><b>${esc(w.word)}</b>${w.pos ? ` <span class="muted small">${esc(w.pos)}</span>` : ""}</div>${w.meaning ? `<div class="small" style="margin-top:2px">${esc(w.meaning)}</div>` : `<div class="small muted">No meaning yet. Tap to add one.</div>`}${w.example ? `<div class="quote small" style="margin-top:2px;font-size:14px">“${esc(w.example)}”</div>` : ""}</div>`).join("") : `<div class="muted small">New word in this book? Tap 🔤 Add word and the meaning is filled in for you.</div>`}</div>`;
  const wire = () => {
    if ($("dRead")) $("dRead").onclick = () => readSheet(null, id);
    $("dNote").onclick = () => noteSheet(null, id, again);
    $("dQuote").onclick = () => quoteSheet(null, id, again);
    $("dWord").onclick = () => wordSheet(null, id, again);
    $("sheet").querySelectorAll("[data-word]").forEach((el) => el.onclick = () => wordSheet(S.words.find((w) => w.id === el.dataset.word), id, again));
    $("dReview").onclick = () => reviewSheet(b, again);
    $("dEdit").onclick = () => bookSheet(b);
    $("sheet").querySelectorAll("[data-note]").forEach((el) => el.onclick = () => noteSheet(S.notes.find((n) => n.id === el.dataset.note), id, again));
    $("sheet").querySelectorAll("[data-quote]").forEach((el) => el.onclick = () => quoteSheet(S.quotes.find((q) => q.id === el.dataset.quote), id, again));
  };
  openSheet(draw(null), wire);
  try {
    const reads = await fetchWhere("reads", [["bookId", "==", id]]);
    if ($("overlay").classList.contains("show") && $("dEdit")) { setSheet(draw(reads)); wire(); }
  } catch {}
}
function reviewSheet(b, back) {
  if (!b) return;
  let rating = b.rating || 0;
  openSheet(`<h3>⭐ Your review</h3><p class="muted small" style="margin-top:4px">${esc(b.title)}${b.author ? " · " + esc(b.author) : ""}</p>
    <div id="rvStars" style="font-size:36px;letter-spacing:6px;margin:6px 0 12px;cursor:pointer"></div>
    <label>What did you think?</label><textarea id="rvText" rows="7" placeholder="What did it teach you? Who would you give it to? Would you read it again?">${esc(b.review || "")}</textarea>
    <button class="primary full" id="rvSave">Save review</button>
    <button class="ghost full" id="rvLater" style="margin-top:8px">Later</button>`, () => {
    const paint = () => { $("rvStars").innerHTML = [1, 2, 3, 4, 5].map((i) => `<span data-s="${i}" style="color:${i <= rating ? GOLD : "#333"}">★</span>`).join(""); $("rvStars").querySelectorAll("span").forEach((s) => s.onclick = () => { rating = +s.dataset.s; paint(); }); };
    paint();
    $("rvSave").onclick = () => {
      const review = $("rvText").value.trim(); if (!rating && !review) return toast("Add stars or a few words");
      save("books", { rating, review, reviewedAt: today() }, b.id); closeSheet(); toast("Review saved ⭐"); back && setTimeout(back, 80);
    };
    $("rvLater").onclick = () => { closeSheet(); back && setTimeout(back, 80); };
  });
}
// ---------- vocabulary: meanings come from the free dictionary at dictionaryapi.dev ----------
async function lookupWord(word) {   // → { phonetic, senses: [{ pos, def, ex }] }, null if the word isn't found; throws when offline
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`, { signal: ctl.signal });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error("lookup " + res.status);
    const data = await res.json(), senses = [];
    for (const en of data) for (const m of en.meanings || []) for (const d of m.definitions || []) if (d.definition) senses.push({ pos: m.partOfSpeech || "", def: d.definition, ex: d.example || "" });
    const phonetic = data.map((e) => e.phonetic || (e.phonetics || []).map((p) => p.text).find(Boolean)).find(Boolean) || "";
    return senses.length ? { phonetic, senses: senses.slice(0, 10) } : null;
  } finally { clearTimeout(t); }
}
const bestSense = (r) => r.senses.find((x) => x.ex) || r.senses[0];
function sayWord(word) { try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(word); u.lang = "en-US"; speechSynthesis.speak(u); } catch (e) { /* no speech on this device */ } }
function wordSheet(w, bookId, back) {
  const book = S.books.find((b) => b.id === (w?.bookId || bookId));
  const senseList = (r) => r.senses.map((x, i) => `<div class="insight" data-sense="${i}" style="cursor:pointer"><span class="muted small">${esc(x.pos)}</span><div class="small">${esc(x.def)}</div>${x.ex ? `<div class="quote small" style="font-size:14px">“${esc(x.ex)}”</div>` : ""}</div>`).join("");
  if (!w) {   // new word: type it, press Enter, and it is looked up and saved
    openSheet(`<h3>🔤 New word</h3>${book ? `<p class="muted small" style="margin-top:4px">From ${esc(book.title)}</p>` : ""}
      <div class="qa" style="margin-top:10px"><input id="wWord" placeholder="e.g. serendipity" autocomplete="off" autocapitalize="none" enterkeyhint="search"><button class="primary" id="wAdd">Add</button></div>
      <div class="muted small" id="wMsg" style="margin-top:10px">Type one word and press Enter. Its meaning and an example are found online.</div>
      <div id="wManual" style="display:none;margin-top:6px"><label>Meaning</label><textarea id="wMean" rows="3"></textarea><label>Example (optional)</label><textarea id="wEx" rows="2"></textarea><button class="primary full" id="wSave">Save word</button></div>`, () => {
      setTimeout(() => $("wWord").focus(), 250);
      const go = async () => {
        const word = $("wWord").value.trim().replace(/\s+/g, " "); if (!word) return;
        if (S.words.some((x) => x.bookId === book?.id && x.word.toLowerCase() === word.toLowerCase())) return toast(`“${word}” is already saved for this book`);
        const base = { word, bookId: book?.id || null, bookTitle: book?.title || "", date: today(), ts: Date.now() };
        $("wAdd").disabled = true; $("wMsg").textContent = "Looking it up…"; $("wManual").style.display = "none";
        let r = null, offline = false;
        try { r = await lookupWord(word); } catch (e) { offline = true; }
        if (!$("wWord")) return;   // sheet was closed meanwhile
        $("wAdd").disabled = false;
        if (r) {
          const x = bestSense(r);
          save("words", { ...base, phonetic: r.phonetic, pos: x.pos, meaning: x.def, example: x.ex });
          closeSheet(); toast(`🔤 ${word}: saved with its meaning`); back && setTimeout(back, 80); return;
        }
        $("wMsg").textContent = offline ? "Couldn't reach the dictionary (offline?). Add the meaning yourself, or save the word now and look it up later." : `No meaning found online for “${word}”. Check the spelling, or add the meaning yourself.`;
        $("wManual").style.display = ""; $("wMean").value = ""; $("wEx").value = "";
        $("wSave").onclick = () => { save("words", { ...base, meaning: $("wMean").value.trim(), example: $("wEx").value.trim() }); closeSheet(); toast(`🔤 ${word} saved`); back && setTimeout(back, 80); };
      };
      $("wAdd").onclick = go; $("wWord").onkeydown = (e) => { if (e.key === "Enter") go(); };
    });
    return;
  }
  // saved word: edit it, or swap to another meaning from the dictionary
  openSheet(`<div class="row" style="gap:10px;padding-right:44px"><h3 style="font-size:24px">${esc(w.word)}</h3><button class="ghost sm" id="wSay" aria-label="Say it">🔊</button></div>
    <div class="muted small" style="margin-top:2px">${[w.phonetic, w.pos].filter(Boolean).map(esc).join(" · ")}${w.bookTitle ? `${w.phonetic || w.pos ? " · " : ""}from ${esc(w.bookTitle)}` : ""}</div>
    <label style="margin-top:12px;display:block">Meaning</label><textarea id="wMean" rows="3">${esc(w.meaning || "")}</textarea>
    <label>Example</label><textarea id="wEx" rows="2" placeholder="Add your own sentence, or the line from the book">${esc(w.example || "")}</textarea>
    <button class="primary full" id="wSave">Save</button>
    <h2 style="font-size:17px">Other meanings</h2><div class="card" id="wSenses"><div class="muted small">Looking it up…</div></div>
    <button class="danger full" id="wDel">Delete word</button>`, () => {
    let pos = w.pos || "", phonetic = w.phonetic || "";
    $("wSay").onclick = () => sayWord(w.word);
    $("wSave").onclick = () => { save("words", { meaning: $("wMean").value.trim(), example: $("wEx").value.trim(), pos, phonetic }, w.id); closeSheet(); toast("Saved ✓"); back && setTimeout(back, 80); };
    $("wDel").onclick = () => { if (confirm(`Delete “${w.word}”?`)) { remove("words", w.id); closeSheet(); back && setTimeout(back, 80); } };
    lookupWord(w.word).then((r) => {
      const box = $("wSenses"); if (!box || !$("wDel")) return;
      if (!r) return (box.innerHTML = `<div class="muted small">No meanings found online for this word.</div>`);
      if (!phonetic) phonetic = r.phonetic;
      box.innerHTML = `<div class="muted small" style="margin-bottom:4px">Tap one to use it.</div>${senseList(r)}`;
      box.querySelectorAll("[data-sense]").forEach((el) => el.onclick = () => { const x = r.senses[el.dataset.sense]; $("wMean").value = x.def; $("wEx").value = x.ex; pos = x.pos; toast("Tap Save to keep it"); });
    }).catch(() => { if ($("wSenses")) $("wSenses").innerHTML = `<div class="muted small">Couldn't reach the dictionary. Try again when you're online.</div>`; });
  });
}
function noteSheet(n, bookId, back) {
  const books = S.books.filter((b) => b.status !== "wish"), sel = n?.bookId || bookId;
  openSheet(`<h3>🗒️ ${n ? "Edit note" : "Note about a book"}</h3>
    <label>Book</label><select id="nBook">${books.map((b) => `<option value="${b.id}" ${b.id === sel ? "selected" : ""}>${esc(b.title)}</option>`).join("")}</select>
    <label>Your thoughts</label><textarea id="nText" rows="5" placeholder="A few lines about what you read today">${esc(n?.text || "")}</textarea>
    <label>Date</label><input id="nDate" type="date" value="${n?.date || today()}">
    <button class="primary full" id="nSave">Save</button>
    ${n ? `<button class="danger full" id="nDel" style="margin-top:8px">Delete</button>` : ""}`, () => {
    if (!n) setTimeout(() => $("nText").focus(), 250);
    $("nSave").onclick = () => {
      const text = $("nText").value.trim(); if (!text) return toast("Write something first");
      const b = S.books.find((x) => x.id === $("nBook").value);
      save("notes", { bookId: b?.id || null, bookTitle: b?.title || "", text, date: $("nDate").value || today(), ts: n?.ts || Date.now() }, n?.id);
      closeSheet(); toast("Note saved 🗒️"); back && setTimeout(back, 80);
    };
    if (n) $("nDel").onclick = () => { if (confirm("Delete this note?")) { remove("notes", n.id); closeSheet(); back && setTimeout(back, 80); } };
  });
}

// ---------- SMS auto-capture ----------
const MERCHANT_CATS = { Food: "swiggy zomato dominos mcdonald kfc starbucks eatsure chai cafe coffee tea bakery restaurant", Transport: "uber ola rapido irctc redbus fastag indianoil hpcl bpcl", Groceries: "blinkit zepto bigbasket dmart instamart jiomart", Shopping: "amazon flipkart myntra ajio meesho nykaa", Bills: "airtel jio vodafone vi bescom tatapower netflix spotify hotstar", Fun: "bookmyshow pvr inox" };
function guessCategory(text) {
  const low = (text || "").toLowerCase();
  for (const [c, words] of Object.entries(KEYWORDS)) if (words.split(" ").some((w) => new RegExp(`\\b${w}\\b`).test(low))) return c;
  for (const [c, words] of Object.entries(MERCHANT_CATS)) if (words.split(" ").some((w) => low.includes(w))) return c;
  return "Other";
}
function parseSms(text) {
  const t = String(text || "").replace(/\s+/g, " ");
  const m = t.match(/(?:rs\.?|inr|₹)\s*([\d,]+(?:\.\d{1,2})?)/i) || t.match(/([\d,]+(?:\.\d{1,2})?)\s*(?:rs\.?|inr)\b/i);
  const amount = m ? Number(m[1].replace(/,/g, "")) : 0;
  const debitWords = /debited|spent|sent|paid|withdrawn|purchase|txn of|deducted/i;
  const credit = /credited|received|deposited|refund/i.test(t) && !debitWords.test(t);
  let merchant = (t.match(/(?:paid to|sent to|trf to|transfer to|to vpa|to|at|towards|info[:\-]?)\s+([A-Za-z][A-Za-z0-9 .&'_@\-]{1,40}?)(?=\s+(?:on|ref|via|from|upi|using|avl|bal|is|has|dated|\d)|[.,;()]|$)/i) || [])[1] || "";
  if (merchant.includes("@")) merchant = merchant.split("@")[0];
  if (/^(your|a\/?c|ac|account|card|bank|you|the|xx)/i.test(merchant)) merchant = "";
  merchant = merchant.replace(/[._-]+/g, " ").trim().replace(/\b\w/g, (c) => c.toUpperCase());
  const atm = /\batm\b|cash withdraw/i.test(t);
  const method = atm ? "Cash" : /\bcard\b/i.test(t) ? "Card" : /neft|imps|rtgs|net ?banking/i.test(t) ? "Net banking" : "UPI";
  const bal = t.match(/(?:avl\.?|avail(?:able)?|clear|total)\s*\.?\s*(?:bal(?:ance)?|bal\.?)\s*(?:is|:|-)?\s*(?:rs\.?|inr|₹)?\s*([\d,]+(?:\.\d{1,2})?)/i);
  return { amount, credit, merchant, method, atm, balance: bal ? Number(bal[1].replace(/,/g, "")) : null, category: guessCategory(merchant + " " + t) };
}
const maskSms = (t) => String(t || "").replace(/[Xx*]{2,}\d{2,}|\b\d{6,}\b/g, "••••");
function smsDate(it) { const d = it.at ? new Date(it.at) : null; return d && !isNaN(d) ? dstr(d) : today(); }
function smsSheet() {
  const it = S.inbox[0]; if (!it) return closeSheet();
  const p = parseSms(it.text), left = S.inbox.length, atMs = it.at && !isNaN(Date.parse(it.at)) ? Date.parse(it.at) : Date.now();
  const smsAt = new Date(atMs).toISOString(), date = smsDate(it);
  let cat = p.category, method = p.method, mood = "happy", src = /salary|sal\b|payroll/i.test(it.text) || p.amount >= 15000 ? "Salary" : /cashback|interest/i.test(it.text) ? "Other" : /refund|reversal/i.test(it.text) ? "Refund" : "Other";
  // already logged by hand? (same amount, within a day, not yet linked to an SMS)
  const near = (d) => Math.abs((Date.parse(d + "T00:00:00") - Date.parse(date + "T00:00:00")) / 864e5) <= 1;
  const dup = p.amount && (p.credit ? S.income.filter((x) => x.to !== "Cash") : S.expenses.filter((x) => !isCash(x.method))).find((x) => !x.smsLinked && Math.abs(x.amount - p.amount) < 0.5 && near(x.date));
  const done = () => inboxDelete(it.id).then(() => afterSms(p, atMs)).catch((e) => toast("Couldn't clear SMS: " + e.code));
  openSheet(`<div class="row between"><h3>📩 ${p.credit ? (src === "Salary" ? "Is this your salary?" : "Money received") : p.atm ? "Cash withdrawal?" : "Where did this go?"}</h3><span class="muted small">${left} waiting</span></div>
    <div class="stat gold" style="font-size:36px;margin:10px 0 2px">${p.amount ? (p.credit ? "+" : "") + money(p.amount) : "Amount?"}</div>
    <div class="muted small">${p.merchant ? (p.credit ? "from " : "to ") + esc(p.merchant) + " · " : ""}${fmtDate(date)} · ${new Date(atMs).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}${p.balance != null ? ` · bank balance ${money(p.balance)}` : ""}</div>
    <details style="margin:8px 0 14px"><summary class="muted small">Show the SMS</summary><div class="small muted" style="margin-top:6px;white-space:pre-wrap">${esc(maskSms(it.text))}</div></details>
    ${dup ? `<div class="banner" style="margin:0 0 14px"><div class="small">🔗 You already logged <b>${money(dup.amount)} · ${esc(dup.note || dup.source || dup.category)}</b> on ${fmtDate(dup.date)}. Is this the same one?</div><button class="primary full sm" id="sDup" style="margin-top:8px">Yes, same one (don't count twice)</button></div>` : ""}
    ${p.atm ? `<button class="primary full" id="sAtm" style="margin-bottom:8px">🏧 Yes, cash withdrawal (don't count as spending)</button><div class="muted small" style="margin-bottom:12px">It moves money from your bank to your cash wallet. Log your cash spends separately.</div>` : ""}
    ${p.amount ? "" : `<label>Amount</label><input id="sAmt" type="number" inputmode="decimal">`}
    ${p.credit ? `<label>Source</label><div class="chips" id="sSrc"></div><label>Note</label><input id="sNote" placeholder="What was it for?">`
    : `<label>Where did you spend it?</label><input id="sNote" placeholder="${p.merchant ? esc(p.merchant) + ", " : ""}e.g. lunch with team">
       <label>Category</label><div class="chips" id="sCat"></div>
       <label>Paid with</label><div class="chips" id="sMeth"></div>
       <label>How do you feel about it?</label><div class="chips" id="sMood"></div>
       <label class="obToggle"><input type="checkbox" id="sOut"><span><b>Outside my daily budget</b><br><span class="muted small">A one-off like rent, a phone or a gift. Still counted in Money and savings.</span></span></label>`}
    <label>Date</label><input id="sDate" type="date" value="${date}">
    <button class="${p.atm ? "ghost" : "primary"} full" id="sSave">${p.credit ? "Save as income" : "Save as expense"}</button>
    <div class="grid2" style="margin-top:8px">${p.credit ? `<button class="ghost" id="sSkip">Not income</button>` : `<button class="ghost" id="sCashW">${p.atm ? "Not an expense" : "🏧 Cash withdrawal"}</button>`}<button class="ghost" id="sLater">Later</button></div>
    ${p.credit ? "" : `<button class="ghost full" id="sSip" style="margin-top:8px">📈 It's my SIP / investment</button><button class="ghost full" id="sSkip" style="margin-top:8px">Not an expense (own transfer etc.)</button>`}`, () => {
    if (p.credit) chips($("sSrc"), SOURCES.map(([s, e]) => [s, `${e} ${s}`]), src, (v) => (src = v));
    else {
      chips($("sCat"), CATS.map(([c, e]) => [c, `${e} ${c}`]), cat, (v) => (cat = v));
      chips($("sMeth"), METHODS.filter((m) => m[0] !== "Cash").map(([m, e]) => [m, `${e} ${m}`]), method, (v) => (method = v));
      chips($("sMood"), MOODS.map(([m, e]) => [m, e + " " + m]), mood, (v) => (mood = v));
      $("sNote").oninput = () => { const g = guessCategory($("sNote").value); if (g !== "Other" && g !== cat) { cat = g; chips($("sCat"), CATS.map(([c, e]) => [c, `${e} ${c}`]), cat, (v) => (cat = v)); } };
    }
    if (!dup && !p.atm) setTimeout(() => ($("sAmt") || $("sNote")).focus(), 300);
    const amt = () => p.amount || Number($("sAmt")?.value);
    if ($("sDup")) $("sDup").onclick = () => { save(p.credit ? "income" : "expenses", { smsLinked: true, smsAt }, dup.id); toast("Linked ✓ Not counted twice"); done(); };
    const atm = () => { if (!amt()) return toast("Enter the amount"); save("adjust", { type: "atm", account: "bank", amount: amt(), note: "ATM withdrawal", date: $("sDate").value || date, ts: Date.now(), smsAt }); toast("🏧 Moved to your cash wallet"); done(); };
    if ($("sAtm")) $("sAtm").onclick = atm;
    if ($("sSip")) $("sSip").onclick = () => { if (!amt()) return toast("Enter the amount"); save("adjust", { type: "invest", account: "bank", amount: -amt(), note: $("sNote").value.trim() || p.merchant || "SIP", date: $("sDate").value || date, ts: Date.now(), smsAt }); toast("📈 Saved as investment"); done(); };
    if ($("sCashW")) $("sCashW").onclick = p.atm ? done : atm;
    $("sSave").onclick = () => {
      const amount = amt(); if (!amount) return toast("Enter the amount");
      const note = $("sNote").value.trim(), d = $("sDate").value || date;
      if (p.credit) save("income", { amount, source: src, to: "Bank", note: note || p.merchant || src, date: d, ts: Date.now(), smsAt, smsLinked: true });
      else { if (!note) return toast("Write where you spent it"); addExpense({ amount, category: cat, method, mood, note, date: d, smsAt, outsideBudget: $("sOut")?.checked }); }
      toast("Saved ✓"); done();
    };
    $("sSkip").onclick = done;
    $("sLater").onclick = closeSheet;
  });
}
function renderSmsSetup() {
  const el = $("smsSetup"); if (!el || el.dataset.done) return;
  el.dataset.done = "1";
  const url = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/(default)/documents/inbox?key=${firebaseConfig.apiKey}`;
  const box = (id, v) => `<div class="qa" style="margin:4px 0 12px"><input id="${id}" readonly value="${esc(v)}" style="font-size:12px"><button class="ghost sm" data-copy="${id}">Copy</button></div>`;
  el.innerHTML = `<p class="small muted" style="margin-top:0">Your iPhone can send each bank SMS here automatically. Next time you open Pages &amp; Purse, it asks you where the money went.</p>
    <label>1 · Web address (URL)</label>${box("smsUrl", url)}
    <label>2 · Your secret</label>${box("smsKey", SMS_SECRET)}
    <button class="ghost full" id="smsTest">📨 Send a test SMS</button>
    <details style="margin-top:12px"><summary class="small gold">How to set it up on iPhone (about 5 minutes, once)</summary><ol class="small" style="padding-left:18px;line-height:1.6">
      <li>Open the <b>Shortcuts</b> app and tap <b>+</b> to make a new shortcut. Name it <b>Purse SMS</b>.</li>
      <li>Tap ⓘ at the bottom and turn on <b>Show in Share Sheet</b>, then set it to receive <b>Text</b>.</li>
      <li>Add the action <b>Get Contents of URL</b>. Paste the <b>URL</b> above.</li>
      <li>Tap <b>Show More</b>. Set Method to <b>POST</b> and Request Body to <b>JSON</b>.</li>
      <li>Add a field: type <b>Dictionary</b>, key <b>fields</b>. Inside it add three <b>Dictionary</b> fields named <b>secret</b>, <b>text</b> and <b>at</b>.</li>
      <li>Inside each of those, add one <b>Text</b> field named <b>stringValue</b>:<br>• secret: paste your <b>secret</b><br>• text: pick the variable <b>Shortcut Input</b><br>• at: pick the variable <b>Current Date</b>, tap it and set Date Format to <b>ISO 8601</b>.</li>
      <li>Go to the <b>Automation</b> tab and tap <b>+</b>. Choose <b>Message</b>. Under Message Contains, type <b>debited</b>. Pick <b>Run Immediately</b> and turn off Notify When Run.</li>
      <li>For the action, choose <b>Run Shortcut</b> → <b>Purse SMS</b>. Set its input to <b>Shortcut Input → Content</b>.</li>
      <li>Repeat step 7–8 for the words <b>spent</b> and <b>sent</b> (and <b>credited</b> if you also want income).</li>
      <li>Tap <b>Send a test SMS</b> above. A sample transaction should appear on the Today screen.</li>
    </ol><p class="small muted">Android can't pass SMS to a web app without an extra app, so there you'd add online spends by hand or with quick add.</p></details>`;
  el.querySelectorAll("[data-copy]").forEach((b) => b.onclick = async () => { try { await navigator.clipboard.writeText($(b.dataset.copy).value); toast("Copied ✓"); } catch { $(b.dataset.copy).select(); toast("Select and copy it"); } });
  $("smsTest").onclick = async () => {
    if (DEMO.on) { DEMO.mem.inbox = DEMO.mem.inbox || {}; DEMO.mem.inbox.t = { id: "t", text: "Rs.26.00 debited from A/c XX1234 to VPA chaipoint@ybl. UPI Ref 512345678901", at: new Date().toISOString() }; S.inbox = memAll("inbox"); S.smsPrompted = false; render(); return toast("Test SMS added (sample mode)"); }
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fields: { secret: { stringValue: SMS_SECRET }, text: { stringValue: "Rs.26.00 debited from A/c XX1234 on " + new Date().toLocaleDateString("en-IN") + " to VPA chaipoint@ybl (UPI Ref 512345678901). Not you? Call 1800..." }, at: { stringValue: new Date().toISOString() } } }) });
      if (!r.ok) throw new Error(r.status === 403 ? "blocked by database rules. Did you publish firestore.rules?" : "error " + r.status);
      toast("Test sent ✓ Check the Today screen"); S.smsPrompted = false;
    } catch (e) { toast("Test failed: " + e.message); }
  };
}

// ---------- stacked bar chart (online / cash) ----------
function stackChart(groups, colors, fmt, legend, o = {}) {
  const W = 340, H = 160, top = 16, bottom = 22, n = groups.length;
  const totals = groups.map((g) => g.vals.reduce((a, b) => a + b, 0));
  const max = o.cap ? Math.max(1, o.budget || 0, Math.min(o.cap, Math.max(...totals))) : Math.max(1, o.budget || 0, ...totals), gw = (W - 6) / n, bw = Math.max(3, Math.min(22, gw * 0.7));
  const sy = (v) => (v / max) * (H - top - bottom);
  let s = "";
  if (o.budget) { const y = H - bottom - sy(o.budget); s += `<line x1="0" x2="${W}" y1="${y}" y2="${y}" stroke="${RED}" stroke-dasharray="3 3" stroke-opacity=".7"/><text x="${W}" y="${y - 3}" font-size="9" fill="${RED}" text-anchor="end">daily budget</text>`; }
  groups.forEach((g, i) => {
    let y = H - bottom; const x = 3 + i * gw + (gw - bw) / 2;
    const k = totals[i] > max ? max / totals[i] : 1;   // a bar taller than the cap is squeezed to the top and marked
    g.vals.forEach((v, j) => { if (!v) return; const h = Math.max(1.5, sy(v * k)); y -= h; s += `<rect x="${x}" y="${y}" width="${bw}" height="${h}" rx="${bw > 6 ? 2 : 1}" fill="${colors[j]}"><title>${g.label}: ${fmt(v)}</title></rect>`; });
    if (k < 1) s += `<line x1="${x - 2}" x2="${x + bw + 2}" y1="${y + 10}" y2="${y + 6}" stroke="#0f0f0f" stroke-width="3"/>`;
    if (o.totals && totals[i]) s += `<text x="${x + bw / 2}" y="${y - 3}" font-size="8.5" fill="#8c877c" text-anchor="middle">${fmt(totals[i])}</text>`;
    if (!o.every || i === 0 || (i + 1) % o.every === 0) s += `<text x="${x + bw / 2}" y="${H - 7}" font-size="9.5" fill="#8c877c" text-anchor="middle">${g.label}</text>`;
  });
  s += `<line x1="0" x2="${W}" y1="${H - bottom}" y2="${H - bottom}" stroke="#242424"/>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" style="margin-top:6px">${s}</svg>${legend ? `<div class="muted small">${legend}</div>` : ""}`;
}

// ================= Savings: bank balance, cash wallet, monthly log, goals =================
const ADJ = { invest: ["📈", "Investment / SIP"], atm: ["🏧", "ATM withdrawal"], fee: ["🏦", "Bank charge / fee"], other: ["✍️", "Other difference"], cashadj: ["💵", "Cash difference"] };
const activeGoals = () => S.goals.filter((g) => !g.archived).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.createdAt || "").localeCompare(b.createdAt || ""));
const goalAvail = (g) => (Number(g.allocated) || 0) - (S.goalSpent[g.id] || 0);
const booksGoal = () => activeGoals().find((g) => g.isBooks);
const goalName = (id) => { const g = S.goals.find((x) => x.id === id); return g ? g.name : ""; };
const setUp = () => !!S.settings.bankStartDate;
const eff = (x) => (x.smsAt ? Date.parse(x.smsAt) : x.ts || 0);

async function refreshGoalSpent() {
  const out = {};
  await Promise.all(S.goals.map(async (g) => { out[g.id] = sum(await fetchWhere("expenses", [["goalId", "==", g.id]]), (e) => e.amount); }));
  S.goalSpent = out; render();
}
function flows(d) {   // money movement in a set of entries (only from the day savings tracking started)
  const st = S.settings.bankStartDate || "0000", ok = (x) => x.date >= st;
  const ex = d.expenses.filter(ok), inc = d.income.filter(ok), adj = (d.adjust || []).filter(ok);
  const onl = sum(ex.filter((e) => !isCash(e.method)), (e) => e.amount), csh = sum(ex.filter((e) => isCash(e.method)), (e) => e.amount);
  const incB = sum(inc.filter((i) => i.to !== "Cash"), (i) => i.amount), incC = sum(inc.filter((i) => i.to === "Cash"), (i) => i.amount);
  const atm = sum(adj.filter((a) => a.type === "atm"), (a) => a.amount);
  const inv = sum(adj.filter((a) => a.type === "invest"), (a) => Math.abs(a.amount));   // SIPs: out of the bank, into investments
  const adjB = sum(adj.filter((a) => a.type !== "atm" && a.type !== "invest" && a.account !== "cash"), (a) => a.amount);
  const adjC = sum(adj.filter((a) => a.type !== "atm" && a.account === "cash"), (a) => a.amount);
  return { onl, csh, incB, incC, atm, inv, adjB, adjC, bank: incB - onl - atm - inv + adjB, cash: incC - csh + atm + adjC };
}
const startMonth = () => S.settings.bankStartDate.slice(0, 7);
function opening(mk) {
  if (mk <= startMonth()) return { bank: Number(S.settings.bankStart) || 0, cash: Number(S.settings.cashStart) || 0 };
  const prev = S.months.find((m) => m.id === shiftMonth(mk, -1));
  return prev ? { bank: prev.closing, cash: prev.cashClosing } : null;
}
async function buildMonth(mk, open) {
  const d = await monthData(mk), f = flows(d), old = S.months.find((m) => m.id === mk) || {};
  return { ...old, id: mk, opening: open.bank, cashOpening: open.cash, income: f.incB + f.incC, online: f.onl, cash: f.csh, atm: f.atm, invested: f.inv, adjust: f.adjB,
    closing: open.bank + f.bank, cashClosing: open.cash + f.cash, saved: f.bank, allocations: old.allocations || {}, allocated: old.allocated ?? false };
}
let closing = false;
async function closeMonths() {   // on the 1st, last month is closed into the savings log
  if (!setUp() || closing) return; closing = true;
  try {
    const cur = mkey(new Date());
    let mk = startMonth(), open = opening(mk);
    while (mk < cur) {
      const have = S.months.find((m) => m.id === mk);
      const m = have || await buildMonth(mk, open);
      if (!have) { if (m.saved <= 0) m.allocated = true; save("months", m, mk); S.months = [...S.months.filter((x) => x.id !== mk), m]; }
      open = { bank: m.closing, cash: m.cashClosing }; mk = shiftMonth(mk, 1);
    }
  } finally { closing = false; }
}
async function recalcMonths(silent) {   // re-run the chain after you edit an older month
  if (!setUp()) return;
  const cur = mkey(new Date()); let mk = startMonth(), open = opening(mk);
  while (mk < cur) { S.monthCache = {}; const m = await buildMonth(mk, open); save("months", m, mk); S.months = [...S.months.filter((x) => x.id !== mk), m]; open = { bank: m.closing, cash: m.cashClosing }; mk = shiftMonth(mk, 1); }
  if (!silent) toast("Savings log recalculated ✓");
}
function nowBalances() {
  if (!setUp()) return null;
  const mk = mkey(new Date()), open = opening(mk); if (!open) return null;
  const f = flows({ expenses: S.expenses.filter((e) => e.date.startsWith(mk)), income: S.income.filter((e) => e.date.startsWith(mk)), adjust: S.adjust.filter((e) => e.date.startsWith(mk)) });
  return { bank: open.bank + f.bank, cash: open.cash + f.cash, open, f };
}
function bankAt(atMs) {   // what the bank should show at the moment an SMS was sent
  const nb = nowBalances(); if (!nb) return null;
  const mk = mkey(new Date()), st = S.settings.bankStartDate, later = (x) => x.date.startsWith(mk) && x.date >= st && eff(x) > atMs;
  return nb.bank + sum(S.expenses.filter((e) => later(e) && !isCash(e.method)), (e) => e.amount) - sum(S.income.filter((i) => later(i) && i.to !== "Cash"), (i) => i.amount)
    + sum(S.adjust.filter((a) => later(a) && a.type === "atm"), (a) => a.amount) - sum(S.adjust.filter((a) => later(a) && a.type !== "atm" && a.account !== "cash"), (a) => a.amount);
}
function afterSms(p, atMs) {
  const next = () => setTimeout(() => (S.inbox.length ? smsSheet() : (closeSheet(), toast("All caught up ✓"))), 150);
  if (p.balance == null) return next();
  if (!setUp()) { closeSheet(); return setTimeout(() => setupSheet(p.balance), 200); }
  setTimeout(() => {
    const exp = bankAt(atMs); if (exp == null) return next();
    const diff = Math.round((p.balance - exp) * 100) / 100;
    if (Math.abs(diff) < 1) { toast("🏦 Bank balance matches ✓"); saveSettings({ lastMatch: Date.now() }); return next(); }
    reconcileSheet(diff, "bank", { bankSays: p.balance, expected: exp, after: next });
  }, 350);
}

// ---------- Today: savings cards ----------
function renderSaveCards() {
  const el = $("saveCards"), nb = nowBalances(); let h = "";
  if (!setUp()) h += `<div class="card"><div class="row between"><div><h3>🏦 Track your savings</h3><div class="muted small">Add your bank balance once. Pages &amp; Purse keeps it up to date.</div></div><button class="primary sm" id="tSetup">Start</button></div></div>`;
  else if (nb) {
    h += `<div class="card" id="tBank" style="cursor:pointer"><div class="muted small">💰 Total balance</div><div class="stat gold" style="font-size:32px">${money(nb.bank + nb.cash)}</div>
      <div class="grid2" style="gap:8px;margin-top:8px"><div><div class="muted small">🏦 Bank (online)</div><div class="stat" style="font-size:20px">${money(nb.bank)}</div></div><div><div class="muted small">💵 Cash wallet</div><div class="stat" style="font-size:20px">${money(nb.cash)}</div></div></div>
      <div class="muted small" style="margin-top:6px">This month so far: ${nb.f.bank >= 0 ? "+" : ""}${money(nb.f.bank)} ${nb.f.bank >= 0 ? "saved" : ""}</div></div>`;
    const pend = S.months.filter((m) => !m.allocated && m.saved > 0).sort((a, b) => a.id.localeCompare(b.id))[0];
    if (pend) h += `<div class="banner row between"><div class="small">🎉 <b>${monthLabel(pend.id, { month: "long" })}</b>: you saved <b class="gold">${money(pend.saved)}</b>. Split it into goals?</div><button class="primary sm" id="tAlloc">Split</button></div>`;
    const over = sum(activeGoals(), goalAvail) - nb.bank;
    if (over > 1) h += `<div class="banner warn row between"><div class="small">Your goals hold ${money(over)} more than your bank balance.</div><button class="primary sm" id="tOver">Fix</button></div>`;
    if (Date.now() - (S.settings.lastCashCheck || 0) > 7 * 864e5) h += `<div class="banner row between"><div class="small">💵 Do you have about <b>${money(nb.cash)}</b> in cash?</div><div class="row" style="gap:6px"><button class="primary sm" id="tCashY">Yes</button><button class="ghost sm" id="tCashN">No</button></div></div>`;
  }
  const bg = booksGoal();
  if (bg) {
    const avail = goalAvail(bg), afford = S.books.filter((b) => b.status === "wish" && b.price && b.price <= avail).sort((a, b) => a.price - b.price);
    h += `<div class="card"><div class="row between"><div><h3>${bg.emoji} ${esc(bg.name)}</h3><div class="muted small">Your Book Fund</div></div><div class="amt gold">${money(avail)}</div></div>
      ${bg.target ? `<div class="bar"><div style="width:${Math.min(100, (avail / bg.target) * 100)}%"></div></div>` : ""}
      <div class="muted small" style="margin-top:6px">${afford.length ? `🎉 You can afford “${esc(afford[0].title)}” from your wishlist!` : S.books.some((b) => b.status === "wish") ? "Keep adding to it for your wishlist books." : "Add books to your wishlist to see what you can afford."}</div></div>`;
  }
  el.innerHTML = h;
  if ($("tSetup")) $("tSetup").onclick = () => setupSheet();
  if ($("tBank")) $("tBank").onclick = () => { S.moneyView = "save"; document.querySelector('nav button[data-s="money"]').click(); };
  if ($("tAlloc")) $("tAlloc").onclick = () => allocSheet(S.months.filter((m) => !m.allocated && m.saved > 0).sort((a, b) => a.id.localeCompare(b.id))[0]);
  if ($("tOver")) $("tOver").onclick = () => overSheet();
  if ($("tCashY")) $("tCashY").onclick = () => { saveSettings({ lastCashCheck: Date.now() }); toast("Cash wallet matches ✓"); };
  if ($("tCashN")) $("tCashN").onclick = () => countCashSheet();
}

// ---------- Money → Savings view ----------
async function renderSavings() {
  const el = $("saveView");
  if (!setUp()) { el.innerHTML = `<div class="card" style="text-align:center;padding:28px 16px"><div style="font-size:42px">🏦</div><h3 style="margin:8px 0">Your bank balance is your savings</h3><p class="muted small">Enter it once. Salary adds to it, online spending and ATM withdrawals take from it, and each month's savings go into a log you can split into goals.</p><button class="primary" id="svSetup">Set up savings</button></div>`; $("svSetup").onclick = () => setupSheet(); return; }
  const nb = nowBalances(); if (!nb) { el.innerHTML = `<div class="empty">Calculating…</div>`; return; }
  const goals = activeGoals(), inGoals = sum(goals, goalAvail), free = nb.bank - inGoals;
  const months = [...S.months].sort((a, b) => b.id.localeCompare(a.id));
  const cur = mkey(new Date());
  const all = [...months.slice().reverse(), { id: cur, closing: nb.bank, saved: nb.f.bank, live: true }];
  const lastMatch = S.settings.lastMatch ? `matched ${fmtDate(dstr(new Date(S.settings.lastMatch)), { day: "numeric", month: "short" })}` : "not matched with bank yet";
  el.innerHTML = `
    <div class="card"><div class="muted small">💰 Total balance (bank + cash)</div><div class="stat" style="font-size:26px">${money(nb.bank + nb.cash)}</div></div>
    <div class="card"><div class="muted small">🏦 Bank balance (online) · your savings</div><div class="stat gold" style="font-size:36px">${money(nb.bank)}</div>
      <div class="muted small">${lastMatch} · started ${fmtDate(S.settings.bankStartDate, { day: "numeric", month: "short", year: "numeric" })}</div>
      <div class="grid2" style="margin-top:12px"><button class="ghost sm" id="svMatch">🔍 Match my bank</button><button class="ghost sm" id="svAtm">🏧 ATM withdrawal</button></div></div>
    <div class="card" id="svInvest"></div>
    <div class="card"><div class="row between"><div><div class="muted small">💵 Cash wallet</div><div class="stat">${money(nb.cash)}</div></div><button class="ghost sm" id="svCash">Count my cash</button></div>
      <div class="muted small">ATM withdrawals add to it, cash spends take from it. Not counted as spending.</div></div>
    <div class="row between"><h2>🎯 Goals</h2><button class="ghost sm" id="svGoal">+ Goal</button></div>
    <div class="card">${goals.map((g) => { const a = goalAvail(g), need = g.target && g.deadline ? Math.max(0, g.target - a) / Math.max(1, monthsUntil(g.deadline)) : 0;
      return `<div class="insight" data-goal="${g.id}" style="cursor:pointer"><div class="row between"><div><b>${g.emoji} ${esc(g.name)}</b>${g.isBooks ? ` <span class="tag">Book Fund</span>` : ""}</div><div class="amt gold">${money(a)}</div></div>
        ${g.target ? `<div class="bar"><div style="width:${Math.max(0, Math.min(100, (a / g.target) * 100))}%"></div></div><div class="muted small" style="margin-top:4px">${Math.round((a / g.target) * 100)}% of ${money(g.target)}${g.deadline ? ` · by ${fmtDate(g.deadline, { month: "short", year: "numeric" })}${a < g.target ? ` · save ${money(need)}/month` : " · reached 🎉"}` : ""}</div>` : ""}
        ${S.goalSpent[g.id] ? `<div class="muted small">${money(S.goalSpent[g.id])} spent from it so far</div>` : ""}</div>`; }).join("") || `<div class="muted small">No goals yet. Add Travelling, Books purchase, anything.</div>`}
      <div class="insight row between"><span>🪙 Free savings (not in a goal)</span><b class="${free < 0 ? "" : "gold"}" style="${free < 0 ? "color:var(--red)" : ""}">${money(free)}</b></div></div>
    ${months.some((m) => !m.allocated && m.saved > 0) ? `<button class="primary full" id="svAlloc">🎉 Split last month's savings into goals</button>` : ""}
    <h2>📈 Balance over time</h2>
    <div class="card">${stackChart(all.slice(-12).map((m) => ({ label: monthLabel(m.id, { month: "short" }).slice(0, 3), vals: [Math.max(0, m.closing)] })), [GOLD], short, `<span class="muted small">Bank balance at the end of each month (this month so far)</span>`, { totals: true })}</div>
    <h2>🗓️ Monthly savings log</h2>
    <div class="card">
      <div class="insight"><div class="row between"><b>${monthLabel(cur, { month: "long", year: "numeric" })} <span class="tag">in progress</span></b><b class="${nb.f.bank >= 0 ? "gold" : ""}">${nb.f.bank >= 0 ? "+" : ""}${money(nb.f.bank)}</b></div>
        <div class="muted small">${money(nb.open.bank)} → ${money(nb.bank)} · income ${money(nb.f.incB + nb.f.incC)} · online ${money(nb.f.onl)} · cash ${money(nb.f.csh)}</div></div>
      ${months.map((m) => `<div class="insight" data-month="${m.id}" style="cursor:pointer"><div class="row between"><b>${monthLabel(m.id, { month: "long", year: "numeric" })}</b><b style="color:${m.saved >= 0 ? GOLD : RED}">${m.saved >= 0 ? "+" : ""}${money(m.saved)}</b></div>
        <div class="muted small">${money(m.opening)} → ${money(m.closing)} · income ${money(m.income)} · online ${money(m.online)} · cash ${money(m.cash)}${m.atm ? ` · ATM ${money(m.atm)}` : ""}${m.invested ? ` · 📈 invested ${money(m.invested)}` : ""}${m.adjust ? ` · adjustments ${money(m.adjust)}` : ""}</div>
        <div class="small" style="margin-top:4px">${Object.entries(m.allocations || {}).filter(([, v]) => v).map(([id, v]) => { const g = S.goals.find((x) => x.id === id); return `<span class="tag" style="margin:2px 4px 0 0">${g ? g.emoji + " " + esc(g.name) : "Goal"} ${money(v)}</span>`; }).join("") || (m.saved > 0 ? (m.allocated ? `<span class="muted">kept as free savings</span>` : `<span class="gold">not split yet</span>`) : "")}</div></div>`).join("")}
      ${months.length ? "" : `<div class="muted small" style="padding-top:8px">Your first full month appears here on the 1st.</div>`}
    </div>
    <button class="ghost full sm" id="svRecalc">↻ Recalculate log</button> <button class="ghost full sm" id="svEdit" style="margin-top:8px">Change starting balances</button>`;
  $("svMatch").onclick = () => matchSheet();
  $("svAtm").onclick = () => atmSheet();
  $("svCash").onclick = () => countCashSheet();
  $("svGoal").onclick = () => goalSheet();
  { // investments: total till now (what you had before the app + every SIP logged here), this month, this year, by fund
    if (!S.investAll) S.investAll = await fetchWhere("adjust", [["type", "==", "invest"]]);
    const iv = S.investAll.slice().sort((a, b) => b.date.localeCompare(a.date)), amt = (x) => Math.abs(x.amount);
    const before = Number(S.settings.investBefore) || 0, logged = sum(iv, amt), y = cur.slice(0, 4);
    const tm = sum(iv.filter((x) => x.date.startsWith(cur)), amt), ty = sum(iv.filter((x) => x.date.startsWith(y)), amt);
    const funds = {}; for (const x of iv) { const k = (x.note || "SIP").trim(), key = k.toLowerCase(); (funds[key] = funds[key] || { name: k, total: 0, n: 0, last: x.date }).total += amt(x); funds[key].n++; }
    const fundRows = Object.values(funds).sort((a, b) => b.total - a.total);
    if ($("svInvest")) {
      $("svInvest").innerHTML = `<div class="row between" style="align-items:flex-start"><div><div class="muted small">📈 Total invested till now</div>
          <div class="stat gold" style="font-size:32px">${money(before + logged)}</div></div>
          <button class="primary sm" id="svSip" style="white-space:nowrap;flex:none">+ Add SIP</button></div>
        <div class="muted small" style="margin-top:2px">${before ? `${money(before)} before the app + ${money(logged)} added here` : logged ? `${money(logged)} added here` : "Add the SIPs you make each month, and what you'd already invested before."}</div>
        <div class="grid3" style="margin-top:12px;text-align:left">
          <div><div class="muted small">This month</div><b>${money(tm)}</b></div><div><div class="muted small">In ${y}</div><b>${money(ty)}</b></div><div><div class="muted small">Before the app</div><b>${money(before)}</b></div></div>
        ${fundRows.length ? `<div style="margin-top:12px">${fundRows.map((f) => `<div class="row between small" style="padding:6px 0;border-top:1px solid var(--line)"><span>${esc(f.name)} <span class="muted">· ${f.n} time${f.n === 1 ? "" : "s"}, last ${fmtDate(f.last, { day: "numeric", month: "short" })}</span></span><b>${money(f.total)}</b></div>`).join("")}</div>` : ""}
        <button class="ghost sm full" id="svInvBefore" style="margin-top:10px">✏️ ${before ? "Change" : "Add"} what I'd invested before the app</button>`;
      $("svSip").onclick = () => investSheet();
      $("svInvBefore").onclick = () => openSheet(`<h3>📈 Invested before the app</h3><p class="muted small" style="margin-top:4px">The total you'd already put into SIPs, mutual funds, stocks and so on before you started logging them here. It's added to "Total invested till now". It doesn't change your bank balance or budget.</p>
        <label>Amount</label><input id="ibAmt" type="number" inputmode="decimal" value="${before || ""}" style="font-size:24px;font-family:var(--serif)">
        <button class="primary full" id="ibSave">Save</button>`, () => {
        setTimeout(() => $("ibAmt").focus(), 250);
        $("ibSave").onclick = () => { saveSettings({ investBefore: Math.max(0, Number($("ibAmt").value) || 0) }); closeSheet(); toast("Saved ✓"); renderMoney(); };
      });
    }
  }
  if ($("svAlloc")) $("svAlloc").onclick = () => allocSheet(months.filter((m) => !m.allocated && m.saved > 0).sort((a, b) => a.id.localeCompare(b.id))[0]);
  $("svRecalc").onclick = () => recalcMonths();
  $("svEdit").onclick = () => setupSheet(null, true);
  el.querySelectorAll("[data-goal]").forEach((x) => x.onclick = () => goalSheet(S.goals.find((g) => g.id === x.dataset.goal)));
  el.querySelectorAll("[data-month]").forEach((x) => x.onclick = () => allocSheet(S.months.find((m) => m.id === x.dataset.month)));
}
function monthsUntil(ds) { const a = new Date(), b = new Date(ds + "T00:00:00"); return (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() + (b.getDate() >= a.getDate() ? 0 : -1) + 1; }

// ---------- sheets: setup, match, cash, ATM, reconcile ----------
function setupSheet(bankPrefill, editing) {
  openSheet(`<h3>🏦 ${editing ? "Starting balances" : "Set up savings"}</h3>
    <p class="muted small" style="margin-top:4px">${editing ? "Change these only if they were wrong when you started. The whole log is recalculated." : "From today, your bank balance = your savings. Salary you add increases it; online spending and ATM withdrawals reduce it."}</p>
    <label>Bank balance ${editing ? "on " + fmtDate(S.settings.bankStartDate) : "right now"}</label><input id="suBank" type="number" inputmode="decimal" value="${editing ? S.settings.bankStart : bankPrefill ?? ""}" style="font-size:24px;font-family:var(--serif)">
    <label>Cash in your wallet ${editing ? "on that day" : "right now"}</label><input id="suCash" type="number" inputmode="decimal" value="${editing ? S.settings.cashStart || 0 : ""}" placeholder="0">
    ${bankPrefill != null && !editing ? `<div class="muted small" style="margin-bottom:12px">📩 Taken from your latest bank SMS.</div>` : ""}
    <button class="primary full" id="suSave">${editing ? "Save and recalculate" : "Start tracking"}</button>`, () => {
    $("suSave").onclick = async () => {
      const bank = Number($("suBank").value); if ($("suBank").value === "" || isNaN(bank)) return toast("Enter your bank balance");
      const cash = Number($("suCash").value) || 0;
      if (editing) { saveSettings({ bankStart: bank, cashStart: cash }); closeSheet(); await recalcMonths(); return; }
      saveSettings({ bankStart: bank, cashStart: cash, bankStartDate: today(), lastMatch: Date.now(), lastCashCheck: Date.now() });
      if (!S.goals.length) [["✈️", "Travelling", false], ["📚", "Books purchase", true]].forEach(([emoji, name, isBooks], i) => save("goals", { emoji, name, isBooks, allocated: 0, target: 0, order: i, createdAt: today() }));
      closeSheet(); toast("Savings tracking started 🏦"); S.moneyView = "save"; render();
    };
  });
}
function matchSheet() {
  const nb = nowBalances();
  openSheet(`<h3>🔍 Match my bank</h3><p class="muted small" style="margin-top:4px">Open your bank app and type the balance you see. the app expects <b class="gold">${money(nb.bank)}</b>.</p>
    <label>Balance in your bank app</label><input id="mbVal" type="number" inputmode="decimal" style="font-size:24px;font-family:var(--serif)">
    <button class="primary full" id="mbGo">Check</button>`, () => {
    setTimeout(() => $("mbVal").focus(), 250);
    $("mbGo").onclick = () => {
      const v = Number($("mbVal").value); if ($("mbVal").value === "") return toast("Enter the balance");
      const diff = Math.round((v - nowBalances().bank) * 100) / 100;
      if (Math.abs(diff) < 1) { saveSettings({ lastMatch: Date.now() }); closeSheet(); return toast("Perfect match ✓"); }
      reconcileSheet(diff, "bank", { bankSays: v, expected: nowBalances().bank });
    };
  });
}
function countCashSheet() {
  const nb = nowBalances();
  openSheet(`<h3>💵 Count my cash</h3><p class="muted small" style="margin-top:4px">the app thinks you have <b class="gold">${money(nb.cash)}</b>. How much is actually in your wallet?</p>
    <label>Cash you have</label><input id="ccVal" type="number" inputmode="decimal" style="font-size:24px;font-family:var(--serif)">
    <button class="primary full" id="ccGo">Check</button>`, () => {
    setTimeout(() => $("ccVal").focus(), 250);
    $("ccGo").onclick = () => {
      const v = Number($("ccVal").value); if ($("ccVal").value === "") return toast("Enter the amount");
      const diff = Math.round((v - nowBalances().cash) * 100) / 100;
      saveSettings({ lastCashCheck: Date.now() });
      if (Math.abs(diff) < 1) { closeSheet(); return toast("Cash wallet matches ✓"); }
      reconcileSheet(diff, "cash", { bankSays: v, expected: nowBalances().cash });
    };
  });
}
function investSheet(x) {   // a SIP or other investment: leaves the bank, isn't spending, isn't in the daily budget
  const last = (S.adjust || []).filter((a) => a.type === "invest").sort((a, b) => (b.ts || 0) - (a.ts || 0))[0];
  openSheet(`<h3>📈 ${x ? "Edit investment" : "SIP / investment"}</h3><p class="muted small" style="margin-top:4px">Comes out of your bank balance. It's saving, not spending, so it isn't counted in "Spent" or your daily budget.</p>
    <label>Amount</label><input id="ivAmt" type="number" inputmode="decimal" value="${x ? Math.abs(x.amount) : last ? Math.abs(last.amount) : ""}" style="font-size:24px;font-family:var(--serif)">
    <label>What is it?</label><input id="ivNote" placeholder="e.g. Nifty 50 index fund SIP" value="${esc(x?.note || last?.note || "")}">
    <label>Date</label><input id="ivDate" type="date" value="${x?.date || today()}">
    <button class="primary full" id="ivSave">Save</button>
    ${x ? `<button class="danger full" id="ivDel" style="margin-top:8px">Delete</button>` : last ? `<div class="muted small" style="margin-top:8px">Filled in from your last one (${fmtDate(last.date, { day: "numeric", month: "short" })}).</div>` : ""}`, () => {
    if (!x) setTimeout(() => $("ivAmt").focus(), 250);
    $("ivSave").onclick = () => {
      const a = Number($("ivAmt").value); if (!a || a <= 0) return toast("Enter the amount");
      save("adjust", { type: "invest", account: "bank", amount: -a, note: $("ivNote").value.trim() || "SIP", date: $("ivDate").value || today(), ts: x?.ts || Date.now() }, x?.id);
      closeSheet(); toast(`📈 ${money(a)} invested ✓`);
    };
    if (x) $("ivDel").onclick = () => { if (confirm("Delete this investment entry?")) { remove("adjust", x.id); closeSheet(); } };
  });
}
function atmSheet() {
  openSheet(`<h3>🏧 ATM withdrawal</h3><p class="muted small" style="margin-top:4px">Moves money from your bank to your cash wallet. It isn't counted as spending.</p>
    <label>Amount</label><input id="atAmt" type="number" inputmode="decimal" style="font-size:24px;font-family:var(--serif)">
    <label>Date</label><input id="atDate" type="date" value="${today()}">
    <button class="primary full" id="atSave">Save</button>`, () => {
    setTimeout(() => $("atAmt").focus(), 250);
    $("atSave").onclick = () => { const a = Number($("atAmt").value); if (!a) return toast("Enter the amount"); save("adjust", { type: "atm", account: "bank", amount: a, note: "ATM withdrawal", date: $("atDate").value || today(), ts: Date.now() }); closeSheet(); toast("🏧 Moved to your cash wallet"); };
  });
}
function reconcileSheet(diff, account, o = {}) {   // a difference always needs a reason
  const abs = Math.abs(diff), less = diff < 0, isBank = account === "bank";
  const finish = () => { saveSettings(isBank ? { lastMatch: Date.now() } : { lastCashCheck: Date.now() }); o.after ? o.after() : closeSheet(); };
  const opts = isBank
    ? (less ? [["forgot", "💸 An expense I forgot to log"], ["fee", "🏦 Bank charge or fee"], ["atm", "🏧 ATM withdrawal"], ["other", "✍️ Something else"]]
            : [["interest", "💰 Interest or cashback"], ["refund", "↩️ Refund"], ["income", "💼 Income I didn't log"], ["other", "✍️ Something else"]])
    : (less ? [["forgot", "💸 A cash expense I forgot"], ["other", "✍️ Lost, gave away, something else"]] : [["income", "💰 Got cash (gift, money returned)"], ["other", "✍️ Something else"]]);
  openSheet(`<h3>${isBank ? "🏦 Your bank" : "💵 Your wallet"} ${less ? "has less" : "has more"}</h3>
    <p class="muted small" style="margin-top:4px">${isBank ? "Bank" : "You"} ${o.bankSays != null ? `say${isBank ? "s" : ""} <b>${money(o.bankSays)}</b>, ` : ""}the app expected <b>${money(o.expected ?? 0)}</b>.</p>
    <div class="stat gold" style="font-size:34px;margin:6px 0 4px">${less ? "−" : "+"}${money(abs)}</div>
    <p class="small" style="margin:0 0 10px">What was this difference?</p>
    <div style="display:flex;flex-direction:column;gap:8px">${opts.map(([k, l]) => `<button class="ghost full" data-r="${k}" style="text-align:left">${l}</button>`).join("")}</div>
    <div id="rcOther" style="display:none;margin-top:12px"><label>Why? (required)</label><input id="rcWhy" placeholder="${isBank ? "e.g. annual card fee, gave money to mom" : "e.g. gave ₹200 to a friend"}"><button class="primary full" id="rcSave">Save</button></div>
    <button class="ghost full sm" id="rcLater" style="margin-top:12px">Ask me later</button>`, () => {
    const pick = (k) => {
      const base = { date: today(), ts: Date.now() };
      if (k === "forgot") return expenseSheet(null, { title: "Which expense was it?", hint: `Write where you spent the ${money(abs)}.`, amount: abs, method: isBank ? "UPI" : "Cash", after: finish });
      if (k === "fee") { save("adjust", { ...base, type: "fee", account: "bank", amount: -abs, note: "Bank charge" }); toast("Recorded ✓"); return finish(); }
      if (k === "atm") { save("adjust", { ...base, type: "atm", account: "bank", amount: abs, note: "ATM withdrawal" }); toast("🏧 Moved to cash wallet"); return finish(); }
      if (k === "interest") { save("income", { ...base, amount: abs, source: "Other", to: "Bank", note: "Interest / cashback" }); toast("Recorded ✓"); return finish(); }
      if (k === "refund") { save("income", { ...base, amount: abs, source: "Refund", to: "Bank", note: "Refund" }); toast("Recorded ✓"); return finish(); }
      if (k === "income") return incomeSheet(null, { title: "Which income was it?", amount: abs, to: isBank ? "Bank" : "Cash", source: isBank ? "Salary" : "Gift", after: finish });
      $("rcOther").style.display = ""; $("rcWhy").focus();
    };
    $("sheet").querySelectorAll("[data-r]").forEach((b) => b.onclick = () => pick(b.dataset.r));
    $("rcSave").onclick = () => { const why = $("rcWhy").value.trim(); if (!why) return toast("Write a short reason");
      save("adjust", { date: today(), ts: Date.now(), type: isBank ? "other" : "cashadj", account, amount: diff, note: why }); toast("Recorded ✓"); finish(); };
    $("rcLater").onclick = () => (o.after ? o.after() : closeSheet());
  });
}

// ---------- goals ----------
function goalSheet(g) {
  openSheet(`<h3>${g ? g.emoji + " " + esc(g.name) : "New savings goal"}</h3>
    ${g ? `<div class="stat gold" style="margin:6px 0">${money(goalAvail(g))} <span class="muted small" style="font-family:var(--sans)">in this goal</span></div>
      <div class="grid2" style="margin-bottom:14px"><button class="primary sm" id="gIn">+ Add money</button><button class="ghost sm" id="gOut">− Take out</button></div>` : ""}
    <div class="grid2" style="grid-template-columns:70px 1fr"><div><label>Emoji</label><input id="gEmoji" value="${g?.emoji || "🎯"}" maxlength="4" style="text-align:center"></div><div><label>Name</label><input id="gName" value="${esc(g?.name || "")}" placeholder="Travelling"></div></div>
    <div class="grid2"><div><label>Target (optional)</label><input id="gTarget" type="number" inputmode="decimal" value="${g?.target || ""}"></div><div><label>By (optional)</label><input id="gDate" type="date" value="${g?.deadline || ""}"></div></div>
    <label style="display:flex;align-items:center;gap:8px;margin-bottom:12px"><input type="checkbox" id="gBooks" ${g?.isBooks ? "checked" : ""} style="width:auto;margin:0"> This is my Book Fund (used for wishlist books)</label>
    <button class="primary full" id="gSave">Save</button>
    ${g ? `<button class="danger full" id="gDel" style="margin-top:8px">Delete goal (money goes back to free savings)</button>` : ""}`, () => {
    $("gSave").onclick = () => {
      const name = $("gName").value.trim(); if (!name) return toast("Name your goal");
      if ($("gBooks").checked) S.goals.filter((x) => x.isBooks && x.id !== g?.id).forEach((x) => save("goals", { isBooks: false }, x.id));
      save("goals", { name, emoji: $("gEmoji").value.trim() || "🎯", target: Number($("gTarget").value) || 0, deadline: $("gDate").value || "", isBooks: $("gBooks").checked, ...(g ? {} : { allocated: 0, order: S.goals.length, createdAt: today() }) }, g?.id);
      closeSheet(); toast("Goal saved 🎯");
    };
    if (g) {
      $("gIn").onclick = () => moveSheet(g, 1); $("gOut").onclick = () => moveSheet(g, -1);
      $("gDel").onclick = () => { if (confirm(`Delete “${g.name}”? Its ${money(goalAvail(g))} becomes free savings.`)) { save("goals", { archived: true }, g.id); closeSheet(); } };
    }
  });
}
function moveSheet(g, dir) {
  const nb = nowBalances(), free = nb ? nb.bank - sum(activeGoals(), goalAvail) : 0;
  openSheet(`<h3>${dir > 0 ? "Add money to" : "Take money out of"} ${g.emoji} ${esc(g.name)}</h3>
    <p class="muted small" style="margin-top:4px">${dir > 0 ? `Free savings available: <b class="gold">${money(free)}</b>` : `In this goal: <b class="gold">${money(goalAvail(g))}</b>. It goes back to free savings.`}</p>
    <label>Amount</label><input id="mvAmt" type="number" inputmode="decimal" style="font-size:24px;font-family:var(--serif)">
    <button class="primary full" id="mvGo">${dir > 0 ? "Add" : "Take out"}</button>`, () => {
    setTimeout(() => $("mvAmt").focus(), 250);
    $("mvGo").onclick = () => { const a = Number($("mvAmt").value); if (!a || a <= 0) return toast("Enter an amount");
      save("goals", { allocated: (Number(g.allocated) || 0) + dir * a }, g.id); closeSheet(); toast(dir > 0 ? `+${money(a)} to ${g.name}` : `${money(a)} back to free savings`); };
  });
}
function allocSheet(m) {
  if (!m) return;
  const goals = activeGoals(), prev = m.allocations || {};
  openSheet(`<h3>🎉 ${monthLabel(m.id)}</h3>
    <div class="muted small">${money(m.opening)} → ${money(m.closing)} · income ${money(m.income)} · spent ${money(m.online + m.cash)}</div>
    <div class="stat gold" style="font-size:34px;margin:10px 0 2px">${m.saved >= 0 ? "+" : ""}${money(m.saved)}</div><div class="muted small" style="margin-bottom:14px">${m.saved > 0 ? "saved. Where should it go?" : "This month your balance went down."}</div>
    ${m.saved > 0 ? `${goals.map((g) => `<div class="row" style="gap:10px"><div class="grow">${g.emoji} ${esc(g.name)}<div class="muted small">${money(goalAvail(g))} now${g.target ? " of " + money(g.target) : ""}</div></div><input type="number" inputmode="decimal" data-g="${g.id}" value="${prev[g.id] || ""}" placeholder="0" style="width:120px;margin:6px 0"></div>`).join("") || `<p class="muted small">Add goals first (Money → Savings → + Goal).</p>`}
      <div class="row between" style="margin:10px 0 14px"><span>🪙 Stays as free savings</span><b class="gold" id="alFree"></b></div>
      <button class="primary full" id="alSave">Save split</button><button class="ghost full sm" id="alFreeAll" style="margin-top:8px">Keep it all as free savings</button>` : `<button class="ghost full" id="alClose">OK</button>`}`, () => {
    if (m.saved <= 0) return ($("alClose").onclick = closeSheet);
    const inputs = [...$("sheet").querySelectorAll("[data-g]")];
    const upd = () => { const used = sum(inputs, (i) => i.value); $("alFree").textContent = money(m.saved - used); $("alFree").style.color = used > m.saved ? RED : ""; };
    inputs.forEach((i) => (i.oninput = upd)); upd();
    const commit = (alloc) => {
      if (sum(Object.values(alloc), (v) => v) > m.saved + 0.5) return toast("That's more than you saved this month");
      goals.forEach((g) => { const delta = (alloc[g.id] || 0) - (prev[g.id] || 0); if (delta) save("goals", { allocated: (Number(g.allocated) || 0) + delta }, g.id); });
      save("months", { allocations: alloc, allocated: true }, m.id); closeSheet(); toast("Savings split ✓");
    };
    $("alSave").onclick = () => commit(Object.fromEntries(inputs.map((i) => [i.dataset.g, Number(i.value) || 0]).filter(([, v]) => v)));
    $("alFreeAll").onclick = () => commit({});
  });
}
function overSheet() {   // goals promise more money than the bank has (a month where you spent more than you earned)
  const nb = nowBalances(), over = sum(activeGoals(), goalAvail) - nb.bank;
  const goals = activeGoals().filter((g) => goalAvail(g) > 0);
  openSheet(`<h3>Take ${money(over)} from which goal?</h3><p class="muted small" style="margin-top:4px">Your free savings are used up, so the rest comes out of your goals.</p>
    ${goals.map((g) => `<div class="row" style="gap:10px"><div class="grow">${g.emoji} ${esc(g.name)}<div class="muted small">${money(goalAvail(g))} in it</div></div><input type="number" inputmode="decimal" data-g="${g.id}" placeholder="0" style="width:120px;margin:6px 0"></div>`).join("")}
    <button class="primary full" id="ovSave">Take it out</button>`, () => {
    $("ovSave").onclick = () => {
      const inputs = [...$("sheet").querySelectorAll("[data-g]")], tot = sum(inputs, (i) => i.value);
      if (tot < over - 0.5) return toast(`Take out at least ${money(over)}`);
      inputs.forEach((i) => { const v = Number(i.value) || 0; if (v) { const g = S.goals.find((x) => x.id === i.dataset.g); save("goals", { allocated: (Number(g.allocated) || 0) - v }, g.id); } });
      closeSheet(); toast("Goals updated ✓");
    };
  });
}

// ================= Sample mode: everything lives in memory, nothing is saved anywhere =================
function demoSeed() {
  let sd = 7; const rnd = () => ((sd = (sd * 16807) % 2147483647) / 2147483647), pick = (a) => a[Math.floor(rnd() * a.length)];
  const M = DEMO.mem, put = (c, o, id) => { const i = id || "d" + Math.random().toString(36).slice(2, 11); (M[c] = M[c] || {})[i] = { ...o, id: i }; return i; };
  const start = addDays(today(), -300), t = today();
  const days = []; for (let d = start; d <= t; d = addDays(d, 1)) days.push(d);
  Object.assign(S.settings, { pageGoal: 20, yearGoal: 18, dailyBudget: 600, bookPrice: 400, method: "UPI", startDate: start, bankStart: 85000, cashStart: 1500, bankStartDate: start,
    lastBackup: Date.now(), lastMatch: Date.now() - 20 * 864e5, lastCashCheck: Date.now() - 9 * 864e5 });
  const cov = (isbn) => `https://covers.openlibrary.org/b/isbn/${isbn}-M.jpg?default=false`;
  const B = [["Sapiens", "Yuval Noah Harari", "Vintage", 450, 499, "9780099590088"], ["The Alchemist", "Paulo Coelho", "HarperCollins", 208, 250, "9780062315007"],
    ["Deep Work", "Cal Newport", "Piatkus", 296, 399, "9781455586691"], ["Ikigai", "Héctor García", "Penguin", 208, 299, "9781786330895"],
    ["The Psychology of Money", "Morgan Housel", "Jaico", 256, 299, "9780857197689"], ["Atomic Habits", "James Clear", "Random House", 320, 549, "9780735211292"]];
  const span = Math.floor(300 / B.length), ids = [];
  B.forEach(([title, author, publisher, pages, price, isbn], i) => {
    const s0 = addDays(start, i * span), f0 = addDays(s0, span - 3), reading = i === B.length - 1;
    ids.push(put("books", { title, author, publisher, totalPages: pages, price, coverUrl: cov(isbn), status: reading ? "reading" : "finished", currentPage: reading ? 0 : pages,
      startedAt: s0, startPage: 0, createdAt: s0, finishedAt: reading ? null : f0, ...(reading ? {} : { rating: [5, 4, 4, 3, 5][i], reviewedAt: f0,
        review: ["Changed how I see history. Shared myths are what let strangers cooperate, and that idea stuck with me for weeks.", "Simple and warm. Read it in two sittings. Not life-changing, but I'll give it to my sister.", "Made me block my mornings for focused work. Practical more than inspiring.", "Pleasant, a bit thin. The chapter on flow was the best part.", "The best money book I've read. No formulas, just behaviour. Will reread every year."][i] }) }));
  });
  put("books", { title: "Thinking, Fast and Slow", author: "Daniel Kahneman", publisher: "Penguin", totalPages: 499, price: 599, coverUrl: cov("9780374533557"), status: "wish", currentPage: 0, createdAt: t });
  put("books", { title: "The Midnight Library", author: "Matt Haig", publisher: "Canongate", totalPages: 304, price: 349, coverUrl: cov("9780525559474"), status: "wish", currentPage: 0, createdAt: t });
  put("books", { title: "Man's Search for Meaning", author: "Viktor Frankl", publisher: "Rider", totalPages: 160, price: 199, coverUrl: cov("9780807014295"), status: "next", currentPage: 0, createdAt: t });
  // reading
  const cur = {}; days.forEach((d) => {
    const bi = Math.min(B.length - 1, Math.floor((Date.parse(d) - Date.parse(start)) / 864e5 / span)), id = ids[bi];
    if (rnd() < 0.74) { const p = 8 + Math.floor(rnd() * 26); cur[id] = (cur[id] || 0) + p; put("reads", { bookId: id, bookTitle: B[bi][0], pages: p, minutes: 15 + Math.floor(rnd() * 40), date: d, ts: Date.parse(d) + 72e6 }); }
  });
  M.books[ids[B.length - 1]].currentPage = Math.min(300, cur[ids[B.length - 1]] || 0); M.books[ids[B.length - 1]].startPage = 0;
  // notes, quotes, journal
  [[5, "Identity-based habits: the goal isn't to read a book, it's to become a reader."], [5, "The 2-minute rule. Started doing 2 pages before bed."], [5, "Environment design beats willpower. Phone out of the bedroom."],
   [0, "Money, nations and companies only work because we all believe in them."], [4, "Getting wealthy and staying wealthy are different skills."], [2, "Shallow work is what keeps me busy but not productive."]]
    .forEach(([bi, text], k) => put("notes", { bookId: ids[bi], bookTitle: B[bi][0], text, date: bi === 5 ? addDays(t, -k * 3) : addDays(start, bi * span + 5 + k), ts: Date.now() - k * 1e6 }));
  [[5, "You do not rise to the level of your goals. You fall to the level of your systems.", 27], [5, "Every action you take is a vote for the type of person you wish to become.", 38],
   [0, "Money is the most universal and most efficient system of mutual trust ever devised.", 180], [1, "When you want something, all the universe conspires in helping you to achieve it.", 22],
   [4, "Spending money to show people how much money you have is the fastest way to have less money.", 99]]
    .forEach(([bi, text, page], k) => put("quotes", { bookId: ids[bi], bookTitle: B[bi][0], text, page, date: addDays(start, bi * span + 10), ts: Date.now() - k * 1e6 }));
  days.forEach((d) => rnd() < 0.3 && put("journal", { date: d, text: pick(["Long walk after work, felt good.", "Finished a chapter on the metro.", "Too much screen time today.", "Dinner with family.", "Productive day. Inbox zero!", "Rainy evening, tea and a book."]), ts: Date.parse(d) + 8e7 }));
  // money
  const cats = [["Food", ["Lunch", "Chai", "Dinner", "Swiggy"], 40, 350], ["Transport", ["Auto", "Metro", "Uber"], 30, 250], ["Groceries", ["Blinkit", "Vegetables", "Milk"], 80, 600],
    ["Shopping", ["Amazon", "Shirt", "Myntra"], 300, 1800], ["Fun", ["Movie", "Outing"], 200, 900], ["Bills", ["Recharge", "Electricity"], 199, 1500], ["Health", ["Pharmacy"], 80, 500]];
  days.forEach((d) => {
    const dt = new Date(d + "T00:00:00"), dom = dt.getDate(), wk = dt.getDay();
    if (dom === 1) put("income", { amount: 65000, source: "Salary", to: "Bank", note: "Salary", date: d, ts: Date.parse(d) + 3.6e7, smsLinked: true });
    if (dom === 15 && rnd() < 0.6) put("income", { amount: 8000, source: "Freelance", to: "Bank", note: "Design gig", date: d, ts: Date.parse(d) + 5e7 });
    if (dom === 1) put("expenses", { amount: 18000, category: "Bills", note: "Rent", method: "Net banking", mood: "meh", date: d, ts: Date.parse(d) + 4e7 });
    if (dom === 3 || dom === 18) put("adjust", { type: "atm", account: "bank", amount: 2000, note: "ATM withdrawal", date: d, ts: Date.parse(d) + 4.5e7 });
    if (rnd() < 0.2) return;
    const k = 1 + Math.floor(rnd() * (wk === 6 || wk === 0 ? 3.5 : 2.4));
    for (let i = 0; i < k; i++) { const c = pick(cats), cash = rnd() < 0.3, amt = Math.round((c[2] + rnd() * ((cash ? Math.min(c[3], 400) : c[3]) - c[2])) / 10) * 10;
      put("expenses", { amount: amt, category: c[0], note: pick(c[1]), method: cash ? "Cash" : pick(["UPI", "UPI", "UPI", "Card"]), mood: rnd() < (c[0] === "Shopping" || c[0] === "Fun" ? 0.4 : 0.07) ? "regret" : rnd() < 0.15 ? "meh" : "happy", date: d, ts: Date.parse(d) + 4e7 + i * 1e5, smsLinked: !cash }); }
  });
  [["✈️", "Travelling", false, 60000, addDays(t, 150)], ["📚", "Books purchase", true, 5000, ""], ["🛟", "Emergency fund", false, 150000, addDays(t, 400)]]
    .forEach(([emoji, name, isBooks, target, deadline], i) => put("goals", { emoji, name, isBooks, target, deadline, allocated: 0, order: i, createdAt: start }));
  // a lunch you logged by hand today (its bank SMS will arrive as a duplicate)
  put("expenses", { amount: 250, category: "Food", note: "Lunch with team", method: "UPI", mood: "happy", date: t, ts: Date.now() - 6 * 3600e3 });
  put("expenses", { amount: 549, category: "Books", note: "Atomic Habits", method: "UPI", mood: "happy", date: addDays(start, 5 * span), ts: Date.parse(addDays(start, 5 * span)) + 4e7, goalId: null, smsLinked: true });
}
async function startDemo() {
  S.uid = "demo"; S.email = "sample mode"; S.liveStart = "2000-01-01";
  demoSeed();
  for (const c of [...COLS, "inbox"]) S[c] = memAll(c);
  const gb = S.goals.find((g) => g.isBooks); const ah = S.expenses.find((e) => e.note === "Atomic Habits"); if (gb && ah) DEMO.mem.expenses[ah.id].goalId = gb.id;
  S.expenses = memAll("expenses");
  $("loading").style.display = "none"; $("login").style.display = "none"; $("app").style.display = "block";
  document.body.insertAdjacentHTML("afterbegin", `<div class="demobar">👀 Sample mode · nothing you do is saved <button class="ghost sm" id="demoExit">Exit</button></div>`);
  $("demoExit").onclick = () => (location.href = location.pathname);
  await closeMonths(); await refreshCarry();
  // past months: split savings into goals like you would (the latest month is left for you to try)
  const goals = activeGoals(), months = [...S.months].sort((a, b) => a.id.localeCompare(b.id));
  months.slice(0, -1).forEach((m) => {
    if (m.saved <= 0) return;
    const alloc = { [goals[0].id]: Math.round(m.saved * 0.15 / 100) * 100, [goals[1].id]: 500, [goals[2].id]: Math.round(m.saved * 0.25 / 100) * 100 };
    goals.forEach((g) => (DEMO.mem.goals[g.id].allocated += alloc[g.id] || 0));
    DEMO.mem.months[m.id] = { ...DEMO.mem.months[m.id], allocations: alloc, allocated: true };
  });
  // keep today's sample entries in the past (before the waiting SMS)
  Object.values(DEMO.mem.expenses).forEach((e) => { if (e.date === today() && e.ts > Date.now() - 7 * 3600e3 && e.note !== "Lunch with team") e.ts = Date.now() - 8 * 3600e3; });
  S.expenses = memAll("expenses"); S.months = memAll("months"); S.goals = memAll("goals");
  await refreshGoalSpent();
  // three bank SMS waiting: a duplicate, an ATM withdrawal with a ₹118 surprise fee, and a cashback
  const now = Date.now(), d8 = new Date().toLocaleDateString("en-IN"), atmBal = bankAt(now - 3 * 3600e3) - 3000 - 118;
  DEMO.mem.inbox = {
    s1: { id: "s1", text: `Rs.250.00 debited from A/c XX4521 on ${d8} to VPA swiggy@icici. UPI Ref 612345678901. Not you? Call 18002586161`, at: new Date(now - 5 * 3600e3).toISOString() },
    s2: { id: "s2", text: `Rs.3,000.00 withdrawn at ATM MG Road from A/c XX4521 on ${d8}. Avl Bal Rs.${atmBal.toFixed(2)}`, at: new Date(now - 3 * 3600e3).toISOString() },
    s3: { id: "s3", text: `Rs.45.00 credited to A/c XX4521 on ${d8} as cashback from Amazon Pay. Ref 7781`, at: new Date(now - 3600e3).toISOString() },
  };
  S.inbox = memAll("inbox").sort((a, b) => a.at.localeCompare(b.at));
  S.ready = true; render();
}
if (DEMO.on) startDemo();
