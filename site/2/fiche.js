'use strict';
/* L'essentiel d'une compo, dessiné de la même façon partout. Le même fichier sert à la v2 et à la v3.
   Règle : ce qu'un joueur doit savoir se lit sans cliquer, en icônes et en chiffres ; le détail est au survol.
   - bande    : niveau où l'on relance, faisabilité, type d'augments, concurrence, unités à débloquer
   - plan     : niveau par niveau, le plateau avec ses étoiles et les objets qu'on devrait déjà avoir
   - variantes: ce qui change à chaque niveau, et rien d'autre
   - ouverture: un départ, puis les directions qu'il laisse, rangées par niveau de relance */
window.FICHE = function (o) {
  const {D, M, EC, ORD, etat, calc, esc, nf, pc, src, tile, iimg, court, shortName, stars, iname, tierB, cop, liste} = o;
  const U = D.units, IT = D.items, T = D.traits, AG = D.augs, som = l => l.reduce((a, b) => a + b, 0), clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const svg = d => `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true">${d}</svg>`, trait = d => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`, plein = d => `<path d="${d}" fill="currentColor"/>`;
  const I = {
    boucle: svg(trait('M13.4 7A5.6 5.6 0 1 0 12.6 11') + plein('M14.8 2.2v5.2H9.6z')),
    monte: svg(trait('M3.5 8.5 8 4l4.5 4.5M3.5 13 8 8.5l4.5 4.5')),
    gens: svg('<circle cx="5.5" cy="5" r="2.6" fill="currentColor"/><circle cx="11.2" cy="5.6" r="2.1" fill="currentColor"/>' + plein('M.8 13.5c0-3 2-4.8 4.7-4.8s4.7 1.8 4.7 4.8zM11 13.5c0-1.800-.5-3.300-1.500-4.300.5-.2 1-.3 1.700-.3 2.200 0 3.900 1.500 3.900 4.600z')),
    cadenas: svg(plein('M4 7V5a4 4 0 0 1 8 0v2h1v7H3V7zm2 0h4V5a2 2 0 0 0-4 0z')),
    ITEMS: svg(plein('M10.6 1.500 14.500 1.500 14.500 5.400 7.600 12.300 6.400 11.100 4.200 13.300 5 14.100 3.900 15.200 .8 12.100 1.900 11 2.700 11.800 4.900 9.600 3.700 8.400z')),
    ECON: svg('<circle cx="8" cy="8" r="6.700" fill="currentColor"/><path d="M8 4.500v7M5.800 6.300h3.300a1.300 1.300 0 0 1 0 2.900H6.900a1.300 1.300 0 0 0 0 0" fill="none" stroke="#140c16" stroke-width="1.600" stroke-linecap="round"/>'),
    COMBAT: svg(plein('M8 1c.6 2.500 4.500 4 4.500 8.200A4.500 4.500 0 0 1 8 14.800a4.500 4.500 0 0 1-4.500-5C3.500 7.500 5 6.700 5.200 4.600 6.500 5.300 7.200 6.200 7.300 7.300 8.300 5.700 8.600 3.500 8 1z')),
    EMBLEM: svg(plein('M8 .8l6.200 3.600v7.200L8 15.200l-6.200-3.600V4.400z')),
    HERO: svg(plein('M8 1l2.100 4.600 5 .6-3.700 3.400 1 4.900L8 12.100 3.600 14.500l1-4.900L.9 6.200l5-.6z')),
    cible: svg('<circle cx="8" cy="8" r="5.400" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="8" cy="8" r="1.700" fill="currentColor"/>' + trait('M8 .9v2.600M8 12.500v2.600M.9 8h2.600M12.500 8h2.600')),
    ok: svg(trait('M3 8.500 6.500 12 13 4.500')),
  };
  const TYPE = {ITEMS: ['Objets', 'objets'], ECON: ['Éco', 'éco'], COMBAT: ['Combat', 'combat'], EMBLEM: ['Emblème', 'emblème'], HERO: ['Héros', 'héros']};
  const seul = u => /phase 2/.test(U[u].unlock || '') && !U[u].unlockLvl;       // ne se débloque qu'au stage 2 (Séraphine)
  const tient = u => etat().own.find(x => x.u === u)?.s || 0;

  /* ------------------------------------------------------------- le plan de la compo */
  function prep(c) {
    if (c.prepa) return c; c.prepa = true;
    if (!c.plan) {                       // données d'avant ce calcul : le plan type du style
      const st = /^(reroll[123]|fast[89])$/.test(c.style) ? c.style : 'fast8', t = EC.type(st), k = +(/\d/.exec(st)[0]), F = [...c.F.values()], rr = /^reroll/.test(st);
      const pour = F.filter(f => rr ? U[f.u].cost === k : U[f.u].cost === 4).sort((a, b) => b.its.length - a.its.length).map(f => f.u).slice(0, 3);
      c.plan = {style: st, time: t.time, rolls: t.rolls, ou: rr ? [[k + 4, Math.round(t.rolls[k + 4] || 30), pour]] : [[8, Math.round(t.rolls[8] || 20), pour]], buts: pour.slice(0, 2).map(u => [u, rr ? 3 : 2, rr ? .5 : .75, 0])};
    }
    c.rr = EC.coutReroll(c.plan);         // 0, ou le coût des unités qu'on monte 3 étoiles
    if (!c.cherche) c.cherche = new Map(c.plan.ou.flatMap(([L, , us]) => us.map(u => [u, L])));
    return c;
  }
  // le niveau qui résume la compo : celui où l'on dépense vraiment ses relances (un carry à 5 PO se cherche au niveau 9)
  function tempo(c) {
    prep(c); const ou = c.plan.ou, n = L => ou.find(x => x[0] === L)?.[1] || 0;
    if (c.rr) { const x = ou.slice().sort((a, b) => b[1] - a[1])[0]; return {rr: true, L: x[0], n: x[1], pour: x[2]}; }
    const L = U[c.mainU]?.cost >= 5 ? (c.plan.style === 'fast9' || n(9) >= n(8) ? 9 : 8) : n(9) > 1.5 * n(8) ? 9 : 8, x = ou.find(y => y[0] === L) || ou[0];
    return {rr: false, L, n: x?.[1], pour: x?.[2] || []};
  }
  const genre = c => { const t = tempo(c); return t.rr ? 'reroll' + c.rr : 'fast' + t.L; };
  const vise = (c, us) => liste(us.map(u => `${court(u)} ${stars(Math.max(2, c.F.get(u)?.t || 2))}`));
  const infoTempo = (c, t) => t.rr ? `Reroll : reste au niveau ${t.L} et relance jusqu'à ${vise(c, t.pour)}` : `Garde ton or et monte au niveau ${t.L}, sans relancer avant`;
  const pilule = (c, mini) => { const t = tempo(c); return `<span class="tp n${t.L}" title="${esc(infoTempo(c, t))}">${mini ? '' : 'Niv. '}${t.L}${t.rr ? I.boucle : I.monte}</span>`; };

  /* Chances d'arriver aux étoiles visées. À mi-chemin de deux mesures qui se trompent en sens contraire : le hasard du shop
     avec les relances du plan (sévère : on joue ce qui vient), et la part des vraies parties qui y arrivent (flatteuse :
     ceux qui ratent changent de compo et n'y sont plus). Les deux tiennent compte de ce que tu as et du stage. */
  const lgt = p => Math.log(p / (1 - p)), milieu = (a, b) => 1 / (1 + Math.exp(-(lgt(clamp(a, .02, .98)) + lgt(clamp(b, .02, .98))) / 2));
  function buts(c) {
    prep(c); const S = etat(), cl = cinq(c);
    // carry à 5 PO : ce qui compte, c'est d'atteindre le niveau où il sort et de l'y trouver une fois
    const tete = cl ? [{u: cl, t: 1, v: tient(cl) ? 1 : clamp(EC.atteindre(c.plan, cl, 1, 0, S.stage) * (tempo(c).L === 9 ? monte9(c) : 1), .03, .97)}] : [];
    return tete.concat(c.plan.buts.filter(b => b[0] !== cl).map(([u, t, p]) => {
      const s = tient(u); if (s >= t) return {u, t, v: 1};
      if (seul(u) && S.stage > 2 && !s) return {u, t, v: .03};
      const hasard = EC.atteindre(c.plan, u, t, s, S.stage), v = t === 1 ? hasard : milieu(hasard, EC.atteindre(c.plan, u, t, s, S.stage, clamp(p, .05, .97)));
      return {u, t, v: clamp(v, .03, .97)};
    }));
  }
  const cinq = c => tempo(c).rr ? null : [c.mainU, ...(tempo(c).L === 9 ? [...c.F.values()].filter(f => f.role === 'carry' || f.its.length).map(f => f.u) : [])].find(u => U[u]?.cost === 5);
  // part des vraies parties de cette compo qui finissent au niveau 9 ou plus
  const monte9 = c => { const l = Object.entries(c.prog?.final || {}), z = som(l.map(x => x[1][0])); return z > 200 ? som(l.filter(x => +x[0] >= 9).map(x => x[1][0])) / z : .75; };
  const faisable = c => { const l = buts(c), k = cinq(c) || c.mainU; return l.find(b => b.u === k) || l[0]; };
  const cran = v => v >= .8 ? ['f3', 'Facile'] : v >= .6 ? ['f2', 'Faisable'] : ['f1', 'Difficile'];
  const pct = v => v >= 1 ? 'fait' : pc(v);
  function puceF(c) {
    const f = faisable(c); if (!f) return ''; const [k, n] = cran(f.v);
    return `<span class="vc fs ${k}" title="${esc('Chances d\'y arriver avec ce que tu as : ' + buts(c).map(b => `${court(b.u)}${b.t > 1 ? ' ' + stars(b.t) : ''} ${pct(b.v)}`).join(', '))}">${n} <b>${pct(f.v)}</b></span>`;
  }

  /* Type d'augments à préférer. v2 : l'avis de TFTAcademy. Sinon, la logique du plan : un reroll est à son plus fort tôt,
     quand on n'a que 3 ou 4 objets, donc un objet de plus pèse lourd ; un fast 8 ou 9 vit de son or. */
  const types = c => c.augTypes?.length ? c.augTypes : prep(c).rr ? ['ITEMS', 'ECON', 'COMBAT'] : ['ECON', 'ITEMS', 'COMBAT'];
  const puceA = (c, n = 2) => { const l = types(c).filter(t => TYPE[t]); return `<span class="vc au" title="${esc('Augments à préférer, dans l\'ordre : ' + l.map(t => TYPE[t][1]).join(', '))}"><small>Aug.</small>${l.slice(0, n).map((t, i) => `<span class="${i ? '' : 'un1'}">${I[t]}${TYPE[t][0]}</span>`).join('<i>›</i>')}</span>`; };
  /* Combien de joueurs par partie y vont, en moyenne : ce n'est pas un pourcentage (à deux dessus, la partie compte double).
     v2 : le taux de sélection de MetaTFT, au rang choisi. v3 : ceux qui portent le même carry, trois objets dessus. */
  const jpp = c => {
    if (c.jpp !== undefined) return c.jpp;
    const B = D.meta.boards || {}, r = [etat().rank, 'platine'].find(k => c.stats?.[k] && B[k]);
    return c.src === 'moi' || !r ? null : 8 * som(c.stats[r]) / B[r];
  };
  const puceC = c => { const v = jpp(c), [haut, moyen] = c.jpp !== undefined ? [.5, .3] : [.4, .2]; return v == null ? '' : `<span class="vc ct${v >= haut ? ' c2' : v >= moyen ? ' c1' : ''}" title="${esc(`${nf(v, 2)} joueur par partie en moyenne ${c.jpp !== undefined ? `porte ${court(c.mainU)} avec trois objets` : 'finit sur cette compo'}${v >= haut ? ' : très demandé' : ''}`)}">${I.gens}${v < .01 ? '< 0,01' : nf(v, 2)}<small>/partie</small></span>`; };
  // MetaTFT : un plateau moyen gagne plus de la moitié de ses manches (celles contre les monstres comptent sans doute). Ramené ici à 50 % pour un plateau moyen
  const duel = window.FICHE.duel;
  const verrous = c => [...c.F.values()].filter(f => U[f.u].unlock && !tient(f.u)).sort((a, b) => (M.ROLE_W[b.role] || 0) - (M.ROLE_W[a.role] || 0)).map(f => f.u);
  const puceV = (c, n = 3) => { const l = verrous(c); return l.length ? `<span class="vc vr" title="${esc('À débloquer : ' + l.map(court).join(', '))}">${I.cadenas}${l.slice(0, n).map(u => tile(u, {alt: court(u)})).join('')}</span>` : ''; };
  const puceN = c => c.need && AG[c.need] && !etat().augs.includes(c.need) ? `<span class="vc nd${c.cond ? ' ob' : ''}" data-ta="${esc(c.need)}">${c.cond ? 'Il faut' : 'Top'} <img src="${esc(src('g/' + c.need + '.webp'))}" alt="">${esc(AG[c.need].name)}</span>` : '';
  /* La bande : toujours les mêmes infos, dans le même ordre */
  const bande = c => `<span class="vb">${pilule(c)}${puceF(c)}${puceA(c)}${puceC(c)}${puceV(c)}${puceN(c)}</span>`;
  // une compo citée quelque part : rang, nom, niveau
  const nom = (c, av) => `${tierB(c, av)}${esc(c.title)}${pilule(c, true)}`;

  /* Le signe qui dit « vas-y », vérifiable d'un regard sur son propre banc */
  function signe(c) {
    const t = tempo(c), S = etat(), ok = v => v ? ' ok' : '', fait = v => v ? I.ok : '';
    if (c.cond && c.need && AG[c.need]) { const v = S.augs.includes(c.need); return `<span class="vc si${ok(v)}" data-ta="${esc(c.need)}">Si <img src="${esc(src('g/' + c.need + '.webp'))}" alt="">${esc(AG[c.need].name)}${fait(v)}</span>`; }
    const p = [...c.F.values()].find(f => seul(f.u) && ['main', 'carry', 'tank'].includes(f.role));
    if (p) { const v = tient(p.u) > 0; return `<span class="vc si${ok(v)}">Si ${tile(p.u, {alt: ''})}${esc(court(p.u))} dès le stage 2${fait(v)}</span>`; }
    if (t.rr) { const u = t.pour.includes(c.mainU) ? c.mainU : t.pour[0]; if (u) { const v = tient(u) >= 2; return `<span class="vc si${ok(v)}">Si ${tile(u, {alt: ''})}${esc(court(u))} ★★ avant le niv. ${t.L}${fait(v)}</span>`; } }
    if (t.L === 9) return '<span class="vc si">Si tu gagnes tôt</span>';
    const k = ORD.composants(c, 2).map(x => x[0]), v = k.length && k.every(x => S.comp[x]);
    return k.length ? `<span class="vc si${ok(v)}" title="${esc('Si tes composants vont à cette compo : ' + k.map(iname).join(', '))}">Si ${k.map(x => iimg(x, 'mi')).join('')} tôt${fait(v)}</span>` : '';
  }

  /* La frise : à quel moment monter, où relancer et combien de fois */
  function frise(c) {
    prep(c); const p = c.plan, S = etat(), ou = new Map(p.ou.map(x => [+x[0], x])), fin = EC.rang('6-3');
    const stop = c.rr ? Math.max(...ou.keys()) + 1 : 9, l = [5, 6, 7, 8, 9].filter(L => p.time[L] && L <= stop && (ou.has(L) || EC.rang(p.time[L]) <= fin)), ici = l.filter(L => p.time[L][0] == S.stage), an = L => ici.length || S.stage < 4 ? ici.includes(L) : L === l.find(x => +p.time[x][0] > 4);
    return `<span class="fz">${l.map(L => { const x = ou.get(L); return `<span class="fn${x ? ' on n' + L : ''}${an(L) ? ' cur' : ''}" title="${esc(`Niveau ${L} vers ${p.time[L]}${x ? `, environ ${x[1]} relances${x[2].length ? ' pour ' + vise(c, x[2]) : ''}` : ''}`)}"><b>${L}</b><small>${p.time[L]}</small>${x ? `<em>${I.boucle}${x[1]}</em>` : ''}</span>`; }).join('<i></i>')}</span>`;
  }

  /* ------------------------------------------------- le chemin, niveau par niveau */
  const HAB = window.BOUSSOLE_CALCULS?.combat?.eto || {4: [1.75, 1.45, 1.05, 1], 5: [1.9, 1.6, 1.15, 1], 6: [2.05, 1.8, 1.35, 1.05], 7: [2.2, 2, 1.6, 1.15]};      // étoiles moyennes par coût, vraies parties
  function etoile(c, u, L) {
    if (M.etoileA) return M.etoileA(c, u, L);
    const f = c.F.get(u), but = f ? f.t : U[u].cost >= 5 ? 1 : 2, ou = c.cherche.get(u), h = HAB[Math.min(7, L)]?.[U[u].cost - 1];
    if (but >= 3 && (ou ? L >= ou : L >= 9)) return 3;
    if (but >= 2 && !c.rr && ou && L >= ou) return 2;
    return Math.min(but, 2, L >= 8 ? 2 : h ? (h >= 1.5 ? 2 : 1) : 1);
  }
  const memoN = new WeakMap();
  // tous les vrais plateaux connus à un niveau, toutes compos confondues : de quoi trouver une étape qui mène vraiment à la suivante
  const reserve = {};
  function vrais(L) {
    if (reserve[L]) return reserve[L]; const m = new Map();
    for (const d of M.C) for (const x of d.prog?.boards?.[L] || []) if (x[0].length === L) { const k = x[0].slice().sort().join(), y = m.get(k); if (!y || y[1] < x[1]) m.set(k, x); }
    return reserve[L] = [...m.values()];
  }
  // ce qu'on n'a pas encore les moyens d'avoir : [coût, nombre normal, points perdus par unité de trop]
  const CHER = {4: [[3, 1, 1.2], [4, 0, 4]], 5: [[4, 0, 3], [5, 0, 3]], 6: [[4, 1, 3], [5, 0, 4]], 7: [[4, 2, .8], [4, 3, 2], [5, 0, 3]]};
  const trop = (L, us) => som((CHER[L] || []).map(([k, n, p]) => p * Math.max(0, us.filter(u => U[u].cost >= k).length - n)));
  /* Un plateau par niveau. v3 : ceux du calcul. v2 : de vrais plateaux, choisis pour s'enchaîner jusqu'à celui du guide,
     ceux de la compo d'abord ; deux unités changées d'un coup, c'est le maximum raisonnable quand on économise */
  function niveaux(c) {
    if (memoN.has(c)) return memoN.get(c);
    prep(c); const P = c.prog, b = {}, F = [...c.F.keys()];
    if (P?.moi) for (const L in P.moi) b[L] = P.moi[L][0];
    else if (F.length > 4 && !c.mesure) {
      const n0 = clamp(F.length, 6, 10), manque = (a, x) => a.filter(u => !x.includes(u)).length, nez = new Set((c.ord?.h || []).map(x => x[0]));
      const siens = L => [...(P?.boards?.[L] || []), ...(c.vars || []).filter(v => v[0] === L).map(v => [v[1], v[2], v[3]])].filter(x => x[0].length === L);
      const choix = (L, ref) => { const ici = siens(L), cle = new Set(ici.map(x => x[0].slice().sort().join()));
        const l = [...ici.map(x => [x, 1.2]), ...(L <= 7 ? vrais(L).filter(x => !cle.has(x[0].slice().sort().join())).map(x => [x, 0]) : [])];
        // à défaut : le plateau d'au-dessus sans l'unité la plus chère qui ne porte rien
        if (L < n0) l.push([[ref.slice().sort((p, q) => nez.has(q) - nez.has(p) || U[p].cost - U[q].cost).slice(0, L), 40], -.3]);
        const pris = L < n0 ? l.filter(([x]) => trop(L, x[0]) < 3) : l;      // trop cher à ce niveau : jamais proposé s'il existe autre chose
        return (pris.length ? pris : l).map(([x, p]) => { const bas = L < n0, k = bas ? manque(x[0], ref) : manque(ref, x[0]), m = L === 7 && !c.rr ? 3 : 2, perdus = ref.filter(u => nez.has(u) && !x[0].includes(u));
          return [p + .7 * Math.log(x[1] + 1) - 1.1 * k - 2 * Math.max(0, k - m) + .8 * (4.4 - (x[2] || 4.4)) - (bas ? trop(L, x[0]) : 0) - som(perdus.map(u => !bas ? 3 : U[u].cost <= 3 ? L >= 6 ? 2 : .8 : .3)), x[0], k]; }).sort((x, y) => y[0] - x[0])[0]; };
      b[n0] = F;
      for (let L = n0 - 1; L >= 4; L--) {
        b[L] = choix(L, b[L + 1])[1];
      }
      for (let L = n0 + 1; L <= 9; L++) { const x = choix(L, b[L - 1]); if (x && x[2] <= 2) b[L] = x[1]; else break; }
    }
    // chaque unité garde sa place d'un niveau à l'autre : les porteurs d'abord, les nouvelles à droite
    let av = null;
    const rg = [...(c.ord?.h || []).map(x => x[0]), ...Object.values(c.ord?.tmp || {})], pl = u => { const i = rg.indexOf(u); return i >= 0 ? i : 50 + (F.includes(u) ? 0 : 10) + U[u].cost; }, tri = l => l.slice().sort((x, y) => pl(x) - pl(y));
    const ou = new Map(c.plan.ou.map(x => [+x[0], x])), out = Object.keys(b).map(Number).sort((x, y) => x - y).map(L => {
      const us = av ? [...av.filter(u => b[L].includes(u)), ...tri(b[L].filter(u => !av.includes(u)))] : tri(b[L]), r = {L, us, t: c.plan.time[L] || (L === 4 ? '2-1' : ''), ou: ou.get(L), entre: av ? us.filter(u => !av.includes(u)) : [], sort: av ? av.filter(u => !us.includes(u)) : []};
      av = us; return r;
    });
    memoN.set(c, out); return out;
  }
  /* Objets finis qu'on a d'habitude à cette manche : 2 en fin de stage 2, 4 en fin de stage 3, 7 en fin de stage 4 */
  const combien = r => r < 4 ? 1 : r < 8 ? 2 : r < 11 ? 3 : r < 15 ? 4 : r < 18 ? 5 : r < 21 ? 6 : r < 24 ? 8 : 9;
  // qui porte quoi à ce niveau : le porteur prévu s'il est là, sinon celui qui garde ses objets en attendant
  function equipe(c, x, n) {
    const sur = {}, par = new Map(), H = Object.fromEntries(c.ord.h.map(([u, r]) => [r, u])), banc = [];
    c.ord.seq.slice(0, n).forEach(([i, r], k) => {
      if (!(r in sur)) {
        const pris = Object.values(sur), la = u => u && x.us.includes(u) && !pris.includes(u), libre = x.us.filter(u => !pris.includes(u));
        sur[r] = [H[r], c.ord.tmp[r], H[r] === c.mainU ? c.por?.[x.L] : null].find(la) || M.releve(i, H[r], libre) || M.porteur(i, libre) || null;
      }
      const u = sur[r], l = u && (par.get(u) || par.set(u, []).get(u)); if (l && l.length < 3) l.push([i, k]); else banc.push([i, k]);
    });
    return {sur, par, banc};
  }
  /* Sur une carte : la frise, puis le prochain plateau à viser au stage où tu en es, objets posés */
  function suite(c) {
    const l = niveaux(c), S = etat(), own = calc().own, t = tempo(c), fait = c.rr && t.pour.every(u => tient(u) >= 3);
    const L = S.stage === 2 ? (S.own.length >= 5 ? 6 : 5) : c.rr ? t.L + (fait ? 1 : 0) : S.stage === 3 ? 7 : t.pour.every(u => tient(u) >= 2) ? 9 : t.L, x = l.find(y => y.L === L);
    const tard = [...c.F.keys()].filter(u => seul(u) && S.stage > 2 && !own.has(u));
    const p = x && !(x.us.length === c.F.size && x.us.every(u => c.F.has(u))), e = p && c.ord ? equipe(c, x, combien({2: 7, 3: 14, 4: 20}[S.stage])) : null;
    return `<div class="sui">${frise(c)}${tard.length ? `<p class="bad">${I.cadenas} ${esc(tard.map(court).join(', '))} : c'était au stage 2</p>` : ''}${p ? `<div class="sup"><span class="tp n${L}" title="Le plateau à viser au niveau ${L}">Vise ${L}</span><span class="pnb pt">${x.us.map(u => `<span class="cu">${tile(u, {have: own.has(u), st: etoile(c, u, L), alt: court(u)})}<span class="ci">${(e?.par.get(u) || []).map(([i]) => iimg(i, 'mi')).join('')}</span></span>`).join('')}</span></div>` : ''}</div>`;
  }
  const NIV = (L, x, rr) => `<span class="tp n${L}">Niv. ${L}${x && rr && L < 8 ? I.boucle : ''}</span>`;
  function planTab(c, cote = '') {
    const l = niveaux(c), S = etat(), own = calc().own;
    if (!l.length) return `<p class="sn">Compo construite pour ta main : suis les étapes de ${esc(M.C.find(x => x.id === c.ref)?.title || 'la compo la plus proche')} jusqu'au niveau 8.</p>`;
    let nav = 0, sav = null;
    const lignes = l.map((x, k) => {
      const t = l[k + 1]?.t, d = EC.rang(x.t || '5-5'), r = Math.min(t ? EC.rang(t) - 1 : 99, d + 6), n = c.ord ? (k === l.length - 1 ? 9 : combien(Math.max(r, d))) : 0, e = c.ord ? equipe(c, x, n) : {sur: {}, par: new Map(), banc: []};
      // le porteur provisoire laisse sa place : ses objets reviennent quand on le vend
      const passe = sav ? Object.keys(sav).filter(q => sav[q] && e.sur[q] && sav[q] !== e.sur[q]).map(q => `<span class="ps1" title="${esc(`Vends ${court(sav[q])} pour passer ses objets à ${court(e.sur[q])}`)}">${tile(sav[q], {alt: court(sav[q])})}<i>→</i>${tile(e.sur[q], {alt: court(e.sur[q])})}</span>`).join('') : '';
      const h = `<div class="pn${x.ou ? ' on n' + x.L : ''}"><div class="pnl">${NIV(x.L, x.ou, c.rr)}<b>${x.t}</b>${x.ou ? `<span title="${esc(`Environ ${x.ou[1]} relances${x.ou[2].length ? ' pour ' + vise(c, x.ou[2]) : ''}`)}">${I.boucle}${x.ou[1]}</span><span title="${c.rr && x.L < 8 ? 'Garde 50 PO, relance avec ce qui dépasse' : 'Arrive à ce niveau avec au moins 40 PO, puis relance'}">${I.ECON}${c.rr && x.L < 8 ? 50 : '40+'}</span>` : ''}</div>
        <div class="pnb">${x.us.map(u => `<span class="cu${own.has(u) ? ' have' : ''}${x.entre.includes(u) ? ' nv' : ''}">${tile(u, {have: own.has(u), st: etoile(c, u, x.L), alt: '', lock: x.entre.includes(u) || k === 0})}<span class="un" data-tu="${esc(u)}">${esc(shortName(u))}</span><span class="ci">${(e.par.get(u) || []).map(([i, q]) => `<img class="${q >= nav ? 'neuf' : ''}" src="${esc(src('i/' + i + '.webp'))}" alt="${esc(iname(i))}" data-ti="${esc(i)}" data-oc="${esc(c.id)}" data-ok="${q}" loading="lazy">`).join('')}</span></span>`).join('')}</div>
        <div class="pnr">${x.sort.length ? `<span class="so" title="Sort du plateau : ${esc(x.sort.map(court).join(', '))}">−${x.sort.map(u => tile(u, {alt: court(u)})).join('')}</span>` : ''}${passe}${e.banc.length ? `<span class="so" title="À garder pour la suite">${e.banc.map(([i]) => iimg(i, 'mi')).join('')}</span>` : ''}${cop(x.us, `${c.title}, niveau ${x.L}`)}</div></div>`;
      nav = n; sav = e.sur; return h;
    }).join('');
    return `<div class="lvg"><div class="pns">${lignes}<p class="cle"><span class="cl1"></span>arrive à ce niveau <span class="cl2"></span>nouvel objet, à avoir avant le niveau suivant</p></div><div class="side">
      ${c.ord ? `<div>${ORD.ligne(c, 9, 'Objets, dans l\'ordre')}</div><div><h4>Au carrousel</h4><div class="ocp">${ORD.composants(c).map(([k, n]) => `<span>${iimg(k, 'mi' + (S.comp[k] ? ' ok' : ''))}<small>×${n}</small></span>`).join('')}</div></div>` : ''}
      ${augCourt(c)}${cote}</div></div>`;
  }
  // les meilleurs augments de la compo, par couleur
  function augCourt(c) {
    const l = (o.augList(c) || []).map(x => x.id).filter(a => AG[a]); if (!l.length) return '';
    return `<div><h4>Augments ${puceA(c, 3)}</h4><div class="acs">${[1, 2, 3].map(t => { const m = l.filter(a => AG[a].tier === t).slice(0, 3); return m.length ? `<div class="ac r${t}">${m.map(a => `<span class="${etat().augs.includes(a) ? 'ok' : ''}" data-ta="${esc(a)}"><img src="${esc(src('g/' + a + '.webp'))}" alt="">${esc(AG[a].name)}</span>`).join('')}</div>` : ''; }).join('')}</div></div>`;
  }

  /* ------------------------------------------------------------- variantes */
  /* À chaque niveau : le plateau normal, puis les échanges que font les vrais joueurs, un par ligne */
  function pas(c) {
    // autant d'unités que le niveau : une de plus demande une Couronne du tacticien, la place n'est plus comparable
    const by = {}, met = (L, us, n, a) => { if (us.length === +L) (by[L] = by[L] || []).push([us, n, a]); };
    for (const [L, us, n, a] of c.vars || []) met(L, us, n, a);
    if (!by[7]) for (const [us, n, a] of c.prog?.boards?.[7] || []) met(7, us, n, a);
    // trois colonnes au plus : à partir du niveau où la compo est en place
    const N = niveaux(c), t = tempo(c), de = t.rr ? t.L : 8;
    return Object.keys(by).map(Number).filter(L => L >= de).sort((a, b) => a - b).slice(0, 3).map(L => {
      const x = N.find(y => y.L === L); if (!x) return null;
      const m = new Map(); let base = null; const z = som(by[L].map(b => b[1]));
      for (const [us, n, a] of by[L]) {
        const e = us.filter(u => !x.us.includes(u)), s = x.us.filter(u => !us.includes(u));
        if (!e.length && !s.length) { base = [n, a]; continue; }
        if (e.length > 2 || s.length > 2 || Math.abs(e.length - s.length) > 1) continue;
        const k = e.slice().sort().join() + '|' + s.slice().sort().join(), v = m.get(k) || {e, s, n: 0, t: 0}; v.n += n; v.t += n * a; m.set(k, v);
      }
      const l = [...m.values()].map(v => ({...v, a: v.t / v.n})).filter(v => v.n >= Math.max(120, .015 * z)).sort((p, q) => q.n - p.n).slice(0, 4), ref = base?.[1] ?? som(by[L].map(b => b[1] * b[2])) / z;
      return {...x, ref, vu: !!base, z, l};
    }).filter(Boolean);
  }
  const ch = l => `${l.map(u => tile(u, {alt: ''})).join('')}<b>${esc(l.map(court).join(', '))}</b>`;
  function varTab(c) {
    const l = pas(c), own = calc().own, v = voisines(c);
    return `${l.length ? `<div class="vls">${l.map((x, k) => `<section class="vl n${x.L}"><header><span class="tp n${x.L}">Niv. ${x.L}</span></header>
        <div class="bd">${x.us.map(u => tile(u, {have: own.has(u), st: etoile(c, u, x.L), cls: k && x.entre.includes(u) ? 'new' : ''})).join('')}${cop(x.us, `${c.title}, niveau ${x.L}`)}</div>
        ${x.l.length ? `<h5>Ou bien</h5>${x.l.map(y => { const d = x.ref - y.a, or = l => som(l.map(u => U[u].cost)), devant = d >= .08 && or(y.e) - or(y.s) >= 2; return `<div class="ve"><span class="vs">${y.s.map(u => tile(u, {alt: court(u)})).join('')}</span><i>${y.s.length ? '→' : '+'}</i><span class="ve2">${ch(y.e)}</span><em class="${devant ? '' : d >= .08 ? 'good' : d <= -.08 ? 'bad' : ''}" title="${esc(`Place moyenne ${nf(y.a, 2)}, contre ${nf(x.ref, 2)} ${x.vu ? 'avec le plateau du haut' : 'en moyenne à ce niveau'} (${y.n.toLocaleString('fr-FR')} parties)${devant ? '. Ceux qui ont pu se la payer étaient souvent déjà devant : l\'échange seul rapporte moins' : ''}`)}">${devant ? 'si tu es devant' : Math.abs(d) < .08 ? 'pareil' : `${d > 0 ? '+' : '−'}${nf(Math.abs(d), 1)} place`}</em></div>`; }).join('')}` : '<p class="sn">Pas d\'échange courant.</p>'}</section>`).join('<i class="vf">›</i>')}</div>` : '<p class="sn">Pas assez de vraies parties proches de ce plateau.</p>'}
      ${c.alt?.length ? `<div class="vx"><h4>Autres objets</h4><div class="vxl">${c.alt.map(([u, its]) => `<span class="tag it">${tile(u, {alt: ''})}${esc(court(u))} ${its.map(i => iimg(i, 'mi')).join('')}</span>`).join('')}</div></div>` : ''}
      ${v.length ? `<div class="vx"><h4>Si ça ne vient pas, bascule vers</h4><div class="vbs">${v.map(y => `<button type="button" class="vbk" data-goto="${esc(y.c.id)}"><span class="vbt">${nom(y.c)}</span>${puceF(y.c)}<span class="gd"><small>Tu gardes</small>${y.u.slice(0, 5).map(u => tile(u, {alt: court(u)})).join('')}${y.i.map(i => iimg(i, 'mi')).join('')}</span></button>`).join('')}</div></div>` : ''}`;
  }
  // les compos où l'on se replie sans tout revendre : unités du plateau 6 et premiers objets communs
  function voisines(c, parmi, n = 3) {
    const six = niveaux(c).find(x => x.L === 6)?.us || [...c.F.keys()], obj = (c.ord?.seq || []).slice(0, 4).map(x => x[0]);
    return (parmi || calc().list.map(r => r.c)).filter(d => d !== c && d.mainU !== c.mainU && !M.memeFamille?.(c, d)).map(d => {
      const la = new Set([...d.F.keys(), ...(niveaux(d).find(x => x.L === 6)?.us || [])]), u = [...new Set([...six, ...c.F.keys()])].filter(x => la.has(x)), i = [...new Set(obj)].filter(x => d.ord?.val[x]?.[0] >= 2);
      return {c: d, u, i, v: 2.2 * M.note(d, etat().rank).note + .22 * Math.min(5, u.length) + .2 * i.length + .5 * (faisable(d)?.v || .5)};
    }).filter(x => x.u.length + x.i.length >= 3).sort((a, b) => b.v - a.v).slice(0, n);
  }

  /* ------------------------------------------------------------- ouvertures */
  const cles = c => { const l = [c.mainU, ...(c.ord?.h || []).filter(x => x[1] !== 't').map(x => x[0]), ...[...c.F.values()].filter(f => f.role === 'carry').map(f => f.u)]; return [...new Set(l)].filter(u => U[u]).slice(0, 2); };
  function carte(c, gardes, sinon, k) {
    const s = calc().list.find(r => r.c === c), S = etat(), v = verrous(c), pin = S.pin === c.id, mt = (u, o) => tile(u, {alt: court(u), have: calc().own.has(u), ...o});
    return `<article class="dc" data-goto="${esc(c.id)}" role="button" tabindex="0" aria-label="${esc(c.title)}">
      <div class="dch">${cles(c).map(u => mt(u, {st: c.F.get(u)?.t})).join('')}<strong>${tierB(c, s?.av)}${esc(c.title)}</strong><button type="button" class="vis${pin ? ' on' : ''}" data-pin="${esc(c.id)}" title="${pin ? 'Ne plus viser' : 'Je vise cette compo'}" aria-label="${pin ? 'Ne plus viser' : 'Je vise'}">${I.cible}</button></div>
      <div class="vb">${puceF(c)}${puceC(c)}${k ? '<span class="vc ct" title="Peu de joueurs y vont depuis ce départ">plus rare</span>' : ''}</div>${signe(c)}
      <div class="dcl">${gardes.length ? `<small>Garde</small><span>${gardes.slice(0, 6).map(u => mt(u)).join('')}</span>` : ''}
        ${c.ord ? `<small>Objets</small><span class="dco">${ORD.ligne(c, 3, '')}</span>` : ''}
        <small>Aug.</small><span class="dca">${types(c).filter(t => TYPE[t]).slice(0, 2).map(t => I[t] + TYPE[t][0]).join('<i>›</i>')}</span>
        ${v.length || sinon ? `<small>${v.length ? 'Débloque' : 'Sinon'}</small><span>${v.slice(0, 3).map(u => mt(u, {lock: true})).join('')}${sinon ? `<span class="sno" title="Si ça ne vient pas : ${esc(sinon.title)}">${v.length ? '<small>Sinon</small>' : ''}${cles(sinon).map(u => mt(u)).join('')}</span>` : ''}</span>` : ''}</div></article>`;
  }
  // les objets à poser tout de suite sans se fermer de porte : ceux qui servent au plus grand nombre de directions
  function objetsSouples(dirs, us) {
    const s = new Map();
    for (const {c, p} of dirs) new Set((c.ord?.seq || []).slice(0, 5).map(x => x[0])).forEach(i => { const k = c.ord.seq.findIndex(x => x[0] === i), v = s.get(i) || {i, v: 0, n: 0, r: c.ord.seq[k][1], c}; v.v += (.4 + p) * (1 - .12 * k); v.n++; s.set(i, v); });
    return [...s.values()].sort((a, b) => b.v - a.v).slice(0, 4).map(x => ({...x, u: M.releve(x.i, x.c.ord.h.find(h => h[1] === x.r)?.[0], us) || M.porteur(x.i, us)})).filter(x => x.u).slice(0, 3);
  }
  /* Où mène ce départ : là où vont les vrais joueurs, tes propres options, et toujours une porte vers le niveau 8 et le 9
     (la plus forte de celles qui gardent tes unités ou tes objets), pour ne pas être coincé si le reroll ne vient pas */
  function directions(f, base) {
    const S = etat(), L = calc().list, note = c => M.note(c, S.rank).note + ({S: .2, A: .15, C: -.15}[c.tier] || 0), six = f.prog[f.prog.length - 1][1], out = [], vu = c => out.some(y => y.c === c || M.memeFamille?.(y.c, c)), voie = c => Math.max(6, tempo(c).L);
    const communs = c => { const la = new Set([...c.F.keys(), ...(niveaux(c).find(x => x.L === 6)?.us || [])]); return [...new Set([...base, ...six])].filter(u => la.has(u)); };
    const vers = f.vers.map(v => ({c: v.c, p: v.part})).filter(x => x.p >= .02).map(x => ({...x, v: 1.6 * note(x.c) + 1.2 * Math.sqrt(x.p)})).sort((a, b) => b.v - a.v);
    for (const x of vers) if (out.length < 4 && !vu(x.c)) out.push(x);
    if (S.own.length >= 3) for (const x of calc().opts) if (out.length < 5 && !vu(x.c)) out.push({c: x.c, p: 0, main: true});
    const obj = new Set(out.slice(0, 2).flatMap(x => (x.c.ord?.seq || []).slice(0, 4).map(y => y[0])));
    const reste = L.map(r => r.c).filter(c => !c.cond && !out.some(y => y.c === c)).map(c => ({c, p: 0, v: 1.8 * note(c) + .2 * Math.min(4, communs(c).length) + .15 * [...new Set((c.ord?.seq || []).slice(0, 4).map(y => y[0]))].filter(i => obj.has(i)).length})).sort((a, b) => b.v - a.v);
    for (const [n, w] of [[8, 1], [9, 1], [8, 2]]) if (out.length < 6 && out.filter(x => voie(x.c) === n).length < w) { const x = reste.find(y => voie(y.c) === n && !vu(y.c)); if (x) out.push(x); }
    return out.map(x => ({...x, garde: communs(x.c)}));
  }
  const NOMN = L => L <= 6 ? 'Reste bas et relance' : L === 7 ? 'Reste 7 et relance' : L === 8 ? 'Garde ton or, relance à 8' : 'Monte vite, relance à 9';
  function ouverture() {
    const S = etat(), own = calc().own, lots = M.lotsDe(S), l = M.ouvertures(S.own, lots), h = S.own.length > 0;
    if (!l.length) return '<div class="empty">Pas assez de données pour regrouper les débuts de partie. Relance la mise à jour.</div>';
    // ta main n'est aucun départ connu ? Elle devient l'ouverture : le chemin de ta meilleure option, et les directions qu'elle laisse
    const o1 = calc().opts[0]?.c, ch = o1 && S.own.length >= 3 ? niveaux(o1).filter(y => y.L <= 6) : [];
    const moi = ch.length ? {m: 0, f: {id: 'moi', name: 'Ta main', prog: ch.map(y => [y.L, y.us, o1.prog?.moi?.[y.L]?.[1] ?? null, y.entre, y.sort]), vers: [], win: null}} : null;
    if (moi) l.unshift(moi);
    const auto = moi && !(l[1]?.m >= .5) ? moi : l[moi ? 1 : 0], x = l.find(y => y.f.id === S.ouv) || auto, f = x.f, tout = S.ouvTout, n = tout ? l.length : 9;
    const montre = l.slice(0, n); if (!montre.includes(x)) montre.splice(n - 1, 1, x);
    const face = f => f === moi?.f ? S.own.map(y => y.u).sort((a, b) => U[b].cost - U[a].cost).slice(0, 3) : f.prog[0][1].slice().sort((a, b) => (b === f.key) - (a === f.key) || U[b].cost - U[a].cost).slice(0, 3);
    const moy = D.debuts.moy || {}, cinq = f.prog.find(p => p[0] === 5)?.[1] || f.prog[f.prog.length - 1][1], dirs = directions(f, cinq), souples = objetsSouples(dirs, cinq), gs = f.prog.filter(p => p[2] != null).map(p => duel(p[2], moy[p[0]])), gg = gs.length ? som(gs) / gs.length : null;
    const par = new Map(); for (const d of dirs) { const L = Math.max(5, tempo(d.c).L), k = L <= 6 ? 6 : L; par.set(k, [...(par.get(k) || []), d]); }
    // une colonne par niveau, de gauche à droite ; s'il reste de la place, les niveaux les plus fournis en prennent deux ou trois
    const cols = [...par].sort((a, b) => a[0] - b[0]).map(([L, ds]) => ({L, ds, w: 1})), W = document.getElementById('view')?.clientWidth || 940, max = clamp(Math.floor((W + 12) / 234), 1, 6);
    for (let n = cols.length; n < max; n++) { const x = cols.slice().sort((a, b) => b.ds.length / b.w - a.ds.length / a.w)[0]; if (x.ds.length <= x.w) break; x.w++; }
    const sinon = c => voisines(c, dirs.map(d => d.c), 1)[0]?.c;
    return `<div class="oc" role="group" aria-label="Ton ouverture">${montre.map(y => `<button type="button" class="ocb" data-ouv="${esc(y.f.id)}" aria-pressed="${y === x}">${h && y.m >= .3 ? `<em>${pc(y.m)}</em>` : ''}<span>${face(y.f).map(u => tile(u, {alt: ''})).join('')}</span><b>${esc(y.f.name)}</b></button>`).join('')}${l.length > 9 ? `<button type="button" class="ocb pl9" data-ouvtout="1">${tout ? 'Réduire' : `+ ${l.length - 9}`}</button>` : ''}</div>
      <section class="ov"><header><h2>${esc(f.name)}</h2>${h && x === auto && x.m >= .3 ? '<span class="vc si ok">Ton départ' + I.ok + '</span>' : ''}${gg == null ? '' : `<span class="vc" title="Du niveau 4 au niveau 6. 50 % : un départ moyen">${pc(gg)} de combats gagnés</span>`}${souples.length ? `<span class="ovo"><small>À poser</small>${souples.map(s => `<span class="oi r-${s.r}" data-ti="${esc(s.i)}" title="${esc(`${iname(s.i)} sur ${court(s.u)} : sert ${s.n} direction${s.n > 1 ? 's' : ''} sur ${dirs.length}`)}"><img src="${esc(src('i/' + s.i + '.webp'))}" alt="${esc(iname(s.i))}"><img class="tq" src="${esc(src('u/' + s.u + '.webp'))}" alt="${esc(court(s.u))}"></span>`).join('')}</span>` : ''}</header>
        <div class="ovp">${f.prog.map(([L, us, win, plus, moins]) => { const g = win == null ? null : duel(win, moy[L]), e = (g ?? .5) - .5; return `<div class="ovn"><div><span class="tp n0">Niv. ${L}</span>${win == null ? '' : `<small class="${e > .04 ? 'good' : e < -.04 ? 'bad' : ''}" title="Combats gagnés avec ce plateau. 50 % : un plateau moyen à ce niveau">${pc(g)}</small>`}${cop(us, `${f.name}, niveau ${L}`)}</div><div class="pnb">${us.map(u => `<span class="cu${own.has(u) ? ' have' : ''}${plus.includes(u) ? ' nv' : ''}">${tile(u, {have: own.has(u), alt: '', lock: true})}<span class="un" data-tu="${esc(u)}">${esc(shortName(u))}</span></span>`).join('')}</div>${(x.emb?.niv[L] || []).map(e => `<p class="sn emo">${iimg(e.i, 'mi')}<b class="good">${e.s} ${esc(T[e.t].name)}</b> sur ${esc(e.sur.map(court).join(' et '))}</p>`).join('')}</div>`; }).join('<i class="vf">›</i>')}</div></section>
      <div class="br" style="--c:${Math.min(max, som(cols.map(x => x.w)))}">${cols.map(({L, ds, w}) => `<section class="bc n${L}" style="--w:${w}"><header><span class="tp n${L}">${L === 6 && tempo(ds[0].c).L < 6 ? 'Niv. 5-6' : 'Niv. ' + L}${L < 8 ? I.boucle : I.monte}</span><small>${NOMN(L)}</small></header><div class="bcs">${ds.map(d => carte(d.c, d.garde, sinon(d.c), !d.p && !d.main && x !== moi)).join('')}</div></section>`).join('')}</div>`;
  }

  return {I, prep, tempo, pilule, bande, frise, buts, faisable, cran, pct, puceF, puceA, puceC, puceV, puceN, nom, signe, niveaux, etoile, equipe, combien, planTab, varTab, voisines, ouverture, verrous, types, suite, genre, jpp, duel};
};
// combats gagnés v, ramenés à 50 % pour un plateau qui en gagne m
window.FICHE.duel = (v, m) => { if (v == null || !m) return v; const g = p => { p = Math.max(.02, Math.min(.98, p)); return Math.log(p / (1 - p)); }; return 1 / (1 + Math.exp(g(m) - g(v))); };
