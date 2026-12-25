#!/usr/bin/env python3
"""Boussole TFT 2 : met à jour les données et les images.

Croise trois sources publiques, puis écrit data/data.js et télécharge les images
manquantes dans img/ :
  - MetaTFT    : stats des compos, plateaux réellement joués niveau par niveau,
                 victoires en combat, objets, contestation, textes du jeu en français
  - TFTAcademy : tiers des experts, guides, augments notés par moment (2-1, 3-2, 4-2)
  - OP.GG      : deuxième avis sur les places moyennes (compte aussi les compos ratées)
Les analyses (ouvertures, force des plateaux) sont dans analyse.py.
Aucune dépendance : Python 3.8+ suffit.

Lancement : bouton « Mettre à jour » de la page (ouverte avec « Lancer Boussole 2.bat »),
double-clic sur « Mettre a jour les donnees.bat », ou
    python mettre_a_jour.py
"""
import json
import os
import re
import sys
import time
import urllib.error
import types
import urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.dont_write_bytecode = True     # pas de dossier __pycache__ dans l'outil
import analyse  # noqa: E402
import economie  # noqa: E402
import ordre  # noqa: E402

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(ROOT, "data")
IMG_DIR = os.path.join(ROOT, "img")

UA = "tft-comps-updater/1.0"
MT_API = "https://api-hc.metatft.com"
MT_DATA = "https://data.metatft.com"
MT_CDN = "https://cdn.metatft.com"
TA = "https://tftacademy.com"
TA_ASSETS = "https://assets.tftacademy.com"
OPGG = "https://op.gg/tft/meta-trends/comps"
CDRAGON = ("https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/"
           "tftchampions-teamplanner.json")

# Paliers de rang proposés dans la page (filtre MetaTFT).
RANKS = {
    "tous": None,
    "platine": "CHALLENGER,DIAMOND,EMERALD,GRANDMASTER,MASTER,PLATINUM",
    "diamant": "CHALLENGER,DIAMOND,GRANDMASTER,MASTER",
    "master": "CHALLENGER,GRANDMASTER,MASTER",
}
DAYS = 3                 # fenêtre des stats MetaTFT (jours)
MIN_PICK_MT_ONLY = 0.5   # % de boards mini pour garder une compo MetaTFT sans guide
MATCH_MIN = 0.4          # similarité mini entre un guide TFTAcademy et une compo MetaTFT
OPGG_MIN = 0.6           # similarité mini pour utiliser l'avis d'OP.GG sur une compo

STYLE_KEYS = {
    "1-Cost Reroll": "reroll1", "2-Cost Reroll": "reroll2", "3-Cost Reroll": "reroll3",
    "4-Cost Fast 8": "fast8", "Fast 8": "fast8", "Fast 9": "fast9",
}
TREND = {2: 1, 3: -1}    # sticker TFTAcademy : 2 = en hausse, 3 = en baisse


def log(msg):
    print(msg, flush=True)


def write_js(name, prefix, obj):
    """Écrit data/<name> d'un coup (fichier temporaire puis remplacement) :
    une page rechargée pendant la mise à jour ne lit jamais un fichier à moitié écrit."""
    dest = os.path.join(DATA_DIR, name)
    tmp = dest + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(prefix)
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")
    os.replace(tmp, dest)


def get(url, origin=None, accept=None, tries=3, timeout=40):
    headers = {"User-Agent": UA}
    if accept:
        headers["Accept"] = accept
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            last = e
            if e.code == 404:
                break
        except Exception as e:  # réseau, timeout…
            last = e
        time.sleep(1.5 * (i + 1))
    raise RuntimeError(f"{url} : {last}")


def get_json(url, origin=None):
    return json.loads(get(url, origin=origin).decode("utf-8"))


def mt(path):
    return get_json(MT_API + path, origin="https://www.metatft.com")


def explorateur(quoi, filtres="", rang="platine"):
    """Explorateur public de MetaTFT : statistiques des parties qui respectent des filtres (objet porté, unité…)"""
    return get_json(f"{MT_API}/tft-explorer-api/{quoi}?formatnoarray=true&compact=true&queue=1100&patch=current"
                    f"&days={DAYS}&rank={RANKS[rang]}&permit_filter_adjustment=true{filtres}")["data"]


def donnees_precedentes(set_key):
    """data/data.js de la dernière mise à jour, s'il date du même set"""
    try:
        with open(os.path.join(DATA_DIR, "data.js"), encoding="utf-8") as f:
            s = f.read()
        d = json.loads(s[s.index("{"):s.rindex("}") + 1])
        return d if d["meta"].get("set") == set_key else {}
    except Exception:
        return {}


# ---------------------------------------------------------------- descriptions

TAG_RE = re.compile(r"<(/?)([A-Za-z]*)([^>]*?)(/?)>")
ATTR_RE = re.compile(r'(\w+)="([^"]*)"')


def fmt_num(v, pct=False):
    if v is None:
        return "?"
    if pct == "minus1":          # ex. 1,25 -> +25 %
        v, pct = v - 1, True
    if pct:
        v = v * 100
    if abs(v - round(v)) < 0.01:
        s = str(int(round(v)))
    elif abs(v) >= 10:
        s = f"{v:.1f}".rstrip("0").rstrip(".")
    else:
        s = f"{v:.2f}".rstrip("0").rstrip(".")
    s = s.replace(".", ",")
    return s + ("%" if pct else "")


def curve_at(pairs, x):
    """Courbe Riot [[x, valeur], …] : interpolation linéaire entre les points connus."""
    pairs = sorted(pairs or [], key=lambda p: p[0])
    if not pairs:
        return None
    if x <= pairs[0][0]:
        return pairs[0][1]
    for (x0, y0), (x1, y1) in zip(pairs, pairs[1:]):
        if x0 <= x <= x1:
            return y0 if x1 == x0 else y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return pairs[-1][1]


def star_values(pairs, n=3):
    """[[étoile, valeur], …] -> valeurs pour 1★..n★."""
    return [curve_at(pairs, s) for s in range(1, n + 1)]


def join_stars(vals, pct=False):
    vals = [fmt_num(v, pct) for v in vals]
    return vals[0] if len(set(vals)) == 1 else "/".join(vals)


def parse_desc(text, curve=None, attrs=None):
    """Transforme une description Riot en segments sûrs pour la page.

    Segments : ["t", texte] · ["b", gras] · ["k", mot-clé] · ["r", règle]
               ["v", valeurs, échelle] · ["n"] (retour à la ligne)
    """
    curve = curve or {}
    attrs = attrs or {}
    segs = []
    mode = "t"
    pos = 0
    text = (text or "").replace("\r\n", "\n")

    def add_text(s):
        parts = s.split("\n")
        for i, p in enumerate(parts):
            if i:
                segs.append(["n"])
            if p:
                segs.append([mode, p])

    for m in TAG_RE.finditer(text):
        add_text(text[pos:m.start()])
        pos = m.end()
        closing, name, rest, selfclose = m.group(1), m.group(2), m.group(3), m.group(4)
        a = dict(ATTR_RE.findall(rest))
        if closing:
            mode = "t"
        elif name == "bright":
            mode = "b"
        elif name in ("keyword", "TFTKeyword", "magicDamage", "physicalDamage", "trueDamage", "scaleHealth"):
            mode = "k"
        elif name == "Rules":
            mode = "r"
        elif name == "br":
            segs.append(["n"])
        elif name == "TFTCurveTable":
            row = a.get("row")
            fm = a.get("format")
            pct = "minus1" if fm == "minus1" else fm in ("percent", "p")
            vals = curve.get(row)
            if vals is None:
                continue
            col = a.get("column")
            if col is not None:  # tables de traits : [[palier, valeur], …]
                segs.append(["v", fmt_num(curve_at(vals, int(col)), pct), ""])
            else:
                segs.append(["v", join_stars(star_values(vals), pct), ""])
        elif name == "TFTAttribute":
            vals = attrs.get(a.get("attributeID"))
            if not vals:
                continue
            icon = (a.get("icon") or "").lower()
            scale = "AP" if "ap" in icon else "AD" if "ad" in icon else ""
            segs.append(["v", join_stars(vals[:3], a.get("format") == "percent"), scale])
        # autres balises (img, style…) ignorées
    add_text(text[pos:])
    # fusionne les textes consécutifs du même type
    out = []
    for s in segs:
        if out and s[0] in ("t", "b", "k", "r") and out[-1][0] == s[0]:
            out[-1][1] += s[1]
        else:
            out.append(s)
    while out and out[-1][0] == "n":
        out.pop()
    # restes de formules non résolues (« =  + ») en fin de ligne
    if out and out[-1][0] == "t":
        out[-1][1] = re.sub(r"[\s=+*/.]+$", "", out[-1][1])
        if not out[-1][1]:
            out.pop()
    return out


# -------------------------------------------------------------------- données

def plan_compo(eco, c, units, d):
    """Plan d'une compo, avec le style du guide s'il y en a un, sinon celui que montrent les vraies parties"""
    cout = lambda u: int(units[u]["cost"])
    g, style = eco.g.get(c["cid"]), c["style"]
    if style == "std":
        style = f"reroll{g['c']}" if g and g["c"] else "fast9" if g and g["haut"] >= .62 else "fast8"
    fin = [f for f in c["final"] if f[0] in units]
    porte = {f[0]: len(f[2]) for f in fin}
    tri = lambda l: sorted(l, key=lambda u: (u != c["main"], -porte[u], -cout(u)))
    # part des vraies parties qui arrivent aux étoiles visées, quand l'unité est là
    part, n = {}, int((d.get("overall") or {}).get("count") or 0)
    for x in d.get("unit_stats") or []:
        t = {a["tier"]: a.get("pcnt") or 0 for a in x.get("tiers") or []}
        z = sum(t.values())
        if z > .5:
            part[x["unit"]] = {k: sum(v for j, v in t.items() if j >= k) / z for k in (2, 3)}
    cibles = []
    if style.startswith("reroll"):
        for f in fin:                      # 3 étoiles dans le guide, mais presque personne n'y arrive : on ne le promet pas
            if f[1] >= 3 and f[0] != c["main"] and n > 1000 and c["j"] >= .6 and part.get(f[0], {}).get(3, 1) < .3:
                f[1] = 2
        cibles = tri([u for u, t, _ in fin if t >= 3 and cout(u) <= 3 and not eco.avant_carrousel(u)])
        if not cibles:                     # le guide dit reroll sans marquer les étoiles : les porteurs du coût relancé
            cibles = tri([u for u, *_ in fin if cout(u) == int(style[-1]) and (porte[u] or u == c["main"])]) or tri([u for u, *_ in fin if cout(u) == int(style[-1])])[:2]
    plan = eco.plan(style, [(c["cid"], 1)] if c["cid"] else [], cibles, strict=False)
    quatre, cinq = tri([u for u, *_ in fin if cout(u) == 4])[:3], tri([u for u, *_ in fin if cout(u) == 5])[:3]
    if not style.startswith("reroll"):
        plan["ou"] = [[L, n, quatre if L == 8 else cinq or quatre] for L, n, _ in plan["ou"]]
    but = lambda u, t: [u, t, round(part.get(u, {}).get(t, .5 if t == 3 else .75), 2), n]
    plan["buts"] = [but(u, 3) for u in cibles] or [but(u, 2) for u in quatre if porte[u] or u == c["main"]] or [but(u, 2) for u in quatre[:1]]
    return plan


def main():
    t0 = time.time()
    os.makedirs(DATA_DIR, exist_ok=True)
    log("Boussole TFT 2 : mise à jour des données\n")

    log("1/7  Patch et compos MetaTFT…")
    try:
        p = mt("/tft-stat-api/patch")
        patch = f'{p.get("patch", "")}{p.get("b_patch_version") or ""}'
    except Exception:
        patch = ""
    cdata = mt("/tft-comps-api/comps_data?queue=1100")
    cres = cdata["results"]["data"]
    set_key = cres.get("tft_set") or cdata.get("tft_set")           # ex. TFTSet19
    set_num = int(re.sub(r"\D", "", set_key) or 0)
    cluster_root = cres["cluster_id"]
    clusters = cres["cluster_details"]
    log(f"     {set_key}, patch {patch or '?'}, {len(clusters)} compos")

    log("2/7  Statistiques par rang…")
    stats = {}
    boards_total = {}
    for rk, ranks in RANKS.items():
        q = f"/tft-comps-api/comps_stats?queue=1100&patch=current&days={DAYS}&permit_filter_adjustment=true"
        if ranks:
            q += "&rank=" + ranks
        try:
            res = mt(q)["results"]
        except Exception as e:
            log(f"     ! {rk} indisponible ({e})")
            continue
        stats[rk] = {}
        for r in res:
            if r["cluster"] == "":
                boards_total[rk] = r["places"][0]
            elif r.get("count"):
                stats[rk][r["cluster"]] = r["places"][:8]
    if "platine" not in stats:
        sys.exit("Impossible de récupérer les statistiques MetaTFT. Réessaie plus tard.")

    log("3/7  Données du jeu (champions, sorts, objets) en français…")
    lk = json.loads(get(f"{MT_DATA}/lookups/{set_key}_latest_fr_fr.json").decode("utf-8"))
    try:
        uip = mt("/tft-comps-api/unit_items_processed")["units"]
    except Exception:
        uip = {}

    log("4/7  Guides TFTAcademy…")
    try:
        guides = get_json(f"{TA}/api/tierlist/comps?set={set_num}")["guides"]
        guides = [g for g in guides if g.get("isPublic") and int(g.get("set") or 0) == set_num]
    except Exception as e:
        log(f"     ! TFTAcademy indisponible ({e}) : on continue avec MetaTFT seul")
        guides = []
    log(f"     {len(guides)} guides")
    aug_stage, item_tiers = {}, {}
    try:                         # augments notés selon le moment où ils sont proposés
        for x in get_json(f"{TA}/api/tierlist/augments?set={set_num}")["augments_tierlists"]:
            if x.get("stage") in ("2-1", "3-2", "4-2"):
                d = aug_stage.setdefault(x["stage"], {})
                for t, ids in x["tier"].items():
                    for a in ids:
                        d[a] = t
    except Exception as e:
        log(f"     ! notes d'augments indisponibles ({e})")
    try:
        done = set()
        for x in sorted(get_json(f"{TA}/api/tierlist/items?set={set_num}")["items_tierlists"],
                        key=lambda x: x.get("updated") or "", reverse=True):
            if x["type"] not in done and any(x["tier"].values()):
                done.add(x["type"])
                for t, ids in x["tier"].items():
                    for i in ids:
                        item_tiers.setdefault(i, t)
    except Exception as e:
        log(f"     ! notes d'objets indisponibles ({e})")
    try:
        opgg = analyse.lire_opgg(get(OPGG, accept="text/html").decode("utf-8", "replace"))
        log(f"     OP.GG : {len(opgg)} compos (deuxième avis)")
    except Exception as e:
        log(f"     ! OP.GG indisponible ({e}) : on continue sans deuxième avis")
        opgg = []

    # ---- dictionnaires de base
    U = {u["apiName"]: u for u in lk["units"]}
    T = {t["apiName"]: t for t in lk["traits"]}
    I = {i["apiName"]: i for i in lk["items"]}
    A = {a["apiName"]: a for a in lk["augments"]}
    roles = lk.get("roles", {})

    def is_shop(u):
        x = U.get(u)
        return bool(x and x.get("shopUnit") and 1 <= (x.get("cost") or 0) <= 7)

    units = {}
    for uid, u in U.items():
        if not is_shop(uid):
            continue
        ab = u.get("ability") or {}
        curve = {k: v for k, v in (u.get("curveValues") or {}).items()}
        attrs = ab.get("attributeValues") or {}
        footer = []
        for f in ab.get("footer") or []:
            if f.get("show") is False:
                continue
            footer.append(parse_desc(f.get("desc"), curve, attrs))
        st = u.get("stats") or {}
        unl = u.get("unlock") or {}
        best = [x["itemName"] for x in (uip.get(uid, {}).get("items") or [])][:5]
        units[uid] = {
            "name": u.get("name") or uid,
            "cost": u.get("cost"),
            "traits": [t for t in u.get("traitApiNames") or [] if t in T],
            "role": roles.get(u.get("role"), "") if isinstance(roles.get(u.get("role")), str) else "",
            "unlock": unl.get("manual_conditions") or (unl.get("conditions") or [{}])[0].get("text"),
            "unlockLvl": unl.get("levelRequired"),
            "ab": {
                "name": ab.get("name") or "",
                "icon": bool(ab.get("icon")),
                "mana": [st.get("initialMana"), st.get("mana")],
                "desc": parse_desc(ab.get("desc"), curve, attrs),
                "foot": footer,
            },
            "st": {"hp": st.get("hp"), "ad": st.get("damage"), "as": st.get("attackSpeed"),
                   "ar": st.get("armor"), "mr": st.get("magicResist"), "rg": st.get("range")},
            "best": best,
        }
    # noms en double (deux Akali…) : on précise le trait
    seen = {}
    for uid, u in units.items():
        seen.setdefault(u["name"], []).append(uid)
    for name, ids in seen.items():
        if len(ids) > 1:
            for uid in ids:
                t = next((t for t in units[uid]["traits"] if T[t].get("type") != "unique"), None)
                if t:
                    units[uid]["name"] = f'{name} ({T[t]["name"]})'

    traits = {}
    for tid, t in T.items():
        bps = [e for e in t.get("effects") or [] if e.get("minUnits")]
        curve = t.get("curveTable") or t.get("curveValues") or {}
        attrs = t.get("attributeValues") or {}
        traits[tid] = {
            "name": t.get("name") or tid,
            "unique": t.get("type") == "unique",
            "bps": [e["minUnits"] for e in bps],
            "sty": [e.get("style", 1) for e in bps],
            # K/DA & co : le palier se compte en niveaux d'étoiles, pas en unités
            "stars": any("icon.Star" in (e.get("desc") or "") for e in bps),
            "desc": parse_desc(t.get("desc"), curve, attrs),
            "eff": [parse_desc(re.sub(r"^\([^)]*\)\s*", "", e.get("desc") or ""), curve, attrs) for e in bps],
            "units": [x["unit"] for x in t.get("units") or [] if x.get("unit") in units],
        }

    items = {}
    for iid, it in I.items():
        tags = it.get("tags") or []
        comp = it.get("composition") or []
        if iid.startswith(("DA_Component_", "TFT_Item_Component")) or "Component" in tags:
            kind = "comp"
        elif any("Emblem" in t for t in tags):
            kind = "emblem"
        elif "Item.Equippable.Item.Craftable" in tags and len(comp) == 2:
            kind = "craft"
        else:
            kind = "other"
        items[iid] = {"name": it.get("name") or iid, "rec": comp if len(comp) == 2 else [],
                      "kind": kind, "traits": it.get("associatedTraits") or []}

    augs = {}
    for aid, a in A.items():
        nm = (a.get("name") or "").strip()
        if not nm or "<" in nm:
            continue
        augs[aid] = {"name": nm, "tier": {"Silver": 1, "Gold": 2, "Prismatic": 3}.get(a.get("rarity"), 0),
                     "traits": a.get("associatedTraits") or [], "tags": a.get("manual_tags") or [],
                     "desc": parse_desc(a.get("desc"), a.get("curveTable") or a.get("curveValues") or {},
                                        a.get("attributeValues") or {})}

    # ---- compos
    def places_of(cid, rk="platine"):
        return stats.get(rk, {}).get(str(cid))

    cl = {}
    for cid, c in clusters.items():
        if not places_of(cid):
            continue
        us = {u.strip() for u in (c.get("units_string") or "").split(",") if u.strip()}
        cl[cid] = {"units": us, "c": c, "n": sum(places_of(cid))}

    def jacc(a, b):
        return len(a & b) / max(1, len(a | b))

    comps = []
    used = set()
    for g in guides:
        final = [u for u in g.get("finalComp") or [] if is_shop(u["apiName"])]
        if not final:
            continue
        F = {u["apiName"] for u in final}
        best, bj = None, 0.0
        for cid, x in cl.items():
            j = jacc(F, x["units"])
            if j > bj + 1e-9 or (abs(j - bj) < 1e-9 and best and x["n"] > cl[best]["n"]):
                best, bj = cid, j
        main = (g.get("mainChampion") or {}).get("apiName")
        rec = {
            "id": "ta-" + g["compSlug"], "src": "ta", "title": (g.get("title") or "").strip(),
            "style": STYLE_KEYS.get(g.get("style"), "std"), "tier": g.get("tier"),
            "trend": TREND.get(g.get("sticker"), 0), "diff": g.get("difficulty"), "slug": g["compSlug"],
            "main": main if is_shop(main) else None,
            "final": [[u["apiName"], u.get("stars") or 2, [i for i in u.get("items") or [] if i in items]] for u in final],
            "early": [u["apiName"] for u in g.get("earlyComp") or [] if is_shop(u["apiName"])],
            "lvl9": [u["apiName"] for u in g.get("levelUpUnits") or [] if is_shop(u["apiName"]) and u["apiName"] not in F],
            "caps": [[(u.get("predecessors") or [""])[0], u["apiName"]] for u in g.get("maxCap") or [] if is_shop(u["apiName"])],
            "carousel": [x["apiName"] for x in g.get("carousel") or [] if x.get("apiName") in items],
            "augs": [a["apiName"] for a in g.get("augments") or [] if a.get("apiName") in augs and not a.get("disabled")][:10],
            "augTypes": g.get("augmentTypes") or [],
            # conseils TFTAcademy (texte original, en anglais), affichés avec un lien vers le guide
            "tips": [[t.get("stage") or "", t.get("tip") or ""] for t in g.get("tips") or [] if t.get("tip")]
                    + ([["Augments", g["augmentsTip"]]] if g.get("augmentsTip") else []),
            "alt":[[u["apiName"], [i for i in u.get("items") or [] if i in items]] for u in g.get("altBuilds") or [] if is_shop(u["apiName"])],
            "cid": best if bj >= MATCH_MIN else None, "j": round(bj, 2) if bj >= MATCH_MIN else 0,
            # compo qui n'existe qu'avec cet augment (rang X de TFTAcademy) ; emblème conseillé
            "need": (g.get("mainAugment") or {}).get("apiName"),
            "needItem": next((i for i in [(g.get("mainItem") or {}).get("apiName")] if i in items and "CHANGEME" not in i), None),
            "pos": {u["apiName"]: u["boardIndex"] for u in final if isinstance(u.get("boardIndex"), int) and 0 <= u["boardIndex"] < 28},
        }
        if rec["cid"]:
            used.add(rec["cid"])
        comps.append(rec)

    def nm(x):
        if x.get("type") == "trait":
            return traits.get(x["name"], {}).get("name", x["name"])
        return units.get(x["name"], {}).get("name", x["name"])

    total = boards_total.get("platine") or 1
    for cid, x in sorted(cl.items(), key=lambda kv: -kv[1]["n"]):
        if cid in used or x["n"] / total * 100 < MIN_PICK_MT_ONLY:
            continue
        c = x["c"]
        builds = sorted(c.get("builds") or [], key=lambda b: -b["count"])
        final = []
        for u in sorted(x["units"], key=lambda u: (units.get(u, {}).get("cost") or 9, u)):
            if u not in units:
                continue
            b = next((b for b in builds if b["unit"] == u), None)
            final.append([u, 2, [i for i in (b["buildName"] if b else []) if i in items]])
        comps.append({
            "id": "mt-" + cid, "src": "mt", "title": " ".join(nm(n) for n in c.get("name") or []) or "Compo MetaTFT",
            "style": {"Fast 8": "fast8", "Fast 9": "fast9"}.get(c.get("levelling"), "std"),
            "tier": None, "trend": 0, "diff": None, "slug": None,
            "main": builds[0]["unit"] if builds and builds[0]["unit"] in units else None,
            "final": final, "early": [], "lvl9": [], "caps": [], "carousel": [], "augs": [], "augTypes": [], "alt": [], "tips": [],
            "cid": cid, "j": 1, "need": None, "needItem": None, "pos": {},
        })

    # ---- détails par compo (progression niveau par niveau)
    need = sorted({c["cid"] for c in comps if c["cid"]})
    need = sorted(set(need) | set(cl))      # toutes les compos MetaTFT : utile à l'analyse des débuts
    log(f"5/7  Vraies parties, niveau par niveau ({len(need)} compos)…")
    details = {}

    def fetch_detail(cid):
        try:
            return cid, mt(f"/tft-comps-api/comp_details?comp={cid}&cluster_id={cluster_root}")["results"]
        except Exception as e:
            return cid, None

    done = 0
    with ThreadPoolExecutor(max_workers=5) as ex:
        for cid, d in ex.map(fetch_detail, need):
            done += 1
            if d:
                details[cid] = d
            if done % 10 == 0 or done == len(need):
                log(f"     {done}/{len(need)}")

    # augments notés par des joueurs pros pour chaque compo (une seule requête pour toutes)
    aug_tiers = {}
    if need:
        try:
            res = mt(f"/tft-comps-api/comp_augment_tiers?comp={need[0]}&cluster_id={cluster_root}")["results"]
            for cid, x in res.items():
                aug_tiers[cid] = [[a["id"], a.get("tier") or ""] for a in x.get("augments") or [] if a.get("id") in augs]
        except Exception:
            pass

    def board_list(rows, key):
        out = []
        for r in rows or []:
            us = [u for u in (r.get(key) or "").split("&") if u in units]
            if us:
                out.append([us, r.get("count") or 0, round(r.get("avg") or 0, 2)])
        return out

    for c in comps:
        cid = c["cid"]
        c["stats"] = {rk: places_of(cid, rk) for rk in stats if cid and places_of(cid, rk)}
        c["lvlText"] = (clusters.get(cid) or {}).get("levelling") if cid else None
        d = details.get(cid)
        c["augTier"] = aug_tiers.get(cid, []) if cid else []
        o = max(opgg, key=lambda o: analyse.ressemblance_opgg(c, o)) if opgg else None
        sim = analyse.ressemblance_opgg(c, o) if o else 0
        c["og"] = [o["avg"], round(o["top4"], 4), round(o["win"], 4), o["n"], round(sim, 2)] if sim >= OPGG_MIN else None
        if not d:
            c["prog"] = None
            c["pres"] = {}
            c["vars"] = []
            c["pro"] = []
            continue
        pres, target = {}, {}
        for us in d.get("unit_stats") or []:
            if us["unit"] in units and (us.get("pcnt") or 0) >= 0.08:
                pres[us["unit"]] = round(min(1, us["pcnt"]), 2)
                tiers = us.get("tiers") or []
                s3 = sum(t["pcnt"] for t in tiers if t["tier"] >= 3)
                s2 = sum(t["pcnt"] for t in tiers if t["tier"] >= 2)
                target[us["unit"]] = 3 if s3 >= 0.5 else 2 if s2 >= 0.5 else 1
        c["pres"] = pres
        # étoiles visées : niveau d'étoile majoritaire dans les vraies parties.
        # Compos sans guide : on le prend tel quel. Guides TFTAcademy : on ne fait que le relever
        # (leurs boards Fast 8 notent souvent 1★ des carrys 4 PO qu'on joue en 2★).
        for f in c["final"]:
            if f[0] in target:
                f[1] = target[f[0]] if c["src"] == "mt" else max(f[1], target[f[0]])
        boards, freq = {}, {}
        for L, rows in (d.get("early_options") or {}).items():
            bl = board_list(rows, "unit_list")
            if not bl:
                continue
            boards[L] = bl[:3]
            tot = sum(b[1] for b in bl) or 1
            fq = {}
            for us, n, _ in bl:
                for u in us:
                    fq[u] = fq.get(u, 0) + n / tot
            freq[L] = {u: round(v, 2) for u, v in fq.items() if v >= 0.1}
        variants = []
        for L, rows in (d.get("options") or {}).items():
            if L in ("8", "9", "10"):
                bl = board_list(sorted(rows or [], key=lambda r: -(r.get("count") or 0)), "units_list")
                if bl:
                    boards[L] = bl[:3]
                # variantes du board final : mêmes unités (emblèmes différents) fusionnées
                merged = {}
                for us, n, avg in bl:
                    k = tuple(sorted(us))
                    m = merged.setdefault(k, [0, 0.0])
                    m[0] += n
                    m[1] += n * avg
                for k, (n, s) in merged.items():
                    if n >= 100:
                        variants.append([int(L), list(k), n, round(s / n, 2)])
        variants.sort(key=lambda v: (v[0], -v[2]))
        per = {}
        c["vars"] = [v for v in variants if per.setdefault(v[0], []).append(1) or len(per[v[0]]) <= 6]
        timing = {}
        for lv in d.get("levels") or []:
            if lv.get("stage") and lv.get("round"):
                timing[str(lv["level"])] = f'{lv["stage"]}-{lv["round"]}'
        rolls = {}
        for L, r in (d.get("rerolls") or {}).items():
            if L.isdigit() and 3 <= int(L) <= 10 and (r.get("matches") or 0) > 50 and (r.get("rerolls") or 0) > 0:
                rolls[L] = round(r["rerolls"] / r["matches"], 1)
        flv = {}
        for f in d.get("final_levels") or []:
            flv[str(f["level"])] = [f.get("count") or 0, round(f.get("avg") or 0, 2)]
        c["prog"] = {"boards": boards, "freq": freq, "time": timing, "rolls": rolls, "final": flv}
        # contestation : part des parties où au moins un autre joueur vise la même compo
        pl = d.get("players") or {}
        tot = sum(pl.values())
        c["cont"] = round(1 - (pl.get("0.0") or pl.get("0") or 0) / tot, 2) if tot > 500 else None
        # tendance : place moyenne des 3 derniers jours contre les jours d'avant (négatif = la compo progresse)
        tr = [t for t in d.get("trends") or [] if (t.get("count") or 0) >= 200]
        if len(tr) >= 5:
            moy = lambda xs: sum(t["count"] * t["avg"] for t in xs) / sum(t["count"] for t in xs)
            c["evo"] = round(moy(tr[-3:]) - moy(tr[:-3]), 2)
        # objets réellement portés : [objet, par partie, place moyenne, porteur principal]
        c["its"] = [[x["itemNames"], round(x["pcnt"], 3), round(x["avg"], 2), ((x.get("units") or [{}])[0].get("units"))]
                    for x in sorted(d.get("itemNames") or [], key=lambda x: -x["pcnt"])
                    if x["itemNames"] in items and x["pcnt"] >= .02][:45]
        # placement : à défaut du guide, la case la plus jouée sur MetaTFT
        if not c["pos"]:
            pris = set()
            pu = (d.get("positioning") or {}).get("units") or {}
            for f in c["final"]:
                for z in (pu.get(f[0]) or {}).get("positions") or []:
                    k = int(z["cell"].split("_")[1]) - 1
                    k = (3 - k // 7) * 7 + k % 7            # MetaTFT numérote depuis le fond
                    if 0 <= k < 28 and k not in pris:
                        pris.add(k)
                        c["pos"][f[0]] = k
                        break
        # notes publiques de joueurs pros (plans d'équipe MetaTFT proches de cette compo)
        pro = []
        for p in d.get("proComps") or []:
            ct = p.get("content") or {}
            notes = ((ct.get("content") or {}).get("notes") or "").strip()
            if notes:
                pro.append({"by": ((ct.get("author") or {}).get("riotid") or "").split("#")[0],
                            "title": (ct.get("metadata") or {}).get("title") or "", "notes": notes[:900]})
        c["pro"] = pro[:3]
        # objets : si le guide n'en donne pas, on prend les builds MetaTFT les plus joués
        if c["src"] == "ta":
            have = {f[0] for f in c["final"] if f[2]}
            for b in sorted(d.get("builds") or [], key=lambda b: -b["count"]):
                f = next((f for f in c["final"] if f[0] == b["unit"]), None)
                if f and f[0] not in have and b.get("num_items") == 3 and b["count"] > 500:
                    f[2] = [i for i in b["buildName"] if i in items]
                    have.add(f[0])

    log("6/7  Analyse des débuts de partie…")
    deb = analyse.Debuts(details, units, traits)
    p45, p67 = deb.profils((4, 5)), deb.profils((6, 7))
    for c in comps:
        c["e45"], c["e67"] = p45.get(c["cid"], {}), p67.get(c["cid"], {})
    ouv = deb.ouvertures()
    uix = sorted(units)
    cix = sorted({c["cid"] for c in comps if c["cid"]})
    debuts = {"uix": uix, "cix": cix, "force": deb.force(),
              "boards": deb.bruts({u: i for i, u in enumerate(uix)}, {c: i for i, c in enumerate(cix)}),
              "n": sum(r[3] for r in deb.rows if r[1] <= 5),
              "moy": {str(k): round(v, 3) for k, v in getattr(deb, "_base", {}).items()}}
    log(f"     {len(deb.rows)} plateaux réels, {len(ouv)} ouvertures")

    # ---- emblèmes : leur effet dans chaque compo
    fabrique = {u for u, x in units.items()          # unités qui créent des emblèmes en combat (Smeech)
                if "emblème" in "".join(str(s[1]) for s in (x.get("ab") or {}).get("desc") or [] if len(s) > 1).lower()}
    uidx = {u: i for i, u in enumerate(uix)}
    mains = {c["main"] for c in comps if c.get("main")}
    porteurs = mains | {f[0] for c in comps for f in c["final"]
                        if len(f[2]) >= 2 and "Tank" not in (units[f[0]].get("role") or "")}
    log("     emblèmes : ce que jouent ceux qui les ont (environ 650 lectures, une minute)…")
    choix, valeurs, tri = None, None, None
    try:                                             # qui profite de chaque emblème et de chaque paire
        tri = analyse.Choix(explorateur, analyse.Emblemes(details, units, traits, items, fabrique),
                            units, traits, items, porteurs, fabrique)
        choix = tri.exporter(uidx)
    except Exception as e:
        avant = donnees_precedentes(set_key)
        if avant.get("choix") and avant["debuts"]["uix"] == uix:
            choix = avant["choix"]
        log(f"     ! explorateur indisponible ({e}) : " + ("mesures précédentes gardées" if choix else "paliers seuls"))
    dons = [tuple(x) for x in choix["fabrique"]] if choix else \
        [(t, k) for t, nb in analyse.traits_a_recompenses(traits) for k in range(2, nb + 1)]
    embl = analyse.Emblemes(details, units, traits, items, fabrique, dons)
    effet = {i: choix["vus"][str(k)][1] / 100 for k, i in enumerate(choix["emb"]) if str(k) in choix["vus"]} if choix else None
    for c in comps:
        c["emb"] = embl.pour_compo(c["cid"], effet)
    for source in ([(explorateur, tri.filtre)] if tri else []) + [(None, "")]:
        try:                                         # ce que vaut chaque unité et chaque palier sur un plateau
            valeurs = analyse.Plateaux(details, embl, source[0], source[1], dons).exporter(uidx)
            break
        except Exception as e:
            log(f"     ! plateaux des emblèmes : {e}")
    log(f"     emblèmes : {sum(len(p) for p in embl.effets.values())} effets sur des plateaux identiques, "
        f"{len((choix or {}).get('vus', {}))} emblèmes et paires observés")

    # ---- le plan de chaque compo : quand monter, où relancer, pour qui, et la part des vraies parties qui y arrivent
    eco = economie.Plans(types.SimpleNamespace(U=units), details)
    for c in comps:
        c["plan"] = plan_compo(eco, c, units, details.get(c["cid"]) or {})
        if c["style"] == "std":
            c["style"] = c["plan"]["style"]
    log(f"     plans : {sum(1 for c in comps if c['plan']['buts'])} compos avec leurs chances de réussite")

    # ---- dans quel ordre fabriquer les objets de chaque compo
    log("     objets : dans quel ordre les fabriquer (environ 700 lectures, une minute)…")
    try:
        O = ordre.Ordre(lk, units, items, explorateur)
        ordres = O.tous(comps)
        if O.echecs > len(O.memo) / 4:
            raise RuntimeError(f"{O.echecs} lectures sur {len(O.memo)} ont échoué")
    except Exception as e:
        avant = {c["title"]: c.get("ord") for c in donnees_precedentes(set_key).get("comps", [])}
        ordres = {c["id"]: avant[c["title"]] for c in comps if avant.get(c["title"])}
        log(f"     ! ordre des objets : {e} : ordre précédent gardé pour {len(ordres)} compos")
    for c in comps:
        if c["id"] in ordres:
            c["ord"] = ordres[c["id"]]
    log(f"     ordre des objets : {len(ordres)} compos")

    # ---- codes d'équipe (planificateur du jeu)
    connus = {}
    if set_key not in analyse.CODES:       # nouveau set : le fichier du jeu, s'il est déjà publié
        try:
            connus = {x["character_id"]: x["team_planner_code"] for x in get_json(CDRAGON).get(set_key, [])}
        except Exception as e:
            log(f"     ! fichier du planificateur indisponible ({e})")
    codes = analyse.codes_equipe(set_key, connus, opgg)
    for u in units:
        if u in codes:
            units[u]["code"] = codes[u]
    log(f"     codes d'équipe : {sum(1 for u in units.values() if 'code' in u)} champions sur {len(units)}")

    meta = {
        "opgg": len(opgg), "ta": len(guides),
        "set": set_key, "setNum": set_num, "patch": patch,
        "date": time.strftime("%Y-%m-%d"), "days": DAYS, "boards": boards_total,
    }
    out = {"meta": meta, "units": units, "traits": traits, "items": items, "augs": augs, "comps": comps,
           "augStage": {s: {a: t for a, t in d.items() if a in augs} for s, d in aug_stage.items()},
           "itemTier": {i: t for i, t in item_tiers.items() if i in items}, "openers": ouv, "debuts": debuts,
           "emblemes": embl.exporter(uidx), "plans": eco.exporter()}
    if choix:
        out["choix"] = choix
    if valeurs:
        out["valeurs"] = valeurs
    write_js("data.js", "window.BOUSSOLE = ", out)
    log(f"     {len(comps)} compos écrites dans data/data.js")

    # ---- images
    log("7/7  Images…")
    jobs = []
    webp = "image/webp,image/*"

    def cdn(path, w, h):
        return f"{MT_CDN}/cdn-cgi/image/width={w},height={h},format=webp/{MT_CDN}/file/metatft/{path}"

    for uid, u in units.items():
        jobs.append((f"u/{uid}.webp", [f"{TA_ASSETS}/champions/champion_icons/{uid}.webp",
                                         cdn(f"champions/{uid.lower()}.png", 64, 64)]))
        jobs.append((f"s/{uid}.webp", [cdn(f"championsplashes/{uid.lower()}.png", 360, 214)]))
        icon = (U[uid].get("ability") or {}).get("icon")
        if icon:
            jobs.append((f"a/{uid}.webp", [cdn(f"champions/{icon.lower()}.png", 64, 64)]))
    for tid in traits:
        jobs.append((f"t/{tid}.webp", [cdn(f"traits/{tid.lower()}.png", 48, 48)]))
    want_items = {i for i, x in items.items() if x["kind"] in ("comp", "craft", "emblem")}
    for c in comps:
        for f in c["final"]:
            want_items |= set(f[2])
        want_items |= set(c["carousel"])
        for _, its in c.get("alt") or []:
            want_items |= set(its)
        want_items |= {x[0] for x in c.get("its") or []}
    want_items |= {i for i in item_tiers if i in items}
    for u in units.values():
        want_items |= set(i for i in u["best"] if i in items)
    for iid in want_items:
        jobs.append((f"i/{iid}.webp", [f"{TA_ASSETS}/items/{iid}.webp",
                                         cdn(f"items/{iid.lower()}.png", 48, 48)]))
    # icônes de tous les augments (recherche, infobulles, onglet Augments)
    for aid in augs:
        icon = (A.get(aid) or {}).get("icon") or ""
        jobs.append((f"g/{aid}.webp", [f"{TA_ASSETS}/augments/{aid}.webp"]
                     + ([cdn(f"augments/{icon.lower()}.png", 64, 64)] if icon else [])))

    todo = [(p, urls) for p, urls in jobs if not os.path.exists(os.path.join(IMG_DIR, p))]
    missing = []

    def dl(job):
        p, urls = job
        dest = os.path.join(IMG_DIR, p)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        for url in urls:
            try:
                b = get(url, accept=webp, tries=2, timeout=30)
                if len(b) > 100:
                    with open(dest, "wb") as f:
                        f.write(b)
                    return None
            except Exception:
                pass
        return p

    log(f"     {len(jobs)} images, {len(todo)} à télécharger")
    with ThreadPoolExecutor(max_workers=8) as ex:
        for i, r in enumerate(ex.map(dl, todo), 1):
            if r:
                missing.append(r)
            if i % 100 == 0:
                log(f"     {i}/{len(todo)}")
    present = sorted(p for p, _ in jobs if os.path.exists(os.path.join(IMG_DIR, p)))
    write_js("images.js", "window.BOUSSOLE_IMG = ", present)
    if missing:
        log(f"     {len(missing)} images introuvables (la page affichera un cadre vide) : "
            + ", ".join(missing[:8]) + ("…" if len(missing) > 8 else ""))

    log(f"\nTerminé en {time.time() - t0:.0f} s. Recharge la page.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(1)
