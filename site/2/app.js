'use strict';
/* Boussole TFT 2 : affichage. Les calculs sont dans moteur.js, les règles du jeu dans regles.js.
   Données : window.BOUSSOLE (data/data.js) et window.BOUSSOLE_IMG (data/images.js),
   écrites par mettre_a_jour.py. */
(function () {
  const D = window.BOUSSOLE, R = window.REGLES;
  const $ = s => document.querySelector(s);
  if (!D || !D.comps) { $('#err').hidden = false; $('#main').hidden = true; return; }
  const M = window.MOTEUR(D, R);

  /* ------------------------------------------------------------ outils */
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const nf = (x, d = 1) => Number(x).toLocaleString('fr-FR', {minimumFractionDigits: d, maximumFractionDigits: d});
  const pc = x => Math.round(x * 100) + ' %';
  const U = D.units, T = D.traits, IT = D.items, AG = D.augs;
  const IMG = new Set(window.BOUSSOLE_IMG || []);
  const KEY = 'boussole-tft-3';       // clé différente de l'ancienne Boussole : les deux peuvent cohabiter
  const STYLE = {reroll1: 'Reroll 1 PO', reroll2: 'Reroll 2 PO', reroll3: 'Reroll 3 PO', fast8: 'Fast 8', fast9: 'Fast 9', std: 'Standard'};
  const DIFF = {EASY: 'facile', MEDIUM: 'moyenne', HARD: 'difficile'};
  const RANKN = {tous: 'Tous rangs', platine: 'Platine+', diamant: 'Diamant+', master: 'Master+'};
  const RAR = ['', 'Argent', 'Or', 'Prismatique'];
  const ETAT = ['Rien encore', 'Début de piste', 'En bonne voie', 'Bien lancé'];
  const LOCK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 7V5a4 4 0 0 1 8 0v2h1v8H3V7zm2 0h4V5a2 2 0 0 0-4 0z"/></svg>';
  const CHEV = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2"/></svg>';
  const src = p => IMG.has(p) ? 'img/' + p : '';
  const uname = u => U[u]?.name || u;
  const court = u => uname(u).replace(/\s*\(.*\)$/, '');
  const shortName = u => { const n = court(u); return n.length > 12 ? n.split(' ')[0] : n; };
  const iname = i => IT[i]?.name || i;
  const stars = n => n >= 2 ? '★'.repeat(n) : '';
  const nb = n => `<i class="nb n${n}">${n}</i>`;
  const nbs = a => a.map(nb).join('');

  /* Vignette d'unité : le cadre garde la couleur du coût, même grisée. */
  function tile(u, o = {}) {
    const x = U[u]; if (!x) return '';
    const cls = ['uc', 'k' + x.cost, o.have ? 'have' : '', o.cls || ''].join(' ');
    return `<span class="${cls}" data-tu="${esc(u)}">${o.st >= 2 ? `<span class="st s${o.st}">${stars(o.st)}</span>` : ''}<img src="${esc(src('u/' + u + '.webp'))}" alt="${esc(o.alt ?? x.name)}" loading="lazy">${o.pour?.length ? `<span class="pp">${nbs(o.pour)}</span>` : ''}${o.lock && x.unlock ? `<span class="lk"${x.unlockLvl ? ` title="Niveau ${esc(x.unlockLvl)} requis"` : ''}>${x.unlockLvl ? `<small>${esc(x.unlockLvl)}</small>` : LOCK}</span>` : ''}</span>`;
  }
  const iimg = (i, cls = '') => `<img class="${cls}" src="${esc(src('i/' + i + '.webp'))}" alt="${esc(iname(i))}" data-ti="${esc(i)}" loading="lazy">`;
  const ORD = window.OBJETS({D, M, etat: () => S, esc, src, tile, iimg, court, iname});
  document.addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.classList.add('noimg'); }, true);

  /* ---------------------------------------------------------- état */
  const VIDE = {own: [], comp: {}, done: {}, augs: [], offre: [], pin: null, stage: 2};
  let S = {...VIDE, rank: 'platine', sort: 'best', style: '', minT: '', showx: false, open: [], view: 'cap', moment: null};
  try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  S.own = (S.own || []).filter(o => U[o.u]);
  for (const k of ['comp', 'done']) for (const i of Object.keys(S[k] || {})) if (!IT[i]) delete S[k][i];
  S.augs = (S.augs || []).filter(a => AG[a]); S.offre = (S.offre || []).filter(a => AG[a]);
  if (!M.C.some(c => c.id === S.pin)) S.pin = null;
  if (!D.meta.boards[S.rank]) S.rank = 'platine';
  const hist = [];
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} };
  const snap = () => { const {own, comp, done, augs, offre, pin, stage} = S; hist.push(JSON.stringify({own, comp, done, augs, offre, pin, stage})); if (hist.length > 60) hist.shift(); $('#undo').disabled = false; };
  const hasInput = () => S.own.length > 0 || Object.keys(S.comp).length > 0 || Object.keys(S.done).length > 0 || S.augs.length > 0;

  let X = {};      // tout ce qui est calculé pour l'état courant
  function calcul() {
    const list = M.classer(S), opts = M.options(S, 3, list);
    X = {list, opts, own: new Map(S.own.map(o => [o.u, o]))};
  }

  /* ---------------------------------------------------------- colonne de gauche */
  const UNITS = Object.entries(U).map(([id, u]) => ({id, ...u, key: norm(u.name + ' ' + u.traits.map(t => T[t]?.name || '').join(' ')), nk: norm(u.name)}))
    .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name, 'fr'));
  const COSTS = [...new Set(UNITS.map(u => u.cost))].sort((a, b) => a - b);

  function requete() {        // « jax 2 » ou « jax** » → {q:'jax', s:2}
    const m = norm($('#q').value.trim()).match(/^(.*?)\s*(?:([123])|(\*{1,3}))?$/);
    return {q: m[1].trim(), s: m[2] ? +m[2] : m[3] ? m[3].length : 1};
  }
  function trouve(q) {
    if (!q) return [];
    const r = u => u.nk === q ? 0 : u.nk.startsWith(q) ? 1 : u.nk.split(/[\s'-]/).some(w => w.startsWith(q)) ? 2 : u.nk.includes(q) ? 3 : u.key.includes(q) ? 4 : 9;
    return UNITS.map(u => ({u, r: r(u)})).filter(x => x.r < 9).sort((a, b) => a.r - b.r || a.u.cost - b.u.cost).map(x => x.u);
  }

  function renderUnits() {
    const {q} = requete(), hit = q ? trouve(q) : UNITS, ok = new Set(hit.map(u => u.id)), first = q ? hit[0]?.id : null;
    const petit = S.stage === 2 ? 4 : 9;       // au stage 2, les 4 PO et plus passent en petit
    $('#units').innerHTML = COSTS.map(k => {
      const us = UNITS.filter(u => u.cost === k && ok.has(u.id));
      if (!us.length) return '';
      const od = R.odds[{2: 5, 3: 6, 4: 8}[S.stage]][k - 1];
      return `<div class="grp k${k}"><i></i>${k === 7 ? 'Spéciaux (7 PO)' : k + ' PO'}${od ? `<small>${od} % du shop au niveau ${ {2: 5, 3: 6, 4: 8}[S.stage]}</small>` : ''}</div><div class="grid${k >= petit && !q ? ' gs' : ''}">${us.map(u => {
        const o = X.own.get(u.id);
        return `<button type="button" class="u${o ? ' on' : ''}${u.id === first ? ' hit' : ''}" data-add="${esc(u.id)}" aria-label="${esc(u.name)}${o ? ', ' + o.s + ' étoile(s)' : ''}">${tile(u.id, {st: o?.s, have: !!o, lock: true, alt: '', pour: M.sert(u.id, X.opts, S.stage)})}<b>${esc(u.name)}</b></button>`;
      }).join('')}</div>`;
    }).join('') || '<p class="hint">Aucun champion ne correspond.</p>';
  }

  function renderMine() {
    $('#mine').innerHTML = S.own.length ? S.own.map(o => `
      <div class="chip">
        <button type="button" class="eqb" data-up="${esc(o.u)}" aria-label="${esc(uname(o.u))}, ${o.s} étoile(s) : clic pour changer les étoiles">${tile(o.u, {st: o.s})}</button>
        <button type="button" class="x" data-del="${esc(o.u)}" aria-label="Retirer ${esc(uname(o.u))}">×</button>
      </div>`).join('') : '<span class="ph">Rien pour l\'instant. Ajoute tes unités, banc compris : clique-les, ou tape leur nom.</span>';
    const cnt = {};
    for (const o of S.own) for (const t of U[o.u].traits) if (!T[t]?.unique) cnt[t] = (cnt[t] || 0) + 1;
    $('#traits').innerHTML = Object.entries(cnt).map(([t, n]) => {
      const bps = T[t]?.bps || []; let lvl = -1; bps.forEach((b, i) => { if (n >= b) lvl = i; });
      return {t, n, lvl, next: bps.find(b => b > n), sty: lvl >= 0 ? T[t].sty[lvl] : 0};
    }).filter(x => x.lvl >= 0 || x.n >= 2).sort((a, b) => b.lvl - a.lvl || b.n - a.n).slice(0, 8)
      .map(x => `<span class="tr ${x.lvl >= 0 ? 'on s' + x.sty : ''}" data-tt="${esc(x.t)}" data-tn="${x.n}"><i><img src="${esc(src('t/' + x.t + '.webp'))}" alt=""></i><b>${x.n}</b>${x.next ? '/' + x.next : ''} ${esc(T[x.t].name)}</span>`).join('');
  }

  const DONE_LIST = Object.keys(IT).filter(i => !M.EMB[i] && (IT[i].kind === 'craft' || IT[i].kind === 'emblem' || M.C.some(c => c.needItem === i)) && IMG.has('i/' + i + '.webp'))
    .sort((a, b) => (IT[a].kind === 'emblem') - (IT[b].kind === 'emblem') || iname(a).localeCompare(iname(b), 'fr'));
  const traitDe = i => T[M.EMB[i]]?.name || iname(i);
  const EMB_LIST = Object.keys(M.EMB).filter(i => IMG.has('i/' + i + '.webp')).sort((a, b) => traitDe(a).localeCompare(traitDe(b), 'fr'));
  function renderItems() {
    $('#embs').innerHTML = EMB_LIST.map(k => `<button type="button" data-d="${esc(k)}" data-n="${S.done[k] || 0}" aria-label="${esc(iname(k))} : ${S.done[k] || 0}">${iimg(k)}</button>`).join('');
    $('#cmp').innerHTML = M.COMPOSANTS.map(k => `<button type="button" data-c="${esc(k)}" data-n="${S.comp[k] || 0}" aria-label="${esc(iname(k))} : ${S.comp[k] || 0}">${iimg(k)}</button>`).join('');
    $('#done').innerHTML = DONE_LIST.map(k => `<button type="button" class="${IT[k].kind === 'emblem' ? 'em' : ''}" data-d="${esc(k)}" data-n="${S.done[k] || 0}" aria-label="${esc(iname(k))} : ${S.done[k] || 0}">${iimg(k)}</button>`).join('');
    const nd = Object.entries(S.done).reduce((a, [i, b]) => a + (M.EMB[i] ? 0 : b), 0);
    $('#donecount').textContent = nd ? `(${nd})` : '';
  }
  const suggestions = (q, sauf) => Object.entries(AG).filter(([id, a]) => !sauf.includes(id) && norm(a.name).includes(q))
    .sort((a, b) => norm(b[1].name).startsWith(q) - norm(a[1].name).startsWith(q)).slice(0, 8)
    .map(([id, a]) => `<button type="button" role="option" data-aa="${esc(id)}" data-ta="${esc(id)}"><img src="${esc(src('g/' + id + '.webp'))}" alt="">${esc(a.name)} <small>${RAR[a.tier] || ''}</small></button>`).join('');
  function renderAugs() {
    $('#augchips').innerHTML = S.augs.map(a => `<button type="button" data-ra="${esc(a)}" data-ta="${esc(a)}" aria-label="Retirer ${esc(AG[a]?.name)}">${esc(AG[a]?.name || a)}</button>`).join('');
    const q = norm($('#augq').value.trim());
    $('#augsug').innerHTML = q.length < 2 ? '' : suggestions(q, S.augs);
  }

  /* ---------------------------------------------------------- morceaux communs */
  const traitBadges = (c, p) => (p ? p.tl : c.tlist).map(x => `<span class="trb s${x.sty}" data-tt="${esc(x.t)}" data-tn="${x.n}"><i><img src="${esc(src('t/' + x.t + '.webp'))}" alt="${esc(T[x.t]?.name || '')}"></i><b>${x.n}</b></span>`).join('');
  const tierB = c => c.tier ? `<span class="tier t${esc(c.tier)}" title="Rang TFTAcademy">${esc(c.tier)}</span>` : '<span class="tier tM" title="Compo sans guide d\'expert">–</span>';
  const cop = (us, nom, texte) => window.CODE ? CODE.bouton(D, us, nom, texte) : '';
  const guide = c => c.slug ? `<a class="lnk" href="https://tftacademy.com/tierlist/comps/${encodeURIComponent(c.slug)}" target="_blank" rel="noopener">Guide TFTAcademy ↗</a>`
    : '<a class="lnk" href="https://www.metatft.com/comps" target="_blank" rel="noopener">MetaTFT ↗</a>';
  function roleLabels(c) {          // « carry 1 », « carry 2 », « tank 1 »… dans l'ordre de priorité des objets
    const lab = new Map(), rg = u => 'ctd'.indexOf(c.ord?.h.find(h => h[0] === u)?.[1] || 'x'), tk = u => (U[u].role || '').startsWith('Tank'); let nc = 0, nt = 0;
    for (const f of [...c.F.values()].sort((a, b) => (rg(b.u) >= 0) - (rg(a.u) >= 0) || (rg(a.u) >= 0 ? rg(a.u) - rg(b.u) : 0) || M.ROLE_W[b.role] - M.ROLE_W[a.role] || b.its.length - a.its.length)) {
      if (rg(f.u) >= 0) { const t = rg(f.u) === 1 || rg(f.u) === 2 && tk(f.u); lab.set(f.u, t ? ['tank', 'tank ' + (++nt)] : ['carry', 'carry ' + (++nc)]); }
      else if (f.role === 'main' || f.role === 'carry') lab.set(f.u, ['carry', 'carry ' + (++nc)]);
      else if (f.role === 'tank') lab.set(f.u, ['tank', 'tank ' + (++nt)]);
    }
    return lab;
  }
  // board final : rôle au-dessus, nom puis objets dessous. Avec un plan d'emblèmes : plateau adapté, emblèmes sur leur porteur
  function finalHTML(c, p) {
    const lab = roleLabels(c), porte = u => p ? p.det.filter(e => e.s && e.sur.includes(u)).map(e => e.i) : [];
    const l = p ? p.us.map(u => c.F.get(u) || {u, t: 0, its: [], role: 'unit'}) : [...c.F.values()];
    return `<span class="mini">${l.sort((a, b) => U[a.u].cost - U[b.u].cost || M.ROLE_W[b.role] - M.ROLE_W[a.role]).map(f => {
      const l = lab.get(f.u), have = X.own.has(f.u), em = porte(f.u), entre = p && !c.F.has(f.u);
      return `<span class="cu${have ? ' have' : ''}${entre ? ' in' : ''}"><span class="rl ${l ? l[0] : ''}">${l ? l[1] : entre ? 'entre' : ''}</span>${tile(f.u, {have, st: f.t, alt: ''})}<span class="un" data-tu="${esc(f.u)}">${esc(shortName(f.u))}</span><span class="ci">${em.map(i => iimg(i, 'emi')).join('')}${f.its.slice(0, 3 - em.length).map(i => iimg(i)).join('')}</span></span>`;
    }).join('')}</span>`;
  }
  function statTitle(c, s) {
    const a = s.raw ? `MetaTFT ${nf(s.raw.avg, 2)}` : '', b = s.og ? `OP.GG ${nf(s.og.avg, 2)}` : '';
    return `${RANKN[S.rank]}, ${D.meta.days} derniers jours. ${[a, b].filter(Boolean).join(' · ')}${a && b ? ' (moyenne des deux)' : ''}${c.j < .7 ? '. Compo approchante' : ''}`;
  }
  const plus = v => v >= 1.1 ? '+++' : v >= .5 ? '++' : v >= .12 ? '+' : v <= -.3 ? '−−' : v <= -.12 ? '−' : '·';
  /* emblèmes : « +0,5 place » = on finit en moyenne une demi-place plus haut */
  const gp = d => `${d < 0 ? '+' : '−'}${nf(Math.abs(d), 1)} place`;
  const etl = (n, t) => `${n}${T[t].stars ? '★' : ''} ${T[t].name}`;
  const de = n => (/^[AEIOUÉÈ]/.test(n) ? 'd\'' : 'de ') + n;
  const liste = l => l.length > 1 ? l.slice(0, -1).join(', ') + ' et ' + l[l.length - 1] : l[0] || '';
  // « 7 Ionic Spark (6 + l'emblème), sur Miss Fortune »
  const embTxt = e => !e.s ? 'n\'active aucun palier ici' : `${etl(e.s, e.t)} (${e.n}${T[e.t].stars ? '★' : ''} + ${e.k > 1 ? 'tes ' + e.k + ' emblèmes' : 'l\'emblème'})${e.sur.length ? `, sur ${e.sur.map(court).join(' et ')}` : ''}`;
  // les échanges par rapport au plateau du guide
  const echange = p => !p.plus.length ? '' : `${liste(p.plus.map(court))} ${p.plus.length > 1 ? 'entrent' : 'entre'} à la place ${de(liste(p.moins.map(court)))}`;
  // autour de qui jouer, et ce que font les vrais joueurs qui ont ces emblèmes
  function autourTxt(p) {
    const a = p.autour, n = M.lotsDe(S).reduce((s, l) => s + l[1], 0), ces = n > 1 ? 'ces emblèmes' : 'cet emblème';
    const f = a.x >= 1.25 && a.part >= .03 ? `${pc(a.part)} des joueurs qui ont ${ces} jouent ${court(a.u)} en carry (${pc(a.part0)} d'habitude)` : '';
    const g = !a.vise && a.a != null && a.a <= a.a0 - .04 ? `place moyenne ${nf(a.a, 2)} au lieu de ${nf(a.a0, 2)}` : '';
    return `<b>Joue autour ${esc(de(court(a.u)))}</b>${f || g ? ' : ' + [f, g].filter(Boolean).join(', ') : ''}.${a.vise ? ` La plupart montent à ${esc(etl(a.vise.s, a.vise.t))}.` : ''}`;
  }
  function embLignes(r) {             // dans une carte d'option : ce que tes emblèmes y font, et celui qui manque
    const p = r.plan, manque = r.parts.filter(q => q.k === 'm' && q.d >= .1);
    return (!p ? '' : `<div class="emx2">${p.autour && p.utiles ? `<p class="eml aut">${tile(p.autour.u, {alt: ''})}<span>${autourTxt(p)}</span></p>` : ''}${p.det.map(e =>
      `<p class="eml${e.s ? '' : ' nul'}">${iimg(e.i, 'mi')}<span>${e.s ? `<b>${esc(etl(e.s, e.t))}</b>${esc(embTxt(e).slice(etl(e.s, e.t).length))}` : `${esc(T[e.t].name)} : n'active rien dans cette compo`}</span></p>`).join('')}${p.plus.length ? `<p class="eml ech"><span>${esc(echange(p))}.</span></p>` : ''}</div>`)
      + manque.map(x => `<p class="eml moins">${iimg(x.id, 'mi')}<span>Beaucoup y jouent l'emblème ${esc(traitDe(x.id))}. Sans lui, <b>${gp(x.d)}</b> environ.</span></p>`).join('');
  }
  const nomPart = p => p.k === 'm' ? 'sans ' + iimg(p.id, 'mi') + 'emblème ' + esc(traitDe(p.id)) : p.k === 'u' ? tile(p.id, {alt: ''}) + esc(court(p.id)) + (p.s > 1 ? ' ' + stars(p.s) : '') : p.k === 'a' ? `<img class="mi" src="${esc(src('g/' + p.id + '.webp'))}" alt="">${esc(AG[p.id]?.name)}` : iimg(p.id, 'mi') + esc(iname(p.id));

  /* ---------------------------------------------------------- onglet « Mon cap » */
  function plateauHTML() {
    if (!S.own.length) return `<div class="blk"><h3>Joue ça</h3><p class="sn">Entre tes premières unités (même celles du banc) : tu verras le meilleur plateau à poser, ce qui se garde et ce qui se vend.</p></div>`;
    const pl = M.plateau(S, X.opts), ref = D.debuts.force.base, w = {2: '4-5', 3: '6', 4: '8'}[S.stage];
    const jauge = (v, n) => { const m = ref[n], d = v - m; return `<b class="${d > .05 ? 'good' : d < -.05 ? 'bad' : ''}">${pc(v)}</b> des combats gagnés <span class="sp">(moyenne ${pc(m)})</span>`; };
    const est = S.stage === 2 && pl.board.length >= 4 ? `<p class="est" title="Estimation tirée des plateaux réellement joués aux niveaux 4 et 5, à étoiles normales">≈ ${jauge(pl.v, 4)}${pl.plus ? `<br>avec ${esc(court(pl.plus))} au niveau 5 : ≈ ${jauge(pl.v2, 5)}` : ''}</p>`
      : S.stage === 2 ? `<p class="est sp">${4 - pl.board.length} unité${pl.board.length < 3 ? 's' : ''} de plus pour estimer tes combats.</p>` : '';
    const li = (t, xs, f) => xs.length ? `<div class="sr"><span class="sl">${t}</span>${xs.map(f).join('')}</div>` : '';
    const tg = x => `<span class="tag">${tile(x.u, {alt: ''})}${esc(court(x.u))}${x.s > 1 ? ' ' + stars(x.s) : ''}${nbs(x.pour)}</span>`;
    return `<div class="blk"><h3>Joue ça <span>niveau ${w}</span></h3>
      <div class="bd big">${pl.board.map(u => `<span class="cu">${tile(u, {st: X.own.get(u)?.s, alt: ''})}<span class="un">${esc(shortName(u))}</span></span>`).join('')}${pl.plus ? `<span class="cu nx"><span class="un">+ niv. 5</span>${tile(pl.plus, {st: X.own.get(pl.plus)?.s, alt: ''})}<span class="un">${esc(shortName(pl.plus))}</span></span>` : ''}</div>
      ${est}${pl.autre ? `<div class="sr"><span class="sl">Au niveau 5, plutôt</span>${pl.autre.map(u => `<span class="tag">${tile(u, {alt: ''})}${esc(court(u))}</span>`).join('')}<span class="sp">≈ ${pc(pl.v2)}</span></div>` : ''}${li('Garde sur le banc', pl.garder, tg)}${li('Vendable si besoin d\'or', pl.vendre, tg)}</div>`;
  }
  function achatsHTML() {
    const a = M.achats(S, X.opts, 10);
    return `<div class="blk"><h3>Prends si ça passe <span>chance de le voir sans relancer d'ici ${R.jusqua[S.stage]}</span></h3>
      <div class="shop">${a.map(x => `<span class="sh">${tile(x.u, {alt: '', st: X.own.get(x.u)?.s})}<b>${esc(shortName(x.u))}</b><span class="shp">${nbs(x.pour)}</span><small>${pc(x.p)}${x.tempo ? '<br><em title="Renforce tout de suite ton plateau">fort de suite</em>' : x.double ? '<br>doublon' : ''}</small></span>`).join('') || '<p class="sn">Rien de prioritaire : garde ton or.</p>'}</div></div>`;
  }
  function objetsHTML() {
    const pl = M.plateau(S, X.opts), o = M.objets(S, X.opts, pl ? pl.board : []);
    const n = Object.values(S.comp).reduce((a, b) => a + b, 0);
    return `<div class="blk"><h3>Tes objets</h3>
      ${o.poser.length ? `<div class="obl">${o.poser.map((x, i) => `<span class="ob${i ? '' : ' top'}">${iimg(x.i)}<span><b>${esc(iname(x.i))}</b><small>${!i && X.opts[0] && M.etat(X.opts[0]) >= 2 && !x.pour.includes(1) ? 'pas pour ton option 1 : attends si ton plateau tient' : x.non ? 'à éviter ici : garde plutôt tes composants' : x.sur ? 'sur ' + esc(court(x.sur)) + (x.sur === x.fin ? '' : ` en attendant${x.fin ? ' ' + esc(court(x.fin)) : ''}`) : 'à garder pour ' + (x.fin ? esc(court(x.fin)) : 'le porteur final')}${x.rang ? `, n° ${x.rang} de l'ordre` : ''}</small></span>${nbs(x.pour)}</span>`).join('')}</div>`
        : `<p class="sn">${n ? 'Il te manque un composant pour construire.' : 'Ajoute tes composants : tu verras quoi construire maintenant et sur qui.'}</p>`}
      <div class="sr"><span class="sl">Au carrousel</span>${o.carrousel.map(k => `<span class="tag it">${iimg(k.k, 'mi')}${esc(iname(k.k))}${k.fait ? `<span class="arr">→</span>${iimg(k.fait, 'mi')}` : ''}${nbs(k.pour)}</span>`).join('')}</div></div>`;
  }
  function emblemesHTML() {
    const lots = M.lotsDe(S); if (!lots.length) return '';
    const pl = M.plateau(S, X.opts), ens = M.ensemble(S);
    const puces = l => l.map(x => `<button type="button" class="emp" data-goto="${esc(x.c.id)}">${tierB(x.c)}${esc(x.c.title)}<em>${gp(x.d)}</em></button>`).join('');
    return `<div class="blk embk"><h3>${lots.length > 1 || lots[0][1] > 1 ? 'Tes emblèmes' : 'Ton emblème'} <span>les compos viables qui en tirent le plus, et la place gagnée en moyenne</span></h3>
      ${ens.length ? `<div class="sr emx"><span class="sl">${lots.length > 2 ? 'Plusieurs à la fois' : 'Les deux à la fois'}</span>${puces(ens)}</div>` : ''}${lots.map(([i, k]) => {
      const e = pl?.emb.find(x => x.i === i), t = M.EMB[i], sur = e?.sur.length ? `sur <b>${esc(e.sur.map(court).join(' et '))}</b>` : '', L = M.profitent(i, S, ens.length ? 3 : 5);
      const la = !e ? '' : e.s ? `Tout de suite ${sur} : <b class="good">${esc(etl(e.s, t))}</b>.` : e.s5 ? `Tout de suite ${sur} : ${esc(etl(e.s5, t))} dès que ${esc(court(pl.plus))} entre au niveau 5.`
        : e.autre ? `Mets-le sur n'importe quelle unité qui n'est pas ${esc(T[t].name)} : <b class="good">${esc(etl(e.autre, t))}</b> aussitôt.` : `N'active rien sur ton plateau actuel${e.manque > 0 && e.manque < 9 ? ` (il manque ${e.manque}${T[t].stars ? '★' : ''} ${esc(T[t].name)}${e.sur.length ? '' : ' et une unité sans ce trait pour le porter'})` : ''}.`;
      return `<div class="emr">${iimg(i)}<div><p class="em1"><b>${esc(T[t].name)}${k > 1 ? ' ×' + k : ''}</b> <span>${la}</span></p>
        <div class="sr">${L.length ? `<span class="sl">${lots.length > 1 ? 'Seul, il profite à' : 'Profite à'}</span>${puces(L)}` : '<span class="sp">Aucune compo n\'en profite vraiment : ne choisis pas ton cap pour lui.</span>'}</div></div></div>`; }).join('')}
      <p class="sn">Posé sur une unité, un emblème se récupère en la vendant.</p></div>`;
  }
  function optionHTML(o) {
    const c = o.c, s = o.m.s, e = M.etat(o), pin = S.pin === c.id, ad = o.plan?.utiles ? o.plan : null, n1 = M.lotsDe(S).reduce((a, l) => a + l[1], 0);
    const pos = o.parts.filter(p => p.v >= .12 && p.k !== 'e').sort((a, b) => b.v - a.v).slice(0, 6), neg = o.parts.filter(p => p.v <= -.3 && !'uem'.includes(p.k) && !M.OUTILS.has(p.id)).slice(0, 2);
    const ach = M.achats(S, [{...o, rang: o.rang, w: 1}], 5, true).filter(x => x.pour.length);
    const deb = M.deblocages(o, S).filter(d => S.stage > 2 || !(d.lvl >= 8)).slice(0, 3), pr = M.preuve(c, S);
    const main = c.F.get(c.mainU), kk = c.ord ? ORD.composants(c, 4).map(x => x[0]) : Object.entries(c.kshare).sort((a, b) => b[1] - a[1]).slice(0, 4).map(x => x[0]);
    return `<article class="opt o${o.rang}${pin ? ' pin' : ''}" data-id="${esc(c.id)}">
      <div class="oh">${nb(o.rang)}<div class="ot"><span class="tt">${tierB(c)}<strong>${esc(c.title)}</strong></span>
        <span class="ml">${esc([STYLE[c.style] || c.lvlText, c.diff ? 'difficulté ' + DIFF[c.diff] : ''].filter(Boolean).join(' · '))}</span></div>
        ${s ? `<div class="os" title="${esc(statTitle(c, s))}"><b>${nf(s.avg, 2)}</b><span>place moy.</span></div>` : ''}</div>
      <div class="et e${e}"><span class="eb"><i style="width:${[6, 34, 67, 100][e]}%"></i></span><b>${ETAT[e]}</b>${pin ? '<span class="pn">ta compo</span>' : ''}</div>
      ${ad ? `<p class="emh"><b>Plateau adapté à ${n1 > 1 ? 'tes emblèmes' : 'ton emblème'}</b>${o.plan.d <= -.05 ? `<em title="Gain moyen estimé, par rapport à une compo que ${n1 > 1 ? 'ces emblèmes n\'aident' : 'cet emblème n\'aide'} pas">${gp(o.plan.d)}</em>` : ''}</p>` : ''}
      ${finalHTML(c, ad)}
      ${ORD.ligne(c)}
      <div class="trs">${traitBadges(c, ad)}</div>
      ${embLignes(o)}
      ${pos.length || neg.length ? `<div class="sr"><span class="sl">Tu as déjà</span>${pos.map(p => `<span class="tag it">${nomPart(p)} <em class="pl2">${plus(p.v)}</em></span>`).join('')}${neg.map(p => `<span class="tag it">${nomPart(p)} <em class="mn">${plus(p.v)}</em></span>`).join('')}</div>` : ''}
      ${ach.length ? `<div class="sr"><span class="sl">Prends</span>${ach.map(x => `<span class="tag">${tile(x.u, {alt: ''})}${esc(court(x.u))}${x.double ? ' <em class="sp">doublon</em>' : ''} <em class="sp">${pc(x.p)}</em></span>`).join('')}</div>` : ''}
      ${deb.length ? `<div class="dbl"><span class="sl">Débloque</span>${deb.map(d => `<p>${tile(d.u, {alt: ''})}<span><b>${esc(court(d.u))}</b>${d.lvl ? ` (niv. ${esc(d.lvl)})` : ''} : ${esc(d.txt)}${d.aide.length ? ` <em class="pl2">tu as ${esc(d.aide.map(court).join(', '))}</em>` : ''}</span></p>`).join('')}</div>` : ''}
      <div class="sr"><span class="sl">Composants clés</span>${kk.map(k => iimg(k, 'mi' + (S.comp[k] ? ' ok' : ''))).join('')}${main?.its.length ? `<span class="sp">surtout pour ${esc(court(main.u))}</span>` : ''}</div>
      <p class="sn">${[
        c.cond && c.need ? `Seulement avec l'augment ${esc(AG[c.need]?.name || '')}.` : !c.cond && c.need && !S.augs.includes(c.need) ? `Augment clé selon TFTAcademy : ${esc(AG[c.need]?.name || '')}.` : '',
        pr ? `Parties lancées comme la tienne (${pr.need} unités en commun) et finies ici : place moyenne ${nf(pr.avg, 2)}.` : '',
        c.cont != null ? `Contestée dans ${pc(c.cont)} des parties${c.cont >= .45 ? ' : regarde les autres plateaux avant de t\'engager' : ''}.` : '',
        o.var.length ? `Même départ pour : ${o.var.map(v => esc(v.c.title)).join(', ')}.` : ''].filter(Boolean).join(' ')}</p>
      <div class="oa"><button type="button" class="go${pin ? ' on' : ''}" data-pin="${esc(c.id)}">${pin ? 'Ne plus viser' : 'Je vise celle-là'}</button><button type="button" class="go sec" data-goto="${esc(c.id)}">Fiche complète</button>${cop(ad ? ad.us : [...c.F.keys()], c.title + (ad ? ' avec tes emblèmes' : ''), 'Copier le code')}${guide(c)}</div>
    </article>`;
  }
  function viewCap() {
    const h = S.own.length;
    const titre = S.pin ? `Cap : ${X.opts[0].c.title}` : !hasInput() ? 'Début de partie : les caps les plus sûrs du patch' : X.opts[0] && M.etat(X.opts[0]) >= 2 ? `Cap conseillé : ${X.opts[0].c.title}` : 'Rien n\'est joué : garde ces trois options ouvertes';
    const au = X.opts[0]?.plan, avecQui = au?.utiles && au.autour && !X.opts[0].c.title.includes(court(au.autour.u)) ? `, autour ${de(court(au.autour.u))}` : '';
    const lead = S.pin ? 'Les conseils sont centrés sur ta compo. Les options 2 et 3 restent tes portes de sortie.'
      : ({2: h < 3 ? 'Prends ce qui sert plusieurs options, pose le plateau le plus fort et attends un signe (2★, augment, objet) avant de t\'engager.' : 'Joue ton plateau le plus fort maintenant, et achète en priorité ce qui garde deux options ouvertes.',
        3: 'C\'est le moment de choisir : à partir de 3-2, prends l\'option la mieux lancée et clique « Je vise celle-là ».', 4: 'Changer de compo coûte cher maintenant : reste sur ce que tu as déjà construit.'})[S.stage];
    const piv = S.pin ? [] : M.pivots(S, X.opts);
    let det = '';
    if (S.pin) { const o = X.opts[0]; det = `<section class="row open pind"><h3>Ton plan, niveau par niveau</h3>${detHTML(o.c, o, true)}</section>`; }
    return `<div class="rh"><h2>${esc(titre + (S.pin || (X.opts[0] && M.etat(X.opts[0]) >= 2) ? avecQui : ''))}</h2><p class="lead">${lead}</p></div>
      ${emblemesHTML()}<div class="now">${plateauHTML()}${achatsHTML()}${objetsHTML()}</div>
      <div class="opts">${X.opts.map(optionHTML).join('')}</div>${det}
      ${piv.length ? `<div class="blk piv"><h3>Ce qui changerait ton cap <span>la compo à regarder si tu touches une de ces pièces</span></h3><div class="pvs">${piv.map(p => `<div class="pv"><button type="button" class="lk2" data-goto="${esc(p.c.id)}">${tierB(p.c)}${esc(p.c.title)}</button><div class="sr">${p.par.map(q => q.k === 'u' ? `<span class="tag">${tile(q.id, {alt: ''})}${esc(court(q.id))}${q.s > 1 ? ' ' + stars(q.s) : ''}</span>` : `<span class="tag it">${iimg(q.id, 'mi')}${esc(iname(q.id))}</span>`).join('')}</div></div>`).join('')}</div></div>` : ''}`;
  }

  /* ---------------------------------------------------------- onglet « Ouvertures » */
  function viewOuv() {
    const lots = M.lotsDe(S), L = M.ouvertures(S.own, lots), h = S.own.length > 0, moy = L.reduce((s, x) => s + x.f.win * x.f.part, 0) / (L.reduce((s, x) => s + x.f.part, 0) || 1);
    if (!L.length) return '<div class="empty">Pas assez de données pour regrouper les débuts de partie. Relance la mise à jour.</div>';
    const id2 = new Map(X.opts.map(o => [o.c.id, o.rang]));
    return `<div class="rh"><h2>${h && L[0].m >= .35 ? 'Ton départ ressemble à : ' + esc(L[0].f.name) : lots.length ? 'Les débuts où ton emblème sert le plus vite' : 'Les débuts de partie qui existent vraiment'}</h2>
      <p class="lead">Quoi poser au niveau 4, qui ajouter au 5, puis au 6, et où ça mène. Ce sont de vrais plateaux, tirés de ${D.debuts.n.toLocaleString('fr-FR')} manches de début de partie.</p></div>
      <div class="ouvs">${L.map(({f, m, emb}) => {
        const tiens = X.own, d = f.win - moy;
        return `<article class="ouv${h && m >= .5 ? ' first' : ''}">
          <div class="ouh"><strong>${esc(f.name)}</strong>${h && m >= .2 ? `<span class="mt2">${pc(m)} comme toi</span>` : ''}
            <span class="ps2"><b class="${d > .04 ? 'good' : d < -.04 ? 'bad' : ''}">${pc(f.win)}</b> combats gagnés</span><span class="ps2"><b>${pc(f.part)}</b> des départs</span></div>
          <div class="oub"><div class="oup">${f.prog.map(([lv, us, win, plus, moins]) => { const e = win - (D.debuts.moy?.[lv] || win); return `<div class="opl"><div class="opn"><b>Niv. ${lv}</b><span class="${e > .04 ? 'good' : e < -.04 ? 'bad' : ''}" title="Combats gagnés avec ce plateau. Moyenne au niveau ${lv} : ${pc(D.debuts.moy?.[lv] || win)}">${pc(win)}</span></div>
            <div class="bd big">${us.map(u => `<span class="cu${tiens.has(u) ? ' have' : ''}">${tile(u, {have: tiens.has(u), alt: '', lock: true, cls: plus.includes(u) ? 'new' : ''})}<span class="un" data-tu="${esc(u)}">${esc(shortName(u))}</span></span>`).join('')}${cop(us, `${f.name}, niveau ${lv}`)}</div>${moins.length ? `<p class="sn">${esc(moins.map(court).join(', '))} sort du plateau.</p>` : ''}${(emb?.niv[lv] || []).map(e => `<p class="sn emo">${iimg(e.i, 'mi')}<span>Ton emblème sur ${esc(e.sur.map(court).join(' et '))} : <b class="good">${esc(etl(e.s, e.t))}</b></span></p>`).join('')}</div>`; }).join('')}
            ${f.aussi.length ? `<p class="sn">Souvent joués aussi dans ce départ : ${esc(f.aussi.map(court).join(', '))}.</p>` : ''}</div>
          <div class="des"><span class="sl">Mène à${f.souple >= 3 ? ' (départ souple)' : f.souple < 1.5 ? ' (une seule vraie suite)' : ''}</span>${f.vers.slice(0, 5).map(v => `<button type="button" class="dv" data-goto="${esc(v.c.id)}"><span class="dn">${id2.has(v.c.id) ? nb(id2.get(v.c.id)) : ''}${tierB(v.c)}${esc(v.c.title)}</span><span class="db"><i style="width:${Math.max(3, v.part * 100).toFixed(0)}%"></i></span><span class="dp">${pc(v.part)}</span><span class="da" title="Place moyenne des parties avec ce départ et cette fin">${nf(v.avg, 2)}</span></button>`).join('')}</div></div>
        </article>`;
      }).join('')}</div>
      <p class="hint">Contour pointillé : l'unité qui arrive à ce niveau. Le pourcentage sous « Niv. » : combats gagnés avec ce plateau${D.debuts.moy ? ` (en moyenne ${[4, 5, 6].map(l => `${pc(D.debuts.moy[l])} au niveau ${l}`).join(', ')})` : ''}. À droite d'une compo : la part des joueurs qui y vont, puis leur place moyenne.</p>`;
  }

  /* ---------------------------------------------------------- onglet « Compos » */
  const tabOf = {};
  const TABS = [['lv', 'Par niveau'], ['obj', 'Ordre des objets'], ['var', 'Variantes'], ['emb', 'Emblèmes'], ['aug', 'Augments']];
  function varsHTML(c) {
    if (!c.vars.length && !c.alt.length) return '<p class="sn">Pas de variante assez jouée pour cette compo.</p>';
    const base = new Set(c.F.keys());
    return `<div class="vars">${c.vars.map(([L, us, cnt, avg]) => {
      const added = us.filter(u => !base.has(u)), gone = [...base].filter(u => !us.includes(u));
      return `<div class="var"><div class="lv"><b>Niv. ${L}</b><span>place moy. ${nf(avg, 2)}</span><span>${cnt.toLocaleString('fr-FR')} parties</span></div>
        <div><div class="bd">${us.slice().sort((a, b) => U[a].cost - U[b].cost).map(u => tile(u, {have: X.own.has(u), cls: base.has(u) ? '' : 'new', st: c.F.get(u)?.t || 0})).join('')}${cop(us, `${c.title}, variante niveau ${L}`)}</div>
        <p class="sn">${added.length || gone.length ? `${added.length ? '+ ' + esc(added.map(uname).join(', ')) : ''}${added.length && gone.length ? ' · ' : ''}${gone.length ? '− ' + esc(gone.map(uname).join(', ')) : ''}` : 'Identique au plateau de référence.'}</p></div></div>`;
    }).join('')}
      ${c.alt.length ? `<div class="var"><div class="lv"><b>Objets</b><span>alternatifs (TFTAcademy)</span></div><div class="kit">${c.alt.map(([u, its]) => `<div class="kr">${tile(u, {have: X.own.has(u)})}<div class="its">${its.map(i => iimg(i)).join('')}</div></div>`).join('')}</div></div>` : ''}
      <p class="sn">Contour pointillé : unité absente du plateau de référence.</p></div>`;
  }
  function progHTML(c) {
    const P = c.prog, rows = [];
    if (c.early.length) rows.push({lv: 'Ouverture', sub: 'conseil TFTAcademy', board: c.early.map(u => [u, 0])});
    let rollL = null, rollMax = 0, prev = new Set(c.early);
    for (const [L, v] of Object.entries(P?.rolls || {})) if (+L >= 4 && +L <= 9 && v > rollMax) { rollMax = v; rollL = L; }
    for (const L of ['4', '5', '6', '7', '8', '9']) {
      const b = P?.boards?.[L]?.[0]; if (!b) continue;
      const t = P.time?.[L];
      rows.push({lv: 'Niveau ' + L, sub: [t ? 'vers ' + t : L === '4' ? 'stage 2' : '', P.rolls?.[L] >= 2 ? `≈ ${nf(P.rolls[L], 0)} relances` : ''].filter(Boolean).join(' · '), roll: L === rollL,
        board: [...b[0]].sort((x, y) => U[x].cost - U[y].cost).map(u => [u, prev.size && !prev.has(u) ? 1 : 0]), note: L === '8' || L === '9' ? `place moy. ${nf(b[2], 2)}` : ''});
      prev = new Set(b[0]);
    }
    const capU = [...c.lvl9, ...c.caps.map(x => x[1])].filter(u => U[u]);
    if (capU.length) rows.push({lv: 'Cap max', sub: 'niveau 9-10', board: capU.map(u => [u, 1]), partiel: true, note: c.caps.filter(x => x[0] && U[x[0]]).map(x => `${uname(x[1])} remplace ${uname(x[0])}`).join(' · ')});
    if (!rows.length) return '<p class="sn">Pas de progression disponible pour cette compo.</p>';
    const fl = P?.final || {}, finals = ['7', '8', '9'].filter(L => fl[L] && fl[L][0] > 200).map(L => `niv. ${L} → ${nf(fl[L][1], 2)}`).join(' · ');
    return `<div><div class="steps">${rows.map(x => `<div class="step${x.roll ? ' roll' : ''}">
        <div class="lv"><b>${esc(x.lv)}</b><span>${esc(x.sub || '')}</span>${x.roll ? '<em>Relance ici</em>' : ''}</div>
        <div><div class="bd">${x.board.map(([u, n]) => tile(u, {have: X.own.has(u), cls: n ? 'new' : '', st: c.F.get(u)?.t || 0})).join('')}${x.partiel ? '' : cop(x.board.map(b => b[0]), `${c.title}, ${x.lv.toLowerCase()}`)}</div>${x.note ? `<p class="sn">${esc(x.note)}</p>` : ''}</div></div>`).join('')}</div>
      <p class="sn">Plateaux les plus joués à chaque niveau. Contour pointillé : unité qui arrive à ce niveau. ${finals ? 'Place moyenne selon le niveau final : ' + esc(finals) + '.' : ''}</p></div>`;
  }
  function kitHTML(c) {
    const H = [...c.F.values()].filter(f => f.its.length).sort((a, b) => M.ROLE_W[b.role] - M.ROLE_W[a.role]);
    if (!H.length) return '';
    const lab = roleLabels(c), has = i => S.done[i] || (IT[i]?.rec.length === 2 && (IT[i].rec[0] === IT[i].rec[1] ? S.comp[IT[i].rec[0]] >= 2 : S.comp[IT[i].rec[0]] && S.comp[IT[i].rec[1]]));
    return `<div><h4>Objets des porteurs</h4><div class="kit">${H.map(f => `<div class="kr">${tile(f.u, {have: X.own.has(f.u)})}<div class="its">${f.its.map(i => iimg(i, has(i) ? 'ok' : '')).join('')}</div><span class="rl ${lab.get(f.u)?.[0] || ''}">${esc(lab.get(f.u)?.[1] || 'utilitaire')}</span></div>`).join('')}</div>
      ${c.ord ? `<div class="kio">${ORD.ligne(c, 9, 'À fabriquer dans cet ordre')}<button type="button" class="lk2" data-tab="obj" data-cid="${esc(c.id)}">Pourquoi cet ordre, et que faire sinon</button></div>` : c.carousel.length ? `<p class="sn">Priorité au carrousel</p><div class="its">${c.carousel.map(i => iimg(i)).join('')}</div>` : ''}</div>`;
  }
  function posHTML(c) {
    const by = {}; for (const [u, k] of Object.entries(c.pos)) if (U[u]) by[k] = u;
    if (Object.keys(by).length < 5) return '';
    return `<div><h4>Placement <span class="sp">(ennemis en haut)</span></h4><div class="hex">${[0, 1, 2, 3].map(r => `<div class="hr">${[0, 1, 2, 3, 4, 5, 6].map(k => { const u = by[r * 7 + k]; return `<span class="hx${u ? ' k' + U[u].cost : ''}"${u ? ` data-tu="${esc(u)}"` : ''}>${u ? `<img src="${esc(src('u/' + u + '.webp'))}" alt="${esc(uname(u))}">` : ''}</span>`; }).join('')}</div>`).join('')}</div></div>`;
  }
  function statsHTML(c) {
    const rows = ['tous', 'platine', 'diamant', 'master'].map(k => [k, M.stats(c, k)]).filter(([, x]) => x && x.raw && x.n > 300), og = c.og;
    if (!rows.length && !og) return '';
    return `<div><h4>Statistiques, ${D.meta.days} derniers jours${c.j < .7 ? ' : compo approchante' : ''}</h4>
      <div class="rk"><i></i><i>Place</i><i>Top 4</i><i>1er</i><i>Parties</i>${rows.map(([k, x]) => `<span class="${k === S.rank ? 'on' : ''}">${esc(RANKN[k])}</span><b>${nf(x.raw.avg, 2)}</b><b>${nf(x.raw.top4 * 100, 0)} %</b><b>${nf(x.raw.win * 100, 0)} %</b><em>${x.n.toLocaleString('fr-FR')}</em>`).join('')}${og ? `<span>OP.GG Platine+</span><b>${nf(og[0], 2)}</b><b>${nf(og[1] * 100, 0)} %</b><b>${nf(og[2] * 100, 0)} %</b><em>${og[3].toLocaleString('fr-FR')}</em>` : ''}</div>
      <p class="sn">MetaTFT classe les parties d'après le plateau final, OP.GG compte aussi celles qui ont échoué en route.${c.evo != null && Math.abs(c.evo) >= .04 ? ` Tendance des 3 derniers jours : place moyenne ${c.evo < 0 ? 'en progrès' : 'en recul'} de ${nf(Math.abs(c.evo), 2)}.` : ''}</p></div>`;
  }
  function augList(c) {
    const m = new Map();
    if (c.need && AG[c.need]) m.set(c.need, {id: c.need, ta: true, pro: '', cle: true});
    for (const a of c.augs) if (AG[a] && !m.has(a)) m.set(a, {id: a, ta: true, pro: ''});
    for (const [a, t] of c.augTier) if (AG[a]) { const x = m.get(a) || {id: a, ta: false, pro: ''}; x.pro = t; m.set(a, x); }
    return [...m.values()].sort((a, b) => !!b.cle - !!a.cle || (b.pro === 'S') - (a.pro === 'S') || (b.ta && !!b.pro) - (a.ta && !!a.pro));
  }
  const augImg = a => `<img src="${esc(src('g/' + a + '.webp'))}" alt="">`;
  function augTab(c) {
    const L = augList(c);
    if (!L.length) return '<p class="sn">Pas d\'augment conseillé pour cette compo.</p>';
    return `${c.augTypes.length ? `<p class="sn">Priorité TFTAcademy : ${esc(c.augTypes.map(t => ({ITEMS: 'objets', ECON: 'économie', COMBAT: 'combat'}[t] || t)).join(' > '))}.</p>` : ''}
      <div class="aggs">${[[3, 'Prismatiques'], [2, 'Or'], [1, 'Argent'], [0, 'Autres']].map(([t, name]) => {
        const xs = L.filter(x => (AG[x.id]?.tier || 0) === t);
        return xs.length ? `<div class="agg"><h5 class="r${t}">${name}</h5><div class="augl">${xs.map(x => `<span class="ag${S.augs.includes(x.id) ? ' ok' : ''}" data-ta="${esc(x.id)}">${augImg(x.id)}${esc(AG[x.id].name)}${x.cle ? '<em class="pt">clé</em>' : ''}${x.pro ? `<em class="pt">pro ${esc(x.pro)}</em>` : ''}${x.ta && !x.cle ? '<em class="tt2">TFTA</em>' : ''}</span>`).join('')}</div></div>` : '';
      }).join('')}</div>
      <p class="sn">« TFTA » : conseillé par le guide TFTAcademy. « pro S / A » : noté par un joueur pro sur MetaTFT.</p>`;
  }
  function proTab(c) {
    if (!c.tips.length && !c.pro.length) return '<p class="sn">Pas de conseil disponible pour cette compo.</p>';
    return `${c.tips.length ? `<div class="tipg"><h5>Guide TFTAcademy <span>(texte original, en anglais)</span></h5>${c.tips.map(([st, tx]) => `<div class="tipr"><b>${esc(st)}</b><p>${esc(tx)}</p></div>`).join('')}</div>` : ''}
      ${c.pro.length ? `<div class="tipg"><h5>Notes de joueurs pros <span>(plans d'équipe publics sur MetaTFT)</span></h5>${c.pro.map(p => `<div class="tipr"><b>${esc(p.by || 'Joueur pro')}</b>${p.title ? `<span class="pt2">${esc(p.title)}</span>` : ''}<p class="pre">${esc(p.notes)}</p></div>`).join('')}</div>` : ''}`;
  }
  const memoT = new Map();
  function embListe(c) {              // les 22 emblèmes, du plus utile au moins utile dans cette compo
    const lots = M.lotsDe(S), cle = c.id + '|' + lots; if (memoT.has(cle)) return memoT.get(cle);
    const l = EMB_LIST.map(i => {     // ceux en main d'abord ; chacun compté seul
      const k = S.done[i] || 0, d = M.impact(c, [[i, k || 1]]); return {i, l1: k ? lots : [[i, 1]], ai: k ? 1 : 0, d, d2: d > -.08 ? M.impact(c, [[i, 2]]) : 0};
    }).sort((a, b) => b.ai - a.ai || a.d - b.d);
    const r = {lots, bons: l.filter(x => x.d <= -.08), deux: l.filter(x => x.d > -.08 && x.d2 <= -.2), nuls: l.filter(x => x.d > -.08 && x.d2 > -.2)};
    memoT.set(cle, r); return r;
  }
  function embTab(c) {
    const {lots, bons, deux, nuls} = embListe(c), act = Object.entries(c.emb?.act || {}).filter(([i, v]) => v >= .1 && M.EMB[i]).sort((a, b) => b[1] - a[1]);
    const ic = l => `<span class="its">${l.map(x => iimg(x.i)).join('')}</span>`;
    const pl = lots.length ? M.planEmblemes(c, lots) : null;
    return `${pl?.utiles ? `<div class="emf"><p class="emh"><b>Avec ${lots.length > 1 || lots[0][1] > 1 ? 'tes emblèmes' : 'ton emblème'}</b></p>${finalHTML(c, pl)}<div class="trs">${traitBadges(c, pl)}</div>${embLignes({plan: pl, parts: []})}</div>` : ''}<p class="sn">Place gagnée en moyenne avec chaque emblème, par rapport à une compo qu'il n'aide pas.${lots.length ? ' Ceux que tu as sont en premier.' : ''}${act.length ? ` Ici, l'emblème ${act.map(([i, v]) => `${esc(traitDe(i))} sert dans ${pc(v)} des plateaux`).join(', ')}.` : ''}</p>
      ${bons.length ? `<div class="emg">${bons.map(x => { const p = M.planEmblemes(c, x.l1), e = p.det.find(y => y.i === x.i), o = c.emb?.mes?.[x.i], a = M.planEmblemes(c, [[x.i, 1]]).autour;
        return `<div class="emt${S.done[x.i] ? ' ok' : ''}">${iimg(x.i)}<div><b>${esc(T[e.t].name)}</b><p>${e.s ? esc(embTxt(e)) + (p.plus.length && !x.ai ? '. ' + esc(echange(p)) : '') : a ? `profite surtout à ${esc(court(a.u))}` : 'utile sur des variantes de la compo'}</p>${o ? `<small>vu dans ${o[1].toLocaleString('fr-FR')} parties de cette compo</small>` : ''}</div><strong>${gp(x.d)}</strong></div>`; }).join('')}</div>` : '<p class="sn">Aucun emblème ne change vraiment cette compo.</p>'}
      ${deux.length ? `<div class="sr emn"><span class="sl">Utiles seulement en double</span>${ic(deux)}</div>` : ''}${nuls.length ? `<div class="sr emn"><span class="sl">Presque aucun effet ici</span>${ic(nuls)}</div>` : ''}`;
  }
  function detHTML(c, r, plan) {
    const tab = tabOf[c.id] || 'lv', p = r.parts.filter(x => Math.abs(x.v) >= .12).sort((a, b) => b.v - a.v);
    const sg = v => (v >= 0 ? '+' : '−') + nf(Math.abs(v));
    const why = plan ? '' : `<div class="sum"><div class="sr"><span class="sl">Pourquoi ce rang</span><span class="sm">Force <b>${sg(r.force)}</b></span>${p.map(x => `<span class="tag it">${nomPart(x)} <em class="${x.v > 0 ? 'pl2' : 'mn'}">${sg(x.v)}</em></span>`).join('')}<span class="sm">Total <b>${sg(r.score)}</b></span></div></div>`;
    const count = {var: c.vars.length + (c.alt.length ? 1 : 0), emb: embListe(c).bons.length, aug: augList(c).length, pro: c.tips.length + c.pro.length};
    return `<div class="det">${why}<div><div class="tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" role="tab" class="tab" data-tab="${k}" data-cid="${esc(c.id)}" aria-selected="${tab === k}">${l}${k in count ? ` <span>${count[k]}</span>` : ''}</button>`).join('')}</div>
      <div class="tabb" role="tabpanel">${tab === 'obj' ? ORD.onglet(c) : tab === 'var' ? varsHTML(c) : tab === 'emb' ? embTab(c) : tab === 'aug' ? augTab(c) : tab === 'pro' ? proTab(c) : `<div class="lvg">${progHTML(c)}<div class="side">${kitHTML(c)}${posHTML(c)}${statsHTML(c)}</div></div>`}</div></div></div>`;
  }
  function rowHTML(r, idx) {
    const c = r.c, s = r.m.s, open = S.open.includes(c.id), note = Math.round(r.m.note * 100), any = hasInput(), fit = Math.max(0, Math.min(100, Math.round(r.colle / 4 * 100)));
    const rg = X.opts.find(o => o.c.id === c.id)?.rang, ap = c.j < .7 ? '≈' : '', n = r.parts.filter(p => p.k === 'u' && p.v >= .12).length;
    return `<article class="row${open ? ' open' : ''}${idx === 0 && any && S.sort === 'best' ? ' first' : ''}" data-id="${esc(c.id)}">
      <div class="rb" role="button" tabindex="0" data-open="${esc(c.id)}" aria-expanded="${open}">
        <span class="sc t${esc(c.tier || 'M')}" title="Force de la compo sur 100${any ? '. Barre verte : à quel point ce que tu as y mène' : ''}">${note}${any ? `<span class="fm"><i style="width:${fit}%"></i></span>` : ''}</span>
        <span class="mid">
          <span class="tt">${rg ? nb(rg) : ''}${tierB(c)}<strong>${esc(c.title)}</strong>${c.trend > 0 ? '<span class="trend up" title="En hausse selon TFTAcademy">▲</span>' : c.trend < 0 ? '<span class="trend down" title="En baisse selon TFTAcademy">▼</span>' : ''}<span class="trs">${traitBadges(c)}</span>${r.parts.filter(p => p.k === 'e' && p.d <= -.05).map(p => `<span class="emc" title="Ce que ton emblème apporte à cette compo">${iimg(p.id, 'mi')}${gp(p.d)}</span>`).join('')}</span>
          <span class="ml">${esc([any ? ETAT[M.etat(r)].toLowerCase() : '', S.own.length ? `${n} de tes ${S.own.length} unités y mènent` : '', STYLE[c.style] || c.lvlText, c.diff ? 'difficulté ' + DIFF[c.diff] : '', c.cont != null ? `contestée ${pc(c.cont)}` : '', c.cond && c.need ? `augment ${AG[c.need]?.name} obligatoire` : ''].filter(Boolean).join(' · '))}</span>
          <span class="mio">${finalHTML(c)}${ORD.ligne(c)}</span>
        </span>
        <span class="pl">${s ? `<span class="ps" title="${esc(statTitle(c, s))}"><span>Place moy.</span><b class="pm">${ap}${nf(s.avg, 2)}</b><span>Top 4</span><b>${nf(s.top4 * 100)} %</b><span>Victoire</span><b>${nf(s.win * 100)} %</b>${s.pick != null ? `<span>Jouée</span><b>${nf(s.pick, 1)} %</b>` : ''}</span>` : ''}${guide(c)}${cop([...c.F.keys()], c.title, 'Copier le code')}</span>
        <span class="chev">${CHEV}</span>
      </div>${open ? detHTML(c, r) : ''}</article>`;
  }
  let lastList = [];
  const TIER_OK = {B: ['S', 'A', 'B'], A: ['S', 'A']}, NOTE_MIN = {B: .55, A: .68};
  function viewComps() {
    let l = (S.showx ? M.classer(S, true) : X.list).filter(r => (!S.style || r.c.style === S.style) && (!S.minT || (r.c.tier && r.c.tier !== 'X' ? TIER_OK[S.minT].includes(r.c.tier) : r.m.note >= NOTE_MIN[S.minT])));
    const k = {meta: r => -r.m.note, avg: r => r.m.s ? r.m.s.avg : 9, cont: r => r.c.cont ?? 9, tire: r => -r.colle}[S.sort];
    if (k) l = l.slice().sort((a, b) => k(a) - k(b));
    lastList = l;
    return `<p class="hint legend">Étoiles au-dessus d'un champion : à viser. À côté du plateau : les objets à fabriquer dans l'ordre, avec la tête de celui qui les porte (« = » : à égalité).</p><div class="list" id="list">${l.map(rowHTML).join('') || '<div class="empty">Aucune compo pour ce filtre.</div>'}</div>`;
  }

  /* ---------------------------------------------------------- onglet « Augments » */
  function viewAugs() {
    const mo = S.moment || M.MOMENT[S.stage], TL = {S: 'excellent', A: 'bon', B: 'moyen', C: 'faible'};
    const V = a => M.augment(a, S, X.opts, mo);
    const nt = t => t ? `<span class="tier t${t}" title="Note TFTAcademy à ${mo}">${t}</span>` : '<span class="tier tM" title="Pas noté à ce moment">–</span>';
    const of = S.offre.map(V).sort((a, b) => b.s - a.s);
    const seen = new Set(S.offre.concat(S.augs));
    const li = t => Object.keys(D.augStage?.[mo] || {}).filter(a => AG[a].tier === t && !seen.has(a)).map(V).sort((a, b) => b.s - a.s).slice(0, 18);
    return `<div class="rh"><h2>Quel augment prendre ?</h2><p class="lead">Tape ceux qu'on te propose : la page les compare pour ce moment de la partie et pour tes trois options.</p></div>
      <div class="bar"><div class="seg dk" id="mom" role="group" aria-label="Moment">${['2-1', '3-2', '4-2'].map(m => `<button type="button" data-m="${m}" aria-pressed="${m === mo}">${m}</button>`).join('')}</div>
        <div class="aug ofq"><input type="search" id="ofq" placeholder="Augment proposé… (jusqu'à 3)" aria-label="Augment proposé" autocomplete="off"><div class="augsug" id="ofsug" role="listbox"></div></div>
        ${S.offre.length ? '<button type="button" class="btn" id="ofclr">Vider</button>' : ''}</div>
      ${of.length ? `<div class="ofr">${of.map((x, i) => `<article class="ofc${i ? '' : ' first'}"><div class="ofh" data-ta="${esc(x.a)}">${augImg(x.a)}<div><strong>${esc(AG[x.a].name)}</strong><span class="r${AG[x.a].tier}">${RAR[AG[x.a].tier]}</span></div>${nt(x.t)}</div>
          <p class="ds">${segs(AG[x.a].desc)}</p>
          <p class="sn">${x.t ? `${x.t} : ${TL[x.t]} à ${mo} en général.` : 'Pas de note générale à ce moment.'} ${x.pour.length ? 'Pousse ' + x.pour.map(r => `${nb(r)} ${esc(X.opts[r - 1].c.title)}`).join(', ') + '.' : 'Ne pousse aucune de tes options en particulier.'}</p>
          ${x.ouvre.map(c => `<button type="button" class="lk2" data-goto="${esc(c.id)}">Ouvre la compo ${esc(c.title)}</button>`).join('')}
          <button type="button" class="go" data-take="${esc(x.a)}">${i ? 'Je prends' : of.length > 1 ? 'Le meilleur ici : je prends' : 'Je prends'}</button></article>`).join('')}</div>` : ''}
      <div class="agc">${[[3, 'Prismatiques'], [2, 'Or'], [1, 'Argent']].map(([t, n]) => `<div class="blk"><h3 class="r${t}">${n} <span>${R.augments[RAR[t]]} % des premiers augments</span></h3><div class="agl">${li(t).map(x => `<button type="button" class="agr" data-of="${esc(x.a)}" data-ta="${esc(x.a)}">${nt(x.t)}${augImg(x.a)}<span>${esc(AG[x.a].name)}</span>${nbs(x.pour)}</button>`).join('') || '<p class="sn">Pas de note disponible.</p>'}</div></div>`).join('')}</div>
      <p class="hint">Lettre : note des experts TFTAcademy pour ce moment précis. Pastilles : options que l'augment pousse. Clic sur un augment : l'ajouter à la comparaison.</p>`;
  }

  /* ---------------------------------------------------------- onglet « Mémo » */
  function viewMemo() {
    const lv = {2: [4, 5], 3: [6, 7], 4: [8, 9]}[S.stage], need = new Map();
    for (const o of X.opts) for (const d of M.deblocages(o, S)) need.set(d.u, [...(need.get(d.u) || []), o.rang]);
    const lock = UNITS.filter(u => u.unlock).sort((a, b) => (need.has(b.id) - need.has(a.id)) || a.cost - b.cost || (a.unlockLvl || 0) - (b.unlockLvl || 0));
    const fab = {}; for (const [i, x] of Object.entries(IT)) if ((x.kind === 'craft' || x.kind === 'emblem') && x.rec.length === 2) { const k = x.rec.slice().sort().join('|'); if (!fab[k] || x.kind === 'craft') fab[k] = i; }
    return `<div class="rh"><h2>Mémo des règles</h2><p class="lead">Chiffres du patch ${esc(R.patch)}, vérifiés le ${new Date(R.date + 'T12:00').toLocaleDateString('fr-FR')}.${D.meta.patch.replace(/[a-z]$/, '') !== R.patch ? ' <b class="bad">Le patch a changé depuis : ces chiffres sont peut-être dépassés.</b>' : ''}</p></div>
      <div class="mem">
        <div class="blk"><h3>Chances du shop <span>par case, selon ton niveau</span></h3><table class="od"><thead><tr><th>Niveau</th>${[1, 2, 3, 4, 5].map(k => `<th class="k${k}"><i></i>${k} PO</th>`).join('')}<th>XP</th></tr></thead><tbody>${Object.entries(R.odds).map(([L, o]) => `<tr class="${lv.includes(+L) ? 'on' : ''}"><th>${L}</th>${o.map(x => `<td class="${x ? '' : 'z'}">${x ? x + ' %' : '·'}</td>`).join('')}<td class="xp">${R.xp[L] || ''}</td></tr>`).join('')}</tbody></table>
          <p class="sn">XP : pour atteindre ce niveau. 4 XP = 4 PO, plus 2 XP gratuits par manche.</p></div>
        <div class="blk"><h3>Repères</h3><ul class="rep">
          <li><b>Niveaux</b> : 4 à 2-1, 5 à 2-5, 6 à 3-2.</li>
          <li><b>Augments</b> : 2-1, 3-2 et 4-2. Le premier est Argent ${R.augments.Argent} %, Or ${R.augments.Or} %, Prismatique ${R.augments.Prismatique} %.</li>
          <li><b>Exemplaires de chaque unité</b> : ${Object.entries(R.pool).filter(x => x[0] < 7).map(([k, n]) => `${n} (${k} PO)`).join(', ')}. 3★ = 9 exemplaires.</li>
          <li><b>Dégâts d'une défaite</b> : ${Object.entries(R.degats).map(([s, d]) => `${d} au stage ${s}`).join(', ')}, plus 1 par unité ennemie survivante.</li>
          <li><b>Quand s'engager</b> : au stage 2, joue ton plateau le plus fort. Choisis entre 3-2 et 4-1, quand un augment, un 2★ ou tes objets penchent nettement d'un côté.</li>
          <li><b>Contestation</b> : à deux sur la même unité à 3 PO, il faudrait les 18 exemplaires du jeu pour faire deux 3★.</li></ul></div>
        <div class="blk wide"><h3>Unités à débloquer <span>d'abord celles de tes options</span></h3><div class="ulk">${lock.map(u => `<p>${tile(u.id, {alt: '', have: X.own.has(u.id)})}<span><b>${esc(u.name)}</b>${need.has(u.id) ? ' ' + nbs([...new Set(need.get(u.id))]) : ''}${u.unlockLvl ? ` <em>niv. ${esc(u.unlockLvl)}</em>` : ''}<br>${esc(u.unlock)}</span></p>`).join('')}</div></div>
        ${ORD.memo()}
        <div class="blk wide"><h3>Table des objets</h3><div class="tbw"><table class="fab"><thead><tr><td></td>${M.COMPOSANTS.map(k => `<th>${iimg(k)}</th>`).join('')}</tr></thead><tbody>${M.COMPOSANTS.map(a => `<tr><th>${iimg(a)}</th>${M.COMPOSANTS.map(b => { const i = fab[[a, b].sort().join('|')]; return `<td>${i ? iimg(i) : ''}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div></div>
      </div>`;
  }

  /* ---------------------------------------------------------- rendu général */
  const VIEWS = {cap: viewCap, ouv: viewOuv, comps: viewComps, augs: viewAugs, memo: viewMemo};
  function renderView() {
    if (!VIEWS[S.view]) S.view = 'cap';
    for (const b of document.querySelectorAll('#vt [data-view]')) b.setAttribute('aria-selected', b.dataset.view === S.view);
    $('#bar').hidden = S.view !== 'comps';
    $('#view').innerHTML = VIEWS[S.view]();
  }
  function render() {
    calcul();
    for (const b of document.querySelectorAll('#stage button')) b.setAttribute('aria-pressed', b.dataset.v == S.stage);
    $('#sort').value = S.sort; $('#rank').value = S.rank; $('#style').value = S.style; $('#mint').value = S.minT || ''; $('#showx').checked = S.showx;
    renderMine(); renderUnits(); renderItems(); renderAugs(); renderView(); save();
  }

  /* ---------------------------------------------------------- fiches au survol */
  const tip = $('#tip'); let tipT = null, tipFor = null;
  function segs(a) { return (a || []).map(g => g[0] === 'n' ? '<br>' : g[0] === 'v' ? `<span class="v ${esc(g[2])}">${esc(g[1])}</span>` : `<span class="${g[0]}">${esc(g[1])}</span>`).join(''); }
  function sheet(u) {
    const x = U[u]; if (!x) return '';
    const ab = x.ab || {}, st = x.st || {}, p = M.sert(u, X.opts, S.stage);
    const inC = M.C.filter(c => c.F.has(u) && !c.cond).map(c => ({c, role: c.F.get(u).role, m: M.note(c, S.rank).note})).sort((a, b) => (a.role === 'unit') - (b.role === 'unit') || b.m - a.m).slice(0, 3);
    return `<div class="hdr k${x.cost}" style="background-image:url('${esc(src('s/' + u + '.webp'))}')">
        <div class="hi"><span class="nm">${esc(x.name)}</span><span class="rl">${esc(x.role || '')}</span>
          <span class="ts">${x.traits.filter(t => !T[t]?.unique).map(t => `<span><img src="${esc(src('t/' + t + '.webp'))}" alt="">${esc(T[t]?.name || t)}</span>`).join('')}</span></div>
        <span class="cost">${x.cost} PO</span></div>
      <div class="bd2">
        ${p.length ? `<div class="inc">Sert ${p.map(r => `${nb(r)} <b>${esc(X.opts[r - 1].c.title)}</b>`).join(' ')}</div>` : ''}
        <div class="abh"><img src="${esc(src('a/' + u + '.webp'))}" alt=""><b>${esc(ab.name || '')}</b><span class="mana">${ab.mana?.[1] ? `${ab.mana[0] ?? 0}/${ab.mana[1]} mana` : ''}</span></div>
        <p class="ds">${segs(ab.desc)}</p>
        ${ab.foot?.length ? `<div class="ft">${ab.foot.map(f => `<span>${segs(f)}</span>`).join('')}</div>` : ''}
        <div class="sts"><span>PV <b>${st.hp ?? '?'}</b></span><span>Dégâts <b>${st.ad ?? '?'}</b></span><span>Vit. att. <b>${st.as != null ? nf(st.as, 2) : '?'}</b></span><span>Armure <b>${st.ar ?? '?'}</b></span><span>RM <b>${st.mr ?? '?'}</b></span><span>Portée <b>${st.rg ?? '?'}</b></span></div>
        ${x.unlock ? `<div class="ul"><b>À débloquer${x.unlockLvl ? ` (niveau ${esc(x.unlockLvl)} minimum)` : ''} :</b> ${esc(x.unlock)}</div>` : ''}
        ${x.best?.length ? `<div class="bi">Meilleurs objets ${x.best.map(i => `<img src="${esc(src('i/' + i + '.webp'))}" alt="${esc(iname(i))}">`).join('')}</div>` : ''}
        ${inC.length ? `<div class="inc">${inC.map(y => `<b>${esc(y.c.title)}</b> (${y.role === 'unit' ? 'plateau' : y.role === 'tank' ? 'tank' : 'carry'})`).join(' · ')}</div>` : ''}
      </div>`;
  }
  function itemSheet(i, el) {
    const x = IT[i], oc = el?.dataset.oc; if (!x) return '';
    return `<b>${esc(x.name)}</b>${x.rec.length === 2 ? `<div class="rc">${x.rec.map(r => `<img src="${esc(src('i/' + r + '.webp'))}" alt="">`).join(' + ')} ${esc(x.rec.map(iname).join(' + '))}</div>` : ''}${M.EMB[i] ? (l => l.length ? `<div class="rc">Profite à ${esc(l.map(y => y.c.title).join(', '))}</div>` : '')(M.profitent(i, S, 3)) : ''}${oc ? ORD.bulle(M.C.find(c => c.id === oc), i, el.dataset.ok) : ''}`;
  }
  function traitSheet(t, n) {
    const x = T[t]; if (!x) return '';
    let lvl = -1; (x.bps || []).forEach((b, i) => { if (n >= b) lvl = i; });
    return `<div class="th"><span class="trb s${lvl >= 0 ? x.sty[lvl] : 0}"><i><img src="${esc(src('t/' + t + '.webp'))}" alt=""></i></span><b>${esc(x.name)}</b>${n ? `<span class="tc">${n}${x.stars ? ' ★' : ''}</span>` : ''}</div>
      <div class="bd2">${x.desc?.length ? `<p class="ds">${segs(x.desc)}</p>` : ''}
        ${(x.bps || []).length ? `<div class="bps">${x.bps.map((b, i) => `<div class="bp${i === lvl ? ' on' : ''}"><span class="bn s${x.sty[i]}">${b}${x.stars ? '★' : ''}</span><span class="ds">${segs(x.eff?.[i])}</span></div>`).join('')}</div>` : ''}
        ${(x.units || []).length ? `<div class="tu">${x.units.slice().sort((a, b) => U[a].cost - U[b].cost).map(u => tile(u, {have: X.own.has(u)})).join('')}</div>` : ''}</div>`;
  }
  function augSheet(a) {
    const x = AG[a]; if (!x) return '';
    const n = ['2-1', '3-2', '4-2'].filter(m => D.augStage?.[m]?.[a]).map(m => `${m} : <b>${D.augStage[m][a]}</b>`).join(' · ');
    return `<div class="th"><img class="agi" src="${esc(src('g/' + a + '.webp'))}" alt=""><b>${esc(x.name)}</b><span class="tc r${x.tier}">${esc(RAR[x.tier] || '')}</span></div>
      <div class="bd2">${x.desc?.length ? `<p class="ds">${segs(x.desc)}</p>` : '<p class="ds">Pas de description.</p>'}${n ? `<div class="inc">Note des experts ${n}</div>` : ''}
      ${x.traits?.length ? `<div class="inc">Lié à : <b>${esc(x.traits.map(t => T[t]?.name || t).join(', '))}</b></div>` : ''}</div>`;
  }
  function place(el) {
    const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    let x = r.right + 10, y = r.top - 10;
    if (x + w > innerWidth - 8) x = r.left - w - 10;
    if (x < 8) { x = Math.max(8, Math.min(innerWidth - w - 8, r.left)); y = r.bottom + 8; }
    if (y + h > innerHeight - 8) y = Math.max(8, innerHeight - h - 8);
    tip.style.left = x + 'px'; tip.style.top = Math.max(8, y) + 'px';
  }
  function showTip(el) {
    const {tu: u, ti: i, tt: t, ta: a} = el.dataset;
    tip.className = 'tip' + (i ? ' it' : t ? ' trt' : a ? ' agt' : '');
    tip.innerHTML = u ? sheet(u) : t ? traitSheet(t, +el.dataset.tn || 0) : a ? augSheet(a) : itemSheet(i, el);
    tip.hidden = false; tipFor = el; place(el);
  }
  function hideTip() { clearTimeout(tipT); tip.hidden = true; tipFor = null; }
  const TS = '[data-tu],[data-ti],[data-tt],[data-ta]';
  document.addEventListener('pointerover', e => {
    if (e.pointerType === 'touch' || e.target.closest('#tip')) return;
    const el = e.target.closest(TS);
    if (!el) { hideTip(); return; }
    if (el === tipFor) return;
    clearTimeout(tipT); tipT = setTimeout(() => { if (el.isConnected) showTip(el); }, 260);
  });
  document.addEventListener('scroll', hideTip, true);
  let lp = null, lpFired = false;        // tactile : appui long = fiche
  document.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    const el = e.target.closest(TS); if (!el) { hideTip(); return; }
    lpFired = false; lp = setTimeout(() => { lpFired = true; showTip(el); }, 450);
  });
  for (const ev of ['pointerup', 'pointercancel']) document.addEventListener(ev, () => clearTimeout(lp));
  document.addEventListener('click', e => { if (lpFired) { e.preventDefault(); e.stopPropagation(); lpFired = false; } }, true);

  /* ---------------------------------------------------------- évènements */
  const maj = f => { snap(); f(); hideTip(); render(); };
  const cycle = u => { const o = S.own.find(x => x.u === u); S.own = !o ? [...S.own, {u, s: 1}] : o.s < 3 ? S.own.map(x => x.u === u ? {...x, s: x.s + 1} : x) : S.own.filter(x => x.u !== u); };
  const retire = u => { if (S.own.some(x => x.u === u)) maj(() => { S.own = S.own.filter(x => x.u !== u); }); };
  $('#units').addEventListener('click', e => { const b = e.target.closest('[data-add]'); if (b) maj(() => { cycle(b.dataset.add); $('#q').value = ''; }); });
  $('#units').addEventListener('contextmenu', e => { const b = e.target.closest('[data-add]'); if (b) { e.preventDefault(); retire(b.dataset.add); } });
  $('#mine').addEventListener('click', e => {
    const d = e.target.closest('[data-del]'), q = e.target.closest('[data-up]');
    if (d) retire(d.dataset.del); else if (q) maj(() => { S.own = S.own.map(x => x.u === q.dataset.up ? {...x, s: x.s % 3 + 1} : x); });
  });
  $('#mine').addEventListener('contextmenu', e => { const b = e.target.closest('[data-up]'); if (b) { e.preventDefault(); retire(b.dataset.up); } });
  for (const [id, key, attr, max] of [['#cmp', 'comp', 'c', 5], ['#embs', 'done', 'd', 3], ['#done', 'done', 'd', 3]]) {
    const add = (k, d) => { const v = Math.max(0, (S[key][k] || 0) + d); if (v > max || (d < 0 && !S[key][k])) return; maj(() => { S[key] = {...S[key]}; if (v) S[key][k] = v; else delete S[key][k]; }); };
    $(id).addEventListener('click', e => { const b = e.target.closest(`[data-${attr}]`); if (b) add(b.dataset[attr], 1); });
    $(id).addEventListener('contextmenu', e => { const b = e.target.closest(`[data-${attr}]`); if (b) { e.preventDefault(); add(b.dataset[attr], -1); } });
  }
  $('#q').addEventListener('input', renderUnits);
  $('#q').addEventListener('keydown', e => {
    if (e.key === 'Escape') { $('#q').value = ''; renderUnits(); $('#q').blur(); return; }
    if (e.key !== 'Enter') return;
    const {q, s} = requete(), u = trouve(q)[0]; if (!u) return;
    maj(() => { const o = S.own.find(x => x.u === u.id); S.own = o ? S.own.map(x => x.u === u.id ? {...x, s: s > 1 ? s : Math.min(3, x.s + 1)} : x) : [...S.own, {u: u.id, s}]; $('#q').value = ''; });
  });
  // taper une lettre n'importe où va dans la recherche de champion
  document.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || !/[a-zàâéèêëîïôöûüç]/i.test(e.key) || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName)) return;
    $('#q').focus({preventScroll: true});
  });
  $('#augq').addEventListener('input', renderAugs);
  $('#augsug').addEventListener('click', e => { const b = e.target.closest('[data-aa]'); if (b) { maj(() => { S.augs = [...S.augs, b.dataset.aa].slice(-4); $('#augq').value = ''; }); $('#augq').focus(); } });
  $('#augq').addEventListener('keydown', e => { if (e.key === 'Enter') $('#augsug button')?.click(); });
  $('#augchips').addEventListener('click', e => { const b = e.target.closest('[data-ra]'); if (b) maj(() => { S.augs = S.augs.filter(a => a !== b.dataset.ra); }); });
  $('#stage').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) { S.stage = +b.dataset.v; S.moment = null; render(); } });
  $('#undo').addEventListener('click', () => { const h = hist.pop(); if (!h) return; Object.assign(S, JSON.parse(h)); $('#undo').disabled = !hist.length; hideTip(); render(); });
  $('#clear').addEventListener('click', () => { if (hasInput() || S.pin || S.stage !== 2) maj(() => { Object.assign(S, JSON.parse(JSON.stringify(VIDE)), {open: [], view: 'cap', moment: null}); $('#q').value = ''; }); scrollTo(0, 0); });
  for (const [id, k] of [['#sort', 'sort'], ['#rank', 'rank'], ['#style', 'style'], ['#mint', 'minT']]) $(id).addEventListener('change', e => { S[k] = e.target.value; render(); });
  $('#showx').addEventListener('change', e => { S.showx = e.target.checked; render(); });
  $('#vt').addEventListener('click', e => { const b = e.target.closest('[data-view]'); if (b) { S.view = b.dataset.view; hideTip(); renderView(); save(); } });

  const redrawRow = id => {
    const row = document.querySelector(`#list .row[data-id="${CSS.escape(id)}"]`), i = lastList.findIndex(r => r.c.id === id);
    if (row && i >= 0) row.outerHTML = rowHTML(lastList[i], i); else renderView();
  };
  const toggle = id => { S.open = S.open.includes(id) ? S.open.filter(x => x !== id) : [...S.open, id]; redrawRow(id); save(); };
  $('#view').addEventListener('click', e => {
    if (e.target.closest('a')) return;
    const h = s => e.target.closest(s); let b;
    if ((b = h('[data-pin]'))) return maj(() => { S.pin = S.pin === b.dataset.pin ? null : b.dataset.pin; });
    if ((b = h('[data-goto]'))) {                      // fiche complète : onglet Compos, compo dépliée
      const id = b.dataset.goto, c = M.C.find(x => x.id === id);
      Object.assign(S, {view: 'comps', style: '', minT: '', showx: S.showx || !M.visible(c, S), open: [id]});
      hideTip(); render(); document.querySelector(`#list .row[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({block: 'start'}); return;
    }
    if ((b = h('[data-tab]'))) { tabOf[b.dataset.cid] = b.dataset.tab; hideTip(); return redrawRow(b.dataset.cid); }
    if ((b = h('[data-m]'))) { S.moment = b.dataset.m; return renderView(); }
    if ((b = h('[data-take]'))) return maj(() => { S.augs = [...S.augs.filter(a => a !== b.dataset.take), b.dataset.take].slice(-4); S.offre = []; });
    if (h('#ofclr')) return maj(() => { S.offre = []; });
    if ((b = h('[data-aa]')) || (b = h('[data-of]'))) { const a = b.dataset.aa || b.dataset.of; maj(() => { S.offre = [...S.offre.filter(x => x !== a), a].slice(-3); }); if (b.dataset.aa) $('#ofq')?.focus(); else $('#view').scrollIntoView({block: 'nearest'}); return; }
    if (h('.det')) return;
    if ((b = h('[data-open]'))) toggle(b.dataset.open);
  });
  $('#view').addEventListener('input', e => { if (e.target.id === 'ofq') { const q = norm(e.target.value.trim()); $('#ofsug').innerHTML = q.length < 2 ? '' : suggestions(q, S.offre); } });
  $('#view').addEventListener('keydown', e => {
    if (e.target.id === 'ofq') { if (e.key === 'Enter') $('#ofsug button')?.click(); return; }
    const b = e.target.closest('.rb[data-open]');
    if (!b || e.target !== b || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault(); const id = b.dataset.open; toggle(id);
    document.querySelector(`#list .row[data-id="${CSS.escape(id)}"] .rb`)?.focus();
  });

  /* ---------------------------------------------------------- textes fixes */
  const m = D.meta, age = Math.floor((Date.now() - new Date(m.date + 'T12:00').getTime()) / 864e5);
  $('#sub').innerHTML = `Set ${esc(m.setNum)} · patch ${esc(m.patch)} · données du ${esc(new Date(m.date + 'T12:00').toLocaleDateString('fr-FR', {day: 'numeric', month: 'long'}))}${age >= 7 ? `<br><b>Vieilles de ${age} jours.</b>` : ''}`;
  $('#src').innerHTML = `Sources : <a href="https://www.metatft.com/comps" target="_blank" rel="noopener">MetaTFT</a> (statistiques, plateaux réels par niveau, objets, textes du jeu), <a href="https://tftacademy.com/tierlist/comps" target="_blank" rel="noopener">TFTAcademy</a> (rangs des experts, guides, augments par moment)${m.opgg ? ' et <a href="https://op.gg/tft/meta-trends/comps" target="_blank" rel="noopener">OP.GG</a> (deuxième avis sur les places moyennes)' : ''}. ${D.comps.length} compos, ${(m.boards.platine || 0).toLocaleString('fr-FR')} plateaux Platine+ sur ${m.days} jours. Pour lire un avis humain sur les transitions : <a href="https://tftflow.com" target="_blank" rel="noopener">TFTflow</a>.`;
  $('#howto').innerHTML = `
    <p>Chaque compo reçoit des points : <b>sa force</b>, plus <b>ce que tu as</b>.</p>
    <ul>
      <li><b>Force</b> : 60 % de statistiques (MetaTFT et OP.GG à parts égales) et 40 % de rang d'expert TFTAcademy. OP.GG corrige un défaut de MetaTFT : une compo de reroll ratée n'y est pas comptée comme telle, ce qui embellit sa moyenne.</li>
      <li><b>Ce que tu as</b> : pour chaque unité, la page regarde dans ${D.debuts.n.toLocaleString('fr-FR')} manches réelles si elle est plus fréquente dans les débuts de cette compo que dans les autres. Une unité que tout le monde joue compte peu, une unité typique compte beaucoup, même si elle ne finit pas dans le plateau final. Une unité sans rapport ne pénalise presque pas.</li>
      <li>Une seule unité compte à moitié : il en faut trois pour dessiner un vrai cap. Les étoiles, les composants et les augments s'ajoutent.</li>
      <li><b>Emblèmes</b> : la page cherche la compo viable qui tire le plus de ceux que tu as. Elle regarde les vraies parties jouées avec chaque emblème et chaque paire : vers quel carry vont les joueurs, et s'il finit mieux que d'habitude. Elle refait ensuite le plateau autour de ce carry : palier atteint, unité posée seulement pour son trait remplacée par une plus utile. Une compo faible ne passe pas devant juste parce que l'emblème y entre. Les emblèmes gagnés en récompense (Smeech, 5 Hyperpop) sont mis de côté : on les reçoit quand on gagne déjà, ils fausseraient la mesure.</li>
    </ul>
    <p><b>Les trois options</b> sont trois plans différents : deux compos presque identiques sont regroupées. <b>« Prends si ça passe »</b> classe les unités selon ce qu'elles apportent à tes options, leur effet immédiat sur ton plateau et la chance réelle de les voir, calculée avec les probabilités du shop.</p>
    <p><b>Ordre des objets</b> : les parties publiées ne montrent que le plateau final, jamais l'ordre de fabrication. La page le déduit de trois mesures chez les joueurs Diamant et plus : l'objet dont presque personne ne se passe sur ce porteur vient d'abord ; le porteur le plus souvent complet avant les autres passe avant ; à égalité, le guide TFTAcademy départage. Les explications (sorts lancés, armure enlevée) sont calculées avec les fiches du jeu.</p>
    <p><b>« Joue ça »</b> estime les combats gagnés à partir des plateaux réels des niveaux 4 et 5. C'est un ordre de grandeur : il ignore les objets, les étoiles et le placement.</p>
    <p><b>Limites</b> : ce sont des moyennes. Elles ne voient ni les autres joueurs de ta partie, ni la rencontre de départ.</p>`;

  if (location.hash === '#debug') window.BDEBUG = {M, D, get S() { return S; }, get X() { return X; }, render};
  render();
})();
