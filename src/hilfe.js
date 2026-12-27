// Hilfe und Verfahrensdokumentation: Die Texte stehen als Markdown in docs/ und werden hier schlicht dargestellt.
import hilfeText from '../docs/hilfe.md?raw';
import verfahrenText from '../docs/verfahrensdokumentation.md?raw';

export const VERSION = __APP_VERSION__;
export const BAUDATUM = __BUILD_DATE__;
export const versionText = () => `Version ${VERSION} · ${BAUDATUM.split('-').reverse().join('.')}`;

const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inline = s => esc(s)
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
  .replace(/`(.+?)`/g, '<code>$1</code>')
  .replace(/(https:\/\/[^\s<)]+[^\s<).,])/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');

function markdown(t) {
  let out = '', liste = false;
  const zu = () => { if (liste) { out += '</ul>'; liste = false; } };
  for (const z of t.split('\n')) {
    if (z.startsWith('- ')) { if (!liste) { out += '<ul>'; liste = true; } out += `<li>${inline(z.slice(2))}</li>`; continue; }
    zu();
    if (z.startsWith('# ')) out += `<h1>${inline(z.slice(2))}</h1>`;
    else if (z.startsWith('## ')) out += `<h2>${inline(z.slice(3))}</h2>`;
    else if (z.trim()) out += `<p>${inline(z)}</p>`;
  }
  zu();
  return out;
}

export function hilfeSeite(M) {
  M(`<div class="doku">${markdown(hilfeText)}<p class="klein">${versionText()}</p><p><a class="btn sek" href="#/einstellungen">Zurück zu Mehr</a></p></div>`);
}
export function verfahrenSeite(M) {
  M(`<div class="doku">${markdown(verfahrenText)}<p class="klein">${versionText()}</p><p><a class="btn sek" href="#/einstellungen">Zurück zu Mehr</a></p></div>`);
}
export const hilfeKarteHtml = () => `<div class="karte"><h3>Hilfe und Info</h3><div class="reihe"><a class="btn sek" href="#/hilfe">Hilfe</a><a class="btn sek" href="#/verfahren">Verfahrensdokumentation</a></div><p class="klein" style="margin-top:10px">${versionText()}</p></div>`;
