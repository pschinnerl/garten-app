import './style.css';
import { auth, db } from './firebase.js';
import { signInWithEmailAndPassword, onAuthStateChanged, signOut } from 'firebase/auth';
import { collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc, writeBatch } from 'firebase/firestore';

// ---------- Hilfsfunktionen ----------
const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const monatKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const slug = s => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
const STANDORT_ICON = { Beet: '🌱', Topf: '🪴', Zimmer: '🏠' };

let uid = null;
let plants = [];          // alle Pflanzen des Nutzers
let unsub = null;
const cfg = () => JSON.parse(localStorage.getItem('garten-cfg') || '{"lat":52.2276,"lon":11.0108,"ort":"Helmstedt"}');

// ---------- Anmeldung ----------
onAuthStateChanged(auth, user => {
  if (unsub) { unsub(); unsub = null; }
  if (!user) { uid = null; plants = []; return renderLogin(); }
  uid = user.uid;
  unsub = onSnapshot(collection(db, 'users', uid, 'plants'), snap => {
    plants = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
    route();
  }, err => { $app.innerHTML = `<main><div class="karte warn">Daten konnten nicht geladen werden: ${esc(err.message)}</div></main>`; });
});

function renderLogin(fehler = '') {
  $app.innerHTML = `<form class="login karte" id="lf"><h1>🌿 Mein Garten</h1>
    <p><input type="email" id="em" placeholder="E-Mail" autocomplete="username" required></p>
    <p><input type="password" id="pw" placeholder="Passwort" autocomplete="current-password" required></p>
    ${fehler ? `<p class="warn karte">${esc(fehler)}</p>` : ''}
    <button>Anmelden</button></form>`;
  document.getElementById('lf').onsubmit = async e => {
    e.preventDefault();
    try { await signInWithEmailAndPassword(auth, em.value.trim(), pw.value); }
    catch { renderLogin('Anmeldung fehlgeschlagen. Bitte E-Mail und Passwort prüfen.'); }
  };
}

// ---------- Wetter / Frost ----------
let wetter = null;
async function ladeWetter() {
  const c = cfg();
  try {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${c.lat}&longitude=${c.lon}&daily=temperature_2m_min&timezone=auto&forecast_days=5`;
    const j = await (await fetch(u)).json();
    wetter = j.daily.time.map((t, i) => ({ tag: t, min: j.daily.temperature_2m_min[i] }));
    localStorage.setItem('garten-wetter', JSON.stringify(wetter));
  } catch { wetter = JSON.parse(localStorage.getItem('garten-wetter') || 'null'); }
  if (location.hash === '' || location.hash === '#/') route();
}

// Frosthärte: Zahl in °C (z. B. -23) oder null, wenn unbekannt
function frostGefaehrdet(p, minTemp) {
  const h = p.care?.frosthaerte;
  if (typeof h !== 'number') return false;
  return minTemp < h;   // kälter als die Härte der Pflanze
}

// ---------- Routing ----------
window.addEventListener('hashchange', route);
function route() {
  if (!uid) return;
  const [, seite = '', arg] = location.hash.split('/');
  const r = { '': start, garten: garten, pflanze: () => pflanze(arg), kalender, suche, einstellungen, neu: () => formular(null) }[seite] || start;
  $app.innerHTML = tabs(seite) + '<main id="m"></main>';
  r();
  window.scrollTo(0, 0);
}
function tabs(s) {
  const t = [['', '🏡', 'Start'], ['garten', '🪴', 'Garten'], ['kalender', '📅', 'Kalender'], ['suche', '🔍', 'Suche'], ['einstellungen', '⚙️', 'Mehr']];
  return `<nav class="tabs">${t.map(([k, i, n]) => `<a href="#/${k}" class="${s === k || (k === 'garten' && s === 'pflanze') ? 'on' : ''}"><b>${i}</b>${n}</a>`).join('')}</nav>`;
}
const M = html => { document.getElementById('m').innerHTML = html; };

// ---------- Aufgaben ----------
function aufgabenFuerMonat(key, monat) {
  const out = [];
  for (const p of plants) for (const a of p.tasks || []) {
    if ((a.monate || []).includes(monat)) out.push({ p, a, fertig: !!(a.erledigt || {})[key] });
  }
  return out;
}
async function toggleAufgabe(pid, aid, key, wert) {
  const p = plants.find(x => x.id === pid); if (!p) return;
  const tasks = (p.tasks || []).map(a => a.id === aid ? { ...a, erledigt: { ...(a.erledigt || {}), [key]: wert } } : a);
  await updateDoc(doc(db, 'users', uid, 'plants', pid), { tasks });
}
function aufgabeHtml({ p, a, fertig }, key) {
  return `<label class="aufgabe ${fertig ? 'fertig' : ''}"><input type="checkbox" data-p="${p.id}" data-a="${esc(a.id)}" data-k="${key}" ${fertig ? 'checked' : ''}>
    <span><b>${esc(a.titel)}</b><br><a class="klein" href="#/pflanze/${p.id}">${esc(p.name)}</a></span></label>`;
}
function bindAufgaben(root = document) {
  root.querySelectorAll('.aufgabe input').forEach(i => i.onchange = () => toggleAufgabe(i.dataset.p, i.dataset.a, i.dataset.k, i.checked));
}

// ---------- Start ----------
function start() {
  const jetzt = new Date(), key = monatKey(jetzt), mon = jetzt.getMonth() + 1;
  const offen = aufgabenFuerMonat(key, mon).filter(x => !x.fertig);
  let frost = '';
  if (wetter) {
    const kalt = wetter.filter(w => w.min <= 3);
    const minAll = Math.min(...wetter.map(w => w.min));
    if (kalt.length) {
      const betr = plants.filter(p => (p.standort === 'Topf' || p.standort === 'Zimmer' || p.care?.frosthaerte != null) && frostGefaehrdet(p, minAll));
      frost = `<div class="karte warn"><h3>❄️ Frostgefahr: bis ${Math.round(minAll)} °C in den nächsten Tagen</h3>
        <p class="klein">${kalt.map(w => `${new Date(w.tag).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric' })}: ${Math.round(w.min)} °C`).join(' · ')}</p>
        ${betr.length ? `<p><b>${betr.length} Pflanzen brauchen Schutz:</b> ${betr.slice(0, 12).map(p => `<a href="#/pflanze/${p.id}">${esc(p.name)}</a>`).join(', ')}${betr.length > 12 ? ' …' : ''}</p>` : '<p class="klein">Für Frosthärte-Angaben fehlen teils Daten, bitte Pflegehinweise importieren.</p>'}</div>`;
    } else frost = `<div class="karte">☀️ Kein Frost in den nächsten Tagen (tiefste Temperatur ${Math.round(minAll)} °C in ${esc(cfg().ort)}).</div>`;
  } else frost = '<div class="karte klein">Wetterdaten werden geladen …</div>';
  M(`<h1>🏡 ${MONATE[jetzt.getMonth()]}</h1>${frost}
    <h2>Aufgaben diesen Monat <span class="badge">${offen.length}</span></h2>
    <div class="karte">${offen.length ? offen.slice(0, 25).map(x => aufgabeHtml(x, key)).join('') : '<div class="leer">Alles erledigt 🎉</div>'}${offen.length > 25 ? `<p class="klein">… und ${offen.length - 25} weitere im <a href="#/kalender">Kalender</a></p>` : ''}</div>
    <h2>Dein Garten</h2><div class="karte">${plants.length} Pflanzenarten, ${plants.reduce((s, p) => s + (p.count || 1), 0)} Stück${plants.length ? '' : ' – noch leer. Unter „Mehr“ kannst du deine Pflanzen importieren.'}</div>`);
  bindAufgaben();
}

// ---------- Garten ----------
let filter = { liste: 'Alle', q: '' };
function garten() {
  const listen = ['Alle', ...new Set(plants.map(p => p.liste).filter(Boolean))];
  M(`<h1>🪴 Mein Garten</h1>
    <input type="search" id="q" placeholder="Garten durchsuchen" value="${esc(filter.q)}">
    <div class="chips">${listen.map(l => `<button data-l="${esc(l)}" class="${filter.liste === l ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
    <div class="liste" id="lst"></div><a class="btn fab" href="#/neu">＋ Pflanze</a>`);
  const zeig = () => {
    const q = norm(filter.q);
    const l = plants.filter(p => (filter.liste === 'Alle' || p.liste === filter.liste) && (!q || norm(p.name + ' ' + p.latin + ' ' + (p.notiz || '')).includes(q)));
    document.getElementById('lst').innerHTML = l.map(zeile).join('') || '<div class="leer">Keine Pflanzen gefunden.</div>';
  };
  zeig();
  document.getElementById('q').oninput = e => { filter.q = e.target.value; zeig(); };
  document.querySelectorAll('.chips button').forEach(b => b.onclick = () => { filter.liste = b.dataset.l; garten(); });
}
function zeile(p) {
  const f = p.fotos?.[0];
  return `<a class="zeile" href="#/pflanze/${p.id}">${f ? `<img class="thumb" src="${f}" alt="">` : `<div class="thumb">${STANDORT_ICON[p.standort] || '🌿'}</div>`}
    <div><div class="n">${esc(p.name)}${p.count > 1 ? `<span class="badge">${p.count}×</span>` : ''}${p.notiz ? '<span class="badge gelb">Notiz</span>' : ''}</div><div class="l">${esc(p.latin)}</div><div class="klein">${esc(p.liste || '')}</div></div></a>`;
}

// ---------- Pflanze ----------
function pflanze(id) {
  const p = plants.find(x => x.id === id);
  if (!p) return M('<div class="leer">Pflanze nicht gefunden. <a href="#/garten">Zurück</a></div>');
  const c = p.care || {};
  const feld = (t, v) => v ? `<div><small>${t}</small>${esc(v)}</div>` : '';
  const key = monatKey();
  M(`<p><a href="#/garten">← Garten</a></p>
    <h1>${esc(p.name)}</h1><div class="klein"><i>${esc(p.latin)}</i> · ${p.count || 1} Stück · ${esc(p.liste || 'ohne Liste')} · ${STANDORT_ICON[p.standort] || ''} ${esc(p.standort || '')}${p.standortAbgeleitet ? ' (aus Liste abgeleitet)' : ''}</div>
    ${p.fotos?.length ? `<div class="fotos karte">${p.fotos.map(f => `<img src="${f}" alt="">`).join('')}</div>` : ''}
    <h2>Pflege auf einen Blick</h2>
    ${Object.keys(c).length ? `<div class="pflege">${feld('☀️ Licht', c.licht)}${feld('💧 Wasser', c.wasser)}${feld('✂️ Schnitt', c.schnitt)}${feld('🌿 Düngung', c.duengung)}${feld('❄️ Frosthärte', typeof c.frosthaerte === 'number' ? `bis ${c.frosthaerte} °C` : '')}${feld('🏠 Überwinterung', c.ueberwinterung)}</div>
    ${c.besonderheiten ? `<div class="karte">${esc(c.besonderheiten)}</div>` : ''}
    ${c.giftig ? `<div class="karte warn">☠️ ${esc(c.giftig)}</div>` : ''}
    <p class="klein">${esc(c.quelle || 'Quelle nicht angegeben')}${c.quelleUrl ? ` · <a href="${esc(c.quelleUrl)}" target="_blank" rel="noopener">Quelle</a>` : ''}${c.ki ? ' · KI-erstellt, bitte prüfen' : ''}${c.frostPruefung ? `<br>Frosthärte: ${esc(c.frostPruefung)}` : ''}</p>` : '<div class="karte leer">Noch keine Pflegehinweise. Sie werden über „Mehr → Pflegehinweise importieren“ ergänzt.</div>'}
    <h2>Aufgaben</h2><div class="karte">${(p.tasks || []).length ? p.tasks.map(a => `<div class="aufgabe ${(a.erledigt || {})[key] ? 'fertig' : ''}"><span><b>${esc(a.titel)}</b><br><span class="klein">${(a.monate || []).map(m => MONATE[m - 1].slice(0, 3)).join(', ') || 'jederzeit'}</span></span></div>`).join('') : '<div class="leer">Keine Aufgaben hinterlegt.</div>'}</div>
    ${p.notiz ? `<h2>Notizen</h2><div class="karte" style="white-space:pre-wrap">${esc(p.notiz)}</div>` : ''}
    <div class="reihe" style="margin-top:14px"><a class="btn sek" href="#/neu/${p.id}" id="bearb">Bearbeiten</a><label class="btn sek">📷 Foto<input type="file" accept="image/*" id="foto" hidden></label></div>`);
  document.getElementById('bearb').onclick = e => { e.preventDefault(); formular(p); };
  document.getElementById('foto').onchange = async e => { const f = e.target.files[0]; if (f) await fotoHinzu(p, f); };
}
async function verkleinern(file, max = 900) {
  const bmp = await createImageBitmap(file);
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const cv = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * s), height: Math.round(bmp.height * s) });
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  return cv.toDataURL('image/jpeg', 0.72);
}
async function fotoHinzu(p, file) {
  const fotos = [...(p.fotos || [])];
  if (fotos.length >= 5) return alert('Maximal 5 Fotos je Pflanze.');
  fotos.push(await verkleinern(file));
  await updateDoc(doc(db, 'users', uid, 'plants', p.id), { fotos });
}

// ---------- Formular ----------
function formular(p) {
  const x = p || { name: '', latin: '', count: 1, liste: '', standort: 'Beet', notiz: '' };
  const listen = [...new Set(plants.map(q => q.liste).filter(Boolean))];
  $app.innerHTML = tabs('garten') + '<main id="m"></main>';
  M(`<p><a href="${p ? '#/pflanze/' + p.id : '#/garten'}">← Abbrechen</a></p><h1>${p ? 'Pflanze bearbeiten' : 'Neue Pflanze'}</h1>
  <form id="f" class="grid">
    <label>Name<input type="text" id="n" value="${esc(x.name)}" required></label>
    <label>Lateinischer Name<input type="text" id="l" value="${esc(x.latin)}"></label>
    <div class="reihe"><label>Anzahl<input type="number" id="c" min="1" value="${x.count || 1}"></label>
    <label>Standort<select id="s">${['Beet', 'Topf', 'Zimmer'].map(o => `<option ${o === x.standort ? 'selected' : ''}>${o}</option>`).join('')}</select></label></div>
    <label>Liste<input type="text" id="li" list="ll" value="${esc(x.liste)}"><datalist id="ll">${listen.map(l => `<option value="${esc(l)}">`).join('')}</datalist></label>
    <label>Notiz<textarea id="no">${esc(x.notiz)}</textarea></label>
    <div class="reihe"><button>Speichern</button>${p ? '<button type="button" class="rot" id="del">Löschen</button>' : ''}</div></form>`);
  document.getElementById('f').onsubmit = async e => {
    e.preventDefault();
    const data = { name: n.value.trim(), latin: l.value.trim(), count: +c.value || 1, standort: s.value, liste: li.value.trim(), notiz: no.value.trim() };
    const id = p ? p.id : slug(data.latin || data.name) + '-' + Date.now().toString(36);
    await setDoc(doc(db, 'users', uid, 'plants', id), data, { merge: true });
    location.hash = '#/pflanze/' + id;
  };
  if (p) document.getElementById('del').onclick = async () => { if (confirm(`„${p.name}“ wirklich löschen?`)) { await deleteDoc(doc(db, 'users', uid, 'plants', p.id)); location.hash = '#/garten'; } };
}

// ---------- Kalender ----------
let kalMonat = new Date().getMonth() + 1;
function kalender() {
  const jahr = new Date().getFullYear();
  const key = `${jahr}-${String(kalMonat).padStart(2, '0')}`;
  const a = aufgabenFuerMonat(key, kalMonat);
  const gruppen = {};
  a.forEach(x => (gruppen[x.a.titel] ||= []).push(x));
  M(`<h1>📅 Kalender</h1><div class="chips">${MONATE.map((m, i) => `<button data-m="${i + 1}" class="${kalMonat === i + 1 ? 'on' : ''}">${m.slice(0, 3)}</button>`).join('')}</div>
   <h2>${MONATE[kalMonat - 1]} ${jahr} <span class="badge">${a.filter(x => !x.fertig).length} offen</span></h2>
   ${a.length ? `<div class="karte">${a.sort((u, v) => u.fertig - v.fertig || u.p.name.localeCompare(v.p.name, 'de')).map(x => aufgabeHtml(x, key)).join('')}</div>` : '<div class="karte leer">Keine Aufgaben in diesem Monat.</div>'}`);
  document.querySelectorAll('.chips button').forEach(b => b.onclick = () => { kalMonat = +b.dataset.m; kalender(); });
  bindAufgaben();
}

// ---------- Suche ----------
function suche() {
  M(`<h1>🔍 Suche & Filter</h1><input type="search" id="q" placeholder="Name, lateinischer Name oder Notiz">
  <div class="reihe" style="margin-top:8px"><select id="fs"><option value="">Standort: alle</option><option>Beet</option><option>Topf</option><option>Zimmer</option></select>
  <select id="ff"><option value="">Frosthärte: alle</option><option value="empf">empfindlich (nur bis -10 °C)</option><option value="hart">winterhart (unter -15 °C)</option><option value="unb">unbekannt</option></select>
  <select id="fn"><option value="">Notiz: egal</option><option value="1">mit Notiz</option></select></div><div class="liste" id="r"></div>`);
  const zeig = () => {
    const q = norm(document.getElementById('q').value), s = fs.value, f = ff.value, nn = fn.value;
    const res = plants.filter(p => (!q || norm(p.name + ' ' + p.latin + ' ' + (p.notiz || '')).includes(q)) && (!s || p.standort === s) && (!nn || p.notiz) &&
      (!f || (f === 'unb' ? typeof p.care?.frosthaerte !== 'number' : f === 'empf' ? p.care?.frosthaerte > -10 : p.care?.frosthaerte < -15)));
    document.getElementById('r').innerHTML = `<p class="klein">${res.length} Treffer</p>` + res.map(zeile).join('');
  };
  ['q', 'fs', 'ff', 'fn'].forEach(i => document.getElementById(i).oninput = zeig); zeig();
}

// ---------- Einstellungen / Import ----------
function einstellungen() {
  const c = cfg();
  M(`<h1>⚙️ Mehr</h1>
  <div class="karte"><h3>Standort für Frostwarnung</h3><div class="reihe"><input type="text" id="ort" value="${esc(c.ort)}" style="max-width:200px"><input type="number" step="0.0001" id="lat" value="${c.lat}" style="max-width:120px"><input type="number" step="0.0001" id="lon" value="${c.lon}" style="max-width:120px"><button id="sv">Speichern</button></div></div>
  <div class="karte"><h3>Pflanzen importieren</h3><p class="klein">JSON-Datei mit deinen Pflanzen (aus der Gardify-Übernahme). Vorhandene Pflanzen mit gleichem Namen werden aktualisiert.</p><input type="file" accept=".json" id="imp1"></div>
  <div class="karte"><h3>Pflegehinweise importieren</h3><p class="klein">JSON-Datei mit Pflegehinweisen und Aufgaben je lateinischem Namen.</p><input type="file" accept=".json" id="imp2"></div>
  <div class="karte"><h3>Datensicherung</h3><button class="sek" id="exp">Alle Daten als Datei speichern</button></div>
  <div class="karte"><button class="sek" id="out">Abmelden</button></div><p class="klein" id="msg"></p>`);
  document.getElementById('sv').onclick = () => { localStorage.setItem('garten-cfg', JSON.stringify({ ort: ort.value, lat: +lat.value, lon: +lon.value })); ladeWetter(); msg.textContent = 'Gespeichert.'; };
  document.getElementById('out').onclick = () => signOut(auth);
  document.getElementById('exp').onclick = () => {
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(plants, null, 1)], { type: 'application/json' })), download: `garten-sicherung-${new Date().toISOString().slice(0, 10)}.json` }); a.click();
  };
  document.getElementById('imp1').onchange = e => importDatei(e, 'pflanzen');
  document.getElementById('imp2').onchange = e => importDatei(e, 'pflege');
}
async function importDatei(e, art) {
  const f = e.target.files[0]; if (!f) return;
  const msg = document.getElementById('msg');
  try {
    const daten = JSON.parse(await f.text());
    if (!Array.isArray(daten)) throw new Error('Erwartet wird eine Liste.');
    let n = 0, batch = writeBatch(db), cnt = 0;
    for (const d of daten) {
      let p;
      if (art === 'pflanzen') {
        const id = d.id || slug(d.latin || d.name);
        p = [id, { name: d.name, latin: d.latin || '', count: d.count || 1, liste: d.liste || '', standort: d.standort || 'Beet', ...(d.standortAbgeleitet ? { standortAbgeleitet: true } : {}), ...(d.notiz ? { notiz: d.notiz } : {}) }];
      } else {
        const t = plants.filter(x => norm(x.latin) === norm(d.latin) || (d.name && norm(x.name) === norm(d.name)));
        if (!t.length) continue;
        for (const x of t) {
          const alt = new Map((x.tasks || []).map(a => [a.id, a]));
          const tasks = (d.tasks || []).map((a, i) => ({ id: a.id || 't' + i, titel: a.titel, monate: a.monate || [], erledigt: alt.get(a.id || 't' + i)?.erledigt || {} }));
          batch.set(doc(db, 'users', uid, 'plants', x.id), { care: d.care || {}, tasks }, { merge: true }); n++; cnt++;
          if (cnt >= 400) { await batch.commit(); batch = writeBatch(db); cnt = 0; }
        }
        continue;
      }
      batch.set(doc(db, 'users', uid, 'plants', p[0]), p[1], { merge: true }); n++; cnt++;
      if (cnt >= 400) { await batch.commit(); batch = writeBatch(db); cnt = 0; }
    }
    await batch.commit();
    msg.textContent = `${n} Einträge importiert.`;
  } catch (err) { msg.textContent = 'Import fehlgeschlagen: ' + err.message; }
  e.target.value = '';
}

// ---------- Start ----------
ladeWetter();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
