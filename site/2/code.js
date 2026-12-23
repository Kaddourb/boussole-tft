'use strict';
/* Code d'équipe : le texte à coller dans le planificateur d'équipe de TFT.
   Format du jeu : « 02 », puis 10 emplacements de 3 chiffres hexadécimaux (000 = vide), puis « TFTSet19 ».
   Le numéro de chaque champion est dans data.js (units[...].code). Le code contient les champions,
   pas les objets ni les étoiles : le jeu ne le permet pas. */
(function () {
  const MAX = 10, ICONE = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 5.5v-3h8v8h-3M2.5 5.5h8v8h-8z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>';
  const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c]);

  function code(D, unites) {
    const n = [...new Set(unites)].map(u => D.units[u]?.code);
    if (!n.length || n.length > MAX || n.some(x => !x)) return '';
    return '02' + n.map(x => x.toString(16).padStart(3, '0')).join('').padEnd(3 * MAX, '0') + D.meta.set;
  }
  // nom : ce qui est copié (« JAXDD, niveau 5 »). texte vide = icône seule.
  function bouton(D, unites, nom, texte = '') {
    const c = code(D, unites);
    return c ? `<button type="button" class="cpc${texte ? '' : ' ic'}" data-code="${c}" data-nom="${esc(nom)}" title="Copier le code d'équipe (${esc(nom)})" aria-label="Copier le code d'équipe : ${esc(nom)}">${ICONE}${texte ? `<span>${esc(texte)}</span>` : ''}</button>` : '';
  }

  async function copier(t) {
    try { await navigator.clipboard.writeText(t); return true; } catch (e) { /* page ouverte en fichier, vieux navigateur */ }
    const z = document.createElement('textarea'), avant = document.activeElement;
    z.value = t; z.style.cssText = 'position:fixed;top:0;left:0;opacity:0'; document.body.append(z); z.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
    z.remove(); avant?.focus?.({preventScroll: true}); return ok;
  }
  let msg, fin;
  function dire(html) {
    if (!msg) { msg = document.createElement('div'); msg.className = 'cpm'; msg.setAttribute('role', 'status'); document.body.append(msg); }
    msg.innerHTML = html; msg.classList.add('on'); clearTimeout(fin); fin = setTimeout(() => msg.classList.remove('on'), 4000);
  }
  // en capture : copier ne doit pas déplier la compo sous le bouton
  document.addEventListener('click', async e => {
    const b = e.target.closest?.('[data-code]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    if (await copier(b.dataset.code)) {
      b.classList.add('ok'); setTimeout(() => b.classList.remove('ok'), 1600);
      dire(`<b>Code copié : ${esc(b.dataset.nom)}.</b> Dans TFT, colle-le dans le planificateur d'équipe.`);
    } else dire(`Copie bloquée par le navigateur. Voici le code : <code>${esc(b.dataset.code)}</code>`);
  }, true);

  const css = document.createElement('style');
  css.textContent = `.cpc{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:0;background:#332a42;color:#f4eff8;border-radius:99px;padding:0 13px;min-height:32px;font:600 13px/1 Figtree,system-ui,sans-serif;white-space:nowrap;cursor:pointer}
.cpc svg{width:14px;height:14px;flex:none}.cpc:hover{background:#463a5a}.cpc.ok,.cpc.ok:hover{background:#d4ff3a;color:#140c16}
.cpc.ic{padding:0;width:32px;min-height:32px;border-radius:9px;align-self:center;margin-left:4px}
.pl .cpc{margin-top:8px}.oa .cpc{min-height:38px;font-size:14px;font-weight:700}
.cpm{position:fixed;left:50%;bottom:22px;transform:translate(-50%,20px);background:#f4eff8;color:#140c16;padding:12px 18px;border-radius:12px;font:15px/1.4 Figtree,system-ui,sans-serif;max-width:min(560px,92vw);box-shadow:0 8px 30px #000a;opacity:0;visibility:hidden;transition:.18s;z-index:99}
.cpm.on{opacity:1;visibility:visible;transform:translate(-50%,0)}.cpm code{user-select:all;overflow-wrap:anywhere}
@media(prefers-reduced-motion:reduce){.cpm{transition:none}}`;
  document.head.append(css);
  window.CODE = {code, bouton};
})();
