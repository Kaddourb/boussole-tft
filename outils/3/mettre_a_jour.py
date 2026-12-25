#!/usr/bin/env python3
"""Boussole TFT 3 : met à jour les données, les compos et les images.

Lit des résultats bruts, puis refait tous les calculs de la méthode (voir forger.py) :
  - MetaTFT    : résultats de parties (unités, traits, étoiles, objets, plateaux par niveau, combats
                 gagnés en début de partie), textes du jeu en français
  - TFTAcademy : notes des augments selon le moment (2-1, 3-2, 4-2), seule donnée publique à leur sujet
Aucune compo de site n'est lue : les plateaux viennent de mes calculs, vérifiés sur de vraies parties.
Il faut Python 3.8+ et numpy (« Mettre a jour les donnees.bat » l'installe si besoin).

Lancement : bouton « Mettre à jour » de la page (ouverte avec « Lancer Boussole 3.bat »),
double-clic sur « Mettre a jour les donnees.bat », ou
    python mettre_a_jour.py
"""
import json
import os
import re
import sys
import time
import traceback
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

sys.dont_write_bytecode = True     # pas de dossier __pycache__ dans l'outil
import analyse  # noqa: E402
try:
    import forger  # noqa: E402
except ImportError as e:
    if "numpy" not in str(e):
        raise
    sys.exit("Il manque numpy, l'outil de calcul. Double-clique sur « Mettre a jour les donnees.bat » : il l'installe tout seul.")

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(ROOT, "data")
IMG_DIR = os.path.join(ROOT, "img")

UA = "tft-comps-updater/1.0"          # le script dit ce qu'il est ; si une source refuse, on fait sans elle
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
        f.write(";\n" if prefix else "\n")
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


def explorateur(quoi, filtres="", rang=None, jours=None):
    """Explorateur public de MetaTFT : résultats des parties qui respectent des filtres (objet porté, unité…)"""
    r = RANKS[rang or "platine"]
    return get_json(f"{MT_API}/tft-explorer-api/{quoi}?formatnoarray=true&compact=true&queue=1100&patch=current&days={jours or DAYS}"
                    + (f"&rank={r}" if r else "") + f"&permit_filter_adjustment=true{filtres}")["data"]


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

def main():
    t0 = time.time()
    os.makedirs(DATA_DIR, exist_ok=True)
    log("Boussole TFT 3 : mise à jour des données\n")

    log("1/7  Patch…")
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
    log(f"     {set_key}, patch {patch or '?'}")

    log("     statistiques par rang…")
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

    log("2/7  Données du jeu (champions, sorts, objets) en français…")
    lk = json.loads(get(f"{MT_DATA}/lookups/{set_key}_latest_fr_fr.json").decode("utf-8"))
    try:
        uip = mt("/tft-comps-api/unit_items_processed")["units"]
    except Exception:
        uip = {}

    aug_stage = {}
    try:                         # augments notés selon le moment où ils sont proposés
        for x in get_json(f"{TA}/api/tierlist/augments?set={set_num}")["augments_tierlists"]:
            if x.get("stage") in ("2-1", "3-2", "4-2"):
                d = aug_stage.setdefault(x["stage"], {})
                for t, ids in x["tier"].items():
                    for a in ids:
                        d[a] = t
    except Exception as e:
        log(f"     ! notes d'augments indisponibles ({e})")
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

    # ---- vraies parties : MetaTFT les range par groupes de plateaux semblables ; on n'en lit que les résultats
    need = sorted(c for c in clusters if (stats["platine"].get(str(c)) and sum(stats["platine"][str(c)]) >= 2000))
    log(f"3/7  Vraies parties, niveau par niveau ({len(need)} groupes)…")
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

    # ---- mes compos
    meta = {"set": set_key, "setNum": set_num, "patch": patch, "date": time.strftime("%Y-%m-%d"), "days": DAYS, "boards": boards_total}
    poids = os.path.join(DATA_DIR, "poids.json")
    avant = donnees_precedentes(set_key)
    calculs = None
    try:
        page, calculs, garde, bilan = forger.forger(lk, units, traits, items, details, explorateur, aug_tiers, forger.lire_poids(poids, set_key), meta, log)
        meta.update(bilan, calcul=meta["date"])
    except Exception as e:
        if not avant.get("comps"):
            sys.exit(f"Calcul des compos impossible pour l'instant : {e}. Réessaie dans un jour ou deux.")
        # patch tout frais ou source en panne : les compos de la dernière fois restent, le reste est à jour
        ou = traceback.extract_tb(e.__traceback__)[-1]
        log(f"     ! calcul impossible ({e}, {os.path.basename(ou.filename)} ligne {ou.lineno}) : je garde mes compos du {avant['meta'].get('calcul', avant['meta']['date'])}")
        page = {k: avant[k] for k in ("comps", "openers", "debuts", "emblemes", "plans", "objets", "trios", "etoiles", "forces", "histo", "choix", "valeurs") if k in avant}
        meta.update({k: avant["meta"][k] for k in ("lignes", "bilan", "fiab", "niv", "calcul") if k in avant["meta"]})
        meta["date"] = avant["meta"]["date"]

    # ---- codes d'équipe (planificateur du jeu)
    connus, opgg = {}, []
    if set_key not in analyse.CODES:       # nouveau set : le fichier du jeu, sinon les codes publiés par OP.GG
        try:
            connus = {x["character_id"]: x["team_planner_code"] for x in get_json(CDRAGON).get(set_key, [])}
        except Exception as e:
            log(f"     ! fichier du planificateur indisponible ({e})")
        try:
            opgg = [] if connus else analyse.lire_opgg(get(OPGG, accept="text/html").decode("utf-8", "replace"))
        except Exception:
            pass
    codes = analyse.codes_equipe(set_key, connus, opgg)
    for u in units:
        if u in codes:
            units[u]["code"] = codes[u]
    log(f"     codes d'équipe : {sum(1 for u in units.values() if 'code' in u)} champions sur {len(units)}")

    comps = page["comps"]
    out = {"meta": meta, "units": units, "traits": traits, "items": items, "augs": augs,
           "augStage": {s: {a: t for a, t in d.items() if a in augs} for s, d in aug_stage.items()}, **page}
    if calculs:                            # les trois fichiers vont ensemble
        write_js("calculs.js", "window.BOUSSOLE_CALCULS = ", calculs)
        write_js("poids.json", "", garde)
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
    want_items |= {i for u in page["trios"].values() for t in u for i in t[0] if i in items}
    want_items |= {i for i in page["forces"]["items"] if i in items}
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
