// Neue Pflanze per Foto erkennen (Pl@ntNet) und nach Bestätigung anlegen.
// Es wird nichts ohne Bestätigung gespeichert: erst Vorschläge, dann Formular, dann „Speichern“.
import { doc, setDoc, updateDoc } from 'firebase/firestore';

const SCHLUESSEL = 'garten-plantnet-key';
const URL_API = 'https://my-api.plantnet.org/v2/identify/all';
export const plantnetKey = () => (localStorage.getItem(SCHLUESSEL) || '').trim();

// Zustand bleibt beim Neuzeichnen der Seite (Firestore-Updates zeichnen die Seite neu) erhalten.
let st = { fotos: [], vorschau: [], status: 'start', treffer: [], wahl: 0, fehler: '', originale: [] };
const neu = () => { st = { fotos: [], vorschau: [], status: 'start', treffer: [], wahl: 0, fehler: '', originale: [] }; };

// Verkleinert ein Bild auf JPEG (Blob) für die Erkennung; Pl@ntNet skaliert ohnehin auf 1280 px.
async function alsJpeg(file, max = 1280) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const cv = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * s), height: Math.round(bmp.height * s) });
  cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
  return new Promise(res => cv.toBlob(res, 'image/jpeg', 0.9));
}

async function erkennen() {
  const key = plantnetKey();
  const fd = new FormData();
  for (const b of st.fotos) { fd.append('images', b, 'foto.jpg'); fd.append('organs', 'auto'); }
  const u = `${URL_API}?api-key=${encodeURIComponent(key)}&lang=de&nb-results=5&no-reject=true`;
  let r;
  try { r = await fetch(u, { method: 'POST', body: fd }); }
  catch { throw new Error('Keine Verbindung zu Pl@ntNet (offline, oder die Adresse der App ist bei Pl@ntNet nicht freigegeben). Bitte in den Schlüssel-Einstellungen bei my.plantnet.org „expose my API key“ ankreuzen und https://garten-app-78506.web.app unter „Authorized domains“ eintragen, ohne Pfad und ohne Schrägstrich am Ende.'); }
  if (r.status === 404) return [];
  if (r.status === 401 || r.status === 403) throw new Error('Pl@ntNet lehnt den Schlüssel ab. Bitte unter „Mehr“ prüfen und bei my.plantnet.org kontrollieren, ob „expose my API key“ angekreuzt und https://garten-app-78506.web.app als erlaubte Domain eingetragen ist.');
  if (r.status === 429) throw new Error('Das Tageslimit von Pl@ntNet (500 Erkennungen) ist erreicht. Morgen geht es wieder.');
  if (!r.ok) throw new Error(`Pl@ntNet-Fehler ${r.status}.`);
  const j = await r.json();
  return (j.results || []).map(x => ({
    score: x.score,
    latin: x.species?.scientificNameWithoutAuthor || '',
    namen: x.species?.commonNames || [],
    familie: x.species?.family?.scientificNameWithoutAuthor || ''
  })).filter(x => x.latin);
}

const binom = (norm, s) => norm(s).split(/\s+/).filter(w => !/^[x×]$/.test(w)).slice(0, 2).join(' ');

// ctx: { M, esc, norm, slug, db, getUid, getPlants, verkleinern }
export function fotoSeite(ctx) {
  const { M, esc, norm } = ctx;
  if (!plantnetKey()) {
    return M(`<p><a href="#/garten">← Garten</a></p><h1>📷 Pflanze per Foto erkennen</h1>
      <div class="karte warn">Für die Erkennung wird ein kostenloser Pl@ntNet-Schlüssel gebraucht. Er wird unter <a href="#/einstellungen">Mehr</a> eingetragen.</div>`);
  }
  const bild = (i, t) => `<img src="${st.vorschau[i]}" alt="" style="width:88px;height:88px;object-fit:cover;border-radius:10px">`;
  let h = `<p><a href="#/garten">← Abbrechen</a></p><h1>📷 Pflanze per Foto erkennen</h1>`;
  if (st.status === 'start' || st.status === 'laedt' || st.status === 'fehler') {
    h += `<div class="karte"><p class="klein">Am besten Blatt oder Blüte formatfüllend fotografieren, bis zu 5 Fotos derselben Pflanze. Die Fotos gehen zur Erkennung an Pl@ntNet (Frankreich, laut Anbieter wird nichts gespeichert). Gespeichert wird in der App erst, wenn du bestätigst.</p>
      <div class="reihe" style="flex-wrap:wrap">${st.vorschau.map((_, i) => bild(i)).join('')}</div>
      <div class="reihe" style="margin-top:10px"><label class="btn">📷 Foto aufnehmen<input type="file" accept="image/*" capture="environment" id="fk" hidden></label>
      <label class="btn sek">🖼 Aus Fotos wählen<input type="file" accept="image/*" multiple id="fg" hidden></label></div>
      ${st.fehler ? `<p class="warn karte">${esc(st.fehler)}</p>` : ''}
      ${st.fotos.length ? `<div class="reihe" style="margin-top:10px"><button id="go" ${st.status === 'laedt' ? 'disabled' : ''}>${st.status === 'laedt' ? 'Erkenne …' : '🔍 Erkennen'}</button><button class="sek" id="leer">Zurücksetzen</button></div>` : ''}</div>`;
  } else {
    const plants = ctx.getPlants();
    const t = st.treffer[st.wahl];
    if (!st.treffer.length) {
      h += `<div class="karte warn">Pl@ntNet hat keine Art erkannt. Mit einem weiteren Foto (Blatt, Blüte) nochmal versuchen, oder die Pflanze von Hand eintragen.</div>
        <div class="reihe"><button id="nochmal">Weitere Fotos</button><a class="btn sek" href="#/neu">Von Hand anlegen</a></div>`;
    } else {
      const vorh = x => plants.filter(p => binom(norm, p.latin) && binom(norm, p.latin) === binom(norm, x.latin));
      h += `<div class="reihe" style="flex-wrap:wrap">${st.vorschau.map((_, i) => bild(i)).join('')}</div><h2>Was ist das?</h2>
        <p class="klein">Vorschläge von Pl@ntNet. Meist wird die Art erkannt, nicht die Sorte. Bitte den passenden auswählen.</p>
        ${st.treffer.map((x, i) => `<label class="karte" style="display:block;${i === st.wahl ? 'border:2px solid #7bb36a' : ''}"><input type="radio" name="w" value="${i}" ${i === st.wahl ? 'checked' : ''}>
          <b>${esc(x.namen[0] || x.latin)}</b> <span class="badge">${Math.round(x.score * 100)} %</span><br><i class="klein">${esc(x.latin)}</i>${x.familie ? ` <span class="klein">· ${esc(x.familie)}</span>` : ''}
          ${vorh(x).length ? `<br><span class="klein">🌿 Schon im Garten: ${vorh(x).map(p => esc(p.name)).join(', ')}</span>` : ''}</label>`).join('')}
        <h2>Anlegen</h2>`;
      const ex = vorh(t);
      const mitPflege = ex.find(p => p.care && Object.keys(p.care).length);
      h += `<form id="ff" class="grid">
        <label>Name<input type="text" id="fn" value="${esc(t.namen[0] || t.latin)}" required></label>
        <label>Lateinischer Name<input type="text" id="fl" value="${esc(t.latin)}"></label>
        <div class="reihe"><label>Anzahl<input type="number" id="fc" min="1" value="1"></label>
        <label>Standort<select id="fs">${['Beet', 'Topf', 'Zimmer'].map(o => `<option>${o}</option>`).join('')}</select></label></div>
        <label>Liste<input type="text" id="fli" value=""></label>
        ${mitPflege ? `<label class="aufgabe"><input type="checkbox" id="fp" checked><span>Pflegehinweise und Aufgaben von „${esc(mitPflege.name)}“ übernehmen (gleiche Art)</span></label>`
          : '<p class="klein">Für diese Art gibt es im Garten noch keine Pflegehinweise. Sie fehlen auf der Pflanzenseite, bis sie unter „Mehr → Daten importieren“ ergänzt werden.</p>'}
        <div class="reihe"><button>Pflanze anlegen</button>${ex.length ? `<button type="button" class="sek" id="zu">Foto zu „${esc(ex[0].name)}“ hinzufügen</button>` : ''}<button type="button" class="sek" id="nochmal">Neue Aufnahme</button></div></form>`;
    }
  }
  M(h);

  const lies = async files => {
    for (const f of files) { if (st.fotos.length >= 5) break; st.fotos.push(await alsJpeg(f)); st.vorschau.push(await ctx.verkleinern(f, 300)); st.originale.push(f); }
    st.fehler = ''; fotoSeite(ctx);
  };
  const $ = id => document.getElementById(id);
  if ($('fk')) $('fk').onchange = e => lies([...e.target.files]);
  if ($('fg')) $('fg').onchange = e => lies([...e.target.files]);
  if ($('leer')) $('leer').onclick = () => { neu(); fotoSeite(ctx); };
  if ($('nochmal')) $('nochmal').onclick = () => { neu(); fotoSeite(ctx); };
  if ($('go')) $('go').onclick = async () => {
    st.status = 'laedt'; st.fehler = ''; fotoSeite(ctx);
    try { st.treffer = await erkennen(); st.wahl = 0; st.status = 'treffer'; }
    catch (err) { st.status = 'fehler'; st.fehler = err.message; }
    fotoSeite(ctx);
  };
  document.querySelectorAll('input[name=w]').forEach(r => r.onchange = () => { st.wahl = +r.value; fotoSeite(ctx); });
  if ($('ff')) {
    const t = st.treffer[st.wahl];
    const ex = ctx.getPlants().filter(p => binom(norm, p.latin) && binom(norm, p.latin) === binom(norm, t.latin));
    const db = ctx.db, uid = ctx.getUid();
    const foto = async () => ctx.verkleinern(st.originale[0]);
    $('ff').onsubmit = async e => {
      e.preventDefault();
      const fotos = [await foto()];
      const data = { name: $('fn').value.trim(), latin: $('fl').value.trim(), count: +$('fc').value || 1, standort: $('fs').value, liste: $('fli').value.trim(), notiz: '', pflanzdatum: '', fotos,
        erkennung: { dienst: 'Pl@ntNet', art: t.latin, wahrscheinlichkeit: Math.round(t.score * 100), datum: new Date().toISOString().slice(0, 10) } };
      const quelle = $('fp')?.checked && ex.find(p => p.care && Object.keys(p.care).length);
      if (quelle) {
        data.care = quelle.care;
        data.tasks = (quelle.tasks || []).map(({ erledigt, ...a }) => a);
      }
      const id = ctx.slug(data.latin || data.name) + '-' + Date.now().toString(36);
      await setDoc(doc(db, 'users', uid, 'plants', id), data);
      neu(); location.hash = '#/pflanze/' + id;
    };
    if ($('zu')) $('zu').onclick = async () => {
      const p = ex[0];
      if ((p.fotos || []).length >= 5) return alert('Maximal 5 Fotos je Pflanze.');
      await updateDoc(doc(db, 'users', uid, 'plants', p.id), { fotos: [...(p.fotos || []), await foto()] });
      neu(); location.hash = '#/pflanze/' + p.id;
    };
  }
}

// Karte für „Mehr“: Schlüssel eintragen
export function fotoEinstellungenHtml(esc) {
  return `<div class="karte"><h3>📷 Pflanzenerkennung (Pl@ntNet)</h3>
    <p class="klein">Kostenloser Schlüssel von <a href="https://my.plantnet.org" target="_blank" rel="noopener">my.plantnet.org</a> (Konto anlegen, API-Schlüssel kopieren). Kostenlos bis 500 Erkennungen pro Tag, darüber gibt es nur eine Fehlermeldung, keine Kosten. Der Schlüssel wird nur auf diesem Gerät gespeichert.</p>
    <p class="klein"><b>Einmalig bei Pl@ntNet einstellen</b> (Konto → Schlüssel-Einstellungen): „expose my API key“ ankreuzen und unter „Authorized domains“ genau <b>https://garten-app-78506.web.app</b> eintragen, ohne Pfad und ohne Schrägstrich am Ende. Anfragen von anderen Adressen werden dann abgewiesen, der Schlüssel ist also auch im Browser geschützt.</p>
    <div class="reihe"><input type="text" id="pnk" value="${esc(plantnetKey())}" placeholder="API-Schlüssel" autocomplete="off" autocapitalize="off"><button id="pns">Speichern</button></div></div>`;
}
export function fotoEinstellungenBinden(setMsg) {
  const b = document.getElementById('pns'); if (!b) return;
  b.onclick = () => { localStorage.setItem(SCHLUESSEL, document.getElementById('pnk').value.trim()); setMsg('Pl@ntNet-Schlüssel gespeichert.'); };
}
