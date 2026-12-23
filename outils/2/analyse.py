"""Boussole TFT 2 : analyses faites pendant la mise à jour des données.

Bibliothèque standard uniquement. Utilisé par mettre_a_jour.py :
  - lire_opgg      : deuxième avis sur la force des compos (OP.GG)
  - codes_equipe   : numéro de chaque champion dans le planificateur d'équipe du jeu
  - Emblemes       : ce que change chaque emblème dans chaque compo
  - Choix          : ce que jouent ceux qui ont vraiment eu ces emblèmes, et leur résultat
  - Plateaux       : ce que vaut chaque unité et chaque palier dans une même compo
  - Debuts         : ce que disent les vraies parties sur les niveaux 4 à 7
      .profils()   : quelles unités on voit en début de partie, par compo
      .force()     : ce que chaque unité et chaque trait apporte au taux de victoire en combat
      .ouvertures(): débuts de partie regroupés en familles, avec les compos où elles mènent
      .progression(): pour une famille, les plateaux à poser aux niveaux 4, 5 puis 6
"""
import json
import math
import re
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

LEVELS = (4, 5, 6, 7)


# --------------------------------------------------------------------- OP.GG

def lire_opgg(html):
    """Compos de la page publique d'OP.GG (données intégrées à la page)."""
    chunks = re.findall(r'self\.__next_f\.push\(\[1,"(.*?)"\]\)</script>', html, re.S)
    text = "".join(json.loads('"' + c + '"') for c in chunks)
    start = text.find('{"tables":')
    if start < 0:
        raise ValueError("structure de la page inconnue")
    root, _ = json.JSONDecoder().raw_decode(text[start:])
    champs = [c["key"] for c in root["tables"]["champions"]]
    out = []
    for d in root["value"]["comps"]:
        us = {champs[u["champion"]]: u for u in d["units"]}
        st = d["stats"]
        out.append({
            "name": d["name"], "avg": st["avgPlacement"], "top4": st["top4Rate"], "win": st["winRate"],
            "n": st["count"], "units": list(us), "code": d.get("teamCode") or "",
            "core": {k for k, u in us.items() if u.get("isCore")},
            "carry": {k for k, u in us.items() if u.get("role") == "carry"},
        })
    if not out:
        raise ValueError("aucune compo dans la page")
    return out


def ressemblance_opgg(comp, o):
    """0 à 1 : même compo ? Les porteurs d'objets comptent davantage."""
    F = {f[0]: 2.5 if f[0] == comp["main"] else 1.6 if len(f[2]) >= 2 else 1 for f in comp["final"]}
    G = {u: (1.6 if u in o["core"] else 1) + (.9 if u in o["carry"] else 0) for u in o["units"]}
    num = sum(min(F[u], G[u]) for u in F if u in G)
    den = sum(max(F.get(u, 0), G.get(u, 0)) for u in set(F) | set(G))
    return num / den if den else 0


# -------------------------------------------------------------- codes d'équipe

# Numéros du jeu (TeamPlannerCode), fixes pendant tout un set.
CODES = {
    "TFTSet19": {
        "DA_19_Ahri": 1001, "DA_Akali_TrueDamage19": 1002, "DA_AkaliKDA19": 1004, "DA_Alistar19": 1005,
        "DA_Alune19": 1006, "DA_Amumu19": 1007, "DA_Annie19": 1008, "DA_Aphelios19": 1009, "DA_Ashe19": 1010,
        "DA_Aurora19": 1011, "DA_Bard19": 1012, "DA_BaronNashor19": 1013, "DA_Braum19": 1014,
        "DA_Briar19": 1015, "DA_Camille19": 1016, "DA_Draven19": 1018, "DA_DrMundo19": 1019, "DA_Ekko19": 1020,
        "DA_Elise19": 1021, "DA_Evelynn19": 1022, "DA_Ezreal19": 1023, "DA_Galio19": 1024, "DA_Garen19": 1025,
        "DA_Gnar19": 1026, "DA_Gragas19": 1027, "DA_Gwen19": 1028, "DA_Illaoi19": 1029, "DA_Janna19": 1030,
        "DA_Jax19": 1031, "DA_Jhin19": 1032, "DA_Jinx19": 1033, "DA_Kaisa19": 1034, "DA_Karthus19": 1035,
        "DA_Katarina19": 1036, "DA_Kayle19": 1037, "DA_Kayn19": 1038, "DA_Kennen19": 1039, "DA_Kobuko19": 1040,
        "DA_KSante19": 1041, "DA_Leona19": 1042, "DA_Lillia19": 1043, "DA_Locke19": 1044, "DA_Lucian19": 1045,
        "DA_Lulu19": 1046, "DA_Lux19": 1047, "DA_Malzahar19": 1048, "DA_Mel19": 1049, "DA_MissFortune19": 1050,
        "DA_Neeko19": 1052, "DA_Nidalee19": 1053, "DA_Nunu19": 1054, "DA_Pyke19": 1056, "DA_Qiyana19": 1057,
        "DA_Rell19": 1058, "DA_RenataGlasc19": 1059, "DA_Renekton19": 1060, "DA_Samira19": 1061,
        "DA_Senna19": 1062, "DA_Seraphine19_Indie": 1063, "DA_Sett19": 1064, "DA_Shyvana19": 1065,
        "DA_Smeech19": 1066, "DA_Sona19": 1068, "DA_Swain19": 1069, "DA_Syndra19": 1070, "DA_Taliyah19": 1071,
        "DA_Taric19": 1072, "DA_Teemo19": 1073, "DA_Thresh19": 1074, "DA_Tibbers19": 1075,
        "DA_Tristana19": 1076, "DA_TwistedFate19": 1077, "DA_Varus19": 1078, "DA_Vayne19": 1079,
        "DA_Vi19": 1080, "DA_Viego19": 1081, "DA_Vladimir19": 1082, "DA_Wukong19": 1083, "DA_Xayah19": 1084,
        "DA_Yasuo19": 1085, "DA_Yone19": 1086, "DA_Yorick19": 1087, "DA_Yunara19": 1088, "DA_Yuumi19": 1089,
        "DA_Zac19": 1090, "DA_Zeri19": 1091, "DA_Ziggs19": 1092, "DA_Zoe19": 1093, "DA_Olaf19": 1095,
        "DA_Rakan19": 1096, "DA_Graves19": 1097, "DA_Nasus19": 1098, "DA_Mordekaiser19": 1099,
        "DA_LeeSin19": 1103,
    },
}


def codes_equipe(set_key, connus, opgg):
    """{unité: numéro}. Un set absent de la table se déduit des codes publiés par OP.GG :
    un champion présent dans plusieurs compos a forcément un numéro commun à tous leurs codes."""
    out = dict(connus or CODES.get(set_key) or {})
    poss = {}
    for o in opgg:
        m = re.fullmatch(r"02([0-9a-f]{30})" + re.escape(set_key), o["code"], re.I)
        nums = {int(m[1][i:i + 3], 16) for i in range(0, 30, 3)} - {0} if m else set()
        if len(nums) == len(o["units"]):
            for u in o["units"]:
                poss[u] = poss[u] & nums if u in poss else set(nums)
    surs, change = {}, True
    while change:
        change = False
        for u, v in poss.items():
            v -= {n for w, n in surs.items() if w != u}
            if len(v) == 1 and u not in surs:
                surs[u] = next(iter(v))
                change = True
    out.update(surs)
    vus = defaultdict(list)
    for u, n in out.items():
        vus[n].append(u)
    return {u: n for u, n in out.items() if len(vus[n]) == 1}     # un numéro en double est douteux


# ------------------------------------------------------------ débuts de partie

def resoudre(a, b):
    """Résout a·x = b (matrice symétrique définie positive), élimination de Gauss."""
    n = len(b)
    m = [row[:] + [b[i]] for i, row in enumerate(a)]
    for i in range(n):
        p = m[i][i]
        for j in range(i + 1, n):
            f = m[j][i] / p
            if f:
                ri, rj = m[i], m[j]
                for k in range(i, n + 1):
                    rj[k] -= f * ri[k]
    x = [0.0] * n
    for i in range(n - 1, -1, -1):
        x[i] = (m[i][n] - sum(m[i][k] * x[k] for k in range(i + 1, n))) / m[i][i]
    return x


class Debuts:
    def __init__(self, details, units, traits):
        self.U, self.T = units, traits
        self.rows = []      # (cid, niveau, frozenset, manches, place, victoires)
        cache = {}

        def racine(u):
            return re.sub(r"\d+.*$", "", u)

        def alias(u):       # unités évoluées en jeu (Séraphine étoile montante…) -> unité de base
            if u not in cache:
                c = [v for v in units if len(racine(v)) > 5 and u.startswith(racine(v))]
                cache[u] = u if u in units else c[0] if len(c) == 1 else None
            return cache[u]

        for cid, d in details.items():
            for L in LEVELS:
                for x in (d.get("early_options") or {}).get(str(L)) or []:
                    b = frozenset(v for v in (alias(u) for u in (x.get("unit_list") or "").split("&") if u) if v)
                    if len(b) >= 3 and x.get("count"):
                        self.rows.append((cid, L, b, x["count"], x.get("avg") or 4.5, x.get("win") or .5))

    # ---- profils : fréquence de chaque unité par compo
    def profils(self, levels):
        out = {}
        by = defaultdict(lambda: defaultdict(list))
        for r in self.rows:
            if r[1] in levels:
                by[r[0]][r[1]].append(r)
        for cid, per in by.items():
            p = defaultdict(float)
            for rows in per.values():
                w = [r[3] ** .75 for r in rows]
                tot = sum(w)
                for r, x in zip(rows, w):
                    for u in r[2]:
                        p[u] += x / tot / len(per)
            out[cid] = {u: round(v, 3) for u, v in p.items() if v >= .03}
        return out

    # ---- force d'un plateau : régression ridge du taux de victoire en combat
    def traits_de(self, board):
        n = defaultdict(int)
        for u in board:
            for t in self.U[u]["traits"]:
                n[t] += 1
        out = []
        for t, k in n.items():
            tr = self.T.get(t)
            if tr and not tr["unique"] and not tr["stars"]:
                p = sum(1 for b in tr["bps"] if k >= b)
                if p:
                    out.append(f"{t}|{p}")
        return out

    def plateaux(self, levels):
        agg = {}
        for cid, L, b, n, avg, win in self.rows:
            if L in levels:
                a = agg.setdefault(b, [0, 0.0, 0.0])
                a[0] += n
                a[1] += n * win
                a[2] += n * avg
        return agg

    def force(self, lam=.4, garder=None, levels=(4, 5)):
        agg = self.plateaux(levels)
        items = [(b, a[1] / a[0], min(a[0], 4000) ** .5) for b, a in agg.items() if garder is None or garder(b)]
        base = {}
        for size in sorted({min(6, max(4, len(b))) for b, _, _ in items}):
            xs = [(y, w) for b, y, w in items if min(6, max(4, len(b))) == size]
            base[size] = sum(y * w for y, w in xs) / sum(w for _, w in xs)
        seen = defaultdict(int)
        feats = []
        for b, y, w in items:
            f = list(b) + self.traits_de(b)
            feats.append(f)
            for k in f:
                seen[k] += 1
        keys = sorted(k for k, n in seen.items() if n >= 3)
        idx = {k: i for i, k in enumerate(keys)}
        n = len(keys)
        A = [[0.0] * n for _ in range(n)]
        B = [0.0] * n
        for (b, y, w), f in zip(items, feats):
            r = y - base[min(6, max(4, len(b)))]
            ii = [idx[k] for k in f if k in idx]
            for i in ii:
                B[i] += w * r
                for j in ii:
                    A[i][j] += w
        for i in range(n):
            A[i][i] += lam * 10
        x = resoudre(A, B)
        return {"base": {str(k): round(v, 4) for k, v in base.items()},
                "w": {k: round(x[i], 4) for k, i in idx.items() if abs(x[i]) >= .0005}}

    # ---- familles d'ouvertures : regroupement hiérarchique (lien moyen)
    def ouvertures(self, seuil=.42, part_min=.004):
        B = {}
        for cid, L, b, n, avg, win in self.rows:
            if L in (4, 5):
                m = n ** .75        # évite qu'une seule compo très jouée écrase tout
                e = B.setdefault(b, [0.0, 0.0, 0.0, defaultdict(lambda: [0, 0.0])])
                e[0] += m
                e[1] += m * win
                e[2] += m * avg
                e[3][cid][0] += n
                e[3][cid][1] += n * avg
        if not B:
            return []
        boards = sorted(B, key=lambda b: (-B[b][0], sorted(b)))
        total = sum(B[b][0] for b in boards)
        df = defaultdict(float)
        for b in boards:
            for u in b:
                df[u] += B[b][0] / total
        idf = {u: math.log(1 / (min(.97, df[u]) + .02)) for u in df}
        poids = {b: sum(idf[u] for u in b) for b in boards}

        def sim(a, b):
            i = sum(idf[u] for u in a & b)
            return i / (.5 * min(poids[a], poids[b]) + .5 * (poids[a] + poids[b] - i)) if i else 0

        # on regroupe les plateaux principaux, puis on rattache les plus rares
        head, acc = [], 0
        for b in boards:
            if acc > .97 * total and len(head) >= 40:
                break
            head.append(b)
            acc += B[b][0]
        head = head[:420]
        n = len(head)
        S = [[sim(a, b) if a is not b else -1 for b in head] for a in head]
        W = [B[b][0] for b in head]
        G = {i: [head[i]] for i in range(n)}
        best = {i: max(range(n), key=lambda j: S[i][j]) for i in range(n)}
        while len(G) > 1:
            i = max(G, key=lambda k: S[k][best[k]])
            j = best[i]
            if S[i][j] < seuil:
                break
            for k in G:
                if k not in (i, j):
                    S[i][k] = S[k][i] = (W[i] * S[i][k] + W[j] * S[j][k]) / (W[i] + W[j])
            W[i] += W[j]
            G[i] += G.pop(j)
            del best[j]
            for k in G:
                S[k][j] = -1
            for k in G:
                if k == i or best[k] in (i, j):
                    best[k] = max((q for q in G if q != k), key=lambda q: S[k][q], default=k)
                elif S[k][i] > S[k][best[k]]:
                    best[k] = i
            if len(G) == 1:
                break
        fams = [g[:] for g in G.values()]
        for b in boards[len(head):]:
            sc = [sum(B[x][0] * sim(b, x) for x in g) / sum(B[x][0] for x in g) for g in fams]
            k = max(range(len(fams)), key=lambda q: sc[q])
            if sc[k] >= seuil * .8:
                fams[k].append(b)

        out = []
        for g in fams:
            N = sum(B[b][0] for b in g)
            if N / total < part_min or len(g) < 2:
                continue
            pu, dest = defaultdict(float), defaultdict(lambda: [0, 0.0])
            for b in g:
                for u in b:
                    pu[u] += B[b][0] / N
                for cid, (k, s) in B[b][3].items():
                    dest[cid][0] += k
                    dest[cid][1] += s
            tot = sum(k for k, _ in dest.values())
            prog = self.progression({b: B[b] for b in g}, {cid: k / tot for cid, (k, _) in dest.items()})
            if not prog:
                continue
            pose = {u for x in prog for u in x[1]}
            out.append({
                "part": round(N / total, 4),
                "win": round(sum(B[b][1] for b in g) / N, 3),
                "avg": round(sum(B[b][2] for b in g) / N, 2),
                "n": tot,
                "units": [[u, round(v, 2)] for u, v in sorted(pu.items(), key=lambda x: (-x[1], x[0])) if v >= .1][:12],
                "dest": [[cid, round(k / tot, 3), round(s / k, 2), k] for cid, (k, s) in
                         sorted(dest.items(), key=lambda x: -x[1][0]) if k / tot >= .01],
                "prog": prog,
                "aussi": [u for u, v in sorted(pu.items(), key=lambda x: (-x[1], x[0])) if v >= .15 and u not in pose][:4],
            })
        out.sort(key=lambda f: -f["part"])
        self._nommer(out)
        return out

    # ---- 4 puis 5 puis 6 : trois vrais plateaux qui s'enchaînent
    def progression(self, fam, suites):
        """fam : plateaux (4-5) de la famille ; suites : part de chaque compo d'arrivée.

        On cherche l'enchaînement le plus joué et le plus solide où l'on ajoute une unité par
        niveau. Remplacer une unité reste possible, mais seulement si ça vaut vraiment le coup.
        Renvoie [[niveau, unités, combats gagnés, unités qui arrivent, unités qui partent], ...].
        """
        if not hasattr(self, "_n6"):
            self._n6, tot = defaultdict(lambda: [0, 0.0, {}]), defaultdict(float)
            for cid, L, b, n, avg, win in self.rows:
                if L == 6 and len(b) == 6:
                    tot[cid] += n
                    e = self._n6[b]
                    e[0] += n
                    e[1] += n * win
                    e[2][cid] = e[2].get(cid, 0) + n
            for e in self._n6.values():
                e[2] = {cid: n / tot[cid] for cid, n in e[2].items()}
            self._base = {}
            for L in (4, 5, 6):
                xs = [(r[3], r[5]) for r in self.rows if r[1] == L and len(r[2]) == L]
                self._base[L] = sum(n * w for n, w in xs) / max(1, sum(n for n, _ in xs))

        def candidats(L):
            """plateau -> (part, taux de combats gagnés ramené vers la moyenne s'il est peu joué)"""
            base, k = self._base[L], 400
            if L == 6:
                xs = {b: (sum(suites.get(c, 0) * p for c, p in e[2].items()), e[0], e[1]) for b, e in self._n6.items()}
            else:
                tot = sum(e[0] for b, e in fam.items() if len(b) == L) or 1
                n = {b: sum(x[0] for x in e[3].values()) for b, e in fam.items() if len(b) == L}
                xs = {b: (fam[b][0] / tot, n[b], n[b] * fam[b][1] / fam[b][0]) for b in n}
            return {b: (p, (w + k * base) / (n + k)) for b, (p, n, w) in xs.items() if p >= .002}

        C = {L: candidats(L) for L in (4, 5, 6)}
        val = {L: {b: .5 * math.log(p) + 8 * (w - self._base[L]) for b, (p, w) in C[L].items()} for L in C}
        best = None
        for perdu in (1, 2):                       # unités remplacées, au plus, à chaque niveau
            for b4, v4 in val[4].items():
                for b5, v5 in val[5].items():
                    s5 = len(b4 - b5)
                    if s5 > perdu:
                        continue
                    for b6, v6 in val[6].items():
                        s6 = len(b5 - b6)
                        if s6 > perdu:
                            continue
                        v = v4 + v5 + v6 - 1.4 * (s5 + s6)
                        if best is None or v > best[0]:
                            best = (v, b4, b5, b6)
            if best:
                break
        if not best:
            return []
        ordre = lambda b: sorted(b, key=lambda u: (self.U[u]["cost"], u))
        out, avant = [], []
        for L, b in zip((4, 5, 6), best[1:]):      # chacun garde sa place, les nouveaux se rangent au bout
            neufs = ordre(b - set(avant))
            pose = [u for u in avant if u in b] + neufs
            out.append([L, pose, round(C[L][b][1], 3), neufs if avant else [], ordre(set(avant) - b)])
            avant = pose
        return out

    def _nommer(self, fams):
        """Nom lisible : le ou les traits que l'ouverture active, plus son unité la plus typique."""
        freq = defaultdict(float)
        for f in fams:
            for u, p in f["units"]:
                freq[u] += p
        pris = set()
        for f in fams:
            noyau = [u for u, p in f["units"] if p >= .5] or [u for u, _ in f["units"][:4]]
            n = defaultdict(int)
            for u in noyau:
                for t in self.U[u]["traits"]:
                    if not self.T[t]["unique"]:
                        n[t] += 1
            ordre = lambda t: (-n[t], -len(self.T[t]["bps"]), t)
            actifs = sorted((t for t in n if self.T[t]["bps"] and n[t] >= max(2, self.T[t]["bps"][0])), key=ordre)
            # puis les traits sans palier (Fête à la piscine) ou presque actifs, à partir de 2 unités
            actifs += sorted((t for t in n if t not in actifs and n[t] >= 2), key=ordre)
            typ = sorted(noyau, key=lambda u: (-dict(f["units"])[u] ** 3 / (freq[u] + .3), u))
            f["key"] = typ[0]
            f["traits"] = actifs[:3]
            nom = " ".join([self.T[actifs[0]]["name"] if actifs else "Ouverture", self.U[typ[0]]["name"].split(" (")[0]])
            if nom in pris and len(typ) > 1:
                nom += " " + self.U[typ[1]]["name"].split(" (")[0]
            pris.add(nom)
            f["name"] = nom
            f["id"] = "-".join(sorted(u.replace("DA_", "").rstrip("0123456789") for u in noyau)).lower()

    # ---- plateaux bruts, pour montrer « ce que font les joueurs partis comme toi »
    def bruts(self, uidx, cidx, mini=40):
        agg = {}
        for cid, L, b, n, avg, win in self.rows:
            if cid in cidx:
                e = agg.setdefault((5 if L <= 5 else 7, b), [0, 0.0, {}])
                e[0] += n
                e[1] += n * win
                p = e[2].setdefault(cidx[cid], [0, 0.0])
                p[0] += n
                p[1] += n * avg
        out = []
        for (g, b), (n, w, d) in sorted(agg.items(), key=lambda x: (-x[1][0], sorted(x[0][1]))):
            if n >= mini:
                out.append([g, sorted(uidx[u] for u in b), round(w / n, 3),
                            [[c, k, round(s / k, 2)] for c, (k, s) in sorted(d.items(), key=lambda x: -x[1][0])]])
        return out


# ------------------------------------------------------------------ emblèmes

class Emblemes:
    """Ce que change un emblème dans chaque compo, mesuré sur les vraies parties.

    MetaTFT donne les plateaux finaux avec leurs paliers de traits. Un palier trop haut pour les
    unités posées trahit un emblème : on compare alors les MÊMES unités, au même niveau, avec et
    sans lui. L'écart de place moyenne est l'effet du palier gagné.

    Deux pièges évités :
      - comparer simplement « joueurs avec l'emblème » et « sans » : ceux qui survivent plus
        longtemps ont plus d'objets, l'effet serait gonflé (2 places au lieu d'une) ;
      - les unités qui fabriquent des emblèmes en combat (Smeech) et les traits qui en distribuent
        (5 Hyperpop) : là, l'emblème est la conséquence de la victoire. Leurs plateaux sont écartés.
    """
    ECART = 2.2                  # dispersion d'une place finale, pour doser la confiance

    def __init__(self, details, units, traits, items, generateurs=(), paliers=()):
        self.U, self.T, self.gen = units, traits, set(generateurs)
        self.donne = {t: min(k for u, k in paliers if u == t) for t, _ in paliers}
        self.D = details
        self.emb = {i: x["traits"][0] for i, x in items.items()
                    if x["kind"] == "emblem" and x["traits"] and x["traits"][0] in traits}
        self.inv = {t: i for i, t in self.emb.items()}
        self.rows = {cid: self._lire(d) for cid, d in details.items()}
        self.porte = {}          # part des joueurs qui portent l'emblème, par compo
        for cid, d in details.items():
            n = (d.get("overall") or {}).get("count") or 0
            for x in d.get("itemNames") or []:
                if x["itemNames"] in self.emb and n:
                    self.porte[cid, x["itemNames"]] = min(1, x["count"] / n)
        self.bp = {t: self._paliers(t) for t in set(self.emb.values())}
        self.effets = self._mesurer()
        self.table = self._table()

    def _lire(self, d):
        """[(niveau, unités, parties, place, {trait: niveau affiché})], sans les plateaux piégés"""
        out = []
        for L, rs in (d.get("options") or {}).items():
            for r in rs or []:
                us = [u for u in (r.get("units_list") or "").split("&") if u]
                if not us or not r.get("count") or any(u not in self.U for u in us) or self.gen & set(us):
                    continue
                tl = {}
                for x in (r.get("traits_list") or "").split("&"):
                    t, _, k = x.rpartition("_")
                    if t in self.inv and k.isdigit():
                        tl[t] = int(k)
                out.append((int(L), tuple(sorted(us)), r["count"], r["avg"], tl))
        return out

    def compte(self, us, t):
        return sum(t in self.U[u]["traits"] for u in us)

    # ---- unités nécessaires pour chaque niveau de trait affiché
    def _paliers(self, t):
        bps = self.T[t]["bps"]
        if self.T[t]["stars"]:
            return {i + 1: b for i, b in enumerate(bps)}
        if bps and len(set(bps[:-1])) == len(bps[:-1]):            # cas normal (le dernier peut être doublé)
            return {i + 1: b for i, b in enumerate(bps)}
        # paliers absents ou en double dans les données : on les retrouve d'après les plateaux
        vu, porteurs = defaultdict(lambda: defaultdict(int)), defaultdict(float)
        for cid, rows in self.rows.items():
            p = self.porte.get((cid, self.inv[t]), 0)
            for _, us, n, _, tl in rows:
                k = self.compte(us, t)
                if k:
                    vu[k][tl.get(t, 0)] += n
                    porteurs[k] += n * p
        out = {}
        for l in sorted({l for x in vu.values() for l in x if l}):
            part = {k: x[l] / sum(x.values()) for k, x in vu.items()}
            net = [k for k in sorted(part) if part[k] >= .6]
            if net:
                s = net[0]
                # personne n'y est avec un cran de moins, alors que l'emblème est porté ? c'est qu'il
                # comptait dans ce palier : le vrai seuil est un cran plus haut
                if not bps and s - 1 in vu and vu[s - 1][l] < .4 * porteurs[s - 1]:
                    s += 1
                out[l] = s
            else:                                                 # variante rare d'un palier (True Damage)
                rare = [k for k in sorted(part) if part[k] >= .01]
                if rare:
                    out[l] = rare[0]
        return out

    def seuils(self, t):
        return sorted(set(self.bp[t].values()))

    def rang(self, t, n):
        return sum(n >= b for b in self.seuils(t))

    # ---- mêmes unités, avec et sans le palier en plus
    def _mesurer(self):
        out = {}
        for cid, rows in self.rows.items():
            g = defaultdict(list)
            for L, us, n, avg, tl in rows:
                if any(tl.get(t, 0) >= k for t, k in self.donne.items()):
                    continue                          # ces emblèmes sont des récompenses de victoire
                plus = []
                for t, l in tl.items():
                    s = self.bp[t].get(l)
                    if s and not self.T[t]["stars"] and s > self.compte(us, t):
                        plus.append((t, s))
                g[L, us].append((n, avg, plus))
            for (L, us), xs in g.items():
                sans = [(n, a) for n, a, p in xs if not p]
                if not sans:
                    continue
                N = sum(n for n, _ in sans)
                A = sum(n * a for n, a in sans) / N
                for n, a, p in xs:
                    if len(p) == 1:
                        (t, s), = p
                        k = self.compte(us, t)
                        if s == k + 1:                            # exactement un emblème
                            w = n * N / (n + N)
                            e = out.setdefault((t, s), {}).setdefault(cid, [0.0, 0.0, 0])
                            e[0] += w
                            e[1] += w * (a - A)
                            e[2] += n
        return out

    def _style(self, t, s):
        """force affichée du palier (bronze, argent, or…) ; à défaut, son ordre"""
        for b, y in zip(self.T[t]["bps"], self.T[t]["sty"]):
            if b == s:
                return min(y, 4)
        i = self.seuils(t).index(s)
        return (1, 3, 4)[min(i, 2)]

    def _table(self, sauf=None):
        """(trait, palier) -> effet moyen, ramené vers la moyenne des paliers de même force"""
        brut, sty = {}, defaultdict(lambda: [0.0, 0.0])
        for (t, s), per in self.effets.items():
            w = sum(min(e[0], 1500) for c, e in per.items() if c != sauf)
            if w >= 25:
                brut[t, s] = (w, sum(min(e[0], 1500) * e[1] / e[0] for c, e in per.items() if c != sauf) / w)
                q = sty[self._style(t, s)]
                q[0] += min(w, 600)
                q[1] += min(w, 600) * brut[t, s][1]
        tot = [sum(q[i] for q in sty.values()) for i in (0, 1)]
        moy = tot[1] / tot[0] if tot[0] else -.3
        base = {y: (sty[y][1] + 300 * moy) / (sty[y][0] + 300) if y in sty else moy for y in range(0, 7)}
        k = (self.ECART / .25) ** 2
        out = {}
        for t in self.bp:
            for s in self.seuils(t):
                w, m = brut.get((t, s), (0, 0))
                b = base[self._style(t, s)]
                out[t, s] = (w * m + k * b) / (w + k)
        return out

    def effet(self, cid, t, s, table=None, propre=True):
        """effet du palier s du trait t dans cette compo : mesure locale + moyenne de toutes les compos"""
        m = (table or self.table)[t, s]
        e = self.effets.get((t, s), {}).get(cid) if propre else None
        if not e:
            return m
        k = (self.ECART / .15) ** 2
        return (e[1] + k * m) / (e[0] + k)

    # ---- plateaux de fin de partie d'une compo, sans l'effet des emblèmes
    def plateaux(self, cid, par_niveau=26):
        """[[niveau, part, écart de place avec la moyenne du niveau, unités]] ; les parts d'un niveau
        tiennent compte du niveau où les parties se finissent."""
        g = defaultdict(lambda: [0, 0.0, 0, 0.0])
        for L, us, n, avg, tl in self.rows.get(cid) or []:
            if L < 7:
                continue
            e = g[L, us]
            up = [(t, self.bp[t][l]) for t, l in tl.items()
                  if l in self.bp[t] and not self.T[t]["stars"] and self.bp[t][l] > self.compte(us, t)]
            if up:                                    # joué avec un emblème : on retire son effet
                e[2] += n
                e[3] += n * (avg - sum(self.effet(cid, t, s) for t, s in up))
            else:
                e[0] += n
                e[1] += n * avg
        fin = {int(x["level"]): x["count"] for x in self.D[cid].get("final_levels") or []}
        out = []
        for L in sorted({L for L, _ in g}):
            xs = [(us, a + c, (b if a >= 60 else b + d) / (a if a >= 60 else a + c)) for (l, us), (a, b, c, d) in g.items() if l == L]
            tot = sum(n for _, n, _ in xs)
            if tot < 150:
                continue
            m = sum(n * a for _, n, a in xs) / tot
            xs.sort(key=lambda x: (-x[1], x[0]))
            for us, n, a in xs[:par_niveau]:
                out.append([L, n / tot * fin.get(L, 0), n * (a - m) / (n + 300), us])
        z = sum(x[1] for x in out) or 1
        return [[L, p / z, d, us] for L, p, d, us in out]

    def part_active(self, cid):
        """part des plateaux où un emblème fait vraiment gagner un palier : sert à savoir ce que vaut
        la compo quand on ne l'a pas"""
        n, tot = defaultdict(int), 0
        for L, us, k, avg, tl in self.rows.get(cid) or []:
            tot += k
            for t, l in tl.items():
                if not self.T[t]["stars"] and self.bp[t].get(l, 0) > self.compte(us, t):
                    n[t] += k
        return {self.inv[t]: v / tot for t, v in n.items()} if tot else {}

    # ---- ce que lit la page
    ETOILES = .4          # traits comptés en étoiles (K/DA) : leur effet n'est pas mesurable sur des
                          # plateaux identiques, et les résultats réels le montrent bien plus faible

    def exporter(self, uidx):
        pal = {}
        for t in self.bp:
            k = self.ETOILES if self.T[t]["stars"] else 1
            pal[t] = [[s, round(self.table[t, s] * k, 3),
                       sum(e[2] for e in self.effets.get((t, s), {}).values())] for s in self.seuils(t)]
        return {"paliers": pal, "ecartes": sorted(self.gen),
                "plateaux": {cid: [[L, round(p, 4), round(d, 2), [uidx[u] for u in us]]
                                   for L, p, d, us in self.plateaux(cid, 20) if p >= .0005] for cid in self.D}}

    def pour_compo(self, cid, effet=None):
        """loc : effets propres à la compo ; act : part des plateaux où l'emblème sert ;
        port : porteurs habituels ; s3, s1 : unités jouées 3 étoiles ou 1 étoile ;
        mes : emblème -> [gain de place observé dans la compo, parties] (« effet » : emblème -> ce qu'il
        change pour une compo sans rapport), vide si des emblèmes y viennent d'une récompense ; dons : la
        compo vit de ces récompenses"""
        d = self.D.get(cid)
        if not d:
            return {}
        loc = {f"{t}|{s}": [round(self.effet(cid, t, s), 3), per[cid][2]]
               for (t, s), per in self.effets.items() if cid in per and per[cid][0] >= 40}
        port = {}
        for x in d.get("itemNames") or []:
            i = x["itemNames"]
            if i in self.emb:
                us = [(u["units"], u["count"] * math.exp(-.6 * (u.get("place_change") or 0))) for u in x.get("units") or []
                      if u["units"] in self.U and u["units"] not in self.gen and u["count"] >= 20
                      and self.emb[i] not in self.U[u["units"]]["traits"]]
                if us:
                    port[i] = [u for u, _ in sorted(us, key=lambda y: (-y[1], y[0]))][:4]
        s3, s1 = [], []
        for u in d.get("unit_stats") or []:
            if u["unit"] in self.U and (u.get("pcnt") or 0) >= .03:
                ts = u.get("tiers") or []
                if sum(t["pcnt"] for t in ts if t["tier"] >= 3) >= .5:
                    s3.append(u["unit"])
                elif sum(t["pcnt"] for t in ts if t["tier"] >= 2) < .5:
                    s1.append(u["unit"])
        rows = [(r.get("units_list") or "", r.get("traits_list") or "", r.get("count") or 0)
                for rs in (d.get("options") or {}).values() for r in rs or []]
        piege = sum(n for us, ts, n in rows if self.gen & set(us.split("&"))
                    or any(int(z.rpartition("_")[2] or 0) >= self.donne[z.rpartition("_")[0]]
                           for z in ts.split("&") if z.rpartition("_")[0] in self.donne))
        mes, moy = {}, (d.get("overall") or {}).get("avg")
        if effet and moy and piege <= .1 * sum(n for *_, n in rows):
            for x in d.get("itemNames") or []:
                i = x["itemNames"]
                if i in effet and x["count"] >= 60:
                    mes[i] = [round(x["avg"] - moy - effet[i], 2), x["count"]]
        dons = sum(n for _, ts, n in rows if any(int(z.rpartition("_")[2] or 0) >= self.donne[z.rpartition("_")[0]]
                                                 for z in ts.split("&") if z.rpartition("_")[0] in self.donne))
        return {"mes": mes, "dons": dons > .4 * sum(n for *_, n in rows),
                "loc": loc, "act": {i: round(v, 3) for i, v in self.part_active(cid).items() if v >= .03},
                "port": port, "s3": sorted(s3), "s1": sorted(s1)}


# ------------------------------------------------- choix des joueurs avec leurs emblèmes

def _moy(p):
    n = sum(p)
    return n, (sum(x * (i + 1) for i, x in enumerate(p)) / n if n else 0.0)


def _mediane(xs):
    """médiane pondérée de [(valeur, poids)]"""
    xs, s = sorted(xs), 0
    t = sum(w for _, w in xs) / 2
    for v, w in xs:
        s += w
        if s >= t:
            return v
    return 0.0


def traits_a_recompenses(traits):
    """[(trait, nombre de paliers)] pour les traits dont la description parle de récompenses"""
    return [(t, len(x["bps"]) if len(set(x["bps"])) == len(x["bps"]) else 1) for t, x in sorted(traits.items())
            if not x["unique"] and "récompense" in "".join(str(s[1]) for s in x.get("desc") or [] if len(s) > 1).lower()]


class Choix:
    """Ce que jouent, et avec quel résultat, ceux qui ont vraiment eu ces emblèmes.

    L'explorateur de MetaTFT filtre les parties par objet porté. Pour chaque emblème, chaque paire
    et chaque double, on lit qui porte trois objets et sa place moyenne. On compare avec la place
    habituelle de ce porteur, puis on retire ce que l'emblème change pour les compos sans rapport :
    il reste le gain propre au couple porteur + emblèmes (négatif = mieux classé).

    Les parties où l'emblème est une récompense de victoire sont exclues : unités qui en fabriquent
    (Smeech) et paliers de traits qui en distribuent (5 Hyperpop), repérés automatiquement.
    """
    def __init__(self, demander, emblemes, units, traits, items, porteurs, fabrique=(), fils=3):
        self.q, self.E, self.U, self.T = demander, emblemes, units, traits
        self.emb = sorted(emblemes.emb)
        self.porteurs = set(porteurs)
        self.fils = fils
        self.filtre = "".join(f"&unit_unique=!{u}-1" for u in sorted(fabrique))
        self.fabrique = self._recompenses(items)
        for t, k in self.fabrique:
            self.filtre += f"&trait=!{t}_{k}"
        self.base, tout = self._porteurs("")
        self.N = _moy(self.q("total", self.filtre)[0]["placement_count"])[0]
        if self.N < 100000:
            raise ValueError("trop peu de parties dans l'explorateur")
        self.total = tout
        self.vus = self._tout()
        self.avec = self._equipes()

    def _recompenses(self, items):
        """paliers de traits où des emblèmes sans rapport vont de pair avec de très bonnes places"""
        out = []
        for t, nb in traits_a_recompenses(self.T):
            for k in range(2, nb + 1):
                f = f"{self.filtre}&trait={t}_{k}"
                n, a = _moy(self.q("total", f)[0]["placement_count"])
                if n < 20000:
                    continue
                louches = 0
                for r in self.q("items_unique", f):
                    i, _, c = (r.get("items_unique") or "").rpartition("-")
                    if c == "1" and i in self.E.emb and self.E.emb[i] != t:
                        m, b = _moy(r["placement_count"])
                        louches += m >= .01 * n and b - a <= -1
                if louches >= 3:
                    return out + [(t, j) for j in range(2, nb + 1)]
        return out

    def _porteurs(self, f):
        """{unité: (parties, place)} à trois objets, et nombre d'unités jouées quel que soit l'équipement"""
        c, tout = {}, 0
        for r in self.q("unit_tier_numitems_unique", self.filtre + f):
            u, _, z = (r.get("unit_tier_numitems_unique") or "").rpartition("-")
            if u not in self.U or not z.startswith("1_"):
                continue
            p = r["placement_count"]
            n, a = _moy(p)
            tout += n
            if z.endswith("_3"):
                e = c.setdefault(u, [0, 0.0])
                e[0] += n
                e[1] += n * a
        return {u: (n, s / n) for u, (n, s) in c.items() if n}, tout

    def _mesure(self, cle):
        r, tout = self._porteurs("".join(f"&item_unique={i}-{k}" for i, k in cle))
        n0 = self.N * tout / self.total      # nombre de parties avec ces emblèmes
        if n0 < 20:
            return None
        x, seul = {}, []
        for u, (n, a) in r.items():
            if u not in self.base:
                continue
            nb, ab = self.base[u]
            attrait = (n / n0) / (nb / self.N)          # fois plus joué que d'habitude
            x[u] = [n, a - ab, a]
            if n >= 40 and attrait < 1.3 and nb >= .003 * self.N:
                seul.append((a - ab, min(n, 400) ** .5))
        if len(seul) < 5:
            return None
        m = _mediane(seul)
        for v in x.values():
            v[1] -= m
        return n0, x, m

    def _tout(self):
        cles = [((i, 1),) for i in self.emb] + [((i, 2),) for i in self.emb]
        cles += [((a, 1), (b, 1)) for k, a in enumerate(self.emb) for b in self.emb[k + 1:]]
        with ThreadPoolExecutor(self.fils) as ex:
            vus = {c: r for c, r in zip(cles, ex.map(self._mesure, cles)) if r}
        # certains porteurs (Sona, Zeri…) finissent mieux avec n'importe quel emblème : ce bonus-là ne dit
        # rien de l'emblème, on le mesure sur les emblèmes que leurs joueurs ne recherchent pas, et on le retire
        for groupe in ([c for c in vus if len(c) == 1 and c[0][1] == 1], [c for c in vus if len(c) == 2 or c[0][1] == 2]):
            sans = {}
            for c in groupe:
                n0, x, _ = vus[c]
                for u, (n, v, _) in x.items():
                    if n >= 60 and n / n0 / (self.base[u][0] / self.N) < 1.2:
                        sans.setdefault(u, []).append((v, min(n, 400) ** .5))
            biais = {u: _mediane(l) * len(l) / (len(l) + 5) for u, l in sans.items()}
            for c in groupe:
                for u, e in vus[c][1].items():
                    e[1] -= biais.get(u, 0)
        return vus

    def _equipes(self, porteurs=7, mini=500):
        """autour de qui, et avec qui : pour chaque emblème et ses porteurs les plus attirants, la part des
        plateaux de niveau 8 et 9 où l'on voit chaque unité. Et à quel palier du trait : le gain du carry
        n'est réel que si la compo atteint ce palier (Kayle et l'emblème Pentakill : 7 Pentakill, pas 5)."""
        js = []
        for i in self.emb:
            n0, x, _ = self.vus.get(((i, 1),), (0, {}, 0))
            l = [(n * math.log(max(1.05, n / n0 / (self.base[u][0] / self.N))), u) for u, (n, *_) in x.items()
                 if u in self.porteurs and n >= mini]
            js += [(i, u) for _, u in sorted(l, reverse=True)[:porteurs]]

        def lire(j):
            f = f"{self.filtre}&item_unique={j[0]}-1&unit_tier_numitems_unique={j[1]}-1_.*_3&level=8,9"
            c = {}
            for r in self.q("units_unique", f):
                u, _, k = (r.get("units_unique") or "").rpartition("-")
                if k == "1" and u in self.U:
                    c[u] = _moy(r["placement_count"])
            n, moy = c.get(j[1], (0, 0))
            if n < 200:
                return None
            t, pal = self.E.emb[j[0]], []
            bps = sorted(set(self.T[t]["bps"]))
            for r in self.q("traits", f):
                x, _, k = (r.get("traits") or "").rpartition("_")
                if x == t and k.isdigit() and 1 <= int(k) <= len(bps):
                    pal.append((bps[int(k) - 1], *_moy(r["placement_count"])))
            reste = n - sum(p[1] for p in pal)       # parties où le trait n'est pas actif
            if reste >= 30:
                pal.append((0, reste, (n * moy - sum(p[1] * p[2] for p in pal)) / reste))
            return {u: v[0] / n for u, v in c.items() if v[0] >= .06 * n and u != j[1]}, sorted(pal)
        with ThreadPoolExecutor(self.fils) as ex:
            return {j: x for j, x in zip(js, ex.map(lire, js)) if x}

    # ---- gain retenu : mesure dosée selon le nombre de parties, réglée sur 8 millions d'autres parties
    #      (Or et Argent) : corrélation 0,88 pour un emblème, 0,79 pour une paire
    def seul(self, u, i):
        n, v = (self.vus.get(((i, 1),), (0, {}, 0))[1].get(u) or (0, 0.0))[:2]
        return v * n / (n + 80)

    def gain(self, u, cle):
        if len(cle) == 1 and cle[0][1] == 1:
            return .8 * self.seul(u, cle[0][0])
        prevu = 1.1 * self.seul(u, cle[0][0]) if len(cle) == 1 else .54 * sum(self.seul(u, i) for i, _ in cle) - .03
        n, v = (self.vus.get(cle, (0, {}, 0))[1].get(u) or (0, 0.0))[:2]
        return .85 * (n * v + 200 * prevu) / (n + 200)

    def exporter(self, uidx):
        """avec : emblème -> porteur -> unité, % des plateaux, … ; pal : emblème -> porteur -> palier du trait,
        parties, place, … ; base : porteur -> [parties, place] ;
        vus : « i », « i,i » ou « i,j » -> [parties, effet pour les compos sans rapport, porteur, gain, parties,
        place, porteur, …] ; gains et places en centièmes"""
        num = {i: k for k, i in enumerate(self.emb)}
        vus = {}
        for cle, (n0, x, m) in self.vus.items():
            nom = ",".join(str(num[i]) for i, k in cle for _ in range(k))
            l = []
            for u, (n, _, a) in x.items():
                if u in self.porteurs and n >= 25:
                    l.append([uidx[u], round(100 * self.gain(u, cle)), n, round(100 * a)])
            vus[nom] = [round(n0), round(100 * m)] + [v for z in sorted(l, key=lambda z: (-z[2], z[0])) for v in z]
        avec, pal = {}, {}
        for (i, u), (x, p) in self.avec.items():
            pal.setdefault(str(num[i]), {})[str(uidx[u])] = [v for s, n, a in p for v in (s, n, round(100 * a))]
            avec.setdefault(str(num[i]), {})[str(uidx[u])] = [v for a, p in sorted(x.items(), key=lambda z: (-z[1], z[0]))[:24]
                                                             for v in (uidx[a], round(100 * p))]
        return {"emb": self.emb, "n": self.N, "avec": avec, "pal": pal, "vus": vus, "fabrique": [list(x) for x in self.fabrique],
                "base": {str(uidx[u]): [n, round(100 * a)] for u, (n, a) in sorted(self.base.items())
                         if u in self.porteurs}}


class Plateaux:
    """Valeur de chaque unité et de chaque palier de trait à l'intérieur d'une même compo.

    On compare entre eux les plateaux réels d'un même groupe (même compo ou même emblème, même
    niveau) : place = unités + paliers + paliers pesés par les objets des membres du trait. Sert à
    savoir qui sortir et qui faire entrer quand un emblème libère une place. Testé sur les plateaux
    de 45 porteurs jamais utilisés pour l'ajustement : corrélation 0,75 à 0,83.
    """
    def __init__(self, details, embl, demander=None, filtre="", interdits=(), fils=3):
        self.E, self.U, self.T = embl, embl.U, embl.T
        self.interdits = {t: min(k for u, k in interdits if u == t) for t, _ in interdits}
        self.etoiles, self.trois = self._profil(details)
        self.groupes, self.pool = [], []
        for cid, d in details.items():
            w = {x["unit"]: sum(z["pcnt"] for z in x.get("num_items") or [] if z["num_items"] == 3)
                 for x in d.get("unit_stats") or [] if x["count"] >= 50}
            for L in ("8", "9"):
                self._groupe([(r.get("units_list") or "", r.get("traits_list") or "", r.get("count") or 0, r.get("avg"), None)
                              for r in (d.get("options") or {}).get(L) or []], w)
        if demander:
            emb = sorted(embl.emb)
            js = [(i, s) for i in emb for s in (8, 9)]
            lire = lambda j: demander("exact_units_traits2", f"{filtre}&item_unique={j[0]}-1&num_unit_slots={j[1]}")
            with ThreadPoolExecutor(fils) as ex:
                for (i, s), rows in zip(js, ex.map(lire, js)):
                    l = []
                    for r in rows:
                        us, _, ts = r["units_traits"].partition("|")
                        n, a = _moy(r["placement_count"])
                        k = us.count("&") + 1
                        if k == s:
                            l.append((us, ts, n, a, [r.get(f"avg_unit_{j + 1}_tier") or 0 for j in range(k)]))
                    self._groupe(l, self.trois)
                    vu = {}
                    for us, ts, n, a, _ in l:
                        if self._propre(us.split("&"), self._paliers(ts)):
                            vu[us] = vu.get(us, 0) + n
                    self.pool += [us.split("&") for us, _ in sorted(vu.items(), key=lambda x: (-x[1], x[0]))[:30]]
        self.poids = self._ajuster()

    def _profil(self, details):
        n, e, t = defaultdict(float), defaultdict(float), defaultdict(float)
        for d in details.values():
            for x in d.get("unit_stats") or []:
                if x["unit"] in self.U:
                    n[x["unit"]] += x["count"]
                    e[x["unit"]] += sum(z["tier"] * z["count"] for z in x.get("tiers") or [])
                    t[x["unit"]] += sum(z["count"] for z in x.get("num_items") or [] if z["num_items"] == 3)
        return {u: e[u] / n[u] for u in n if n[u]}, {u: t[u] / n[u] for u in n if n[u]}

    def _paliers(self, ts):
        out = {}
        for z in ts.split("&"):
            t, _, k = z.rpartition("_")
            if t in self.T and not self.T[t]["unique"] and k.isdigit():
                out[t] = int(k)
        return out

    def _propre(self, us, tl):
        return (all(u in self.U and u not in self.E.gen for u in us)
                and all(tl.get(t, 0) < k for t, k in self.interdits.items()))

    def traits(self, us, tl, w):
        f = {}
        for t, l in tl.items():
            q = min(1.0, sum(w.get(u, 0) for u in us if t in self.U[u]["traits"]))
            for j in range(1, l + 1):
                f["t", t, j] = 1.0
                if q > .1:
                    f["s", t, j] = q
        return f

    def _groupe(self, rows, w):
        g = []
        for us, ts, n, a, et in rows:
            us, tl = us.split("&"), self._paliers(ts)
            if not n or a is None or not self._propre(us, tl):
                continue
            f = self.traits(us, tl, w)
            for u in us:
                f["u", u] = 1.0
            if et:
                d = [x - self.etoiles.get(u, 2) for x, u in zip(et, us)]
                f["e", 0] = sum(d)
                f["e", 1] = sum(x * self.trois.get(u, 0) for x, u in zip(d, us))
            n = min(n, 3000)
            g.append((f, a, 5 * n / (n + 60)))
        if len(g) > 1:
            self.groupes.append(g)

    def _ajuster(self):
        ix = {}
        for g in self.groupes:
            for f, _, _ in g:
                for k in f:
                    ix.setdefault(k, len(ix))
        p = len(ix)
        G, b = [[0.0] * p for _ in range(p)], [0.0] * p
        for g in self.groupes:                 # écarts à la moyenne du groupe, sans développer les zéros
            W, A, S = 0.0, 0.0, defaultdict(float)
            for f, a, w in g:
                l = [(ix[k], v) for k, v in f.items()]
                W += w
                A += w * a
                for i, v in l:
                    x, row = w * v, G[i]
                    S[i] += x
                    b[i] += x * a
                    for j, z in l:
                        row[j] += x * z
            l = list(S.items())
            for i, x in l:
                b[i] -= x * A / W
                x, row = x / W, G[i]
                for j, z in l:
                    row[j] -= x * z
        for k, i in ix.items():
            G[i][i] += 60 if k[0] == "s" else 1 if k[0] == "e" else 30
        x = resoudre(G, b)
        return {k: x[i] for k, i in ix.items()}

    def exporter(self, uidx):
        """u : unité -> place ; t : trait -> [unités nécessaires, effet cumulé pour l'équipe, effet cumulé
        si ses membres portent les objets] ; w : part des parties à trois objets ; e : étoiles moyennes"""
        tr = {}
        for t in sorted({k[1] for k in self.poids if k[0] == "t"}):
            bp = self.E.bp.get(t) or {i + 1: b for i, b in enumerate(self.T[t]["bps"])}
            cumul = lambda c, l: round(sum(self.poids.get((c, t, j), 0) for j in range(1, l + 1)), 3)
            vu, bas = set(), 0
            for l, b in sorted(bp.items()):            # un même seuil peut avoir deux variantes : la plus courante
                if b not in vu and b > bas:
                    vu.add(b)
                    bas = b
                    tr.setdefault(t, []).append([b, cumul("t", l), cumul("s", l)])
        return {"u": {u: round(v, 3) for (c, u, *_), v in sorted(self.poids.items(), key=str) if c == "u"}, "t": tr,
                "w": {u: round(v, 2) for u, v in sorted(self.trois.items()) if v >= .05},
                "e": {u: round(v, 1) for u, v in sorted(self.etoiles.items())},
                "pool": sorted({tuple(sorted(uidx[u] for u in us)) for us in self.pool})}
