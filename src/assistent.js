// „Garten fragen“: KI-Assistent (Gemini über Firebase AI Logic). Er kennt die Pflanzen aus der App und fragt Details bei Bedarf selbst nach.
import { getAI, getGenerativeModel, GoogleAIBackend, Schema } from 'firebase/ai';
import { app } from './firebase.js';

// Günstiges, schnelles Modell. Aktuelle Namen: https://firebase.google.com/docs/ai-logic/models
const MODELL = 'gemini-3.5-flash-lite';
const MAX_FRAGEN_PRO_TAG = 30;      // eigene Obergrenze (Schutz vor Kosten), gilt je Gerät
const MAX_ANTWORT_TOKEN = 1024;
const MAX_WERKZEUG_RUNDEN = 4;

export const kiAn = () => localStorage.getItem('garten-ki') === '1';
export const kiSetzen = an => localStorage.setItem('garten-ki', an ? '1' : '0');

const heute = () => new Date().toISOString().slice(0, 10);
function zaehler() {
  const z = JSON.parse(localStorage.getItem('garten-ki-zaehler') || '{}');
  return z.tag === heute() ? z : { tag: heute(), n: 0 };
}
const zaehlen = () => { const z = zaehler(); z.n++; localStorage.setItem('garten-ki-zaehler', JSON.stringify(z)); };

const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MONATE = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

// Kurze Übersicht aller Pflanzen für den Systemtext (ohne Pflegedetails, die holt sich die KI bei Bedarf).
export function pflanzenUebersicht(plants) {
  return plants.map(p => `- ${p.name}${p.latin ? ` (${p.latin})` : ''}; ${p.liste || 'ohne Liste'}; ${p.standort || '?'}; ${p.count || 1}×${p.pflanzdatum ? `; seit ${p.pflanzdatum}` : ''}${p.notiz ? '; hat Notiz' : ''}`).join('\n');
}

// Details zu einzelnen Pflanzen, die die KI per Werkzeug anfordert.
export function pflanzenDetails(plants, namen) {
  const out = [];
  for (const n of (namen || []).slice(0, 5)) {
    const q = norm(n);
    const t = plants.filter(p => norm(p.name).includes(q) || norm(p.latin).includes(q) || (p.fruehereNamen || []).some(f => norm(f).includes(q))).slice(0, 4);
    if (!t.length) { out.push({ gesucht: n, treffer: 'keine Pflanze mit diesem Namen im Garten' }); continue; }
    for (const p of t) {
      const c = p.care || {};
      out.push({
        name: p.name, lateinisch: p.latin, liste: p.liste, standort: p.standort, anzahl: p.count || 1, pflanzdatum: p.pflanzdatum || null, notiz_von_peter: p.notiz || null,
        pflegehinweise: Object.keys(c).length ? {
          licht: c.licht, wasser: c.wasser, schnitt: c.schnitt, duengung: c.duengung, frosthaerte_grad: typeof c.frosthaerte === 'number' ? c.frosthaerte : null,
          besonderheiten: c.besonderheiten, giftig: c.giftig, quelle: c.quelle,
          geprueft: c.ki ? 'NEIN, von einer KI erstellt und nicht geprüft' : 'Quelle angegeben'
        } : 'keine Pflegehinweise hinterlegt',
        aufgaben_monate: (p.tasks || []).map(a => `${a.titel}: ${(a.monate || []).map(m => MONATE[m - 1].slice(0, 3)).join(', ')}`),
        vermehrung: c.vermehrung ? `${c.vermehrung.methode}, ${(c.vermehrung.monate || []).map(m => MONATE[m - 1].slice(0, 3)).join(', ')}` : null
      });
    }
  }
  return out;
}

export function systemText(ctx) {
  const plants = ctx.plants(), w = ctx.wetter(), jetzt = new Date();
  const offen = [];
  const mon = jetzt.getMonth() + 1;
  for (const p of plants) for (const a of p.tasks || []) if ((a.monate || []).includes(mon) && !(a.erledigt || {})[ctx.monatKey()]) offen.push(`${a.titel} (${p.name})`);
  return `Du bist „Garten fragen“, der Gartenassistent in Peters privater Garten-App. Antworte immer auf Deutsch, freundlich, kurz und konkret (meist unter 150 Wörter, Stichpunkte erlaubt).
Heute ist der ${jetzt.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}. Ort: ${ctx.cfg().ort}.
Wetter (tiefste Nachttemperatur der nächsten Tage): ${w ? w.map(x => `${x.tag}: ${Math.round(x.min)} °C`).join(', ') : 'nicht verfügbar'}.

REGELN
1. Nutze zuerst die Daten aus der App. Frage Details zu Pflanzen mit dem Werkzeug „pflanzen_details“ ab, bevor du über eine konkrete Pflanze von Peter etwas sagst. Erfinde keine Pflanzen, die nicht in der Liste stehen.
2. Kennzeichne die Herkunft jeder inhaltlichen Aussage: „📗 Aus deinen Pflegehinweisen“ (aus der App) oder „🤖 Allgemeines KI-Wissen, nicht geprüft“ (nicht aus der App).
3. Pflegehinweise mit „geprueft: NEIN“ sind selbst KI-erstellt. Nenne sie nie „geprüft“, sondern „KI-erstellt, noch nicht geprüft“.
4. Wenn du etwas nicht sicher weißt, sag das offen und rate nicht. Bei Giftigkeit für Kinder oder Haustiere oder bei Notfällen: Aussagen nie als sicher darstellen, auf den Giftnotruf bzw. den Tierarzt verweisen.
5. Bei Fragen, die nichts mit Garten, Pflanzen oder Rasen zu tun haben, lehne freundlich ab.
6. Du kannst nichts ändern oder speichern, nur beraten.

AUFGABEN DIESEN MONAT (noch offen): ${offen.length ? offen.slice(0, 60).join('; ') : 'keine'}

PFLANZEN IN PETERS GARTEN (${plants.length} Arten):
${pflanzenUebersicht(plants)}`;
}

const WERKZEUGE = [{
  functionDeclarations: [{
    name: 'pflanzen_details',
    description: 'Liefert Pflegehinweise, Standort, Pflanzdatum, Notizen und Aufgaben zu Pflanzen aus Peters Garten. Suche nach Namen oder lateinischem Namen (Teilwort genügt).',
    parameters: Schema.object({ properties: { namen: Schema.array({ items: Schema.string(), description: 'Bis zu 5 Pflanzennamen oder Suchwörter' }) } })
  }]
}];

let chat = null, chatKey = '';
function neuerChat(ctx) {
  const ai = getAI(app, { backend: new GoogleAIBackend() });
  const model = getGenerativeModel(ai, { model: MODELL, systemInstruction: systemText(ctx), tools: WERKZEUGE, generationConfig: { maxOutputTokens: MAX_ANTWORT_TOKEN, temperature: 0.4 } });
  return model.startChat();
}

async function frage(ctx, text) {
  // Neuer Chat, wenn sich Pflanzenzahl oder Tag geändert haben (Systemtext ist dann veraltet).
  const key = `${ctx.plants().length}|${heute()}`;
  if (!chat || key !== chatKey) { chat = neuerChat(ctx); chatKey = key; }
  let r = await chat.sendMessage(text);
  for (let i = 0; i < MAX_WERKZEUG_RUNDEN; i++) {
    const calls = r.response.functionCalls?.() || [];
    if (!calls.length) break;
    const antworten = calls.map(c => ({ functionResponse: { name: c.name, response: { ergebnis: pflanzenDetails(ctx.plants(), c.args?.namen) } } }));
    r = await chat.sendMessage(antworten);
  }
  return r.response.text() || 'Dazu habe ich keine Antwort bekommen.';
}

const html = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/^[*-] (.+)$/gm, '• $1').replace(/\n/g, '<br>');
const BEISPIELE = ['Was muss ich diese Woche im Garten tun?', 'Welche Pflanzen brauchen bei Frost Schutz?', 'Was passt neben den Lavendel?', 'Warum bekommt meine Hortensie braune Blätter?'];
let verlauf = [];   // { rolle: 'ich' | 'ki' | 'fehler', text }

export function assistentSeite(M, ctx) {
  const rest = Math.max(0, MAX_FRAGEN_PRO_TAG - zaehler().n);
  M(`<h1>💬 Garten fragen</h1>
    <div class="karte klein">Die KI kennt deine Pflanzen, Pflegehinweise, Notizen und das Wetter. Deine Frage und diese Daten (ohne Fotos) gehen zur Beantwortung an Google. Antworten können falsch sein, besonders „🤖 Allgemeines KI-Wissen“. Heute noch <b id="kirest">${rest}</b> Fragen möglich.</div>
    <div id="kichat">${verlauf.map(blase).join('')}</div>
    ${verlauf.length ? '' : `<div class="chips">${BEISPIELE.map(b => `<button data-b="${esc(b)}">${esc(b)}</button>`).join('')}</div>`}
    <form id="kif" class="reihe" style="margin-top:10px"><input type="text" id="kiq" placeholder="Frag etwas zu deinem Garten …" maxlength="500" autocomplete="off" style="flex:1"><button id="kisend">Senden</button></form>`);
  const senden = async text => {
    text = text.trim(); if (!text) return;
    if (zaehler().n >= MAX_FRAGEN_PRO_TAG) { verlauf.push({ rolle: 'fehler', text: `Das Tageslimit von ${MAX_FRAGEN_PRO_TAG} Fragen ist erreicht. Morgen geht es weiter.` }); return assistentSeite(M, ctx); }
    verlauf.push({ rolle: 'ich', text }); zaehlen();
    const box = document.getElementById('kichat');
    document.querySelector('.chips')?.remove();
    box.innerHTML = verlauf.map(blase).join('') + '<div class="karte klein" id="kiwart">Die KI denkt nach …</div>';
    document.getElementById('kisend').disabled = true; document.getElementById('kiq').value = '';
    try { verlauf.push({ rolle: 'ki', text: await frage(ctx, text) }); }
    catch (e) { verlauf.push({ rolle: 'fehler', text: fehlertext(e) }); }
    if (location.hash === '#/fragen') assistentSeite(M, ctx);
  };
  document.getElementById('kif').onsubmit = e => { e.preventDefault(); senden(document.getElementById('kiq').value); };
  document.querySelectorAll('[data-b]').forEach(b => b.onclick = () => senden(b.dataset.b));
  window.scrollTo(0, document.body.scrollHeight);
}
const blase = v => `<div class="karte" style="${v.rolle === 'ich' ? 'background:var(--gruen-l);margin-left:24px' : v.rolle === 'fehler' ? 'border-color:var(--frost)' : 'margin-right:12px'}">${html(v.text)}</div>`;
function fehlertext(e) {
  const m = String(e?.message || e);
  if (/app.?check|permission|403/i.test(m)) return 'Die KI-Funktion ist noch nicht freigeschaltet (Firebase AI Logic oder App Check fehlt). Details stehen in der Anleitung zum Einschalten.';
  if (/quota|429|resource/i.test(m)) return 'Das Kontingent der KI ist gerade aufgebraucht. Bitte später noch einmal versuchen.';
  if (/network|fetch|offline/i.test(m)) return 'Keine Verbindung. Die KI braucht Internet.';
  return 'Die KI konnte nicht antworten: ' + m.slice(0, 200);
}
