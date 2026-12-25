'use strict';
/* Boussole TFT 3 : les onglets Atelier, Combat et Méta. app.js fournit ses outils d'affichage (O). */
(function (root) {
  root.ONGLETS = function (D, FO, M, CB, O) {
    const {esc, nf, pc, tile, iimg, court, shortName, stars, sgn, cop, tierB, nom, liste, iname, src, norm} = O, U = D.units, T = D.traits, IT = D.items;
    const cout = u => U[u].cost, tri = us => us.slice().sort((a, b) => cout(a) - cout(b)), CARS = FO.F.car.map(h => FO.UL[h]);
    const jouable = u => FO.ui.has(u) && !FO.interdit.has(FO.ui.get(u));

    /* ============================================================ Atelier
       Un plateau de 4 à 10 unités. Dès 7 unités, note = place attendue si la partie finit ainsi ;
       en dessous, note = part des combats gagnés à ce niveau. */
    const embDe = S => { const l = M.lotsDe(S); return l.length ? FO.emb(l.map(([i, k]) => [M.EMB[i], k])) : null; };
    const porteurDe = us => { const l = us.filter(u => CARS.includes(u)); return l.sort((a, b) => (D.forces.units[b]?.h ?? -1) + cout(b) * .12 - (D.forces.units[a]?.h ?? -1) - cout(a) * .12)[0] || null; };
    const plafond = (h, L) => FO.F.lim[L]?.[h];
    function note(b, h, emb) {          // plus grand = mieux, dans les deux cas
      const L = b.length; if (L < 7) return FO.combats(Math.max(4, L), b, emb);
      return -FO.score(Math.min(10, L), h, b, emb, false, emb ? .5 : 1);
    }
    const ecart = (L, d) => L < 7 ? `${d >= 0 ? '+' : '−'}${nf(Math.abs(d) * 100, 0)} pts` : `${sgn(d)} place`;
    // début de partie : rien qu'on ne voie presque jamais au shop à ce niveau, sauf ce que tu as déjà
    let tiens = new Map();
    const permises = (b, h, sans) => { const L0 = sans == null ? b.length + 1 : b.length, R = b.filter(i => i !== sans), L = Math.max(7, Math.min(10, L0)), out = []; const p = L0 >= 7 && h != null && plafond(h, L) ? FO.permis(L, h, R) : null;
      for (let u = 0; u < FO.UL.length; u++) if (!b.includes(u) && jouable(FO.UL[u]) && !FO.manque(u, R) && (p ? p[u] : cout(FO.UL[u]) <= (L0 <= 4 ? 2 : L0 <= 6 ? 3 : 4) || tiens.has(FO.UL[u]))) out.push(u); return out; };
    function echanges(b, h, emb, sel, bonus) {     // tous les échanges d'une unité contre une autre, du meilleur au pire
      const v0 = note(b, h, emb), out = [];
      for (const y of sel != null ? [sel] : b) { if (y === h) continue;
        const R = b.filter(i => i !== y); let l = permises(b, h, y).map(x => ({x, y, d: note([...R, x], h, emb) - v0 + bonus(x)}));
        out.push(...l.sort((p, q) => q.d - p.d).slice(0, sel != null ? 9 : 2)); }
      return out.sort((p, q) => q.d - p.d);
    }
    function etat(S, X) {               // plateau affiché : le tien, sinon celui de l'option 1
      if (S.lab?.b?.length) return S.lab;
      const o = X.opts[0], p = o?.plan && o.plan.plus.length ? o.plan.us : [...o.c.F.keys()];
      return {b: p.slice(), h: o.c.mainU, sel: null};
    }
    function atelier(S, X) {
      tiens = X.own; const E = etat(S, X), us = E.b.filter(jouable), emb = embDe(S), hU = us.includes(E.h) && CARS.includes(E.h) ? E.h : porteurDe(us), h = FO.ui.get(hU), b = FO.ix(us), L = b.length, lab = L >= 7 ? 'place' : 'combats';
      const own = X.own, bonus = i => own.has(FO.UL[i]) ? (L < 7 ? .01 : .03) : 0, sel = E.sel && us.includes(E.sel) ? E.sel : null;
      const cnt = FO.compte(b, emb), trs = FO.TL.map((t, i) => ({t, n: cnt[i], bps: T[t].bps || []})).filter(x => x.n && !T[x.t].unique).map(x => { let l = -1; x.bps.forEach((p, i) => { if (x.n >= p) l = i; }); return {...x, l, sty: l >= 0 ? T[x.t].sty[l] : 0}; }).sort((p, q) => q.sty - p.sty || q.n - p.n);
      const peut = L >= 4 && (L < 7 || h != null), v = peut ? note(b, h, emb) : null;
      const ref = peut && L >= 7 ? M.repere(h) : null, r0 = ref && ref.L === L ? note(ref.ix, ref.h, null) : null;
      const plats = [['Mes unités', S.own.map(o => o.u)], ...X.opts.map(o => [o.c.title, o.plan && o.plan.plus.length ? o.plan.us : [...o.c.F.keys()], o.c.mainU, o.rang])].filter(p => p[1].length);
      const sw = peut ? echanges(b, h, emb, sel ? FO.ui.get(sel) : null, bonus).slice(0, sel ? 9 : 6) : [], mieux = sw.some(x => x.d - bonus(x.x) > (L < 7 ? .008 : .02));
      const aj = peut && L < 10 ? permises(b, h, null).map(x => ({x, v: L + 1 < 7 ? FO.combats(L + 1, [...b, x], emb) : h == null ? 0 : -FO.score(L + 1, h, [...b, x], emb), p: FO.permis && L + 1 >= 7 && h != null ? FO.permis(L + 1, h, b)[x] : 1})).filter(x => x.p).sort((p, q) => q.v + bonus(q.x) - p.v - bonus(p.x)).slice(0, 6) : [];
      const why = x => { if (L < 7) { const R = b.filter(i => i !== x.y), a = FO.compte([...R, x.x], emb), z = FO.compte(b, emb), d = [];
          FO.TL.forEach((t, i) => { if (T[t].unique) return; const p = n => Math.max(0, ...(T[t].bps || []).filter(q => q <= n)); if (p(a[i]) > p(z[i])) d.push(`ouvre ${p(a[i])} ${T[t].name}`); else if (p(a[i]) < p(z[i])) d.push(`perd ${p(z[i])} ${T[t].name}`); }); return d.slice(0, 2).join(', '); }
        return O.raisons(L, h, b, x.x, x.y, emb).d.map(d => d[1]).join(', '); };
      return `<div class="rh"><h2>L'atelier</h2><p class="lead">Essaie n'importe quel plateau : la page le note et te dit quoi changer, et pourquoi. Un trait de plus ou une unité plus forte ? C'est ici que ça se compare.</p></div>
        <div class="blk lab"><div class="sr"><span class="sl">Partir de</span>${plats.map(([n, u, hh, r]) => `<button type="button" class="emp" data-lab="${esc(u.join(','))}" data-labh="${esc(hh || '')}">${r ? `<i class="nb n${r}">${r}</i>` : ''}${esc(n)}</button>`).join('')}<button type="button" class="emp" data-lvide="1">Vide</button></div>
          <div class="lbd"><div class="bd big">${tri(us).map(u => `<button type="button" class="cu lcu${u === sel ? ' sel' : ''}${own.has(u) ? ' have' : ''}" data-lsel="${esc(u)}" aria-pressed="${u === sel}"><span class="rl ${u === hU ? 'carry' : ''}">${u === hU ? 'porteur' : ''}</span>${tile(u, {alt: '', have: own.has(u)})}<span class="un">${esc(shortName(u))}</span></button>`).join('')}
            ${L < 10 ? '<div class="aug lad"><input type="search" id="labq" placeholder="Ajouter une unité…" aria-label="Ajouter une unité au plateau" autocomplete="off"><div class="augsug" id="labsug" role="listbox"></div></div>' : ''}</div>
            <div class="lnote">${v == null ? `<span class="sp">${L < 4 ? `Encore ${4 - L} unité${L < 3 ? 's' : ''} pour noter ce plateau.` : 'Il manque une unité capable de porter trois objets.'}</span>` : L < 7 ? `<b>${pc(window.FICHE.duel(Math.min(.95, Math.max(.05, v)), D.debuts.moy[L] || .6))}</b><span>combats gagnés au niveau ${L}<br>étoiles habituelles (50 % : plateau moyen)</span>` : `<b>${nf(Math.min(8, Math.max(1, -v)), 2)}</b><span>place si tu finis<br>ainsi au niveau ${Math.min(10, L)}${D.meta.niv?.[Math.min(10, L)] ? `<br>(moyenne ${nf(D.meta.niv[Math.min(10, L)], 2)})` : ''}</span>`}</div></div>
          <div class="trs">${trs.slice(0, 12).map(x => `<span class="trb s${x.sty}" data-tt="${esc(x.t)}" data-tn="${x.n}"><i><img src="${esc(src('t/' + x.t + '.webp'))}" alt="${esc(T[x.t].name)}"></i><b>${x.n}</b></span>`).join('')}</div>
          <div class="oa">${peut ? `<button type="button" class="go" data-lopt="1">Améliorer (2 changements max)</button>` : ''}${peut && L < 10 ? `<button type="button" class="go sec" data-lplus="1">Passer niveau ${L + 1}</button>` : ''}${sel ? `${CARS.includes(sel) && sel !== hU ? `<button type="button" class="go sec" data-lport="${esc(sel)}">${esc(court(sel))} porte les objets</button>` : ''}<button type="button" class="go sec" data-lret="${esc(sel)}">Retirer ${esc(court(sel))}</button>` : ''}${us.length ? cop(us, 'Mon plateau', 'Copier le code') : ''}</div>
          ${E.msg ? `<p class="sn">${esc(E.msg)}</p>` : ''}${[...new Set(FO.bloquees(b, L < 7).map(x => x[0]))].map(i => `<p class="sn"><b class="bad">${esc(court(FO.UL[i]))} ne se débloque pas avec ce plateau.</b> ${esc(U[FO.UL[i]].unlock)}</p>`).join('')}${ref && r0 != null && L >= 7 ? `<p class="sn">Par rapport à ma compo ${esc(ref.title)} (place attendue ${nf(M.place(ref, S.rank), 2)}, parties ratées comprises) : <b class="${v - r0 >= 0 ? 'good' : 'bad'}">${sgn(v - r0)}</b>. Seul l'écart entre deux plateaux est à retenir.</p>` : ''}${emb ? '<p class="sn">Tes emblèmes sont comptés.</p>' : ''}</div>
        ${peut ? `<div class="lgrid"><div class="blk"><h3>${sel && FO.ui.get(sel) !== h ? `Remplacer ${esc(court(sel))} par <span>${lab === 'place' ? 'place gagnée ou perdue' : 'combats gagnés en plus ou en moins'}</span>` : mieux ? `Meilleurs échanges <span>clique une unité pour voir ses remplaçants</span>` : `Aucun échange ne l'améliore <span>les remplaçants les plus proches, si une unité ne vient pas</span>`}</h3>
            ${sel && FO.ui.get(sel) === h ? '<p class="sn">C\'est le porteur des objets : choisis d\'abord un autre porteur pour le remplacer.</p>' : sw.length ? `<div class="swl">${sw.map(x => { const y = FO.UL[x.y], u = FO.UL[x.x], d = x.d - bonus(x.x); return `<button type="button" class="sw" data-lsw="${esc(y)}|${esc(u)}">${sel ? '' : tile(y, {alt: ''}) + '<span class="arr">→</span>'}${tile(u, {alt: '', have: own.has(u)})}<span><b>${sel ? '' : esc(shortName(y)) + ' → '}${esc(shortName(u))}</b><small>${esc(why(x) || 'valeur proche')}</small></span><em class="${d >= 0 ? 'good' : 'bad'}">${ecart(L, d)}</em></button>`; }).join('')}</div>` : '<p class="sn">Aucun échange simple n\'améliore ce plateau.</p>'}</div>
          <div class="blk"><h3>${L < 10 ? `À ajouter au niveau ${L + 1}` : 'Plateau complet'}</h3>${aj.length ? `<div class="swl">${aj.map((x, i) => { const u = FO.UL[x.x], R = [...b, x.x], a = L + 1 >= 7 && h != null ? FO.apport(L + 1, h, R, x.x, emb) : null; const t = a ? a.det.filter(z => z[2] >= .04).sort((p, q) => q[2] - p[2]).slice(0, 2).map(z => `${O.palierDe(z[0], z[1]) || z[1]} ${T[z[0]].name}`).join(', ') : ''; return `<button type="button" class="sw" data-ladd="${esc(u)}">${tile(u, {alt: '', have: own.has(u)})}<span><b>${esc(court(u))}</b><small>${esc(t || (i ? 'surtout pour sa force propre' : 'la plus forte ici'))}</small></span><em>${L + 1 < 7 ? pc(window.FICHE.duel(Math.min(.95, x.v), D.debuts.moy[L + 1] || .6)) : i ? sgn(x.v - aj[0].v) : 'n° 1'}</em></button>`; }).join('')}</div>` : '<p class="sn">Rien à ajouter.</p>'}</div>
          ${L >= 7 && FO.LV.includes(L) ? `<div class="blk wide"><h3>Ce que chaque unité rapporte <span>en places, par rapport à la moyenne du plateau</span></h3>${O.apports(L, h, b, emb, true)}</div>` : ''}</div>` : ''}`;
    }
    // actions de l'atelier : rend le nouvel état, ou null si le clic ne le concerne pas
    function agir(el, S, X) {
      tiens = X.own; const d = el.dataset, E = {...etat(S, X), msg: ''}, us = E.b.filter(jouable), emb = embDe(S), h0 = us.includes(E.h) ? E.h : porteurDe(us);
      if ('lab' in d) return {b: [...new Set(d.lab.split(',').filter(jouable))].slice(0, 10), h: d.labh || null, sel: null};
      if ('lvide' in d) return {b: [], h: null, sel: null, vide: 1};
      if ('lsel' in d) return {...E, b: us, sel: E.sel === d.lsel ? null : d.lsel};
      if ('lport' in d) return {...E, b: us, h: d.lport, sel: null};
      if ('lret' in d) return {...E, b: us.filter(u => u !== d.lret), h: h0 === d.lret ? null : h0, sel: null};
      if ('ladd' in d) return {...E, b: [...us, d.ladd].slice(0, 10), h: h0, sel: null};
      if ('lsw' in d) { const [y, u] = d.lsw.split('|'); return {...E, b: us.map(x => x === y ? u : x), h: h0, sel: null}; }
      const b = FO.ix(us), h = FO.ui.get(h0), L = b.length, own = X.own, bonus = i => own.has(FO.UL[i]) ? .03 : 0;
      if ('lopt' in d) {
        let cur = b.slice(); const v0 = note(b, h, emb);
        for (let k = 0; k < 2; k++) { const x = echanges(cur, h, emb, null, bonus).filter(z => !b.includes(z.x) && b.includes(z.y))[0]; if (!x || x.d < (L < 7 ? .01 : .02)) break; cur = cur.map(i => i === x.y ? x.x : i); }
        const plus = cur.filter(i => !b.includes(i)), moins = b.filter(i => !cur.includes(i));
        return {b: FO.ids(cur), h: h0, sel: null, msg: plus.length ? `${liste(plus.map(i => court(FO.UL[i])))} à la place de ${liste(moins.map(i => court(FO.UL[i])))} : ${ecart(L, note(cur, h, emb) - v0)}.` : 'Rien à améliorer avec deux changements : ce plateau est déjà bien construit.'};
      }
      if ('lplus' in d) {
        const N = L + 1, l = permises(b, h, null), p = N >= 7 && h != null ? FO.permis(N, h, b) : null, x = l.filter(u => !p || p[u]).map(u => [N < 7 ? FO.combats(N, [...b, u], emb) : -FO.score(N, h, [...b, u], emb), u]).sort((a, z) => z[0] - a[0])[0];
        return x ? {b: [...us, FO.UL[x[1]]], h: h0, sel: null, msg: `${court(FO.UL[x[1]])} entre au niveau ${N}.`} : null;
      }
      return null;
    }

    /* ============================================================ Combat
       Ton plateau contre les plateaux les plus joués à ce niveau. Niveaux 4 à 7 seulement : au-delà,
       la simulation ne retrouve pas les vrais résultats, donc on ne la montre pas. */
    const NIV = [4, 5, 6, 7], memoC = new Map();
    function monPlateau(S, X, L) {
      const pl = M.plateau(S, X.opts), et = new Map(S.own.map(o => [o.u, o.s])); let us = pl ? pl.board.concat(pl.plus && L > pl.board.length ? [pl.plus] : []) : [];
      const m = X.opts[0]?.c.prog?.moi?.[L] || M.C[0].prog.moi[L];
      if (us.length < L) for (const u of m[0]) if (us.length < L && !us.includes(u)) us.push(u);       // complété par ton option 1
      return us.slice(0, L).map(u => ({u, s: et.get(u) || CB.eto(FO.ui.get(u), L)}));
    }
    const BOURSE = {2: 30, 3: 50, 4: 80};
    const duelEtat = (S, X) => { const L = S.duel?.L || {2: S.own.length >= 5 ? 5 : 4, 3: 6, 4: 7}[S.stage]; return {L, e: S.duel?.e?.length ? S.duel.e : monPlateau(S, X, L)}; };
    const ent = s => Math.max(1, Math.min(3, Math.round(s)));
    // chance de gagner contre les plateaux les plus joués : la même partout dans la page
    const memoP = new Map(), cleC = (E, emb) => E.L + JSON.stringify(E.e.map(x => x.u + Math.round(10 * x.s)).sort()) + JSON.stringify(emb);
    function chance(E, emb) {
      const cle = cleC(E, emb); if (memoP.has(cle)) return memoP.get(cle);
      const moi = E.e.map(x => ({u: x.u, s: x.s})).sort((a, b) => a.u < b.u ? -1 : 1);
      const l = CB.C.adv[E.L].map(([b, n, w]) => { const us = FO.ids(b); return {us, n, w, r: CB.estime(moi, us.map((u, i) => ({u, s: CB.eto(b[i], E.L)})), emb, null, 30)}; });
      const N = l.reduce((s, x) => s + Math.sqrt(x.n), 0), r = {l, p: l.reduce((s, x) => s + x.r.p * Math.sqrt(x.n), 0) / N};
      if (memoP.size > 400) memoP.clear(); memoP.set(cle, r); return r;
    }
    const main = (S, us, L) => ({L, e: us.map(u => ({u, s: S.own.find(o => o.u === u)?.s || CB.eto(FO.ui.get(u), L)}))});
    // valeur immédiate en attendant le calcul : taux de base face à un plateau moyen, corrigé de l'écart d'étoiles
    function vite(S, us, L) {
      const E = main(S, us, L), emb = embDe(S), k = cleC(E, emb); if (memoP.has(k)) return memoP.get(k).p;
      const b = Math.min(.95, Math.max(.05, FO.combats(L, FO.ix(us), emb))), ef = (u, s) => { const [x, y] = D.etoiles?.[u] || [.055, .13]; return s <= 2 ? x * (s - 1) : x + (y - x) * (s - 2); };
      return 1 / (1 + Math.exp(-(Math.log(b / (1 - b)) - Math.log((D.debuts.moy[L] || .6) / (1 - (D.debuts.moy[L] || .6))) + 3.5 * E.e.reduce((t, x) => t + ef(x.u, x.s) - ef(x.u, CB.eto(FO.ui.get(x.u), L)), 0))));
    }
    const exact = (S, us, L) => chance(main(S, us, L), embDe(S)).p;
    function calculer(E, emb, bourse) {       // bourse : l'or qu'on peut avoir en main à ce stage
      const cle = bourse + cleC(E, emb); if (memoC.has(cle)) return memoC.get(cle);
      const {l: l0, p} = chance(E, emb), l = l0.slice(), moi = E.e.map(x => ({u: x.u, s: x.s})).sort((a, b) => a.u < b.u ? -1 : 1), qq = l.slice(0, 6), ref = qq.reduce((s, x) => s + x.r.p, 0) / qq.length;
      const plus = moi.filter(x => ent(x.s) < 3).map(x => { const s = ent(x.s) + 1, m2 = moi.map(y => y === x ? {...y, s} : y);
        return {u: x.u, s, d: qq.reduce((t, a) => t + CB.estime(m2, a.us.map(u => ({u, s: CB.eto(FO.ui.get(u), E.L)})), emb, null, 30).p, 0) / qq.length - ref, or: M.EC.prix(x.u, s - 1, s, E.L)?.or}; })
        .filter(x => x.or && x.or <= bourse && x.d >= .005).sort((a, b) => b.d / b.or - a.d / a.or);      // le plus rentable d'abord ; ce qui coûterait une fortune à ce niveau n'est pas proposé
      const r = {p, l: l.sort((a, b) => a.r.p - b.r.p), plus}; if (memoC.size > 60) memoC.clear(); memoC.set(cle, r); return r;
    }
    function combat(S, X) {
      const E = duelEtat(S, X), emb = embDe(S), f = CB.C.fiab?.[E.L], perso = !!S.duel?.e?.length, manq = E.L - E.e.length;
      const r = E.e.length >= 4 && !manq ? calculer(E, emb, BOURSE[S.stage]) : null, nomA = us => M.titre(FO.ids(FO.ix(us)).sort((a, b) => cout(b) - cout(a))[0], us);
      return `<div class="rh"><h2>${r ? `Tu gagnes environ ${pc(r.p)} de tes combats au niveau ${E.L}` : 'Le banc d\'essai des combats'}</h2><p class="lead">Ton plateau affronte les ${CB.C.adv[E.L].length} plateaux les plus joués à ce niveau. La base vient des vrais taux de victoire ; la simulation ajoute l'effet de tes étoiles et du plateau d'en face.</p></div>
        <div class="blk lab"><div class="bar"><div class="seg dk" role="group" aria-label="Niveau">${NIV.map(l => `<button type="button" data-cl="${l}" aria-pressed="${l === E.L}">Niv. ${l}</button>`).join('')}</div>
            <div class="aug lad"><input type="search" id="labq" placeholder="${manq > 0 ? 'Ajouter une unité…' : 'Plateau complet : retire une unité (clic droit)'}" ${manq > 0 ? '' : 'disabled'} aria-label="Ajouter une unité" autocomplete="off"><div class="augsug" id="labsug" role="listbox"></div></div>${perso ? '<button type="button" class="btn" data-creset="1">Revenir à mes unités</button>' : ''}</div>
          <div class="bd big">${E.e.map(x => `<button type="button" class="cu lcu${X.own.has(x.u) ? ' have' : ''}" data-cs="${esc(x.u)}" aria-label="${esc(court(x.u))}, ${ent(x.s)} étoile(s) : clic pour changer">${tile(x.u, {st: ent(x.s), alt: ''})}<span class="un">${esc(shortName(x.u))}</span></button>`).join('')}${cop(E.e.map(x => x.u), 'Mon plateau de combat')}</div>
          <p class="sn">Clic : changer les étoiles. Clic droit : retirer.${!perso && S.own.length ? ' Unités manquantes prises dans ton option 1.' : ''}</p></div>
        ${r ? `<div class="lgrid"><div class="blk"><h3>Qui te bat, qui tu bats <span>chances de gagner le combat</span></h3><div class="adv">${r.l.map(x => `<div class="ad"><div class="adu">${tri(x.us).map(u => tile(u, {alt: ''})).join('')}</div><span class="apb pl0"><i class="${x.r.p >= .5 ? 'p' : 'm'}" style="width:${pcw(x.r.p)}"></i></span><b class="${x.r.p >= .55 ? 'good' : x.r.p <= .45 ? 'bad' : ''}">${pc(x.r.p)}</b></div>`).join('')}</div></div>
          <div class="blk"><h3>Quoi monter d'abord <span>combats gagnés en plus, et l'or qu'il faudrait en relançant à ce niveau</span></h3><div class="swl">${r.plus.slice(0, 7).map(x => `<div class="sw">${tile(x.u, {st: x.s, alt: ''})}<span><b>${esc(court(x.u))} ${stars(x.s)}</b><small>≈ ${Math.round(x.or)} PO</small></span><em class="good">+${nf(Math.max(0, x.d) * 100, 0)} pts</em></div>`).join('') || '<p class="sn">Rien de rentable à ce niveau : garde ton or et monte de niveau.</p>'}</div>
            ${r.plus.length ? `<p class="sn">${S.stage === 2 ? 'Au stage 2, ne relance pas pour ça : garde les doubles qui passent, dans cet ordre.' : 'Relance seulement si ton plan est à son niveau de relance (onglet Mon cap), ou si tu risques de perdre la partie.'}</p>` : ''}
            <p class="sn"><b>Fiabilité.</b> Sur des plateaux jamais vus, le taux de base colle bien aux vrais résultats (corrélation ${nf(D.meta.fiab?.[E.L] ?? .7, 2)}). La simulation seule est plus faible (${f != null ? nf(f, 2) : '?'}) : elle ne sert donc qu'à comparer étoiles et adversaires. Les objets et le placement ne sont pas pris en compte.</p></div></div>` : `<p class="sn">Ajoute ${manq} unité${manq > 1 ? 's' : ''} pour lancer les combats.</p>`}`;
    }
    const pcw = p => Math.round(p * 100) + '%';
    function agirC(el, S, X, droit) {
      const d = el.dataset, E = duelEtat(S, X);
      if ('creset' in d) return null;
      if ('cl' in d) { const L = +d.cl; return {L, e: S.duel?.e?.length === L ? S.duel.e : null}; }
      if ('cs' in d) return {L: E.L, e: droit ? E.e.filter(x => x.u !== d.cs) : E.e.map(x => x.u === d.cs ? {u: x.u, s: ent(x.s) % 3 + 1} : x)};
      if ('ladd' in d) return {L: E.L, e: [...E.e, {u: d.ladd, s: CB.eto(FO.ui.get(d.ladd), E.L)}].slice(0, E.L)};
    }

    /* ============================================================ Méta */
    const Fo = D.forces, H = D.histo || [], anc = H.length > 1 ? H.slice().reverse().find(h => (new Date(D.meta.date) - new Date(h.date)) / 864e5 >= 3) || H[0] : null;
    const dl = (k, id, v, i) => { const o = anc?.[k]?.[id], w = Array.isArray(o) ? o[i || 0] : o; return o == null || w == null ? null : v - w; };
    const fl = d => d == null || Math.abs(d) < .05 ? '' : `<span class="trend ${d > 0 ? 'up' : 'down'}" title="${sgn(d)} place depuis le ${esc(new Date(anc.date + 'T12:00').toLocaleDateString('fr-FR', {day: 'numeric', month: 'long'}))}">${d > 0 ? '▲' : '▼'}</span>`;
    const val = v => `<em class="${v > .04 ? 'good' : v < -.04 ? 'bad' : ''}">${sgn(v)}</em>`;
    function meta(S) {
      const us = Object.entries(Fo.units).map(([u, x]) => ({u, ...x, dv: dl('u', u, x.v)})), jour = new Date(D.meta.date + 'T12:00').toLocaleDateString('fr-FR', {day: 'numeric', month: 'long'});
      const car = us.filter(x => x.h != null).sort((a, b) => b.h - a.h), trs = Object.entries(Fo.traits).flatMap(([t, l]) => T[t].unique ? [] : l.map(([s, v, p]) => ({t, s, v, p}))).filter(x => x.p >= .004).sort((a, b) => b.v - a.v);
      const its = Object.entries(Fo.items).map(([i, x]) => ({i, ...x})).sort((a, b) => b.v - a.v), C = M.C.slice().sort((a, b) => a.y - b.y);
      const bouge = anc ? [...us.filter(x => Math.abs(x.dv || 0) >= .05).map(x => ({h: tile(x.u, {alt: ''}) + esc(court(x.u)), d: x.dv})), ...C.map(c => ({c, d: dl('c', c.id, c.y)})).filter(x => Math.abs(x.d || 0) >= .06).map(x => ({h: tierB(x.c) + esc(x.c.title), d: -x.d}))].sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 14) : [];
      return `<div class="rh"><h2>La méta du ${esc(jour)}</h2><p class="lead">Ce que chaque élément rapporte vraiment, en places gagnées, une fois séparé du reste du plateau. Une unité « forte » ici l'est par elle-même, pas parce que ses voisines gagnent.</p></div>
        <div class="blk"><h3>Mes compos, de la plus forte à la moins forte <span>place attendue</span></h3><div class="sr">${C.map(c => `<button type="button" class="emp" data-goto="${esc(c.id)}">${nom(c)}<em>${nf(c.y, 2)}</em></button>`).join('')}</div></div>
        <div class="blk"><h3>Ce qui bouge <span>${anc ? `depuis le ${esc(new Date(anc.date + 'T12:00').toLocaleDateString('fr-FR', {day: 'numeric', month: 'long'}))}${anc.patch !== D.meta.patch ? `, patch ${esc(anc.patch)}` : ''}` : ''}</span></h3>${bouge.length ? `<div class="sr">${bouge.map(x => `<span class="tag">${x.h} ${val(x.d)}</span>`).join('')}</div>` : `<p class="sn">${anc ? 'Rien de notable : la méta est stable.' : 'Le suivi commence aujourd\'hui. Chaque mise à jour garde une photo de la méta : les hausses et les baisses apparaîtront ici dès la prochaine.'}</p>`}</div>
        <div class="mgrid"><div class="blk"><h3>Meilleurs porteurs <span>avec trois objets, à coût et plateau égaux</span></h3><div class="mls">${[...car.filter(x => !FO.tank[FO.ui.get(x.u)]).slice(0, 11), null, ...car.filter(x => FO.tank[FO.ui.get(x.u)]).slice(0, 5)].map(x => !x ? '<p class="sl mlt">Tanks</p>' : `<div class="ml">${tile(x.u, {alt: ''})}<b>${esc(court(x.u))}</b>${fl(dl('u', x.u, x.h, 1))}<span class="its">${(D.trios?.[x.u]?.[0]?.[0] || []).map(i => iimg(i)).join('')}</span>${val(x.h)}</div>`).join('')}</div></div>
          <div class="blk"><h3>Traits qui valent le coup <span>par palier</span></h3><div class="mls">${trs.slice(0, 16).map(x => `<div class="ml" data-tt="${esc(x.t)}" data-tn="${x.s}"><span class="trb s${T[x.t].sty[Math.max(0, T[x.t].bps.lastIndexOf(x.s))] || 1}"><i><img src="${esc(src('t/' + x.t + '.webp'))}" alt=""></i><b>${x.s}</b></span><b>${esc(T[x.t].name)}</b><small>${x.p < .01 ? '< 1 %' : pc(x.p)} des plateaux</small>${val(x.v)}</div>`).join('')}</div>
            <p class="sn">Les gros paliers sont rares : leur valeur suppose qu'on y arrive.</p></div>
          <div class="blk"><h3>Objets <span>moyenne sur tous leurs porteurs</span></h3><div class="mls">${its.slice(0, 16).map(x => `<div class="ml">${iimg(x.i, 'mi')}<b>${esc(iname(x.i))}</b>${fl(dl('i', x.i, x.v))}<span class="adu">${x.sur.slice(0, 3).map(u => tile(u, {alt: ''})).join('')}</span>${val(x.v)}</div>`).join('')}</div>
            <p class="sn">À éviter en général : ${esc(liste(its.slice(-4).reverse().map(x => `${iname(x.i)} (${sgn(x.v)})`)))}.</p></div></div>
        <div class="blk"><h3>Toutes les unités <span>place gagnée par leur seule présence, trait compris</span></h3><div class="ucs">${[1, 2, 3, 4, 5].map(k => `<div><h4 class="k${k}"><i></i>${k} PO</h4>${us.filter(x => cout(x.u) === k).sort((a, b) => b.v - a.v).map(x => `<div class="ml">${tile(x.u, {alt: ''})}<b>${esc(shortName(x.u))}</b>${fl(x.dv)}${val(x.v)}</div>`).join('')}</div>`).join('')}</div>
          <p class="sn">Coût compris : une unité à 5 PO est comparée aux autres sans tenir compte de son prix.</p></div>`;
    }
    const chercher = (q, sauf, max) => { q = norm(q.trim()); return q.length < 1 ? '' : Object.keys(U).filter(u => jouable(u) && !sauf.includes(u) && (!max || cout(u) <= max) && norm(U[u].name).split(/[\s'-]/).concat(norm(U[u].name)).some(w => w.startsWith(q))).sort((a, b) => cout(a) - cout(b)).slice(0, 7).map(u => `<button type="button" role="option" data-ladd="${esc(u)}"><img src="${esc(src('u/' + u + '.webp'))}" alt="">${esc(U[u].name)} <small>${cout(u)} PO</small></button>`).join(''); };
    return {atelier, agir, combat, agirC, meta, chercher, duelEtat, etat, note, echanges, calculer, vite, exact};
  };
})(typeof window !== 'undefined' ? window : globalThis);
