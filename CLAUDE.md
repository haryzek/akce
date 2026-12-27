# CLAUDE.md — projekt "akce"

## Co stavíme a proč

Statická webová appka, která zobrazuje **kulturní akce v Praze** filtrované podle mého (Bobova)
osobního vkusu. Appka je **tupý renderer** — čte hotové JSON soubory a hezky je zobrazuje.
**Žádné AI, žádné API volání, žádný build, žádný framework.** Čistá vanilla HTML/CSS/JS.

Prototyp a první typ akce = **filmy v pražských (hlavně artových) kinech.** Další typy akcí
(kvízy, koncerty, přednášky…) se přidají později stejným systémem = další JSON soubory.

## Architektura

```
akce/
├── index.html               # jediná stránka, vanilla, žádný build
├── css/style.css            # styly
├── js/app.js                # renderer + filtry + řazení
├── favicon.svg, favicon-32.png, apple-touch-icon.png, manifest.json,
│   icons/icon-192.png, icon-512.png  # ikonky appky (žlutý pás na tmavém
│   pozadí — tvar 1:1 podle IKONA_PAS v app.js); PNG vygenerované jednorázově
│   přes Pillow ze samých obdélníků (žádné křivky), ne ručně kreslené
├── data/                    # HOTOVÉ JSONy pro appku (jde na GitHub Pages)
│   ├── filmy.json           # plní Cowork/ChatGPT (viz kontrakt níže)
│   ├── vystavy.json         # plní Cowork (viz kontrakt níže)
│   ├── picovinky.json       # RAW přímo ze scraperu (jediný typ BEZ AI kroku)
│   └── …                    # časem kvizy.json, koncerty.json atd.
├── scraper/                 # Python nástroj: web → RAW JSON (NEjde na Pages)
│   ├── scrapni.bat          # spouštění na dvojklik (zeptá se od–do)
│   ├── run.py               # runner: sběr → dedup → zápis
│   ├── common.py            # RAW kontrakt (14 polí) + zápis souboru
│   ├── dedup.py             # deduplikace napříč zdroji (generická)
│   ├── scrapers/            # jeden modul = jeden zdroj (prague_vystavy.py…)
│   └── output/              # RAW JSONy — meziprodukt, NEpro appku
├── support/
│   └── esteticky-profil.md  # Bobův profil pro AI výběr (čte ho Cowork)
├── cowork_prompt_kina.md    # prompt pro výběr/skórování filmů (ChatGPT)
├── cowork_prompt_vystavy.md # prompt pro výběr/skórování výstav (Cowork)
├── cowork_prompt_psychoterapie.md # prompt pro odborné akce pro terapeuty (Cowork)
├── cowork_prompt_psychoterapie_verejnost.md # prompt pro psychoterapeutické akce
│                            #   pro veřejnost (sebezkušenostní kurzy; vylučovací
│                            #   dvojče odborného promptu — hraniční akce → veřejnost)
└── CLAUDE.md
```

- **Jedna URL** (GitHub Pages), jedna appka, více JSON souborů (jeden na typ akce).
- Appka na startu načte všechny dostupné JSONy ze složky `data/` (seznam v `ZDROJE_DAT`
  v `js/app.js`; neexistující soubory se tiše přeskočí).
- Deploy: **GitHub Pages** (proto veřejná URL dostupná i z mobilu).
- Složky `scraper/` a `support/` jsou nástroje/podklady — leží v repu, ale appka je nepoužívá.

## Data flow (důležité pro pochopení celku)

Celý řetěz stojí na oddělení **tupých spolehlivých** dílů (scraper, appka) od **chytrého
nespolehlivého** (AI výběr). Každý dělá jednu věc pořádně:

```
1. SCRAPER (Python, scraper/)
   Bob zadá rozmezí datumu → scrapery zkopnou vhodné weby → RAW JSON per typ akce
   (scraper/output/vystavy.json …). Víc zdrojů se slévá do jednoho souboru a DEDUPLIKUJE.
        ↓
2. COWORK / ChatGPT (chytrý krok, prompt v repu)
   Vezme RAW JSON + Bobův estetický profil (support/) → vyčistí balast, oskóruje podle
   vkusu, přečistí popisy → uloží HOTOVÝ JSON do data/ (1:1 na kontrakt níže).
        ↓
3. APPKA (statická, GitHub Pages)
   Načte JSONy z data/, tupě renderuje. Žádné AI, žádné API.
        ↓
   Bob otevře URL (i z mobilu) a kouká.
```

Appka v tomhle flow **nedělá nic chytrého** — jen renderuje hotová data. Research/scrape dělá
Python, výběr a skórování dělá AI krok podle promptů (`cowork_prompt_kina.md`,
`cowork_prompt_vystavy.md`). Prompty jsou **kontrakt** — appka musí umět zobrazit přesně tu
strukturu, kterou generují (viz níže).

**Stav (2026-08):** kompletně běží filmy, výstavy, klasika (vážná hudba), Jazz&Blues (klubová
scéna), divadlo, party, odborné akce pro psychoterapeuty i psychoterapeutické akce pro
veřejnost (sebezkušenostní kurzy a skupiny — typ `verejnost_psychoterapie`, zdroj Centrum
Lávka) end-to-end. Filmy plní Bobův vychytaný
ChatGPT prompt (ručně), zbytek Cowork prompty nad RAW ze scraperu. Dva zdroje mají **party**
(ra.co + goout.net) i **výstavy** (prague.eu + goout.net), **psychoterapie** jich má sedm
(profesní organizace + vzdělavatelé, viz níže). Navíc běží **píčovinky** (malé komunitní
akcičky — open mic, kvízy, workshopy; zdroje cozebar.cz + thirdcoastpizza.cz + greendoors.cz
+ zizkovsiska.cz, každý zdroj = jednotlivá hospoda, akce se nepřekrývají) — jediný typ
**bez AI kroku**: RAW ze scraperu jde rovnou do `data/picovinky.json` a runner ho tam po
scrapu **kopíruje automaticky** (`PRIMO_DO_DATA` v `run.py`; viz odchylky u
`cozebar_picovinky.py` níže). Další typy
akcí = nový scraper + nový prompt (postup viz existující scrapery — prague.eu klony, goout jako
vzor JSON-API zdroje, ra.co jako vzor GraphQL zdroje).

## Scraper (Python nástroj, `scraper/`)

Čistá vanilla Python (`requests` + `beautifulsoup4` + `tzdata`, `requirements.txt`). Účel: vytáhnout
akce do **RAW JSONu** — buď z HTML webů s čitelnou URL (prague.eu), nebo z veřejného JSON API
agregátoru (goout.net). Každý zdroj = jeden modul, mechaniku si řeší po svém, výstup je stejný RAW kontrakt.

- **Spuštění:** Bob dvojklikne `scrapni.bat`, zadá rozmezí `DD-MM-YYYY` (max ~1 měsíc),
  ono doinstaluje závislosti a spustí `run.py`. Výstup padá do `scraper/output/<typ>.json`.
- **Rozšiřitelnost:** jeden zdroj = jeden modul v `scraper/scrapers/` s `TYP_AKCE`, `ZDROJ`
  a funkcí `scrape(od, do)`. Přidat zdroj = nový modul + řádek v `SUBSCRAPERY` v `run.py`.
  Runner slévá všechny zdroje stejného typu do jednoho souboru.
- **Dedup** (`dedup.py`) je generický, běží po sběru per typ: sloučí stejnou akci z víc
  zdrojů (přísný práh na názvy odolný vůči různé délce + shoda datumu/místa), prázdná pole
  doplní z ostatních, `zdroj` → `zdroje` (list). Cíl: do AI kroku jdou desítky, ne stovky.
  Shoda názvu (`_nazev_shoda`) bere **maximum z containmentu a znakového ratia** (každá
  metrika chytá jiný typ rozdílu) a porovnává **kmeny slov** (`_kmen` uřízne českou koncovku,
  ať „Muzeum Karla Zemana" potká „Stálá expozice Muzea Karla Zemana").
  Má **agresivní profily** (`deduplikuj(polozky, profil="party")`), zapínané per typ přes
  `PROFIL_DEDUP` v `run.py` — dnes jen `party`. Profil přidává druhou cestu ke sloučení:
  *místo + konkrétní den + aspoň jedno výrazné společné slovo* (nebo podobnost názvu ≥ 0.5).
  Proč: RA a goout dávají téže klubovce různě dlouhý název („Poseidon" vs „POSEIDON:
  Paralich, TRANSmisia, …") a přísný práh je nespojí. Dva guardy proti přestřelení —
  `GENERICKA_SLOVA` (aby „techno"/„night" samo nespojilo dvě párty) a `SATELITNI_SLOVA`
  (aby se afterparty neslila s hlavní akcí: „Ben Böhmer LIVE" vs „Ben Böhmer Afterparty").
  **Výstavy profil schválně nemají** — zkoušený tolerantnější práh (0.62 + povinné místo
  i překryv trvání) přidal na reálných datech 4 sloučení a všechna byla chybná („Hornictví"
  + „Hutnictví" v NTM). Výstavy mají krátké popisné názvy, které si jsou v jedné instituci
  přirozeně podobné. Nedávej jim profil, přísné pravidlo tu stačí.
- **RAW kontrakt** (14 polí, každé nullovatelné): hlavička `typAkce`, `scrapedAt`,
  `obdobiOd`, `obdobiDo` + pole `polozky[]` s `zdroj`, `nazevCz`, `nazevOrig`, `autor`,
  `zanr`, `datumOd`, `datumDo`, `cas`, `misto`, `adresa`, `url`, `cena`, `thumbnail`, `popis`.
- Zdroje **prague.eu** (server-side HTML, čtou i detail akce): `prague_vystavy.py` (výstavy),
  `prague_koncerty.py` (klasika, kat. „klasická hudba"), `prague_jazzblues.py` (Jazz&Blues, kat.
  „klubová scéna" — převážně jazz/soul/blues). Koncertní scrapery jsou si datově blízké
  (jednorázová/vícetermínová akce, bez hodnocení, thumbnail) → novej stejný typ se klonuje
  z nejbližšího a mění se jen `TYP_AKCE` + `BASE` URL.
- Zdroj **goout.net** (`goout_divadlo.py` = divadlo `categories[]=play`, `goout_party.py` = party
  `categories[]=clubbing`, `goout_vystavy.py` = výstavy `categories[]=exhibitions`): jiná mechanika — goout je Nuxt SPA, která si program tahá z veřejného
  JSON API (`/services/entities/v1/schedules`), a scraper volá ten endpoint napřímo. Tři odlišnosti
  od prague.eu: (1) **stránkování kurzorem** `meta.nextScrollId` (ne číslo strany; `offset` API
  ignoruje); (2) **datumový filtr serverově** přes `after`/`before` v ISO UTC (Bobovo okno se přes
  `zoneinfo` Europe/Prague převede z pražského času → proto `tzdata`); (3) **intra-zdroj dedup přímo
  v subscraperu** — API vrací `schedules` (jednotlivé termíny), jedna akce = N repríz, ale všechny
  sdílí `relationships.event.id` → seskupí se podle něj do jedné položky s polem `terminy`
  (deterministicky přes ID, ne fuzzy). Data jsou JSON:API-like: `schedules[]` + `included`
  (events/venues/images/performers) klíčované ID. Cloudflare goout nevadí, stačí realistický
  User-Agent. Pozn.: některé kategorie (clubbing) vrací i termíny mimo `after`/`before` okno —
  `goout_party.py` proto navíc lokálně filtruje termíny přes okno (guard `_v_okne`). Nový goout typ
  = klon nejbližšího `goout_*` se změnou `categories`/`tags` + mapování.
- **`goout_vystavy.py`** (druhý zdroj výstav vedle prague.eu). Odchylky od ostatních goout
  scraperů, první tři plynou z toho, že výstava trvá měsíce, kdežto párty jeden večer:
  (1) **`grouped=true`** — zásadní,
  protože výstava má vlastní `schedule` na KAŽDÝ otevírací den, takže s `grouped=false` vrátí
  stránka 50 záznamů = jedna jediná výstava (s `true` je to ~48 různých); (2) **trvání se bere
  z `event.attributes.schedulesRange`** ({first,last}), ne ze `schedule.startAt/endAt` — grouped
  schedule nese často jen ten jeden den, co spadl do okna, a appka filtruje výstavy překryvem
  trvání, takže useknutý rozsah by ji rozbil; (3) **filtr doprovodného programu** (`_je_balast`) —
  goout pod `exhibitions` vede i komentované prohlídky, workshopy, dětské dny a vstupenky
  („Roční členství Kunsthalle Praha"), filtr je konzervativní a zbytek dočistí Cowork prompt
  (poznávací znamení: `datumOd` == `datumDo`); (4) **stálé expozice pryč** přes
  `schedule.attributes.isPermanent` — dvě třetiny toho, co goout vede pod výstavami, jsou
  trvalky (Loreta, Muzeum Karla Zemana, Zoo Mořský Svět), Bobovi jde o aktuální dění.
  **Druhá pojistka `je_trvalka()` v `common.py`** (trvání ≥ 365 dní): goout `isPermanent`
  nedává spolehlivě (ATLAS běží 4 roky a označený není) a **prague.eu žádný takový příznak
  nemá vůbec**, proto ji používají oba scrapery výstav. V `prague_vystavy.py` je schválně
  *před* dotažením detailu, ať se na trvalku zbytečně nejezdí. Práh má rezervu — nejdelší
  legitimní výstava v reálných datech měla 178 dní;
  (5) **žánrový filtr lokálně, ne v API** (`ZANRY_BOB` + `_zanr_sedi`) — Bob chce jen výtvarné
  žánry (na webu `?genres=…`), ale serverový `tags[]` whitelist použít NELZE: pětina dočasných
  výstav nemá vyplněný žádný tag a whitelist by je zahodil, přičemž jsou to zrovna ty nejlepší
  (Kentridge, Petrbok, Bienále, Vytiska). Pravidlo je proto **„má Bobův žánr NEBO nemá žádný"**;
  bonusem vypadne balast, co se z názvu pozná špatně (`in_city_guided_tour`, `workshop`,
  `for_children_*`). Navíc `exhibitionMeta.curator` → `autor`.
  Dohromady tyhle filtry srazí goout z 220 na ~40 položek a RAW z 4455 na 2345 řádků.
- Zdroj **ra.co** (`ra_party.py` — Resident Advisor, druhý zdroj typu `party` vedle goout).
  Třetí mechanika v repu: ra.co je Next.js SPA s nekonečným scrollem, ale program tahá
  z **veřejného GraphQL endpointu** `POST https://ra.co/graphql` — scraper ho volá napřímo,
  bez cookies a tokenu, stačí realistický User-Agent (DataDome na endpoint nesahá). Praha =
  `areaId 451` (z `__NEXT_DATA__` na /events/cz/prague). Proti goout je to jednodušší:
  **stránkování je normální číslo strany** (`page`/`pageSize` + `totalResults`) a **datumový
  filtr je serverový a spolehlivý** (`filters.listingDate: {gte, lte}` v `YYYY-MM-DD`),
  takže lokální guard netřeba. Popis (`content`), cena, žánry i adresa jdou **rovnou
  v listingu** — detail akce dotahovat netřeba. Dvě pasti: (1) RA `cost` je volný text bez
  konzistentní měny („300", „33", „80€", „??") → `_cena()` pouští dál jen to, z čeho jde měna
  poznat, zbytek zahodí a nechá doplnit dedupem z goout; (2) popisy jsou **anglicky** a mívají
  na konci provozní přílepky (set-times, ceníky, safe-space kodexy) → řeší Cowork prompt,
  který je překládá do češtiny a přílepky vyhazuje.
- Typ **odborne_psychoterapie** (odborné akce pro terapeuty — semináře, webináře, supervize,
  konference; NE výcviky, výuka ani členské schůze): **sedm zdrojů, sedm mechanik**, sdílená
  logika (parsování českých datumů z volného textu, okno, filtry výcviků/dlouhodobých akcí,
  odhad žánru) žije v `scrapers/psychoterapie_common.py`. Zdroje:
  `czap_psychoterapie.py` (ČAP — Wild Apricot, server-side HTML se sémantickými třídami
  `eventInfo*`; filtruje „setkání" = členské schůze), `cspap_psychoterapie.py` (ČSPP —
  WordPress plugin The Events Calendar má **veřejné REST API** `/wp-json/tribe/events/v1/events`
  se serverovým datumovým filtrem; filtruje „UZAVŘENÁ AKCE"), `csp_psychoterapie.py`
  (ČSP psychoanalyza.cz — TEC klon ČSPP, půjčuje si z něj `stahni_tec`/`preved_event`;
  agresivně filtruje „Výuka PI" a „KURZ IKP" = výuka institutu), `pvsps_psychoterapie.py`
  (PVŠPS víkendovky — e-shop výpis `div.item` + stránkování `?productlist_page=N` + detail
  pro místo/cenu/popis; past: obsazené semináře na konci výpisu nemají datum → bez termínu
  i na detailu se zahazují, jinak by lezly do každého okna), `cps_psychoterapie.py`
  (ČPS ČLS JEP psychoterapeuti.cz — Joomla blog, VOLNÝ text; datumy/čas/místo/cena se loví
  regexy, jednotky akcí), `akp_psychoterapie.py` (AKP — Google Sites, jedna akce = jeden
  `<section>` s `<h2>`; past: datumy rozlámané přes `<span>`y „2 . 12 .20 26" → `najdi_datumy`
  toleruje mezery uvnitř), `ipvz_psychoterapie.py` (IPVZ — React SPA, ale program jede z
  veřejného JSON API `portal.ipvz.cz/api/v1/portal/educationEventTerms/list?studyDepartmentId=58`
  = katedra klinické psychologie, vrací vše naráz; termíny téže akce se grupují podle názvu
  do `terminy`, URL detailu se skládá `{id}-{slug}`; filtruje zkoušky/testy).
  Scraper filtruje jen tvrdé jistoty, jemné rozhodování (povinná specializační výuka, akce
  pro laiky, KBT vs. psychodynamika) dělá `cowork_prompt_psychoterapie.md`. Osmý zdroj je
  **Lávka** (viz níže), která krmí odborné i typ `verejnost_psychoterapie`.
- Zdroj **centrum-lavka.cz** (Psychoterapeutické centrum Lávka) — čtvrtá mechanika v repu:
  **„univerzální lovec stop"**. WordPress/Gutenberg bez kalendářního pluginu, akce jsou ručně
  nasekané odstavce po různu na podstránkách, submenu se může kdykoli přeskládat. Proto se
  z homepage vyparsuje celé `ul.menu`, prolezou se VŠECHNY interní odkazy a na každé stránce
  se hledá kotva **„Termín:"/„Termíny:"** (jediný konzistentní vzor webu; kolem ní bývá
  Lektor:/Místo:/Cena:). Stránka bez kotvy nic nedá — tím se samy vyfiltrují kontakty a
  články. Jádro v `lavka_common.py` + cache per okno; DVĚ tenké obálky (`lavka_psychoterapie`,
  `lavka_verejnost`) vracejí STEJNÝ kompletní seznam do dvou typů akcí — rozdělení odborné
  vs. veřejnost dělají až Cowork prompty (přísně vylučovací, hraniční akce → veřejnost).
  Pasti: datumy jsou SLOVNÍ česky („30. říjen – 1. listopad 2026", rok se u rozsahů dědí
  zprava) → `najdi_datumy_slovni` v `psychoterapie_common.py`; na stránkách visí mrtvoly
  z minulých let (okno filtruje per interval, jinak by prosákly do `terminy`); paralelní
  běhy kurzu („Mindfulness skupina | ÚTERÝ…" vs „| STŘEDA…") slévá intra-zdroj dedup
  `_sluc_varianty` do jedné položky s `terminy` — generický dedup by je slil taky, ale
  zahodil by termín i čas druhé varianty; SCHVÁLNĚ se nepoužívá `je_vycvik` ani
  `je_dlouhodoba` („Základní výcvik mindfulness" je 8týdenní kurz, který Bob chce).
- Typ **picovinky** (`cozebar_picovinky.py` — bar Cože? na Letné, malé komunitní akcičky:
  open mic, kvízy, workshopy, slowdating). Nejjednodušší mechanika v repu: server-side HTML,
  jedna stránka (`article.event`), žádné stránkování ani detaily. **Zásadní odchylka: typ nemá
  AI krok** — žádný Cowork prompt, RAW jde rovnou do `data/picovinky.json`, appka je přímý
  konzument. Z toho plynou dvě věci: (1) **datumy se píšou tečkově `DD.MM.YYYY`** (appkový
  formát, ne pomlčky RAW kontraktu — `parsujDatum()` v appce umí jen tečky); (2) **opakované
  akce se grupují podle názvu do `terminy` už v subscraperu** — nejde jen o hezčí kartu:
  všechny akce baru sdílí stejné místo, takže generický dedup by stejnojmenné večery
  („Open mic/Jam" každý pátek) slil do jednoho a termíny navíc zahodil. Pasti zdroje: datum
  bez roku (dopočítá se tak, aby padlo do okna — okno je zároveň filtr), rozbité formáty času
  („27. 6.00:00", čas 00:00 = neuvedeno), popis neexistuje — delší názvy ho mají nacpaný
  v sobě za pomlčkou → heuristický odsek do `popis` (práh 30 znaků), „ZAVŘENO: Privátní akce"
  se filtruje. Vlastní obrázky akce nemají → všechny dostávají hero fotku baru
  (`assets/hero.jpg`; je na výšku, 16:9 box karty si ji ořízne). V appce je typ normální
  termínový (akcent růžová) + skóre a fix popis natvrdo podle druhu akce (viz kontrakt níže).
- Druhý zdroj píčovinek **`thirdcoast_picovinky.py`** (thirdcoastpizza.cz — týdenní „Under
  the Sauce Pub Quiz" v Third Coast Pizza na Žižkově). Jedna akce pořád dokola (každou
  středu), ale Bob ji chce vidět kvůli pauzám/prázdninám; občasná speciální edice („Under
  the Rainbow Pub Quiz") se grupováním podle názvu oddělí do vlastní karty. Next.js SSR →
  čitelné HTML: sekce „Upcoming Dates", termín = `<a>` s `<h3>` názvem a anglickým datem
  s rokem („Wednesday, 22 July 2026"). Pasti: og:image vede na S3 s **podepsanou URL**
  (X-Amz-Signature expiruje!) — bucket je ale veřejný, podpisový query string se uřízne;
  cena se loví regexem `\d+ Kč` z textu stránky; popis se schválně nescrapuje (jen anglický
  marketing) → null doplní appka fix textem podle druhu.
- Třetí zdroj píčovinek **`greendoors_picovinky.py`** — ATYP, „hlídač open miců" v Café
  Na půl cesty (Green Doors, Centrální park Pankrác). Kavárna má v programu koncerty všeho
  druhu, ale scraper vysává JEN open mic: filtr na klíčová slova (`KLICE_OPEN_MIC`:
  openmic/openstage/otevřený mikrofon, porovnává se bez diakritiky a bez mezer/pomlček)
  a **jen v NÁZVU akce, nikdy v popisu** — v popisech účinkujících se běžně píše „znát
  z našich open miců" a match přes popis by vysával obyčejné koncerty. **0 akcí = normální
  stav** (open mic zrovna nepořádají), ne chyba. WordPress server-side HTML, `section#program`,
  český měsíc bez roku (rok se dopočítá z okna), popis se ořezává o sponzorský boilerplate,
  cena regexem („vstupné dobrovolné" / `\d+ Kč`), fix fotka kavárny z galerie landing page.
  Parsování je otestované injektovanou fake akcí (v živém programu open mic nebyl).
- Čtvrtý zdroj píčovinek **`zizkovsiska_picovinky.py`** — druhý ATYP: open mic KAŽDÉ úterý
  20:00 v Žižkovšišce, ale stránka je statická Wix vizitka bez termínů. Scraper termíny
  **generuje** (všechna úterý v okně → `terminy`) a dělá jen **existenční kontrolu**: stránka
  vrací 200 a v textu se pořád mluví o open micu v úterý (guard proti přepnutí URL na jiný
  obsah). Kontrola neprošla / síť spadla → 0 akcí a akce z appky sama zmizí („každé úterý,
  dokud stránka žije"). Popis null → fix text appky, thumbnail živě z og:image (wixstatic).
- ČSFD je za antibotem, program filmů se bere jinudy (Bobův ChatGPT prompt z ČSFD XLS).

## JSON kontrakt — filmy

Soubor `data/filmy.json`. Struktura (appka na ni musí sedět 1:1):

```json
{
  "typAkce": "filmy",
  "vygenerovanoAt": "2026-07-04T14:32:00",
  "obdobiOd": "04.07.2026",
  "obdobiDo": "18.07.2026",
  "filmy": [
    {
      "nazevCz": "string",
      "nazevOrig": "string",
      "rezie": "string",
      "zanr": "string",
      "popis": "string (1-2 věty, bez spoilerů)",
      "trailerUrl": "string (odkaz na YouTube trailer, libovolná podoba) nebo null",
      "hodnoceni": {
        "imdb": 7.2,
        "metacritic": 78,
        "rottenTomatoes": 85,
        "vazenePrumer": 74.5,
        "poznamkaHodnoceni": "string nebo null"
      },
      "estetickeSkore": 8,
      "duvodSkore": "string",
      "vlastniRecenze": "string, 3-5 vět bez spoilerů",
      "specialniProjekce": false,
      "specialniPopis": "string nebo null",
      "projekce": [
        {"datum": "10.07.2026", "cas": "20:00", "misto": "Kino Aero", "odkaz": "https://…"}
      ]
    }
  ]
}
```

Veřejná hodnocení chodí **výhradně z OMDb API** (`omdbapi.com/?i=<imdbId>`, klíč zdarma).
Z toho plyne, co v polích reálně je: `rottenTomatoes` je **Tomatometer** (kritici, 0–100),
`metacritic` je **Metascore** (kritici, 0–100), `imdb` je běžný rating (0–10). Uživatelské
varianty (RT Audience, MC User) OMDb nevrací a scrapovat je nechceme — proto v kontraktu
nejsou. ČSFD taky ne (je za antibotem), pole `csfd` bylo zrušené.

Cesta k číslům: AI krok najde **IMDb ID** přes suggest endpoint
`v2.sg.media-imdb.com/suggestion/…` (bez klíče, CORS, ověřeno; ID se matchuje na rok
i typ) a tím ID se OMDb zeptá. Past: `imdb.com/title/…` vrací **403 na datacentrové IP**,
takže rating se odtamtud tahat nedá — proto OMDb, ne scrape.

Vážené skóre `vazenePrumer` počítá AI krok z vah: **IMDb 50 %, Metacritic 30 %,
Rotten Tomatoes 20 %** (IMDb se převede na 0–100 ×10; chybějící zdroj = váhy se normalizují
jen podle dostupných; žádný zdroj = null). Appka ho jen zobrazuje, nepočítá.

Pozn.: **jeden film = jedna karta**, ale může mít **více projekcí** (pole `projekce`) —
různá kina, různé časy. Nezobrazovat stejný film víckrát. Pole `odkaz` u projekce (odkaz na
program kina) appka renderuje jako proklik z názvu kina, když je vyplněné.

## Filmotéka — „filmy na doma" (`data/filmy_doma.json`)

Samostatný pohled **mimo běžné filtry a typy akcí**: referenční žebříček ~3100 filmů
z films101.com oskórovaných podle Bobova profilu (jednorázový AI výstup, ne scraper).
Zapíná se ikonkou filmového pásu v rychlých volbách (přepínač jako srdíčko/hvězda,
třída `.pas`, stav `REZIM_DOMA` + `body.rezim-doma`). V režimu se schovají typ, řazení,
datumy i datumové zkratky; srdíčko, hvězda a pás zůstávají.

JSON má tvar filmového kontraktu s odchylkami: navíc `rok` a `hodnoceni.films101`
(škála 0–5), veřejná hodnocení jsou null, `projekce` prázdné, text je (dočasně) jen
v `duvodSkore` — appka ho renderuje jako popis (fallback na `popis`). Karta
(`vykresliKartuFilmuDoma`, třída `karta-doma`): **kolečko = estetické skóre** (Bobovo
ze žebříčku, jinak AI `estetickeSkore`), **žlutý řádek = `vazenePrumer`** (zaokrouhlený)
+ f101 (čekárna IMDb); meta řádek je „režie · rok". Kolečko, řazení i hvězda tak jedou
podle stejného čísla (dřív bylo v kolečku `vazenePrumer` a řadilo se podle skóre — mátlo).

Zásadní pro výkon: soubor má **3+ MB**, proto **není v `ZDROJE_DAT`** a stahuje se
líně až při prvním zapnutí režimu (`nactiFilmyDoma`); renderuje se po dávkách 100 karet
přes **infinite scroll** (zarážka `#doma-zarazka` + `DOMA_OBSERVER`, předstih 1200px).
Thumbnaily trailerů jsou `<img loading="lazy">` (ne background-image), takže se stahují
až u viewportu. Fulltext (`#hledani-doma`) hledá substring bez diakritiky
v předpočítaném řetězci název+režie+rok+žánr — schválně bez rozlišování polí.
Výjimka jsou roky. Rozmezí let „1950-1960" (i s en-dash/mezerami, prohozené meze se
srovnají) se z dotazu vyloupne jako číselný filtr roku (`rozeberDotazDoma`),
zbytek jede dál substringem → funguje i „bergman 1950-1960".
Holý rok `1968` = pětiletka 1968–1972 **nebo** číslo v názvu (jinak by „2001" nenašlo
Vesmírnou odyseu); `"1968"` v uvozovkách (i „ “) = přísně jen ten rok. Holá čísla mimo
1900..příští rok (2046, Blade Runner 2049) zůstávají obyčejný text.
**Čárka = A ZÁROVEŇ** („cekarna, serial", „dokument, war"): každý kus musí sedět.
Kus, který je přesně slovem druhu (`DRUH_SLOVA`: film/filmy, seriál/y, dokument/y,
dokumentární…), nefiltruje substringem, ale podle **druhu** položky (`druhFilmuDoma`,
předpočítaný `druh` vedle `hledaci`): seriál = žánr začíná „Seriál" (dává ho čekárna),
dokument = žánr obsahuje „Documentary" (data jsou anglicky, proto by holé „dokument"
substringem nic nenašlo), jinak film. Seriál má přednost (dokumentární seriál = seriál).
Substring u „film" by chytal i žánry Film-Noir / Period Film, proto to oddělení.
Víc druhů v dotazu = NEBO.
Srdíčka mají prefix `filmy_doma::`, takže watchlist se nemíchá s oblíbenými z kin.
**Kostka** (`#zamichat-doma`, třída `.kostka`, jen v režimu doma) zamíchá filmotéku
náhodně (Fisher–Yates, stav `ZAMICHANO`, jen runtime), druhý klik vrátí řazení podle
skóre; `seradFilmyDoma` zamíchané pořadí nepřepisuje (ani při dudlíku). Filtry jedou
dál nad zamíchaným pořadím — hvězda + kostka = náhodný výběr ze špičky.

**Přeskórování ze žebříčku** (projektový skill **`/preskoruj`**, `.claude/skills/preskoruj/`):
AI `estetickeSkore` filmotéky i čekárny se učí z Bobova žebříčku. Rituál: Bob uloží zálohu
→ `preskoruj.py zebricek` spočítá jeho čísla (kotvy + dopočet, 1:1 s appkou) → čerstvý agent
vyčte profil jen ze žebříčku do bloku `<!-- ZEBRICEK-PROFIL -->` v `support/esteticky-profil.md`
(filmovou část profilu Bob už nepíše sám; nad blokem zůstává metoda „Jak odhadovat skóre")
→ volitelně test naslepo (výsledky v `support/preskoruj-historie.md`) → `davky` → agent
na dávku → `slij` zapíše jen `estetickeSkore` s kontrolou, že se nic jiného nezměnilo.
Skóre = jak se to bude líbit Bobovi (sousedi ze žebříčku), ne kvalita/kánon. Do žebříčku,
kotev ani zálohy AI nikdy nesahá. Rytmus: ~každých 20 nových filmů v žebříčku. První kolo
2026-11-16 (95 filmů, 19 kotev): starý odhad přestřeloval o +17, test naslepo chyba ~13.
Pozor: `duvodSkore` texty zůstávají z původního skórování a ke skóre nemusí sedět.

**Čekárna** (`data/filmy_doma_pridane.json`): filmy, které si Bob přidává sám (chce je
vidět, nebo je viděl a chce je v žebříčku). Plní je projektový skill **`/cekarna`**
(`.claude/skills/cekarna/` — `SKILL.md` = postup, `cekarna.py` = mechanika: IMDb suggest →
OMDb hodnocení + vážený průměr → kandidáti traileru z YouTube ověření přes oEmbed;
texty, skóre a dobovou zátěž dopisuje Claude podle profilu). Vstup je `support/cekarna.txt`
(film na řádek, rok volitelně, případně natvrdo `tt…` ID). OMDb klíč je v uživatelské
proměnné prostředí `OMDB_KEY`, NIKDY v repu. Tvar = kontrakt filmotéky + `imdbId`,
`pridanoAt` a reálná OMDb hodnocení (`imdb`/`metacritic`/`rottenTomatoes`) místo
`films101`; `nazevOrig` je anglický OMDb titul jako u zbytku filmotéky (stojí na něm ID
srdíček a lookupy), `nazevCz` český název. Appka soubor stahuje v `nactiFilmyDoma` spolu
s filmotékou (chybějící = nic), přilepí ho, filmy se stejným ID jako ve filmotéce
přeskočí a dá jim příznak `cekarna` jen v paměti → štítek „čekárna" na kartě, místo f101
ukáže IMDb. Slovo `cekarna` je v hledacím řetězci, takže hledání „cekarna" = jen přídavky.
Obdobně **příznak `cesky: true`** (česká/československá produkce — u čekárny podle OMDb
Country, ve filmotéce ručně u 9 filmů jako Marketa, Sedmikrásky, Kolja; Formanovy
americké filmy NE) přidá do hledacího řetězce „cesky ceske cesko" → hledání „český".
Čekárna bere i seriály (Vinyl, Babylon Berlin) — `zanr` začíná „Seriál, ".
**Země původu** (pole `zeme`, anglicky jako OMDb `Country`: „France, Italy", hlavní
země první, dobové názvy Soviet Union / West Germany / Czechoslovakia) má každý film
filmotéky i čekárny. Appka ji jen hledá: tabulka `ZEME_CESKY` v `app.js` přeloží zemi
na české jméno + kmen přídavného jména s koncovkami -y/-a/-e do hledacího řetězce
(`zemeCesky`), takže sedí „francie", „franc", „francouzská" i „france"; koprodukce
se najde pod každou zemí. Země mimo tabulku = najde se jen anglicky (nová = řádek).
Filmotéka ji dostala jednorázově od AI (2026-11, po dávkách podle názvu+roku+režie),
čekárna z OMDb; dolévá `support/pridej_zeme.py` (klíč `nazevOrig|rok`, hlídá, že se
nic jiného nezmění), nové filmy z čekárny ji nesou rovnou (`/cekarna`, povinné pole).
**Tvůrci a herci** (pole `hraji` max 10 jmen, `scenar`, `kamera`; "Jméno, Jméno" nebo null)
a `imdbId` má každý film filmotéky i čekárny (2026-12; herci a scénář 99 %, kamera 91 %).
Doplňuje je `.claude/skills/cekarna/tvurci.py` z Wikidat podle IMDb ID, díry z OMDb (kameru
OMDb nemá). V detailu jsou řádky Režie / Scénář / Kamera / Hrají, klik na jméno ho nalije do
hledání; všechna jména jsou v `hledaciDoma()`, takže jde psát „deakins" i „de niro, 1970-1980".
Kinofilmy (`filmy.json`) tahle pole nemají, řádky se tam prostě nevykreslí. Pole `rezie`
kvůli tomu nikdy neměň (stojí na něm ID srdíček a žebříčku), i když Wikidata píšou jméno jinak.
**Filmografie režiséra** (`data/filmografie.json`, 1,2 MB, stahuje se až s prvním detailem):
pás v detailu ukazuje všechny celovečerní filmy režiséra chronologicky, ty z filmotéky jako
dlaždice se skóre, ostatní čárkovaně s odkazem na IMDb a součet „ve filmotéce 7 z 20".
Klíčem je osoba z Wikidat (QID), ne jméno: režiséři George Miller jsou dva. Kraťasy,
epizody a seriály filtruje `NEFILMY` v `tvurci.py`. Bez souboru zůstane starý seznam
jen z filmotéky. Past: IMDb suggest při hromadných dotazech vrací 429, hromadně jen Wikidata.
**Triáž filmotéky:** vedle štítku „čekárna" jsou tichá tlačítka **✓ beru** (štítek
zmizí, film je dál normální člen filmotéky a vypadne z hledání „cekarna") a **✕ pryč**.
Mazat jde **kterýkoli film** filmotéky — u běžných karet je ✕ pod srdíčkem, vynoří se
až při najetí na kartu a na mobilu / dotykových displejích chybí úplně (mobil je na
koukání, editace a zálohy se dělají na desktopu). Do JSONu appka psát neumí, takže
rozhodnutí žijí v localStorage (`akce-cekarna-prijate` / `akce-smazane`; starší klíč
`akce-cekarna-smazane` se při načtení přestěhuje) a jedou přes export/import zálohy
(pole `cekarnaPrijate` / `smazane`, union, nic se nevrací). Promítá je `aplikujTriaz()` —
po načtení, po kliku i po importu; hledací řetězec staví `hledaciDoma()`. Poslední krok
jde vrátit tlačítkem „vrátit" v toastu (`zobrazToast(zprava, {popisek, akce})`, smazaný
film se vrátí na původní místo v pořadí). Smazané filmy fyzicky zůstávají v JSONech;
kdyby to vadilo, dají se promazat ručně podle `smazane` ze zálohy.
**Koš:** smazané filmy nemizí, padají do čtvrté záložky panelu žebříčku (ikonka koše
s počtem za film/seriál/dokument, `ZEB_ZALOZKA = "kos"`; slovo „koš" se do 360px
hlavičky nevešlo). `aplikujTriaz` si je při odfiltrování schová do `KOS_MAPA`
(`{polozka, index}`), takže z koše jde otevřít dashboard (`filmPodleId` tam sahá)
a „vrátit" (`vratZKose`, sdílí ho i toast) — film se vrátí a `seradFilmyDoma` ho
postaví na místo podle skóre. Koš ukazuje u každého filmu skóre (neklikací kolečko,
stejné číslo jako karta: Bobovo ze žebříčku zeleně, jinak AI, s dudlíkem po srážce)
a řadí se podle něj od nejvyššího — Bob do koše hází i dobré filmy, na které zrovna
nebyla nálada, a vrací se k nim; při shodě jde nahoru čerstvěji smazaný. Do koše se nezařazuje
(čekající film se v záložce koše schová).
Pasti: IMDb suggest řadí podle relevance, ne podle `rank` (podle popularity by „Pelíšky"
skončily jako Dodgeball); starý český film najde jen dotaz „název rok"; OMDb `Year` je rok
premiéry (Stalker 1980) → rok se bere z IMDb a duplicity se hlídají s tolerancí ±1.

**Dudlík „rozmazlenej frack"** (`#filtr-frack`, třída `.dudlik`, vidět jen v režimu
doma): každý film má v JSONu `dobovaZatez` 0–10 = kolik z jeho pověsti nese doba
vzniku, technika, závažnost tématu, vliv na další tvůrce či dobová politika, NE
provedení z dnešního pohledu (přirozené herectví, moderní režie a střih). Zapnutý
dudlík srazí **obě metriky** (`estetickeSkore` i `vazenePrumer`) o `FRACK_NASOBEK`
(3) × zátěž, dole oříznuto na 0 — nahoru vyplavou filmy, které baví i moderního
fracka, kánon se vrátí vypnutím. Jde přes helpery `skoreDoma`/`prumerDoma`
(řazení `seradFilmyDoma`, filtr hvězdy, karta, dashboard i tiles příbuzných);
kina (`filmy.json`) pole nemají a helpery je nechají beze změny. Stav se pamatuje
v localStorage `akce-frack` (na rozdíl od hvězdy/srdíčka — je to nálada na dýl).
Zátěž je jednorázový AI výstup (Claude, 2026-09, po dávkách 200 podle názvu+roku);
dolévá ji `support/pridej_zatez.py` z JSONu `{"<nazevOrig>|<rok>": 0–10}`, který
hlídá, že se v datech nezmění nic jiného. Kalibrace: 0 = Mulholland Dr., Festen,
Parasite; 3–4 = 400 Blows, Vertigo, 2001; 6–7 = Tokyo Story, Citizen Kane, Ordet;
9–10 = Joan of Arc, Potěmkin, Jeanne Dielman, němý film obecně.

Klik na **kolečko skóre** karty (i v dashboardu) je zřetězený přepínač (`klikNaKolecko`):
neviděný film → **„viděno"** (zelený obrys, `--videno`, localStorage `akce-videno`);
viděný/zařazený film → otevře **panel žebříčku** (viz níže). Kolečka se synchronizují
mezi kartou a dashboardem přes `osvezKolecka()` (přepočítá všechna naráz — zařazení
jednoho filmu posune čísla mnoha dalším; původní skóre nese `data-skore`).

**Žebříček viděných filmů** (`ZEBRICEK`, localStorage `akce-zebricek` = pole ID, index 0
= 1. místo): Bobovo „legrační" hodnocení pořadím místo známky. Panel = fixní pravý sloupec
(`aside#zebricek-panel`, tvoří ho `nastavZebricek()` jako modal/dashboard; obsah stránky
odsune `body.zebricek-otevreny { padding-right }`, grid karet se přeskládá sám; na mobilu
fullscreen). Nahoře sticky čekající film (`ZEBRICEK_PENDING`), pod ním skrolovací seznam.
Zařazení: číslo do inputu, klik na řádek mimo název (= NAD něj), nebo „na konec"
(klik na **název** otevře vždycky dashboard filmu, filmotéku si případně dotáhne;
dashboard při otevřeném panelu končí u něj a křížek jde s ním) — `zaradFilm` udělá
splice, filmy pod pozicí se odsunou o jedna; zařazení implikuje viděno. Přeřazení: šipky ↕
na řádku (vidět na hoveru) → film vyskočí nahoru jako čekající (z pole se nemaže, jen se v
seznamu schová — čísla řádků pak rovnou odpovídají cílovým pozicím). Křížek řádku vyřadí
ze žebříčku (viděno zůstane); „zrušit viděno" u čekajícího je jediná cesta k odviděnění.
**Tři žebříčky** (film / seriál / dokument) jako záložky v hlavičce panelu (puntíky
s počty, `ZEB_ZALOZKA`). Pod tím je pořád JEDNO pole `ZEBRICEK`; záložka jen
filtruje podle `druhVZebricku` a pořadí, kotvy i dopočet jedou per druh (každý
žebříček má vlastní škálu). Druh = `druhFilmuDoma` z dat (co v datech není = film),
přebitý Bobovým ručním přeřazením (localStorage `akce-zebricek-druh`, v záloze
`zebricekDruh`). Panel se otevře na záložce druhu filmu; zařazení do jiné záložky se
zeptá („Vole, tohle je seriál…"), potvrzení uloží výjimku, návrat do vlastní záložky
ji smaže. `zaradFilm` bere pozici v aktivní záložce a přepočítá ji na index v poli.
Barvy záložek a koleček: tři odstíny zelené (film tmavší, seriál světlejší s tmavým
číslem, dokument našedlý) přes `--zeb-barva`/`--zeb-text` na třídách `.zeb-druh-*`.
**Bobovo skóre (kotvy):** kolečko řádku v panelu ukazuje skóre, ne pořadí (pořadí je
drobně šedě vedle). Klik na kolečko = napsat číslo 0–100 → **kotva** (plné kolečko,
localStorage `akce-zebricek-skore` = `{id: skóre}`); prázdné = zrušit. Ostatní filmy
žebříčku dostanou číslo **dopočtené z pozice** (obrys): lineárně mezi nejbližšími
kotvami nad a pod, nad nejvyšší / pod nejnižší kotvou = její hodnota. Jedno pravidlo
na všechno: **přesun filmu (↕ nebo nové zařazení) kotvu zruší**, film vezme číslo podle
sousedů. Bobovo skóre přebíjí AI skóre všude (kolečko karty i dashboardu, řazení
filmotéky `skoreDoma`, hvězda, kinofilm v žebříčku přes `skoreAkce`); **dudlík na něj
nesahá** (Bob hodnotí zážitkem dnešníma očima). Bez jediné kotvy se nic nemění.
Při **stejném skóre rozhoduje pořadí v žebříčku** (`remizaPodleZebricku`, druhý klíč
v `seradFilmyDoma` i v řazení kin podle skóre): deset stovek není deset stejných filmů,
film ze žebříčku jde před stejné AI číslo. Řeší se v appce, ne přeskórováním —
Bobova čísla se nepřepisují.
Přepočet `prepocitejSkoreZebricku` → `ZEB_SKORE`, po změně `zmenaSkoreZebricku` (tiché
přeřazení + přepis čísel v kolečkách z `data-ai`, bez překreslení). Záloha nese pole
`zebricekSkore`, import doplní jen kotvy, které lokálně chybí. Cíl: kotvy jsou kalibrace
pro AI přeskórování filmotéky (Claude čte `local/akce-zaloha.json`).
**Zrcadlo pro mobil** (`data/zebricek.json`): localStorage je per zařízení, takže mobil
žebříček neznal (ukazoval AI skóre, mezi stovkami náhodné pořadí). `support/zebricek_do_dat.py`
přepíše Bobovu zálohu do `data/` (veřejné — jen ID, pořadí, čísla) a jede na GitHub s daty.
`nactiZrcadloZebricku()` na startu ho převezme JEN na dotykovém zařízení (`hover: none`,
mobil = na koukání) a JEN když přišel nový snímek (`verze` = čas zálohy vs. localStorage
`akce-zrcadlo-verze`): žebříček, kotvy, druhy, viděno a triáž NAHRADÍ, srdíčka jen přidá.
Desktop soubor ignoruje — jeho stav je čerstvější a přepis by smazal nové zařazení.
Obnovuje se v `/preskoruj` (krok commit) nebo kdykoli: Bob uloží zálohu → skript → push.
Zařazený film vypadá na kartě jako obyčejné „viděno" (zelený obrys, skóre) — pořadí se
ukazuje JEN v panelu (plná výplň i pořadí v kolečku byly zkoušené a Bobovi neseděly).
Žebříček jede přes export/import zálohy spolu se srdíčky a viděnem (`sloucZebricek`:
uspořádaný seznam nejde sjednotit Setem — prázdný se převezme celý, jinak se neznámá ID
přilepí na konec). Žebříček drží jen ID a přežije film, který už v datech není
(`popisFilmuZId` vyloupne název přímo z ID). Pasti: `.zebricek-panel[hidden]` potřebuje
explicitní `display:none` (flex by atribut přebil); Esc panelu poslouchá v capture fázi,
jinak by jeden stisk zavřel dashboard i panel naráz.

Klik na kartu otevře **fullscreen dashboard filmu** (`otevriDashboardFilmu`, overlay
`#dashboard-film`, zavírá křížek/Esc): velký trailer (maxres thumbnail s fallbackem),
plné texty, skóre blok, srdíčko (synchronizované se seznamem přes `prepniSrdce`),
**wiki box s nalitým obsahem** (viz níže) a **boxíky-rozcestníky** — ty nic nestahují,
jen staví vyhledávací URL (YouTube/Google/JustWatch/ČSFD/IMDb/Letterboxd/Wikipedia)
z `nazevOrig + rok + rezie` a otevírají je v novém tabu. Dole pás příbuzných: další filmy
režiséra, fallback „podobný vibe" (stejný hlavní žánr, ±15 let); tiles otevírají další
dashboardy. Trailery mají ověřené URL (skript přes YouTube oEmbed; ~99,5 % pokrytí).

Dashboard zkouší nejdřív `maxresdefault.jpg` (karta v seznamu rovnou `hqdefault.jpg`) —
past: když `maxresdefault` pro video neexistuje, YouTube **nevrátí chybu**, jen tiše
podstrčí 120×90 šedou zástupnou grafiku (HTTP 200), takže `onerror` fallback na ni
nezareaguje. Řeší `onload` kontrola `naturalWidth<=120` → přepnutí na `hqdefault.jpg`.

**Wiki box a IMDb odkaz = jediné dvě povolené API výjimky v appce** (viz Tvrdá pravidla):

- **Wiki box**: dashboard po otevření dotáhne z Wikipedie intro extract + hlavní
  obrázek (plakát) + URL článku. Jeden dotaz na action API (`generator=search` +
  `extracts|pageimages|info`, **nutné `pilicense=any`** — filmové plakáty jsou non-free
  a bez toho nechodí), EN primárně, CS fallback, cache per film (`WIKI_CACHE`), async
  dolití s guardem na přepnutí filmu (`naplnWikiBox`). Selhání = decentní hláška.
- **IMDb** (jen kinofilmy; filmotéka má `imdbId` v datech a nic nedohledává): boxík v Profilech startuje jako fallback `imdb.com/find` a async se
  přepne na přímý odkaz na film (`naplnImdbAStremio` → `imdbId`), přes IMDb vlastní
  **suggest endpoint** `v2.sg.media-imdb.com/suggestion/<písmeno>/<slug>.json`
  (CORS povolený — používá ho jejich vlastní našeptávač, bez klíče). Matchuje se
  podle roku (`film.rok`), tolerance ±1 rok, bez shody zůstane fallback link.
  Stejné ID recykluje i **Stremio boxík** v „Kde to vidět" (start jako fallback
  `strem.io` homepage) — Stremio adresuje obsah přes IMDb ID (Cinemeta addon),
  deep link je `stremio:///detail/movie/<tt>/<tt>` (bez `?autoPlay=true`, ať
  uživatel dostane výběr zdrojů, ne riziko prázdné obrazovky bez nastavených
  addonů). Žádný nový fetch — obě boxíky sdílí jeden `imdbId()` lookup.
- **ČSFD, Rotten Tomatoes, Metacritic nemají veřejné CORS API** (ověřeno), zůstávají
  jako site-scoped Google odkazy (`site:csfd.cz/film`, `site:rottentomatoes.com/m`,
  `site:metacritic.com/movie` + název + rok) — spolehlivější než fuzzy search
  jednotlivých webů u běžných názvů (Solaris, Stalker apod.).

**Stejný dashboard otevírají i karty typu Filmy** (aktuálně hrané v kinech, ne jen
filmotéka) — funkce jsou typ-aware přes parametr `typ` (`"filmy_doma"` nebo `"filmy"`),
sdílené `akceId({typAkce: typ, data: film})` nahrazuje dřívější filmotékové `domaId`.
Rozdíly oproti filmotéce: meta řádek vynechá rok, když ho film nemá (`filmy.json`
ho na rozdíl od filmotéky vůbec nemá); žlutý řádek pod skóre ukazuje plné RT/MC/IMDb/
ČSFD misto films101; texty se skládají jako popis → duvodSkore (jen když se liší) →
vlastniRecenze (stejné pořadí jako karta); přibývá sekce **„Kde a kdy"** se skutečnými
projekcemi (`film.projekce`, přes `vykresliRadekProjekce`) — filmotéka projekce nikdy
nemá, blok se tam prostě nevykreslí. `dashPribuzne(film, typ)` hledá příbuzné filmy
primárně ve **stejném datasetu** (filmotéka→filmotéka, kina→kina), u kina navíc
zkusí filmotéku jako bonus, POKUD je už načtená (žádný vynucený fetch); shoda je
na přesnou rovnost `rezie`, takže mezi datasety typicky nezabere (`filmy.json` má
českou transkripci jména typu „Andrej Tarkovskij", filmotéka anglickou „Andrei
Tarkovsky") — vědomé omezení, ne bug. IMDb lookup (`imdbId`) bez `rok` (karty Filmy)
bere nejprominentnějšího kandidáta podle IMDb `rank` místo prvního nabídnutého —
řeší třeba „Anatomie pádu", kde vedle filmu existuje i dokument o jeho natáčení se
stejným názvem.

## JSON kontrakt — výstavy

Soubor `data/vystavy.json`. Výstava je jinej tvar než film — nemá veřejná hodnocení,
projekce ani trailer, zato má trvání (rozmezí), místo a obrázek. Struktura:

```json
{
  "typAkce": "vystavy",
  "vygenerovanoAt": "2026-07-06T18:40:00",
  "obdobiOd": "01.08.2026",
  "obdobiDo": "30.08.2026",
  "vystavy": [
    {
      "nazevCz": "string",
      "nazevOrig": "string nebo null",
      "autor": "string nebo null",
      "zanr": "string nebo null",
      "datumOd": "01.08.2026",
      "datumDo": "30.08.2026",
      "misto": "string (galerie/muzeum)",
      "adresa": "string nebo null",
      "url": "string (detail na zdroji) nebo null",
      "cena": "string nebo null",
      "thumbnail": "string (URL obrázku) nebo null",
      "popis": "string (bohatý popis ze zdroje, přečištěný; karta pojme ~860 znaků)",
      "estetickeSkore": 68,
      "duvodSkore": "string (JEDNA krátká věta, proč doporučeno)"
    }
  ]
}
```

`estetickeSkore` je 0–100 (stejná škála jako filmy). Datum je tečkový `DD.MM.YYYY`. Profil
**skóruje a řadí, nelimituje** — žádný top50 strop, balast se jen vyhodí a zbytek dostane
nízké skóre. Karta výstavy: název + skóre-kolečko + srdíčko, žánr pod názvem, dominantní
popis + jednověté doporučení, dole datum rozmezí + galerie (odkaz) a klikací thumbnail (16:9).

## JSON kontrakt — termínové typy (koncerty i divadlo)

**Termínové typy** (koncerty klasika/Jazz&Blues, divadlo, party, psychoterapie odborné
i pro veřejnost, píčovinky) sdílí
**jeden tvar i jednu kartu** — mají termín(y), místo, thumbnail, `autor` a žádná veřejná hodnocení;
liší se jen slugem/souborem, zdrojem a barvou akcentu. Klasika = `data/koncerty_klasika.json`
(akcent modrá), Jazz&Blues = `data/koncerty_jazzblues.json` (fialová), divadlo = `data/divadlo.json`
(červená), party = `data/party.json` (oranžová), psychoterapie = `data/odborne_psychoterapie.json`
(teal), psychoterapie pro veřejnost = `data/verejnost_psychoterapie.json` (schválně STEJNÝ
teal — Bobovo přání, oba typy sdílí CSS třídu `karta-psychoterapie`), píčovinky =
`data/picovinky.json` (růžová).
Pole se jmenuje podle slugu (`koncerty`/`divadlo`/`party`/`odborne_psychoterapie`/
`verejnost_psychoterapie`). Struktura
je jako výstava, ale bez `nazevOrig`, s `autor`/`cas` a volitelným polem `terminy`:

Výjimka **píčovinky**: soubor je 1:1 RAW výstup scraperu (typ nemá AI krok), takže pole s akcemi
se jmenuje `polozky` (appka má fallback na první nalezené pole v objektu) a chybí `estetickeSkore`
i `duvodSkore`. Skóre se doplňuje **až v appce při načtení** — mapa `SKORE_PICOVINKY` v `app.js`
přiřazuje natvrdo skóre podle druhu akce poznaného z názvu (substring bez diakritiky: „open mic"
→ 90, „quiz"/„kvíz" → 70; nový druh = řádek do mapy). Druh, který v mapě není, zůstane bez skóre
(„—" v kolečku, při řazení podle skóre na konci, mimo „špičku"). Není to porušení „tupého
rendereru" — je to deterministická tabulka Bobova gusta, žádné AI/API.

```json
{
  "typAkce": "koncerty_jazzblues",
  "vygenerovanoAt": "2026-07-11T12:00:00",
  "obdobiOd": "11.07.2026",
  "obdobiDo": "10.08.2026",
  "koncerty": [
    {
      "nazevCz": "string",
      "nazevOrig": "string nebo null",
      "autor": "string nebo null (interpret/kapela; zobrazí se pod názvem místo žánru)",
      "zanr": "string nebo null",
      "datumOd": "01.08.2026",
      "datumDo": "01.08.2026",
      "cas": "20:00 nebo null",
      "misto": "string (klub/síň)",
      "adresa": "string nebo null",
      "url": "string (detail na zdroji) nebo null",
      "cena": "string nebo null",
      "thumbnail": "string (URL) nebo null",
      "popis": "string (přečištěný, ~860 znaků) nebo null",
      "estetickeSkore": 74,
      "duvodSkore": "string (JEDNA krátká věta)",
      "terminy": [
        {"datum": "04.08.2026", "cas": "20:00"}
      ]
    }
  ]
}
```

Pole `terminy` je **volitelné** — jen u vícetermínových akcí (repríz/vícedenních koncertů; list
`{datum, cas}`); jednorázová akce ho vynechá a appka si vystačí s `datumOd`/`cas`. Appka termínové
typy filtruje i řadí přes helper `jeTerminovy` a množinu `TERMINOVE_TYPY` (víc termínů → jako
filmové projekce, jinak přes interval trvání), renderuje je `vykresliKartuTerminu` a barvu bere
z mapy `TERMINOVA_CSS_TRIDA`. Karta = klon výstavní, dole datum · čas + místo (odkaz) + volitelně
cena, a „(N)" popup na další termíny jako u filmů.

## Funkce appky (co musí umět)

1. **Načíst** všechny JSONy z `data/` a sloučit do jednoho seznamu akcí.
2. **Řadit** defaultně podle `estetickeSkore` (sestupně). Volitelně podle `vazenePrumer`
   (hodnocení) nebo nejbližšího data. U výstav se řadí podle `datumOd` (nemají projekce).
3. **Filtrovat**:
   - podle **typu akce** (`typAkce`) — select se plní automaticky podle načtených dat.
   - podle **data** — filmy podle projekcí, **výstavy podle překryvu jejich trvání**
     s filtrem (funkce `maAkceVRozmezi` rozhoduje podle typu).
4. **Zobrazit kartu** — renderer je switch podle `typAkce` (`vykresliKartuFilmu`,
   `vykresliKartuVystavy`, default nic). Karta filmu: název, režie, žánr, žlutý řádek
   hodnocení, popis, důvod, recenze, projekce, trailer. Karta výstavy viz kontrakt výše.
5. **Oblíbené** (srdíčko) — generické napříč typy, drží se v `localStorage` (`akceId`
   dělá stabilní ID z toho, co je po ruce). Horní přepínač filtruje jen oblíbené.
   Dvě šedé ikonky vlevo od filtru typu — export/import srdíček i „viděno".
   Primárně **tiché čtení/zápis do vybrané složky** přes File System Access API
   (`PODPORA_FS_API`, jen Chrome/Edge — appka je statická, tohle je nejblíž
   „appka si sama píše na disk", co bezpečnostní model prohlížeče dovolí):
   první klik ukáže systémový výběr složky (Bob v něm vybere `local/` — API
   neumí dialog na cestu navést), handle se zapamatuje v IndexedDB
   (`ziskejSlozkuZalohy`), příští kliky už jedou beze ptaní a přepisují pořád
   stejný soubor `local/akce-zaloha.json` (= vždy „poslední verze", žádné
   datumové kopie). Kdekoliv to selže nebo API chybí (Firefox/Safari/mobil),
   spadne se na klasické stažení/nahrání (`exportujZalohu`/`naimportujZalohu`,
   `input[type=file]`) — SLUČuje se s aktuálním stavem (union do Setů), nikdy
   nemaže.
6. **Barevný kód typu** — akcentní barva (kolečko skóre, odkazy, srdíčko) se liší podle typu:
   filmy zlatá (`--akcent`), výstavy zelená (přepis `--akcent` na `.karta-vystava`). Nový typ
   = jeden CSS řádek s vlastní barvou. V míchaném pohledu „Vše" tak oko hned pozná typ.
7. Být **rozšiřitelná** — nový typ akce = nový JSON + `case` v rendereru + barva + řádek
   v `ZDROJE_DAT`. Karty sdílí společný skeleton (vrch se skóre + srdíčko, meta, spodní
   blok kdy/kde, mediální pole), obsah si každý typ naplní po svém.

## Design direction

- **Tmavý, čistý, melancholicky minimalistický.** Antracit/černá pozadí, jemné akcenty,
  hodně prostoru (whitespace), výborná typografie zaměřená na čtení.
- Klid, žádný křik, žádné gradientové cirkusy. Elegance přes zdrženlivost.
- Estetické skóre ať je vizuálně čitelné na první pohled (to je hlavní řadicí a rozhodovací
  metrika).
- Desktop first (hlavní použití domácí komp), ale ať to není rozbité na mobilu — pod 600px
  (`@media` na konci `style.css`) se filtry sbalí za hamburger (`menu-prepinac` →
  `#ovladaci-obsah.otevreno`), hledací pole filmotéky zůstává vidět i po sbalení
  (mimo sbalitelný obal, je to hlavní ovládací prvek toho režimu). Past, na kterou
  narazit znovu: grid/flex položky mají default `min-width:auto`, takže se nesmrsknou
  pod svůj obsah — `.karta` proto má `min-width: 0` explicitně.
  Na mobilu navíc: hvězda a pás (časté přepínače režimu) se JS přesouvají vedle
  hamburgeru (`aktualizujUmisteniPrepinacu`, přes `matchMedia("(max-width:600px)")`
  — přesouvá stejný DOM uzel, ne kopii, žádné duplicitní ID/stav), export/import
  zálohy jsou na mobilu schované (`display:none`, dostupné jen na desktopu), typ
  akce a řazení jdou vedle sebe (`.typ-razeni-radek`).
- Dobrá čitelnost > efekty.

## Jak plnit data (provozní postup)

**Výstavy (a budoucí typy se scraperem):**
1. Bob spustí `scraper/scrapni.bat`, zadá rozmezí (max ~měsíc) → vznikne
   `scraper/output/vystavy.json` (RAW, deduplikovaný).
2. Cowork task dostane `cowork_prompt_vystavy.md` → sám si přečte RAW + `support/esteticky-profil.md`,
   vybere/oskóruje, uloží `data/vystavy.json`.
3. Commit → GitHub Pages → appka ukazuje.

**Filmy (zatím bez scraperu):** Bob má vlastní vychytaný ChatGPT prompt
(`cowork_prompt_kina.md`) — vloží měsíční program kin z ČSFD (XLS) + profil, ChatGPT
dohledá hodnocení/trailery/odkazy a vyplivne `data/filmy.json`.

**Píčovinky (bez AI kroku):** stačí spustit scraper — runner po scrapu sám přemaže
`data/picovinky.json` (`PRIMO_DO_DATA` v `run.py`), žádný Cowork mezikrok. Zbývá jen commit.

Prompty jsou verzované v repu a jsou **kontrakt** — když se mění struktura JSONu nebo karty,
musí se změnit i příslušný prompt (a naopak). Estetický profil (`support/esteticky-profil.md`)
je společný vstup pro AI výběr; drží se odděleně, protože se cizeluje dlouhodobě.

## Tvrdá pravidla

- Vanilla HTML/CSS/JS. **Žádný React, žádný build step, žádné npm závislosti**, ať to na
  GitHub Pages běží jako prostý statický web.
- Appka **nikdy nevolá žádné AI ani API.** Jen čte lokální JSON. **Dvě výjimky:**
  dashboard filmotéky smí dotáhnout obsah z Wikipedie a přímé ID z IMDb suggest
  endpointu (obojí otevřené API bez klíče, CORS, deterministické, bez AI) — nic
  dalšího, žádné další služby.
- Když nějaké pole v JSONu chybí nebo je `null`, appka to musí elegantně přežít (zobrazit
  „—" nebo pole skrýt), ne spadnout.
- **Po každé změně `js/app.js` nebo `css/style.css` zvyš `?v=` v `index.html`** (cache-busting).
  Jinak mobil / nainstalovaná appka dál jede se starým JS z mezipaměti, i když data už jsou
  nová (JSONy se stahují čerstvé) — vypadá to pak, že „program sedí, ale filmotéka ne".
- Kód drž čitelný a komentovaný, ať se v tom Bob (vibe-coder) vyzná a umí si drobnost upravit sám.

## Poznámka k tónu (pro agenta)

Bob je zkušený uživatel, mluv s ním česky, nespisovně, na rovinu, bez korporátních vsuvek.
Preferuje flowing prózu před odrážkovými seznamy. Drž si vlastní názor a nauč se říct „tohle
bych udělal jinak, protože…".
