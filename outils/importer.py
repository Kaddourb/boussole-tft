"""Recopie les trois Boussoles locales vers site/ en version web.

À lancer sur le PC après avoir modifié une Boussole :  python outils/importer.py
Les dossiers d'origine sont seulement lus. Différences avec la version locale :
pas de bouton de mise à jour, pas de textes de guides recopiés (un lien suffit),
pas de référencement par les moteurs de recherche, et un sélecteur de version dans
l'en-tête (site/versions.css et versions.js). La version 1 du site a en plus
la copie du code d'équipe, reprise de la version 2. Le calcul de la version 3
utilise tous les cœurs du robot, et démarre ses processus comme sous Windows.
"""
import os
import re
import shutil

import alleger

ICI = os.path.dirname(os.path.abspath(__file__))
DEPOT = os.path.dirname(ICI)
PARENT = os.path.dirname(DEPOT)
VERSIONS = {"1": "Boussole TFT", "2": "Boussole TFT 2", "3": "Boussole TFT 3"}
FICHIERS = {"1": ["index.html", "style.css", "app.js"],
            "2": ["index.html", "style.css", "fiche.css", "app.js", "fiche.js", "objets.js", "moteur.js", "economie.js", "regles.js", "code.js"],
            "3": ["index.html", "style.css", "fiche.css", "app.js", "fiche.js", "objets.js", "moteur.js", "regles.js", "code.js", "economie.js", "forge.js", "combat.js",
                  "onglets.js"]}
SCRIPTS = {"1": ["mettre_a_jour.py"], "2": ["mettre_a_jour.py", "analyse.py", "ordre.py", "economie.py", "regles.js"],
           "3": ["mettre_a_jour.py", "analyse.py", "ordre.py", "forger.py", "fabrique.py", "compos.py", "economie.py", "combat.py",
                 "exporter.py", "regles.js"]}      # economie.py lit les chiffres du jeu dans regles.js

RIOT = ("<p>Projet de fan, gratuit et sans publicité. Boussole TFT n'est ni approuvé ni sponsorisé par Riot Games, "
        "et ne reflète pas ses opinions. Teamfight Tactics et ses images appartiennent à Riot Games, Inc.</p>")
# ce que fait chaque version, en une ligne : le sélecteur en haut des pages (l'accueil, site/index.html, reprend ces textes)
CHOIX = {"3": "Ses propres compos, calculées sur de vraies parties",
         "2": "Les compos connues de MetaTFT et TFTAcademy"}
ERREUR = "Les données n'ont pas pu être chargées. Recharge la page dans un moment."


# boutons « copier le code d'équipe » ajoutés à la version 1 : compo, variantes, niveaux
COPIE_V1 = [
    ("""<span class="pl">${st}${link}</span>""",
     """<span class="pl">${st}${link}${CODE.bouton(D, [...c.F.keys()], c.title, 'Copier le code')}</span>"""),
    ("""cls: base.has(u) ? '' : 'new', st: c.F.get(u)?.t || 0, alt: uname(u)})).join('')}</div>""",
     """cls: base.has(u) ? '' : 'new', st: c.F.get(u)?.t || 0, alt: uname(u)})).join('')}"""
     """${CODE.bouton(D, us, `${c.title}, variante niveau ${L}`)}</div>"""),
    ("""cls: isNew ? 'new' : '', st: c.F.get(u)?.t || 0, alt: uname(u)})).join('')}</div>""",
     """cls: isNew ? 'new' : '', st: c.F.get(u)?.t || 0, alt: uname(u)})).join('')}"""
     """${x.lv === 'Cap max' ? '' : CODE.bouton(D, x.board.map(b => b[0]), `${c.title}, ${x.lv.toLowerCase()}`)}</div>"""),
]


def lire(p):
    with open(p, encoding="utf-8") as f:
        return f.read()


def ecrire(p, s):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8", newline="\n") as f:
        f.write(s)


def remplacer(s, motif, par, regex=False):
    """Un remplacement doit toucher un seul endroit : sinon l'original a changé, on s'arrête."""
    n = len(re.findall(motif, s, re.S)) if regex else s.count(motif)
    if n != 1:
        raise SystemExit(f"À revoir, {n} passage(s) trouvé(s) pour : {motif[:80]}")
    return re.sub(motif, lambda _: par, s, count=1, flags=re.S) if regex else s.replace(motif, par)


def selecteur(v):
    l = [f'<a data-v="{x}" {etat}><b>Version {x}</b><span>{t}</span></a>' for x, t in CHOIX.items()
         for etat in ['aria-current="page"' if x == v else f'href="../{x}/"']]
    return "\n      ".join([f'<nav class="vrs" data-v="{v}" aria-label="Version du site">', *l]) + "\n    </nav>"


def page(s, v):
    s = remplacer(s, "<title>", '<meta name="robots" content="noindex, nofollow">\n<title>')
    s = remplacer(s, r'<div class="majw">.*?</div>', selecteur(v) if v in CHOIX else
                  '<div class="majw"><a class="majb" href="../3/" style="text-decoration:none">Voir la version 3</a></div>', True)
    if v in CHOIX:
        s = remplacer(s, rf'<h1>Boussole TFT <b>{v}</b></h1>\s*<p class="sub" id="sub"></p>',
                      '<div class="ttl">\n      <h1><a href="../" title="Accueil">Boussole TFT</a></h1>\n      <p class="sub" id="sub"></p>\n    </div>', True)
        s = remplacer(s, '<link rel="stylesheet" href="fiche.css">', '<link rel="stylesheet" href="fiche.css">\n<link rel="stylesheet" href="../versions.css">')
        s = remplacer(s, '<script src="app.js"></script>', '<script src="app.js"></script>\n<script src="../versions.js"></script>')
    s = remplacer(s, r'(?<=id="err" hidden>)[^<]*', ERREUR, True)
    s = remplacer(s, r"<p>Rien ne lit le jeu.*?</p>",
                  "<p>Rien ne lit le jeu : tu entres tes infos toi-même. Elles restent dans ton navigateur.</p>\n  "
                  + RIOT, True)
    if v == "1":
        s = remplacer(s, '<script src="app.js"></script>', '<script src="code.js"></script>\n<script src="app.js"></script>')
    return remplacer(s, '<script src="maj.js"></script>\n', "")


def code(s, v):
    if v == "1":
        s = remplacer(s, ", ['pro', 'Conseils de pros']", "")
        for avant, apres in COPIE_V1:
            s = remplacer(s, avant, apres)
        return remplacer(s, " : clique sur « Mettre à jour les données » pour récupérer le dernier patch.", ".")
    return remplacer(s, " jours : pense à mettre à jour.</b>", " jours.</b>")


def collecte(s, v):
    """Le robot en ligne s'annonce comme tel, au lieu de se présenter comme un navigateur."""
    if v == "3":
        remplacer(s, 'UA = "tft-comps-updater/1.0"', "")      # déjà le cas : on vérifie seulement
    else:
        s = remplacer(s, r'UA = \(".*?"\s*".*?"\)', 'UA = "tft-comps-updater/1.0"', True)
    return remplacer(s, r'    if origin:\n        headers\["Origin"\].*?\n        headers\["Referer"\].*?\n', "", True)


def calcul(s):
    s = remplacer(s, "(os.cpu_count() or 2) - 2", "os.cpu_count() or 2")
    s = remplacer(s, "ProcessPoolExecutor(n, initializer", 'ProcessPoolExecutor(n, mp_context=multiprocessing.get_context("spawn"), initializer')
    return remplacer(s, "\nimport os\n", "\nimport multiprocessing\nimport os\n")


def main():
    for v, nom in VERSIONS.items():
        src, dst = os.path.join(PARENT, nom), os.path.join(DEPOT, "site", v)
        for f in FICHIERS[v]:
            s = lire(os.path.join(src, f))
            ecrire(os.path.join(dst, f), page(s, v) if f == "index.html" else code(s, v) if f == "app.js" else s)
        for f in SCRIPTS[v]:
            s = lire(os.path.join(src, f))
            ecrire(os.path.join(ICI, v, f), collecte(s, v) if f == "mettre_a_jour.py" else calcul(s) if f == "fabrique.py" else s)
        shutil.copytree(os.path.join(src, "img"), os.path.join(dst, "img"), dirs_exist_ok=True)
        shutil.copytree(os.path.join(src, "data"), os.path.join(dst, "data"), dirs_exist_ok=True)
        n = alleger.alleger(os.path.join(dst, "data", "data.js"))
        print(f"version {v} : {n} textes de guides retirés")
    ecrire(os.path.join(DEPOT, "site", "1", "code.js"), lire(os.path.join(PARENT, VERSIONS["2"], "code.js")))
    alleger.reporter_codes(*(os.path.join(DEPOT, "site", v, "data", "data.js") for v in ("2", "1")))


if __name__ == "__main__":
    main()
