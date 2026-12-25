'use strict';
/* Dans quel ordre fabriquer les objets d'une compo (données : c.ord, écrites par ordre.py).
   ORDRE : les calculs, utilisés par moteur.js. OBJETS : l'affichage, utilisé par app.js.
   Le même fichier sert à la v2 et à la v3. */
window.ORDRE = function (IT) {
  const rec = i => IT[i]?.rec || [];
  // ce qu'il reste à fabriquer, dans l'ordre : [objet, rôle du porteur, rang]
  function restant(c, S) {
    const d = {...S.done};
    return (c.ord?.seq || []).map(([i, r], k) => [i, r, k]).filter(([i]) => !(d[i] > 0 && d[i]--));
  }
  /* Ce que vaut cet objet pour la compo, maintenant. Un objet du plan vaut d'autant plus qu'il vient tôt ; un objet qui
     mange le dernier composant d'un objet plus pressé perd des points : un composant ne sert qu'une fois. */
  function valeur(c, i, S) {
    const l = restant(c, S), k = l.findIndex(x => x[0] === i), n = {...S.comp}, v = c.ord.val[i]?.[0] || 0;
    for (const r of rec(i)) n[r] = (n[r] || 0) - 1;
    const gene = l.slice(0, k < 0 ? 3 : Math.min(3, k)).filter(([j]) => rec(j).some(r => rec(i).includes(r) && (n[r] || 0) < 1)).length;
    const s = k >= 0 ? 1.75 - .09 * l[k][2] : [0, .35, .85, .5][v] + (S.stage === 2 && c.ord.un.some(x => x[0] === i) ? .3 : 0);
    return Math.max(0, s - .15 * gene);
  }
  // composants qui manquent encore, les plus pressés d'abord : part de chacun dans le besoin total
  function manque(c, S) {
    const n = {...S.comp}, m = {}; let z = 0;
    restant(c, S).forEach(([i], k) => { for (const r of rec(i)) if (n[r] > 0) n[r]--; else { const p = 1 / (1.6 + k); m[r] = (m[r] || 0) + p; z += p; } });
    for (const r in m) m[r] /= z;
    return m;
  }
  // sur qui le poser : son porteur s'il est là, sinon celui qui le garde en attendant
  function pose(c, i, plateau, S) {
    const x = restant(c, S).find(y => y[0] === i), r = x ? x[1] : (c.ord.val[i]?.[0] || 0) >= 1 ? c.ord.val[i][1] : null;
    if (!r) return null;
    const fin = c.ord.h.find(h => h[1] === r)?.[0], t = c.ord.tmp[r];
    return fin && {fin, rang: x ? x[2] + 1 : 0, sur: plateau.includes(fin) ? fin : t && plateau.includes(t) ? t : null};
  }
  /* Un plateau refait pour ta main n'a pas d'ordre mesuré à lui : chaque porteur garde l'ordre qu'il a dans la compo qui
     sert de repère, sinon dans la meilleure compo où il porte. Entre deux porteurs de dégâts, le plus pressé passe premier. */
  function adapte(ref, plateau, tenus, autres) {
    const lit = (c, u, ecart) => {
      const r = c.ord.h.find(x => x[0] === u)[1], l = c.ord.seq.map((x, k) => [k + ecart, x]).filter(x => x[1][1] === r);
      return {u, tank: r === 't', l, moy: l.reduce((a, x) => a + x[0], 0) / (l.length || 1), t: c.ord.tmp[r], ord: c.ord};
    };
    const porte = c => u => c.ord.h.some(x => x[0] === u), l = ref?.ord ? ref.ord.h.map(x => x[0]).filter(u => tenus.includes(u)).map(u => lit(ref, u, 0)) : [];
    for (const u of tenus) if (!l.some(x => x.u === u)) { const c = autres.find(c => c.ord && porte(c)(u)); if (c) l.push(lit(c, u, .5)); }
    const deg = l.filter(x => !x.tank).slice(0, 2).sort((a, b) => a.moy - b.moy), rang = [[deg[0], 'c'], [l.find(x => x.tank), 't'], [deg[1], 'd']].filter(x => x[0]);
    if (!deg.length) return null;
    const seq = rang.flatMap(([x, r]) => x.l.map(([k, y]) => [k, [y[0], r, ...y.slice(2)]])).sort((a, b) => a[0] - b[0]).map((x, k) => [...x[1].slice(0, 2), k < 2 ? 2 : k < 4 ? 3 : k < 7 ? 4 : 5, ...x[1].slice(3)]), cp = {};
    seq.forEach(([i]) => { for (const r of rec(i)) (cp[r] = cp[r] || [r, 0, []])[1]++; });
    return {...deg[0].ord, h: rang.map(([x, r]) => [x.u, r]), seq, eg: [], tmp: Object.fromEntries(rang.filter(([x]) => x.t && !plateau.includes(x.t)).map(([x, r]) => [r, x.t])), cp: Object.values(cp).sort((a, b) => b[1] - a[1])};
  }
  return {restant, valeur, manque, pose, adapte};
};

window.OBJETS = function ({D, M, etat, esc, src, tile, iimg, court, iname}) {
  const U = D.units, IT = D.items, O = window.ORDRE(IT);
  const COMPO = (l => l.slice(0, 8))(M.COMPOSANTS.filter(k => !M.OUTILS.has(k)));
  const ARRIVE = {1: 2, 2: 2, 3: 3, 4: 4, 5: 5, 7: 5};
  const img = i => `<img src="${esc(src('i/' + i + '.webp'))}" alt="${esc(iname(i))}" loading="lazy">`;
  const tete = u => `<img class="tq" src="${esc(src('u/' + u + '.webp'))}" alt="${esc(court(u))}" loading="lazy">`;
  // « [[identifiant]] » dans les textes : l'objet avec son image, ou le nom du champion
  const txt = s => esc(s).replace(/\[\[([^\]]+)\]\]/g, (_, x) => U[x] ? `<b class="nu" data-tu="${x}">${esc(court(x))}</b>` : IT[x] ? `<span class="nx" data-ti="${x}">${img(x)}${esc(iname(x))}</span>` : esc(x));
  const porte = (c, r) => c.ord.h.find(h => h[1] === r)?.[0];
  const possible = (i, n) => { const [a, b] = IT[i]?.rec || []; return !!a && (a === b ? (n[a] || 0) >= 2 : (n[a] || 0) >= 1 && (n[b] || 0) >= 1); };

  /* La ligne à lire d'un coup d'œil : objets numérotés, avec la tête de celui qui les porte. « = » : à égalité */
  function ligne(c, n = 6, titre = 'Objets dans l\'ordre') {
    if (!c.ord) return '';
    const S = etat(), reste = new Set(O.restant(c, S).map(x => x[2])), l = c.ord.seq.slice(0, n);
    return `<span class="orl"><span class="orh">${titre}</span><span class="ors">${l.map(([i, r], k) => `<span class="oi r-${r}${reste.has(k) ? possible(i, S.comp) ? ' pret' : '' : ' ok'}" data-ti="${esc(i)}" data-oc="${esc(c.id)}" data-ok="${k}"><b>${k + 1}</b>${img(i)}${tete(porte(c, r))}</span>${k < l.length - 1 && c.ord.eg.includes(k) ? '<i class="eg" title="À égalité : fais celui que tes composants donnent">=</i>' : ''}`).join('')}</span></span>`;
  }
  // au survol d'un objet de l'ordre : pour qui, et pourquoi à ce moment-là
  function bulle(c, i, k) {
    if (!c?.ord) return '';
    if (k !== '') { const x = c.ord.seq[+k]; return `<div class="rc">N° ${+k + 1}, pour <b>${esc(court(porte(c, x[1])))}</b> : ${txt(x[3])}.</div>`; }
    const v = c.ord.val[i]; if (!v) return '';
    const u = v[1] && porte(c, v[1]), p = v[2] >= .05 ? ` ${Math.round(v[2] * 100)} % des bons joueurs le lui mettent.` : '';
    return `<div class="rc">${v[0] === 3 ? `Dans le plan, pour <b>${esc(court(u))}</b>.${p}` : v[0] === 2 ? `Bon aussi sur <b>${esc(court(u))}</b>.${p}` : v[0] === 1 ? `Dépanne${u ? ` sur <b>${esc(court(u))}</b>` : ''} : mieux que garder les composants sur le banc.${p}` : 'À éviter : personne n\'en veut dans cette compo.'}</div>`;
  }

  const NOM = {2: ['Stage 2', 'tes deux premiers objets'], 3: ['Stage 3', 'les deux suivants'], 4: ['Stage 4', 'tu complètes les porteurs'], 5: ['Stage 5 et après', 'les finitions']};
  function rangee(c, [i, r, ph, pq, part], k, reste, S) {
    const o = c.ord, u = porte(c, r), t = o.tmp[r], att = t && ph < ARRIVE[U[u].cost];
    return `<div class="ost${reste.has(k) ? '' : ' ok'}"><b class="osn r-${r}">${k + 1}</b>${iimg(i, 'osi' + (reste.has(k) && possible(i, S.comp) ? ' ok' : ''))}
      <div class="ostx"><p><b>${esc(iname(i))}</b><span class="osr">${(IT[i].rec || []).map(x => iimg(x)).join('')}</span></p><small>${txt(pq)}</small></div>
      <span class="osp"><span>${att ? `${tile(t, {alt: ''})}<i>→</i>` : ''}${tile(u, {alt: ''})}</span><small>${att ? `${esc(court(t))}, puis ${esc(court(u))}` : esc(court(u))}</small></span>
      <span class="osz">${part ? `${part} %` : ''}${o.sim?.[r + '|' + i] >= 1 ? `<small>+${o.sim[r + '|' + i]}</small>` : ''}</span></div>${c.ord.eg.includes(k) ? `<p class="osg">= le suivant vaut autant : fais celui que tes composants donnent</p>` : ''}`;
  }
  function etapes(c, S) {
    const reste = new Set(O.restant(c, S).map(x => x[2])), H = Object.fromEntries(c.ord.h.map(([u, r]) => [r, u]));
    return [2, 3, 4, 5].map(ph => {
      const l = c.ord.seq.map((x, k) => [x, k]).filter(([x]) => x[2] === ph); if (!l.length) return '';
      // le porteur provisoire se vend quand le vrai arrive : ses objets reviennent
      const v = Object.entries(c.ord.tmp).filter(([r]) => H[r] && ARRIVE[U[H[r]].cost] === ph && c.ord.seq.some(x => x[1] === r && x[2] < ph)).map(([r, t]) => `<p class="osv">Quand <b class="nu" data-tu="${esc(H[r])}">${esc(court(H[r]))}</b> arrive, vends <b class="nu" data-tu="${esc(t)}">${esc(court(t))}</b> pour lui passer ses objets${c.F.has(t) ? ', puis rachète cette unité' : ''}.</p>`).join('');
      return `<div class="osb"><h5>${NOM[ph][0]} <span>${NOM[ph][1]}</span></h5>${v}${l.map(([x, k]) => rangee(c, x, k, reste, S)).join('')}</div>`;
    }).join('');
  }
  /* Deux composants en main : quoi en faire dans cette compo */
  function grille(c, S) {
    const fab = {}; for (const i in c.ord.val) { const k = (IT[i]?.rec || []).slice().sort().join('|'); if (k) fab[k] = i; }
    const pos = {}; c.ord.seq.forEach(([i], k) => { if (!(i in pos)) pos[i] = k + 1; });
    return `<table class="grl"><thead><tr><td></td>${COMPO.map(k => `<th class="${S.comp[k] ? 'on' : ''}">${iimg(k)}</th>`).join('')}</tr></thead><tbody>${COMPO.map(a => `<tr><th class="${S.comp[a] ? 'on' : ''}">${iimg(a)}</th>${COMPO.map(b => {
      const i = fab[[a, b].sort().join('|')]; if (!i) return '<td></td>';
      const v = c.ord.val[i][0]; return `<td><span class="g${v}${possible(i, S.comp) ? ' pret' : ''}" data-ti="${esc(i)}" data-oc="${esc(c.id)}" data-ok="">${img(i)}${v === 3 ? `<b>${pos[i]}</b>` : ''}</span></td>`;
    }).join('')}</tr>`).join('')}</tbody></table>
    <p class="grk"><span><i class="g3"></i>dans le plan, avec son numéro</span><span><i class="g2"></i>bon aussi</span><span><i class="g1"></i>dépanne</span><span><i class="g0"></i>à éviter</span></p>`;
  }
  /* v3 : un seul objet posé au stage 2, combats simulés sur le chemin de la compo */
  function essais(c) {
    const l = Object.entries(c.ord.sim || {}).filter(x => x[1] >= 1).slice(0, 8), max = Math.max(12, ...l.map(x => x[1]));
    return !l.length ? '' : `<div><h4>Un seul objet au stage 2 : ce que ça change</h4><div class="oes">${l.map(([k, v]) => { const [r, i] = k.split('|'), u = c.ord.tmp[r] || porte(c, r);
      return `<span>${iimg(i, 'mi')}</span><span><b>${esc(iname(i))}</b> <small>sur ${esc(court(u))}</small></span><i><u class="r-${r}" style="width:${Math.round(100 * v / max)}%"></u></i><b>+${v}</b>`; }).join('')}</div>
      <p class="sn">Combats gagnés en plus sur 100, simulés aux niveaux 4 et 5 contre les plateaux les plus joués. C'est la force tout de suite, pas celle de la fin de partie.</p></div>`;
  }
  const composants = (c, n = 8) => (c.ord?.cp || []).slice(0, n);
  function onglet(c) {
    const o = c.ord, S = etat();
    if (!o) return '<p class="sn">Pas encore assez de parties pour conseiller un ordre dans cette compo.</p>';
    return `<div class="ob2"><div class="osl"><div class="osm"><h4>${esc(o.mot[0])}</h4><p>${txt(o.mot[1])}</p></div><p class="sn osk">À droite, la part des bons joueurs (Diamant et plus) dont ce porteur finit avec l'objet.${o.sim ? ' <b>En vert</b>, les combats gagnés en plus sur 100 au stage 2 avec ce seul objet (simulation).' : ''}</p>${etapes(c, S)}</div>
      <div class="side">
        <div><h4>Deux composants en main, tu en fais quoi ?</h4>${grille(c, S)}</div>
        ${o.un.length ? `<div><h4>Aucun des trois premiers n'est possible ?</h4><div class="sr">${o.un.map(([i, u]) => `<span class="tag it">${iimg(i, 'mi')}${esc(iname(i))} <em class="sp">sur ${esc(court(u))}</em></span>`).join('')}</div><p class="sn">Pose l'un de ceux-là plutôt que garder tes composants : un objet sur le banc ne sauve pas de PV.</p></div>` : ''}
        ${essais(c)}
        <div><h4>Au carrousel, dans cet ordre</h4><div class="ocp">${composants(c).map(([k, n, l]) => `<span>${iimg(k, 'mi' + (S.comp[k] ? ' ok' : ''))}<small>×${n}</small></span>`).join('')}</div><p class="sn">Le nombre : combien il en faut pour tout le plan.</p></div>
        ${o.non.length ? `<div><h4>Les pièges</h4>${o.non.map(([i, k, j]) => `<p class="opg">${iimg(i, 'mi')}<span>Pas de <b>${esc(iname(i))}</b> : garde ${txt(`[[${k}]]`)} pour ${txt(`[[${j}]]`)}.</span></p>`).join('')}</div>` : ''}
      </div></div>
      <div class="oqr">${o.qr.map(([q, r]) => `<div><h5>${txt(q)}</h5><p>${txt(r)}</p></div>`).join('')}</div>
      ${o.src ? `<p class="sn">${esc(o.src)}</p>` : ''}`;
  }
  /* Ce qui vaut pour toutes les compos. Chiffres : combats simulés aux niveaux 4 à 7 sur 28 compos, le 25 décembre 2026 */
  function memo() {
    const l = (...n) => n.map(x => 'DA_' + x).filter(i => IT[i]).map(i => txt(`[[${i}]]`)).join(', ');
    return `<div class="blk wide"><h3>Objets : les réflexes <span>valables dans toutes les compos</span></h3><ul class="rep">
      <li><b>Pose, n'attends pas.</b> Un objet qui te sert vaut mieux que deux composants sur le banc, même sur une unité que tu vendras : en la vendant, tu récupères ses objets.</li>
      <li><b>Tank ou dégâts ?</b> Pour le tout premier objet, c'est presque pareil (environ 10 combats gagnés en plus sur 100). Avec 3 objets, trois de dégâts gagnent un peu plus, mais tes composants ne le permettent qu'une partie sur dix : vise 2 de dégâts, 1 de tank. Avec 5 : 3 de dégâts, 2 de tank.</li>
      <li><b>Forts tout seuls, dès le stage 2</b> : ${l('SunfireCape', 'WarmogsArmor', 'RedBuff', 'Morellonomicon', 'BlueBuff')}.</li>
      <li><b>Peu d'effet au stage 2</b>, même quand ton porteur en aura besoin plus tard : ${l('RabadonsDeathcap', 'JeweledGauntlet', 'ProtectorsVow', 'Crownguard')}. Si tes composants permettent aussi un autre des premiers objets du plan, fais l'autre d'abord.</li>
      <li><b>Un seul par équipe suffit</b>, l'effet ne se cumule pas sur une même cible : la brûlure (${l('Morellonomicon', 'RedBuff', 'SunfireCape')}), l'armure en moins (${l('LastWhisper', 'Evenshroud')}), la résistance magique en moins (${l('VoidStaff', 'IonicSpark')}).</li>
      <li><b>Finis un porteur avant d'en commencer un autre</b>, sauf pour un objet de tank : trois objets sur un seul carry valent mieux qu'un sur trois.</li></ul></div>`;
  }
  return {ligne, onglet, bulle, composants, memo};
};
