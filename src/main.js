import './style.css';
import { auth, db } from './firebase.js';
import { signInWithEmailAndPassword, onAuthStateChanged, signOut } from 'firebase/auth';
import { fotoSeite, fotoEinstellungenHtml, fotoEinstellungenBinden } from './foto.js';
import { collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc, writeBatch, getDocs } from 'firebase/firestore';

// ---------- Hilfsfunktionen ----------
const $app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const monatKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
// Löschschutz: Beim Löschen merkt sich die App Name(n) und ID der Pflanze. Importe legen sie dann nicht wieder an.
const sperrNamen = q => [q.name, ...(q.fruehereNamen || [])].map(norm).filter(Boolean);
const istGesperrt = (g, x) => g.some(t => (x.id && t.id === x.id) || (t.namen || []).includes(norm(x.name)));
const merke = (b, q) => b.set(doc(db, 'users', uid, 'geloescht', q.id), { name: q.name, latin: q.latin || '', namen: sperrNamen(q), datum: new Date().toISOString() });
// Eine Pflanze bewusst (wieder) anlegen oder wiederherstellen hebt die Sperre für diese ID und diese Namen auf.
async function entsperre(b, q) {
  const namen = new Set(sperrNamen(q));
  for (const t of geloescht) if (t.id === q.id || (t.namen || []).some(n => namen.has(n))) b.delete(doc(db, 'users', uid, 'geloescht', t.id));
}
const slug = s => norm(s).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
const STANDORT_ICON = { Beet: '🌱', Topf: '🪴', Zimmer: '🏠' };

let uid = null;
let plants = [];          // alle Pflanzen des Nutzers
let unsub = null, unsubR = null, unsubG = null;
let geloescht = [];       // Löschschutz: Merkliste gelöschter Pflanzen (users/{uid}/geloescht), gilt auf allen Geräten
let rasen = null;        // Rasendaten (Düngeplan, Bodenanalyse)
const cfg = () => JSON.parse(localStorage.getItem('garten-cfg') || '{"lat":52.2276,"lon":11.0108,"ort":"Helmstedt"}');

// ---------- Anmeldung ----------
onAuthStateChanged(auth, user => {
  if (unsub) { unsub(); unsub = null; }
  if (unsubR) { unsubR(); unsubR = null; }
  if (unsubG) { unsubG(); unsubG = null; }
  if (!user) { uid = null; plants = []; rasen = null; geloescht = []; return renderLogin(); }
  uid = user.uid;
  unsub = onSnapshot(collection(db, 'users', uid, 'plants'), snap => {
    plants = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
    datenGeaendert();
  }, err => { $app.innerHTML = `<main><div class="karte warn">Daten konnten nicht geladen werden: ${esc(err.message)}</div></main>`; });
  unsubG = onSnapshot(collection(db, 'users', uid, 'geloescht'), snap => {
    geloescht = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (location.hash.startsWith('#/einstellungen')) datenGeaendert();
  });
  unsubR = onSnapshot(doc(db, 'users', uid, 'rasen', 'daten'), snap => {
    rasen = snap.exists() ? snap.data() : null;
    datenGeaendert();
  });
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
window.addEventListener('hashchange', () => route());
// Daten haben sich geändert: Seite neu zeichnen, aber Scrollposition behalten und nicht mitten in eine Eingabe hinein.
const tippt = () => { const a = document.activeElement; return !!(a && a.closest?.('#m') && ['INPUT', 'TEXTAREA', 'SELECT'].includes(a.tagName) && a.type !== 'checkbox'); };
let ausstehend = false;
function datenGeaendert() { if (tippt()) { ausstehend = true; return; } route(true); }
document.addEventListener('focusout', () => { if (ausstehend) setTimeout(() => { if (!tippt()) { ausstehend = false; route(true); } }, 200); });
function route(behalten = false) {
  if (!uid) return;
  ausstehend = false;
  const y = window.scrollY;
  const [, seite = '', arg] = location.hash.split('/');
  const r = { '': start, garten: garten, rasen: rasenSeite, pflanze: () => pflanze(arg), kalender, suche: garten, einstellungen, neu: () => formular(null), foto: () => fotoSeite({ M, esc, norm, slug, db, getUid: () => uid, getPlants: () => plants, verkleinern }) }[seite] || start;
  $app.innerHTML = tabs(seite) + '<main id="m"></main>';
  r();
  window.scrollTo(0, behalten ? y : 0);
}
function tabs(s) {
  const t = [['', '🏡', 'Start'], ['garten', '🪴', 'Garten'], ['kalender', '📅', 'Kalender'], ['rasen', '🌾', 'Rasen'], ['einstellungen', '⚙️', 'Mehr']];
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
function aufgabeHtml({ p, a, fertig }, key, ohneTitel = false) {
  return `<label class="aufgabe ${fertig ? 'fertig' : ''}"><input type="checkbox" data-p="${p.id}" data-a="${esc(a.id)}" data-k="${key}" ${fertig ? 'checked' : ''}>
    <span>${ohneTitel ? `<a href="#/pflanze/${p.id}">${esc(p.name)}</a>` : `<b>${esc(a.titel)}</b><br><a class="klein" href="#/pflanze/${p.id}">${esc(p.name)}</a>`}</span></label>`;
}
// Gleiche Aufgaben mehrerer Pflanzen zusammenfassen: Titel einmal, darunter die Pflanzen.
function aufgabenGruppiert(items, key) {
  const g = new Map();
  items.forEach(x => { const t = x.a.titel; if (!g.has(t)) g.set(t, []); g.get(t).push(x); });
  return [...g].map(([t, l]) => l.length < 2 ? aufgabeHtml(l[0], key)
    : `<div class="gruppe"><b>${esc(t)}</b><span class="badge">${l.length}</span>${l.map(x => aufgabeHtml(x, key, true)).join('')}</div>`).join('');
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
    ${rasenStartKarte(key, mon)}
    <h2>Aufgaben diesen Monat <span class="badge">${offen.length}</span></h2>
    <div class="karte">${offen.length ? aufgabenGruppiert(offen.slice(0, 40), key) : '<div class="leer">Alles erledigt 🎉</div>'}${offen.length > 40 ? `<p class="klein">… und ${offen.length - 40} weitere im <a href="#/kalender">Kalender</a></p>` : ''}</div>
    <h2>Dein Garten</h2><div class="karte">${plants.length} Pflanzenarten, ${plants.reduce((s, p) => s + (p.count || 1), 0)} Stück${plants.length ? '' : ' – noch leer. Unter „Mehr“ kannst du deine Pflanzen importieren.'}</div>`);
  bindAufgaben();
}

// ---------- Garten (mit Suche und Filtern) ----------
let filter = { liste: 'Alle', q: '', s: '', f: '', n: '' };
function garten() {
  const listen = ['Alle', ...new Set(plants.map(p => p.liste).filter(Boolean))];
  const aktiv = !!(filter.s || filter.f || filter.n);
  const opt = (w, t) => `<option value="${w}" ${filter.s === w || filter.f === w || filter.n === w ? 'selected' : ''}>${t}</option>`;
  M(`<h1>🪴 Mein Garten</h1>
    <input type="search" id="q" placeholder="Name, lateinischer Name, Notiz oder Horstmann" value="${esc(filter.q)}">
    <div class="chips">${listen.map(l => `<button data-l="${esc(l)}" class="${filter.liste === l ? 'on' : ''}">${esc(l)}</button>`).join('')}</div>
    <details class="filter" ${aktiv ? 'open' : ''}><summary>Weitere Filter${aktiv ? ' (aktiv)' : ''}</summary>
      <div class="reihe" style="margin-top:8px"><select id="fs"><option value="">Standort: alle</option>${['Beet', 'Topf', 'Zimmer'].map(x => opt(x, x)).join('')}</select>
      <select id="ff"><option value="">Frosthärte: alle</option>${opt('empf', 'empfindlich (nur bis -10 °C)')}${opt('hart', 'winterhart (unter -15 °C)')}${opt('unb', 'unbekannt')}</select>
      <select id="fn"><option value="">Notiz: egal</option>${opt('1', 'mit Notiz')}</select></div></details>
    <p class="klein" id="anz"></p><div class="liste" id="lst"></div><a class="btn fab" href="#/neu">＋ Pflanze</a><a class="btn fab fab2" href="#/foto">📷 Foto</a>`);
  const zeig = () => {
    const q = norm(filter.q), { s: st, f, n } = filter;
    const l = plants.filter(p => (filter.liste === 'Alle' || p.liste === filter.liste) && (!q || norm(p.name + ' ' + p.latin + ' ' + (p.notiz || '') + (p.horstmann?.url ? ' Horstmann' : '')).includes(q)) && (!st || p.standort === st) && (!n || p.notiz) &&
      (!f || (f === 'unb' ? typeof p.care?.frosthaerte !== 'number' : f === 'empf' ? p.care?.frosthaerte > -10 : p.care?.frosthaerte < -15)));
    document.getElementById('anz').textContent = `${l.length} von ${plants.length} Pflanzen`;
    document.getElementById('lst').innerHTML = l.map(zeile).join('') || '<div class="leer">Keine Pflanzen gefunden.</div>';
  };
  zeig();
  document.getElementById('q').oninput = e => { filter.q = e.target.value; zeig(); };
  document.getElementById('fs').onchange = e => { filter.s = e.target.value; zeig(); };
  document.getElementById('ff').onchange = e => { filter.f = e.target.value; zeig(); };
  document.getElementById('fn').onchange = e => { filter.n = e.target.value; zeig(); };
  document.querySelectorAll('.chips button').forEach(b => b.onclick = () => { filter.liste = b.dataset.l; garten(); });
}
function zeile(p) {
  const f = p.fotos?.[0] || p.beispielbild?.data;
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
    ${p.fotos?.length ? `<div class="fotos karte">${p.fotos.map(f => `<img src="${f}" alt="">`).join('')}</div>` : beispielHtml(p)}
    <h2>Pflege auf einen Blick</h2>
    ${Object.keys(c).length ? `<div class="pflege">${feld('☀️ Licht', c.licht)}${feld('💧 Wasser', c.wasser)}${feld('✂️ Schnitt', c.schnitt)}${feld('🌿 Düngung', c.duengung)}${feld('❄️ Frosthärte', typeof c.frosthaerte === 'number' ? `bis ${c.frosthaerte} °C` : '')}${feld('🏠 Überwinterung', c.ueberwinterung)}</div>
    ${c.besonderheiten ? `<div class="karte">${esc(c.besonderheiten)}</div>` : ''}
    ${c.giftig ? `<div class="karte warn">☠️ ${esc(c.giftig)}</div>` : ''}
    <p class="klein">${esc(c.quelle || 'Quelle nicht angegeben')}${c.quelleUrl ? ` · <a href="${esc(c.quelleUrl)}" target="_blank" rel="noopener">Quelle</a>` : ''}${c.ki ? ' · KI-erstellt, bitte prüfen' : ''}${c.frostPruefung ? `<br>Frosthärte: ${esc(c.frostPruefung)}` : ''}</p>${(c.quellen || []).length ? `<p class="klein"><b>Deutsche Quellen:</b><br>${c.quellen.map(q => `<a href="${esc(q.url)}" target="_blank" rel="noopener">${esc(q.titel)}</a> (belegt: ${esc(q.belegt)})`).join('<br>')}</p>` : ''}` : '<div class="karte leer">Noch keine Pflegehinweise. Sie werden über „Mehr → Pflegehinweise importieren“ ergänzt.</div>'}
    ${infoHtml(c)}
    ${p.horstmann?.url ? `<p><a class="btn sek" href="${esc(p.horstmann.url)}" target="_blank" rel="noopener">Bei Horstmann ansehen ↗</a>${p.horstmann.aehnlich ? ' <span class="klein">ähnliche Sorte/Art, nicht exakt dieselbe</span>' : ''}</p>` : ''}
    ${vermehrungHtml(c)}
    <h2>Aufgaben</h2><div class="karte">${(p.tasks || []).length ? p.tasks.map(a => `<div class="aufgabe ${(a.erledigt || {})[key] ? 'fertig' : ''}"><span><b>${esc(a.titel)}</b><br><span class="klein">${(a.monate || []).map(m => MONATE[m - 1].slice(0, 3)).join(', ') || 'jederzeit'}</span></span></div>`).join('') : '<div class="leer">Keine Aufgaben hinterlegt.</div>'}</div>
    ${p.pflanzdatum ? `<h2>Gekauft / gepflanzt</h2><div class="karte"><b>${datDe(p.pflanzdatum)}</b></div>` : ''}
    ${p.notiz ? `<h2>Notizen</h2><div class="karte" style="white-space:pre-wrap">${esc(p.notiz)}</div>` : ''}
    <div class="reihe" style="margin-top:14px"><a class="btn sek" href="#/neu/${p.id}" id="bearb">Bearbeiten</a><a class="btn sek" id="claude" target="_blank" rel="noopener" href="${claudeLink(p)}">💬 Mit Claude besprechen</a><label class="btn sek">📷 Foto<input type="file" accept="image/*" id="foto" hidden></label></div>`);
  document.getElementById('bearb').onclick = e => { e.preventDefault(); formular(p); };
  document.getElementById('foto').onchange = async e => { const f = e.target.files[0]; if (f) await fotoHinzu(p, f); };
}
// Link zu Claude mit vorbelegter Frage zur Pflanze (Der Text steht in der Adresse: Er geht schon beim Öffnen an claude.ai und bleibt im Browserverlauf).
const kurz = (t, n) => { t = String(t); return t.length > n ? t.slice(0, n) + ' …' : t; };
function claudeLink(p) {
  const c = p.care || {}, z = [];
  z.push(`Ich habe im Garten: ${p.name}${p.latin ? ` (${p.latin})` : ''}, ${p.count || 1} Stück, Standort ${p.standort || 'unbekannt'}${p.liste ? `, Bereich „${p.liste}“` : ''}${p.pflanzdatum ? `, gepflanzt/gekauft ${datDe(p.pflanzdatum)}` : ''}. Ort: ${cfg().ort}.`);
  if (p.notiz) z.push(`Meine Notiz: ${kurz(p.notiz, 500)}`);
  const pf = ['licht', 'wasser', 'schnitt', 'duengung'].filter(k => c[k]).map(k => `${k}: ${kurz(c[k], 200)}`);
  if (pf.length) z.push(`Pflegehinweise in meiner App${c.ki ? ' (KI-erstellt, nicht geprüft)' : ''}: ${pf.join('; ')}.`);
  z.push('Meine Frage dazu: ');
  return 'https://claude.ai/new?q=' + encodeURIComponent(z.join('\n'));
}
function beispielHtml(p) {
  const b = p.beispielbild; if (!b?.data) return '';
  return `<div class="fotos karte"><img src="${b.data}" alt="Beispielbild"><p class="klein">${b.beispiel ? 'Beispielbild der Art (nicht diese Sorte)' : 'Beispielbild'} · Foto: ${esc(b.urheber)} · ${esc(b.lizenz)} · <a href="${esc(b.seite)}" target="_blank" rel="noopener">Wikimedia Commons</a><br>Ein eigenes Foto (📷) ersetzt das Beispielbild.</p></div>`;
}
function infoHtml(c) {
  const i = c.info; if (!i) return '';
  return `<h2>Steckbrief</h2><div class="karte">${i.beschreibung ? `<p>${esc(i.beschreibung)}</p>` : ''}
    ${Object.entries(i.steckbrief || {}).map(([k, v]) => `<div class="klein"><b>${esc(k)}:</b> ${esc(v)}</div>`).join('')}</div>
    ${i.pflegeDetails ? `<h2>Pflege im Detail</h2><div class="karte">${Object.entries(i.pflegeDetails).map(([k, v]) => `<p><b>${esc(k)}</b><br>${esc(v)}</p>`).join('')}</div>` : ''}
    <div class="karte ${/(?<!un)giftig für/.test(i.giftigkeit?.text || '') || /giftig\b/.test((i.giftigkeit?.text || '').replace(/ungiftig/g, '')) ? 'warn' : ''}"><b>☠️ Giftigkeit (Mensch und Haustiere):</b> ${esc(i.giftigkeit?.text || 'nicht geprüft')}${i.giftigkeit?.quelle ? ` <span class="klein">· Quelle: ${i.giftigkeit.url ? `<a href="${esc(i.giftigkeit.url)}" target="_blank" rel="noopener">${esc(i.giftigkeit.quelle)}</a>` : esc(i.giftigkeit.quelle)}${i.giftigkeit.url2 ? ` · <a href="${esc(i.giftigkeit.url2)}" target="_blank" rel="noopener">Wikipedia</a>` : ''}</span>` : ''}</div>
    ${i.infoUrl ? `<p><a class="btn sek" href="${esc(i.infoUrl)}" target="_blank" rel="noopener">Ausführliche Infos: ${esc(i.infoTitel || 'Wikipedia')} ↗</a></p>` : ''}
    <p class="klein">${esc(i.quelle || '')}</p>`;
}
function vermehrungHtml(c) {
  const v = c.vermehrung; if (!v) return '';
  return `<h2>Vermehrung</h2><div class="karte"><p><b>${esc(v.methode)}</b> · ${(v.monate || []).map(m => MONATE[m - 1].slice(0, 3)).join(', ')}</p><p>${esc(v.anleitung)}</p>
    <p class="klein">${esc(v.quelle || '')}</p></div>`;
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
const datDe = d => { const t = String(d || '').split('-'); return t.length === 2 ? `${t[1]}/${t[0]}` : t.reverse().join('.'); };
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
    <label>Gekauft / gepflanzt (Monat und Jahr)<input type="month" id="pd" value="${esc((x.pflanzdatum || '').slice(0, 7))}"></label>
    <label>Notiz<textarea id="no">${esc(x.notiz)}</textarea></label>
    <div class="reihe"><button>Speichern</button>${p ? '<button type="button" class="rot" id="del">Löschen</button>' : ''}</div></form>`);
  document.getElementById('f').onsubmit = async e => {
    e.preventDefault();
    const data = { name: n.value.trim(), latin: l.value.trim(), count: +c.value || 1, standort: s.value, liste: li.value.trim(), notiz: no.value.trim(), pflanzdatum: pd.value || '' };
    const id = p ? p.id : slug(data.latin || data.name) + '-' + Date.now().toString(36);
    const b = writeBatch(db); b.set(doc(db, 'users', uid, 'plants', id), data, { merge: true });
    if (!p) await entsperre(b, { id, name: data.name });   // bewusst neu angelegt: Löschschutz für diesen Namen aufheben
    await b.commit();
    location.hash = '#/pflanze/' + id;
  };
  if (p) document.getElementById('del').onclick = async () => { if (confirm(`„${p.name}“ wirklich löschen?`)) { const b = writeBatch(db); b.delete(doc(db, 'users', uid, 'plants', p.id)); merke(b, p); await b.commit(); location.hash = '#/garten'; } };
}

// ---------- Kalender ----------
let kalMonat = new Date().getMonth() + 1;
function kalender() {
  const jahr = new Date().getFullYear();
  const key = `${jahr}-${String(kalMonat).padStart(2, '0')}`;
  const a = aufgabenFuerMonat(key, kalMonat);
  M(`<h1>📅 Kalender</h1><div class="chips">${MONATE.map((m, i) => `<button data-m="${i + 1}" class="${kalMonat === i + 1 ? 'on' : ''}">${m.slice(0, 3)}</button>`).join('')}</div>
   <h2>${MONATE[kalMonat - 1]} ${jahr} <span class="badge">${a.filter(x => !x.fertig).length} offen</span></h2>
   ${a.length ? `<div class="karte">${aufgabenGruppiert(a.sort((u, v) => u.fertig - v.fertig || u.p.name.localeCompare(v.p.name, 'de')), key)}</div>` : '<div class="karte leer">Keine Aufgaben in diesem Monat.</div>'}`);
  const vm = plants.filter(p => (p.care?.vermehrung?.monate || []).includes(kalMonat));
  document.getElementById('m').insertAdjacentHTML('beforeend', `<h2>Vermehren im ${MONATE[kalMonat - 1]} <span class="badge">${vm.length}</span></h2>
    <div class="karte">${vm.length ? vm.map(p => `<div class="aufgabe"><span><b>${esc(p.care.vermehrung.methode)}</b><br><a class="klein" href="#/pflanze/${p.id}">${esc(p.name)}</a></span></div>`).join('') : '<div class="leer">Nichts zu vermehren in diesem Monat.</div>'}</div>`);
  document.querySelectorAll('.chips button').forEach(b => b.onclick = () => { kalMonat = +b.dataset.m; kalender(); });
  bindAufgaben();
}

// ---------- Rasen ----------
const rasenRef = () => doc(db, 'users', uid, 'rasen', 'daten');
const kg = (gProQm, flaeche) => { const v = gProQm * flaeche / 1000; return (v >= 10 ? v.toFixed(0) : v.toFixed(1)).replace('.', ',') + ' kg'; };
const flaechenListe = () => (rasen?.flaechen?.length ? rasen.flaechen : [{ id: 'gesamt', name: 'Rasen', m2: rasen?.flaeche || 100 }]);
function rasenStartKarte(key, mon) {
  const zeilen = [];
  for (const e of (rasen?.plan || []).filter(x => x.monat === mon))
    for (const fl of flaechenListe()) if (!(rasen.erledigt || {})[`${key}-${e.produkt}@${fl.id}`]) zeilen.push(`${esc(e.produkt)} – ${esc(fl.name)}: ${e.menge} g/m² (${kg(e.menge, fl.m2)} bei ${fl.m2} m²)`);
  if (!zeilen.length) return '';
  return `<div class="karte"><h3>🌾 Rasen diesen Monat</h3>${zeilen.map(z => `<p>${z}</p>`).join('')}<a href="#/rasen">Zum Düngeplan</a></div>`;
}
const rasenAuf = { plan: false, boden: false, pflege: false };
const STD_WERTE = ['pH-Wert', 'Phosphor (P2O5)', 'Kalium (K2O)', 'Magnesium (Mg)', 'Kalk (CaCO3)', 'Humus', 'Stickstoff'];
function rasenSeite() {
  const jetzt = new Date(), mon = jetzt.getMonth() + 1, key = monatKey(jetzt);
  if (!rasen) {
    return M(`<h1>🌾 Rasen</h1><div class="karte leer">Noch keine Rasendaten. Unter <a href="#/einstellungen">Mehr</a> kannst du die Datei <b>rasen.json</b> importieren (Düngeplan und Bodenanalyse).</div>`);
  }
  const fls = flaechenListe(), b = rasen.boden || {};
  const werte = b.werte?.length ? b.werte : STD_WERTE.map(name => ({ name, wert: '', einheit: '', bewertung: '' }));
  const planKarte = e => `<div class="karte" style="${e.monat === mon ? 'border:2px solid #7bb36a' : ''}"><b>${MONATE[e.monat - 1]}: ${esc(e.produkt)}</b> <span class="klein">(${e.menge} g/m²)</span>
     ${fls.map(fl => { const k = `${key.slice(0, 4)}-${String(e.monat).padStart(2, '0')}-${e.produkt}@${fl.id}`, fertig = !!(rasen.erledigt || {})[k];
       return `<label class="aufgabe ${fertig ? 'fertig' : ''}"><input type="checkbox" data-k="${esc(k)}" ${fertig ? 'checked' : ''}><span><b>${esc(fl.name)}</b>: ${kg(e.menge, fl.m2)} <span class="klein">bei ${fl.m2} m²</span></span></label>`; }).join('')}</div>`;
  // Aktueller und nächster Monat offen, der Rest eingeklappt
  const nm = mon % 12 + 1, plan = rasen.plan || [];
  const jetztPlan = plan.filter(e => e.monat === mon || e.monat === nm), restPlan = plan.filter(e => e.monat !== mon && e.monat !== nm);
  const restOffen = restPlan.reduce((t, e) => t + fls.filter(fl => !(rasen.erledigt || {})[`${key.slice(0, 4)}-${String(e.monat).padStart(2, '0')}-${e.produkt}@${fl.id}`]).length, 0);
  const planBlock = jetztPlan.map(planKarte).join('') + (jetztPlan.length ? '' : '<div class="karte leer">In diesem und im nächsten Monat ist nichts zu düngen.</div>')
    + (restPlan.length ? `<details class="karte" data-auf="plan" ${rasenAuf.plan ? 'open' : ''}><summary>Übrige Monate (${restPlan.length}, ${restOffen} offen)</summary>${restPlan.map(planKarte).join('')}</details>` : '');
  M(`<h1>🌾 Rasen</h1>
   <div class="karte"><h3>Rasenflächen</h3>${fls.map((x, i) => `<div class="reihe"><input type="text" data-fn="${i}" value="${esc(x.name)}"><input type="number" min="1" data-fm="${i}" value="${x.m2}" style="max-width:90px"><span class="klein">m²</span><button class="sek" data-fd="${i}" ${fls.length < 2 ? 'disabled' : ''}>✕</button></div>`).join('')}
   <div class="reihe" style="margin-top:8px"><button class="sek" id="fadd">＋ Fläche</button><button id="fsv">Flächen speichern</button><span class="klein">Summe ${fls.reduce((t, x) => t + (+x.m2 || 0), 0)} m²</span></div>
   ${rasen.flaecheHinweis ? `<p class="klein">${esc(rasen.flaecheHinweis)}</p>` : ''}</div>
   <h2>Düngeplan ${rasen.planGueltigBis ? `<span class="klein">(gültig bis ${esc(rasen.planGueltigBis)}, Mengen je Fläche umgerechnet)</span>` : ''}</h2>
   ${planBlock}
   ${(rasen.planHinweise || []).length ? `<div class="karte"><ul class="klein">${rasen.planHinweise.map(h => `<li>${esc(h)}</li>`).join('')}</ul></div>` : ''}
   ${(rasen.widersprueche || []).length ? `<div class="karte warn"><h3>⚠️ Bitte prüfen</h3><ul>${rasen.widersprueche.map(h => `<li>${esc(h)}</li>`).join('')}</ul></div>` : ''}
   <details class="detail" data-auf="boden" ${rasenAuf.boden ? 'open' : ''}><summary><h2>Bodenanalyse</h2></summary>
   <div class="karte"><p class="klein">gemessen auf: <select id="bfl"><option value="">Fläche unbekannt</option>${fls.map(x => `<option value="${esc(x.id)}" ${b.flaecheId === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>${b.flaecheId ? '' : ' (' + esc(b.flaecheHinweis || 'nicht dokumentiert') + ')'}<br>${esc(b.labor || '')}${b.datum ? ' · Analysedatum ' + new Date(b.datum).toLocaleDateString('de-DE') : ''}${b.auftrag ? ' · Auftrag ' + esc(b.auftrag) : ''}<br>${esc(b.bodenart || '')}</p>
   <div class="grid">${werte.map((w, i) => `<div class="reihe"><label style="flex:2">${esc(w.name)}<input type="text" data-w="${i}" value="${esc(w.wert)}" placeholder="Wert"></label><label style="flex:1">Einheit<input type="text" data-e="${i}" value="${esc(w.einheit)}"></label></div>${w.bewertung ? `<div class="klein" style="margin-top:-6px">${w.klasse ? 'Klasse ' + esc(w.klasse) + ': ' : ''}${esc(w.bewertung)}</div>` : ''}`).join('')}</div>
   <label>Analysedatum<input type="date" id="bd" value="${esc(b.datum || '')}"></label>
   ${b.empfehlung ? `<p>${esc(b.empfehlung)}</p>` : ''}${b.naechste ? `<p class="klein">${esc(b.naechste)}</p>` : ''}
   <button id="bsv">Bodenanalyse speichern</button> <span class="klein" id="bmsg"></span></div>
   </details>
   <details class="detail" data-auf="pflege" ${rasenAuf.pflege ? 'open' : ''}><summary><h2>Rasenpflege</h2></summary><div class="karte">${(rasen.regeln || []).map(r => `<p><b>${esc(r.titel)}</b><br>${esc(r.text)}</p>`).join('')}</div></details>
   <p class="klein">${esc(rasen.quelle || '')}</p>`);
  document.querySelectorAll('[data-auf]').forEach(d => d.addEventListener('toggle', () => { rasenAuf[d.dataset.auf] = d.open; }));
  const lies = () => fls.map((x, i) => ({ ...x, name: document.querySelector(`[data-fn="${i}"]`).value.trim() || x.name, m2: +document.querySelector(`[data-fm="${i}"]`).value || x.m2 }));
  document.getElementById('fsv').onclick = () => setDoc(rasenRef(), { flaechen: lies() }, { merge: true });
  document.getElementById('fadd').onclick = () => setDoc(rasenRef(), { flaechen: [...lies(), { id: 'f' + Date.now().toString(36), name: 'Neue Fläche', m2: 50 }] }, { merge: true });
  document.querySelectorAll('[data-fd]').forEach(bt => bt.onclick = () => confirm('Fläche entfernen?') && setDoc(rasenRef(), { flaechen: lies().filter((_, i) => i !== +bt.dataset.fd) }, { merge: true }));
  document.querySelectorAll('.aufgabe input[data-k]').forEach(i => i.onchange = () => setDoc(rasenRef(), { erledigt: { [i.dataset.k]: i.checked } }, { merge: true }));
  document.getElementById('bsv').onclick = async () => {
    const neu = werte.map((w, i) => ({ ...w, wert: document.querySelector(`[data-w="${i}"]`).value.trim(), einheit: document.querySelector(`[data-e="${i}"]`).value.trim() }));
    await setDoc(rasenRef(), { boden: { ...b, werte: neu, datum: document.getElementById('bd').value, flaecheId: document.getElementById('bfl').value } }, { merge: true });
    document.getElementById('bmsg').textContent = 'Gespeichert.';
  };
}

// ---------- Einstellungen / Import ----------
// Meldungen überleben das Neuzeichnen der Seite (nach Import oder Wiederherstellung aktualisieren sich die Daten und die Seite wird neu aufgebaut).
let letzteMeldung = '';
const setMsg = t => { letzteMeldung = t; const m = document.getElementById('msg'); if (m) m.textContent = t; };
const msgObj = { set textContent(t) { setMsg(t); } };
function einstellungen() {
  const c = cfg();
  M(`<h1>⚙️ Mehr</h1>
  <div class="karte"><h3>Standort für Frostwarnung</h3><div class="reihe"><input type="text" id="ort" value="${esc(c.ort)}" style="max-width:200px"><input type="number" step="0.0001" id="lat" value="${c.lat}" style="max-width:120px"><input type="number" step="0.0001" id="lon" value="${c.lon}" style="max-width:120px"><button id="sv">Speichern</button></div></div>
  ${fotoEinstellungenHtml(esc)}
  <div class="karte"><h3>Daten importieren</h3><p class="klein">Eine Datei mit Pflanzen, Pflegehinweisen, Vermehrung, Rasendaten und Beispielbildern. Eigene Eingaben, Fotos und Haken bleiben erhalten; mehrfaches Importieren ist unbedenklich.</p><input type="file" accept=".json" id="imp"></div>
  <div class="karte"><h3>Datensicherung</h3><p class="klein">Sichert alle Pflanzen mit Notizen, Aufgaben-Haken, eigenen Fotos und Beispielbildern sowie die Rasendaten in einer Datei.</p><button class="sek" id="exp">Alle Daten als Datei speichern</button>
  <p class="klein" style="margin-top:14px">Wiederherstellen aus einer Sicherungsdatei. Gleiche Pflanzen und die Rasendaten werden dabei ersetzt, du wirst vorher gefragt.</p><input type="file" accept=".json" id="rst"></div>
  <div class="karte"><h3>Gelöschte Pflanzen</h3><p class="klein">Was du löschst, legt ein Import nicht wieder an. Das gilt auf allen Geräten. Eine Pflanze von Hand neu anzulegen oder aus einer Sicherung wiederherzustellen geht immer.</p>${geloescht.length ? geloescht.map(t => `<div class="reihe"><span>${esc(t.name)}</span><button class="sek" data-erlaube="${esc(t.id)}">Wieder zulassen</button></div>`).join('') : '<p class="klein">Keine.</p>'}</div>
  <div class="karte"><button class="sek" id="out">Abmelden</button></div><p class="klein" id="msg">${esc(letzteMeldung)}</p>`);
  document.getElementById('sv').onclick = () => { localStorage.setItem('garten-cfg', JSON.stringify({ ort: ort.value, lat: +lat.value, lon: +lon.value })); ladeWetter(); setMsg('Gespeichert.'); };
  document.querySelectorAll('[data-erlaube]').forEach(bt => bt.onclick = async () => { await deleteDoc(doc(db, 'users', uid, 'geloescht', bt.dataset.erlaube)); setMsg('Wieder zugelassen: spätere Importe dürfen die Pflanze neu anlegen.'); });
  fotoEinstellungenBinden(setMsg);
  document.getElementById('out').onclick = () => signOut(auth);
  document.getElementById('exp').onclick = () => {
    const sicherung = { art: 'garten-sicherung', version: 3, datum: new Date().toISOString(), pflanzen: plants, rasen, geloescht };
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(sicherung)], { type: 'application/json' })), download: `garten-sicherung-${new Date().toISOString().slice(0, 10)}.json` }); a.click();
    setMsg(`Gesichert: ${plants.length} Pflanzen${rasen ? ' und Rasendaten' : ''}.`);
  };
  document.getElementById('rst').onchange = wiederherstellen;
  document.getElementById('imp').onchange = importDatei;
}
// Wiederherstellung aus einer Sicherungsdatei (Mehr → Datensicherung). Ersetzt gleiche Pflanzen und die Rasendaten, aber erst nach Rückfrage.
async function wiederherstellen(e) {
  const f = e.target.files[0]; if (!f) return;
  const msg = msgObj;
  try {
    const roh = JSON.parse(await f.text());
    const pf = Array.isArray(roh) ? roh : roh.pflanzen;
    if (!Array.isArray(pf) || !pf.every(x => x && x.id && x.name)) throw new Error('Das ist keine Sicherungsdatei der Garten-App.');
    const vorhanden = new Set(plants.map(q => q.id));
    const ersetzt = pf.filter(x => vorhanden.has(x.id)).length;
    const frage = `Sicherung vom ${roh.datum ? new Date(roh.datum).toLocaleString('de-DE') : 'unbekanntem Datum'}: ${pf.length} Pflanzen${roh.rasen ? ' und Rasendaten' : ''}.\n\n${ersetzt} vorhandene Pflanzen${roh.rasen && rasen ? ' und die jetzigen Rasendaten' : ''} werden durch den Stand der Sicherung ersetzt. Pflanzen, die nur in der App stehen, bleiben erhalten.\n\nWiederherstellen?`;
    if (!confirm(frage)) { msg.textContent = 'Abgebrochen, nichts geändert.'; e.target.value = ''; return; }
    let batch = writeBatch(db), cnt = 0; const sperre = writeBatch(db);
    for (const x of pf) {
      const { id, ...daten } = x;
      await entsperre(sperre, x);   // wiederhergestellte Pflanzen sind wieder erlaubt (bewusste Aktion)
      batch.set(doc(db, 'users', uid, 'plants', id), daten);
      if (++cnt >= 20) { await batch.commit(); batch = writeBatch(db); cnt = 0; }
    }
    await batch.commit();
    // Gelöscht-Merkliste der Sicherung zusätzlich übernehmen (außer für Pflanzen, die gerade wiederhergestellt wurden); bestehende Einträge bleiben
    const idsNeu = new Set(pf.map(x => x.id)), namenNeu = new Set(pf.flatMap(sperrNamen));
    for (const t of roh.geloescht || []) if (t.id && !idsNeu.has(t.id) && !(t.namen || []).some(n => namenNeu.has(n))) sperre.set(doc(db, 'users', uid, 'geloescht', t.id), { name: t.name, latin: t.latin || '', namen: t.namen || [], datum: t.datum || '' });
    await sperre.commit();
    if (roh.rasen) await setDoc(rasenRef(), roh.rasen);
    msg.textContent = `Wiederhergestellt: ${pf.length} Pflanzen${roh.rasen ? ' und Rasendaten' : ''}.`;
  } catch (err) { msg.textContent = 'Wiederherstellung fehlgeschlagen: ' + err.message; }
  e.target.value = '';
}
// Gesamtimport: Liste (alt) oder Objekt { pflanzen, pflege, bilder, rasen }. Eigene Eingaben und Fotos werden nie überschrieben.
async function importDatei(e) {
  const f = e.target.files[0]; if (!f) return;
  const msg = msgObj;
  try {
    const roh = JSON.parse(await f.text());
    const bekannt = ['pflanzen', 'pflege', 'bilder', 'rasen', 'wiki', 'umbenennen', 'horstmann', 'verschieben', 'notizAnhaengen', 'pflanzdatum', 'geloescht'].some(k => k in roh);
    const d = !Array.isArray(roh) && !bekannt ? (Object.values(roh).find(v => v)?.data ? { bilder: roh } : { wiki: roh }) : Array.isArray(roh) ? { [roh[0]?.care || roh[0]?.tasks ? 'pflege' : roh[0]?.data ? 'bilder' : 'pflanzen']: roh } : roh;
    const bilder = Array.isArray(d.bilder) ? d.bilder : Object.entries(d.bilder || {}).filter(([, v]) => v).map(([name, v]) => ({ name, ...v }));
    const pl = [...plants];
    let batch = writeBatch(db), cnt = 0; const z = { neu: 0, pflege: 0, bilder: 0 };
    const send = async (ref, data, force) => { batch.set(ref, data, { merge: true }); if (++cnt >= (force || 100)) { await batch.commit(); batch = writeBatch(db); cnt = 0; } };
    const passt = (q, name) => norm(q.name) === norm(name) || (q.fruehereNamen || []).some(n => norm(n) === norm(name));
    const finde = x => pl.find(q => passt(q, x.name));
    // Löschschutz: aktuelle Merkliste frisch laden. Der Schlüssel „geloescht“ markiert Pflanzen als gelöscht, ohne etwas zu löschen (nur wenn es keine Pflanze dieses Namens mehr gibt).
    let g = (await getDocs(collection(db, 'users', uid, 'geloescht'))).docs.map(x => ({ id: x.id, ...x.data() }));
    for (const v of d.geloescht || []) {
      const id = v.id || slug(v.latin || v.name);
      if (!v.name || pl.some(q => passt(q, v.name)) || istGesperrt(g, { id, name: v.name })) { z.sperreUebersprungen = (z.sperreUebersprungen || 0) + 1; continue; }
      const t = { id, name: v.name, latin: v.latin || '', namen: [norm(v.name)], datum: new Date().toISOString() };
      await setDoc(doc(db, 'users', uid, 'geloescht', id), { name: t.name, latin: t.latin, namen: t.namen, datum: t.datum }); g.push(t); z.gemerkt = (z.gemerkt || 0) + 1;
    }
    for (const v of d.pflanzdatum || []) {
      const q = pl.find(r => passt(r, v.name)); if (!q || q.pflanzdatum) continue;
      q.pflanzdatum = v.datum; await send(doc(db, 'users', uid, 'plants', q.id), { pflanzdatum: v.datum }); z.datum = (z.datum || 0) + 1;
    }
    // Umbenennungen (Sorte korrigiert): Name und lateinischen Namen ändern, alles andere (Fotos, Notizen, Haken) bleibt
    for (const u of d.umbenennen || []) {
      const q = pl.find(r => norm(r.name) === norm(u.alt)); if (!q) continue;
      const frueher = [...new Set([...(q.fruehereNamen || []), q.name])];
      await send(doc(db, 'users', uid, 'plants', q.id), { name: u.neu, ...(u.latin ? { latin: u.latin } : {}), fruehereNamen: frueher });
      Object.assign(q, { name: u.neu, latin: u.latin || q.latin, fruehereNamen: frueher }); z.umbenannt = (z.umbenannt || 0) + 1;
    }
    // Verschieben in eine andere Liste: nur die Liste ändern, Notizen, Fotos, Haken und Stückzahl bleiben
    for (const v of d.verschieben || []) {
      const q = pl.find(r => passt(r, v.name)); if (!q || q.liste === v.liste) continue;
      await send(doc(db, 'users', uid, 'plants', q.id), { liste: v.liste }); q.liste = v.liste; z.verschoben = (z.verschoben || 0) + 1;
    }
    // Text an die Notiz anhängen (vorhandene Notiz bleibt, nichts doppelt)
    for (const v of d.notizAnhaengen || []) {
      const q = pl.find(r => passt(r, v.name)); if (!q || (q.notiz || '').includes(v.text)) continue;
      q.notiz = (q.notiz ? q.notiz + '\n' : '') + v.text;
      await send(doc(db, 'users', uid, 'plants', q.id), { notiz: q.notiz }); z.notizen = (z.notizen || 0) + 1;
    }
    for (const x of d.pflanzen || []) {
      if (finde(x)) continue;   // vorhandene Pflanzen bleiben unverändert (eigene Eingaben)
      if (istGesperrt(g, x)) { z.gesperrt = (z.gesperrt || 0) + 1; continue; }   // vom Nutzer gelöscht: nicht wieder anlegen
      const nid = x.id || slug(x.latin || x.name); pl.push({ id: nid, name: x.name, latin: x.latin || '', tasks: [] });
      await send(doc(db, 'users', uid, 'plants', nid), { name: x.name, latin: x.latin || '', count: x.count || 1, liste: x.liste || '', standort: x.standort || 'Beet', ...(x.standortAbgeleitet ? { standortAbgeleitet: true } : {}), ...(x.notiz ? { notiz: x.notiz } : {}) }); z.neu++;
    }
    await batch.commit(); batch = writeBatch(db); cnt = 0;
    for (const x of d.pflege || []) {
      for (const t of pl.filter(q => norm(q.latin) === norm(x.latin) || (x.name && passt(q, x.name)))) {
        const alt = new Map((t.tasks || []).map(a => [a.id, a]));
        const tasks = (x.tasks || []).map((a, i) => ({ id: a.id || 't' + i, titel: a.titel, monate: a.monate || [], erledigt: alt.get(a.id || 't' + i)?.erledigt || {} }));
        await send(doc(db, 'users', uid, 'plants', t.id), { care: x.care || {}, tasks }, 400); z.pflege++;
      }
    }
    for (const [name, w] of Object.entries(d.wiki || {})) {
      if (!w?.url) continue;
      const t = pl.find(q => passt(q, name)); if (!t) continue;
      await send(doc(db, 'users', uid, 'plants', t.id), { care: { info: { infoUrl: w.url, infoTitel: 'Wikipedia: ' + w.titel } } }); z.wiki = (z.wiki || 0) + 1;
    }
    for (const [name, h] of Object.entries(d.horstmann || {})) {
      const t = pl.find(q => passt(q, name)); if (!t || !h?.url) continue;
      await send(doc(db, 'users', uid, 'plants', t.id), { horstmann: { url: h.url, titel: h.titel || '', aehnlich: !!h.aehnlich } }); z.horstmann = (z.horstmann || 0) + 1;
    }
    for (const b of bilder) {
      const t = pl.find(q => passt(q, b.name)); if (!t) continue;
      await send(doc(db, 'users', uid, 'plants', t.id), { beispielbild: { data: b.data, urheber: b.urheber, lizenz: b.lizenz, seite: b.seite, beispiel: !!b.beispiel } }); z.bilder++;
    }
    await batch.commit();
    if (d.rasen) {
      const a = rasen || {};
      await setDoc(rasenRef(), { ...d.rasen, erledigt: a.erledigt || {}, ...(a.flaechen ? { flaechen: a.flaechen } : {}), ...(a.boden?.werte ? { boden: { ...d.rasen.boden, werte: a.boden.werte, datum: a.boden.datum || d.rasen.boden?.datum, flaecheId: a.boden.flaecheId || '' } } : {}) });
    }
    msg.textContent = `Fertig: ${z.neu} neue Pflanzen${z.gesperrt ? ' (' + z.gesperrt + ' übersprungen, weil von dir gelöscht)' : ''}${z.gemerkt ? ', ' + z.gemerkt + ' als gelöscht gemerkt' : ''}${z.umbenannt ? ', ' + z.umbenannt + ' umbenannt' : ''}${z.verschoben ? ', ' + z.verschoben + ' verschoben' : ''}${z.notizen ? ', ' + z.notizen + ' Notizen ergänzt' : ''}${z.datum ? ', ' + z.datum + ' Pflanzdaten' : ''}, ${z.pflege} Pflegehinweise, ${z.bilder} Bilder${z.wiki ? ', ' + z.wiki + ' Wikipedia-Links' : ''}${z.horstmann ? ', ' + z.horstmann + ' Horstmann-Links' : ''}${d.rasen ? ', Rasendaten' : ''}.`;
  } catch (err) { msg.textContent = 'Import fehlgeschlagen: ' + err.message; }
  e.target.value = '';
}

// ---------- Start ----------
ladeWetter();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
