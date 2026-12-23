"""Boussole TFT 3 : assemble les compos sorties de la fabrique.

Pour chaque porteur, on garde ses meilleurs plateaux vraiment différents, on trace le chemin du niveau 4
au niveau 10, on choisit les objets d'après leurs résultats, puis on ancre la note sur de vraies parties :
    place attendue = somme sur les niveaux de fin [ part des parties × (vraie place + ce que mon plateau améliore) ]
"""
import collections
import math
from concurrent.futures import ThreadPoolExecutor

import numpy as np

import fabrique as F

CONFIANCE = .3        # part gardée de l'amélioration prévue : mesurée sur d'autres parties (Or et Argent)

MIEUX_MAX = -.5       # au-delà (0,15 place une fois dosé), les vraies parties ne confirment plus

# essais ratés : le filtre du noyau ne les voit pas tous. Écart moyen mesuré selon le coût du porteur
RATE = {1: -.1, 2: -.1, 3: -.1, 4: .1, 5: .1, 7: 1}


def niveaux(demander, f):
    """{niveau: (parties, place)} pour un filtre"""
    out = {}
    for r in demander("level", f):
        if str(r.get("level") or "").isdigit():
            n, a = F.moy(r["placement_count"])
            if n:
                out[int(r["level"])] = (n, a)
    return out


class Objets:
    """Valeur de chaque objet sur chaque porteur, à étoiles égales : régression sur les trios réellement portés"""
    def __init__(self, J, demander, porteurs, etoile, fils=6):
        self.J, self.demander, self.etoile = J, demander, etoile
        with ThreadPoolExecutor(fils) as ex:
            self.v = {u: x for u, x in zip(porteurs, ex.map(self._un, porteurs)) if x}

    def _un(self, u):
        s = self.etoile(u)
        rows = []
        for r in self.demander("unit_builds", f"&unit_tier_numitems_unique={u}-1_{s}_3"):
            a, _, b = (r.get("unit_builds") or "").partition("&")
            l = b.split("|")
            if a == u and len(l) == 3 and all(i in self.J.I for i in l):
                n, av = F.moy(r["placement_count"])
                if n >= 20:
                    rows.append((l, n, av))
        if len(rows) < 8:
            return None
        ix = {i: k for k, i in enumerate(sorted({i for l, *_ in rows for i in l}))}
        X = np.zeros((len(rows), len(ix)))
        for k, (l, *_ ) in enumerate(rows):
            for i in l:
                X[k, ix[i]] += 1
        n = np.array([r[1] for r in rows], float)
        w, y = 1 / (.02 + 4.5 / n), np.array([r[2] for r in rows])
        mu = (w * y).sum() / w.sum()
        x = np.linalg.solve(X.T @ (X * w[:, None]) + 60 * np.eye(len(ix)), X.T @ (w * (y - mu)))
        nb = X.T @ n
        c = (x * nb).sum() / nb.sum()                     # 0 = l'objet moyen de ce porteur
        val = {i: (float(x[k] - c), int(nb[k])) for i, k in ix.items()}
        tot = n.sum()
        craft = lambda i: self.J.I[i]["kind"] == "craft"
        # meilleurs trios : résultat observé, dosé par le nombre de parties, sinon prévu par les objets
        trios = []
        for l, k, a in rows:
            if all(map(craft, l)):
                p = mu + 3 * c + sum(val[i][0] for i in l)
                trios.append(((k * a + 4000 * p) / (k + 4000) - .06 * math.log10(1 + 300 * k / tot) + (.15 if k < .0008 * tot else 0), sorted(l), k, a))
        trios.sort(key=lambda t: t[0])
        return {"val": val, "trios": trios, "n": int(tot), "moy": float((n * y).sum() / tot)}

    def trio(self, u, pris=()):
        """Meilleur trio d'objets fabricables pour u"""
        x = self.v.get(u)
        if not x or not x["trios"]:
            return [i for i in self.J.U[u]["best"] if self.J.I.get(i, {}).get("kind") == "craft"][:3]
        return x["trios"][0][1]

    def exporter(self):
        """porteur -> objet -> [effet en centièmes de place, pour mille porteurs]"""
        return {u: {i: [round(100 * v), round(1000 * n / x["n"] / 1)] for i, (v, n) in x["val"].items() if n >= .004 * x["n"] or n >= 400}
                for u, x in self.v.items()}


def titre(J, h, b, second):
    """Nom de la compo : son trait principal, puis ses porteurs"""
    U, T = J.U, J.T
    c, top = J.compte(J.UL[i] for i in b), None
    for t, k in c.items():
        p = [x for x in T[t]["bps"] if k >= x]
        if not p or T[t]["stars"] and k < 3:
            continue
        rang = T[t]["bps"].index(p[-1])
        note = T[t]["sty"][rang] * 2 + p[-1] + (1.5 if t in U[h]["traits"] else 0)
        if p[-1] >= 3 or note > 6:
            top = max(top or (0,), (note, t))
    nom = lambda u: U[u]["name"].split(" (")[0]
    s = " / ".join([nom(h)] + ([nom(second)] if second else []))
    return f'{T[top[1]]["name"]} {s}' if top else s


class Bibliotheque:
    def __init__(self, J, A, E, O, carrys, demander, details, fils=6, log=print, lignes=(), avant=()):
        self.J, self.A, self.E, self.log, self.carrys, self.lignes = J, A, E, log, carrys, lignes
        self.ch = F.Chemins(A, E)
        self.demander, self.fils = demander, fils
        self.details = details
        base = []
        for u in carrys:
            h = J.ui[u]
            L = 9 if J.cost[h] == 5 else 8
            if O.get((L, h)):
                base += [(h, L, b) for v, b in F.divers(O[L, h], 3, marge=.8)]
        base = self.elargir(base, avant or ())
        with ThreadPoolExecutor(fils) as ex:
            self.parh = dict(zip(carrys, ex.map(lambda u: niveaux(demander, f"&unit_tier_numitems_unique={u}-1_.*_3"), carrys)))
            self.bases()
            sq = self.squelettes(base)
            # les vraies parties de chaque noyau. Un carry à 5 PO ne se prévoit pas : on lit celles du carry qui l'attend
            reel = list(ex.map(lambda s: niveaux(demander, f"&unit_tier_numitems_unique={J.UL[s['q']]}-1_.*_3" + "".join(f"&unit_unique={J.UL[i]}-1" for i in s["noyau"])), sq))
        cs = [self.compo(s, r) for s, r in zip(sq, reel)]
        cs.sort(key=lambda c: c["y"])
        # ni faible, ni invérifiable, ni démentie par ses propres vraies parties
        self.cs = [c for c in self.trier(cs) if c["y"] <= 4.65 and (c["n"] >= 300 or c["proche"][0] >= 300) and not (c["vrai"] and c["vrai"] + c["rate"] > 4.75)]

    def noyau(self, h, b):
        """Trois équipiers qui font l'identité du plateau : les plus liés entre eux et au porteur"""
        J, A = self.J, self.A
        co = lambda i: -A.rp[i][list(b)].sum()
        lien = {i: math.log((A.hol[h, i] + 50) / (A.nh[h] * (A.nu[i] + 1) / A.nu.max() + 50)) for i in b if i != h}
        # pas d'unité chère : ceux qui l'ont trouvée étaient déjà bien partis, la place moyenne mentirait
        l = sorted((i for i in b if i != h and J.cost[i] <= 4), key=lambda i: (J.cost[i] > max(3, J.cost[h] - 1), -(lien[i] + co(i))))
        return l[:3]

    def bases(self):
        """Pour chaque niveau : place moyenne du modèle sur tout ce qui se joue, et chances d'y finir la partie"""
        A, J = self.A, self.J
        self.m = {}
        for L in F.NIVEAUX:
            z = v = 0
            for h in np.flatnonzero(A.nh > 8000):
                for x, n, *_ in sorted((x for x in A.reel.get((L, h), []) if len(x[0]) == L), key=lambda x: -x[1])[:25]:
                    z += n
                    v += n * A.score(L, h, x)
            self.m[L] = v / z
        pop = niveaux(self.demander, "")
        N = sum(n for n, _ in pop.values())
        self.pop = {None: {L: n / N for L, (n, _) in pop.items()}}
        for c in (1, 2, 3):               # reroll : on finit plus bas en niveau, à cause de l'or dépensé
            t = collections.Counter()
            for u, d in self.parh.items():
                if self.J.U[u]["cost"] == c:
                    for L, (n, _) in d.items():
                        t[L] += n
            z = sum(t.values())
            self.pop[c] = {L: n / z for L, n in t.items()} if z else self.pop[None]
        self.bas = {L: a for L, (_, a) in pop.items()}

    def moyenne(self, L, h, ny=()):
        """Note moyenne du modèle sur les vrais plateaux de ce porteur et de ce noyau"""
        l = sorted((x for x in self.A.reel.get((L, h), []) if set(ny) <= set(x[0]) and len(x[0]) == L), key=lambda x: -x[1])[:100]
        z = sum(x[1] for x in l)
        return (sum(self.A.score(L, h, x[0]) * x[1] for x in l) / z, z) if z else (None, 0)

    def relais(self, h, b, prevu=False):
        """Qui porte les objets du carry h tant qu'il n'est pas là (prevu : sans compter sur un 5 PO)"""
        A, cost = self.A, self.J.cost
        if h in b and (cost[h] < 5 or not prevu):
            return h
        return max(b, key=lambda i: (cost[i] < 5) * ((A.nh[i] > 3000) * (1 + self.ch.tient(h, i)) + min(.6, A.nh[i] / 1e6)))

    def squelettes(self, bases):
        """Les plateaux de tous les niveaux, et le noyau qui permet de retrouver la compo dans les vraies parties"""
        A, out = self.A, []
        for h, L0, b in bases:
            niv = {L0: tuple(b)}
            if L0 == 9:
                niv[8] = self.avant(h, niv[9])
            for L in range(L0 + 1, 11):
                niv[L] = A.suite(L, h, niv[L - 1]) or niv[L - 1]
            out.append({"h": h, "L0": L0, "q": self.relais(h, niv[8], True), "niv": niv})
        # les chemins du niveau 7 au niveau 4 : le plus long, donc réparti sur les cœurs de la machine
        ch = dict(F.en_parallele(self.ch, F._chemin, [(k, 8, s["q"], s["niv"][8]) for k, s in enumerate(out)]))
        for k, s in enumerate(out):
            s["ch"] = ch[k]
            s["niv"] = {**(ch[k][0][1] if ch[k] else {}), **s["niv"]}
            s["noyau"] = self.noyau(s["q"], s["niv"][8])
            s["por"] = {L: self.relais(s["h"], x) for L, x in s["niv"].items()}
        return out

    def compo(self, s, reel):
        A, J, h, niv, por, q, ny = self.A, self.J, s["h"], s["niv"], s["por"], s["q"], s["noyau"]
        note = {}
        for L in F.NIVEAUX:
            v = A.score(L, por[L], niv[L])
            if J.cost[h] == 5 and por[L] == h and L <= 9:      # un 5 PO précis ne se trouve pas à tous les coups
                sans = self.avant(h, niv[L])
                r = self.relais(h, sans)
                t = A.suite(L, r, sans, 1)
                v = .6 * v + .4 * (A.score(L, r, t) if t else v + 1)
            note[L] = v
        pr = [(n, a, r) for L in (8, 9) for x, n, a, r in A.reel.get((L, por[L]), []) if len(set(x) ^ set(niv[L])) <= 2 and len(x) == L]
        z = sum(n for n, *_ in pr)
        reste = sum(n * r for n, _, r in pr) / (z + 3000)    # ce que ces vraies parties disent de plus que le modèle
        pop = self.pop.get(int(J.cost[q]), self.pop[None])
        modele = sum(p * (self.m[min(L, 10)] + CONFIANCE * (note[min(L, 10)] - self.m[min(L, 10)]) + reste if L >= 7 else self.bas.get(L, 8))
                     for L, p in pop.items())
        # vraies parties du noyau, corrigées de ce que mon plateau fait mieux que le leur
        n1 = sum(n for n, _ in reel.values())
        vrai, mieux = None, 0.0
        if n1 >= 300:
            vrai = sum(n * a for n, a in reel.values()) / n1
            for L in F.NIVEAUX:
                if L in reel:
                    m, w = self.moyenne(L, q, ny)
                    if w >= 200:
                        mieux += reel[L][0] / n1 * max(-1.2, min(.6, note[L] - m))
            mieux = max(MIEUX_MAX, mieux)
            y = (n1 * (vrai + CONFIANCE * mieux + RATE[int(J.cost[q])]) + 3000 * modele) / (n1 + 3000)
        else:
            y = modele + .1
        return {**s, "y": y, "note": note, "modele": modele, "vrai": vrai, "mieux": CONFIANCE * mieux, "rate": RATE[int(J.cost[q])], "reel": reel, "n": n1,
                "proche": (z, sum(n * a for n, a, _ in pr) / z, sum(n * (a - r) for n, a, r in pr) / z) if z else (0, None, None)}

    def avant(self, h, b9):
        """Niveau 8 d'une compo dont le carry coûte 5 PO : on retire l'unité dont l'absence coûte le moins"""
        A, best, J_tank = self.A, None, self.J.tank
        for x in b9:
            r = tuple(i for i in b9 if i != x)
            q = self.relais(h, r, True)
            if A.nh[q] < 1000:
                continue
            if J_tank[q] or self.J.cost[q] == 5:
                continue
            s = A.score(8, q, r) + .3 * max(0, sum(self.J.cost[i] == 5 for i in r) - 1)
            if best is None or s < best[0]:
                best = (s, r)
        return best[1] if best else tuple(b9[1:])

    def porteurs(self, c, L=None):
        """Porteurs d'objets du plateau : carry, second carry, tanks"""
        L = L or c["L0"]
        o = [i for i, _ in self.A.score(L, c["por"][L], c["niv"][L], 0, True)[1]]
        return sorted(o, key=lambda i: (bool(self.J.tank[i]), o.index(i)))

    def elargir(self, base, avant):
        """Ajoute les compos de la dernière mise à jour, rejugées avec les données du jour, puis essaie
        chaque plateau avec ses autres porteurs crédibles. Sans cela, une bonne compo peut disparaître
        d'une mise à jour à l'autre parce que la recherche est passée à côté."""
        J, A = self.J, self.A
        ok = {J.ui[u] for u in self.carrys if u in J.ui}
        for u, L, b in avant:
            if u in J.ui and J.ui[u] in ok and L in (8, 9) and all(v in J.ui for v in b) and u in b and len(b) == L:
                base.append((J.ui[u], L, tuple(sorted(J.ui[v] for v in b))))
        out, vu = [], set()
        for h, L, b in base:
            n = A.score(L, h, b)
            autres = sorted((A.score(L, i, b), i) for i in b if i != h and i in ok and (J.cost[i] == 5) == (L == 9))
            for s, i in [(n, h)] + [x for x in autres[:2] if x[0] < n + .35]:
                r = A.monte(L, i, b, pas=2)          # deux retouches au plus : le meilleur plateau pour ce porteur, sans changer de compo
                x = r[1] if r else b
                k = i, L, frozenset(x)
                if k not in vu:
                    vu.add(k)
                    out.append((i, L, x))
        return out

    def trier(self, cs, commun=.6):
        """Écarte les doublons (même plateau, autre porteur) : l'autre porteur devient une variante"""
        out = []
        for c in cs:
            b, p = set(c["niv"][8]), set(self.porteurs(c)[:2])

            def pareil(o):
                x = set(o["niv"][8])
                return len(b & x) / len(b | x) >= (commun if p != set(self.porteurs(o)[:2]) else .33)
            jum = next((o for o in out if pareil(o)), None)
            if jum:
                if c["h"] != jum["h"] and c["h"] not in jum["aussi"]:
                    jum["aussi"].append(c["h"])
            else:
                c["aussi"] = []
                out.append(c)
        return out
