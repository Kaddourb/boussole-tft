"""Retouches de data.js pour le site : textes écrits par d'autres retirés (un lien y renvoie), codes d'équipe recopiés."""
import json
import os

PREFIXE = "window.BOUSSOLE = "


def charger(chemin):
    with open(chemin, encoding="utf-8") as f:
        s = f.read()
    if not s.startswith(PREFIXE):
        raise ValueError(f"{chemin} : début inattendu")
    return json.loads(s[len(PREFIXE):].rstrip().rstrip(";"))


def alleger(chemin):
    d, n = charger(chemin), 0
    for c in d["comps"]:
        n += len(c["tips"]) + len(c["pro"])
        c["tips"], c["pro"] = [], []
    ecrire(chemin, d)
    return n


def reporter_codes(depuis, vers):
    """La version 1 ne calcule pas les codes d'équipe : elle reprend ceux de la version 2."""
    src, d = charger(depuis)["units"], charger(vers)
    for u, x in d["units"].items():
        if src.get(u, {}).get("code"):
            x["code"] = src[u]["code"]
    ecrire(vers, d)


def ecrire(chemin, d):
    tmp = chemin + ".tmp"
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:
        f.write(PREFIXE)
        json.dump(d, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")
    os.replace(tmp, chemin)
