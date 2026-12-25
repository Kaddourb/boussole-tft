'use strict';
/* Boussole TFT 3 : affichage. Les calculs sont dans moteur.js, les règles du jeu dans regles.js.
   Données : window.BOUSSOLE (data/data.js) et window.BOUSSOLE_IMG (data/images.js),
   écrites par mettre_a_jour.py. */
(function () {
  const D = window.BOUSSOLE, R = window.REGLES;
  const $ = s => document.querySelector(s);
  if (!D || !D.comps || !window.BOUSSOLE_CALCULS) { $('#err').hidden = false; $('#main').hidden = true; return; }
  const X0 = window.BOUSSOLE_CALCULS, FO = window.FORGE(X0.forge, D), EC = window.ECONOMIE(D, R), M = window.MOTEUR(D, R, FO, EC), CB = window.COMBAT(X0.combat, FO);

  /* ------------------------------------------------------------ outils */
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const nf = (x, d = 1) => Number(x).toLocaleString('fr-FR', {minimumFractionDigits: d, maximumFractionDigits: d});
  const pc = x => Math.round(x * 100) + ' %';
  const U = D.units, T = D.traits, IT = D.items, AG = D.augs;
  const IMG = new Set(window.BOUSSOLE_IMG || []);
  const KEY = 'boussole-tft-v3';      // clé différente des versions 1 et 2 : les trois peuvent cohabiter
  const STYLE = {reroll1: 'Reroll 1 PO', reroll2: 'Reroll 2 PO', reroll3: 'Reroll 3 PO', fast8: 'Fast 8', fast9: 'Fast 9'};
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
  let S = {...VIDE, rank: 'platine', sort: 'best', style: '', minT: '', open: [], view: 'cap', moment: null, lab: null, duel: null};
  try { Object.assign(S, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
  S.own = (S.own || []).filter(o => U[o.u]);
  for (const k of ['comp', 'done']) for (const i of Object.keys(S[k] || {})) if (!IT[i]) delete S[k][i];
  S.augs = (S.augs || []).filter(a => AG[a]); S.offre = (S.offre || []).filter(a => AG[a]);
  if (!M.trouver(S.pin)) S.pin = null;
  if (S.lab && !(Array.isArray(S.lab.b) && S.lab.b.every(u => FO.ui.has(u)))) S.lab = null;
  if (S.duel && !(+S.duel.L >= 4 && +S.duel.L <= 7 && (!S.duel.e || Array.isArray(S.duel.e) && S.duel.e.every(x => FO.ui.has(x.u))))) S.duel = null;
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
    const petit = S.stage === 2 ? 4 : 9, niv = S.stage === 2 ? 5 : M.niveau(X.opts[0].c, S.stage);       // au stage 2, les 4 PO et plus passent en petit
    $('#units').innerHTML = COSTS.map(k => {
      const us = UNITS.filter(u => u.cost === k && ok.has(u.id));
      if (!us.length) return '';
      const od = R.odds[niv][k - 1];
      return `<div class="grp k${k}"><i></i>${k === 7 ? 'Spéciaux (7 PO)' : k + ' PO'}${od ? `<small>${od} % du shop au niveau ${niv}</small>` : ''}</div><div class="grid${k >= petit && !q ? ' gs' : ''}">${us.map(u => {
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
  const tierB = (c, av) => c.tier ? `<span class="tier t${esc(av?.tier || c.tier)}" title="Rang calculé par la Boussole : place attendue ${nf(av?.y || c.yE || c.y, 2)}${av && av.sans - av.y >= .03 ? ` avec tes emblèmes, ${nf(av.sans, 2)} sans` : ''}">${esc(av?.tier || c.tier)}</span>` : '<span class="tier tM">–</span>';
  const cop = (us, nom, texte) => window.CODE ? CODE.bouton(D, us, nom, texte) : '';
  const versAtelier = (us, h, txt = 'Ouvrir dans l\'atelier') => `<button type="button" class="go sec" data-lab="${esc(us.join(','))}" data-labh="${esc(h || '')}">${txt}</button>`;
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
    const v = s?.raw ? `Noyau réuni : vraies parties finies avec ${court(c.q || c.mainU)} en porteur et ${liste((c.noyau || []).map(court))}, ${nf(s.raw.avg, 2)} de moyenne sur ${s.n.toLocaleString('fr-FR')} parties (${RANKN[S.rank]}, ${D.meta.days} jours). ` : c.mesure ? 'Compo construite pour ta main : place estimée d\'après la compo la plus proche. ' : '';
    return v + 'La place attendue part de là, ajoute les parties où la compo rate en route, et ce que ce plateau fait mieux ou moins bien que les autres.';
  }
  const plus = v => v >= 1.1 ? '+++' : v >= .5 ? '++' : v >= .12 ? '+' : v <= -.3 ? '−−' : v <= -.12 ? '−' : '·';
  /* emblèmes : « +0,5 place » = on finit en moyenne une demi-place plus haut */
  const gp = d => `${d < 0 ? '+' : '−'}${nf(Math.abs(d), 1)} place`;
  const etl = (n, t) => `${n}${T[t].stars ? '★' : ''} ${T[t].name}`;
  const de = n => (/^[AEIOUÉÈ]/.test(n) ? 'd\'' : 'de ') + n;
  const liste = l => l.length > 1 ? l.slice(0, -1).join(', ') + ' et ' + l[l.length - 1] : l[0] || '';
  // « 7 Ionic Spark (6 + l'emblème), sur Miss Fortune »
  const embTxt = e => !e.s ? 'n\'active aucun palier ici' : `${etl(e.s, e.t)} (${e.n}${T[e.t].stars ? '★' : ''} + ${e.k > 1 ? 'tes ' + e.k + ' emblèmes' : 'l\'emblème'})${e.sur.length ? `, sur ${e.sur.map(court).join(' et ')}` : ''}`;
  // les échanges par rapport à mon plateau
  const echange = p => !p.plus.length ? '' : `${liste(p.plus.map(court))} ${p.plus.length > 1 ? 'entrent' : 'entre'} à la place ${de(liste(p.moins.map(court)))}`;
  // pourquoi X plutôt que Y : la différence de place, découpée en traits, unité et associations
  const palierDe = (t, n) => Math.max(0, ...(T[t].bps || []).filter(x => x <= n));
  function raisons(L, h, b, x, y, emb) {
    const R = b.filter(i => i !== y), a = FO.apport(L, h, [...R, x], x, emb), o = FO.apport(L, h, b, y, emb), d = [];
    // trait par trait, la différence entre les deux : un palier déjà atteint et gardé ne se compte pas
    for (const t of new Set([...a.det, ...o.det].map(z => z[0]))) {
      const p = a.det.find(z => z[0] === t), q = o.det.find(z => z[0] === t), v = (p ? p[2] : 0) - (q ? q[2] : 0), np = p ? p[1] : q[1] - 1, nq = q ? q[1] : p[1] - 1;
      if (Math.abs(v) >= .05) d.push([v, v > 0 ? `ouvre ${palierDe(t, np)} ${T[t].name}` : palierDe(t, nq) ? `perd ${palierDe(t, nq)} ${T[t].name}` : `${T[t].name} en trop`]);
    }
    const c = a.corps - o.corps, p = a.paires - o.paires;
    if (Math.abs(c) >= .05) d.push([c, c > 0 ? 'unité plus forte en soi' : 'unité moins forte en soi']);
    if (Math.abs(p) >= .06) d.push([p, p > 0 ? 'marche mieux avec le reste' : 'marche moins bien avec le reste']);
    return {tot: a.tot - o.tot, d: d.sort((m, n) => Math.abs(n[0]) - Math.abs(m[0])).slice(0, 3)};
  }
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
      `<p class="eml${e.s || e.deja ? '' : ' nul'}">${iimg(e.i, 'mi')}<span>${e.s ? `<b>${esc(etl(e.s, e.t))}</b>${esc(embTxt(e).slice(etl(e.s, e.t).length))}` : e.deja ? `<b>${esc(etl(e.deja, e.t))}</b> déjà actif sans l'emblème${e.sur.length ? ` : sur ${esc(e.sur.map(court).join(' et '))}, il lui donne le trait en plus` : ''}` : `${esc(T[e.t].name)} : n'active rien dans cette compo`}</span></p>`).join('')}${changeTxt(r.c, p)}</div>`)
      + manque.map(x => `<p class="eml moins">${iimg(x.id, 'mi')}<span>Beaucoup y jouent l'emblème ${esc(traitDe(x.id))}. Sans lui, <b>${gp(x.d)}</b> environ.</span></p>`).join('');
  }
  // la raison d'un échange : d'abord ce qu'il rapporte, puis ce qu'il coûte ; sinon, l'habitude des vrais joueurs
  function pourquoi(r, p, c) {
    if (!r) return ''; const bon = r.d.filter(x => x[0] > 0), non = r.d.filter(x => x[0] < 0), l = M.listeDe(M.lotsDe(S));
    if (bon.length) return ` : ${esc(bon.map(x => x[1]).join(', '))}${non.length && -non[0][0] > .1 ? `, mais ${esc(non[0][1])}` : ''}`;
    const e = l.length ? M.equipiers(c.mainU, l) : null;
    return e && (e.get(p.plus[0]) || 0) >= .1 ? ' : souvent jouée avec ces emblèmes' : '';
  }
  function changeTxt(c, p) {
    if (!p.plus.length) return '';
    const own = p.plus.filter(u => X.own.has(u)), h = c.h, emb = M.lotsDe(S).length ? FO.emb(M.lotsDe(S).map(([i, k]) => [M.EMB[i], k])) : null;
    let r = null; if (p.plus.length === 1 && p.moins.length === 1) r = raisons(c.L, h, c.ix, FO.ui.get(p.plus[0]), FO.ui.get(p.moins[0]), emb);
    return `<p class="eml ech"><span>${esc(echange(p))}${own.length ? ` <em class="pl2">(${own.length === p.plus.length ? 'tu l\'as déjà' : 'tu as ' + esc(liste(own.map(court)))})</em>` : ''}${pourquoi(r, p, c)}.</span></p>`;
  }
  const nomPart = p => p.k === 'm' ? 'sans ' + iimg(p.id, 'mi') + 'emblème ' + esc(traitDe(p.id)) : p.k === 'u' ? tile(p.id, {alt: ''}) + esc(court(p.id)) + (p.s > 1 ? ' ' + stars(p.s) : '') : p.k === 'a' ? `<img class="mi" src="${esc(src('g/' + p.id + '.webp'))}" alt="">${esc(AG[p.id]?.name)}` : iimg(p.id, 'mi') + esc(iname(p.id));

  /* ---------------------------------------------------------- onglet « Mon cap » */
  // d'abord une estimation, remplacée dès que le vrai calcul de combat est fini : la saisie reste instantanée
  const couleur = (v, n) => { const d = v - D.debuts.moy[n]; return d > .05 ? 'good' : d < -.05 ? 'bad' : ''; };
  const gagne = (us, n) => { const v = ON.vite(S, us, n); return `<b class="${couleur(v, n)}" data-gagne="${n}|${esc(us.join())}">${pc(v)}</b>`; };
  let minuteur = 0;
  function preciser() {
    clearTimeout(minuteur);
    const l = [...document.querySelectorAll('#view [data-gagne]')]; if (!l.length) return;
    minuteur = setTimeout(function suite() {
      const el = l.shift(); if (!el) return;
      if (el.isConnected) { const [n, us] = el.dataset.gagne.split('|'), v = ON.exact(S, us.split(','), +n); el.textContent = pc(v); el.className = couleur(v, +n); }
      if (l.length) minuteur = setTimeout(suite, 0);
    }, 120);
  }
  function plateauHTML() {
    if (!S.own.length) return `<div class="blk"><h3>Joue ça</h3><p class="sn">Entre tes premières unités (même celles du banc) : tu verras le meilleur plateau à poser, ce qui se garde et ce qui se vend.</p></div>`;
    const pl = M.plateau(S, X.opts), ref = D.debuts.moy, w = pl.niv;
    const n0 = Math.min(5, pl.board.length), avec5 = pl.plus ? [...pl.board, pl.plus].slice(0, 5) : null;
    const jauge = (us, n) => `${gagne(us, n)} des combats gagnés <span class="sp">(moyenne ${pc(ref[n])})</span>`;
    const est = S.stage === 2 && pl.board.length >= 4 ? `<p class="est" title="Vrais taux de victoire, ajustés à tes étoiles par la simulation. Même calcul que l'onglet Combat">≈ ${jauge(pl.board.slice(0, 5), n0)}${avec5 && avec5.length === 5 && n0 === 4 ? `<br>avec ${esc(court(pl.plus))} au niveau 5 : ≈ ${jauge(avec5, 5)}` : ''}</p>`
      : S.stage === 2 ? `<p class="est sp">${4 - pl.board.length} unité${pl.board.length < 3 ? 's' : ''} de plus pour estimer tes combats.</p>` : '';
    const li = (t, xs, f) => xs.length ? `<div class="sr"><span class="sl">${t}</span>${xs.map(f).join('')}</div>` : '';
    const tg = x => `<span class="tag">${tile(x.u, {alt: ''})}${esc(court(x.u))}${x.s > 1 ? ' ' + stars(x.s) : ''}${nbs(x.pour)}</span>`;
    return `<div class="blk"><h3>Joue ça <span>niveau ${w}</span></h3>
      <div class="bd big">${pl.board.map(u => `<span class="cu">${tile(u, {st: X.own.get(u)?.s, alt: ''})}<span class="un">${esc(shortName(u))}</span></span>`).join('')}${pl.plus ? `<span class="cu nx"><span class="un">+ niv. 5</span>${tile(pl.plus, {st: X.own.get(pl.plus)?.s, alt: ''})}<span class="un">${esc(shortName(pl.plus))}</span></span>` : ''}</div>
      ${est}${pl.autre ? `<div class="sr"><span class="sl">Au niveau 5, plutôt</span>${pl.autre.map(u => `<span class="tag">${tile(u, {alt: ''})}${esc(court(u))}</span>`).join('')}<span class="sp">≈ ${gagne(pl.autre, 5)}</span></div>` : ''}${li('Garde sur le banc', pl.garder, tg)}${li('Vendable si besoin d\'or', pl.vendre, tg)}</div>`;
  }
  function achatsHTML() {
    const a = M.achats(S, X.opts, 10);
    return `<div class="blk"><h3>Prends si ça passe <span>chance de le voir d'ici ${R.jusqua[S.stage]}${X.opts.some(o => o.c.plan.ou.some(([L]) => L <= M.niveau(o.c, S.stage, true))) ? ', relances du plan comprises' : ''}</span></h3>
      <div class="shop">${a.map(x => `<span class="sh">${tile(x.u, {alt: '', st: X.own.get(x.u)?.s})}<b>${esc(shortName(x.u))}</b><span class="shp">${nbs(x.pour)}</span><small>${pc(x.p)}${x.tempo ? '<br><em title="Renforce tout de suite ton plateau">fort de suite</em>' : x.double ? `<br>vers ${stars(X.own.get(x.u).s + 1)}` : ''}</small></span>`).join('') || '<p class="sn">Rien de prioritaire : garde ton or.</p>'}</div></div>`;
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
    const puces = l => l.map(x => `<button type="button" class="emp" data-goto="${esc(x.c.id)}">${tierB(x.c, x.av)}${esc(x.c.title)}<em>${gp(x.d)}</em></button>`).join('');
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
    const c = o.c, s = o.m.s, e = M.etat(o), pin = S.pin === c.id, ad = o.plan && (o.plan.utiles || o.plan.plus.length) ? o.plan : null, n1 = M.lotsDe(S).reduce((a, l) => a + l[1], 0);
    const pos = o.parts.filter(p => p.v >= .12 && p.k !== 'e').sort((a, b) => b.v - a.v).slice(0, 6), neg = o.parts.filter(p => p.v <= -.3 && !'uem'.includes(p.k) && !M.OUTILS.has(p.id)).slice(0, 2);
    const ach = M.achats(S, [{...o, rang: o.rang, w: 1}], 5, true).filter(x => x.pour.length);
    const deb = M.deblocages(o, S).filter(d => S.stage > 2 || !(d.lvl >= 8)).slice(0, 3), pr = M.preuve(c, S);
    const main = c.F.get(c.mainU), kk = c.ord ? ORD.composants(c, 4).map(x => x[0]) : Object.entries(c.kshare).sort((a, b) => b[1] - a[1]).slice(0, 4).map(x => x[0]);
    return `<article class="opt o${o.rang}${pin ? ' pin' : ''}" data-id="${esc(c.id)}">
      <div class="oh">${nb(o.rang)}<div class="ot"><span class="tt">${tierB(c, o.av)}<strong>${esc(c.title)}</strong></span>
        <span class="ml">${esc([c.mesure ? 'Compo sur mesure pour tes emblèmes' : '', styleTxt(c), c.cont != null ? `convoitée dans ${pc(c.cont)} des parties` : ''].filter(Boolean).join(' · '))}</span></div>
        <div class="os" title="${esc(statTitle(c, s))}"><b>${nf(o.av.y, 2)}</b><span>place attendue${o.av.sans - o.av.y >= .03 ? `<br>avec ${n1 > 1 ? 'tes emblèmes' : 'ton emblème'}` : ''}</span></div></div>
      <div class="et e${e}"><span class="eb"><i style="width:${[6, 34, 67, 100][e]}%"></i></span><b>${ETAT[e]}</b>${pin ? '<span class="pn">ta compo</span>' : ''}</div>
      ${ad ? `<p class="emh"><b>Plateau adapté à ${!n1 || !o.plan.utiles ? 'tes unités' : n1 > 1 ? 'tes emblèmes' : 'ton emblème'}</b>${n1 && o.plan.d <= -.05 ? `<em title="Gain moyen estimé, par rapport à une compo que ${n1 > 1 ? 'ces emblèmes n\'aident' : 'cet emblème n\'aide'} pas">${gp(o.plan.d)}</em>` : ''}</p>` : ''}
      ${finalHTML(c, ad)}
      ${ORD.ligne(c)}
      <div class="trs">${traitBadges(c, ad)}</div>
      ${n1 ? embLignes(o) : ad ? `<div class="emx2">${changeTxt(c, ad)}</div>` : embLignes(o)}
      ${planHTML(c)}
      ${etapeHTML(c)}
      ${pos.length || neg.length ? `<div class="sr"><span class="sl">Tu as déjà</span>${pos.map(p => `<span class="tag it">${nomPart(p)} <em class="pl2">${plus(p.v)}</em></span>`).join('')}${neg.map(p => `<span class="tag it">${nomPart(p)} <em class="mn">${plus(p.v)}</em></span>`).join('')}</div>` : ''}
      ${ach.length ? `<div class="sr"><span class="sl">Prends</span>${ach.map(x => `<span class="tag">${tile(x.u, {alt: ''})}${esc(court(x.u))}${x.double ? ` <em class="sp">vers ${stars(X.own.get(x.u).s + 1)}</em>` : ''} <em class="sp">${pc(x.p)}</em></span>`).join('')}</div>` : ''}
      ${deb.length ? `<div class="dbl"><span class="sl">Débloque</span>${deb.map(d => `<p>${tile(d.u, {alt: ''})}<span><b>${esc(court(d.u))}</b>${d.lvl ? ` (niv. ${esc(d.lvl)})` : ''} : ${esc(d.txt)}${d.aide.length ? ` <em class="pl2">tu as ${esc(d.aide.map(court).join(', '))}</em>` : ''}</span></p>`).join('')}</div>` : ''}
      <div class="sr"><span class="sl">Composants clés</span>${kk.map(k => iimg(k, 'mi' + (S.comp[k] ? ' ok' : ''))).join('')}${main?.its.length ? `<span class="sp">surtout pour ${esc(court(main.u))}</span>` : ''}</div>
      <p class="sn">${[
        c.attend ? `${esc(court(c.mainU))} coûte 5 PO : ${esc(court(c.attend))} porte ses objets jusqu'à son arrivée au niveau 9.` : '',
        pr ? `Parties lancées comme la tienne (${pr.need} unités en commun) et finies ici : place moyenne ${nf(pr.avg, 2)}.` : '',
        c.vrai && c.vrai[1] >= 300 ? `Vraies parties de ce noyau : ${nf(c.vrai[0], 2)} de moyenne (${c.vrai[1].toLocaleString('fr-FR')}).` : '',
        o.var.length ? `Même départ pour : ${o.var.map(v => esc(v.c.title)).join(', ')}.` : ''].filter(Boolean).join(' ')}</p>
      <div class="oa"><button type="button" class="go${pin ? ' on' : ''}" data-pin="${esc(c.id)}">${pin ? 'Ne plus viser' : 'Je vise celle-là'}</button>${c.mesure ? '' : `<button type="button" class="go sec" data-goto="${esc(c.id)}">Fiche complète</button>`}${cop(ad ? ad.us : [...c.F.keys()], c.title + (ad ? ' avec tes emblèmes' : ''), 'Copier le code')}${versAtelier(ad ? ad.us : [...c.F.keys()], c.mainU)}</div>
    </article>`;
  }
  /* Le plan de la compo : quand monter, où relancer, pour qui. Les moments et le nombre de relances sont ceux
     des vraies parties ; la page n'en conseille jamais d'autres. */
  const styleTxt = c => `${STYLE[c.style]}, relance au niveau ${c.plan.ou.map(o => o[0]).join(' puis ')}`;
  const vise = (c, us) => liste(us.map(u => { const t = c.F.get(u)?.t || 2; return `${court(u)}${t > 1 ? ' ' + stars(t) : ''}`; }));
  function consigne(c) {
    const t = c.plan.time, ou = c.plan.ou, a = ou[0], b = ou[1], vers = L => t[L] ? ` vers ${t[L]}` : '', reste = us => us.filter(u => (X.own.get(u)?.s || 0) < (c.F.get(u)?.t || 2)), fois = o => `≈ ${o[1]} relances`;
    if (c.reroll) {
      const L = a[0], rA = reste(a[2]), rB = b ? reste(b[2]) : [], apres = Object.keys(t).map(Number).find(l => l > (b || a)[0]);
      const monte = [5, 6, 7].filter(l => l <= L && t[l] && EC.rang(t[l]) >= EC.DEBUT[S.stage]).map((l, i) => `${i ? '' : 'niveau '}${l}${vers(l)}`).join(', '), M1 = monte && monte[0].toUpperCase() + monte.slice(1);
      if (!rA.length && !rB.length) return `${vise(c, [...a[2], ...(b?.[2] || [])])} : c'est fait. Monte de niveau dès maintenant.`;
      const ser = [...c.F.keys()].filter(u => M.TOTSEUL.has(u) && !X.own.has(u));
      if (S.stage === 2) return `${ser.length ? `Relance 4 fois avant le carrousel (2-4) pour débloquer ${liste(ser.map(court))}. ` : ''}${M1 || 'Reste à ton niveau'}. Achète chaque ${liste(rA.map(court))} qui passe, mais ne relance ${ser.length ? 'plus' : 'pas'} avant le niveau ${L}.`;
      const la = rA.length ? `${S.stage === 3 && monte ? M1 + '. Ensuite, r' : 'R'}este au niveau ${L} : garde 50 PO et relance avec ce qui dépasse, jusqu'à ${vise(c, rA)} (${fois(a)})` : `${vise(c, a[2])} : c'est fait`;
      return `${la}. ${b ? `Puis niveau ${b[0]}${vers(b[0])} pour ${vise(c, rB.length ? rB : b[2])} (${fois(b)}).` : apres ? `Monte au niveau ${apres} après${t[apres] ? `, vers ${t[apres]}` : ''}.` : ''}`;
    }
    if (S.stage === 2) return `Niveau 5${vers(5)}, 6${vers(6)}. Ne relance pas : tout ton or sert à arriver vite au niveau 8.`;
    if (S.stage === 3) return `Niveau ${[6, 7].filter(l => t[l]).map(l => l + vers(l)).join(', ')}. Ne relance toujours pas : il te faut 40 à 50 PO en arrivant au niveau 8.`;
    // une unité qui se débloque avec de l'or en banque (Pyke) : il faut y passer avant de le dépenser
    const banque = [...c.F.keys()].filter(u => !X.own.has(u) && /\d+ PO ou plus/.test(U[u].unlock || '')).map(u => ` Finis un combat avec ${/(\d+) PO ou plus/.exec(U[u].unlock)[1]} PO en banque avant de monter : c'est ce qui débloque ${court(u)}.`).join('');
    const r8 = reste(a[2]); if (!r8.length) return `${vise(c, a[2])} : c'est fait. ${banque ? 'Ne relance plus.' + banque : 'Monte au niveau 9 sans relancer davantage.'}`;
    return `Niveau ${a[0]}${vers(a[0])} : relance pour ${vise(c, r8)} (${fois(a)}). ${t[9] ? `Refais ensuite ton or et passe niveau 9${vers(9)}${b?.[2].some(u => U[u].cost === 5) ? `, pour ${vise(c, b[2].filter(u => U[u].cost === 5))}` : ''}.${banque}` : ''}`;
  }
  function planHTML(c) {
    const l = M.buts(c, S).filter(b => b.v != null && b.t > 1), tard = M.retard(c, S), faible = tard.v >= .8 && l.some(b => b.t === 3);
    const alerte = tard.pourquoi.length ? `Trop tard pour débloquer ${liste(tard.pourquoi.map(court))} : il fallait le faire au stage 2.` : faible ? `Il est tard pour lancer ce reroll avec ce que tu as.` : '';
    return `<div class="plan"><p><b>Ton plan</b> ${esc(consigne(c))}</p>${alerte ? `<p class="bad">${esc(alerte)}</p>` : ''}${l.length ? `<div class="sr"><span class="sl" title="Part des vraies parties de cette compo qui y arrivent, ajustée à ce que tu as et au moment de la partie">Chances d'y arriver</span>${l.slice(0, 5).map(b => `<span class="tag">${tile(b.u, {alt: ''})}${esc(court(b.u))} ${stars(b.t)} <em class="${b.v >= .6 ? 'pl2' : b.v < .35 ? 'mn' : 'sp'}">${b.v >= 1 ? 'fait' : pc(Math.min(.95, b.v))}</em></span>`).join('')}</div>` : ''}</div>`;
  }
  // le prochain plateau sur le chemin de la compo, au niveau que demande son plan
  function etapeHTML(c) {
    const P = c.prog?.moi; if (!P) return '';
    const n = X.own.size, fait = c.reroll && c.plan.ou[0][2].every(u => X.own.get(u)?.s >= 3), L = S.stage === 2 ? (n >= 5 ? 6 : 5) : c.reroll ? Math.max(M.niveau(c, S.stage, S.stage === 3), 0) + (fait ? 1 : 0) : S.stage === 3 ? 7 : c.plan.ou[0][2].every(u => (X.own.get(u)?.s || 0) >= (c.F.get(u)?.t || 2)) ? 9 : 8, x = P[L]; if (!x) return '';
    const v = L <= 6 ? `≈ ${pc(x[1])} des combats avec les étoiles habituelles` : '', tient = c.por?.[L];
    return `<div class="sr etp"><span class="sl">Vise au niveau ${L}</span><span class="bd">${x[0].map(u => tile(u, {have: X.own.has(u), st: M.etoileA(c, u, L)})).join('')}</span><span class="sp">${v}${tient && x[0].includes(tient) ? `${v ? ', ' : ''}objets sur ${esc(court(tient))}` : ''}</span></div>`;
  }
  function viewCap() {
    const h = S.own.length;
    const titre = S.pin ? `Cap : ${X.opts[0].c.title}` : !hasInput() ? (S.stage === 2 ? 'Début de partie : les caps les plus sûrs du patch' : 'Entre tes unités : en attendant, les caps les plus sûrs à ce stade') : X.opts[0] && M.etat(X.opts[0]) >= 2 ? `Cap conseillé : ${X.opts[0].c.title}` : 'Rien n\'est joué : garde ces trois options ouvertes';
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
    const lots = M.lotsDe(S), L = M.ouvertures(S.own, lots), h = S.own.length > 0, moy = L.reduce((s, x) => s + x.f.win, 0) / L.length;
    if (!L.length) return '<div class="empty">Pas assez de données pour regrouper les débuts de partie. Relance la mise à jour.</div>';
    const id2 = new Map(X.opts.map(o => [o.c.id, o.rang]));
    return `<div class="rh"><h2>${h && L[0].m >= .35 ? 'Ton départ ressemble à : ' + esc(L[0].f.name) : lots.length ? 'Les débuts où ton emblème sert le plus vite' : 'Les débuts qui gagnent et qui mènent loin'}</h2>
      <p class="lead">Quoi poser au niveau 4, qui ajouter au 5, puis au 6, et où ça mène. Le pourcentage dit s'il gagne vite, la liste de droite vers quelles compos il garde des unités utiles.</p></div>
      <div class="ouvs">${L.map(({f, m, emb}) => {
        const tiens = X.own, d = f.win - moy;
        return `<article class="ouv${h && m >= .5 ? ' first' : ''}">
          <div class="ouh"><strong>${esc(f.name)}</strong>${h && m >= .2 ? `<span class="mt2">${pc(m)} comme toi</span>` : ''}
            <span class="ps2"><b class="${d > .04 ? 'good' : d < -.04 ? 'bad' : ''}">${pc(f.win)}</b> combats gagnés</span><span class="ps2">${(n => n >= 300 ? `vu dans <b>${n.toLocaleString('fr-FR')}</b> manches` : 'trouvé par le calcul')(f.prog.reduce((s, p) => s + (p[5] || 0), 0))}</span></div>
          <div class="oub"><div class="oup">${f.prog.map(([lv, us, win, plus, moins, vu]) => { const e = win - (D.debuts.moy?.[lv] || win); return `<div class="opl"><div class="opn"><b>Niv. ${lv}</b><span class="${e > .04 ? 'good' : e < -.04 ? 'bad' : ''}" title="Combats gagnés avec ce plateau${vu ? `, vu dans ${vu.toLocaleString('fr-FR')} vraies manches` : ', estimé par le calcul'}. Moyenne au niveau ${lv} : ${pc(D.debuts.moy?.[lv] || win)}">${pc(win)}</span></div>
            <div class="bd big">${us.map(u => `<span class="cu${tiens.has(u) ? ' have' : ''}">${tile(u, {have: tiens.has(u), alt: '', lock: true, cls: plus.includes(u) ? 'new' : ''})}<span class="un" data-tu="${esc(u)}">${esc(shortName(u))}</span></span>`).join('')}${cop(us, `${f.name}, niveau ${lv}`)}</div>${moins.length ? `<p class="sn">${esc(moins.map(court).join(', '))} sort du plateau.</p>` : ''}${(emb?.niv[lv] || []).map(e => `<p class="sn emo">${iimg(e.i, 'mi')}<span>Ton emblème sur ${esc(e.sur.map(court).join(' et '))} : <b class="good">${esc(etl(e.s, e.t))}</b></span></p>`).join('')}</div>`; }).join('')}
            ${f.prog[0][2] < .5 ? `<p class="sn">Perd plus d'un combat sur deux au niveau 4 : il se rattrape ensuite, ne casse pas ton or pour ça.</p>` : ''}</div>
          <div class="des"><span class="sl">Mène à${f.souple >= 3 ? ' (départ souple)' : f.souple < 1.5 ? ' (une seule vraie suite)' : ''}</span>${f.vers.slice(0, 5).map(v => `<button type="button" class="dv" data-goto="${esc(v.c.id)}"><span class="dn">${id2.has(v.c.id) ? nb(id2.get(v.c.id)) : ''}${tierB(v.c)}${esc(v.c.title)}</span><span class="db"><i style="width:${Math.max(3, v.part * 100).toFixed(0)}%"></i></span><span class="dp">${pc(v.part)}</span><span class="da" title="Place attendue de cette compo">${nf(v.avg, 2)}</span></button>`).join('')}</div></div>
        </article>`;
      }).join('')}</div>
      <p class="hint">Contour pointillé : l'unité qui arrive à ce niveau. Le pourcentage sous « Niv. » : combats gagnés avec ce plateau et les étoiles habituelles à ce niveau${D.debuts.moy ? ` (en moyenne ${[4, 5, 6].map(l => `${pc(D.debuts.moy[l])} au niveau ${l}`).join(', ')})` : ''}. À droite d'une compo : à quel point ce départ y mène, puis la place attendue.</p>`;
  }

  /* ---------------------------------------------------------- onglet « Compos » */
  const tabOf = {};
  const TABS = [['lv', 'Par niveau'], ['obj', 'Ordre des objets'], ['var', 'Variantes'], ['emb', 'Emblèmes'], ['aug', 'Augments'], ['why', 'Pourquoi elle marche']];
  function varsHTML(c) {
    if (!c.vars.length && !c.alt.length) return '<p class="sn">Pas encore assez de vraies parties proches de ce plateau.</p>';
    const base = new Set(c.F.keys());
    return `<div class="vars">${c.vars.map(([L, us, cnt, avg]) => {
      const added = us.filter(u => !base.has(u)), gone = [...base].filter(u => !us.includes(u));
      return `<div class="var"><div class="lv"><b>Niv. ${L}</b><span>place moy. ${nf(avg, 2)}</span><span>${cnt.toLocaleString('fr-FR')} parties</span></div>
        <div><div class="bd">${us.slice().sort((a, b) => U[a].cost - U[b].cost).map(u => tile(u, {have: X.own.has(u), cls: base.has(u) ? '' : 'new', st: c.F.get(u)?.t || 0})).join('')}${cop(us, `${c.title}, variante niveau ${L}`)}</div>
        <p class="sn">${added.length || gone.length ? `${added.length ? '+ ' + esc(added.map(uname).join(', ')) : ''}${added.length && gone.length ? ' · ' : ''}${gone.length ? '− ' + esc(gone.map(uname).join(', ')) : ''}` : 'Exactement mon plateau.'}</p></div></div>`;
    }).join('')}
      ${c.alt.length ? `<div class="var"><div class="lv"><b>Objets</b><span>autre trio qui marche</span></div><div class="kit">${c.alt.map(([u, its]) => `<div class="kr">${tile(u, {have: X.own.has(u)})}<div class="its">${its.map(i => iimg(i)).join('')}</div></div>`).join('')}</div></div>` : ''}
      <p class="sn">Ce sont de vrais plateaux joués autour du même noyau. Contour pointillé : unité absente du mien.</p></div>`;
  }
  // le plan en une phrase, sans tenir compte du moment de la partie
  function planLong(c) {
    const p = c.plan, b = p.buts.filter(x => x[1] > 1 && x[3]).slice(0, 4);
    return `${STYLE[c.style]} : ${c.reroll ? `${[...c.F.keys()].some(u => M.TOTSEUL.has(u)) ? 'à part les 4 relances du stage 2 qui débloquent ' + liste([...c.F.keys()].filter(u => M.TOTSEUL.has(u)).map(court)) + ', ' : ''}ne relance pas avant le niveau ${p.ou[0][0]}, puis reste-y tant que tes unités à ${[...new Set(p.ou[0][2].map(u => U[u].cost))].sort().join(' et ')} PO ne sont pas ★★★` : 'aucune relance avant le niveau 8, où tu cherches tes 4 PO ★★'}.${b.length ? ` Dans les vraies parties : ${b.map(([u, t, v]) => `${court(u)} ${stars(t)} ${pc(v)}`).join(', ')}.` : ''}`;
  }
  function progHTML(c) {
    const P = c.prog, m = P?.moi; if (!m) return `<p class="sn">Compo construite pour ta main : suis les étapes de ${esc(M.C.find(x => x.id === c.ref)?.title || 'la compo la plus proche')} jusqu'au niveau 8.</p>`;
    const ou = new Map(c.plan.ou.map(o => [o[0], o])), fl = P.final || {}; let prev = null;
    const rows = [4, 5, 6, 7, 8, 9, 10].filter(L => m[L]).map(L => {
      const [us, v] = m[L], t = c.plan.time[L], o = ou.get(L), out = prev ? [...prev].filter(u => !us.includes(u)) : [], q = c.por?.[L];
      const r = {lv: 'Niveau ' + L, L, roll: !!o, us: us.slice().sort((x, y) => U[x].cost - U[y].cost).map(u => [u, prev && !prev.has(u)]),
        sub: [t ? 'vers ' + t : L === 4 ? 'stage 2' : 'si la partie dure', o ? `≈ ${o[1]} relances` : ''].filter(Boolean).join(' · '),
        note: [o && o[2].length ? `Relance pour ${vise(c, o[2])}` : '', L <= 6 ? `≈ ${pc(v)} des combats gagnés` : fl[L]?.[0] > 200 ? `finir à ce niveau : place ${nf(fl[L][1], 2)}` : '', out.length ? `${out.map(court).join(', ')} ${out.length > 1 ? 'sortent' : 'sort'}` : '', q && us.includes(q) ? `objets sur ${court(q)}` : '', L === 8 && P.attente ? `${liste(P.attente[0].map(court))} (5 PO) ${P.attente[0].length > 1 ? 'viennent' : 'vient'} surtout au niveau 9 : ${liste(P.attente[1].map(court))} en attendant` : ''].filter(Boolean).join(' · ')};
      prev = new Set(us); return r;
    });
    return `<div><p class="sn plt">${esc(planLong(c))}</p><div class="steps">${rows.map(x => `<div class="step${x.roll ? ' roll' : ''}">
        <div class="lv"><b>${x.lv}</b><span>${esc(x.sub)}</span>${x.roll ? '<em>Relance ici</em>' : ''}</div>
        <div><div class="bd">${x.us.map(([u, n]) => tile(u, {have: X.own.has(u), cls: n ? 'new' : '', st: M.etoileA(c, u, x.L)})).join('')}${cop(x.us.map(b => b[0]), `${c.title}, ${x.lv.toLowerCase()}`)}</div><p class="sn">${esc(x.note)}</p></div></div>`).join('')}</div>
      <p class="sn">Chemin calculé en partant de la fin : à chaque niveau, on garde ce qui sert plus tard et on complète avec ce qui gagne des combats tout de suite. Les étoiles sont celles qu'on a vraiment à ce niveau. Contour pointillé : unité qui arrive.</p></div>`;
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
    const rows = ['tous', 'platine', 'diamant', 'master'].map(k => [k, M.stats(c, k)]).filter(([, x]) => x && x.n > 300);
    if (!rows.length) return '<p class="sn">Trop peu de vraies parties sur ce noyau : la place attendue vient surtout du calcul.</p>';
    return `<div><h4>Vraies parties du noyau, ${D.meta.days} jours</h4>
      <div class="rk"><i></i><i>Place</i><i>Top 4</i><i>1er</i><i>Parties</i>${rows.map(([k, x]) => `<span class="${k === S.rank ? 'on' : ''}">${esc(RANKN[k])}</span><b>${nf(x.avg, 2)}</b><b>${nf(x.top4 * 100, 0)} %</b><b>${nf(x.win * 100, 0)} %</b><em>${x.n.toLocaleString('fr-FR')}</em>`).join('')}</div>
      <p class="sn">Noyau : ${esc(court(c.q))} avec trois objets, ${esc(liste(c.noyau.map(court)))}.${c.evo != null && Math.abs(c.evo) >= .03 ? ` Dernière journée : ${c.evo < 0 ? 'en progrès' : 'en recul'} de ${nf(Math.abs(c.evo), 2)} place.` : ''}</p></div>`;
  }
  // ce que chaque unité apporte au plateau, en places : c'est la réponse à « lui ou un trait de plus ? »
  const sgn = (v, d = 2) => (v >= 0 ? '+' : '−') + nf(Math.abs(v), d);
  function apportsHTML(L, h, b, emb, clic) {
    const l = b.map(i => FO.apport(L, h, b, i, emb)).sort((x, y) => y.tot - x.tot), moy = l.reduce((s, x) => s + x.tot, 0) / l.length, mx = Math.max(.3, ...l.map(x => Math.abs(x.tot - moy))), pq = l.filter(x => x.u !== h).map(x => x.paires).sort((x, y) => x - y), mp = pq.length ? pq[pq.length >> 1] : 0;
    return `<div class="apps">${l.map(x => { const u = FO.UL[x.u], d = x.tot - moy; return `<div class="app"${clic ? ` data-lsel="${esc(u)}" role="button" tabindex="0"` : ''}>${tile(u, {alt: '', have: X.own.has(u)})}<b>${esc(shortName(u))}</b><span class="apb"><i class="${d >= 0 ? 'p' : 'm'}" style="width:${(Math.abs(d) / mx * 50).toFixed(0)}%"></i></span><em class="${d >= 0 ? 'good' : 'bad'}">${sgn(d)}</em>
      <small>${x.u === h ? 'porte les objets' : [...x.det.filter(z => Math.abs(z[2]) >= .04).sort((p, q) => Math.abs(q[2]) - Math.abs(p[2])).slice(0, 2).map(z => `${palierDe(z[0], z[1]) || z[1]} ${T[z[0]].name} ${sgn(z[2])}`), x.paires - mp >= .1 ? 'va bien avec le reste' : x.paires - mp <= -.1 ? 'va moins bien avec le reste' : ''].filter(Boolean).map(esc).join(' · ')}</small></div>`; }).join('')}</div>`;
  }
  // du résultat brut à la place attendue, étape par étape
  function calcHTML(c) {
    if (!c.calc) return `<p class="sn">Place attendue : <b>${nf(c.y, 2)}</b>.</p>`;
    const [mieux, rate, modele] = c.calc, li = (t, v) => `<span>${t}</span><b>${v}</b>`;
    if (!c.vrai || c.vrai[1] < 300) return `<div class="calc">${li('Calcul seul, trop peu de vraies parties', nf(c.y, 2))}</div>`;
    const base = c.vrai[0] + mieux + rate, k = 3000 / (c.vrai[1] + 3000);
    return `<div class="calc">${li('Vraies parties, noyau réuni', nf(c.vrai[0], 2))}${li(mieux <= 0 ? 'Ce plateau fait mieux que les leurs' : 'Ce plateau fait un peu moins bien que les leurs', sgn(mieux))}${li(rate > 0 ? 'Parties où la compo rate en route' : 'Correction mesurée sur les rerolls', sgn(rate))}${Math.abs((modele - base) * k) >= .02 ? li(`Prudence, ${c.vrai[1].toLocaleString('fr-FR')} parties seulement`, sgn((modele - base) * k)) : ''}${li('<b>Place attendue</b>', nf(c.y, 2))}${(av => av.sans - av.y >= .03 ? li('Avec les emblèmes que tu as', nf(av.y, 2)) : '')(M.avec(c, M.lotsDe(S), S.rank))}</div>`;
  }
  function whyTab(c) {
    const p = c.note || {}, l = [7, 8, 9, 10].filter(L => p[L]).map(L => `niv. ${L} → ${nf(Math.max(1, Math.min(8, p[L])), 1)}`).join(' · ');
    return `<div class="lvg"><div><h4>Ce que chaque unité rapporte <span class="sp">(en places, par rapport à la moyenne du plateau)</span></h4>${apportsHTML(c.L, c.h, c.ix, null)}
      <p class="sn">Traits, force propre et associations mesurés sur ${D.meta.lignes ? D.meta.lignes.toLocaleString('fr-FR') : 'des dizaines de milliers de'} plateaux réels. Une barre rouge n'est pas une mauvaise unité : c'est la première à remplacer si tu trouves mieux.</p></div>
      <div class="side">${statsHTML(c)}<div><h4>D'où vient la place attendue</h4>${calcHTML(c)}<p class="sn">${l ? ` Place prévue si tu finis au ${esc(l)}.` : ''}</p>
      ${c.aussi?.length ? `<p class="sn">Mêmes unités, autre porteur possible : ${esc(c.aussi.map(court).join(', '))}.</p>` : ''}</div></div></div>`;
  }
  // aucun site public ne donne la place moyenne par augment : on croise ce que l'augment touche dans la
  // compo (traits, objets, économie) avec les notes d'experts, données par moment de la partie
  function augList(c) {
    const pro = new Map(c.augTier), out = [];
    for (const a in AG) {
      const v = M.ptsAugment(c, a, S), t = Object.values(D.augStage || {}).map(x => x[a]).filter(Boolean), g = t.length ? Math.max(...t.map(x => ({S: 1.1, A: .7, B: .25, C: -.4}[x] || 0))) : -.1;
      if (v >= .3 && v + g >= .75) out.push({id: a, s: v + g, pro: pro.get(a) || '', trait: AG[a].traits.some(x => c.core.has(x))});
    }
    return out.sort((x, y) => y.s - x.s).slice(0, 30);
  }
  const augImg = a => `<img src="${esc(src('g/' + a + '.webp'))}" alt="">`;
  function augTab(c) {
    const L = augList(c);
    if (!L.length) return '<p class="sn">Pas d\'augment conseillé pour cette compo.</p>';
    return `<div class="aggs">${[[3, 'Prismatiques'], [2, 'Or'], [1, 'Argent'], [0, 'Autres']].map(([t, name]) => {
        const xs = L.filter(x => (AG[x.id]?.tier || 0) === t);
        return xs.length ? `<div class="agg"><h5 class="r${t}">${name}</h5><div class="augl">${xs.map(x => `<span class="ag${S.augs.includes(x.id) ? ' ok' : ''}" data-ta="${esc(x.id)}">${augImg(x.id)}${esc(AG[x.id].name)}${x.trait ? '<em class="pt">trait</em>' : ''}${x.pro ? `<em class="tt2">${esc(x.pro)}</em>` : ''}</span>`).join('')}</div></div>` : '';
      }).join('')}</div>
      <p class="sn">« trait » : renforce un trait de la compo. S ou A : noté ainsi par des joueurs pros pour des plateaux semblables. Les statistiques par augment ne sont plus publiques : c'est un avis raisonné, pas une mesure.</p>`;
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
    const why = plan ? '' : `<div class="sum"><div class="sr"><span class="sl">Pourquoi ce rang</span><span class="sm">Force <b>${sg(r.force)}</b></span>${p.map(x => `<span class="tag it">${nomPart(x)} <em class="${x.v > 0 ? 'pl2' : 'mn'}">${sg(x.v)}</em></span>`).join('')}${r.hors ? `<span class="sm">Aucune de tes unités <b>${sg(-r.hors)}</b></span>` : ''}<span class="sm">Total <b>${sg(r.score)}</b></span></div></div>`;
    const count = {var: c.vars.length + (c.alt.length ? 1 : 0), emb: embListe(c).bons.length, aug: augList(c).length};
    return `<div class="det">${why}<div><div class="tabs" role="tablist">${TABS.map(([k, l]) => `<button type="button" role="tab" class="tab" data-tab="${k}" data-cid="${esc(c.id)}" aria-selected="${tab === k}">${l}${k in count ? ` <span>${count[k]}</span>` : ''}</button>`).join('')}</div>
      <div class="tabb" role="tabpanel">${tab === 'obj' ? ORD.onglet(c) : tab === 'var' ? varsHTML(c) : tab === 'emb' ? embTab(c) : tab === 'aug' ? augTab(c) : tab === 'why' ? whyTab(c) : `<div class="lvg">${progHTML(c)}<div class="side">${kitHTML(c)}${posHTML(c)}</div></div>`}</div></div></div>`;
  }
  function rowHTML(r, idx) {
    const c = r.c, s = r.m.s, open = S.open.includes(c.id), note = Math.round(r.m.note * 100), any = hasInput(), fit = Math.max(0, Math.min(100, Math.round(r.colle / 4 * 100)));
    const rg = X.opts.find(o => o.c.id === c.id)?.rang, n = r.parts.filter(p => p.k === 'u' && p.v >= .12).length;
    return `<article class="row${open ? ' open' : ''}${idx === 0 && any && S.sort === 'best' ? ' first' : ''}" data-id="${esc(c.id)}">
      <div class="rb" role="button" tabindex="0" data-open="${esc(c.id)}" aria-expanded="${open}">
        <span class="sc t${esc(c.tier || 'M')}" title="Force de la compo sur 100${any ? '. Barre verte : à quel point ce que tu as y mène' : ''}">${note}${any ? `<span class="fm"><i style="width:${fit}%"></i></span>` : ''}</span>
        <span class="mid">
          <span class="tt">${rg ? nb(rg) : ''}${tierB(c)}<strong>${esc(c.title)}</strong>${c.evo <= -.04 && c.evo != null ? '<span class="trend up" title="En progrès sur la dernière journée">▲</span>' : c.evo >= .04 ? '<span class="trend down" title="En recul sur la dernière journée">▼</span>' : ''}<span class="trs">${traitBadges(c)}</span>${r.parts.filter(p => p.k === 'e' && p.d <= -.05).map(p => `<span class="emc" title="Ce que ton emblème apporte à cette compo">${iimg(p.id, 'mi')}${gp(p.d)}</span>`).join('')}</span>
          <span class="ml">${esc([any ? ETAT[M.etat(r)].toLowerCase() : '', S.own.length ? `${n} de tes ${S.own.length} unités y mènent` : '', styleTxt(c), c.cont != null ? `convoitée ${pc(c.cont)}` : '', c.evo != null && Math.abs(c.evo) >= .05 ? (c.evo < 0 ? 'en progrès' : 'en recul') : ''].filter(Boolean).join(' · '))}</span>
          <span class="mio">${finalHTML(c)}${ORD.ligne(c)}</span>
        </span>
        <span class="pl"><span class="ps" title="${esc(statTitle(c, s))}"><span>Attendue</span><b class="pm">${nf(M.place(c, S.rank), 2)}</b>${s ? `<span>Noyau réuni</span><b>${nf(s.avg, 2)}</b><span>Top 4</span><b>${nf(s.top4 * 100)} %</b><span>Victoire</span><b>${nf(s.win * 100)} %</b>` : ''}</span>${versAtelier([...c.F.keys()], c.mainU, 'Atelier')}${cop([...c.F.keys()], c.title, 'Copier le code')}</span>
        <span class="chev">${CHEV}</span>
      </div>${open ? detHTML(c, r) : ''}</article>`;
  }
  let lastList = [];
  const TIER_OK = {B: ['S', 'A', 'B'], A: ['S', 'A']};
  function viewComps() {
    let l = X.list.filter(r => (!S.style || r.c.style === S.style) && (!S.minT || TIER_OK[S.minT].includes(r.c.tier)));
    const k = {meta: r => -r.m.note, avg: r => M.place(r.c, S.rank), cont: r => r.c.cont ?? 9, tire: r => -r.colle}[S.sort];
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
    const lv = S.stage === 2 ? [4, 5] : [M.niveau(X.opts[0].c, S.stage), M.niveau(X.opts[0].c, S.stage, true)], ty = EC.types || {}, need = new Map();
    for (const o of X.opts) for (const d of M.deblocages(o, S)) need.set(d.u, [...(need.get(d.u) || []), o.rang]);
    const lock = UNITS.filter(u => u.unlock).sort((a, b) => (need.has(b.id) - need.has(a.id)) || a.cost - b.cost || (a.unlockLvl || 0) - (b.unlockLvl || 0));
    const fab = {}; for (const [i, x] of Object.entries(IT)) if ((x.kind === 'craft' || x.kind === 'emblem') && x.rec.length === 2) { const k = x.rec.slice().sort().join('|'); if (!fab[k] || x.kind === 'craft') fab[k] = i; }
    return `<div class="rh"><h2>Mémo des règles</h2><p class="lead">Chiffres du patch ${esc(R.patch)}, vérifiés le ${new Date(R.date + 'T12:00').toLocaleDateString('fr-FR')}.${D.meta.patch.replace(/[a-z]$/, '') !== R.patch ? ' <b class="bad">Le patch a changé depuis : ces chiffres sont peut-être dépassés.</b>' : ''}</p></div>
      <div class="mem">
        <div class="blk"><h3>Chances du shop <span>par case, selon ton niveau</span></h3><table class="od"><thead><tr><th>Niveau</th>${[1, 2, 3, 4, 5].map(k => `<th class="k${k}"><i></i>${k} PO</th>`).join('')}<th>XP</th></tr></thead><tbody>${Object.entries(R.odds).map(([L, o]) => `<tr class="${lv.includes(+L) ? 'on' : ''}"><th>${L}</th>${o.map(x => `<td class="${x ? '' : 'z'}">${x ? x + ' %' : '·'}</td>`).join('')}<td class="xp">${R.xp[L] || ''}</td></tr>`).join('')}</tbody></table>
          <p class="sn">XP : pour atteindre ce niveau. 4 XP = 4 PO, plus 2 XP gratuits par manche.</p></div>
        <div class="blk"><h3>Quand monter, où relancer <span>ce que font les vrais joueurs, par type de compo</span></h3><table class="od pl"><thead><tr><th>Plan</th>${[5, 6, 7, 8, 9].map(L => `<th title="Niveau ${L}">N${L}</th>`).join('')}<th>Relances</th></tr></thead><tbody>${Object.keys(STYLE).filter(s => ty[s] && M.C.some(c => c.style === s)).map(s => { const r = Object.entries(ty[s].rolls).filter(([L, n]) => n >= 8 && (/^fast/.test(s) ? +L >= 8 : +L <= 7)).map(([L, n]) => `${Math.round(n)} au N${L}`); return `<tr class="${X.opts[0].c.style === s ? 'on' : ''}"><td>${STYLE[s]}</td>${[5, 6, 7, 8, 9].map(L => `<td>${ty[s].time[L] || '·'}</td>`).join('')}<td>${r.join(', ')}</td></tr>`; }).join('')}</tbody></table>
          <p class="sn">Une unité ne se monte ★★★ que si tu relances au niveau où elle passe souvent : 1 PO au niveau 5 ou 6, 2 PO au niveau 6, 3 PO au niveau 7. Au niveau 8, on cherche des 4 PO ★★.</p></div>
        <div class="blk"><h3>Ce que coûte une étoile <span>en relançant, en moyenne, achats compris</span></h3><table class="od pl"><thead><tr><th>Unité</th><th>Niveau</th><th>1 → 2★</th><th>2 → 3★</th></tr></thead><tbody>${[[1, 5], [1, 6], [2, 6], [3, 7], [3, 8], [4, 8], [4, 9], [5, 9]].map(([k, L]) => { const u = UNITS.find(x => x.cost === k && !x.unlock)?.id, p = (s, t) => { const x = u && EC.prix(u, s, t, L); return x ? `≈ ${Math.round(x.or)} PO` : '·'; }; return `<tr><td class="k${k}"><i></i>${k} PO</td><td>${L}</td><td>${p(1, 2)}</td><td>${k <= 3 ? p(2, 3) : 'irréaliste'}</td></tr>`; }).join('')}</tbody></table>
          <p class="sn">Pour une seule unité. Chercher deux ou trois unités du même coût en même temps rentabilise chaque relance.</p></div>
        <div class="blk"><h3>Repères</h3><ul class="rep">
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
  const ON = window.ONGLETS(D, FO, M, CB, {esc, nf, pc, tile, iimg, court, shortName, stars, sgn, cop, tierB, liste, iname, src, norm, raisons, palierDe, apports: apportsHTML});
  const VIEWS = {cap: viewCap, ouv: viewOuv, comps: viewComps, lab: () => ON.atelier(S, X), duel: () => ON.combat(S, X), augs: viewAugs, meta: () => ON.meta(S), memo: viewMemo};
  function renderView() {
    if (!VIEWS[S.view]) S.view = 'cap';
    for (const b of document.querySelectorAll('#vt [data-view]')) b.setAttribute('aria-selected', b.dataset.view === S.view);
    $('#bar').hidden = S.view !== 'comps';
    $('#view').innerHTML = VIEWS[S.view]();
    preciser();
  }
  function render() {
    calcul();
    for (const b of document.querySelectorAll('#stage button')) b.setAttribute('aria-pressed', b.dataset.v == S.stage);
    $('#sort').value = S.sort; $('#rank').value = S.rank; $('#style').value = S.style; $('#mint').value = S.minT || '';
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
        ${(i => i ? `<div class="bi">Meilleur trio ${i.map(i => `<img src="${esc(src('i/' + i + '.webp'))}" alt="${esc(iname(i))}">`).join('')}</div>` : '')(D.trios?.[u]?.[0]?.[0])}
        ${(f => f ? `<div class="inc">Apport moyen <b>${sgn(f.v)}</b> place${f.h != null ? ` · en porteur <b>${sgn(f.h)}</b>` : ''} · jouée dans ${pc(f.p)} des plateaux</div>` : '')(D.forces?.units[u])}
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
  $('#vt').addEventListener('click', e => { const b = e.target.closest('[data-view]'); if (b) { S.view = b.dataset.view; hideTip(); renderView(); save(); } });

  const redrawRow = id => {
    const row = document.querySelector(`#list .row[data-id="${CSS.escape(id)}"]`), i = lastList.findIndex(r => r.c.id === id);
    if (row && i >= 0) row.outerHTML = rowHTML(lastList[i], i); else renderView();
  };
  const toggle = id => { S.open = S.open.includes(id) ? S.open.filter(x => x !== id) : [...S.open, id]; redrawRow(id); save(); };
  $('#view').addEventListener('click', e => {
    if (e.target.closest('a')) return;
    const at = e.target.closest('[data-lab],[data-lvide],[data-lsel],[data-lport],[data-lret],[data-ladd],[data-lsw],[data-lopt],[data-lplus],[data-cl],[data-cs],[data-creset]');
    if (at) {
      const ici = S.view === 'duel' ? 'duel' : 'lab', champ = 'ladd' in at.dataset && !!e.target.closest('.augsug');
      if (ici === 'duel') S.duel = ON.agirC(at, S, X); else { S.lab = ON.agir(at, S, X) || S.lab; if (S.view !== 'lab') { S.view = 'lab'; scrollTo(0, 0); } }
      hideTip(); renderView(); save(); if (champ) $('#labq')?.focus(); return;
    }
    const h = s => e.target.closest(s); let b;
    if ((b = h('[data-pin]'))) return maj(() => { S.pin = S.pin === b.dataset.pin ? null : b.dataset.pin; });
    if ((b = h('[data-goto]'))) {                      // fiche complète : onglet Compos, compo dépliée
      const c0 = M.trouver(b.dataset.goto), id = b.dataset.goto; if (!c0) return;
      if (c0.mesure) { Object.assign(S, {view: 'lab', lab: {b: [...c0.F.keys()], h: c0.mainU, sel: null}}); hideTip(); renderView(); save(); return scrollTo(0, 0); }
      Object.assign(S, {view: 'comps', style: '', minT: '', open: [id]});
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
  $('#view').addEventListener('contextmenu', e => {
    const b = e.target.closest('.lcu'); if (!b) return; e.preventDefault();
    if (b.dataset.cs) S.duel = ON.agirC(b, S, X, true); else { const E = ON.etat(S, X); S.lab = {b: E.b.filter(u => u !== b.dataset.lsel), h: E.h === b.dataset.lsel ? null : E.h, sel: null}; }
    hideTip(); renderView(); save();
  });
  $('#view').addEventListener('input', e => {
    if (e.target.id !== 'labq') return;
    const d = S.view === 'duel' ? ON.duelEtat(S, X) : null; $('#labsug').innerHTML = ON.chercher(e.target.value, d ? d.e.map(x => x.u) : ON.etat(S, X).b, d ? 4 : 0);
  });
  $('#view').addEventListener('input', e => { if (e.target.id === 'ofq') { const q = norm(e.target.value.trim()); $('#ofsug').innerHTML = q.length < 2 ? '' : suggestions(q, S.offre); } });
  $('#view').addEventListener('keydown', e => {
    if (e.target.id === 'ofq') { if (e.key === 'Enter') $('#ofsug button')?.click(); return; }
    if (e.target.id === 'labq') { if (e.key === 'Enter') $('#labsug button')?.click(); return; }
    const b = e.target.closest('.rb[data-open]');
    if (!b || e.target !== b || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault(); const id = b.dataset.open; toggle(id);
    document.querySelector(`#list .row[data-id="${CSS.escape(id)}"] .rb`)?.focus();
  });

  /* ---------------------------------------------------------- textes fixes */
  const m = D.meta, age = Math.floor((Date.now() - new Date(m.date + 'T12:00').getTime()) / 864e5);
  $('#sub').innerHTML = `Set ${esc(m.setNum)} · patch ${esc(m.patch)} · données du ${esc(new Date(m.date + 'T12:00').toLocaleDateString('fr-FR', {day: 'numeric', month: 'long'}))}${age >= 7 ? `<br><b>Vieilles de ${age} jours.</b>` : ''}`;
  $('#src').innerHTML = `Résultats de parties : <a href="https://www.metatft.com/explorer" target="_blank" rel="noopener">MetaTFT</a>, ${(m.boards.platine || 0).toLocaleString('fr-FR')} plateaux Platine+ sur ${m.days} jours. Notes des augments : <a href="https://tftacademy.com/tierlist/augments" target="_blank" rel="noopener">TFTAcademy</a>. Les ${D.comps.length} compos sont construites par la Boussole.`;
  const fb = m.fiab || {4: .85, 5: .86, 6: .72, 7: .63}, bl = m.bilan || [], pv = bl.reduce((s, x) => s + x.prop, 0), vv = bl.reduce((s, x) => s + x.vues, 0);
  $('#howto').innerHTML = `
    <p>Aucune compo ne vient d'un site. La Boussole part des résultats bruts et refait tout le raisonnement :</p>
    <ul>
      <li><b>Mesurer.</b> Sur ${m.lignes ? m.lignes.toLocaleString('fr-FR') : 'des dizaines de milliers de'} plateaux réels, un modèle sépare ce qui revient à chaque unité, chaque palier de trait, chaque étoile, chaque porteur d'objets et chaque paire d'unités. C'est ce qui permet de dire si un trait de plus vaut mieux qu'une unité plus forte.</li>
      <li><b>Imaginer.</b> Autour de chaque porteur, elle essaie des milliers de plateaux et garde les meilleurs, avec un or et un nombre d'unités chères réalistes.</li>
      <li><b>Vérifier.</b> Elle cherche ensuite ces plateaux dans de vraies parties et corrige le modèle.${pv ? ` Cette fois, ${vv} propositions sur ${pv} ont été retrouvées, avec ${nf(Math.abs(bl[bl.length - 1].ecart), 2)} place d'écart moyen au dernier tour.` : ''}</li>
      <li><b>Relier.</b> Chaque compo a un chemin du niveau 4 au niveau 10 : à chaque étape une ou deux unités changent, jamais tout le plateau.</li>
      <li><b>Équiper.</b> Les trois objets de chaque porteur sont choisis d'après leurs résultats, parmi les trios réellement portés (un trio rarissime doit sa place à la chance), et choisis ensemble : une seule brûlure, un seul objet par résistance à enlever, rien qui aide des dégâts que l'équipe ne fait pas. L'ordre vient de deux calculs : ce dont presque aucun joueur Diamant et plus ne se passe sur ce porteur, et qui est complet avant les autres. Des combats simulés sur le chemin de la compo mesurent ce que chaque objet change tout de suite, au stage 2, et combien en donner au tank. Seule, la simulation ne sait pas deviner le bon premier objet : elle départage, elle ne décide pas.</li>
      <li><b>Respecter les règles du jeu.</b> Le plan d'une compo décide de tout le reste : 3 étoiles seulement pour des unités à 1, 2 ou 3 PO, et seulement si on relance au niveau où elles passent souvent (2 PO au niveau 6, 3 PO au niveau 7). Les compos rapides visent des 4 PO 2 étoiles au niveau 8. Les moments pour monter et le nombre de relances sont ceux des vraies parties, et une unité à débloquer n'apparaît que si ton plateau permet de la débloquer. Une compo qui se contredit n'est pas publiée.</li>
    </ul>
    <p><b>Chances d'y arriver</b> : la part des vraies parties de cette compo qui y arrivent, ajustée à ce que tu as déjà et au moment de la partie.</p>
    <p><b>Place attendue</b> : la vraie moyenne du noyau de la compo, ajustée de ce que mon plateau fait mieux ou moins bien, parties ratées comprises. Elle est juste à 0,1 ou 0,2 place près : entre deux compos S, l'écart ne veut rien dire, et c'est ta main qui décide.</p>
    <p><b>Ta main</b> : chaque unité compte selon ce qu'elle apporte vraiment aux débuts de la compo. Une unité sans rapport ne pénalise presque pas. Une compo qui n'utilise aucune de tes unités passe derrière.</p>
    <p><b>Emblèmes</b> : la page cherche quel porteur en profite le plus, puis refait le plateau autour de lui, trois changements au plus. Si aucune de mes compos ne convient, elle en construit une sur mesure.</p>
    <p><b>Combats</b> : la base vient des vrais taux de victoire. Sur des plateaux jamais vus, elle colle aux résultats avec une corrélation de ${[4, 5, 6, 7].filter(l => fb[l]).map(l => `${nf(fb[l], 2)} au niveau ${l}`).join(', ')}. La simulation seule est nettement moins fiable : elle sert à mesurer l'effet des étoiles et des adversaires, jamais à classer les compos ni à choisir les objets.</p>
    <p><b>Limites</b> : ce sont des moyennes. Elles ne voient ni les autres joueurs de ta partie, ni la rencontre de départ. Les places par augment ne sont plus publiques : les conseils d'augments sont un raisonnement, pas une mesure. Une compo « sur mesure » n'a pas été vue telle quelle : sa place est une estimation.</p>`;

  if (location.hash === '#debug') window.BDEBUG = {M, D, FO, CB, get S() { return S; }, get X() { return X; }, render};
  render();
})();
