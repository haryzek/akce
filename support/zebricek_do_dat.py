"""Zrcadlo Bobova žebříčku pro mobil: local/akce-zaloha.json → data/zebricek.json.

Použití:  python support/zebricek_do_dat.py

Proč: žebříček, kotvy, viděno, srdíčka i koš žijí v localStorage prohlížeče
na desktopu (appka do JSONu psát neumí). Mobil je proto neznal a ukazoval jen
AI skóre. Tenhle skript vezme poslední zálohu (Bob ji ukládá šipkou dolů do
local/) a zapíše ji do data/, kam ji GitHub Pages nasadí spolu s appkou.
Appka ji pak na dotykových zařízeních (mobil = "na koukání") načte jako
zrcadlo — viz nactiZrcadloZebricku() v js/app.js.

Pozor: data/ je veřejné (GitHub). Jde ven jen to, co je v záloze — ID filmů,
pořadí a čísla. Do zálohy samotné skript nikdy nezapisuje.
"""
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

KOREN = Path(__file__).resolve().parent.parent
ZALOHA = KOREN / "local" / "akce-zaloha.json"
VYSTUP = KOREN / "data" / "zebricek.json"

POLE = ("oblibene", "videno", "zebricek", "zebricekSkore", "zebricekDruh",
        "cekarnaPrijate", "smazane")


def main():
    if not ZALOHA.exists():
        sys.exit(f"Záloha {ZALOHA} neexistuje — ulož ji v appce (šipka dolů, desktop).")
    z = json.loads(ZALOHA.read_text(encoding="utf-8"))
    verze = z.get("exportovanoAt")
    if not verze:
        sys.exit("Záloha nemá exportovanoAt — není to záloha z appky?")
    vystup = {"typ": "zrcadlo-zebricku", "verze": verze}
    for k in POLE:
        vystup[k] = z.get(k) or ([] if k not in ("zebricekSkore", "zebricekDruh") else {})
    VYSTUP.write_text(json.dumps(vystup, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    stari = datetime.now(timezone.utc) - datetime.fromisoformat(verze.replace("Z", "+00:00"))
    print(f"Zapsáno {VYSTUP.name}: žebříček {len(vystup['zebricek'])}, kotvy {len(vystup['zebricekSkore'])}, "
          f"viděno {len(vystup['videno'])}, koš {len(vystup['smazane'])}, srdíčka {len(vystup['oblibene'])}.")
    print(f"Záloha je z {verze} (stará {stari.days} dní {stari.seconds // 3600} h)"
          + (" — jestli jsi od té doby řadil, ulož ji znovu." if stari.days >= 1 else "."))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
