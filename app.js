// LBTrack - LBCO field logs with foreman accounts, saved drafts and offline use.
// Forms are rebuilt from the LBCO Jotform forms (layout.js) and finished forms are sent to Jotform.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendEmailVerification, sendPasswordResetEmail, updateProfile, signOut,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, setDoc, deleteDoc, collection, query, orderBy, onSnapshot, limit, runTransaction, getDocs,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig, ALLOWED_DOMAIN, ADMINS } from "./firebase-config.js";
import { FORMS } from "./layout.js";

const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);
const db = initializeFirestore(fbApp, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });
window.lbt = { auth, db, doc, setDoc };

// ---------- small helpers ----------
const $app = document.getElementById("app");
const el = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const todayISO = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const fmtWhen = (ms) => ms ? new Date(ms).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const isAdmin = () => auth.currentUser && ADMINS.includes((auth.currentUser.email || "").toLowerCase());
const DEVICE = (() => { try { let d = localStorage.getItem("lbt.device"); if (!d) { d = Math.random().toString(36).slice(2, 10); localStorage.setItem("lbt.device", d); } return d; } catch { return Math.random().toString(36).slice(2, 10); } })();
const header = (extra = "") => `<header class="hero"><h1 class="wordmark" aria-label="LBTrack"><img class="lbmark" src="lb-mark.png" alt="LB"><span class="tr">Track</span></h1></header>${extra}`;

// ---------- photos kept on the phone (IndexedDB) ----------
const idb = () => new Promise((res, rej) => { const r = indexedDB.open("lbtrack", 1); r.onupgradeneeded = () => r.result.createObjectStore("photos"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function photosGet(id) { const d = await idb(); return new Promise((res) => { const q = d.transaction("photos").objectStore("photos").get(id); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); }); }
async function photosSet(id, list) { const d = await idb(); return new Promise((res) => { const t = d.transaction("photos", "readwrite"); t.objectStore("photos").put(list, id); t.oncomplete = res; t.onerror = res; }); }
async function shrinkPhoto(file) {
  try {
    const bmp = await createImageBitmap(file); const max = 1600; const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.8));
    return { name: file.name.replace(/\.\w+$/, "") + ".jpg", type: "image/jpeg", blob };
  } catch { return { name: file.name, type: file.type, blob: file }; }
}

// ---------- dropdown lists (private, from the database; cached for offline) ----------
const LISTS = { fieldlog: null, fa: null };
let listUnsubs = [];
function watchLists() {
  listUnsubs.forEach((u) => u()); listUnsubs = [];
  for (const key of Object.keys(LISTS)) {
    listUnsubs.push(onSnapshot(doc(db, "lists", key), (s) => { LISTS[key] = s.exists() ? s.data() : {}; refreshLists(key); }, () => {}));
  }
}
const listFor = (formKey, idx) => (LISTS[formKey] && LISTS[formKey]["l" + idx]) || [];
// When the lists arrive (or change) while a form is open, fill its dropdowns in place, keeping what's already picked.
function refreshLists(formKey) {
  if (view !== "form" || !cur || cur.d.form !== formKey) return;
  document.querySelectorAll("select[data-olist]").forEach((sel) => {
    const list = listFor(formKey, sel.dataset.olist); const keep = sel.value;
    sel.innerHTML = `<option value="">Select…</option>` + list.map((o) => `<option>${esc(o)}</option>`).join("");
    if (keep && !list.map(String).includes(keep)) sel.append(el(`<option>${esc(keep)}</option>`));
    sel.value = keep;
  });
  document.querySelectorAll(`datalist[id^="dl-${formKey}-"]`).forEach((dl) => {
    dl.innerHTML = listFor(formKey, dl.id.split("-").pop()).map((o) => `<option value="${esc(o)}">`).join("");
  });
  if (LISTS[formKey] && Object.keys(LISTS[formKey]).length) document.querySelectorAll(".notice.lists").forEach((n) => n.remove());
}

// ---------- auth screens ----------
let authMode = "signin";
function renderAuth(msg = "", isErr = false) {
  const titles = { signin: "Sign in", signup: "Create your account", reset: "Reset your password" };
  $app.innerHTML = header(`<p class="sub">Foreman sign-in</p>`);
  const card = el(`<section class="panel auth"><h2>${titles[authMode]}</h2></section>`);
  if (msg) card.append(el(`<div class="notice ${isErr ? "err" : ""}">${msg}</div>`));
  const f = el(`<form autocomplete="on"></form>`);
  if (authMode === "signup") f.append(el(`<label>Full name<input name="name" required autocomplete="name" placeholder="First and last name"></label>`));
  f.append(el(`<label>LBCO email<input name="email" type="email" required autocomplete="username" placeholder="name@${ALLOWED_DOMAIN}"></label>`));
  if (authMode !== "reset") f.append(el(`<label>Password<input name="password" type="password" required minlength="8" autocomplete="${authMode === "signup" ? "new-password" : "current-password"}"></label>`));
  if (authMode === "signup") f.append(el(`<p class="hint">At least 8 characters. Use your own password, not one you use elsewhere.</p>`));
  f.append(el(`<button class="btn" type="submit">${titles[authMode]}</button>`));
  f.onsubmit = async (e) => {
    e.preventDefault();
    const email = f.email.value.trim().toLowerCase();
    if (!email.endsWith("@" + ALLOWED_DOMAIN)) return renderAuth(`Please use your @${ALLOWED_DOMAIN} email address.`, true);
    const btn = f.querySelector("button"); btn.disabled = true; btn.textContent = "Please wait…";
    try {
      if (authMode === "signup") {
        const cred = await createUserWithEmailAndPassword(auth, email, f.password.value);
        await updateProfile(cred.user, { displayName: f.name.value.trim() });
        await sendEmailVerification(cred.user);
      } else if (authMode === "signin") {
        await signInWithEmailAndPassword(auth, email, f.password.value);
      } else {
        await sendPasswordResetEmail(auth, email);
        authMode = "signin"; return renderAuth("If that email has an account, a reset link is on its way. Check your inbox.");
      }
    } catch (err) { renderAuth(authError(err), true); }
  };
  card.append(f);
  const links = el(`<p class="links"></p>`);
  const link = (mode, text) => { const a = el(`<a href="#">${text}</a>`); a.onclick = (e) => { e.preventDefault(); authMode = mode; renderAuth(); }; return a; };
  if (authMode !== "signin") links.append(link("signin", "Back to sign in"));
  if (authMode === "signin") { links.append(link("signup", "New foreman? Create an account")); links.append(" · "); links.append(link("reset", "Forgot password?")); }
  card.append(links);
  $app.append(card);
}
function authError(err) {
  const c = (err && err.code) || "";
  if (c.includes("email-already-in-use")) return "That email already has an account. Sign in instead, or reset your password.";
  if (c.includes("invalid-credential") || c.includes("wrong-password") || c.includes("user-not-found")) return "Email or password is not right.";
  if (c.includes("weak-password")) return "Password is too short - use at least 8 characters.";
  if (c.includes("network")) return "No signal. You need internet to sign in the first time.";
  if (c.includes("too-many-requests")) return "Too many tries. Wait a few minutes and try again.";
  return "Something went wrong: " + esc(err.message || c);
}
function renderVerify(user) {
  $app.innerHTML = header();
  const card = el(`<section class="panel auth"><h2>Check your email</h2>
    <p>We sent a link to <b>${esc(user.email)}</b>. Open it to confirm your account, then come back here.</p></section>`);
  const done = el(`<button class="btn">I've confirmed my email</button>`);
  done.onclick = async () => { await user.reload(); if (auth.currentUser.emailVerified) { await auth.currentUser.getIdToken(true); start(auth.currentUser); } else alert("Not confirmed yet - check your inbox (and junk folder)."); };
  const again = el(`<button class="btn secondary">Send the email again</button>`);
  again.onclick = async () => { try { await sendEmailVerification(user); alert("Sent."); } catch (e) { alert(authError(e)); } };
  const out = el(`<button class="btn secondary">Sign out</button>`); out.onclick = () => signOut(auth);
  card.append(done, again, out); $app.append(card);
}

// ---------- drafts (per foreman, in the database; work offline) ----------
let drafts = []; let draftsUnsub = null; let draftsPending = false;
const draftsCol = () => collection(db, "users", auth.currentUser.uid, "drafts");
const draftRef = (id) => doc(db, "users", auth.currentUser.uid, "drafts", id);
function watchDrafts() {
  if (draftsUnsub) draftsUnsub();
  draftsUnsub = onSnapshot(query(draftsCol(), orderBy("updatedMs", "desc"), limit(200)), { includeMetadataChanges: true }, (s) => {
    drafts = s.docs.map((d) => ({ id: d.id, ...d.data(), pending: d.metadata.hasPendingWrites }));
    draftsPending = s.metadata.hasPendingWrites;
    if (view === "home") renderHome(); else if (view === "all" && allFilter.form.startsWith("my-")) renderAllList();
    processQueue(); prunePhotos(); shareSent();
  }, (e) => console.warn(e));
}
function saveDraft(d) {
  d.updatedMs = Date.now();
  setDoc(draftRef(d.id), JSON.parse(JSON.stringify(d))).catch((e) => console.warn("save failed", e)); // resolves when the server has it; local copy is immediate
}
function draftTitle(d) {
  const F = FORMS[d.form]; const v = d.data || {};
  const site = d.form === "fieldlog" ? v["169"] : v["77"];
  const date = d.form === "fieldlog" ? v["71"] : v["4"];
  return [site, date].filter(Boolean).join(" · ") || "Untitled " + F.title;
}

// ---------- page shell with tabs ----------
const TABS = [["home", "", "fa-pen-to-square", "My Forms"], ["all", "#all", "fa-folder-open", "All Submitted"], ["items", "#items", "fa-list-ol", "Line Items"]];
function shell(active) {
  const u = auth.currentUser;
  $app.innerHTML = header(`<p class="sub">Signed in as <b>${esc(u.displayName || u.email)}</b></p>`);
  const top = el(`<div class="toprow"></div>`);
  const out = el(`<button class="btn secondary">Sign out</button>`); out.onclick = () => { if (confirm("Sign out of LBTrack on this phone?")) signOut(auth); };
  top.append(out);
  if (isAdmin()) { const a = el(`<button class="btn secondary">Admin: dropdown lists</button>`); a.onclick = () => (location.hash = "#admin"); top.append(a); }
  $app.append(top);
  const nav = el(`<nav class="tabs"></nav>`);
  for (const [k, h, ic, label] of TABS) nav.append(el(`<a href="${h || "#"}" class="${k === active ? "on" : ""}"><i class="fa-solid ${ic}"></i><span>${label}</span></a>`));
  $app.append(nav);
}

// ---------- home ----------
let view = "home";
function renderHome() {
  view = "home";
  shell("home");

  const grid = el(`<div class="grid one"></div>`);
  const queued = drafts.filter((d) => ["queued", "sending", "error"].includes(d.status));
  if (queued.length) {
    const w = el(`<section class="panel"><h2>Waiting to send <span class="count">${queued.length}</span></h2><p class="hint">Sends automatically when you have signal.</p></section>`);
    queued.forEach((d) => w.append(draftRow(d, false))); grid.append(w);
  }
  // One section per form: Field Logs on their own, Force Account Tickets on their own.
  for (const k of Object.keys(FORMS)) {
    const F = FORMS[k];
    const mine = drafts.filter((d) => d.form === k && (d.status === "draft" || !d.status));
    const sent = drafts.filter((d) => d.form === k && d.status === "sent");
    const p = el(`<section class="panel formpanel"><h2><i class="fa-solid fa-${F.icon}"></i> ${esc(F.title)}s</h2></section>`);
    const b = el(`<button class="btn"><i class="fa-solid fa-plus"></i> New ${esc(F.title)}</button>`); b.onclick = () => newDraft(k); p.append(b);
    p.append(el(`<h3 class="subhead">Drafts <span class="count">${mine.length || ""}</span></h3>`));
    if (!mine.length) p.append(el(`<p class="hint">No drafts. Anything you start is saved here automatically.</p>`));
    mine.forEach((d) => p.append(draftRow(d, true)));
    const sl = el(`<a class="sentlink" href="#all/my-${k}"><i class="fa-solid fa-folder-open"></i> My sent ${esc(F.title)}s${sent.length ? ` (${sent.length})` : ""} - in All Submitted</a>`);
    sl.onclick = () => { allFilter.form = "my-" + k; }; p.append(sl);
    grid.append(p);
  }
  $app.append(grid);
  if (draftsPending) $app.append(el(`<p class="hint center">Some changes are saved on this phone and will upload when you have signal.</p>`));
}
function draftRow(d, canDelete) {
  const row = el(`<div class="draft"><div class="dinfo"><span>${esc(draftTitle(d))}</span>
    <small>${d.status === "sent" ? "Sent " + fmtWhen(d.sentMs) : d.status === "error" ? "Could not send - will retry" : d.status === "queued" || d.status === "sending" ? (FORMS[d.form]?.title || "") + " · waiting for signal" : "Updated " + fmtWhen(d.updatedMs)}${d.pending ? " · saved on phone" : ""}</small></div></div>`);
  if (d.status === "sent") {
    const pdf = el(`<button class="btn small"><i class="fa-solid fa-file-pdf"></i> PDF</button>`);
    pdf.onclick = () => openPdf(d, pdf); row.append(pdf);
  } else {
    const open = el(`<button class="btn small">Open</button>`); open.onclick = () => (location.hash = `#d/${d.id}`); row.append(open);
  }
  if (canDelete) { const del = el(`<button class="btn small danger" title="Delete draft"><i class="fa-solid fa-trash"></i></button>`); del.onclick = () => { if (confirm("Delete this draft? This can't be undone.")) { deleteDoc(draftRef(d.id)); photosSet(d.id, []); } }; row.append(del); }
  return row;
}

// ---------- PDF of a sent form ----------
const loadScript = (src) => new Promise((res, rej) => { if (document.querySelector(`script[src="${src}"]`)) return res(); const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("Could not load " + src)); document.head.append(s); });
async function loadPdfLibs() {
  if (!(window.jspdf && window.jspdf.jsPDF)) await loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js");
  if (!window.jspdf.jsPDF.API.autoTable) await loadScript("https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js");
}
const blobToDataURL = (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(blob); });
const imgSize = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res([i.naturalWidth, i.naturalHeight]); i.onerror = () => res([1, 1]); i.src = src; });
function fmtVal(q, v) {
  if (v === undefined || v === null) return "";
  if (q.type === "datetime" && v) { const [y, m, dd] = String(v).split("-"); return y && m && dd ? `${dd}/${m}/${y}` : String(v); }
  if (q.type === "fullname") return [v.first, v.last].filter(Boolean).join(" ");
  if (Array.isArray(v)) return v.filter(Boolean).join(", ");
  return String(v).trim();
}
// Same grouping as the on-screen form: sections, rows of numbered items, single fields.
function pdfSections(d) {
  const F = FORMS[d.form]; const vis = new Set(d.visible || F.qs.map((q) => q.id)); const v = d.data || {};
  const sections = []; let sec = { title: "General", items: [] }; sections.push(sec);
  let row = null, rowNum = null;
  for (const q of F.qs) {
    if (q.type === "head") { sec = { title: q.l, items: [] }; sections.push(sec); row = null; rowNum = null; continue; }
    if (!vis.has(q.id) || /not found/i.test(q.l) || q.type === "text") { continue; }
    const m = q.l.match(/(\d+)\s*$/);
    const rowable = !["textarea", "matrix", "signature", "fileupload", "checkbox", "radio", "text"].includes(q.type);
    if (m && rowable && m[1] !== rowNum) { row = { type: "row", qs: [] }; rowNum = m[1]; sec.items.push(row); }
    else if (!rowable) { row = null; rowNum = null; }
    if (row && rowable) row.qs.push(q); else sec.items.push({ type: "q", q });
  }
  // merge consecutive rows with the same columns into tables; drop empty rows
  for (const s of sections) {
    const out = [];
    for (const it of s.items) {
      if (it.type === "row") {
        // "Other - not in list" + a typed name: show the typed name in the main column, drop the extra column
        const main = [], cells = [];
        it.qs.forEach((q) => {
          const val = fmtVal(q, v[q.id]);
          if (/not in list/i.test(q.l)) {
            if (val && cells.length) { const idx = cells.findIndex((c) => /^other/i.test(c)); if (idx >= 0) cells[idx] = val; else cells[cells.length - 1] = cells[cells.length - 1] ? `${cells[cells.length - 1]} (${val})` : val; }
            return;
          }
          main.push(q); cells.push(val);
        });
        if (!cells.some(Boolean)) continue;
        const cols = main.map((q) => q.l.replace(/\s*\d+\s*$/, ""));
        const last = out[out.length - 1];
        if (last && last.type === "table" && last.cols.join("|") === cols.join("|")) last.rows.push(cells);
        else out.push({ type: "table", cols, rows: [cells] });
      } else {
        const q = it.q; const val = v[q.id];
        if (q.type === "matrix") { const rows = (Array.isArray(val) ? val : []).filter((r) => (r || []).some(Boolean)).map((r) => q.cols.map((_, c) => (r || [])[c] || "")); if (rows.length) out.push({ type: "table", title: q.l, cols: q.cols, rows }); }
        else if (q.type === "signature") { if (val) out.push({ type: "sig", label: q.l, src: val }); }
        else if (q.type === "fileupload") { out.push({ type: "photos", label: q.l }); }
        else { const t = fmtVal(q, val); if (t) { const lastKV = out[out.length - 1]; const kv = [q.l, t]; if (lastKV && lastKV.type === "kv") lastKV.rows.push(kv); else out.push({ type: "kv", rows: [kv] }); } }
      }
    }
    s.items = out;
  }
  return sections.filter((s) => s.items.some((i) => i.type !== "photos"));
}
async function makePdf(d) {
  await loadPdfLibs();
  const { jsPDF } = window.jspdf; const doc = new jsPDF({ unit: "pt", format: "letter", compress: true });
  const F = FORMS[d.form]; const W = doc.internal.pageSize.getWidth(); const Hp = doc.internal.pageSize.getHeight(); const M = 40;
  const BLUE = [10, 90, 151], ORANGE = [243, 156, 17], GREY = [110, 110, 110];
  try { const logo = await blobToDataURL(await (await fetch("lbco-logo.png")).blob()); doc.addImage(logo, "PNG", M, 28, 150, 53); } catch {}
  doc.setFont("helvetica", "bold"); doc.setFontSize(20); doc.setTextColor(...BLUE); doc.text(F.title, W - M, 50, { align: "right" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(9.5); doc.setTextColor(...GREY);
  doc.text(`Sent ${new Date(d.sentMs || d.updatedMs).toLocaleString()}`, W - M, 66, { align: "right" });
  doc.text(draftTitle(d), W - M, 79, { align: "right" });
  doc.setDrawColor(...ORANGE); doc.setLineWidth(2.5); doc.line(M, 92, W - M, 92);
  let y = 106;
  const need = (h) => { if (y + h > Hp - 50) { doc.addPage(); y = 50; } };
  let photos = await photosGet(d.id).catch(() => []);
  if (!photos.length && d.photoCount) photos = await getDocs(collection(db, "submitted", d.id, "photos")).then((s) => s.docs.sort((a, b) => a.id - b.id).map((x) => x.data())).catch(() => []);
  for (const s of pdfSections(d)) {
    need(40);
    doc.setFillColor(...BLUE); doc.rect(M, y, W - 2 * M, 18, "F");
    doc.setFont("helvetica", "bold"); doc.setFontSize(10.5); doc.setTextColor(255, 255, 255); doc.text(s.title, M + 6, y + 12.5); y += 24;
    for (const it of s.items) {
      if (it.type === "kv") {
        doc.autoTable({ startY: y, margin: { left: M, right: M }, theme: "plain", body: it.rows, styles: { fontSize: 9.5, cellPadding: 3, overflow: "linebreak" },
          columnStyles: { 0: { cellWidth: 170, fontStyle: "bold", textColor: GREY } } });
        y = doc.lastAutoTable.finalY + 6;
      } else if (it.type === "table") {
        if (it.title) { need(20); doc.setFont("helvetica", "bold"); doc.setFontSize(9.5); doc.setTextColor(...GREY); doc.text(it.title, M, y + 9); y += 14; }
        doc.autoTable({ startY: y, margin: { left: M, right: M }, head: [it.cols], body: it.rows, theme: "grid",
          headStyles: { fillColor: [241, 241, 241], textColor: [40, 40, 40], fontStyle: "bold", fontSize: 8.5 }, styles: { fontSize: 8.5, cellPadding: 3, lineColor: [210, 210, 210] } });
        y = doc.lastAutoTable.finalY + 10;
      } else if (it.type === "sig") {
        need(90); doc.setFont("helvetica", "bold"); doc.setFontSize(9.5); doc.setTextColor(...GREY); doc.text(it.label, M, y + 9);
        try { doc.addImage(it.src, "PNG", M, y + 14, 210, 70); } catch {}
        doc.setDrawColor(180, 180, 180); doc.setLineWidth(0.7); doc.line(M, y + 86, M + 210, y + 86); y += 96;
      } else if (it.type === "photos" && photos.length) {
        need(30); doc.setFont("helvetica", "bold"); doc.setFontSize(9.5); doc.setTextColor(...GREY); doc.text(`${it.label} (${photos.length})`, M, y + 9); y += 16;
        let x = M; const box = 160;
        for (const ph of photos) {
          const src = ph.src || await blobToDataURL(ph.blob); const [iw, ih] = await imgSize(src); const sc = Math.min(box / iw, box / ih); const w = iw * sc, h = ih * sc;
          if (x + w > W - M) { x = M; y += box + 8; } need(box + 8);
          try { doc.addImage(src, "JPEG", x, y, w, h); } catch {} x += box + 8;
        }
        y += box + 12;
      }
    }
    y += 4;
  }
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(150, 150, 150);
    doc.text("LBCO Contracting Ltd. · LBTrack", M, Hp - 24); doc.text(`Page ${i} of ${n}`, W - M, Hp - 24, { align: "right" }); }
  return doc;
}
async function openPdf(d, btn) {
  const label = btn.innerHTML; btn.disabled = true; btn.textContent = "Making PDF…";
  const win = window.open("", "_blank");
  try {
    const doc = await makePdf(d);
    const name = `${FORMS[d.form].title} ${draftTitle(d)}`.replace(/[^\w\- .]+/g, " ").replace(/\s+/g, " ").trim() + ".pdf";
    const url = URL.createObjectURL(doc.output("blob"));
    if (win) win.location = url; else { const a = document.createElement("a"); a.href = url; a.download = name; a.click(); }
  } catch (e) { if (win) win.close(); alert(navigator.onLine ? "Could not make the PDF: " + e.message : "The PDF tool needs signal the first time. Try again when you have signal."); }
  finally { btn.disabled = false; btn.innerHTML = label; }
}
function newDraft(form) {
  const u = auth.currentUser; const id = newId(); const data = {};
  if (form === "fieldlog") { data["71"] = todayISO(); data["115"] = u.displayName || ""; }
  if (form === "fa") { data["4"] = todayISO(); data["76"] = u.displayName || ""; data["200"] = u.email; }
  const d = { id, form, status: "draft", data, createdMs: Date.now(), by: u.email };
  saveDraft(d); drafts.unshift(d); location.hash = `#d/${id}`;
}

// ---------- form engine ----------
let cur = null; // { d, F, vis, req, els }
const valOf = (qid) => cur.d.data[qid];
const asText = (v) => Array.isArray(v) ? v.filter(Boolean).join(",") : v && typeof v === "object" ? Object.values(v).flat().filter(Boolean).join(" ") : String(v ?? "");
function termTrue(t) {
  const v = valOf(t.f); const s = asText(v).trim(); const want = String(t.v ?? "").trim();
  switch (t.op) {
    case "isFilled": return s !== "";
    case "isEmpty": return s === "";
    case "equals": return Array.isArray(v) ? v.map((x) => String(x).trim()).includes(want) : s === want;
    case "notEquals": return Array.isArray(v) ? !v.map((x) => String(x).trim()).includes(want) : s !== want;
    case "contains": return s.includes(want);
    default: return false;
  }
}
const condTrue = (c) => c.link === "All" ? c.terms.every(termTrue) : c.terms.some(termTrue);
function applyRules() {
  const { F } = cur; const vis = {}, req = {};
  for (const q of F.qs) { vis[q.id] = !(q.ah || q.h); req[q.id] = !!q.r; }
  for (const c of F.cond) if (c.type === "calculation" && condTrue(c)) for (const a of c.act) if (a.resultField && valOf(a.resultField) !== a.equation) cur.d.data[a.resultField] = a.equation;
  const targets = (a) => a.fields || (a.field ? [a.field] : []);
  for (const c of F.cond) if (c.type === "field") for (const a of c.act) for (const f of targets(a)) vis[f] = /^Show/.test(a.visibility) ? false : true;
  for (const c of F.cond) if (c.type === "field" && condTrue(c)) for (const a of c.act) for (const f of targets(a)) vis[f] = /^Show/.test(a.visibility);
  for (const c of F.cond) if (c.type === "require" && condTrue(c)) for (const a of c.act) for (const f of targets(a)) req[f] = true;
  cur.vis = vis; cur.req = req;
  for (const [id, node] of Object.entries(cur.els)) {
    node.classList.toggle("hide", !vis[id]);
    node.classList.toggle("required", !!req[id]);
  }
  document.querySelectorAll(".qrow").forEach((r) => r.classList.toggle("hide", ![...r.children].some((c) => !c.classList.contains("hide"))));
}
let saveTimer = null;
function stillEditable() {
  const latest = drafts.find((x) => x.id === cur.d.id);
  if (latest && latest.status && latest.status !== "draft") { alert("This form was already sent from another phone or browser."); cur = null; location.hash = ""; return false; }
  return true;
}
function changed(qid, value) {
  if (!stillEditable()) return;
  cur.d.data[qid] = value;
  applyRules();
  clearTimeout(saveTimer); const sid = cur.d.id; saveTimer = setTimeout(() => { if (cur && cur.d.id === sid && stillEditable()) saveDraft(cur.d); setStatus(); }, 800);
  setStatus("Saving…");
}
function setStatus(text) {
  const s = document.getElementById("savestate"); if (!s) return;
  s.textContent = text || (navigator.onLine ? "Saved" : "Saved on this phone");
}

function inputFor(q, formKey, readOnly) {
  const v = valOf(q.id); const n = q.n ? q.n[0] : "";
  const ro = readOnly ? "disabled" : "";
  const ph = q.ph ? ` placeholder="${esc(q.ph)}"` : "";
  const opts = (list) => list.map((o) => `<option${String(o) === String(v ?? "") ? " selected" : ""}>${esc(o)}</option>`).join("");
  switch (q.type) {
    case "textarea": { const i = el(`<textarea ${ro}${ph}>${esc(v || "")}</textarea>`); i.oninput = () => changed(q.id, i.value); return i; }
    case "number": {
      if (/temp/i.test(q.l)) { // phone number pads have no minus key, so temperatures get a +/- button
        const w = el(`<div class="signed"><input type="text" inputmode="decimal" ${ro}${ph} value="${esc(v ?? "")}"><button type="button" class="btn secondary small" ${ro ? "disabled" : ""} aria-label="Make negative or positive">+/−</button></div>`);
        const i = w.querySelector("input"), b = w.querySelector("button");
        const clean = (t) => { t = t.replace(/[−–—]/g, "-").replace(/,/g, "."); const neg = t.trim().startsWith("-"); t = t.replace(/[^\d.]/g, ""); const k = t.indexOf("."); if (k >= 0) t = t.slice(0, k + 1) + t.slice(k + 1).replace(/\./g, ""); return (neg ? "-" : "") + t; };
        i.oninput = () => { const c = clean(i.value); if (c !== i.value) i.value = c; changed(q.id, i.value); };
        b.onclick = () => { i.value = i.value.startsWith("-") ? i.value.slice(1) : "-" + i.value; changed(q.id, i.value); i.focus(); };
        return w;
      }
      const i = el(`<input type="number" inputmode="decimal" step="any" ${ro}${ph} value="${esc(v ?? "")}">`); i.oninput = () => changed(q.id, i.value); return i;
    }
    case "email": { const i = el(`<input type="email" ${ro}${ph} value="${esc(v ?? "")}">`); i.oninput = () => changed(q.id, i.value); return i; }
    case "datetime": { const i = el(`<input type="date" ${ro} value="${esc(v || "")}">`); i.onchange = () => changed(q.id, i.value); return i; }
    case "autocomp": {
      const lid = `dl-${formKey}-${q.list}`;
      if (!document.getElementById(lid) || !document.getElementById(lid).options.length) { document.getElementById(lid)?.remove(); document.body.append(el(`<datalist id="${lid}">${listFor(formKey, q.list).map((o) => `<option value="${esc(o)}">`).join("")}</datalist>`)); }
      const i = el(`<input list="${lid}" autocomplete="off" ${ro}${ph} value="${esc(v ?? "")}">`); i.oninput = () => changed(q.id, i.value); return i;
    }
    case "dropdown": {
      const list = q.o || listFor(formKey, q.olist);
      const i = el(`<select ${ro}${q.o ? "" : ` data-olist="${q.olist}"`}><option value="">Select…</option>${opts(list)}</select>`);
      if (v && !list.map(String).includes(String(v))) i.append(el(`<option selected>${esc(v)}</option>`));
      i.onchange = () => changed(q.id, i.value); return i;
    }
    case "radio": {
      const w = el(`<div class="choices"></div>`);
      q.o.forEach((o) => { const c = el(`<label class="choice"><input type="radio" name="r${q.id}" ${ro} ${String(v) === o ? "checked" : ""}> ${esc(o)}</label>`); c.querySelector("input").onchange = () => changed(q.id, o); w.append(c); });
      return w;
    }
    case "checkbox": {
      const w = el(`<div class="choices"></div>`); const set = new Set(Array.isArray(v) ? v : []);
      q.o.forEach((o) => { const c = el(`<label class="choice"><input type="checkbox" ${ro} ${set.has(o) ? "checked" : ""}> ${esc(o)}</label>`); c.querySelector("input").onchange = (e) => { e.target.checked ? set.add(o) : set.delete(o); changed(q.id, q.o.filter((x) => set.has(x))); }; w.append(c); });
      return w;
    }
    case "fullname": {
      const val = v || {}; const w = el(`<div class="pair"><input placeholder="First name" ${ro} value="${esc(val.first || "")}"><input placeholder="Last name" ${ro} value="${esc(val.last || "")}"></div>`);
      const [a, b] = w.querySelectorAll("input"); const up = () => changed(q.id, { first: a.value, last: b.value }); a.oninput = up; b.oninput = up; return w;
    }
    case "matrix": {
      const rows = Array.isArray(v) ? v : []; const t = el(`<div class="matrix"><table><thead><tr><th>#</th>${q.cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody></tbody></table></div>`);
      for (let r = 0; r < q.rows; r++) {
        const tr = el(`<tr><td>${r + 1}</td>${q.cols.map((_, c) => `<td><input ${ro} value="${esc((rows[r] || [])[c] || "")}"></td>`).join("")}</tr>`);
        tr.querySelectorAll("input").forEach((inp, c) => inp.oninput = () => { const cpy = (cur.d.data[q.id] || []).map((x) => [...(x || [])]); while (cpy.length <= r) cpy.push([]); cpy[r][c] = inp.value; changed(q.id, cpy); });
        t.querySelector("tbody").append(tr);
      }
      return t;
    }
    case "signature": return signaturePad(q, readOnly);
    case "fileupload": return photoPicker(q, readOnly);
    case "text": return el(`<div class="htmltext">${esc(q.l)}</div>`);
    default: { const i = el(`<input type="text" ${ro}${ph} value="${esc(v ?? "")}">`); i.oninput = () => changed(q.id, i.value); return i; }
  }
}
function signaturePad(q, readOnly) {
  const w = el(`<div class="sig"><canvas width="600" height="200"></canvas><div class="row"><button type="button" class="btn secondary small">Clear</button></div></div>`);
  const c = w.querySelector("canvas"); const g = c.getContext("2d"); g.lineWidth = 2.5; g.lineCap = "round"; g.strokeStyle = "#111";
  const v = valOf(q.id); if (v) { const im = new Image(); im.onload = () => g.drawImage(im, 0, 0); im.src = v; }
  if (readOnly) { w.querySelector(".row").remove(); return w; }
  let drawing = false; const pos = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]; };
  c.onpointerdown = (e) => { drawing = true; c.setPointerCapture(e.pointerId); g.beginPath(); g.moveTo(...pos(e)); };
  c.onpointermove = (e) => { if (!drawing) return; g.lineTo(...pos(e)); g.stroke(); };
  c.onpointerup = () => { if (!drawing) return; drawing = false; changed(q.id, c.toDataURL("image/png")); };
  w.querySelector("button").onclick = () => { g.clearRect(0, 0, c.width, c.height); changed(q.id, ""); };
  return w;
}
function photoPicker(q, readOnly) {
  const w = el(`<div class="photos"><div class="thumbs"></div></div>`);
  const draw = async () => {
    const list = await photosGet(cur.d.id); const t = w.querySelector(".thumbs"); t.innerHTML = "";
    list.forEach((p, i) => { const box = el(`<div class="thumb"><img alt=""></div>`); box.querySelector("img").src = URL.createObjectURL(p.blob);
      if (!readOnly) { const x = el(`<button type="button" title="Remove">×</button>`); x.onclick = async () => { list.splice(i, 1); await photosSet(cur.d.id, list); changed(q.id, list.length); draw(); }; box.append(x); }
      t.append(box); });
    if (!list.length) t.append(el(`<span class="hint">${readOnly ? "No photos." : "No photos yet."}</span>`));
  };
  if (!readOnly) {
    const pick = el(`<label class="btn secondary small"><i class="fa-solid fa-camera"></i> Add photos<input type="file" accept="image/*" multiple hidden></label>`);
    pick.querySelector("input").onchange = async (e) => { const list = await photosGet(cur.d.id); for (const f of e.target.files) list.push(await shrinkPhoto(f)); await photosSet(cur.d.id, list); changed(q.id, list.length); draw(); e.target.value = ""; };
    w.append(pick, el(`<p class="hint">Photos stay on this phone until the form is sent.</p>`));
  }
  draw(); return w;
}

function renderForm(id) {
  const d = drafts.find((x) => x.id === id);
  if (!d) { $app.innerHTML = header(`<div class="notice">Loading…</div>`); return; }
  view = "form";
  const F = FORMS[d.form]; const readOnly = d.status !== "draft" && !!d.status;
  cur = { d: JSON.parse(JSON.stringify(d)), F, els: {}, vis: {}, req: {} };
  delete cur.d.pending;
  $app.innerHTML = "";
  const bar = el(`<div class="formbar"><button class="btn secondary small"><i class="fa-solid fa-arrow-left"></i> My drafts</button><span id="savestate" class="pill"></span></div>`);
  bar.querySelector("button").onclick = () => { flush(); location.hash = ""; };
  $app.append(bar, el(`<h1 class="formtitle">${esc(F.title)}</h1>`));
  if (F.sub) $app.append(el(`<p class="sub">${esc(F.sub)}</p>`));
  if (readOnly) $app.append(el(`<div class="notice">${d.status === "sent" ? "This form was sent " + fmtWhen(d.sentMs) + ". It can't be changed here." : "Waiting for signal to send. It can't be changed now."}</div>`));
  if (!LISTS[d.form] || !Object.keys(LISTS[d.form]).length) $app.append(el(`<div class="notice lists">Loading dropdown lists… (needs signal the first time)</div>`));

  const form = el(`<div class="lbform"></div>`);
  let row = null, rowNum = null, section = form;
  for (const q of F.qs) {
    if (q.type === "head") {
      row = null; rowNum = null;
      section = el(`<section class="fsec"><h2>${esc(q.l)}</h2>${q.sub ? `<p class="hint">${esc(q.sub)}</p>` : ""}</section>`);
      cur.els[q.id] = section; form.append(section); continue;
    }
    const isWarn = /not found/i.test(q.l);
    const node = isWarn ? el(`<div class="q warn"><i class="fa-solid fa-triangle-exclamation"></i> ${esc(q.l)}</div>`)
      : el(`<div class="q q-${q.type}${/not in list/i.test(q.l) ? " wide" : ""}"><label class="ql">${esc(q.l)}<span class="star">*</span></label></div>`);
    if (!isWarn) node.append(inputFor(q, d.form, readOnly));
    node.dataset.q = q.id; cur.els[q.id] = node;
    const m = q.l.match(/(\d+)\s*$/);
    const rowable = !["textarea", "matrix", "signature", "fileupload", "checkbox", "radio", "text"].includes(q.type) && !isWarn;
    if (m && rowable && m[1] !== rowNum) { row = el(`<div class="qrow"></div>`); rowNum = m[1]; section.append(row); }
    else if (!rowable) { row = null; rowNum = null; }
    (row && rowable ? row : section).append(node);
  }
  $app.append(form);

  if (!readOnly) {
    const actions = el(`<div class="formactions"><button class="btn secondary">Save draft</button><button class="btn">Submit</button></div>`);
    const [save, send] = actions.querySelectorAll("button");
    save.onclick = () => { flush(); location.hash = ""; };
    send.onclick = () => submitCurrent();
    $app.append(actions);
  }
  applyRules(); setStatus();
  window.scrollTo(0, 0);
}
function flush() { if (cur && cur.d.status === "draft") { clearTimeout(saveTimer); const latest = drafts.find((x) => x.id === cur.d.id); if (!latest || !latest.status || latest.status === "draft") saveDraft(cur.d); } }

function missingFields() {
  const miss = [];
  for (const q of cur.F.qs) {
    if (!cur.vis[q.id] || q.type === "head") continue;
    if (/not found/i.test(q.l)) { miss.push("Work Site - pick it from the suggestions list"); continue; }
    if (!cur.req[q.id]) continue;
    const s = asText(valOf(q.id)).trim();
    if (!s || (q.type === "fileupload" && s === "0")) miss.push(q.l);
  }
  return miss;
}
async function submitCurrent() {
  const miss = missingFields();
  if (miss.length) {
    alert("Please fill in:\n\n• " + miss.slice(0, 12).join("\n• ") + (miss.length > 12 ? `\n…and ${miss.length - 12} more` : ""));
    const first = cur.F.qs.find((q) => cur.vis[q.id] && (cur.req[q.id] || /not found/i.test(q.l)) && !asText(valOf(q.id)).trim());
    if (first && cur.els[first.id]) cur.els[first.id].scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  if (!confirm(`Submit this ${cur.F.title} now?`)) return;
  cur.d.visible = Object.keys(cur.vis).filter((k) => cur.vis[k]);
  cur.d.status = "queued"; cur.d.queuedMs = Date.now();
  saveDraft(cur.d);
  const d = cur.d; cur = null;
  location.hash = "";
  if (navigator.onLine) await sendOne(d);
  else alert("No signal. Your form is saved and will send automatically when you have signal.");
}

// ---------- sending to Jotform ----------
function buildFormData(d, photos) {
  const F = FORMS[d.form]; const fd = new FormData(); const visible = new Set(d.visible || []);
  const calcTargets = new Set(F.cond.filter((c) => c.type === "calculation").flatMap((c) => c.act.map((a) => a.resultField)));
  fd.append("formID", F.formId); fd.append("simple_spc", `${F.formId}-${F.formId}`); fd.append("submitSource", "lbtrack");
  for (const q of F.qs) {
    if (!q.n || (!visible.has(q.id) && !calcTargets.has(q.id))) continue;
    const v = d.data[q.id]; const n = q.n;
    if (q.type === "datetime") {
      if (!v) continue; const [y, m, dd] = v.split("-");
      for (const name of n) fd.append(name, name.includes("[day]") ? dd : name.includes("[month]") ? m : y);
    } else if (q.type === "fullname") {
      const o = v || {}; for (const name of n) fd.append(name, name.includes("[first]") ? o.first || "" : o.last || "");
    } else if (q.type === "checkbox") {
      (Array.isArray(v) ? v : []).forEach((x) => fd.append(n[0], x));
    } else if (q.type === "matrix") {
      const base = n[0].split("[")[0]; (Array.isArray(v) ? v : []).forEach((r, i) => { if ((r || []).some(Boolean)) q.cols.forEach((_, c) => fd.append(`${base}[${i}][]`, (r || [])[c] || "")); });
    } else if (q.type === "fileupload") {
      const field = `q${q.id}_${q.l.replace(/[^A-Za-z0-9 ]/g, "").replace(/ (\w)/g, (_, c) => c.toUpperCase()).replace(/^\w/, (c) => c.toLowerCase())}[]`;
      (photos || []).forEach((p) => fd.append(field, p.blob, p.name));
    } else if (v !== undefined && v !== null && v !== "") fd.append(n[0], String(v));
  }
  return fd;
}
let sending = new Set();
// Only one phone/browser may send a form: claim it in the database first (a transaction),
// so a form that's open on several devices is never sent twice.
async function claim(id) {
  try {
    return await runTransaction(db, async (tx) => {
      const ref = draftRef(id); const snap = await tx.get(ref);
      if (!snap.exists()) return null;
      const v = snap.data(); const now = Date.now();
      const stuck = v.status === "sending" && now - (v.claimMs || 0) > 3 * 60 * 1000;
      const retry = v.status === "error" && now - (v.errorMs || 0) > 60 * 1000;
      if (v.status !== "queued" && !stuck && !retry) return null;
      tx.update(ref, { status: "sending", claim: DEVICE, claimMs: now });
      return { ...v, id };
    });
  } catch (e) { console.warn("claim failed", e); return null; }
}
async function sendOne(d0) {
  if (sending.has(d0.id)) return; sending.add(d0.id);
  try {
    const d = await claim(d0.id);
    if (!d) return; // already sent, or another device is sending it
    const F = FORMS[d.form]; const photos = await photosGet(d.id);
    try {
      await fetch(`https://submit.jotform.com/submit/${F.formId}`, { method: "POST", body: buildFormData(d, photos), mode: "no-cors" });
      await setDoc(draftRef(d.id), { status: "sent", sentMs: Date.now(), updatedMs: Date.now() }, { merge: true });
    } catch (e) {
      console.warn("send failed", e);
      await setDoc(draftRef(d.id), { status: "error", error: String(e.message || e), errorMs: Date.now() }, { merge: true }).catch(() => {});
      setTimeout(processQueue, 65 * 1000);
    }
  } finally { sending.delete(d0.id); }
}
function prunePhotos() { // photos of forms sent more than 60 days ago are removed from the phone
  drafts.filter((d) => d.status === "sent" && d.sentMs && Date.now() - d.sentMs > 60 * 864e5).forEach((d) => photosSet(d.id, []));
}
function processQueue() {
  if (!navigator.onLine || !auth.currentUser) return;
  drafts.filter((d) => ["queued", "error", "sending"].includes(d.status) && !d.pending).forEach((d) => sendOne(d));
}
window.addEventListener("online", processQueue);


// ---------- shared copy of every sent form (All Submitted tab) ----------
const sharing = new Set();
async function photoForShare(blob) {
  const bmp = await createImageBitmap(blob); let max = 1100, q = 0.65, out = "";
  for (let i = 0; i < 4; i++) {
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height)); const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s); c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    out = c.toDataURL("image/jpeg", q); if (out.length < 700000) return out; max *= 0.75; q -= 0.1;
  }
  return out;
}
async function shareSent() {
  const u = auth.currentUser; if (!u || !navigator.onLine) return;
  for (const d of drafts.filter((x) => x.status === "sent" && !x.shared && !x.pending)) {
    if (sharing.has(d.id)) continue; sharing.add(d.id);
    try {
      const photos = await photosGet(d.id).catch(() => []); const small = [];
      for (const p of photos) { try { small.push(await photoForShare(p.blob)); } catch {} }
      const copy = JSON.parse(JSON.stringify({ id: d.id, form: d.form, data: d.data || {}, visible: d.visible || null, uid: u.uid, by: d.by || u.email,
        byName: u.displayName || "", sentMs: d.sentMs || d.updatedMs || Date.now(), createdMs: d.createdMs || null, photoCount: small.length }));
      await setDoc(doc(db, "submitted", d.id), copy);
      for (let i = 0; i < small.length; i++) await setDoc(doc(db, "submitted", d.id, "photos", String(i)), { src: small[i] });
      await setDoc(draftRef(d.id), { shared: true }, { merge: true });
    } catch (e) { console.warn("share failed", e); }
    finally { sharing.delete(d.id); }
  }
}
let allSub = null, allErr = "", allUnsub = null; const allFilter = { form: "all", q: "" };
function watchAll() {
  if (allUnsub) return;
  allUnsub = onSnapshot(query(collection(db, "submitted"), orderBy("sentMs", "desc"), limit(500)), (s) => {
    allSub = s.docs.map((x) => ({ id: x.id, ...x.data(), status: "sent" })); allErr = ""; if (view === "all") renderAllList();
  }, (e) => { allErr = e.message; if (view === "all") renderAllList(); });
}
function renderAll() {
  view = "all"; shell("all");
  const p = el(`<section class="panel"><h2><i class="fa-solid fa-folder-open"></i> All Submitted Forms</h2>
    <p class="hint">Every Field Log and Force Account Ticket sent by any LBCO foreman. Tap PDF to open one.</p>
    <div class="seg"><button data-f="all">All</button>${Object.keys(FORMS).map((k) => `<button data-f="${k}">${esc(FORMS[k].title)}s</button>`).join("")}</div>
    <div class="seg my">${Object.keys(FORMS).map((k) => `<button data-f="my-${k}"><i class="fa-solid fa-user"></i> My ${esc(FORMS[k].title)}s</button>`).join("")}</div>
    <input class="search" type="search" placeholder="Search site, date, foreman…" value="${esc(allFilter.q)}">
    <div class="alllist"></div></section>`);
  p.querySelectorAll(".seg button").forEach((b) => { b.classList.toggle("on", b.dataset.f === allFilter.form); b.onclick = () => { allFilter.form = b.dataset.f; p.querySelectorAll(".seg button").forEach((x) => x.classList.toggle("on", x === b)); renderAllList(); }; });
  p.querySelector(".search").oninput = (e) => { allFilter.q = e.target.value; renderAllList(); };
  $app.append(p); renderAllList();
}
function renderAllList() {
  const box = document.querySelector(".alllist"); if (!box) return; box.innerHTML = "";
  if (allErr) { box.append(el(`<p class="hint">Could not load submitted forms: ${esc(allErr)}</p>`)); return; }
  const mineOnly = allFilter.form.startsWith("my-"), fk = allFilter.form.replace(/^my-/, "");
  if (!allSub && !mineOnly) { box.append(el(`<p class="hint">Loading…</p>`)); return; }
  // "My" tabs come from this foreman's own sent forms, so they work offline and show his photos.
  const src = mineOnly ? drafts.filter((d) => d.status === "sent").map((d) => ({ ...d, byName: d.byName || auth.currentUser.displayName || "" })).sort((a, b) => (b.sentMs || 0) - (a.sentMs || 0)) : allSub;
  const q = allFilter.q.trim().toLowerCase();
  const list = src.filter((d) => FORMS[d.form] && (fk === "all" || d.form === fk))
    .filter((d) => !q || `${draftTitle(d)} ${d.byName || ""} ${FORMS[d.form].title}`.toLowerCase().includes(q));
  if (!list.length) { box.append(el(`<p class="hint">${q ? "Nothing matches." : mineOnly ? "You haven't sent any yet." : "No forms have been sent yet."}</p>`)); return; }
  let shown = 0;
  const add = (d) => {
    const row = el(`<div class="draft"><div class="dinfo"><span>${esc(draftTitle(d))}</span><small>${esc(FORMS[d.form].title)} · ${esc(d.byName || "")} · ${esc(fmtWhen(d.sentMs))}</small></div></div>`);
    const pdf = el(`<button class="btn small"><i class="fa-solid fa-file-pdf"></i> PDF</button>`); pdf.onclick = () => openPdf(d, pdf); row.append(pdf);
    if (isAdmin() && !mineOnly) {
      const del = el(`<button class="btn small danger" title="Remove from All Submitted"><i class="fa-solid fa-trash"></i></button>`);
      del.onclick = async () => { if (!confirm("Remove this form from All Submitted for everyone? It stays in Jotform and on the foreman's own list.")) return;
        for (let i = 0; i < (d.photoCount || 0); i++) deleteDoc(doc(db, "submitted", d.id, "photos", String(i))).catch(() => {});
        deleteDoc(doc(db, "submitted", d.id)).catch((e) => alert("Could not remove: " + e.message)); };
      row.append(del);
    }
    box.append(row);
  };
  const page = () => { list.slice(shown, shown + 30).forEach(add); shown = Math.min(list.length, shown + 30);
    if (shown < list.length) { const more = el(`<button class="btn secondary small">Show more (${list.length - shown})</button>`); more.onclick = () => { more.remove(); page(); }; box.append(more); } };
  box.append(el(`<p class="hint">${list.length} form${list.length === 1 ? "" : "s"}</p>`)); page();
}

// ---------- project line items (Line Items tab) ----------
let projects = null, projErr = "", projUnsub = null;
function watchProjects() {
  if (projUnsub) return;
  projUnsub = onSnapshot(query(collection(db, "projects"), orderBy("name")), (s) => {
    projects = s.docs.map((x) => ({ id: x.id, ...x.data() })); projErr = "";
    if (view === "items") renderItems(); else if ((view === "project" && !document.activeElement?.matches("input")) || (view === "projedit" && !document.querySelector(".pname"))) route();
  }, (e) => { projErr = e.message; if (view === "items") renderItems(); });
}
function renderItems() {
  view = "items"; shell("items");
  const p = el(`<section class="panel"><h2><i class="fa-solid fa-list-ol"></i> Project Line Items</h2><p class="hint">Line items and schedule documents for each project.</p></section>`);
  if (isAdmin()) { const a = el(`<button class="btn"><i class="fa-solid fa-plus"></i> Add project</button>`); a.onclick = () => (location.hash = "#items-edit/new"); p.append(a); }
  if (projErr) p.append(el(`<p class="hint">Could not load projects: ${esc(projErr)}</p>`));
  else if (!projects) p.append(el(`<p class="hint">Loading…</p>`));
  else if (!projects.length) p.append(el(`<p class="hint">No projects yet.</p>`));
  else projects.forEach((pr) => {
    const n = (pr.items || []).filter((i) => i.unit).length;
    const row = el(`<div class="draft"><div class="dinfo"><span>${esc(pr.name)}</span><small>${n} line item${n === 1 ? "" : "s"}${pr.pdfName ? " · PDF attached" : ""}</small></div></div>`);
    const o = el(`<button class="btn small">Open</button>`); o.onclick = () => (location.hash = `#items/${pr.id}`); row.append(o); p.append(row);
  });
  $app.append(p);
}
function renderProject(pid) {
  view = "project"; shell("items");
  const pr = (projects || []).find((x) => x.id === pid);
  const back = el(`<button class="btn secondary small"><i class="fa-solid fa-arrow-left"></i> All projects</button>`); back.onclick = () => (location.hash = "#items"); $app.append(back);
  if (!pr) { $app.append(el(`<div class="notice">${projects ? "Project not found." : "Loading…"}</div>`)); return; }
  const p = el(`<section class="panel"><h2>${esc(pr.name)}</h2></section>`);
  const bar = el(`<div class="toprow"></div>`);
  if (pr.pdfName) { const b = el(`<button class="btn small"><i class="fa-solid fa-file-pdf"></i> Open PDF</button>`); b.onclick = () => openProjectPdf(pr, b); bar.append(b); }
  if (isAdmin()) {
    const e = el(`<button class="btn secondary small"><i class="fa-solid fa-pen"></i> Edit</button>`); e.onclick = () => (location.hash = `#items-edit/${pr.id}`); bar.append(e);
    const del = el(`<button class="btn small danger"><i class="fa-solid fa-trash"></i> Delete</button>`);
    del.onclick = async () => { if (!confirm(`Delete ${pr.name} and its PDF for everyone?`)) return;
      for (let i = 0; i < (pr.pdfParts || 0); i++) deleteDoc(doc(db, "projects", pr.id, "files", "p" + i)).catch(() => {});
      deleteDoc(doc(db, "projects", pr.id)); location.hash = "#items"; };
    bar.append(del);
  }
  p.append(bar);
  const search = el(`<input class="search" type="search" placeholder="Search line items…">`); p.append(search);
  const wrap = el(`<div class="itemswrap"></div>`); p.append(wrap);
  const draw = () => {
    const q = search.value.trim().toLowerCase(); const items = pr.items || [];
    const rows = items.filter((it) => !q || `${it.no} ${it.desc}`.toLowerCase().includes(q) || !it.unit);
    const show = q ? rows.filter((it, i) => it.unit || rows.slice(i + 1).some((x) => x.unit && x.no.startsWith(it.no + "."))) : rows;
    wrap.innerHTML = show.length ? `<table class="items"><thead><tr><th>Item</th><th>Description</th><th>Unit</th><th class="num">Qty</th></tr></thead><tbody>${show.map((it) =>
      it.unit ? `<tr><td>${esc(it.no)}</td><td>${esc(it.desc)}</td><td>${esc(it.unit)}</td><td class="num">${esc(it.qty)}</td></tr>`
        : `<tr class="${/^[A-Z0-9]+$/.test(it.no) ? "hd" : "subhd"}"><td>${esc(it.no)}</td><td colspan="3">${esc(it.desc)}</td></tr>`).join("")}</tbody></table>`
      : `<p class="hint">${items.length ? "Nothing matches." : "No line items."}</p>`;
  };
  search.oninput = draw; draw();
  if (pr.updatedMs) p.append(el(`<p class="hint">Updated ${esc(fmtWhen(pr.updatedMs))}</p>`));
  $app.append(p);
}
const b64ToBlob = (b64, type) => { const s = atob(b64); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Blob([u], { type }); };
async function openProjectPdf(pr, btn) {
  const label = btn.innerHTML; btn.disabled = true; btn.textContent = "Opening…"; const win = window.open("", "_blank");
  try {
    const s = await getDocs(collection(db, "projects", pr.id, "files"));
    const parts = s.docs.filter((x) => /^p\d+$/.test(x.id)).sort((a, b) => a.id.slice(1) - b.id.slice(1)).slice(0, pr.pdfParts || 99).map((x) => x.data().b64);
    if (!parts.length) throw new Error(navigator.onLine ? "The PDF is missing." : "Open it once with signal and it will then work offline.");
    const url = URL.createObjectURL(b64ToBlob(parts.join(""), "application/pdf"));
    if (win) win.location = url; else { const a = document.createElement("a"); a.href = url; a.download = pr.pdfName || "line-items.pdf"; a.click(); }
  } catch (e) { if (win) win.close(); alert("Could not open the PDF: " + e.message); }
  finally { btn.disabled = false; btn.innerHTML = label; }
}
// Read the text lines of a PDF (pdf.js) so the line items can be filled in for the admin.
async function pdfLines(buf) {
  await loadScript("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js");
  const lib = window.pdfjsLib; lib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  const pdf = await lib.getDocument({ data: buf }).promise; const lines = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const tc = await (await pdf.getPage(n)).getTextContent(); const rows = [];
    for (const it of tc.items) { if (!it.str.trim()) continue; const y = it.transform[5], x = it.transform[4];
      let r = rows.find((r) => Math.abs(r.y - y) < 4.5); if (!r) rows.push(r = { y, parts: [] }); r.parts.push([x, it.str.trim(), x + (it.width || 0)]); }
    rows.sort((a, b) => b.y - a.y).forEach((r) => {
      let txt = "", end = -1e9; // a superscript right after a letter (M³) is joined without a space
      for (const [x, t, e] of r.parts.sort((a, b) => a[0] - b[0])) { txt += txt && !(/^[23]$/.test(t) && /[A-Za-z]$/.test(txt) && x - end < 1.5) ? " " + t : t; end = e; }
      lines.push(txt);
    });
  }
  return lines;
}
const UNITS = "L\\.S\\.|l\\.m\\.|tonne|Days?|Each|each|month|week|hrs|ea\\.|ea|m\\.|M2|m2|m²|M3|m3|m³|LS|lm|EA|VM|HR|hr|kg|ha|day|M|m|T|t|L";
const MULTI = "L\\.S\\.|l\\.m\\.|tonne|Days?|Each|each|month|week|hrs|ea\\.|ea|M2|m2|m²|M3|m3|m³|LS|lm|EA|VM|HR|hr|kg|ha|day";
const QTY = "[\\d,]+(?:\\.\\d+)?";
function itemsFromLines(lines) {
  const out = []; let letter = "", last = null, stop = false;
  const tail = (t) => { let m;
    if ((m = t.match(new RegExp(`^(.*?)\\s*(?:^|\\s)(${QTY})\\s+(${UNITS})$`)))) return { d: m[1], qty: m[2], unit: m[3] };
    if ((m = t.match(new RegExp(`^(.*?)\\s*(?:^|\\s)(${UNITS})\\s+(${QTY})$`)))) return { d: m[1], qty: m[3], unit: m[2] };
    if ((m = t.match(new RegExp(`^(.*?)\\s+(${MULTI})$`)))) return { d: m[1], qty: "", unit: m[2] };
    return null; };
  for (const raw of lines) {
    const line = raw.replace(/\s+/g, " ").trim(); let m;
    if (!line || /^page \d+ of \d+$/i.test(line) || /^item\s+description/i.test(line) || /^\*/.test(line)) continue;
    if (/^(glossary|abbreviation)\b/i.test(line)) { stop = true; continue; }
    if ((m = line.match(/^SCHEDULE\s+["“]?([A-Z]{1,2})["”]?\s*[-–]\s*(.+)$/i))) { stop = false; letter = m[1].toUpperCase(); out.push(last = { no: letter, desc: `Schedule ${letter} - ${m[2].trim()}`, unit: "", qty: "", head: 1 }); continue; }
    if (stop) continue;
    if ((m = line.match(/^Part\s+(\d+)\b\s*(.*)$/i))) { out.push(last = { no: letter ? `${letter}.${m[1]}` : `P${m[1]}`, desc: `Part ${m[1]}${m[2] ? " - " + m[2].trim() : ""}`, unit: "", qty: "", head: 1 }); continue; }
    if ((m = line.match(/^([A-Z]{1,2}\.\d+(?:\.\d+)*|\d+(?:\.\d+)*)\.?\s+(.+)$/)) && !/^\d{4}\b/.test(line)) {
      const t = tail(m[2]); out.push(last = t ? { no: m[1], desc: t.d, unit: t.unit, qty: t.qty } : { no: m[1], desc: m[2], unit: "", qty: "" }); continue;
    }
    if (/^[A-Z]{1,3}-\d+\b/.test(line) && letter) { out.push(last = { no: "", desc: line, unit: "", qty: "", head: 1 }); continue; }
    if (!last || last.head) continue;
    const t = tail(line); // wrapped description and/or the quantity + unit on their own line
    if (t) { if (t.d) last.desc += " " + t.d; if (!last.unit) { last.unit = t.unit; last.qty = t.qty; } }
    else last.desc += " " + line;
  }
  return out.map(({ head, ...i }) => i);
}
const itemsToText = (items) => items.map((i) => (i.unit ? [i.no, i.desc, i.unit, i.qty] : [i.no, i.desc]).join(" | ")).join("\n");
const textToItems = (t) => t.split("\n").map((l) => l.split("|").map((x) => x.trim())).filter((a) => a[0] || a[1]).map(([no, desc = "", unit = "", qty = ""]) => ({ no, desc, unit, qty }));
function renderProjectEdit(pid) {
  view = "projedit"; if (!isAdmin()) { location.hash = "#items"; return; }
  shell("items");
  const pr = pid === "new" ? null : (projects || []).find((x) => x.id === pid);
  if (pid !== "new" && !pr) { $app.append(el(`<div class="notice">${projects ? "Project not found." : "Loading…"}</div>`)); return; }
  let pdfB64 = null, pdfName = pr?.pdfName || "";
  const p = el(`<section class="panel lbform"><h2>${pr ? "Edit project" : "Add project"}</h2>
    <label class="ql">Project name</label><input class="pname" placeholder="e.g. UG-805 Pine Creek Sludge Forcemain" value="${esc(pr?.name || "")}">
    <label class="ql">Line items PDF</label><input class="pfile" type="file" accept="application/pdf"><p class="hint pinfo">${pdfName ? "Current: " + esc(pdfName) : "Optional. Picking a PDF fills in the line items below."}</p>
    <label class="ql">Line items - one per line: Item | Description | Unit | Qty (headings: Item | Title)</label>
    <textarea class="pitems" rows="16">${esc(itemsToText(pr?.items || []))}</textarea>
    <div class="toprow"><button class="btn save">Save project</button><button class="btn secondary cancel">Cancel</button></div></section>`);
  const info = p.querySelector(".pinfo"), ta = p.querySelector(".pitems");
  p.querySelector(".pfile").onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (f.size > 5 * 1024 * 1024) { info.textContent = "That PDF is over 5 MB - please use a smaller file."; e.target.value = ""; return; }
    const buf = await f.arrayBuffer(); pdfName = f.name;
    pdfB64 = btoa(Array.from(new Uint8Array(buf), (c) => String.fromCharCode(c)).join(""));
    if (!p.querySelector(".pname").value.trim()) p.querySelector(".pname").value = f.name.replace(/\.pdf$/i, "").replace(/^[0-9a-f]{6,}-/i, "").replace(/^([A-Za-z]{1,4})[ _-]?(\d{2,5})[ _-]+/, "$1-$2 ").replace(/_/g, " ").replace(/(\S)-(?=[A-Za-z])/g, "$1 ").trim();
    info.textContent = "Reading line items from the PDF…";
    try { const items = itemsFromLines(await pdfLines(buf.slice(0)));
      if (items.length) { ta.value = itemsToText(items); info.textContent = `${f.name} - found ${items.filter((i) => i.unit).length} line items. Check them below.`; }
      else info.textContent = `${f.name} - couldn't read line items from it; type them below or save the PDF only.`;
    } catch (err) { info.textContent = `${f.name} - couldn't read it automatically (${err.message}). Type the items below.`; }
  };
  p.querySelector(".cancel").onclick = () => (location.hash = pr ? `#items/${pr.id}` : "#items");
  p.querySelector(".save").onclick = async (ev) => {
    const name = p.querySelector(".pname").value.trim(); if (!name) return alert("Enter a project name.");
    const btn = ev.target; btn.disabled = true; btn.textContent = "Saving…";
    try {
      const id = pr?.id || newId(); const data = { name, items: textToItems(ta.value), updatedMs: Date.now(), by: auth.currentUser.email, pdfName: pdfName || "", pdfParts: pr?.pdfParts || 0 };
      if (pdfB64) {
        const CH = 700000; const parts = []; for (let i = 0; i < pdfB64.length; i += CH) parts.push(pdfB64.slice(i, i + CH));
        for (let i = 0; i < parts.length; i++) await setDoc(doc(db, "projects", id, "files", "p" + i), { b64: parts[i] });
        for (let i = parts.length; i < (pr?.pdfParts || 0); i++) await deleteDoc(doc(db, "projects", id, "files", "p" + i)).catch(() => {});
        data.pdfParts = parts.length;
      }
      await setDoc(doc(db, "projects", id), data);
      location.hash = `#items/${id}`;
    } catch (e) { alert("Could not save: " + e.message); btn.disabled = false; btn.textContent = "Save project"; }
  };
  $app.append(p);
}

// ---------- admin: edit dropdown lists ----------
function renderAdmin() {
  view = "admin";
  if (!isAdmin()) { location.hash = ""; return; }
  $app.innerHTML = header(`<p class="sub">Dropdown lists - one item per line. Changes reach every foreman's phone next time they have signal.</p>`);
  const back = el(`<button class="btn secondary small"><i class="fa-solid fa-arrow-left"></i> Back</button>`); back.onclick = () => (location.hash = ""); $app.append(back);
  for (const k of Object.keys(FORMS)) {
    const F = FORMS[k]; const used = {};
    for (const q of F.qs) { const i = q.list ?? q.olist; if (i !== undefined && !(i in used)) used[i] = q.l.replace(/\s*\d+$/, ""); }
    const p = el(`<section class="panel"><h2>${esc(F.title)}</h2></section>`);
    for (const [i, label] of Object.entries(used)) {
      const items = listFor(k, i);
      const box = el(`<details><summary>${esc(label)} <span class="count">${items.length}</span></summary><textarea rows="10">${esc(items.join("\n"))}</textarea><button class="btn small">Save ${esc(label)} list</button></details>`);
      box.querySelector("button").onclick = async () => {
        const list = box.querySelector("textarea").value.split("\n").map((s) => s.trim()).filter(Boolean);
        try { await setDoc(doc(db, "lists", k), { ["l" + i]: list }, { merge: true }); alert("Saved."); } catch (e) { alert("Could not save: " + e.message); }
      };
      p.append(box);
    }
    $app.append(p);
  }
}

// ---------- routing & start ----------
function route() {
  if (!auth.currentUser || !auth.currentUser.emailVerified) return;
  const h = location.hash.slice(1);
  if (h.startsWith("d/")) renderForm(h.slice(2));
  else if (h === "admin") renderAdmin();
  else if (h === "all" || h.startsWith("all/")) { if (h.startsWith("all/")) allFilter.form = h.slice(4); renderAll(); }
  else if (h === "items") renderItems();
  else if (h.startsWith("items/")) renderProject(h.slice(6));
  else if (h.startsWith("items-edit/")) renderProjectEdit(h.slice(11));
  else renderHome();
}
window.addEventListener("hashchange", () => { if (view === "form") flush(); route(); });
function start(user) { watchLists(); watchDrafts(); watchAll(); watchProjects(); route(); }
onAuthStateChanged(auth, (user) => {
  if (!user) { if (draftsUnsub) draftsUnsub(); listUnsubs.forEach((u) => u()); drafts = []; [allUnsub, projUnsub].forEach((f) => f && f()); allUnsub = projUnsub = null; allSub = projects = null; authMode = "signin"; renderAuth(); return; }
  if (!user.emailVerified) return renderVerify(user);
  start(user);
});

// Offline banner + keep LBTrack on the phone
function netBanner() {
  let b = document.getElementById("netbar");
  if (navigator.onLine) { if (b) b.remove(); setStatus(); return; }
  if (!b) document.body.prepend(el(`<div id="netbar" class="netbar"><i class="fa-solid fa-wifi"></i> No signal - working offline. Everything is saved on this phone.</div>`));
  setStatus();
}
window.addEventListener("offline", netBanner); window.addEventListener("online", netBanner); netBanner();
if ("serviceWorker" in navigator) window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
