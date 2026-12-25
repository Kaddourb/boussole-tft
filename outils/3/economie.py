"""Boussole TFT : l'économie du jeu, pour que chaque conseil soit faisable.

Les étoiles d'un plateau de fin ne disent pas comment on les a eues. Ici on part des règles (regles.js :
chances du shop, réserve de chaque unité) et de ce que font les vrais joueurs (niveau où ils relancent,
combien de fois, quand ils montent). Il n'existe que quelques plans qui tiennent debout :

  reroll1  on relance au niveau 5 ou 6 pour des unités à 1 PO          fast8  rien avant le niveau 8 (4-2),
  reroll2  on relance au niveau 6 pour des unités à 2 PO                      puis on cherche les 4 PO 2 étoiles
  reroll3  on relance au niveau 7 pour des unités à 3 PO               fast9  comme fast8, fini au niveau 9

Une unité n'est « à monter 3 étoiles » que dans un plan reroll, et si les vrais joueurs y arrivent.
"""
import ast
import collections
import os
import re

import numpy as np

REUSSI = .45         # part des vraies parties où une unité finit 3 étoiles, pour en faire un objectif


def lire_regles(chemin=None):
    """Tables chiffrées de regles.js : une seule source pour la page et pour le calcul"""
    with open(chemin or os.path.join(os.path.dirname(os.path.abspath(__file__)), "regles.js"), encoding="utf-8") as f:
        s = re.sub(r"//[^\n]*", "", f.read())
    out = {}
    for nom in ("odds", "pool", "xp"):
        i = s.index("{", s.index(nom + ":"))
        n, j = 0, i
        while True:
            n += (s[j] == "{") - (s[j] == "}")
            j += 1
            if not n:
                break
        out[nom] = ast.literal_eval(s[i:j])
    return out


R = lire_regles()
ODDS, POOL = R["odds"], R["pool"]


def rang(t):
    """« 4-2 » -> nombre de manches depuis 2-1"""
    a, b = map(int, t.split("-"))
    return (a - 2) * 7 + b - 1


def date(n):
    return f"{2 + n // 7}-{n % 7 + 1}"


def chance(cout, faut, boutiques, nb, k=1.0):
    """Chance de trouver « faut » exemplaires d'une unité. boutiques : {niveau: nombre de shops vus}, nb : unités de ce coût"""
    p = np.zeros(faut + 1)
    p[0] = 1
    for L, n in sorted(boutiques.items()):
        o = ODDS.get(int(L))
        if not o or cout > 5:
            continue
        for _ in range(int(round(5 * n))):
            x = np.array([k * o[cout - 1] / 100 * (POOL[cout] - j) / (POOL[cout] * nb - j) for j in range(faut)])
            t = p[:-1] * x
            p[:-1] -= t
            p[1:] += t
    return float(p[-1])


class Plans:
    """Comment se jouent les vraies parties : groupes de parties semblables -> plan, relances, moments"""
    def __init__(self, J, details):
        self.J = J
        self.nb = collections.Counter(int(u["cost"]) for u in J.U.values() if not u.get("unlock"))
        self.g = {}
        for cid, d in details.items():
            x = self._groupe(d or {})
            if x:
                self.g[cid] = x
        self.moy = {}
        for s, choix in (("reroll1", lambda x: x["c"] == 1), ("reroll2", lambda x: x["c"] == 2), ("reroll3", lambda x: x["c"] == 3),
                         ("fast8", lambda x: x["c"] == 0 and x["haut"] < .62), ("fast9", lambda x: x["c"] == 0 and x["haut"] >= .62)):
            l = [(x, x["n"]) for x in self.g.values() if choix(x)]
            self.moy[s] = self._moyenne(l) if l else None
        for s, t in (("reroll1", "reroll2"), ("fast9", "fast8"), ("fast8", "fast9"), ("reroll2", "reroll3"), ("reroll3", "reroll2")):
            self.moy[s] = self.moy[s] or self.moy[t]
        self.k = self.calibrer()

    def _groupe(self, d):
        n = (d.get("overall") or {}).get("count") or 0
        if n < 1000:
            return None
        rolls = {int(L): max(0.0, r["rerolls"] / r["matches"]) for L, r in (d.get("rerolls") or {}).items()
                 if L.isdigit() and 4 <= int(L) <= 9 and (r.get("matches") or 0) > 50}
        time = {int(x["level"]): f'{x["stage"]}-{x["round"]}' for x in d.get("levels") or [] if x.get("stage") and x.get("round") and int(x["level"]) >= 4}
        fin = {int(x["level"]): x["count"] / n for x in d.get("final_levels") or [] if str(x.get("level")).isdigit()}
        trois = {}
        for x in d.get("unit_stats") or []:
            u, t = x["unit"], {a["tier"]: a.get("pcnt") or 0 for a in x.get("tiers") or []}
            z = sum(t.values())
            if u in self.J.U and self.J.U[u]["cost"] <= 3 and z > .5:
                trois[u] = t.get(3, 0) / z
        c = max((int(self.J.U[u]["cost"]) for u, v in trois.items() if v >= REUSSI and not self.avant_carrousel(u)), default=0)
        return {"n": n, "c": c, "rolls": rolls, "time": time, "fin": fin, "trois": trois, "haut": sum(v for L, v in fin.items() if L >= 9)}

    def avant_carrousel(self, u):
        """Séraphine se débloque en relançant au stage 2 : ceux qui l'ont ont relancé, son 3 étoiles ne dit rien du plan"""
        return "phase 2" in (self.J.U[u].get("unlock") or "")

    @staticmethod
    def _moyenne(l):
        """Moyenne pondérée de plusieurs groupes : relances par niveau, moment le plus courant de chaque montée"""
        z = sum(w for _, w in l)
        rolls, t, fin = collections.Counter(), collections.defaultdict(collections.Counter), collections.Counter()
        for x, w in l:
            for L, r in x["rolls"].items():
                rolls[L] += w / z * r
            for L, d in x["time"].items():
                t[L][d] += w
            for L, v in x["fin"].items():
                fin[L] += w / z * v
        return {"rolls": dict(rolls), "time": {L: c.most_common(1)[0][0] for L, c in t.items()}, "fin": dict(fin)}

    def calibrer(self):
        """Seul réglage : à quel point les joueurs trouvent mieux que le hasard (ils jouent ce qui leur vient)"""
        l = [(x, u, v) for x in self.g.values() if x["n"] >= 20000 and x["c"] for u, v in x["trois"].items() if v > .4]
        if len(l) < 15:
            return 1.15
        w = np.array([x["n"] ** .5 for x, *_ in l])
        vrai = (w * [v for *_, v in l]).sum() / w.sum()
        return min((abs((w * [chance(int(self.J.U[u]["cost"]), 9, self.boutiques(x), self.nb[int(self.J.U[u]["cost"])], k) for x, u, _ in l]).sum() / w.sum() - vrai), k)
                   for k in (1, 1.05, 1.1, 1.15, 1.2, 1.25, 1.3, 1.4))[1]

    @staticmethod
    def boutiques(x, fin="6-1"):
        """Shops vus à chaque niveau : un par manche, plus les relances"""
        t = {**{4: "2-1"}, **x["time"]}
        out, lv = {}, sorted(t)
        for a, L in enumerate(lv):
            r0, r1 = rang(t[L]), min(rang(t[lv[a + 1]]) if a + 1 < len(lv) else rang(fin), rang(fin))
            out[L] = max(0, r1 - r0) + x["rolls"].get(L, 0)
        return out

    @staticmethod
    def joue(x, c):
        """Ces parties suivent-elles vraiment ce genre de plan ? (relances avant le niveau 8, ou niveau 8 à temps)"""
        if c:
            return max((v for L, v in x["rolls"].items() if L <= 7), default=0) >= 10
        return bool(x["time"].get(8)) and rang(x["time"][8]) <= rang("4-5")

    def plan(self, style, groupes, cibles, strict=True):
        """Plan d'une compo : quand monter, où relancer et pour qui. groupes : [(groupe, poids)] de parties semblables.
        strict=False : le style vient d'un guide, on garde les moments de ses vraies parties si elles jouent bien ainsi"""
        c = int(style[-1]) if style.startswith("reroll") else 0
        l = [(self.g[k], w) for k, w in groupes if k in self.g and (self.g[k]["c"] == c or not strict and self.joue(self.g[k], c))]
        x, m = self._moyenne(l) if l else self.moy[style], self.moy[style]
        if not x["time"].get(8 if not c else 4 + c):
            x = m
        time = {L: x["time"].get(L) or m["time"].get(L) for L in range(5, 11)}
        ordre, r = {}, 0
        for L in range(5, 11):                 # les moments doivent se suivre
            if time[L] and rang(time[L]) > r:
                r = rang(time[L])
                ordre[L] = time[L]
        couts = sorted({int(self.J.U[u]["cost"]) for u in cibles})
        rolls = {L: v for L, v in x["rolls"].items() if v >= 3 and (L >= 8 if not c else True)}
        if c:
            ou = [L for L in rolls if L <= 7 and rolls[L] >= max(8, .3 * max((v for q, v in rolls.items() if q <= 7), default=0))]
            ou = sorted(ou) or [min(7, max(5, 4 + c))]
            # chaque coût se cherche à son niveau s'il en fait partie, sinon au niveau principal
            pour = collections.defaultdict(list)
            for u in cibles:
                pour[min((L for L in ou if L >= int(self.J.U[u]["cost"]) + 4), default=max(ou))].append(u)
            ou = [[L, round(rolls.get(L, 0)), pour[L]] for L in ou if pour[L]]
        else:
            ou = [[L, round(rolls.get(L, 0)), []] for L in (8, 9) if rolls.get(L, 0) >= 5] or [[8, round(m["rolls"].get(8, 15)), []]]
        return {"style": style, "time": {str(L): t for L, t in ordre.items()}, "rolls": {str(L): round(v, 1) for L, v in rolls.items()}, "ou": ou,
                "fin": {str(L): round(v, 2) for L, v in x["fin"].items() if L >= 6 and v >= .02}, "couts": couts}

    def exporter(self):
        """Plans types, pour les compos sur mesure et le Mémo"""
        return {"k": self.k, "nb": {str(c): n for c, n in sorted(self.nb.items())},
                "types": {s: {"time": {str(L): t for L, t in sorted(x["time"].items()) if L >= 5}, "rolls": {str(L): round(v, 1) for L, v in sorted(x["rolls"].items()) if v >= 3},
                              "fin": {str(L): round(v, 2) for L, v in sorted(x["fin"].items()) if L >= 6 and v >= .02}} for s, x in self.moy.items() if x}}


def controler(c, J):
    """Relit une compo prête à publier comme le ferait un joueur : tout ce qui ne se peut pas, en clair.
    Passe sur chaque compo à chaque mise à jour ; une compo fautive n'est pas publiée (voir forger.py)."""
    U, f, p = J.U, [], c["plan"]
    nom, cout = lambda u: U[u]["name"].split(" (")[0], lambda u: U[u]["cost"]
    et, ou = {u: t for u, t, _ in c["final"]}, {u: L for L, _, us in p["ou"] for u in us}
    trois, r = [u for u, t in et.items() if t == 3], int(p["style"][-1]) if p["style"].startswith("reroll") else 0
    if [nom(u) for u in trois if cout(u) > 3]:
        f.append("4 ou 5 PO en 3 étoiles : " + ", ".join(nom(u) for u in trois if cout(u) > 3))
    if r != max((cout(u) for u in trois), default=0):
        f.append(f"plan {p['style']} alors que les 3 étoiles coûtent {sorted(cout(u) for u in trois)}")
    if cout(c["main"]) <= 3 and et.get(c["main"]) != 3:
        f.append(f"{nom(c['main'])} porte la compo sans être 3 étoiles")
    if r and cout(c["main"]) > 3:
        f.append(f"reroll porté par {nom(c['main'])}, qu'on ne relance pas")
    for u in trois:
        L = ou.get(u)
        if L is None or not 4 + cout(u) <= L <= 7 and not (cout(u) == 1 and L == 5):
            f.append(f"{nom(u)} 3 étoiles ({cout(u)} PO) cherché au niveau {L}")
    if not r and any(L < 8 for L, *_ in p["ou"]):
        f.append("relances avant le niveau 8 sans rien à monter 3 étoiles")
    t = [rang(p["time"][str(L)]) for L in range(5, 11) if str(L) in p["time"]]
    if any(a >= b for a, b in zip(t, t[1:])):
        f.append(f"moments dans le désordre : {p['time']}")
    if not r and rang(p["time"].get("8", "9-1")) > rang("4-5"):
        f.append(f"niveau 8 trop tard pour un plan rapide : {p['time'].get('8')}")
    avant = None
    for L in range(4, 11):
        b = (c["prog"]["moi"].get(str(L)) or [None])[0]
        if not b:
            continue
        i, n = [J.ui[u] for u in b], collections.Counter(cout(u) for u in b)
        if len(set(b)) != L:
            f.append(f"niveau {L} : {len(set(b))} unités")
        if n[5] and L < 8 or n[4] > {4: 0, 5: 0, 6: 0, 7: 3}.get(L, 9) or n[3] > {4: 1, 5: 2, 6: 3}.get(L, 9):
            f.append(f"niveau {L} : trop d'unités chères {dict(n)}")
        for k, _, m in J.bloquees(i, L <= 6):
            if not avant or J.UL[k] not in avant:          # déjà débloquée au niveau d'avant : elle reste disponible
                f.append(f"niveau {L} : {nom(J.UL[k])} ne peut pas être débloqué")
        for u in b:
            if (U[u].get("unlockLvl") or 0) > L:
                f.append(f"niveau {L} : {nom(u)} se débloque au niveau {U[u]['unlockLvl']}")
        for g in J.doubles:
            if len({J.UL[x] for x in g} & set(b)) > 1:
                f.append(f"niveau {L} : deux fois {nom(J.UL[g[0]])}")
        q = c["por"].get(str(L), c["main"])
        if "Tank" in U[q]["role"] and "Tank" not in U[c["main"]]["role"]:
            f.append(f"niveau {L} : {nom(q)}, un tank, porte les objets de {nom(c['main'])}")
        if avant and len(set(avant) - set(b)) > 2:
            f.append(f"niveau {L} : {len(set(avant) - set(b))} unités sortent d'un coup")
        if [nom(u) for u in trois if L >= ou.get(u, 9) and u not in b]:
            f.append(f"niveau {L} : on relance pour une unité absente du plateau")
        avant = b
    return f
