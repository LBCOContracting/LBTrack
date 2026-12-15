// LBTrack - LBCO field tracking.
// Data is stored in this browser (localStorage). Swap the storage functions for a real backend later.
const $app = document.getElementById("app");
const store = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { alert("Could not save: " + e.message); } },
};
const sites = () => store.get("lbco.sites", []);
const submissions = () => store.get("lbtrack.submissions", []);
const el = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstChild; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const today = () => new Date().toISOString().slice(0, 10);

function header() {
  return `<div class="brand"><img src="lbco-logo.jpg" alt="LBCO Contracting Ltd."></div><h1>LBTrack</h1>`;
}

function home() {
  $app.innerHTML = header() + `
    <p class="sub">Use the buttons below to complete your field logs</p>`;
  MENU.top.forEach((i) => $app.append(btn(i)));
  const grid = el(`<div class="grid" style="grid-template-columns:1fr;max-width:420px;margin:18px auto 0"></div>`);
  MENU.columns.forEach((col) => {
    const p = el(`<section class="panel"><h2>${esc(col.title)}</h2></section>`);
    col.items.forEach((i) => p.append(btn(i)));
    grid.append(p);
  });
  $app.append(grid);
}

function btn(item) {
  if (item.heading) return el(`<h3 class="subhead">${esc(item.heading)}</h3>`);
  const b = el(`<button class="btn">${item.icon ? `<i class="fa-solid fa-${item.icon}"></i> ` : ""}${esc(item.label)}</button>`);
  b.onclick = () => { if (item.doc && window.DOC_URLS && window.DOC_URLS[item.doc]) { window.open(window.DOC_URLS[item.doc], "_blank", "noopener"); return; } if (item.url) { window.open(item.url, "_blank", "noopener"); return; } location.hash = `#form/${item.form}`; };
  return b;
}

function backRow() {
  const r = el(`<div class="row"><button class="btn secondary">← Home</button></div>`);
  r.firstChild.onclick = () => (location.hash = "");
  return r;
}

// Embed a Jotform form. Jotform's embed handler resizes the iframe to the form's height,
// so the page scrolls normally on desktop and phone (no scroll-inside-a-scroll).
function jotformFrame(jf, title) {
  const f = el(`<iframe id="JotFormIFrame-${jf}" title="${esc(title)}" src="https://form.jotform.com/${jf}" allow="geolocation; microphone; camera; fullscreen" scrolling="no" style="width:1px;min-width:100%;height:700px;border:none"></iframe>`);
  const go = () => window.jotformEmbedHandler && window.jotformEmbedHandler(`iframe[id='JotFormIFrame-${jf}']`, "https://form.jotform.com/");
  if (window.jotformEmbedHandler) setTimeout(go);
  else {
    const s = document.createElement("script");
    s.src = "https://cdn.jotfor.ms/s/umd/latest/for-form-embed-handler.js";
    s.onload = go;
    document.head.append(s);
  }
  return f;
}

function renderForm(id) {
  const def = FORMS[id];
  if (!def) return home();
  $app.innerHTML = header() + `<h2>${esc(def.title)}</h2>`;
  // If this form also exists in Jotform, show the Jotform form (embedded) instead of the local one.
  const jf = window.JOTFORM && window.JOTFORM[id];
  if (jf) {
    $app.append(backRow());
    if (!navigator.onLine) {
      $app.append(el(`<div class="notice"><b>No signal.</b> ${esc(def.title)} is a Jotform form and needs internet to open.
        It will load here as soon as you have signal again.</div>`));
      return;
    }
    $app.append(jotformFrame(jf, def.title));
    return;
  }
  const form = el(`<form></form>`);
  def.fields.forEach((f) => {
    const wrap = el(`<div class="field"></div>`);
    if (f.type === "checklist") {
      wrap.append(el(`<label>${esc(f.label)}</label>`));
      f.items.forEach((it, n) => wrap.append(el(
        `<label class="check"><input type="checkbox" name="${f.id}" value="${esc(it)}"> ${esc(it)}</label>`)));
    } else {
      wrap.append(el(`<label for="${f.id}">${esc(f.label)}</label>`));
      let input;
      if (f.type === "textarea") input = el(`<textarea id="${f.id}" name="${f.id}"></textarea>`);
      else if (f.type === "select") {
        const opts = f.source === "sites" ? sites().map((s) => s.name) : f.options;
        input = el(`<select id="${f.id}" name="${f.id}"><option value="">Select…</option>${opts.map((o) => `<option>${esc(o)}</option>`).join("")}</select>`);
      } else if (f.type === "yesno") {
        input = el(`<select id="${f.id}" name="${f.id}"><option value="">Select…</option><option>Yes</option><option>No</option></select>`);
      } else {
        const t = f.type === "signature" ? "text" : f.type;
        input = el(`<input id="${f.id}" name="${f.id}" type="${t}">`);
        if (f.auto === "today") input.value = today();
      }
      wrap.append(input);
    }
    form.append(wrap);
  });
  form.append(el(`<div class="row"><button class="btn" type="submit" style="width:auto">Submit</button></div>`));
  form.onsubmit = (e) => {
    e.preventDefault();
    const data = {};
    def.fields.forEach((f) => {
      if (f.type === "checklist") data[f.id] = [...form.querySelectorAll(`input[name="${f.id}"]:checked`)].map((c) => c.value).join("; ");
      else data[f.id] = form.elements[f.id].value;
    });
    const all = submissions();
    all.push({ form: id, title: def.title, submitted: new Date().toISOString(), data });
    store.set("lbtrack.submissions", all);
    $app.innerHTML = header() + `<div class="notice">${esc(def.title)} submitted. Thank you.</div>`;
    $app.append(backRow());
  };
  $app.append(form, backRow());
}

function exportCsv() {
  const rows = submissions();
  if (!rows.length) return alert("No submissions yet.");
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r.data)))];
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = [["form", "submitted", ...cols].map(q).join(",")]
    .concat(rows.map((r) => [r.title, r.submitted, ...cols.map((c) => r.data[c])].map(q).join(","))).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = `lbtrack-submissions-${today()}.csv`; a.click();
}

function route() {
  const [kind, id] = location.hash.slice(1).split("/");
  if (kind === "form") renderForm(id);
  else home();
  window.scrollTo(0, 0);
}
window.addEventListener("hashchange", route);

// Offline: show a banner, and reload the open form when signal comes back.
function netBanner() {
  let b = document.getElementById("netbar");
  if (navigator.onLine) { if (b) b.remove(); return; }
  if (!b) { b = el(`<div id="netbar" class="netbar"><i class="fa-solid fa-wifi"></i> No signal - working offline</div>`); document.body.prepend(b); }
}
window.addEventListener("offline", netBanner);
window.addEventListener("online", () => { netBanner(); if (location.hash.startsWith("#form/")) route(); });
netBanner();

// Keep LBTrack on the phone so it opens with no signal (and can be installed as an app).
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}
route();
