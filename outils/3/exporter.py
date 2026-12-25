"""Boussole TFT 3 : traduit la bibliothèque de compos en données pour la page.

  compos()     mes compos, avec objets, placement, étapes, vraies parties du même noyau
  tables()     le modèle lui-même, pour que la page puisse adapter un plateau en direct
  ouvertures() les débuts qui gagnent des combats et qui gardent le plus de portes ouvertes
  meta()       ce que vaut chaque unité, trait, objet, avec la tendance d'une mise à jour à l'autre
"""
import collections
import hashlib
import math
from concurrent.futures import ThreadPoolExecutor

import numpy as np

import compos as C
import fabrique as F

cent = lambda x: int(round(100 * float(x)))
SEUILS = {"S": 3.68, "A": 3.95, "B": 4.2}         # rang d'après la place attendue


class Export:
    def __init__(self, bib, O, details, demander, aug_tiers=None, emb_groupes=None, dons=(), generateurs=(), fils=6):
        """demander(quoi, filtres, rang=None, jours=None)"""
        self.b, self.J, self.A, self.O, self.D = bib, bib.J, bib.A, O, details
        self.demander, self.fils = demander, fils
        self.aug, self.embg, self.dons, self.gen = aug_tiers or {}, emb_groupes or {}, dons, set(generateurs)
        J = self.J
        self.pres = {}
        for cid, d in details.items():
            p = np.zeros(len(J.UL))
            for x in (d or {}).get("unit_stats") or []:
                if x["unit"] in J.ui:
                    p[J.ui[x["unit"]]] = min(1, x.get("pcnt") or 0)
            if p.sum() > 3:
                self.pres[cid] = p

    # ------------------------------------------------------------- rattachement
    def groupes(self, c):
        """Groupes de parties réelles qui ressemblent à ma compo : servent aux habitudes (moments, placement), pas au plateau"""
        b = np.zeros(len(self.J.UL))
        b[list(c["niv"][c["L0"]])] = 1
        s = {k: float((p * b).sum() / (p.sum() + b.sum() - (p * b).sum())) for k, p in self.pres.items()}
        l = sorted(s.items(), key=lambda x: -x[1])[:4]
        l = [(k, v) for k, v in l if v >= .3 and v >= .7 * l[0][1]]
        z = sum(v ** 4 for _, v in l) or 1
        return [(k, v ** 4 / z, v) for k, v in l]

    def filtre(self, h, us):
        J = self.J
        return f"&unit_tier_numitems_unique={J.UL[h]}-1_.*_3" + "".join(f"&unit_unique={J.UL[i]}-1" for i in us)

    # ------------------------------------------------------------------- compos
    def compos(self):
        J, A, UL = self.J, self.A, self.J.UL
        cs = self.b.cs
        for c in cs:
            c["cle"] = "m-" + UL[c["h"]].strip("DA_").lower() + "-" + hashlib.md5("|".join(sorted(UL[i] for i in c["noyau"])).encode()).hexdigest()[:4]
        vus = set()
        for c in cs:                                  # une clé par compo, stable d'une mise à jour à l'autre
            while c["cle"] in vus:
                c["cle"] += "x"
            vus.add(c["cle"])
        self._parties(cs)
        out = [self._compo(c) for c in cs]
        # deux compos ne portent jamais le même nom
        par = collections.defaultdict(list)
        for c, o in zip(cs, out):
            par[o["title"]].append((c, o))
        for t, l in par.items():
            if len(l) > 1:
                for c, o in l:
                    autres = set().union(*(set(x["niv"][8]) for x, _ in l if x is not c))
                    prop = sorted((i for i in c["niv"][8] if i not in autres), key=lambda i: (-J.cost[i], -A.nu[i]))
                    if prop:
                        o["title"] += " + " + J.U[UL[prop[0]]]["name"].split(" (")[0]
        return out

    def _parties(self, cs):
        """Vraies parties du noyau, par rang, et sur la dernière journée"""
        rangs = ("tous", "platine", "diamant", "master")
        js = [(k, r, None) for k in range(len(cs)) for r in rangs] + [(k, None, 1) for k in range(len(cs))] + [(None, None, 1), (None, None, None)]

        def un(j):
            k, r, d = j
            f = self.filtre(cs[k]["q"], cs[k]["noyau"]) if k is not None else ""
            try:
                return self.demander("total", f, rang=r, jours=d)[0]["placement_count"][:8]
            except Exception:
                return None
        with ThreadPoolExecutor(self.fils) as ex:
            R = dict(zip(js, ex.map(un, js)))
        p1, p3 = (R[None, None, x] for x in (1, None))
        base = F.moy(p1)[1] - F.moy(p3)[1] if p1 and p3 and sum(p1) else 0
        for k, c in enumerate(cs):
            c["places"] = {r: R[k, r, None] for r in rangs if R[k, r, None] and sum(R[k, r, None]) >= 100}
            a, b = R[k, None, 1], R[k, "platine", None]
            c["evo"] = None
            if a and b and sum(a) >= 400 and sum(b) > 1.2 * sum(a):
                n, x = F.moy(a)
                c["evo"] = round((x - F.moy(b)[1] - base) * n / (n + 3000), 2)

    def _reels(self, h, ny, niveaux):
        """Vrais plateaux de ce porteur et de ce noyau : (niveau, unités, parties, place)"""
        return [(L, b, n, a) for L in niveaux for b, n, a, _ in self.A.reel.get((L, h), []) if set(ny) <= set(b) and len(b) in (L, L + 1)]

    def _compo(self, c):
        J, A, UL, h, q, L0 = self.J, self.A, self.J.UL, c["h"], c["q"], c["L0"]
        b0, gr = c["niv"][L0], self.groupes(c)
        hold = self.b.porteurs(c)
        car = [i for i in hold if not J.tank[i]]
        second = next((i for i in car if i != h), None)
        # étoiles à viser : 3 seulement pour les unités qu'on relance, 2 si au moins la moitié des vraies parties y arrivent
        E = {i: c["etoiles"].get(i) or self.b.etoile(c, i) for i in b0}
        # (une unité à 5 PO suffit à 1 étoile : la doubler demande une cinquantaine de PO au niveau 9)
        etl = lambda i: 3 if i in c["cibles"] else 2 if E[i][0] + E[i][1] >= (.7 if J.cost[i] == 5 else .5) else 1
        R = self._reels(q, c["noyau"], (7, 8, 9, 10))
        fin = [r for r in R if r[0] >= 8] or R
        z = sum(r[2] for r in fin) or 1
        pr = collections.Counter()
        for _, b, n, _ in fin:
            for i in b:
                pr[i] += n / z
        # niveaux au-dessus : qui entre, qui sort
        caps, l9, avant = [], [], set(b0)
        for L in range(L0 + 1, 11):
            s = set(c["niv"][L])
            ent, sor = sorted(s - avant, key=lambda i: -J.cost[i]), sorted(avant - s, key=lambda i: J.cost[i])
            l9 += [i for i in ent if i not in l9]
            caps += [(UL[a], UL[b]) for a, b in zip(sor, ent)]
            avant = s
        plan = self.b.eco.plan(c["style"], [(k, w) for k, w, _ in gr], [UL[i] for i in c["cibles"]])
        # ce qu'on cherche au niveau 8 (les 4 PO) et au niveau 9 (les 5 PO) quand on ne relance pas avant
        if not c["c"]:
            four = sorted((i for i in b0 if J.cost[i] == 4 and etl(i) == 2), key=lambda i: (i != h, i not in hold, -E[i][0]))[:3]
            cinq = [i for i in b0 if J.cost[i] == 5]
            plan["ou"] = [[L, n, [UL[i] for i in (four if L == 8 else cinq)]] for L, n, _ in plan["ou"]]
        plan["buts"] = [[UL[i], etl(i), round(E[i][1] if etl(i) == 3 else E[i][0] + E[i][1], 2), int(E[i][2])]
                        for i in (c["cibles"] or [i for i in b0 if J.cost[i] >= 4 and i in hold[:3]])]
        its, alt = [], []
        st = {UL[i]: max(2 if J.cost[i] <= 4 else 1, etl(i)) for i in hold[:4]}
        kits = self.O.equipe(list(st), st)
        fait = {}
        for i in hold[:4]:
            x = self.O.lire(UL[i], st[UL[i]])
            fait[i] = kits[UL[i]]
            if x:
                its += [[k, round(n / x["n"], 3), round(x["moy"] + v, 2), UL[i]] for k, (v, n) in x["val"].items() if n >= .02 * x["n"]]
                a = next((t for t in x["trios"][1:] if len(set(t[1]) - set(fait[i])) >= 2), None)
                if a:
                    alt.append([UL[i], a[1]])
        final = [[UL[i], etl(i), fait.get(i, []) if i in hold[:3] else []] for i in sorted(b0, key=lambda i: (J.cost[i], i))]
        rec = collections.Counter()
        for k, i in enumerate(hold[:3]):
            for x in fait[i]:
                for r in J.I[x]["rec"]:
                    rec[r] += (3, 1.5, 1.5)[k]
        tier = next((t for t, s in SEUILS.items() if c["y"] <= s), "C")
        p45, p67 = self._debut(c)
        # un 5 PO précis se voit surtout au niveau 9 : qui prend sa place en attendant
        cinq8 = [i for i in c["niv"][8] if J.cost[i] == 5]
        reste = [i for i in c["niv"][8] if J.cost[i] < 5]
        t = A.suite(8, h if h in reste else self.b.relais(h, reste), reste, 0, cinq=False) if cinq8 else None
        dispo = [[UL[i] for i in cinq8], [UL[i] for i in t if i not in reste]] if t else None
        # les niveaux que presque personne n'atteint avec ce plan ne sont pas montrés
        zr = sum(n for n, _ in c["reel"].values()) or 1
        part_ = lambda L: sum(n for K, (n, _) in c["reel"].items() if K >= L) / zr if c["n"] >= 300 else sum(v for K, v in plan["fin"].items() if int(K) >= L)
        haut = max([L for L in range(L0, 11) if L == L0 or part_(L) >= (.1 if not c["c"] else .14)])
        chemin = {str(L): [[UL[i] for i in c["niv"][L]], self._proches(L, c)] for L in range(4, haut + 1) if L in c["niv"]}
        o = {"id": c["cle"], "src": "moi", "title": C.titre(J, UL[h], b0, UL[second] if second is not None else None), "style": c["style"], "plan": plan, "tier": tier,
             "trend": 0, "diff": None, "slug": None, "main": UL[h], "final": final, "early": [UL[i] for i in c["niv"][4]],
             "lvl9": [UL[i] for i in l9], "caps": caps, "carousel": [r for r, _ in rec.most_common(4)], "augs": [], "augTypes": [], "tips": [],
             "alt": alt, "cid": c["cle"], "cl": gr[0][0] if gr and gr[0][2] >= .5 else None, "j": 1, "need": None, "needItem": None,
             "pos": self._placement(b0, hold, gr), "stats": c["places"], "lvlText": None, "og": None,
             "augTier": self._augments(gr), "pres": {UL[i]: round(v, 2) for i, v in pr.items() if v >= .06},
             "vars": self._variantes(R), "prog": {"moi": chemin, "attente": dispo,
                                                  "final": {str(L): [n, round(a, 2)] for L, (n, a) in c["reel"].items()}},
             "jpp": self.jpp(UL[h]), "evo": c["evo"], "its": its, "pro": [], "e45": p45, "e67": p67, "emb": self._emblemes(c, hold, etl),
             "y": round(c["y"], 2), "vrai": [round(c["vrai"], 2), c["n"]] if c["vrai"] else None, "calc": [round(c["mieux"], 2), round(c["rate"], 2), round(c["modele"], 2)], "noyau": [UL[i] for i in c["noyau"]], "q": UL[q],
             "attend": UL[self.b.relais(h, c["niv"][8])] if h not in c["niv"][8] else None,
             "note": {str(L): round(v, 2) for L, v in c["note"].items()}, "aussi": [UL[i] for i in c["aussi"][:3]],
             "por": {str(L): UL[i] for L, i in c["por"].items() if i != h}}
        return o

    def parts(self):
        """Part des joueurs, comptée sur toutes les parties : {unité: qui la joue}, {unité: qui la porte avec trois objets},
        {(trait, palier): qui s'y arrête}. Les plateaux du modèle ne conviennent pas : ce sont les plus joués, et un plateau
        y revient une fois par porteur."""
        if not hasattr(self, "_parts"):
            u1, u3, tr = (collections.Counter() for _ in range(3))
            try:
                tot = sum(self.demander("total", "")[0]["placement_count"][:8])
                for r in self.demander("units_unique"):
                    u1[(r.get("units_unique") or "").rpartition("-")[0]] += sum(r["placement_count"][:8]) / tot
                for r in self.demander("unit_tier_numitems_unique"):
                    u, _, z = (r.get("unit_tier_numitems_unique") or "").rpartition("-")
                    if z.startswith("1_") and z.endswith("_3"):
                        u3[u] += sum(r["placement_count"][:8]) / tot
                for r in self.demander("traits"):
                    t, _, k = (r.get("traits") or "").rpartition("_")
                    b = sorted(set((self.J.T.get(t) or {}).get("bps") or []))
                    if k.isdigit() and 1 <= int(k) <= len(b):
                        tr[t, b[int(k) - 1]] += sum(r["placement_count"][:8]) / tot
            except Exception:
                u1, u3, tr = {}, {}, {}
            self._parts = u1, u3, tr
        return self._parts

    def jpp(self, u):
        """Combien de joueurs par partie portent cette unité avec trois objets, en moyenne (une moyenne, pas un pourcentage)"""
        v = self.parts()[1].get(u)
        return None if v is None else round(8 * v, 3)

    def _proches(self, L, c):
        """Ce que donnent mes étapes : combats gagnés (4 à 6) ou place prévue (7 et plus)"""
        if L <= 6:
            return round(float(self.b.E.score(L, c["niv"][L])), 3)
        return round(float(c["note"].get(L, 0)), 2)

    def _debut(self, c):
        """Présence de chaque unité aux niveaux 4-5 et 6-7 : mes chemins, et les vrais débuts des parties semblables"""
        UL, out = self.J.UL, []
        ch, gr = c["ch"][:6] or [(0, c["niv"])], self.groupes(c)
        w = np.array([math.exp((v - ch[0][0]) / .04) for v, _ in ch])
        w /= w.sum()
        sim = gr[0][2] if gr else 0
        r = min(.6, max(0, 1.6 * sim - .4))
        for Ls in ((4, 5), (6, 7)):
            p = collections.Counter()
            for a, (_, d) in zip(w, ch):
                for L in Ls:
                    for i in d.get(L, ()):
                        p[UL[i]] += (1 - r) * a / 2
            for k, g, _ in gr:
                t = [(b, n) for (L, b), n in self.b.E.par.get(k, {}).items() if L in Ls]
                z = sum(n for _, n in t)
                for b, n in t:
                    for u in b:
                        p[u] += r * g * n / z
            out.append({u: round(v, 3) for u, v in p.items() if v >= .02})
        return out

    def _variantes(self, R):
        l = collections.defaultdict(dict)
        for L, b, n, a in R:
            k = tuple(sorted(b))
            x = l[L].setdefault(k, [0, 0.0])
            x[0] += n
            x[1] += n * a
        out = []
        for L in (7, 8, 9, 10):
            for b, (n, s) in sorted(l[L].items(), key=lambda x: -x[1][0])[:5]:
                if n >= 60:
                    out.append([L, [self.J.UL[i] for i in b], n, round(s / n, 2)])
        return out

    def _placement(self, b, hold, gr):
        """Case la plus jouée par chaque unité dans les parties semblables, sans se marcher dessus"""
        J, UL = self.J, self.J.UL
        pos, pris = {}, set()
        tous = [(k, 1.0) for k, *_ in gr] + [(k, .02) for k in self.pres]
        for i in sorted(b, key=lambda i: (i not in hold, hold.index(i) if i in hold else 0)):
            cases = collections.Counter()
            for k, w in tous:
                l = ((((self.D[k].get("positioning") or {}).get("units") or {}).get(UL[i]) or {}).get("positions")) or []
                z = sum(x["count"] for x in l) or 1
                for x in l:
                    n = int(x["cell"].split("_")[1]) - 1
                    cases[(3 - n // 7) * 7 + n % 7] += w * x["count"] / z          # MetaTFT numérote depuis le fond
            rg = J.U[UL[i]]["st"].get("rg") or 1
            for n in range(28):
                cases[n] += 1e-4 * ((n // 7 == 0) if rg <= 1 else (n // 7 == 3)) * (1 + abs(n % 7 - 3) * (.1 if rg > 1 else -.1))
            for n, _ in cases.most_common():
                if 0 <= n < 28 and n not in pris:
                    pris.add(n)
                    pos[UL[i]] = n
                    break
        return pos

    def _augments(self, gr):
        s = collections.defaultdict(float)
        for k, w, sim in gr:
            if sim >= .55:
                for a, t in self.aug.get(k, []):
                    s[a] += w * {"S": 1, "A": .6}.get(t, .3)
        return [[a, "S" if v >= .75 else "A"] for a, v in sorted(s.items(), key=lambda x: -x[1]) if v >= .3][:16]

    def _emblemes(self, c, hold, etl):
        """act : part des vraies parties où un emblème du trait sert ; loc : ce que vaut chaque palier avec ce porteur"""
        J, A, T, h, q = self.J, self.A, self.J.T, c["h"], c["q"]
        ny, z, act = {J.UL[i] for i in c["noyau"]}, 0, collections.Counter()
        for L, us, st, tr, ho, n, a in self.par_porteur().get(J.UL[q], ()):
            if L < 8 or not ny <= set(us):
                continue
            z += n
            nb = J.compte(us)
            for t, k in tr.items():
                if t not in J.flou and k > sum(nb[t] >= x for x in T[t]["bps"]):
                    act[t] += n
        emb = {x["traits"][0]: i for i, x in J.I.items() if x["kind"] == "emblem" and x["traits"]}
        loc, L = {}, min(9, c["L0"])
        for k, t in enumerate(J.TL):
            bps, n0 = T[t]["bps"], sum(J.M[i, k] for i in c["niv"][L])
            avant = float(A.G[L][k, 0] + A.PT[h][k, 0])
            for s in sorted(set(bps)):
                v = float(A.G[L][k, min(s, 13)] + A.PT[h][k, min(s, 13)])
                if n0 and s <= n0 + 3:
                    loc[f"{t}|{s}"] = [round(v - avant, 3), int(min(9999, A.nh[h] / 50))]
                avant = v
        port = {}
        for k, *_ in self.groupes(c):
            for i, l in (self.embg.get(k) or {}).items():
                port.setdefault(i, l)
        nb = J.compte(J.UL[i] for i in c["niv"][8])
        dons = any(nb[t] >= k for t, k in self.dons) or any(J.UL[i] in self.gen for i in c["niv"][8])
        return {"mes": {}, "dons": dons, "loc": loc, "act": {emb[t]: round(v / z, 3) for t, v in act.items() if t in emb and v >= .03 * z} if z else {},
                "port": port, "s3": [J.UL[i] for i in c["niv"][c["L0"]] if etl(i) == 3], "s1": [J.UL[i] for i in c["niv"][c["L0"]] if etl(i) == 1]}

    def par_porteur(self):
        if not hasattr(self, "_pp"):
            self._pp = collections.defaultdict(list)
            for r in self.b.lignes:
                for u, q in r[4].items():
                    if q >= .5:
                        self._pp[u].append(r)
        return self._pp

    def plateaux(self, uidx, par_niveau=14):
        """Pour chaque compo : ses vrais plateaux de fin, [niveau, part, écart de place, unités]"""
        out = {}
        for c in self.b.cs:
            R = [r for r in self._reels(c["q"], c["noyau"], (8, 9, 10)) if len(r[1]) == r[0]]
            z, l = sum(r[2] for r in R) or 1, []
            for L in (8, 9, 10):
                x = sorted((r for r in R if r[0] == L), key=lambda r: -r[2])[:par_niveau]
                n = sum(r[2] for r in x)
                if n:
                    m = sum(r[2] * r[3] for r in x) / n
                    l += [[L, round(r[2] / z, 4), round((r[3] - m) * r[2] / (r[2] + 400), 2), [uidx[self.J.UL[i]] for i in r[1]]] for r in x]
            out[c["cle"]] = l
        return out

    # ------------------------------------------------------------------- tables
    def tables(self):
        """Tout ce qu'il faut à la page pour refaire les calculs de l'atelier, en centièmes"""
        J, A, E = self.J, self.A, self.b.E
        car = sorted({x for c in self.b.cs for x in [c["h"], c["q"], *c["aussi"]]} | {J.ui[u] for u in self.b.carrys})
        LV = [7, 8, 9, 10]
        creux = lambda M: [[i, [cent(v) for v in r]] for i, r in enumerate(M) if np.abs(r).max() >= .015]
        tri = lambda M: [[cent(v) for v in M[i, :i]] for i in range(len(M))]
        o = {"u": J.UL, "t": J.TL, "niv": LV, "car": car,
             "base": {L: cent(A.base[L]) for L in LV}, "V": {L: [cent(v) for v in A.V[L]] for L in LV},
             "G": {L: creux(A.G[L]) for L in LV}, "et": [[cent(a), cent(b)] for a, b in A.et], "DP": tri(A.DP),
             "co": tri(np.maximum(A.rp, A.rp.T)),
             "port": [cent(v) if p else 900 for v, p in zip(A.port, A.porte)],
             "PT": {int(i): creux(A.PT[i]) for i in range(len(J.UL)) if A.porte[i]},
             "seul": {int(h): [cent(v) for v in A.seul[h]] for h in car}, "manie": {int(h): [cent(v) for v in A.manie[h]] for h in car},
             "hold": {L: [cent(v) for v in A.etoile[L][1]] for L in LV}, "tenu": {L: {int(h): [cent(v) for v in A.tenu(L, h)] for h in car} for L in LV},
             "rare": {int(h): [int(i) for i in np.flatnonzero(A.rare[h] & ~A.interdit)] for h in car}, "bloque": A.BLOQUE,
             "cles": [[int(i), sorted(q), int(k)] for i, l in J.cles.items() for q, k in l], "tot": [[int(i), sorted(q), int(k)] for i, l in J.tot.items() for q, k in l], "ste": {L: {int(h): [cent(v) for v in A.ste(L, h)] for h in car} for L in LV},
             "paire": A.PAIRE, "lim": {L: {int(h): [A.lim[L, h]["n5"][1], A.lim[L, h]["n4"][1], *A.lim[L, h]["tank"], A.lim[L, h]["front"][0], int(A.lim[L, h]["gold"][1])] for h in car} for L in LV},
             "interdit": [int(i) for i in np.flatnonzero(A.interdit)], "doubles": J.doubles,
             "tank": [int(x) for x in J.tank], "front": [int(x) for x in J.front],
             "m": {L: cent(v) for L, v in self.b.m.items()}, "pop": {str(k or 0): {L: round(v, 4) for L, v in p.items()} for k, p in self.b.pop.items()},
             "bas": {L: cent(v) for L, v in self.b.bas.items()}, "conf": C.CONFIANCE,
             "deb": {"base": {L: round(1000 * E.base[L]) for L in E.LV}, "V": {L: [round(1000 * v) for v in E.V[L]] for L in E.LV},
                     "G": {L: [[i, [round(1000 * v) for v in r]] for i, r in enumerate(E.G[L]) if np.abs(r).max() > .002] for L in E.LV},
                     "DP": [[round(1000 * v) for v in E.DP[i, :i]] for i in range(len(J.UL))], "min": [int(x) for x in self.b.ch.min],
                     "vu": {L: [round(1000 * v) for v in E.vu[L]] for L in E.LV}}}
        return o

    def objets(self):
        """Effet de chaque objet sur chaque porteur, et ses meilleurs trios"""
        t = {u: [[l, round(a, 2), n] for _, l, n, a in x["trios"][:3]] for u, x in self.O.v.items() if x["trios"]}
        return self.O.exporter(), t

    # --------------------------------------------------------------- ouvertures
    def ouvertures(self, deb=None, k=12):
        """Débuts tirés de mes chemins, regroupés, avec les compos qu'ils laissent ouvertes"""
        J, E, UL = self.J, self.b.E, self.J.UL
        reels = {}
        for _, L, b, n, _, w in deb.rows if deb else ():
            a = reels.setdefault((L, b), [0, 0.0])
            a[0] += n
            a[1] += n * w
        reels = {q: (n, w / n) for q, (n, w) in reels.items()}

        def gagne(L, b):             # vrai taux de victoire, complété par le modèle quand il y a peu de manches
            n, w = reels.get((L, frozenset(UL[i] for i in b)), (0, 0))
            # un plateau choisi par le calcul et jamais vu profite aussi de ses erreurs : marge de prudence
            return (n * w + 400 * (float(E.score(L, sorted(b))) - .03 * max(0, 1 - n / 300))) / (n + 400), n

        trois = lambda b: sum(J.cost[i] >= 3 for i in b)
        # faisable : le shop du niveau 4 ne donne presque pas de 3 PO, et une unité à débloquer demande ses équipiers
        faisable = lambda d: trois(d[4]) == 0 and trois(d[5]) <= 1 and trois(d[6]) <= 2 and not any(J.bloquees(d[L], True) for L in (4, 5, 6))

        def note(d):
            g = [gagne(L, d[L]) for L in (4, 5, 6)]
            s = .45 * g[0][0] + .35 * g[1][0] + .2 * g[2][0]
            s += .015 * sum(min(1, n / 400) for _, n in g)                       # déjà joué des centaines de fois
            s -= .03 * (len(set(d[4]) - set(d[5])) + len(set(d[5]) - set(d[6])))  # unités jetées en route
            return s
        cand = {}
        for c in self.b.cs:
            for v, d in c["ch"][:8]:
                if not all(L in d for L in (4, 5, 6)) or not faisable(d):
                    continue
                cand.setdefault((d[4], d[5], d[6]), note(d))
        # les plateaux de départ réellement joués, reliés entre eux : une unité de plus par niveau, au pire un échange
        vus = {L: [(frozenset(J.ui[u] for u in b), n) for (l, b), (n, _) in reels.items() if l == L and len(b) == L and n >= 150 and all(u in J.ui for u in b)] for L in (4, 5, 6)}
        for L in (4, 5, 6):
            for d in {tuple(d[L]) for c in self.b.cs for _, d in c["ch"][:8] if L in d}:
                vus[L].append((frozenset(d), 0))
        for b5, n5 in vus[5]:
            if not n5:
                continue
            p4 = sorted((b for b, _ in vus[4] if len(b - b5) <= 1), key=lambda b: -gagne(4, b)[0] + .03 * len(b - b5))[:3]
            p6 = sorted((b for b, _ in vus[6] if len(b5 - b) <= 1), key=lambda b: -gagne(6, b)[0] + .03 * len(b5 - b))[:3]
            for b4 in p4:
                for b6 in p6:
                    d = {4: tuple(sorted(b4)), 5: tuple(sorted(b5)), 6: tuple(sorted(b6))}
                    if not faisable(d):
                        continue
                    cand.setdefault((d[4], d[5], d[6]), note(d))
        J_ = lambda a, b: len(set(a) & set(b)) / len(set(a) | set(b))
        comps = self.b.cs

        def suites(p):
            """Ce que ce départ garde pour chaque compo, et la place qu'on peut en attendre"""
            l = []
            for c in comps:
                ch = c["ch"][:6]
                if not ch:
                    continue
                g = max(.5 * J_(p[2], d[6]) + .5 * J_(p[1], d[5]) for _, d in ch)
                fin = len(set(p[2]) & set(c["niv"][8]))
                l.append((g, fin, c))
            return l
        notes = []
        for p, s in cand.items():
            l = suites(p)
            ouv = sum(max(0, g - .25) * max(0, 4.35 - c["y"]) for g, _, c in l)
            notes.append((s + .09 * min(1.5, ouv), s, p, l))
        notes.sort(key=lambda x: -x[0])
        out = []
        for v, s, p, l in notes:
            if any(J_(p[1], o["b5"]) > .5 or J_(p[0], o["prog0"]) >= .6 for o in out):
                continue
            l = sorted((x for x in l if x[0] >= .3), key=lambda x: -(x[0] ** 1.5) * math.exp(-(x[2]["y"] - 3.6) / .5))[:6]
            if not l or min(c["y"] for _, _, c in l) > 4.1:      # un bon début qui ne mène à rien de solide ne sert pas
                continue
            w = np.array([g ** 1.5 * math.exp(-(c["y"] - 3.6) / .5) for g, _, c in l])
            w /= w.sum()
            prog, av = [], ()
            for L, b in zip((4, 5, 6), p):
                r = gagne(L, b)
                bb = sorted(b, key=lambda i: (i not in av, J.cost[i], i))
                prog.append([L, [UL[i] for i in bb], round(r[0], 3), [UL[i] for i in b if i not in av and av], [UL[i] for i in av if i not in b], int(r[1])])
                av = b
            cnt = collections.Counter()
            for q in (p[0], p[1], p[2]):
                for i in q:
                    cnt[UL[i]] += 1 / 3
            nb = J.compte(UL[i] for i in p[1])
            tr = sorted(((k_, t) for t, k_ in nb.items() if k_ >= 2 and any(k_ >= x for x in J.T[t]["bps"])), reverse=True)
            fort = sorted(p[1], key=lambda i: (i not in p[0], -E.V[5][i]))                # le nom cite d'abord des unités jouées dès le niveau 4
            noms = [(J.T[t[1]]["name"] + " " if t else "") + " / ".join(J.U[UL[i]]["name"].split(" (")[0] for i in q)
                    for t in tr[:2] or [None] for f in [sorted(fort, key=lambda i: (i not in p[0], not (t and t[1] in J.U[UL[i]]["traits"])))]      # d'abord celles qui ont le trait cité
                    for q in [f[:2], [f[0], f[2]], f[1:3]]]
            nom = next((z for z in noms if z not in {o["name"] for o in out}), noms[0])
            out.append({"b5": p[1], "prog0": p[0], "part": round(float(v), 3), "win": round(float(np.mean([x[2] for x in prog])), 3), "avg": 0, "n": sum(x[5] for x in prog), "name": nom,
                        "units": [[u, round(x, 2)] for u, x in cnt.most_common()],
                        "dest": [[c["cle"], round(float(a), 3), round(c["y"], 2), fin] for a, (g, fin, c) in zip(w, l)], "prog": prog, "aussi": []})
            if len(out) >= k:
                break
        for o in out:         # d'abord celles qui gagnent ET mènent à une compo forte : 10 combats sur 100 valent un tiers de place
            s = sum(a for _, a, _, _ in o["dest"])
            o["part"] = round(o["win"] + .3 * (4 - sum(a * y for _, a, y, _ in o["dest"]) / s), 3)
            del o["b5"], o["prog0"]
        return sorted(out, key=lambda o: -o["part"])

    # --------------------------------------------------------------------- méta
    def meta(self, ancien=None):
        """Ce que rapporte chaque élément, en places gagnées (positif = mieux), moyenne pondérée des vrais plateaux"""
        J, A, UL = self.J, self.A, self.J.UL
        n, k = len(UL), len(J.TL)
        corps, trait, duo, objets, vu, vh = (np.zeros(n) for _ in range(6))
        tv, tn = collections.defaultdict(float), collections.defaultdict(float)
        for (L, h), l in A.reel.items():
            if L not in (8, 9):
                continue
            ste, H = A.ste(L, h), A.tenu(L, h)
            for b, N, *_ in sorted((x for x in l if len(x[0]) == L), key=lambda x: -x[1])[:60]:
                b = np.array(b)
                c = np.minimum(J.M[b].sum(0), 13)
                g = A.G[L][A.K, c] - A.G[L][A.K, np.maximum(c - 1, 0)]
                p = A.PT[h][A.K, c] - A.PT[h][A.K, np.maximum(c - 1, 0)]
                corps[b] += N * (A.V[L][b] + (ste[b] - 2) * A.et[b, 0])
                trait[b] += N * (J.M[b] @ (g + p))
                duo[b] += N * A.D[np.ix_(b, b)].sum(1) / 2
                vu[b] += N
                vh[h] += N
                objets[h] += N * (A.port[h] + A.PT[h][A.K, c].sum() + (H[h] - 2) * A.et[h, 1])
                for t in np.flatnonzero(c):
                    q = sum(int(c[t]) >= x for x in J.T[J.TL[t]]["bps"])
                    if q:
                        tv[t, q] += N * (A.G[L][t, c[t]] + A.PT[h][t, c[t]])
                        tn[t, q] += N
        s = np.maximum(vu, 1)
        tot = (corps + trait + duo) / s
        ref = (tot * vu).sum() / vu.sum()
        N, (pu, _, pt) = A.nu.sum() / 8.4, self.parts()
        units = {}
        for i, u in enumerate(UL):
            if vu[i] < 2000:
                continue
            x = self.O.v.get(u)
            units[u] = {"v": round(ref - tot[i], 2), "c": round(-corps[i] / vu[i], 2), "t": round(-trait[i] / vu[i], 2), "d": round(-duo[i] / vu[i], 2), "p": round(pu.get(u) or A.nu[i] / N, 3),
                        "h": round(-objets[i] / vh[i], 2) if vh[i] > 5000 else None, "it": [[a, round(-v, 2), round(m / x["n"], 3)] for a, (v, m) in sorted(x["val"].items(), key=lambda z: z[1][0] * z[1][1] / (z[1][1] + 1500))
                                                                                                  if J.I[a]["kind"] == "craft" and m >= .02 * x["n"]][:6] if x else []}
        hb = [x["h"] for x in units.values() if x["h"] is not None]
        for x in units.values():
            if x["h"] is not None:
                x["h"] = round(x["h"] - float(np.mean(hb)), 2)
        traits = {}
        for (t, q), z in tn.items():
            if z >= 3000:
                b = sorted(set(J.T[J.TL[t]]["bps"]))
                s = b[min(q, len(b)) - 1]
                traits.setdefault(J.TL[t], []).append([s, round(-tv[t, q] / z, 2), round(pt.get((J.TL[t], s)) or z / vh.sum(), 4)])
        for l in traits.values():
            l.sort()
        ob = collections.defaultdict(lambda: [0.0, 0, []])
        for u, x in self.O.v.items():
            for i, (v, m) in x["val"].items():
                if J.I[i]["kind"] == "craft" and m >= 300:
                    o = ob[i]
                    o[0] -= v * m
                    o[1] += m
                    o[2].append((-v * m / (m + 3000), u))
        items = {i: {"v": round(a / m, 2), "n": m, "sur": [u for _, u in sorted(l, reverse=True)[:5]]} for i, (a, m, l) in ob.items() if m >= 3000}
        carrys = {}
        for u, d in self.b.parh.items():
            m = sum(x for x, _ in d.values())
            if m > 8000:
                carrys[u] = [round(sum(x * a for x, a in d.values()) / m, 2), m]
        return {"units": units, "traits": traits, "items": items, "carrys": carrys}


def historique(h, date, patch, meta, comps, jours=30):
    """Garde une photo par jour : c'est elle qui montre ce qui monte et ce qui descend"""
    h = [x for x in h or [] if x["date"] != date][-jours:]
    h.append({"date": date, "patch": patch, "u": {u: [x["v"], x["h"]] for u, x in meta["units"].items()}, "i": {i: x["v"] for i, x in meta["items"].items()},
              "t": {f"{t}|{s}": v for t, l in meta["traits"].items() for s, v, _ in l}, "c": {c["id"]: c["y"] for c in comps}})
    return h
