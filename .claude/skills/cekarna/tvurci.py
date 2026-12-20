"""Tvůrci a herci k filmům filmotéky a čekárny + úplné filmografie režisérů.

  python -I .claude/skills/cekarna/tvurci.py [tt1234567 …]

Bez argumentů vezme všechny filmy z data/filmy_doma*.json, které mají `imdbId`,
ale ještě nemají pole `hraji`; s argumenty právě ty zadané (= obnovit znovu).
Doplní jim:
  hraji   "Jméno, Jméno" (max 10, hlavní role první)
  scenar  "Jméno, Jméno"
  kamera  "Jméno"
Co zdroj nezná, je null. Nic jiného ve filmech nemění (ověřuje se před zápisem).
Zároveň do data/filmografie.json přidá/obnoví režiséry těch filmů:
  {"osoby": {"Q…": {"jmeno", "filmy": [[název, rok, imdbId], …]}}, "filmy": {imdbId: ["Q…"]}}

Zdroj: Wikidata (podle IMDb ID, bez klíče, licence CC0), díry v hercích a scénáři
doplní OMDb (OMDB_KEY z prostředí, 1000 dotazů/den). Kameru OMDb nemá.
IMDb se schválně nescrapuje — při hromadných dotazech vrací 429.
Jen standardní knihovna.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

DATA = Path(__file__).resolve().parents[3] / "data"
SOUBORY = [DATA / "filmy_doma.json", DATA / "filmy_doma_pridane.json"]
FILMOGRAFIE = DATA / "filmografie.json"
UA = {"User-Agent": "film-metadata-script/1.0 (personal film catalogue)", "Accept": "application/json"}
POLE = ("hraji", "scenar", "kamera")
HERCU = 10

# Co do filmografie nepatří: kraťasy, epizody, klipy, seriály… (typy "instance of" z Wikidat)
NEFILMY = set("""
    Q24862 Q17517379 Q20667187 Q117209498 Q21191270 Q61220733 Q72607030 Q29555881 Q116048824
    Q102364578 Q21664088 Q5398426 Q63952888 Q117467246 Q15416 Q653916 Q1259759 Q526877 Q3464665
    Q29197 Q2290276 Q3252662 Q110940888 Q15116915 Q1257934 Q193977 Q64100970 Q18011172 Q18011171
    Q1261214 Q123126551 Q24856 Q56884562 Q13593818 Q45107780 Q7697093 Q7889 Q10590726 Q20742776
    Q110879246 Q1144661 Q1869909 Q37038 Q11796892 Q1761818 Q135221488 Q20437094 Q106046707
    Q3585697 Q113687694 Q220898 Q113671041 Q113791292 Q14946528 Q240862 Q914242 Q104438889
    Q113629797 Q2910675 Q21484471 Q18105680 Q7257915
""".split())


def stahni(url, data=None):
    for pokus in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=UA), timeout=100) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504):
                raise
            cekat = e.headers.get("Retry-After") or ""
            time.sleep(int(cekat) if cekat.isdigit() else 5 * (pokus + 1))
        except (urllib.error.URLError, TimeoutError):
            time.sleep(5 * (pokus + 1))
    sys.exit("Wikidata neodpovídají, zkus to později.")


def sparql(dotaz):
    d = stahni("https://query.wikidata.org/sparql",
               urllib.parse.urlencode({"query": dotaz, "format": "json"}).encode())
    return [{k: v["value"].replace("http://www.wikidata.org/entity/", "") for k, v in b.items()}
            for b in d["results"]["bindings"]]


def davky(seznam, n):
    seznam = list(seznam)
    return [seznam[i:i + n] for i in range(0, len(seznam), n)]


def hodnoty(entita, vlastnost):
    """Osoby z vlastnosti v pořadí, jak jsou zapsané (případné P1545 = pořadí má přednost)."""
    vyroky = [c for c in entita.get("claims", {}).get(vlastnost, [])
              if c["rank"] != "deprecated" and "datavalue" in c["mainsnak"]]

    def poradi(c):
        s = c.get("qualifiers", {}).get("P1545", [{}])[0].get("datavalue", {}).get("value", "")
        return int(s) if str(s).isdigit() else 999
    return list(dict.fromkeys(c["mainsnak"]["datavalue"]["value"]["id"] for c in sorted(vyroky, key=poradi)))


def nazvy(qids):
    """{QID: popisek} — anglicky, jinak vícejazyčný ("mul"), jinak česky."""
    vysledek = {}
    for b in davky(sorted(qids), 300):
        for r in sparql("SELECT ?p ?e ?m ?c WHERE{VALUES ?p {%s}"
                        ' OPTIONAL{?p rdfs:label ?e FILTER(LANG(?e)="en")}'
                        ' OPTIONAL{?p rdfs:label ?m FILTER(LANG(?m)="mul")}'
                        ' OPTIONAL{?p rdfs:label ?c FILTER(LANG(?c)="cs")}}' % " ".join("wd:" + q for q in b)):
            j = r.get("e") or r.get("m") or r.get("c")
            if j:
                vysledek[r["p"]] = j
    return vysledek


def jmena(qids):
    return {q: j.replace(",", "") for q, j in nazvy(qids).items()}  # čárka odděluje jména v datech


def z_omdb(tt):
    klic = os.environ.get("OMDB_KEY")
    if not klic:
        print("  (OMDB_KEY chybí, díry nedoplňuju)")
        return {}
    d = stahni(f"https://www.omdbapi.com/?i={tt}&apikey={klic}")
    return {p: d[k] for p, k in (("hraji", "Actors"), ("scenar", "Writer")) if d.get(k) not in (None, "", "N/A")}


def tvurci(ids):
    """{tt: {hraji, scenar, kamera}}, {tt: [QID režisérů]}"""
    entity_filmu = {}
    for b in davky(ids, 300):
        for r in sparql("SELECT ?i ?f WHERE{VALUES ?i {%s} ?f wdt:P345 ?i}" % " ".join(f'"{t}"' for t in b)):
            entity_filmu.setdefault(r["i"], []).append(r["f"])
    entity = {}
    for b in davky(sorted({q for v in entity_filmu.values() for q in v}), 50):
        entity.update(stahni("https://www.wikidata.org/w/api.php?" + urllib.parse.urlencode(
            {"action": "wbgetentities", "format": "json", "ids": "|".join(b), "props": "claims"}))["entities"])
    lide = {tt: {p: list(dict.fromkeys(x for q in entity_filmu.get(tt, []) for x in hodnoty(entity[q], v)))
                 for p, v in (("hraji", "P161"), ("scenar", "P58"), ("kamera", "P344"), ("rezie", "P57"))}
            for tt in ids}
    for l in lide.values():
        l["hraji"] = l["hraji"][:HERCU]
    j = jmena({q for l in lide.values() for p in POLE for q in l[p]})
    vysledek = {}
    for tt, l in lide.items():
        v = {p: ", ".join(dict.fromkeys(j[q] for q in l[p] if q in j)) or None for p in POLE}
        if len(l["hraji"]) < 3 or not v["scenar"]:
            o = z_omdb(tt)
            if len(l["hraji"]) < 3:
                v["hraji"] = o.get("hraji") or v["hraji"]
            v["scenar"] = v["scenar"] or o.get("scenar")
        vysledek[tt] = v
    return vysledek, {tt: l["rezie"] for tt, l in lide.items() if l["rezie"]}


def filmografie(reziseri, nase):
    """Všechny celovečerní filmy režisérů; `nase` (naše imdbId) tam jsou vždycky, i kraťasy."""
    filmy = {}
    for b in davky(sorted(reziseri), 20):
        for r in sparql('SELECT ?f ?d ?i (MIN(YEAR(?dt)) AS ?y) (GROUP_CONCAT(DISTINCT ?t;separator=" ") AS ?ty)'
                        ' WHERE{VALUES ?d {%s} ?f wdt:P57 ?d; wdt:P345 ?i. FILTER(STRSTARTS(?i,"tt"))'
                        " OPTIONAL{?f wdt:P577 ?dt} OPTIONAL{?f wdt:P31 ?t}} GROUP BY ?f ?d ?i"
                        % " ".join("wd:" + q for q in b)):
            filmy[r["d"], r["i"]] = {"q": r["f"], "y": int(r["y"]) if r.get("y") else None,
                                     "t": {x.rsplit("/", 1)[-1] for x in r.get("ty", "").split()}}
    n = nazvy({f["q"] for f in filmy.values()})
    for f in filmy.values():
        f["n"] = n.get(f["q"])
    return sestav_filmografie(filmy, jmena(reziseri), nase)


def sestav_filmografie(filmy, j, nase):
    letos = date.today().year
    osoby = {}
    for (d, tt), f in filmy.items():
        if tt not in nase and (not f["n"] or not f["y"] or f["y"] > letos or f["t"] & NEFILMY):
            continue
        osoby.setdefault(d, {"jmeno": j.get(d, d), "filmy": []})["filmy"].append([f["n"] or "?", f["y"], tt])
    for o in osoby.values():
        o["filmy"].sort(key=lambda f: (f[1] or 0, f[0]))
    return osoby


def zapis_filmy(cesta, doplnky):
    original = cesta.read_bytes().decode("utf-8")
    d = json.loads(original)
    zmeneno = 0
    for f in d["filmy"]:
        if f.get("imdbId") in doplnky:
            f.update(doplnky[f["imdbId"]])
            zmeneno += 1
    if not zmeneno:
        return
    bez = lambda s: [{k: v for k, v in f.items() if k not in POLE} for f in s["filmy"]]
    assert bez(json.loads(original)) == bez(d), "Změnilo se něco navíc — nezapisuju."
    text = json.dumps(d, ensure_ascii=False, indent=2) + ("\n" if original.endswith("\n") else "")
    if "\r\n" in original:
        text = text.replace("\n", "\r\n")
    cesta.write_text(text, encoding="utf-8", newline="")
    print(f"{cesta.name}: doplněno {zmeneno} filmů")


def zapis_filmografie(obsah):
    obsah = {"osoby": dict(sorted(obsah["osoby"].items())), "filmy": dict(sorted(obsah["filmy"].items()))}
    # jeden režisér = jeden řádek: malý soubor a přitom čitelný git diff
    radky = lambda o: ",\n".join(f"{json.dumps(k)}:{json.dumps(v, ensure_ascii=False, separators=(',', ':'))}"
                                 for k, v in o.items())
    FILMOGRAFIE.write_text('{"osoby":{\n' + radky(obsah["osoby"]) + '\n},"filmy":{\n' + radky(obsah["filmy"]) + "\n}}\n",
                           encoding="utf-8", newline="\n")


def main(zadane):
    vse = [f for s in SOUBORY for f in json.loads(s.read_text(encoding="utf-8"))["filmy"]]
    ids = sorted({f["imdbId"] for f in vse if f.get("imdbId") and (f["imdbId"] in zadane if zadane else "hraji" not in f)})
    if not ids:
        print("Není co doplňovat.")
        return
    print(f"Doplňuju {len(ids)} filmů…")
    doplnky, rezie = tvurci(ids)
    for s in SOUBORY:
        zapis_filmy(s, doplnky)
    stare = json.loads(FILMOGRAFIE.read_text(encoding="utf-8")) if FILMOGRAFIE.exists() else {"osoby": {}, "filmy": {}}
    stare["filmy"].update(rezie)
    qid = {q for v in rezie.values() for q in v}
    if qid:
        stare["osoby"].update(filmografie(qid, {f["imdbId"] for f in vse if f.get("imdbId")}))
    zapis_filmografie(stare)
    for tt in ids:
        f = next(f for f in vse if f.get("imdbId") == tt)
        print(f"  {f['nazevCz']}: " + " | ".join(f"{p}: {(doplnky[tt][p] or '—')[:60]}" for p in POLE))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(set(sys.argv[1:]))
