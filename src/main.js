import './style.css';
import { auth, db } from './firebase.js';
import { signInWithEmailAndPassword, onAuthStateChanged, signOut } from 'firebase/auth';
import { hilfeSeite, verfahrenSeite, hilfeKarteHtml, versionText } from './hilfe.js';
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
let unsub = null, unsubR = null, unsubG = null, unsubE = null;
let geloescht = [];       // Löschschutz: Merkliste gelöschter Pflanzen (users/{uid}/geloescht), gilt auf allen Geräten
let eintraege = [];       // Merkbereich: eigene Einträge mit Datum (users/{uid}/eintraege)
let rasen = null;        // Rasendaten (Düngeplan, Bodenanalyse)
const cfg = () => JSON.parse(localStorage.getItem('garten-cfg') || '{"lat":52.2276,"lon":11.0108,"ort":"Helmstedt"}');

// ---------- Anmeldung ----------
onAuthStateChanged(auth, user => {
  if (unsub) { unsub(); unsub = null; }
  if (unsubR) { unsubR(); unsubR = null; }
  if (unsubG) { unsubG(); unsubG = null; }
  if (unsubE) { unsubE(); unsubE = null; }
  if (!user) { uid = null; plants = []; rasen = null; geloescht = []; eintraege = []; return renderLogin(); }
  uid = user.uid;
  unsub = onSnapshot(collection(db, 'users', uid, 'plants'), snap => {
    plants = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
    datenGeaendert();
  }, err => { $app.innerHTML = `<main><div class="karte warn">Daten konnten nicht geladen werden: ${esc(err.message)}</div></main>`; });
  unsubG = onSnapshot(collection(db, 'users', uid, 'geloescht'), snap => {
    geloescht = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (location.hash.startsWith('#/einstellungen')) datenGeaendert();
  });
  unsubE = onSnapshot(collection(db, 'users', uid, 'eintraege'), snap => {
    eintraege = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => String(a.datum).localeCompare(String(b.datum)));
    datenGeaendert();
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
    <button>Anmelden</button><p class="klein">${versionText()}</p></form>`;
  document.getElementById('lf').onsubmit = async e => {
    e.preventDefault();
    try { await signInWithEmailAndPassword(auth, em.value.trim(), pw.value); }
    catch { renderLogin('Anmeldung fehlgeschlagen. Bitte E-Mail und Passwort prüfen.'); }
  };
}

// ---------- Wetter / Frost ----------
let wetter = null, wetterFehler = false;
async function ladeWetter() {
  const c = cfg();
  try {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${c.lat}&longitude=${c.lon}&daily=temperature_2m_min&timezone=auto&forecast_days=5`;
    const j = await (await fetch(u)).json();
    wetter = j.daily.time.map((t, i) => ({ tag: t, min: j.daily.temperature_2m_min[i] }));
    localStorage.setItem('garten-wetter', JSON.stringify(wetter));
    wetterFehler = false;
  } catch { wetter = JSON.parse(localStorage.getItem('garten-wetter') || 'null'); wetterFehler = !wetter; }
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
function datenGeaendert() { if (location.hash.startsWith('#/neu') && document.getElementById('f')) return;   // offenes Formular nicht überschreiben
  if (tippt()) { ausstehend = true; return; } route(true); }
document.addEventListener('focusout', () => { if (ausstehend) setTimeout(() => { if (!tippt()) { ausstehend = false; route(true); } }, 200); });
function route(behalten = false) {
  if (!uid) return;
  ausstehend = false;
  const y = window.scrollY;
  const [, seite = '', arg] = location.hash.split('/');
  const r = { '': start, garten: garten, rasen: rasenSeite, pflanze: () => pflanze(arg), kalender, suche: garten, einstellungen, hilfe: () => hilfeSeite(M), verfahren: () => verfahrenSeite(M), neu: () => formular(plants.find(q => q.id === arg) || null), merker: merkerSeite, foto: () => fotoSeite({ M, esc, norm, slug, db, getUid: () => uid, getPlants: () => plants, verkleinern }) }[seite] || start;
  $app.innerHTML = tabs(seite) + '<main id="m"></main>';
  r();
  window.scrollTo(0, behalten ? y : 0);
}
function tabs(s) {
  const t = [['', '🏡', 'Start'], ['garten', '🪴', 'Garten'], ['kalender', '📅', 'Kalender'], ['merker', '📝', 'Merker'], ['rasen', '🌾', 'Rasen'], ['einstellungen', '⚙️', 'Mehr']];
  return `<nav class="tabs" aria-label="Hauptmenü">${t.map(([k, i, n]) => { const on = s === k || (k === 'garten' && s === 'pflanze'); return `<a href="#/${k}" class="${on ? 'on' : ''}" ${on ? 'aria-current="page"' : ''}><b aria-hidden="true">${i}</b>${n}</a>`; }).join('')}</nav>`;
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
  } else frost = wetterFehler ? '<div class="karte klein">❄️ Keine Wetterdaten abrufbar (kein Netz?). Die Frostwarnung erscheint wieder, sobald du online bist.</div>' : '<div class="karte klein">Wetterdaten werden geladen …</div>';
  M(`<h1>🏡 ${MONATE[jetzt.getMonth()]}</h1>${frost}
    ${rasenStartKarte(key, mon)}
    ${startEintraege(key)}
    <h2>Aufgaben diesen Monat <span class="badge">${offen.length}</span></h2>
    <div class="karte">${offen.length ? aufgabenGruppiert(offen.slice(0, 40), key) : '<div class="leer">Alles erledigt 🎉</div>'}${offen.length > 40 ? `<p class="klein">… und ${offen.length - 40} weitere im <a href="#/kalender">Kalender</a></p>` : ''}</div>
    <h2>Dein Garten</h2><div class="karte">${plants.length} Pflanzenarten, ${plants.reduce((s, p) => s + (p.count || 1), 0)} Stück${plants.length ? '' : ' – noch leer. Unter „Mehr“ kannst du deine Pflanzen importieren.'}</div>`);
  bindAufgaben(); bindEintraege();
}
function startEintraege(key) {
  const l = eintraege.filter(e => e.art === 'geplant' && (e.datum < heute() || String(e.datum).startsWith(key)));
  return l.length ? `<h2>📝 Geplant (Merker) <span class="badge">${l.length}</span></h2><div class="karte">${l.map(e => eintragHtml(e)).join('')}</div>` : '';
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
// Einklappbare Abschnitte der Pflanzenseite: kurze Seite, der gewählte Zustand bleibt beim Neuzeichnen erhalten.
const pAuf = {};
const abschnitt = (k, titel, html, std = false) => `<details class="detail" data-pauf="${k}" ${(pAuf[k] ?? std) ? 'open' : ''}><summary><h2>${titel}</h2></summary>${html}</details>`;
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
    <p class="klein">${esc(c.quelle || 'Quelle nicht angegeben')}${c.quelleUrl ? ` · <a href="${esc(c.quelleUrl)}" target="_blank" rel="noopener">Quelle</a>` : ''}${c.ki && !eigenFelder(c).length ? ' · KI-erstellt, bitte prüfen' : ''}${eigenFelder(c).length ? `<br>✎ Von dir geändert: ${eigenFelder(c).map(k => PFLEGE_FELDER[k] || k).join(', ')}${c.ki ? ' (übrige Angaben KI-erstellt, bitte prüfen)' : ''}` : ''}${c.frostPruefung ? `<br>Frosthärte: ${esc(c.frostPruefung)}` : ''}</p>${(c.quellen || []).length ? `<p class="klein"><b>Deutsche Quellen:</b><br>${c.quellen.map(q => `<a href="${esc(q.url)}" target="_blank" rel="noopener">${esc(q.titel)}</a> (belegt: ${esc(q.belegt)})`).join('<br>')}</p>` : ''}` : '<div class="karte leer">Noch keine Pflegehinweise. Du kannst sie über „Bearbeiten“ selbst eintragen oder über „Mehr“ importieren.</div>'}
    ${infoHtml(c)}
    ${p.horstmann?.url ? `<p><a class="btn sek" href="${esc(p.horstmann.url)}" target="_blank" rel="noopener">Bei Horstmann ansehen ↗</a>${p.horstmann.aehnlich ? ' <span class="klein">ähnliche Sorte/Art, nicht exakt dieselbe</span>' : ''}</p>` : ''}
    ${vermehrungHtml(c)}
    ${abschnitt('aufg', `Aufgaben <span class="badge">${(p.tasks || []).length}</span>`, `<div class="karte">${(p.tasks || []).length ? p.tasks.map(a => `<div class="aufgabe ${(a.erledigt || {})[key] ? 'fertig' : ''}"><span><b>${esc(a.titel)}</b>${a.eigen ? ' <span class="badge gelb">eigen</span>' : ''}<br><span class="klein">${(a.monate || []).map(m => MONATE[m - 1].slice(0, 3)).join(', ') || 'jederzeit'}</span></span></div>`).join('') : '<div class="leer">Keine Aufgaben hinterlegt.</div>'}</div>`, true)}
    ${eintraegeZurPflanze(p)}
    ${p.pflanzdatum ? `<h2>Gekauft / gepflanzt</h2><div class="karte"><b>${datDe(p.pflanzdatum)}</b></div>` : ''}
    ${p.notiz ? `<h2>Notizen</h2><div class="karte" style="white-space:pre-wrap">${esc(p.notiz)}</div>` : ''}
    <div class="reihe" style="margin-top:14px"><a class="btn sek" href="#/neu/${p.id}">Bearbeiten</a><a class="btn sek" id="claude" target="_blank" rel="noopener" href="${claudeLink(p)}">💬 Mit Claude besprechen</a><label class="btn sek">📷 Foto<input type="file" accept="image/*" id="foto" hidden></label></div>`);
  document.getElementById('foto').onchange = async e => { const f = e.target.files[0]; if (f) await fotoHinzu(p, f); };
  document.querySelectorAll('[data-pauf]').forEach(d => d.addEventListener('toggle', () => { pAuf[d.dataset.pauf] = d.open; }));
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
  return abschnitt('steck', 'Steckbrief', `<div class="karte">${i.beschreibung ? `<p>${esc(i.beschreibung)}</p>` : ''}
    ${Object.entries(i.steckbrief || {}).map(([k, v]) => `<div class="klein"><b>${esc(k)}:</b> ${esc(v)}</div>`).join('')}</div>`)
    + (i.pflegeDetails ? abschnitt('detail', 'Pflege im Detail', `<div class="karte">${Object.entries(i.pflegeDetails).map(([k, v]) => `<p><b>${esc(k)}</b><br>${esc(v)}</p>`).join('')}</div>`) : '') + `
    <div class="karte ${/(?<!un)giftig für/.test(i.giftigkeit?.text || '') || /giftig\b/.test((i.giftigkeit?.text || '').replace(/ungiftig/g, '')) ? 'warn' : ''}"><b>☠️ Giftigkeit (Mensch und Haustiere):</b> ${esc(i.giftigkeit?.text || 'nicht geprüft')}${i.giftigkeit?.quelle ? ` <span class="klein">· Quelle: ${i.giftigkeit.url ? `<a href="${esc(i.giftigkeit.url)}" target="_blank" rel="noopener">${esc(i.giftigkeit.quelle)}</a>` : esc(i.giftigkeit.quelle)}${i.giftigkeit.url2 ? ` · <a href="${esc(i.giftigkeit.url2)}" target="_blank" rel="noopener">Wikipedia</a>` : ''}</span>` : ''}</div>
    ${i.infoUrl ? `<p><a class="btn sek" href="${esc(i.infoUrl)}" target="_blank" rel="noopener">Ausführliche Infos: ${esc(i.infoTitel || 'Wikipedia')} ↗</a></p>` : ''}
    <p class="klein">${esc(i.quelle || '')}</p>`;
}
function vermehrungHtml(c) {
  const v = c.vermehrung; if (!v) return '';
  return abschnitt('verm', 'Vermehrung', `<div class="karte"><p><b>${esc(v.methode)}</b> · ${(v.monate || []).map(m => MONATE[m - 1].slice(0, 3)).join(', ')}</p><p>${esc(v.anleitung)}</p>
    <p class="klein">${esc(v.quelle || '')}</p></div>`);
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
const PFLEGE_FELDER = { licht: 'Licht', wasser: 'Wasser', schnitt: 'Schnitt', duengung: 'Düngung', frosthaerte: 'Frosthärte', ueberwinterung: 'Überwinterung', besonderheiten: 'Besonderheiten' };
// Von Hand geänderte Pflegefelder: Ein späterer Pflege-Import lässt sie unangetastet.
const eigenFelder = c => (c && Array.isArray(c.eigeneFelder)) ? c.eigeneFelder : [];
const aufgabeZeile = a => `<div class="karte aufgabe-edit" data-id="${esc(a.id)}" data-orig="${esc(JSON.stringify({ titel: a.titel, monate: a.monate || [] }))}">
  <div class="reihe"><input type="text" class="at" placeholder="Aufgabe, z. B. Rückschnitt" value="${esc(a.titel)}" style="flex:1;min-width:160px"><button type="button" class="sek ad">Entfernen</button></div>
  <div class="mon">${MONATE.map((m, i) => `<label><input type="checkbox" value="${i + 1}" ${(a.monate || []).includes(i + 1) ? 'checked' : ''}>${m.slice(0, 3)}</label>`).join('')}</div></div>`;
function formular(p) {
  const x = p || { name: '', latin: '', count: 1, liste: '', standort: 'Beet', notiz: '' };
  const c = x.care || {};
  const listen = [...new Set(plants.map(q => q.liste).filter(Boolean))];
  $app.innerHTML = tabs('garten') + '<main id="m"></main>';
  M(`<p><a href="${p ? '#/pflanze/' + p.id : '#/garten'}" id="abbr">← Abbrechen</a></p><h1>${p ? 'Pflanze bearbeiten' : 'Neue Pflanze'}</h1>
  <form id="f" class="grid">
    <label>Name<input type="text" id="n" value="${esc(x.name)}" required></label>
    <label>Lateinischer Name<input type="text" id="l" value="${esc(x.latin)}"></label>
    <div class="reihe"><label>Anzahl<input type="number" id="c_anz" min="1" value="${x.count || 1}"></label>
    <label>Standort<select id="s">${['Beet', 'Topf', 'Zimmer'].map(o => `<option ${o === x.standort ? 'selected' : ''}>${o}</option>`).join('')}</select></label></div>
    <label>Liste<input type="text" id="li" list="ll" value="${esc(x.liste)}"><datalist id="ll">${listen.map(l => `<option value="${esc(l)}">`).join('')}</datalist></label>
    <label>Gekauft / gepflanzt (Monat und Jahr)<input type="month" id="pd" value="${esc((x.pflanzdatum || '').slice(0, 7))}"></label>
    <label>Notiz<textarea id="no">${esc(x.notiz)}</textarea></label>
    <details class="karte" ${eigenFelder(c).length || !Object.keys(c).length ? 'open' : ''}><summary><b>Pflegehinweise</b></summary>
      <p class="klein">Was du hier änderst, bleibt erhalten. Ein späterer Pflege-Import überschreibt es nicht.${eigenFelder(c).length ? ' Von dir geändert: ' + eigenFelder(c).map(k => PFLEGE_FELDER[k] || k).join(', ') + '.' : ''}</p>
      <div class="grid">
      <label>☀️ Licht<textarea id="cf-licht" rows="2">${esc(c.licht)}</textarea></label>
      <label>💧 Wasser<textarea id="cf-wasser" rows="2">${esc(c.wasser)}</textarea></label>
      <label>✂️ Schnitt<textarea id="cf-schnitt" rows="2">${esc(c.schnitt)}</textarea></label>
      <label>🌿 Düngung<textarea id="cf-duengung" rows="2">${esc(c.duengung)}</textarea></label>
      <label>❄️ Frosthärte bis (°C, z. B. -15)<input type="number" step="1" id="cf-frosthaerte" value="${typeof c.frosthaerte === 'number' ? c.frosthaerte : ''}"></label>
      <label>🏠 Überwinterung<textarea id="cf-ueberwinterung" rows="2">${esc(c.ueberwinterung)}</textarea></label>
      <label>Besonderheiten<textarea id="cf-besonderheiten" rows="2">${esc(c.besonderheiten)}</textarea></label></div></details>
    <details class="karte" ${(x.tasks || []).some(a => a.eigen) || !(x.tasks || []).length ? 'open' : ''}><summary><b>Aufgaben im Jahr</b></summary>
      <p class="klein">Monate ankreuzen, in denen die Aufgabe im Kalender erscheinen soll.</p>
      <div id="aufg">${(x.tasks || []).map(aufgabeZeile).join('')}</div><button type="button" class="sek" id="aadd">＋ Aufgabe</button></details>
    <div class="reihe"><button>Speichern</button><a class="btn sek" href="${p ? '#/pflanze/' + p.id : '#/garten'}">Abbrechen</a>${p ? '<button type="button" class="rot" id="del">Löschen</button>' : ''}</div></form>`);
  const bindZeilen = () => document.querySelectorAll('#aufg .ad').forEach(b => b.onclick = () => b.closest('.aufgabe-edit').remove());
  bindZeilen();
  document.getElementById('aadd').onclick = () => { document.getElementById('aufg').insertAdjacentHTML('beforeend', aufgabeZeile({ id: 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), titel: '', monate: [] })); bindZeilen(); };
  document.getElementById('f').onsubmit = async e => {
    e.preventDefault();
    const data = { name: n.value.trim(), latin: l.value.trim(), count: +c_anz.value || 1, standort: s.value, liste: li.value.trim(), notiz: no.value.trim(), pflanzdatum: pd.value || '' };
    // Pflegehinweise: nur tatsächlich geänderte Felder schreiben und als „eigen“ merken
    const care = {}, eigen = new Set(eigenFelder(c));
    for (const k of Object.keys(PFLEGE_FELDER)) {
      const roh = document.getElementById('cf-' + k).value.trim();
      const neu = k === 'frosthaerte' ? (roh === '' ? null : +roh) : roh;
      const alt = k === 'frosthaerte' ? (typeof c[k] === 'number' ? c[k] : null) : (c[k] || '');
      if (neu !== alt) { care[k] = neu; eigen.add(k); }
    }
    if (Object.keys(care).length) { care.eigeneFelder = [...eigen]; if (!c.quelle) care.quelle = 'Eigene Angaben'; data.care = care; }
    // Aufgaben: geänderte und neue als „eigen“ markieren, entfernte Importaufgaben merken (Import legt sie nicht wieder an)
    const orig = new Map((x.tasks || []).map(a => [a.id, a]));
    const zeilen = [...document.querySelectorAll('#aufg .aufgabe-edit')].map(z => ({ id: z.dataset.id, titel: z.querySelector('.at').value.trim(), monate: [...z.querySelectorAll('input[type=checkbox]:checked')].map(i => +i.value), orig: z.dataset.orig })).filter(z => z.titel);
    const tasks = zeilen.map(z => {
      const o = orig.get(z.id), geaendert = !o || o.titel !== z.titel || JSON.stringify(o.monate || []) !== JSON.stringify(z.monate);
      return { id: z.id, titel: z.titel, monate: z.monate, erledigt: o?.erledigt || {}, ...((o?.eigen || geaendert) ? { eigen: true } : {}) };
    });
    const gleich = JSON.stringify(tasks) === JSON.stringify((x.tasks || []).map(a => ({ id: a.id, titel: a.titel, monate: a.monate || [], erledigt: a.erledigt || {}, ...(a.eigen ? { eigen: true } : {}) })));
    if (!gleich) {
      data.tasks = tasks;
      const weg = [...orig.values()].filter(a => !a.eigen && !tasks.some(t => t.id === a.id)).map(a => a.id);
      if (weg.length) data.aufgabenEntfernt = [...new Set([...(x.aufgabenEntfernt || []), ...weg])];
    }
    const id = p ? p.id : slug(data.latin || data.name) + '-' + Date.now().toString(36);
    const b = writeBatch(db); b.set(doc(db, 'users', uid, 'plants', id), data, { merge: true });
    if (!p) await entsperre(b, { id, name: data.name });   // bewusst neu angelegt: Löschschutz für diesen Namen aufheben
    await b.commit();
    location.hash = '#/pflanze/' + id;
  };
  if (p) document.getElementById('del').onclick = async () => { if (confirm(`„${p.name}“ wirklich löschen?`)) { const b = writeBatch(db); b.delete(doc(db, 'users', uid, 'plants', p.id)); merke(b, p); await b.commit(); location.hash = '#/garten'; } };
}

// ---------- Merker (eigene Einträge mit Datum) ----------
// Ein Eintrag: { datum 'JJJJ-MM-TT', titel, text, art: 'erledigt' | 'geplant', bezug: null | { typ: 'pflanze' | 'rasen', id, name } }
const eintragRef = id => doc(db, 'users', uid, 'eintraege', id);
const datKurz = d => { const t = String(d || '').split('-'); return t.length === 3 ? `${+t[2]}. ${MONATE[+t[1] - 1]} ${t[0]}` : ''; };
const heute = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function bezugHtml(e) {
  if (!e.bezug) return '';
  if (e.bezug.typ === 'rasen') return ' · <a href="#/rasen">🌾 Rasen</a>';
  return ` · <a href="#/pflanze/${esc(e.bezug.id)}">${esc(e.bezug.name)}</a>`;
}
function eintragHtml(e, mitBezug = true) {
  const geplant = e.art === 'geplant', ueberfaellig = geplant && e.datum < heute();
  return `<div class="aufgabe eintrag ${geplant ? '' : 'fertig'}" data-e="${esc(e.id)}">
    ${geplant ? `<input type="checkbox" data-eh="${esc(e.id)}" title="als erledigt markieren" aria-label="als erledigt markieren">` : '<span title="erledigt">✅</span>'}
    <span><b>${esc(e.titel)}</b><br><span class="klein">${datKurz(e.datum)}${geplant ? (ueberfaellig ? ' · <b>überfällig</b>' : ' · geplant') : ''}${mitBezug ? bezugHtml(e) : ''}</span>${e.text ? `<br><span class="klein" style="white-space:pre-wrap">${esc(e.text)}</span>` : ''}</span>
    <button class="sek" data-ee="${esc(e.id)}" title="bearbeiten" aria-label="Eintrag bearbeiten">✎</button></div>`;
}
function bindEintraege(root = document) {
  root.querySelectorAll('input[data-eh]').forEach(i => i.onchange = async () => { if (i.checked) await updateDoc(eintragRef(i.dataset.eh), { art: 'erledigt', erledigtAm: heute() }); });
  root.querySelectorAll('button[data-ee]').forEach(b => b.onclick = () => { merkerBearbeiten = b.dataset.ee; location.hash = '#/merker'; if (location.hash === '#/merker') route(); });
}
function eintraegeZurPflanze(p) {
  const l = eintraege.filter(e => e.bezug?.typ === 'pflanze' && e.bezug.id === p.id);
  return abschnitt('merk', `Merker <span class="badge">${l.length}</span>`, `<div class="karte">${l.length ? l.map(e => eintragHtml(e, false)).join('') : '<div class="leer">Noch keine Einträge zu dieser Pflanze.</div>'}<p><a class="btn sek" href="#/merker" data-neu-bezug="${esc(p.id)}">＋ Eintrag</a></p></div>`, l.length > 0);
}
let merkerBearbeiten = null;   // ID des Eintrags, der gerade im Formular bearbeitet wird
let merkerVorbelegung = null;  // z. B. { bezug: ... } beim Anlegen von der Pflanzenseite
function merkerSeite() {
  const e = eintraege.find(x => x.id === merkerBearbeiten) || null;
  const v = e || merkerVorbelegung || {};
  const bz = v.bezug ? v.bezug.typ + ':' + v.bezug.id : '';
  const offen = eintraege.filter(x => x.art === 'geplant').sort((a, b) => a.datum.localeCompare(b.datum));
  const fertig = eintraege.filter(x => x.art !== 'geplant').sort((a, b) => b.datum.localeCompare(a.datum));
  M(`<h1>📝 Merker</h1>
  <p class="klein">Eigene Einträge mit Datum, zum Beispiel „Rasen nachgesät“. Sie erscheinen im Kalender im jeweiligen Monat. Geplante Einträge kannst du später abhaken.</p>
  <form id="ef" class="karte grid"><h3>${e ? 'Eintrag bearbeiten' : 'Neuer Eintrag'}</h3>
    <label>Was?<input type="text" id="et" required placeholder="z. B. Rasen nachgesät" value="${esc(v.titel)}"></label>
    <div class="reihe"><label>Datum<input type="date" id="ed" required value="${esc(v.datum || heute())}"></label>
    <label>Art<select id="ea"><option value="erledigt" ${v.art !== 'geplant' ? 'selected' : ''}>Erledigt</option><option value="geplant" ${v.art === 'geplant' ? 'selected' : ''}>Geplant</option></select></label></div>
    <label>Gehört zu (freiwillig)<select id="eb"><option value="">Keine Zuordnung</option><option value="rasen:rasen" ${bz === 'rasen:rasen' ? 'selected' : ''}>🌾 Rasen</option>${plants.map(q => `<option value="pflanze:${esc(q.id)}" ${bz === 'pflanze:' + q.id ? 'selected' : ''}>${esc(q.name)}</option>`).join('')}</select></label>
    <label>Notiz<textarea id="ex">${esc(v.text)}</textarea></label>
    <div class="reihe"><button>${e ? 'Speichern' : 'Eintrag speichern'}</button>${e ? '<button type="button" class="sek" id="eabbr">Abbrechen</button><button type="button" class="rot" id="edel">Löschen</button>' : ''}</div></form>
  <h2>Geplant <span class="badge">${offen.length}</span></h2><div class="karte">${offen.length ? offen.map(x => eintragHtml(x)).join('') : '<div class="leer">Nichts geplant.</div>'}</div>
  <h2>Erledigt <span class="badge">${fertig.length}</span></h2><div class="karte">${fertig.length ? fertig.map(x => eintragHtml(x)).join('') : '<div class="leer">Noch keine Einträge.</div>'}</div>`);
  merkerVorbelegung = null;
  bindEintraege();
  document.getElementById('ef').onsubmit = async ev => {
    ev.preventDefault();
    const [typ, bid] = document.getElementById('eb').value.split(':');
    const bezug = typ === 'rasen' ? { typ, id: 'rasen', name: 'Rasen' } : typ ? { typ, id: bid, name: plants.find(q => q.id === bid)?.name || '' } : null;
    const art = document.getElementById('ea').value;
    const data = { titel: document.getElementById('et').value.trim(), datum: document.getElementById('ed').value, art, text: document.getElementById('ex').value.trim(), bezug };
    if (art === 'erledigt' && e?.art === 'geplant') data.erledigtAm = heute();
    const id = e ? e.id : 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    merkerBearbeiten = null;
    await setDoc(eintragRef(id), data, { merge: true });
  };
  if (e) {
    document.getElementById('eabbr').onclick = () => { merkerBearbeiten = null; route(); };
    document.getElementById('edel').onclick = async () => { if (confirm(`„${e.titel}“ wirklich löschen?`)) { merkerBearbeiten = null; await deleteDoc(eintragRef(e.id)); } };
  }
}
document.addEventListener('click', ev => { const a = ev.target.closest?.('a[data-neu-bezug]'); if (!a) return; const q = plants.find(x => x.id === a.dataset.neuBezug); merkerBearbeiten = null; merkerVorbelegung = { bezug: { typ: 'pflanze', id: q.id, name: q.name } }; });

// ---------- Kalender ----------
let kalMonat = new Date().getMonth() + 1, kalJahr = new Date().getFullYear();
function kalender() {
  const jahr = kalJahr;
  const key = `${jahr}-${String(kalMonat).padStart(2, '0')}`;
  const a = aufgabenFuerMonat(key, kalMonat);
  M(`<h1>📅 Kalender</h1><div class="reihe"><button class="sek" id="jm">‹</button><b>${jahr}</b><button class="sek" id="jp">›</button></div><div class="chips">${MONATE.map((m, i) => `<button data-m="${i + 1}" class="${kalMonat === i + 1 ? 'on' : ''}">${m.slice(0, 3)}</button>`).join('')}</div>
   <h2>${MONATE[kalMonat - 1]} ${jahr} <span class="badge">${a.filter(x => !x.fertig).length} offen</span></h2>
   ${a.length ? `<div class="karte">${aufgabenGruppiert(a.sort((u, v) => u.fertig - v.fertig || u.p.name.localeCompare(v.p.name, 'de')), key)}</div>` : '<div class="karte leer">Keine Aufgaben in diesem Monat.</div>'}`);
  const em = eintraege.filter(e => String(e.datum).startsWith(key));
  document.getElementById('m').insertAdjacentHTML('beforeend', `<h2>Eigene Einträge <span class="badge">${em.length}</span></h2><div class="karte">${em.length ? em.map(e => eintragHtml(e)).join('') : '<div class="leer">Keine eigenen Einträge in diesem Monat.</div>'}<p><a class="btn sek" href="#/merker">＋ Eintrag im Merker</a></p></div>`);
  const vm = plants.filter(p => (p.care?.vermehrung?.monate || []).includes(kalMonat));
  document.getElementById('m').insertAdjacentHTML('beforeend', `<h2>Vermehren im ${MONATE[kalMonat - 1]} <span class="badge">${vm.length}</span></h2>
    <div class="karte">${vm.length ? vm.map(p => `<div class="aufgabe"><span><b>${esc(p.care.vermehrung.methode)}</b><br><a class="klein" href="#/pflanze/${p.id}">${esc(p.name)}</a></span></div>`).join('') : '<div class="leer">Nichts zu vermehren in diesem Monat.</div>'}</div>`);
  document.querySelectorAll('.chips button').forEach(b => b.onclick = () => { kalMonat = +b.dataset.m; kalender(); });
  document.getElementById('jm').onclick = () => { kalJahr--; kalender(); };
  document.getElementById('jp').onclick = () => { kalJahr++; kalender(); };
  bindAufgaben(); bindEintraege();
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
   <div class="karte"><h3>Rasenflächen</h3>${fls.map((x, i) => `<div class="reihe fl"><input type="text" data-fn="${i}" value="${esc(x.name)}"><input type="number" min="1" data-fm="${i}" value="${x.m2}" style="max-width:90px"><span class="klein">m²</span><button class="sek" data-fd="${i}" ${fls.length < 2 ? 'disabled' : ''}>✕</button></div>`).join('')}
   <div class="reihe" style="margin-top:8px"><button class="sek" id="fadd">＋ Fläche</button><button id="fsv">Flächen speichern</button><span class="klein">Summe ${fls.reduce((t, x) => t + (+x.m2 || 0), 0)} m²</span></div>
   ${rasen.flaecheHinweis ? `<p class="klein">${esc(rasen.flaecheHinweis)}</p>` : ''}</div>
   <h2>Düngeplan ${rasen.planGueltigBis ? `<span class="klein">(gültig bis ${esc(rasen.planGueltigBis)}, Mengen je Fläche umgerechnet)</span>` : ''}</h2>
   ${planBlock}
   ${(rasen.planHinweise || []).length ? `<div class="karte"><ul class="klein">${rasen.planHinweise.map(h => `<li>${esc(h)}</li>`).join('')}</ul></div>` : ''}
   ${(rasen.widersprueche || []).length ? `<div class="karte warn"><h3>⚠️ Bitte prüfen</h3><ul>${rasen.widersprueche.map(h => `<li>${esc(h)}</li>`).join('')}</ul></div>` : ''}
   <details class="detail" data-auf="boden" ${rasenAuf.boden ? 'open' : ''}><summary><h2>Bodenanalyse</h2></summary>
   <div class="karte"><details class="filter"><summary>So liest du die Analyse</summary><div class="klein"><p><b>Klasse</b> zeigt, wie gut der Boden versorgt ist: A sehr niedrig, B niedrig, C anzustreben (das Ziel), D hoch, E sehr hoch. Bei A und B ist Düngen sinnvoll, bei D und E nicht.</p><p><b>mg/100 g</b> heißt Milligramm je 100 Gramm Boden. Der <b>pH-Wert</b> misst, wie sauer der Boden ist, <b>P</b> steht für Phosphor, <b>K</b> für Kalium, <b>Mg</b> für Magnesium. Das Optimum steht jeweils unter dem Wert.</p><p>Deine eigenen Eingaben hier ersetzen die Laborwerte nicht in der Datei, sie gelten nur in der App.</p></div></details><p class="klein">gemessen auf: <select id="bfl"><option value="">Fläche unbekannt</option>${fls.map(x => `<option value="${esc(x.id)}" ${b.flaecheId === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>${b.flaecheId ? '' : ' (' + esc(b.flaecheHinweis || 'nicht dokumentiert') + ')'}<br>${esc(b.labor || '')}${b.datum ? ' · Analysedatum ' + new Date(b.datum).toLocaleDateString('de-DE') : ''}${b.auftrag ? ' · Auftrag ' + esc(b.auftrag) : ''}<br>${esc(b.bodenart || '')}</p>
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
  <p class="klein meldung" id="msg" role="status">${esc(letzteMeldung)}</p>
  <div class="karte"><h3>Datensicherung</h3><p class="klein">Sichert alle Pflanzen mit Notizen, Pflegehinweisen, Merker-Einträgen, Aufgaben-Haken, eigenen Fotos und Beispielbildern sowie die Rasendaten in einer Datei.</p><button class="sek" id="exp">Alle Daten als Datei speichern</button>
  <p class="klein" style="margin-top:14px">Wiederherstellen aus einer Sicherungsdatei. Gleiche Pflanzen und die Rasendaten werden dabei ersetzt, du wirst vorher gefragt.</p><input type="file" accept=".json" id="rst"></div>
  <div class="karte"><h3>Standort für Frostwarnung</h3><div class="reihe"><input type="text" id="ort" value="${esc(c.ort)}" style="max-width:200px"><input type="number" step="0.0001" id="lat" value="${c.lat}" style="max-width:120px"><input type="number" step="0.0001" id="lon" value="${c.lon}" style="max-width:120px"><button id="sv">Speichern</button></div></div>
  ${fotoEinstellungenHtml(esc)}
  <div class="karte"><h3>Daten importieren</h3><p class="klein">Eine Datei mit Pflanzen, Pflegehinweisen, Vermehrung, Rasendaten und Beispielbildern. Eigene Eingaben, Fotos und Haken bleiben erhalten; mehrfaches Importieren ist unbedenklich.</p><input type="file" accept=".json" id="imp"></div>
  <div class="karte"><h3>Gelöschte Pflanzen</h3><p class="klein">Was du löschst, legt ein Import nicht wieder an. Das gilt auf allen Geräten. Eine Pflanze von Hand neu anzulegen oder aus einer Sicherung wiederherzustellen geht immer.</p>${geloescht.length ? geloescht.map(t => `<div class="reihe"><span>${esc(t.name)}</span><button class="sek" data-erlaube="${esc(t.id)}">Wieder zulassen</button></div>`).join('') : '<p class="klein">Keine.</p>'}</div>
  ${hilfeKarteHtml()}
  <div class="karte"><button class="sek" id="out">Abmelden</button></div>`);
  document.getElementById('sv').onclick = () => { localStorage.setItem('garten-cfg', JSON.stringify({ ort: ort.value, lat: +lat.value, lon: +lon.value })); ladeWetter(); setMsg('Gespeichert.'); };
  fotoEinstellungenBinden(setMsg);
  document.querySelectorAll('[data-erlaube]').forEach(bt => bt.onclick = async () => { await deleteDoc(doc(db, 'users', uid, 'geloescht', bt.dataset.erlaube)); setMsg('Wieder zugelassen: spätere Importe dürfen die Pflanze neu anlegen.'); });
  document.getElementById('out').onclick = () => signOut(auth);
  document.getElementById('exp').onclick = () => {
    const sicherung = { art: 'garten-sicherung', version: 4, datum: new Date().toISOString(), pflanzen: plants, rasen, geloescht, eintraege };
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(sicherung)], { type: 'application/json' })), download: `garten-sicherung-${new Date().toISOString().slice(0, 10)}.json` }); a.click();
    setMsg(`Gesichert: ${plants.length} Pflanzen, ${eintraege.length} Merker-Einträge${rasen ? ' und Rasendaten' : ''}.`);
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
    const frage = `Sicherung vom ${roh.datum ? new Date(roh.datum).toLocaleString('de-DE') : 'unbekanntem Datum'}: ${pf.length} Pflanzen${Array.isArray(roh.eintraege) ? ', ' + roh.eintraege.length + ' Merker-Einträge' : ''}${roh.rasen ? ' und Rasendaten' : ''}.\n\n${ersetzt} vorhandene Pflanzen${roh.rasen && rasen ? ' und die jetzigen Rasendaten' : ''} werden durch den Stand der Sicherung ersetzt. Pflanzen, die nur in der App stehen, bleiben erhalten.\n\nWiederherstellen?`;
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
    const ez = Array.isArray(roh.eintraege) ? roh.eintraege.filter(x => x && x.id) : [];
    for (let i = 0; i < ez.length; i += 400) { const eb = writeBatch(db); for (const { id, ...dd } of ez.slice(i, i + 400)) eb.set(eintragRef(id), dd); await eb.commit(); }
    msg.textContent = `Wiederhergestellt: ${pf.length} Pflanzen${ez.length ? ', ' + ez.length + ' Merker-Einträge' : ''}${roh.rasen ? ' und Rasendaten' : ''}.`;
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
        // Von Hand geänderte Angaben bleiben: eigene Pflegefelder, eigene/geänderte Aufgaben, bewusst entfernte Aufgaben
        const alt = new Map((t.tasks || []).map(a => [a.id, a]));
        const eigenF = eigenFelder(t.care), weg = new Set(t.aufgabenEntfernt || []);
        const care = Object.fromEntries(Object.entries(x.care || {}).filter(([k]) => !eigenF.includes(k) && k !== 'eigeneFelder'));
        const imp = (x.tasks || []).map((a, i) => ({ id: a.id || 't' + i, titel: a.titel, monate: a.monate || [], erledigt: alt.get(a.id || 't' + i)?.erledigt || {} }))
          .filter(a => !weg.has(a.id) && !alt.get(a.id)?.eigen);
        const tasks = [...imp, ...(t.tasks || []).filter(a => a.eigen)];
        await send(doc(db, 'users', uid, 'plants', t.id), { care, tasks }, 400); z.pflege++;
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

// ---------- Fotos vergrößern (Antippen öffnet die Großansicht, erneutes Antippen schließt sie) ----------
document.addEventListener('click', ev => {
  const img = ev.target.closest?.('.fotos img'); if (!img) return;
  const ov = document.createElement('div'); ov.className = 'lightbox';
  ov.innerHTML = `<img src="${img.src}" alt="${esc(img.alt)}"><span class="lb-x">✕</span>`;
  const zu = () => { ov.remove(); document.removeEventListener('keydown', esc_); };
  const esc_ = k => { if (k.key === 'Escape') zu(); };
  ov.onclick = zu; document.addEventListener('keydown', esc_); document.body.appendChild(ov);
});
