'use strict';
/* Changer de version en pleine partie : ce que tu as entré te suit, et « Nouvelle partie » vaut pour les deux. */
(() => {
  const CLES = {2: 'boussole-tft-3', 3: 'boussole-tft-v3'}, MAIN = ['own', 'comp', 'done', 'augs', 'offre', 'stage'];
  const nav = document.querySelector('.vrs'), ici = nav.dataset.v;
  const lire = v => { try { return JSON.parse(localStorage.getItem(CLES[v])) || {}; } catch (e) { return {}; } };
  const ecrire = (v, x) => { try { localStorage.setItem(CLES[v], JSON.stringify(x)); } catch (e) {} };
  const suivre = e => {
    const a = e.target.closest('a[data-v]'), x = lire(ici); if (!a || a.dataset.v === ici) return;
    if (!['own', 'comp', 'done', 'augs'].some(k => Object.keys(x[k] || {}).length)) return;      // rien d'entré ici : on n'efface pas l'autre
    const y = lire(a.dataset.v); for (const k of MAIN) if (k in x) y[k] = x[k]; ecrire(a.dataset.v, y);
  };
  nav.addEventListener('click', suivre); nav.addEventListener('auxclick', suivre);
  document.getElementById('clear').addEventListener('click', () => {
    for (const v in CLES) if (v !== ici && localStorage.getItem(CLES[v])) { const y = lire(v); for (const k of [...MAIN, 'pin']) delete y[k]; ecrire(v, y); }
  });
})();
