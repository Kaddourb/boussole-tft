'use strict';
/* Boussole TFT 3 : les combats, rejoués dans la page avec les mêmes règles que combat.py.
   duel(A, B, n) joue n combats. Une équipe = [{u, s, its, pos}] ; pos (0 à 27) est facultatif. */
(function (root) {
  root.COMBAT = function (C, FO) {
    const DT = .25, FIN = 32, K = Object.fromEntries(C.o.map((k, i) => [k, i])), nK = C.o.length, W = C.W, T2 = Math.PI * 2;
    let graine = 1; const alea = () => { graine = (graine * 1664525 + 1013904223) >>> 0; return graine / 4294967296; };
    const gauss = () => Math.sqrt(-2 * Math.log(alea() + 1e-9)) * Math.cos(T2 * alea());
    const entre = (t, s) => { const i = Math.max(0, Math.min(2, Math.floor(s) - 1)), f = Math.max(0, Math.min(1, s - 1 - i)); return t[i] * (1 - f) + t[Math.min(i + 1, 2)] * f; };
    function preparer(E, emb, bas) {
      const b = E.map(e => FO.ui.get(e.u)), x = FO.compte(b, emb), out = [];
      const av = b.filter(i => C.u[i][5] <= 1), ar = b.filter(i => C.u[i][5] > 1);
      E.forEach((e, k) => {
        const i = b[k], f = C.u[i], o = new Float64Array(nK), s = e.s || 2;
        for (const it of e.its || []) { const v = C.obj[it]; if (v) for (const q in v) o[K[q]] += v[q]; }
        let th = f[13]; for (const t of FO.TR[i]) th += C.ph[t][W[t][Math.min(13, x[t])]];
        const g = f[5] <= 1 ? av : ar, r = g.indexOf(i); let px = 3 + (r - (g.length - 1) / 2) * Math.min(1.6, 6 / Math.max(1, g.length)), py = (f[5] <= 1 ? 0 : 3) + .5;
        if (e.pos != null) { px = e.pos % 7 + ((e.pos / 7 | 0) % 2 ? .5 : 0); py = (e.pos / 7 | 0) + .5; }
        const sh = f[10], sn = f[11];
        out.push({u: e.u, i, cote: bas ? 0 : 1, th, x0: px, y0: bas ? py : -py, role: f[8], rg: f[5], as: f[2], asb: o[K.as] + (f[8] === 1 ? .12 : 0), ad: entre(f[1], s), cr: 1 + Math.min(1, .25 + o[K.crit]) * .4,
          crs: o[K.prec] > 0 ? 1 + Math.min(1, .25 + o[K.crit]) * .5 : 1, hp0: (f[0] * 1.8 ** (s - 1) + o[K.hp]) * (1 + o[K.hpm]) * (1 + .85 * o[K.bou]), ar: f[3] + o[K.ar], mr: f[4] + o[K.mr], mm: f[7], m0: f[6] + o[K.m0],
          mpa: (f[8] === 0 ? 5 : f[8] === 3 ? 7 : 10) + o[K.mpa], reg: o[K.regen] + (f[8] === 3 ? 2 : 0), dg: sh.map(r => entre(r, s)), sn: sn.map(r => entre(r, s)), phys: f[9], cib: f[12], o});
      });
      return out;
    }
    function combat(P, trace) {
      const aura = (c, k) => { let m = 0; for (const p of P) if (p.cote === c) m = Math.max(m, p.o[K[k]]); return m; };
      const br = [aura(1, 'brise'), aura(0, 'brise')], rd = [aura(1, 'red'), aura(0, 'red')], fe = [aura(1, 'feu'), aura(0, 'feu')];
      for (const p of P) { p.pui = Math.exp(p.th + gauss() * .22); p.hpm = p.hp0 * p.pui; p.hp = p.hpm; p.x = p.x0 + gauss() * .25; p.y = p.y0; p.ma = p.m0; p.att = 0; p.cible = null; p.fait = 0; p.da = 100 / (100 + p.ar * (1 - .8 * br[p.cote])); p.dm = 100 / (100 + p.mr * (1 - .8 * rd[p.cote])); p.viv = true; p.mort = null; }
      let t = 0, nv = [0, 1].map(c => P.filter(p => p.cote === c).length);
      while (t < FIN && nv[0] && nv[1]) {
        for (const p of P) if (p.viv && !(p.cible && p.cible.viv)) { let m = 1e9, c = null; for (const q of P) if (q.viv && q.cote !== p.cote) { let d = Math.hypot(q.x - p.x, q.y - p.y); if (!t && p.role === 2) d = 30 - d; if (d < m) { m = d; c = q; } } p.cible = c; }
        for (const p of P) { p.degat = 0; p.sp = 0; p.soin = 0; p.tot = 0; }
        const ecl = [0, 0], mv = [];
        for (const p of P) {
          if (!p.viv) continue; const q = p.cible, d = Math.hypot(q.x - p.x, q.y - p.y); let nb = 0;
          if (d <= p.rg + .6) { nb = DT * Math.min(5, p.as * (1 + p.asb + p.o[K.asps] * t)); p.att += nb; } else { const s = Math.min(3.2 * DT, Math.max(0, d - p.rg - .3)) / Math.max(d, .01); mv.push([p, (q.x - p.x) * s, (q.y - p.y) * s]); }
          const adb = (1 + p.o[K.ad] + Math.min(.5, p.o[K.adpa] * p.att)) * (1 + p.o[K.adm]), apb = (1 + p.o[K.ap] + p.o[K.apps] * t) * (1 + p.o[K.apm]), amp = (1 + p.o[K.amp]) * p.pui * (1 + Math.max(0, t - 25) * .15);
          p.ma += nb * p.mpa + p.reg * DT; let sp = 0;
          if (nb && p.mm > 0 && p.ma >= p.mm) { p.ma -= p.mm; sp = (p.dg[0] * adb + p.dg[1] * apb + p.dg[2]) * p.crs * amp; p.soin = (p.sn[0] * adb + p.sn[1] * apb + p.sn[2]) * Math.sqrt(p.pui); if (trace) trace.push([t, p.u, p.cote]); }
          const m2 = sp * (p.phys ? q.da : q.dm); p.tot = nb * p.ad * adb * p.cr * amp * q.da + m2; q.degat += p.tot;
          const e = m2 * Math.min(p.cib - 1, nv[1 - p.cote] - 1); ecl[p.cote] += e; p.fait += p.tot + e;
        }
        for (const [p, dx, dy] of mv) { p.x += dx; p.y += dy; }
        const n0 = nv.slice(); nv = [0, 0];
        for (const p of P) {
          if (!p.viv) continue; let d = (p.degat + ecl[1 - p.cote] / Math.max(1, n0[p.cote])) * (1 - Math.min(.6, p.o[K.dura])) + fe[p.cote] * p.hpm * DT;
          if (p.role === 0) p.ma += Math.min(12, 50 * d / p.hpm);
          p.hp = Math.min(p.hpm, p.hp - d + p.soin + p.o[K.vamp] * p.tot * .8 * (fe[p.cote] ? .67 : 1));
          if (p.hp <= 0) { p.viv = false; p.mort = t; } else nv[p.cote]++;
        }
        t += DT;
      }
      const s = [0, 1].map(c => { const l = P.filter(p => p.cote === c); return l.reduce((a, p) => a + Math.max(0, p.hp) / p.hpm, 0) / l.length; });
      return {m: s[0] > s[1] ? s[0] : -s[1], t};
    }
    const lgt = p => Math.log(p / (1 - p)), sig = x => 1 / (1 + Math.exp(-x));
    function duel(A, B, n = 80, embA = null, embB = null, g = 7) {
      graine = g; const P = [...preparer(A, embA, true), ...preparer(B, embB, false)], F = new Map(), M = new Map(); let s = 0, t = 0, v = 0;
      for (let k = 0; k < n; k++) { const r = combat(P); s += .5 + .5 * Math.tanh(3 * r.m); v += r.m > 0; t += r.t; for (const p of P) { const c = p.cote + p.u; F.set(c, (F.get(c) || 0) + p.fait / n); M.set(c, (M.get(c) || 0) + (p.mort ?? r.t) / n); } }
      return {p: s / n, brut: v / n, t: t / n, degats: F, tient: M};
    }
    const eto = (i, L) => C.eto[Math.max(4, Math.min(7, L))][Math.min(4, FO.cost[i]) - 1];
    /* Chances de gagner le duel. Le niveau des deux plateaux vient des vraies parties ; la simulation
       n'ajoute que ce que ces moyennes ignorent : tes étoiles, tes objets, et qui affronte qui. */
    function estime(A, B, embA, embB, n = 80) {
      const ia = A.map(e => FO.ui.get(e.u)), ib = B.map(e => FO.ui.get(e.u)), L = Math.max(A.length, B.length), std = E => E.map(e => ({u: e.u, s: eto(FO.ui.get(e.u), E.length), pos: e.pos}));
      const reel = duel(A, B, n, embA, embB), nu = duel(std(A), std(B), n, embA, embB);
      let base = 0;
      if (L <= 7) { const f = (b, e) => lgt(Math.max(.1, Math.min(.92, FO.combats(b.length, b, e)))); base = f(ia, embA) - f(ib, embB); }
      const x = C.pente * (lgt(Math.max(.03, Math.min(.97, reel.p))) - (L <= 7 ? lgt(Math.max(.03, Math.min(.97, nu.p))) : 0));
      return {...reel, p: sig(base + x), base: sig(base), stats: L <= 7};
    }
    return {duel, estime, eto, C, rejoue: (A, B, ea, eb, g = 1) => { graine = g; const P = [...preparer(A, ea, true), ...preparer(B, eb, false)], tr = [], r = combat(P, tr); return {...r, tr, P}; }};
  };
})(typeof window !== 'undefined' ? window : globalThis);
