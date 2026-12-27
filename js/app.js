// ---- app.js ----
// Tupý renderer: načte JSONy z data/, slouží filtry a řazení, vykreslí karty.
// Žádné AI, žádné API, jen práce s hotovými daty.

// Seznam JSON souborů, které se appka pokusí načíst při startu. Prohlížeč neumí
// přečíst obsah složky, tak držíme seznam očekávaných souborů tady. Soubory, které
// ještě neexistují, se ticho přeskočí — takže klidně nech v seznamu i budoucí typy.
// Přidat nový typ akce = přidat sem řádek (+ časem jeho vlastní kartu ve vykresliKartu).
const ZDROJE_DAT = [
  "data/filmy.json",
  "data/vystavy.json",
  "data/kvizy.json",
  "data/koncerty_klasika.json",
  "data/koncerty_jazzblues.json",
  "data/divadlo.json",
  "data/party.json",
  "data/prednasky.json",
  "data/odborne_psychoterapie.json",
  "data/verejnost_psychoterapie.json",
  "data/picovinky.json",
];

// Termínové typy sdílí stejný datový tvar i kartu (koncerty klasika/jazz&blues, divadlo…):
// mají jeden nebo víc termínů, místo, thumbnail a žádná veřejná hodnocení — liší se jen
// zdrojem a barvou akcentu. Ať se nemusí vyjmenovávat na deseti místech, drží se tady.
const TERMINOVE_TYPY = new Set([
  "koncerty_klasika", "koncerty_jazzblues", "divadlo", "party", "odborne_psychoterapie",
  "verejnost_psychoterapie", "picovinky",
]);
const jeTerminovy = (typ) => TERMINOVE_TYPY.has(typ);

let VSECHNY_AKCE = []; // sloučená, normalizovaná data ze všech zdrojů

// ---- režim "filmy na doma" (filmotéka) ----
// Samostatný pohled mimo běžné filtry: referenční žebříček filmů na doma
// (data/filmy_doma.json, ~3000 položek). Zapíná se ikonkou filmového pásu.
// Soubor má 3+ MB, proto se NENAČÍTÁ při startu, ale až při prvním zapnutí režimu.
let REZIM_DOMA = false;
let FILMY_DOMA = null; // null = soubor se ještě nestahoval; pak [{data, hledaci}]
let HLEDANI_DOMA = ""; // aktuální text ve vyhledávání
let DOMA_OBSERVER = null; // IntersectionObserver pro infinite scroll (vytváří init)
let DOMA_MAPA = new Map(); // domaId -> film (lookup pro dashboard po kliku na kartu)
let KOS_MAPA = new Map(); // domaId -> {polozka, index} smazaných filmů (koš v panelu žebříčku)
const DOMA_DAVKA = 100; // karet na jednu dávku renderu (3000 karet naráz by DOM zabilo)
let DOMA_LIMIT = DOMA_DAVKA; // kolik karet je právě zobrazeno (infinite scroll zvyšuje)

// "Rozmazlenej frack" (dudlík): penalizace dobové zátěže. Každý film ve filmotéce má
// dobovaZatez 0–10 = kolik z jeho pověsti nese doba vzniku, technika, závažnost tématu,
// vliv na další tvůrce či dobová politika, NE provedení z dnešního pohledu (přirozené
// herectví, moderní režie a střih). Zapnutý dudlík srazí skóre o NASOBEK × zátěž, takže
// nahoru vyplavou filmy, které baví i moderního fracka; kánon se vrátí vypnutím.
// Stav se pamatuje v localStorage (na rozdíl od hvězdy/srdíčka — je to nálada na dýl).
const FRACK_KLIC = "akce-frack";
const FRACK_NASOBEK = 3; // body skóre za jeden bod zátěže (0–10 → srážka 0–30)
let FRACK = false;
try {
  FRACK = localStorage.getItem(FRACK_KLIC) === "1";
} catch (_) { /* privátní okno apod. — prostě vypnuto */ }

// Srážka pro daný film (0, když je dudlík vypnutý nebo film pole nemá).
function dobovaPenalizace(film) {
  if (!FRACK) return 0;
  return FRACK_NASOBEK * (Number(film.dobovaZatez) || 0);
}

// Skóre po srážce, dole oříznuté na 0; null/undefined projde beze změny ("—").
function penalizovane(hodnota, film) {
  if (hodnota === null || hodnota === undefined) return hodnota;
  return Math.max(0, hodnota - dobovaPenalizace(film));
}

// Kostka (jen filmotéka): zapnutá = filmotéka v náhodném pořadí místo podle skóre.
// Filtry (hvězda, srdíčko, hledání, dudlík) jedou dál nad zamíchaným pořadím —
// "hvězda + kostka" = náhodný výběr ze špičky. Nové zamíchání = vypnout a zapnout.
// Jen runtime, po reloadu je zase řazeno podle skóre.
let ZAMICHANO = false;

// Fisher–Yates: férové náhodné pořadí, míchá pole na místě
function zamichejFilmyDoma() {
  if (!FILMY_DOMA) return;
  for (let i = FILMY_DOMA.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [FILMY_DOMA[i], FILMY_DOMA[j]] = [FILMY_DOMA[j], FILMY_DOMA[i]];
  }
}

// Obě metriky filmotéky v jedné podobě, jakou používá řazení, karta i dashboard.
// Estetické skóre: Bobovo ze žebříčku (bez dudlíku), jinak AI po případné srážce.
const skoreDomaAI = (film) => penalizovane(film.estetickeSkore, film);
const skoreDoma = (film) => bobovoSkore(domaId(film)) ?? skoreDomaAI(film);
const prumerDoma = (film) => penalizovane(film.hodnoceni?.vazenePrumer, film);

// Filmotéka se řadí podle estetického skóre (režim nemá volbu řazení); po přepnutí
// dudlíku se musí přeřadit, protože srážka je per film.
function seradFilmyDoma() {
  if (!FILMY_DOMA || ZAMICHANO) return; // zamíchaná filmotéka drží náhodné pořadí
  FILMY_DOMA.sort((a, b) =>
    (skoreDoma(b.data) ?? -1) - (skoreDoma(a.data) ?? -1) ||
    remizaPodleZebricku(domaId(a.data), domaId(b.data)));
}

// Druhý klíč řazení při stejném skóre: Bobovo pořadí v žebříčku. Deset stovek
// není deset stejných filmů — Kukačka (1.) jde před Absolventa (11.), i když mají
// obě 100. Film ze žebříčku má přednost před filmem, který má stejné číslo jen
// od AI (zážitek > odhad). Zbytek remízy zůstane v pořadí dat (sort je stabilní).
function remizaPodleZebricku(idA, idB) {
  const pa = poradiVZebricku(idA);
  const pb = poradiVZebricku(idB);
  if (pa && pb) return pa - pb;
  if (pa) return -1;
  if (pb) return 1;
  return 0;
}

// ---- oblíbené (localStorage, generické napříč typy akcí) ----

const OBLIBENE_KLIC = "akce-oblibene";
let JEN_OBLIBENE = false; // stav horního přepínače (jen runtime, nepersistuje se)

// horní přepínač "jen špička": aktivní = ukáže jen akce s estetickeSkore >= TOP_PRAH,
// napříč všemi typy i nezávisle na ostatních filtrech (škála je jednotná 0–100).
const TOP_PRAH = 80;
let JEN_TOP = false; // stav (jen runtime, nepersistuje se)

// Stabilní ID akce s prefixem typu, ať se různé typy nesrazí a přežije to přegenerování dat.
// Bere co je po ruce napříč typy; pro filmy = "filmy::nazevOrig|rezie".
function akceId(polozka) {
  const d = polozka.data || {};
  const nazev = d.nazevOrig || d.nazevCz || d.nazev || d.title || "";
  const dopl = d.rezie || d.autor || d.interpret || d.misto || "";
  return `${polozka.typAkce}::${nazev}|${dopl}`;
}

function nactiOblibene() {
  try {
    return new Set(JSON.parse(localStorage.getItem(OBLIBENE_KLIC) || "[]"));
  } catch {
    return new Set(); // rozbité/nedostupné úložiště appku nepoloží
  }
}

let OBLIBENE = nactiOblibene();

function ulozOblibene() {
  try {
    localStorage.setItem(OBLIBENE_KLIC, JSON.stringify([...OBLIBENE]));
  } catch {
    /* privátní režim / plné úložiště — tiše přejdeme, srdíčko aspoň drží do reloadu */
  }
}

// ---- viděné filmy (filmotéka) — klik na kolečko skóre, drží se v localStorage ----

const VIDENO_KLIC = "akce-videno";

function nactiVideno() {
  try {
    return new Set(JSON.parse(localStorage.getItem(VIDENO_KLIC) || "[]"));
  } catch {
    return new Set();
  }
}

let VIDENO = nactiVideno();

function ulozVideno() {
  try {
    localStorage.setItem(VIDENO_KLIC, JSON.stringify([...VIDENO]));
  } catch {
    /* stejné jako u oblíbených — tiše přejít */
  }
}

// Přepne "viděno" a přes osvezKolecka() synchronizuje kolečka (karta + dashboard)
function prepniVideno(id) {
  if (VIDENO.has(id)) VIDENO.delete(id);
  else VIDENO.add(id);
  ulozVideno();
  osvezKolecka();
}

// ---- triáž filmotéky — ✓ beru (čekárna) / ✕ pryč (kterýkoli film) ----
// Čekárna = rychlý přelet nováčků: "beru" sundá štítek (film je dál normální člen
// filmotéky). "Pryč" jde u KAŽDÉHO filmu ve filmotéce a schová ho úplně (u nováčků
// tlačítko vedle štítku, u ostatních ✕ pod srdíčkem, jen na desktopu — mobil je na
// koukání). Appka je statická, do JSONu psát neumí → rozhodnutí žijí v localStorage
// (jako srdíčka) a jedou přes export/import zálohy. Poslední krok jde vrátit z toastu.

const CEKARNA_PRIJATE_KLIC = "akce-cekarna-prijate";
const SMAZANE_KLIC = "akce-smazane";
const SMAZANE_KLIC_STARY = "akce-cekarna-smazane"; // první verze mazala jen v čekárně

function nactiSet(klic) {
  try {
    return new Set(JSON.parse(localStorage.getItem(klic) || "[]"));
  } catch {
    return new Set();
  }
}

let CEKARNA_PRIJATE = nactiSet(CEKARNA_PRIJATE_KLIC);
let SMAZANE = new Set([...nactiSet(SMAZANE_KLIC), ...nactiSet(SMAZANE_KLIC_STARY)]);

function ulozTriaz() {
  try {
    localStorage.setItem(CEKARNA_PRIJATE_KLIC, JSON.stringify([...CEKARNA_PRIJATE]));
    localStorage.setItem(SMAZANE_KLIC, JSON.stringify([...SMAZANE]));
    localStorage.removeItem(SMAZANE_KLIC_STARY); // přestěhováno do SMAZANE_KLIC
  } catch {
    /* privátní režim — vydrží aspoň do reloadu */
  }
}

// Promítne triáž do načtené filmotéky: smazané vyhodí, přijatým sundá příznak
// čekárny (a s ním slovo "cekarna" z hledacího řetězce). Volá se po načtení,
// po kliku na ✓/✕ i po importu zálohy.
function aplikujTriaz() {
  if (!FILMY_DOMA) return;
  // smazané filmy nemizí úplně — schovají se do koše (záložka v panelu žebříčku),
  // odkud jde otevřít detail i film vrátit na jeho původní místo
  FILMY_DOMA.forEach((f, index) => {
    const id = domaId(f.data);
    if (SMAZANE.has(id)) KOS_MAPA.set(id, { polozka: f, index });
  });
  FILMY_DOMA = FILMY_DOMA.filter((f) => !SMAZANE.has(domaId(f.data)));
  FILMY_DOMA.forEach((f) => {
    if (f.data.cekarna && CEKARNA_PRIJATE.has(domaId(f.data))) {
      f.data.cekarna = false;
      f.hledaci = hledaciDoma(f.data);
    }
  });
  DOMA_MAPA = new Map(FILMY_DOMA.map((f) => [domaId(f.data), f.data]));
}

function triazFilmu(id, akce) {
  const index = FILMY_DOMA ? FILMY_DOMA.findIndex((f) => domaId(f.data) === id) : -1;
  if (index < 0) return;
  const polozka = FILMY_DOMA[index];
  const film = polozka.data;
  if (akce === "pryc") SMAZANE.add(id);
  else CEKARNA_PRIJATE.add(id);
  ulozTriaz();
  aplikujTriaz();
  prekresli();
  prekresliZebricek(); // otevřený koš ukáže nový přírůstek

  // "vrátit" v toastu: smazaný film se vrátí na své původní místo v pořadí,
  // přijatému se vrátí štítek čekárny
  const vratit = () => {
    if (akce === "pryc") vratZKose(id);
    else {
      CEKARNA_PRIJATE.delete(id);
      film.cekarna = true;
      polozka.hledaci = hledaciDoma(film);
      ulozTriaz();
      aplikujTriaz();
      prekresli();
    }
  };
  const zprava = akce === "pryc" ? `Pryč z filmotéky: ${film.nazevCz}` : `Do filmotéky: ${film.nazevCz}`;
  zobrazToast(zprava, { popisek: "vrátit", akce: vratit });
}

// vrátí smazaný film z koše (toast „vrátit" i tlačítko v koši) na jeho původní místo.
// Když filmotéka ještě není načtená, stačí ho vyškrtnout ze SMAZANE — při načtení
// se prostě neodfiltruje.
function vratZKose(id) {
  SMAZANE.delete(id);
  const vKosi = KOS_MAPA.get(id);
  KOS_MAPA.delete(id);
  if (vKosi && FILMY_DOMA) {
    FILMY_DOMA.splice(Math.min(vKosi.index, FILMY_DOMA.length), 0, vKosi.polozka);
    // index je z pořadí při mazání (po reloadu z pořadí souboru) — řazení ho srovná
    // na místo podle skóre; zamíchanou filmotéku seradFilmyDoma nechá být
    seradFilmyDoma();
  }
  ulozTriaz();
  aplikujTriaz();
  prekresli();
  prekresliZebricek();
}

// ---- žebříček viděných filmů (localStorage, panel vpravo) ----
// Bobovo "legrační" hodnocení: místo známky pořadí. Pole ID, index 0 = 1. místo.
// Zařazení na pozici N odsune všechno od N dál o jedna — obyčejný splice.

const ZEBRICEK_KLIC = "akce-zebricek";

function nactiZebricek() {
  try {
    const pole = JSON.parse(localStorage.getItem(ZEBRICEK_KLIC) || "[]");
    return Array.isArray(pole) ? pole.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

let ZEBRICEK = nactiZebricek();
let ZEBRICEK_PENDING = null; // id filmu čekajícího nahoře v panelu na zařazení

function ulozZebricek() {
  try {
    localStorage.setItem(ZEBRICEK_KLIC, JSON.stringify(ZEBRICEK));
  } catch {
    /* stejné jako u oblíbených — tiše přejít */
  }
}

// 1-based pořadí v žebříčku, 0 = film v žebříčku není (funguje jako falsy)
function poradiVZebricku(id) {
  return ZEBRICEK.indexOf(id) + 1;
}

// ---- tři žebříčky: film / seriál / dokument ----
// Pořád JEDNO pole ZEBRICEK; záložka v panelu ukazuje jen filmy svého druhu a pořadí,
// kotvy i dopočet jedou per druh (každý žebříček má vlastní škálu). Druh se bere
// z dat (druhFilmuDoma), Bob ho může ručně přebít — zařadí film do jiné záložky,
// appka se zeptá („Vole, tohle je seriál…") a po potvrzení si to pamatuje tady.

const ZEB_DRUHY = [["film", "film"], ["serial", "seriál"], ["dokument", "dokument"]];
const ZEB_DRUH_KLIC = "akce-zebricek-druh";
let ZEB_ZALOZKA = "film"; // aktivní záložka panelu (jen runtime)

const jeDruhZebricku = (d) => ZEB_DRUHY.some(([k]) => k === d);

function nactiDruhyZebricku() {
  try {
    const obj = JSON.parse(localStorage.getItem(ZEB_DRUH_KLIC) || "{}");
    const cista = {};
    for (const [id, d] of Object.entries(obj || {})) {
      if (jeDruhZebricku(d)) cista[id] = d;
    }
    return cista;
  } catch {
    return {};
  }
}

let ZEB_DRUH_RUCNE = nactiDruhyZebricku(); // {id: druh} — jen Bobova ruční přeřazení

function ulozDruhyZebricku() {
  try {
    localStorage.setItem(ZEB_DRUH_KLIC, JSON.stringify(ZEB_DRUH_RUCNE));
  } catch {
    /* tiše přejít */
  }
}

// druh podle dat (co v datech není nebo je z kin = film)
function druhPrirozeny(id) {
  const nalez = filmPodleId(id);
  return nalez ? druhFilmuDoma(nalez.film) : "film";
}

// druh, ve kterém žebříčku film žije: Bobovo ruční přeřazení, jinak podle dat
function druhVZebricku(id) {
  return ZEB_DRUH_RUCNE[id] || druhPrirozeny(id);
}

// záložka koše je jen ikonka (slovo by se do 360px panelu vedle tří žebříčků nevešlo)
const IKONA_KOS = `<svg class="ikona-kos" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4h11M6 4V2.5h4V4M3.8 4l.7 9.5h7l.7-9.5M6.6 6.5v4.5M9.4 6.5v4.5"/></svg>`;

const nazevDruhu = (d) => (ZEB_DRUHY.find(([k]) => k === d) || [d, d])[1];

// ---- Bobovo skóre ze žebříčku (kotvy + dopočet z pozice) ----
// Bob u vybraných filmů v panelu natvrdo napíše skóre 0–100 (= kotva). Ostatní
// filmy žebříčku dostanou číslo dopočítané z pozice mezi nejbližšími kotvami:
//   - mezi dvěma kotvami lineárně (mezi 90 a 80 v půlce = 85; mezi 88 a 88 = 88),
//   - nad nejvyšší kotvou = hodnota té kotvy (nahoře budou stovky → 100),
//   - pod nejnižší kotvou = hodnota té kotvy (Bob si ji pak může přepsat).
// Přesun filmu v žebříčku kotvu ZRUŠÍ — jedno pravidlo na všechno: kam film vsuneš,
// takové číslo dostane. Bobovo skóre přebíjí AI estetické skóre všude (kolečko,
// řazení, hvězda) a dudlík na něj nesahá — Bob hodnotí zážitkem, dnešníma očima.
// Žádná AI, čistá aritmetika nad localStorage.

const ZEB_KOTVY_KLIC = "akce-zebricek-skore";

function nactiKotvy() {
  try {
    const obj = JSON.parse(localStorage.getItem(ZEB_KOTVY_KLIC) || "{}");
    const cista = {};
    for (const [id, s] of Object.entries(obj || {})) {
      if (typeof s === "number" && Number.isFinite(s)) cista[id] = s;
    }
    return cista;
  } catch {
    return {};
  }
}

let ZEB_KOTVY = nactiKotvy(); // {id: 0–100} — jen to, co Bob napsal ručně
let ZEB_SKORE = new Map(); // id → {skore, kotva} — přepočítává prepocitejSkoreZebricku()
prepocitejSkoreZebricku(); // hned po startu, ať karty i řazení znají Bobova čísla

function ulozKotvy() {
  try {
    localStorage.setItem(ZEB_KOTVY_KLIC, JSON.stringify(ZEB_KOTVY));
  } catch {
    /* tiše přejít */
  }
}

function prepocitejSkoreZebricku() {
  ZEB_SKORE = new Map();
  // každý druh = samostatný žebříček s vlastními kotvami
  for (const [druh] of ZEB_DRUHY) {
    prepocitejSkoreSeznamu(ZEBRICEK.filter((id) => druhVZebricku(id) === druh));
  }
}

function prepocitejSkoreSeznamu(seznam) {
  const kotvy = seznam
    .map((id, i) => [i, ZEB_KOTVY[id]])
    .filter(([, s]) => typeof s === "number");
  if (!kotvy.length) return; // bez kotev nemá Bob žádné skóre → zůstane AI
  seznam.forEach((id, i) => {
    if (typeof ZEB_KOTVY[id] === "number") {
      ZEB_SKORE.set(id, { skore: ZEB_KOTVY[id], kotva: true });
      return;
    }
    let nad = null;
    let pod = null;
    for (const k of kotvy) {
      if (k[0] < i) nad = k;
      else if (!pod) pod = k;
    }
    const s = nad && pod
      ? nad[1] + ((pod[1] - nad[1]) * (i - nad[0])) / (pod[0] - nad[0])
      : (nad || pod)[1];
    ZEB_SKORE.set(id, { skore: Math.round(s), kotva: false });
  });
}

// Bobovo skóre filmu podle ID, nebo null (film v žebříčku není / žádné kotvy)
function bobovoSkore(id) {
  return ZEB_SKORE.size ? ZEB_SKORE.get(id)?.skore ?? null : null;
}

// Po každé změně žebříčku/kotev: přepočet, tiché přeřazení filmotéky (projeví se
// při dalším vykreslení, ať obrazovka neskáče) a přepis čísel v kolečkách.
function zmenaSkoreZebricku() {
  prepocitejSkoreZebricku();
  seradFilmyDoma();
  osvezKolecka();
}

// Přepočítá VŠECHNA kolečka skóre na stránce podle aktuálního stavu. Pořadí se
// v kolečku schválně NEukazuje (zkoušeno, Bobovi nesedělo — pořadí patří jen do
// panelu žebříčku); kolečko drží skóre a jen zelená: viděno NEBO zařazeno.
// Číslo v kolečku: Bobovo skóre, jinak AI skóre, které kolečko nese v data-ai.
function osvezKolecka() {
  document.querySelectorAll(".skore[data-id]").forEach((s) => {
    const id = decodeURIComponent(s.dataset.id);
    s.classList.toggle("videno", VIDENO.has(id) || poradiVZebricku(id) > 0);
    if (s.dataset.ai !== undefined) {
      const bob = bobovoSkore(id);
      s.textContent = bob ?? s.dataset.ai;
      s.classList.toggle("bobovo", bob !== null);
    }
  });
}

// Klik na kolečko skóre — zřetězené chování: neviděný film → označit jako viděno
// (zelený obrys, jako dřív); viděný/zařazený film → otevřít panel žebříčku
// (nový film jako čekající na zařazení, zařazený se v žebříčku jen zvýrazní).
// Odviděnit jde v panelu ("zrušit viděno" u čekajícího filmu).
function klikNaKolecko(id) {
  if (!VIDENO.has(id) && !poradiVZebricku(id)) {
    prepniVideno(id);
    return;
  }
  otevriZebricek(id);
}

// srdíčko na kartě (dva stavy). Sdílený helper, ať ho každý typ karty jen zavolá.
const IKONA_SRDCE =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.7l-1.55-1.4C6 15 2.75 12.1 2.75 8.5 2.75 5.9 4.8 3.9 7.4 3.9c1.5 0 2.9.7 3.8 1.8.9-1.1 2.3-1.8 3.8-1.8 2.6 0 4.65 2 4.65 4.6 0 3.6-3.25 6.5-7.7 10.8L12 20.7z"/></svg>';

// hvězda pro horní přepínač "jen špička" (stejný styl a dva stavy jako srdce)
const IKONA_HVEZDA =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.6l2.85 6.02 6.6.62-4.98 4.38 1.48 6.48L12 16.9l-5.95 3.2 1.48-6.48L2.55 9.24l6.6-.62z"/></svg>';

// dudlík pro přepínač "rozmazlenej frack" (srážka za dobovou zátěž ve filmotéce):
// tři jednoduché uzavřené tvary (savička, štítek, kroužek), stejný obrys→výplň
// princip jako hvězda — CSS přes .dudlik.
const IKONA_DUDLIK =
  '<svg viewBox="0 0 24 24" aria-hidden="true">' +
  '<ellipse cx="12" cy="6.3" rx="3" ry="3.4"/>' +
  '<rect x="3.5" y="9.6" width="17" height="5.2" rx="2.6"/>' +
  '<circle cx="12" cy="18.3" r="3"/>' +
  "</svg>";

// kostka pro přepínač "zamíchat filmotéku": v klidu obrys s pěti oky, aktivní stav
// plná kostka s vyříznutými oky (evenodd) — stejný princip dvou cest jako filmový pás.
const KOSTKA_OKA = [[8.5, 8.5], [15.5, 8.5], [12, 12], [8.5, 15.5], [15.5, 15.5]];
const KOSTKA_TELO = "M7 4h10a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z";
const IKONA_KOSTKA =
  '<svg viewBox="0 0 24 24" aria-hidden="true">' +
  `<path class="kostka-obrys" d="${KOSTKA_TELO}"/>` +
  KOSTKA_OKA.map(([x, y]) => `<circle class="kostka-oko" cx="${x}" cy="${y}" r="1.35"/>`).join("") +
  `<path class="kostka-vypln" fill-rule="evenodd" d="${KOSTKA_TELO} ` +
  KOSTKA_OKA.map(([x, y]) => `M${x - 1.6} ${y}a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0z`).join(" ") +
  '"/></svg>';

// filmový pás pro přepínač režimu "filmy na doma". Dvě cesty, mezi kterými přepíná
// CSS podle stavu (jako obrys→výplň u srdce/hvězdy): v klidu čárová obrysovka
// (samé linky — stroke na drobných uzavřených tvarech by se při 1.9rem slil do
// plochy), aktivní stav plný tvar s vyříznutými perforacemi a okénky (evenodd).
const IKONA_PAS =
  '<svg viewBox="0 0 24 24" aria-hidden="true">' +
  '<path class="pas-obrys" d="' +
  'M3.5 4.5h17v15h-17z ' + // obrys těla
  'M7.5 4.5v15 M16.5 4.5v15 ' + // sloupce perforace
  'M7.5 12h9 ' + // předěl okének
  'M3.5 9.5h4 M3.5 14.5h4 M16.5 9.5h4 M16.5 14.5h4' + // příčky perforace
  '"/>' +
  '<path class="pas-vypln" fill-rule="evenodd" d="' +
  'M3.5 4.5h17v15h-17z ' + // tělo pásu
  'M4.7 6h1.6v2H4.7z M4.7 11h1.6v2H4.7z M4.7 16h1.6v2H4.7z ' + // perforace vlevo
  'M17.7 6h1.6v2h-1.6z M17.7 11h1.6v2h-1.6z M17.7 16h1.6v2h-1.6z ' + // perforace vpravo
  'M8.8 5.8h6.4v4.9H8.8z M8.8 13.3h6.4v4.9H8.8z' + // dvě okénka
  '"/></svg>';

function vykresliSrdce(id, jeOblibene) {
  const stav = jeOblibene ? " je-oblibene" : "";
  return `<button type="button" class="srdce${stav}" data-id="${encodeURIComponent(id)}" aria-label="Oblíbené" aria-pressed="${jeOblibene}">${IKONA_SRDCE}</button>`;
}

// ---- automatická záloha do místní složky (File System Access API) ----
// Jen Chrome/Edge (žádný server, appka je statická — tohle je nejblíž "appka si
// sama čte/píše na disk", co bezpečnostní model prohlížeče vůbec dovolí). První
// klik ukáže systémový výběr složky (Bob v něm ručně najde a vybere `local/` —
// API neumí dialog na cestu navést), handle se uloží do IndexedDB a příště se
// znovu použije bez ptaní. Kde API není (Firefox/Safari/mobil), spadne se potichu
// na klasické stažení/nahrání (exportujZalohu/naimportujZalohu níže).
const ZALOHA_SOUBOR = "akce-zaloha.json"; // pevné jméno = v local/ vždy jen "poslední verze"
const PODPORA_FS_API = "showDirectoryPicker" in window;

function otevriZalohaDb() {
  return new Promise((resolve, reject) => {
    const pozadavek = indexedDB.open("akce-zaloha-db", 1);
    pozadavek.onupgradeneeded = () => pozadavek.result.createObjectStore("handles");
    pozadavek.onsuccess = () => resolve(pozadavek.result);
    pozadavek.onerror = () => reject(pozadavek.error);
  });
}

async function nactiUlozenouSlozku() {
  try {
    const db = await otevriZalohaDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("handles", "readonly");
      const ziskej = tx.objectStore("handles").get("slozka");
      ziskej.onsuccess = () => resolve(ziskej.result || null);
      ziskej.onerror = () => reject(ziskej.error);
    });
  } catch {
    return null; // IndexedDB nedostupné (privátní režim apod.) — příště se prostě zase zeptá
  }
}

async function ulozSlozku(handle) {
  try {
    const db = await otevriZalohaDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction("handles", "readwrite");
      tx.objectStore("handles").put(handle, "slozka");
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* nevadí, jen se handle nezapamatuje a příští klik znovu ukáže výběr složky */
  }
}

// Vrátí handle na složku se zápisovým oprávněním — z paměti (IndexedDB), nebo
// (poprvé/po odvolání oprávnění) čerstvě přes systémový dialog.
async function ziskejSlozkuZalohy() {
  const ulozeny = await nactiUlozenouSlozku();
  if (ulozeny) {
    let opravneni = await ulozeny.queryPermission({ mode: "readwrite" });
    if (opravneni !== "granted") opravneni = await ulozeny.requestPermission({ mode: "readwrite" });
    if (opravneni === "granted") return ulozeny;
  }
  const vybrany = await window.showDirectoryPicker({ mode: "readwrite" });
  await ulozSlozku(vybrany);
  return vybrany;
}

async function exportujZalohuAutomaticky() {
  const slozka = await ziskejSlozkuZalohy();
  const zaloha = {
    exportovanoAt: new Date().toISOString(), oblibene: [...OBLIBENE], videno: [...VIDENO], zebricek: [...ZEBRICEK], zebricekSkore: { ...ZEB_KOTVY }, zebricekDruh: { ...ZEB_DRUH_RUCNE },
    cekarnaPrijate: [...CEKARNA_PRIJATE], smazane: [...SMAZANE],
  };
  const soubor = await slozka.getFileHandle(ZALOHA_SOUBOR, { create: true });
  const zapis = await soubor.createWritable();
  await zapis.write(JSON.stringify(zaloha, null, 2));
  await zapis.close();
  return slozka.name; // jméno složky pro potvrzení (kam se to uložilo)
}

async function naimportujZalohuAutomaticky() {
  const slozka = await ziskejSlozkuZalohy();
  let handle;
  try {
    handle = await slozka.getFileHandle(ZALOHA_SOUBOR);
  } catch {
    alert(`Ve vybrané složce zatím není ${ZALOHA_SOUBOR} — nejdřív jednou ulož zálohu (šipka dolů).`);
    return;
  }
  const data = JSON.parse(await (await handle.getFile()).text());
  const noveOblibene = Array.isArray(data.oblibene) ? data.oblibene : [];
  const noveVideno = Array.isArray(data.videno) ? data.videno : [];
  noveOblibene.forEach((id) => OBLIBENE.add(id));
  noveVideno.forEach((id) => VIDENO.add(id));
  sloucDruhyZebricku(data.zebricekDruh);
  sloucKotvy(data.zebricekSkore);
  sloucZebricek(data.zebricek);
  sloucTriaz(data);
  ulozOblibene();
  ulozVideno();
  prekresli();
}

// Triáž ze zálohy — union jako u srdíček (záloha nic nevrací zpátky)
function sloucTriaz(data) {
  (Array.isArray(data.cekarnaPrijate) ? data.cekarnaPrijate : []).forEach((id) => CEKARNA_PRIJATE.add(id));
  // "cekarnaSmazane" = klíč první verze zálohy (mazalo se jen v čekárně)
  [data.smazane, data.cekarnaSmazane].forEach((pole) =>
    (Array.isArray(pole) ? pole : []).forEach((id) => SMAZANE.add(id))
  );
  ulozTriaz();
  aplikujTriaz();
}

// Sloučení žebříčku ze zálohy: pořadí je uspořádaný seznam, union Setů tu nefunguje.
// Prázdný aktuální žebříček → převzít celý ze zálohy; jinak neznámá ID přilepit na
// konec (v jejich pořadí). Nic se nemaže, stejná filozofie jako u srdíček.
function sloucZebricek(zeZalohy) {
  if (!Array.isArray(zeZalohy)) return;
  const nova = zeZalohy.filter((x) => typeof x === "string");
  if (ZEBRICEK.length === 0) {
    ZEBRICEK = nova;
  } else {
    nova.forEach((id) => {
      if (!ZEBRICEK.includes(id)) ZEBRICEK.push(id);
    });
  }
  ulozZebricek();
  zmenaSkoreZebricku();
}

// Ruční druhy ze zálohy — stejně jako kotvy: doplnit jen chybějící
function sloucDruhyZebricku(zeZalohy) {
  if (!zeZalohy || typeof zeZalohy !== "object") return;
  for (const [id, d] of Object.entries(zeZalohy)) {
    if (jeDruhZebricku(d) && !(id in ZEB_DRUH_RUCNE)) ZEB_DRUH_RUCNE[id] = d;
  }
  ulozDruhyZebricku();
}

// Kotvy (Bobovo skóre) ze zálohy: doplní se jen ty, které tu ještě nejsou — co Bob
// mezitím přepsal lokálně, má přednost. Volá se PŘED sloucZebricek (ten přepočítá).
function sloucKotvy(zeZalohy) {
  if (!zeZalohy || typeof zeZalohy !== "object") return;
  for (const [id, sk] of Object.entries(zeZalohy)) {
    if (typeof sk === "number" && Number.isFinite(sk) && !(id in ZEB_KOTVY)) ZEB_KOTVY[id] = sk;
  }
  ulozKotvy();
}

// Stáhne zálohu localStorage (oblíbené + viděné filmy) jako JSON — pro případ
// nechtěného smazání. Čte živé Sety (držené synchronně s localStorage při každé
// změně), ne přímo localStorage, ať export vždy sedí s aktuálním stavem appky.
// Fallback pro prohlížeče bez File System Access API (viz výše).
function exportujZalohu() {
  const zaloha = {
    exportovanoAt: new Date().toISOString(),
    oblibene: [...OBLIBENE],
    videno: [...VIDENO],
    zebricek: [...ZEBRICEK],
    zebricekSkore: { ...ZEB_KOTVY },
    zebricekDruh: { ...ZEB_DRUH_RUCNE },
    cekarnaPrijate: [...CEKARNA_PRIJATE],
    smazane: [...SMAZANE],
  };
  const blob = new Blob([JSON.stringify(zaloha, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const odkaz = document.createElement("a");
  odkaz.href = url;
  odkaz.download = `akce-zaloha-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(odkaz);
  odkaz.click();
  odkaz.remove();
  URL.revokeObjectURL(url);
  zobrazToast("Záloha stažena (najdeš ji ve Stažených souborech)");
}

// Nenápadné potvrzení, co samo zmizí — místo otravného alert(). Jeden sdílený prvek,
// každé volání restartuje odpočet, ať se zprávy nehromadí.
let TOAST_TIMER = null;
// Volitelně s tlačítkem ({popisek, akce}) — třeba "vrátit" po smazání filmu; s tlačítkem
// toast vydrží déle, ať se na něj dá v klidu kliknout.
function zobrazToast(zprava, tlacitko = null) {
  let toast = document.getElementById("toast");
  if (!toast) {
    toast = document.createElement("div");
    toast.id = "toast";
    toast.className = "toast";
    document.body.appendChild(toast);
  }
  toast.textContent = zprava;
  toast.classList.toggle("toast-s-akci", Boolean(tlacitko));
  if (tlacitko) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "toast-akce";
    btn.textContent = tlacitko.popisek;
    btn.addEventListener("click", () => {
      toast.classList.remove("toast-viditelny");
      tlacitko.akce();
    });
    toast.appendChild(btn);
  }
  toast.classList.add("toast-viditelny");
  clearTimeout(TOAST_TIMER);
  TOAST_TIMER = setTimeout(() => toast.classList.remove("toast-viditelny"), tlacitko ? 6000 : 3200);
}

// Nahraje zálohu zpět — SLUČUJE s aktuálním stavem (union), nic nemaže. Bezpečné
// i při omylem druhém nahrání stejného souboru (Set ignoruje duplicity).
function naimportujZalohu(soubor) {
  const cteni = new FileReader();
  cteni.onload = () => {
    let data;
    try {
      data = JSON.parse(cteni.result);
    } catch {
      alert("Soubor se nepodařilo přečíst — není to platná záloha appky Akce.");
      return;
    }
    const noveOblibene = Array.isArray(data.oblibene) ? data.oblibene : [];
    const noveVideno = Array.isArray(data.videno) ? data.videno : [];
    noveOblibene.forEach((id) => OBLIBENE.add(id));
    noveVideno.forEach((id) => VIDENO.add(id));
    sloucDruhyZebricku(data.zebricekDruh);
    sloucKotvy(data.zebricekSkore);
    sloucZebricek(data.zebricek);
    sloucTriaz(data);
    ulozOblibene();
    ulozVideno();
    prekresli(); // ať se srdíčka/kolečka na obrazovce hned zobrazí správně
    alert(`Záloha nahrána: ${noveOblibene.length} oblíbených, ${noveVideno.length} viděných (sloučeno s aktuálním stavem).`);
  };
  cteni.readAsText(soubor);
}

// ---- pomocné funkce ----

// "10.07.2026" -> Date objekt, ať se dá řadit/filtrovat
function parsujDatum(retezec) {
  if (!retezec) return null;
  const [den, mesic, rok] = retezec.split(".").map(Number);
  if (!den || !mesic || !rok) return null;
  return new Date(rok, mesic - 1, den);
}

// "2026-07-05" z <input type=date> -> lokální Date (ne UTC!). konecDne=true nastaví
// čas na 23:59:59.999, ať se horní mez chová jako "celý ten den včetně".
function parsujIsoDatum(retezec, konecDne = false) {
  if (!retezec) return null;
  const [rok, mesic, den] = retezec.split("-").map(Number);
  if (!rok || !mesic || !den) return null;
  return konecDne
    ? new Date(rok, mesic - 1, den, 23, 59, 59, 999)
    : new Date(rok, mesic - 1, den);
}

// najde nejbližší nadcházející (nebo aspoň nejbližší) datum projekce z pole projekcí
function nejblizsiDatumProjekce(projekce) {
  if (!projekce || projekce.length === 0) return null;
  const datumy = projekce
    .map((p) => parsujDatum(p.datum))
    .filter((d) => d !== null)
    .sort((a, b) => a - b);
  return datumy[0] || null;
}

function escapeHtml(text) {
  if (text === null || text === undefined) return "";
  const div = document.createElement("div");
  div.textContent = String(text);
  return div.innerHTML;
}

// bezpečné čtení — pole ve stavu null/chybí appku nesmí položit
function hodnotaNebo(hodnota, nahrada = "—") {
  return hodnota === null || hodnota === undefined || hodnota === "" ? nahrada : hodnota;
}

// text bez diakritiky a malými písmeny — pro vyhledávání ("tarkov" najde Tarkovského)
function bezDiakritiky(text) {
  return String(text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

// ---- načtení dat ----

// Píčovinky nemají AI krok, kterej by jim dal skóre a popis — druh akce se pozná
// z názvu a obojí je Bobovo, natvrdo. Název se před porovnáním zbaví diakritiky
// a všeho kromě písmen a číslic, takže "open mic" / "openmic" / "open-mic" chytne
// jeden klíč "openmic". První řádek, jehož některý klíč je v názvu, vyhrává.
// Nový druh píčovinky = přidat řádek sem. Co se nenajde, zůstane bez skóre
// ("—" v kolečku, mimo špičku) a bez popisu.
const DRUHY_PICOVINEK = [
  {
    klice: ["openmic"],
    skore: 90,
    popis: "Čapni kytaru, oslíku, a hurá na věc! Nezapomeň texty a efekťák. A neposer se z toho.",
  },
  {
    klice: ["quiz", "kviz"], // anglicky i česky psaný pub kvíz
    skore: 70,
    popis: "Mozek do hrsti, oslíku, a hurá na věc! Možná bys mohl dát dohromady tým, hm?;)",
  },
  // { klice: ["deskohrani", "deskovky"], skore: 80, popis: "…" },
];

function druhPicovinky(nazev) {
  const n = bezDiakritiky(nazev).replace(/[^a-z0-9]/g, "");
  return DRUHY_PICOVINEK.find((d) => d.klice.some((k) => n.includes(k))) || null;
}

async function nactiVsechnaData() {
  const vysledky = await Promise.all(
    ZDROJE_DAT.map(async (cesta) => {
      try {
        // no-cache = vždy ověřit u serveru, jestli se soubor nezměnil (data se mění
        // často a prohlížeč jinak umí držet starý JSON i přes obyčejný refresh)
        const odpoved = await fetch(cesta, { cache: "no-cache" });
        // soubor pro tenhle typ zatím neexistuje (404) — ticho přeskoč, není to chyba
        if (!odpoved.ok) return null;
        return await odpoved.json();
      } catch (chyba) {
        // sem spadne jen skutečný problém (rozbitý JSON, síť) — ten chceme vidět
        console.warn(`Chyba při čtení ${cesta}:`, chyba);
        return null;
      }
    })
  );

  const akce = [];
  for (const soubor of vysledky) {
    if (!soubor) continue;
    // Položky jsou v poli pojmenovaném podle typu akce (filmy -> soubor.filmy,
    // kvizy -> soubor.kvizy...). Když to nesedí, vezmeme první pole v objektu.
    const typ = soubor.typAkce || "neznamy";
    let polozky = Array.isArray(soubor[typ]) ? soubor[typ] : null;
    if (!polozky) {
      const klic = Object.keys(soubor).find((k) => Array.isArray(soubor[k]));
      polozky = klic ? soubor[klic] : [];
    }
    for (const polozka of polozky) {
      // píčovinky jdou do data/ rovnou ze scraperu (bez AI kroku), takže skóre
      // a popis se doplňují až tady podle druhu akce v názvu (viz DRUHY_PICOVINEK).
      // Doplňuje se jen co chybí — popis vyloupnutý scraperem z názvu má přednost.
      if (typ === "picovinky") {
        const druh = druhPicovinky(polozka.nazevCz);
        if (druh) {
          if (polozka.estetickeSkore == null) polozka.estetickeSkore = druh.skore;
          if (polozka.popis == null) polozka.popis = druh.popis;
        }
      }
      akce.push({ typAkce: typ, data: polozka });
    }
  }
  return akce;
}

// ---- filmy na doma: načtení a render ----

// Lazy načtení data/filmy_doma.json (až při prvním zapnutí režimu — soubor má 3+ MB).
// Každý film dostane předpočítaný "hledaci" řetězec (název + režie + rok + žánr bez
// diakritiky), ať fulltext při psaní nefiltruje přes normalize() tři tisíce položek pořád dokola.
async function nactiFilmyDoma() {
  if (FILMY_DOMA) return FILMY_DOMA;
  try {
    // no-cache je tu zásadní: fetch běží až při kliknutí na pás, takže ho nekryje
    // ani Ctrl+F5 — bez něj umí prohlížeč podstrčit starý JSON z diskové cache
    // vedle filmotéky se stahuje i čekárna (data/filmy_doma_pridane.json = filmy, co si
    // Bob přidal sám přes skill /cekarna); chybějící/rozbitý soubor čekárny nic nezastaví
    const [odpoved, cekarna] = await Promise.all([
      fetch("data/filmy_doma.json", { cache: "no-cache" }),
      fetch("data/filmy_doma_pridane.json", { cache: "no-cache" })
        .then((r) => (r.ok ? r.json() : { filmy: [] }))
        .catch(() => ({ filmy: [] })),
    ]);
    if (!odpoved.ok) throw new Error(`HTTP ${odpoved.status}`);
    const soubor = await odpoved.json();
    // příznak "cekarna" se dává až tady podle souboru, v JSONu ho není potřeba nosit;
    // film, co už ve filmotéce je (stejné ID), se z čekárny nepřidává podruhé
    const zaklad = (soubor.filmy || []).map((f) => ({ ...f, cekarna: false }));
    const znama = new Set(zaklad.map(domaId));
    const pridane = (cekarna.filmy || [])
      .map((f) => ({ ...f, cekarna: true }))
      .filter((f) => !znama.has(domaId(f)));
    FILMY_DOMA = [...zaklad, ...pridane].map((f) => ({ data: f, hledaci: hledaciDoma(f), druh: druhFilmuDoma(f) }));
    // triáž čekárny (✓/✕ z localStorage) — postaví i DOMA_MAPA
    aplikujTriaz();
    // skóre žebříčku se počítá per druh (film/seriál/dokument) a druh se pozná až
    // z dat filmotéky → přepočet teď; pak teprve řazení podle skóre (a dál už jen
    // po přepnutí dudlíku / změně žebříčku)
    prepocitejSkoreZebricku();
    seradFilmyDoma();
  } catch (chyba) {
    console.warn("Chyba při čtení data/filmy_doma.json:", chyba);
    FILMY_DOMA = []; // ať se to nezkouší stahovat pořád dokola a appka žije dál
  }
  return FILMY_DOMA;
}

// slova "cekarna" a "cesky/ceske" jsou v hledacím řetězci schválně — napsat je
// do hledání = ukázat jen nepřetříděné přídavky / jen české filmy, bez dalšího tlačítka
// (příznak "cesky": true nese JSON u české a československé produkce)
function hledaciDoma(f) {
  return bezDiakritiky(
    [f.nazevCz, f.nazevOrig, f.rezie, f.rok, f.zanr,
     f.hraji, f.scenar, f.kamera,
     f.cekarna && "cekarna", f.cesky && "cesky ceske cesko",
     f.zeme, zemeCesky(f.zeme)]
      .filter(Boolean).join(" ")
  );
}

// Země původu (pole `zeme`, anglicky jako v OMDb: "France, Italy") → česká slova
// do hledacího řetězce, ať jde psát "francie", "franc", "francouzský" i "francouzská".
// Hodnota = [podstatné jméno, kmen přídavného jména]; kmen dostane koncovky -y/-a/-e.
// Země, která tu chybí, se dá najít aspoň anglicky (pole `zeme` je v řetězci taky).
// Nová země = nový řádek.
const ZEME_CESKY = {
  "United States": ["USA Amerika", "americk"],
  "United Kingdom": ["Velká Británie Anglie", "britsk anglick"],
  "France": ["Francie", "francouzsk"],
  "Italy": ["Itálie", "italsk"],
  "Germany": ["Německo", "německ"],
  "West Germany": ["Německo NSR", "německ západoněmeck"],
  "East Germany": ["Německo NDR", "německ východoněmeck"],
  "Spain": ["Španělsko", "španělsk"],
  "Portugal": ["Portugalsko", "portugalsk"],
  "Czechoslovakia": ["Československo Česko", "československ česk"],
  "Czech Republic": ["Česko", "česk"],
  "Slovakia": ["Slovensko", "slovensk"],
  "Poland": ["Polsko", "polsk"],
  "Hungary": ["Maďarsko", "maďarsk"],
  "Austria": ["Rakousko", "rakousk"],
  "Switzerland": ["Švýcarsko", "švýcarsk"],
  "Belgium": ["Belgie", "belgick"],
  "Netherlands": ["Nizozemsko Holandsko", "nizozemsk holandsk"],
  "Luxembourg": ["Lucembursko", "lucembursk"],
  "Denmark": ["Dánsko", "dánsk"],
  "Sweden": ["Švédsko", "švédsk"],
  "Norway": ["Norsko", "norsk"],
  "Finland": ["Finsko", "finsk"],
  "Iceland": ["Island", "islandsk"],
  "Ireland": ["Irsko", "irsk"],
  "Greece": ["Řecko", "řeck"],
  "Turkey": ["Turecko", "tureck"],
  "Romania": ["Rumunsko", "rumunsk"],
  "Bulgaria": ["Bulharsko", "bulharsk"],
  "Yugoslavia": ["Jugoslávie", "jugoslávsk"],
  "Serbia": ["Srbsko", "srbsk"],
  "Croatia": ["Chorvatsko", "chorvatsk"],
  "Bosnia and Herzegovina": ["Bosna", "bosensk"],
  "Slovenia": ["Slovinsko", "slovinsk"],
  "Soviet Union": ["SSSR Sovětský svaz Rusko", "sovětsk rusk"],
  "Russia": ["Rusko", "rusk"],
  "Ukraine": ["Ukrajina", "ukrajinsk"],
  "Georgia": ["Gruzie", "gruzínsk"],
  "Estonia": ["Estonsko", "estonsk"],
  "Latvia": ["Lotyšsko", "lotyšsk"],
  "Lithuania": ["Litva", "litevsk"],
  "Japan": ["Japonsko", "japonsk"],
  "China": ["Čína", "čínsk"],
  "Hong Kong": ["Hongkong", "hongkongsk čínsk"],
  "Taiwan": ["Tchaj-wan", "tchajwansk"],
  "South Korea": ["Jižní Korea Korea", "korejsk jihokorejsk"],
  "North Korea": ["Severní Korea", "severokorejsk"],
  "India": ["Indie", "indick"],
  "Iran": ["Írán", "íránsk"],
  "Israel": ["Izrael", "izraelsk"],
  "Lebanon": ["Libanon", "libanonsk"],
  "Egypt": ["Egypt", "egyptsk"],
  "Morocco": ["Maroko", "marock"],
  "Tunisia": ["Tunisko", "tunisk"],
  "Algeria": ["Alžírsko", "alžírsk"],
  "Senegal": ["Senegal", "senegalsk"],
  "South Africa": ["Jižní Afrika JAR", "jihoafrick"],
  "Thailand": ["Thajsko", "thajsk"],
  "Indonesia": ["Indonésie", "indonésk"],
  "Philippines": ["Filipíny", "filipínsk"],
  "Vietnam": ["Vietnam", "vietnamsk"],
  "Singapore": ["Singapur", "singapursk"],
  "Australia": ["Austrálie", "australsk"],
  "New Zealand": ["Nový Zéland", "novozélandsk"],
  "Canada": ["Kanada", "kanadsk"],
  "Mexico": ["Mexiko", "mexick"],
  "Cuba": ["Kuba", "kubánsk"],
  "Brazil": ["Brazílie", "brazilsk"],
  "Argentina": ["Argentina", "argentinsk"],
  "Chile": ["Chile", "chilsk"],
  "Colombia": ["Kolumbie", "kolumbijsk"],
  "Uruguay": ["Uruguay", "uruguaysk"],
  "Peru": ["Peru", "perusk"],
  "Jamaica": ["Jamajka", "jamajsk"],
  "Panama": ["Panama", "panamsk"],
  "Guatemala": ["Guatemala", "guatemalsk"],
  "Ivory Coast": ["Pobřeží slonoviny", "slonovinsk"],
  "Mali": ["Mali", "malijsk"],
  "Cameroon": ["Kamerun", "kamerunsk"],
  "Zimbabwe": ["Zimbabwe", "zimbabwsk"],
  "Burkina Faso": ["Burkina Faso", "burkinsk"],
  "Mauritania": ["Mauritánie", "mauritánsk"],
  "North Macedonia": ["Makedonie Severní Makedonie", "makedonsk"],
  "Kazakhstan": ["Kazachstán", "kazašsk"],
  "Mongolia": ["Mongolsko", "mongolsk"],
  "Bhutan": ["Bhútán", "bhútánsk"],
  "Afghanistan": ["Afghánistán", "afghánsk"],
  "Palestine": ["Palestina", "palestinsk"],
  "Saudi Arabia": ["Saúdská Arábie", "saúdsk"],
  "United Arab Emirates": ["Spojené arabské emiráty SAE", "emirátsk"],
  "Qatar": ["Katar", "katarsk"],
};

function zemeCesky(zeme) {
  if (!zeme) return "";
  return zeme.split(",").map((z) => {
    const cz = ZEME_CESKY[z.trim()];
    if (!cz) return "";
    const tvary = cz[1].split(" ").flatMap((kmen) => [kmen + "y", kmen + "a", kmen + "e"]);
    return [cz[0], ...tvary].join(" ");
  }).join(" ");
}

// ID pro srdíčka ve filmotéce — vlastní prefix, ať se watchlist "na doma" nemíchá
// s oblíbenými u filmů v kinech (jiný seznam, jiný význam srdíčka)
function domaId(film) {
  return akceId({ typAkce: "filmy_doma", data: film });
}

// Karta filmu "na doma" — stejné rozložení jako filmová karta: v kolečku estetické
// skóre (Bobovo ze žebříčku, jinak AI), ve žlutém řádku vážený průměr + films101/IMDb.
// Bez projekcí (žádné nejsou), popis se dočasně bere z duvodSkore (viz JSON kontrakt).
function vykresliKartuFilmuDoma(film, id) {
  // obě metriky přes helpery — se zapnutým dudlíkem už jsou po srážce za dobovou zátěž
  // (Bobovo skóre dudlík nesráží)
  const ai = hodnotaNebo(skoreDomaAI(film));
  const bob = bobovoSkore(id);
  const skore = bob ?? ai;
  const rezieRok = [film.rezie, film.rok].filter(Boolean).join(" · ");
  const srazka = dobovaPenalizace(film);
  const titulSkore = bob !== null
    ? "Tvoje skóre ze žebříčku · klik = žebříček"
    : `Estetické skóre${srazka ? ` po srážce −${srazka} za dobovou zátěž` : ""} · klik = viděno, další klik = žebříček`;

  // žlutý řádek: vpředu vážený průměr s ikonkou (zaokrouhlený), za ním films101/IMDb
  const prumer = prumerDoma(film);
  const est =
    prumer !== null && prumer !== undefined
      ? `<span class="prumer">${IKONA_PRUMER}${escapeHtml(Math.round(prumer))}</span>`
      : "";
  const f101 =
    film.hodnoceni?.films101 !== null && film.hodnoceni?.films101 !== undefined
      ? `<span class="zdroj"><strong>f101</strong> <span class="zdroj-cislo">${escapeHtml(film.hodnoceni.films101)}</span></span>`
      : "";
  // filmy z čekárny nemají films101, místo něj ukážou IMDb z OMDb
  const imdb =
    !f101 && film.hodnoceni?.imdb != null
      ? `<span class="zdroj"><strong>IMDb</strong> <span class="zdroj-cislo">${escapeHtml(film.hodnoceni.imdb)}</span></span>`
      : "";
  const radekHodnoceni = `<div class="hodnoceni-radek">${est + f101 + imdb || '<span class="bez-hodnoceni">Bez hodnocení</span>'}</div>`;

  return `
    <article class="karta karta-doma" data-film-id="${encodeURIComponent(id)}">
      <div class="karta-vrch">
        <div class="karta-vrch-text">
          <div class="karta-titulky">
            <h2>${escapeHtml(film.nazevCz)}</h2>
            ${film.nazevOrig && film.nazevOrig !== film.nazevCz ? `<p class="nazev-orig">${escapeHtml(film.nazevOrig)}</p>` : ""}
          </div>

          <div class="meta-blok">
            ${film.cekarna ? `
              <div class="cekarna-triaz">
                <span class="stitek-cekarna" title="Přidal jsi sám (čekárna)">čekárna</span>
                <button type="button" class="triaz-btn triaz-beru" data-id="${encodeURIComponent(id)}" data-akce="beru"
                        title="Beru — do filmotéky (štítek zmizí)" aria-label="Beru do filmotéky">✓</button>
                <button type="button" class="triaz-btn triaz-pryc" data-id="${encodeURIComponent(id)}" data-akce="pryc"
                        title="Pryč — smazat z čekárny" aria-label="Smazat z čekárny">✕</button>
              </div>` : ""}
            <div class="meta-radek">${escapeHtml(hodnotaNebo(rezieRok))}</div>
            <div class="meta-radek">${escapeHtml(hodnotaNebo(film.zanr))}</div>
            ${radekHodnoceni}
          </div>
        </div>

        <div class="karta-vpravo">
          <div class="skore skore-klik${VIDENO.has(id) || poradiVZebricku(id) ? " videno" : ""}${bob !== null ? " bobovo" : ""}"
               data-id="${encodeURIComponent(id)}" data-ai="${escapeHtml(ai)}"
               title="${escapeHtml(titulSkore)}">${escapeHtml(skore)}</div>
          ${vykresliSrdce(id, OBLIBENE.has(id))}
          ${film.cekarna ? "" : `<button type="button" class="triaz-btn triaz-pryc smazat-film" data-id="${encodeURIComponent(id)}" data-akce="pryc"
                  title="Pryč — smazat z filmotéky" aria-label="Smazat z filmotéky">✕</button>`}
        </div>
      </div>

      <p class="popis">${escapeHtml(hodnotaNebo(film.duvodSkore ?? film.popis))}</p>

      ${vykresliTrailer(film.trailerUrl)}
    </article>
  `;
}

// ---- dashboard filmu (fullscreen popup ve filmotéce) ----

// Klik na kartu filmotéky otevře přes celé okno dashboard: velký trailer, plné texty,
// skóre, a boxíky-rozcestníky = předpřipravené vyhledávací odkazy (appka nic nestahuje,
// jen chytře zkonstruuje dotaz a otevře ho v novém tabu — viz tvrdé pravidlo bez API).

function ytSearch(dotaz) {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(dotaz)}`;
}

function googleSearch(dotaz) {
  return `https://www.google.com/search?q=${encodeURIComponent(dotaz)}`;
}

// Boxíky-rozcestníky po sekcích. Dotazy staví na originálním názvu + roku (+ režii),
// to vyhledávače trefují nejlíp. Každá položka: [emoji, popisek, url].
function dashBoxy(film) {
  const nazev = film.nazevOrig || film.nazevCz || "";
  const rok = film.rok || "";
  const rezie = film.rezie || "";
  const zaklad = `${nazev} ${rok}`.trim();
  // čtvrtý prvek položky: true = boxík přes celou šířku sloupce, pátý = id pro pozdější dolití
  return [
    ["Kde to vidět", [
      // start jako neškodný fallback (Stremio homepage); naplnImdbAStremio přepne na
      // přímý deep link, jakmile dohledá IMDb ID (recykluje se s IMDb boxíkem níže)
      ["▶️", "Otevřít ve Stremiu", "https://www.strem.io/", true, "dash-stremio-box"],
      ["🔍", "Google", googleSearch(`${zaklad} film`), true],
    ]],
    ["Hlubší ponor", [
      ["🎙️", "Rozhovory s režisérem", ytSearch(`${rezie} interview ${nazev}`)],
      ["🎬", "Making-of a dokumenty", ytSearch(`${zaklad} making of documentary`)],
      ["🧠", "Video eseje a rozbory", ytSearch(`${zaklad} video essay analysis`)],
      ["🎵", "Soundtrack", ytSearch(`${zaklad} soundtrack`)],
    ]],
    ["Kritika", [
      ["✍️", "Roger Ebert", googleSearch(`site:rogerebert.com ${nazev}`)],
      ["🏛️", "Criterion eseje", googleSearch(`site:criterion.com ${nazev} essay`)],
      ["🟢", "Letterboxd recenze", `https://letterboxd.com/search/${encodeURIComponent(nazev)}/`],
    ]],
    // Profily: ani ČSFD, ani RT/Metacritic nemají veřejné CORS API pro přímý lookup
    // (jen IMDb má — viz imdbId níže), takže jedou přes site-scoped Google s rokem —
    // u běžných názvů (Solaris, Stalker) je to spolehlivější než fuzzy search webu
    // samotného, protože rok v dotazu prakticky vždy vytáhne správný film jako první.
    ["Profily", [
      // IMDb start jako fallback hledání; naplnImdbBox po vyhodnocení nahradí přímým odkazem
      ["🎞️", "IMDb", `https://www.imdb.com/find/?q=${encodeURIComponent(zaklad)}`, false, "dash-imdb-box"],
      ["🇨🇿", "ČSFD", googleSearch(`site:csfd.cz/film ${zaklad}`)],
      ["🍅", "Rotten Tomatoes", googleSearch(`site:rottentomatoes.com/m ${zaklad}`)],
      ["Ⓜ️", "Metacritic", googleSearch(`site:metacritic.com/movie ${zaklad}`)],
    ]],
  ];
}

// Pás příbuzných filmů dole: primárně další filmy téhož režiséra ze STEJNÉHO zdroje
// (filmotéka, nebo právě hrané v kinech), když žádné nejsou, spadne na "podobný vibe".
// U kinokaret navíc zkusí i filmotéku jako bonusový zdroj (pokud je už načtená —
// žádný nucený fetch jen kvůli otevření dashboardu). Vrací položky jako {data, typ},
// protože každá může pocházet z jiného datasetu (tile pak podle typu ví, jak se otevřít).
function dashPribuzne(film, typ) {
  const idAktualni = akceId({ typAkce: typ, data: film });

  const vlastniZdroj = (
    typ === "filmy_doma"
      ? FILMY_DOMA.map((f) => f.data)
      : VSECHNY_AKCE.filter((a) => a.typAkce === "filmy").map((a) => a.data)
  ).map((d) => ({ data: d, typ }));

  const bonusZdroj =
    typ !== "filmy_doma" && FILMY_DOMA
      ? FILMY_DOMA.map((f) => ({ data: f.data, typ: "filmy_doma" }))
      : [];

  const kandidati = [...vlastniZdroj, ...bonusZdroj].filter(
    (k) => akceId({ typAkce: k.typ, data: k.data }) !== idAktualni
  );

  const odRezisera = kandidati.filter((k) => k.data.rezie && k.data.rezie === film.rezie);
  if (odRezisera.length) {
    // bez limitu — pás je svislý sloupec s prostorem do nekonečna
    return { titulek: `Další od: ${film.rezie}`, polozky: odRezisera, rezie: true };
  }

  // "podobný vibe" dává smysl jen v bohaté filmotéce — pár desítek právě hraných
  // filmů v kinech by beztak ukázalo skoro totéž, co je vidět na hlavní stránce
  if (typ === "filmy_doma") {
    const hlavniZanr = (film.zanr || "").split(",")[0].trim().toLowerCase();
    const rok = Number(film.rok) || null;
    const vibe = vlastniZdroj.filter((k) => {
      if (akceId({ typAkce: k.typ, data: k.data }) === idAktualni) return false;
      if (!hlavniZanr || !(k.data.zanr || "").toLowerCase().includes(hlavniZanr)) return false;
      const r = Number(k.data.rok);
      return !rok || (r && Math.abs(r - rok) <= 15);
    });
    return { titulek: "Podobný vibe (žánr a éra)", polozky: vibe.slice(0, 12), rezie: false };
  }

  return { titulek: "Podobné filmy", polozky: [], rezie: false };
}

// Trailer pro dashboard: velká facade s maxres thumbnailem (fallback na hqdefault,
// maxres u starých filmů často chybí). Bez traileru nabídne aspoň vyhledání na YT.
function vykresliDashTrailer(film) {
  const id = youtubeId(film.trailerUrl);
  if (id) {
    // wrapper je nutný: prehrajFacade nahrazuje facade.parentElement.innerHTML
    // iframem — bez vlastního obalu by tím parentem byl rovnou .dash-hlavni
    // a spuštění trailem by smazalo i popis a wiki box pod ním (byl to bug)
    return `
      <div class="dash-trailer-slot">
        <button type="button" class="trailer-facade dash-trailer" data-yt-id="${id}" aria-label="Přehrát trailer">
          <img class="trailer-thumb" src="https://i.ytimg.com/vi/${id}/maxresdefault.jpg" alt=""
               onerror="this.onerror=null;this.src='https://i.ytimg.com/vi/${id}/hqdefault.jpg'"
               onload="if(this.naturalWidth<=120){this.onload=null;this.src='https://i.ytimg.com/vi/${id}/hqdefault.jpg';}">
          <span class="trailer-play" aria-hidden="true"></span>
        </button>
      </div>`;
  }
  const dotaz = `${film.nazevOrig || film.nazevCz || ""} ${film.rok || ""} trailer`.trim();
  return `
    <div class="dash-trailer dash-trailer-chybi">
      <p>Trailer se nepodařilo dohledat.</p>
      <a href="${ytSearch(dotaz)}" target="_blank" rel="noopener">Zkusit najít na YouTube →</a>
    </div>`;
}

// ---- Wikipedia box (jediná povolená API výjimka — otevřené API, bez klíče, CORS) ----
// Jeden dotaz: fulltext search + intro extract + hlavní obrázek + kanonická URL.
// Primárně anglická Wikipedia (filmová pokrytost), fallback česká. Cache per film.

const WIKI_CACHE = new Map(); // domaId -> {titul, text, obrazek, url} | null

async function hledejWiki(host, dotaz) {
  const url =
    `https://${host}/w/api.php?action=query&generator=search` +
    `&gsrsearch=${encodeURIComponent(dotaz)}&gsrlimit=1` +
    `&prop=extracts|pageimages|info&explaintext=1&exsectionformat=wiki` + // celý článek, nadpisy jako "== Plot =="
    `&piprop=original&pilicense=any&inprop=url&format=json&origin=*`; // pilicense=any: plakáty jsou non-free
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const j = await r.json();
    const pages = j.query?.pages;
    if (!pages) return null;
    const p = Object.values(pages)[0];
    if (!p || !p.extract) return null;
    return {
      titul: p.title,
      text: p.extract,
      obrazek: p.original?.source || null,
      url: p.fullurl || `https://${host}/wiki/${encodeURIComponent(p.title)}`,
    };
  } catch {
    return null;
  }
}

async function nactiWiki(film, typ) {
  const id = akceId({ typAkce: typ, data: film });
  if (WIKI_CACHE.has(id)) return WIKI_CACHE.get(id);
  const nazev = film.nazevOrig || film.nazevCz || "";
  const dotaz = `${nazev} ${film.rok || ""} film`.trim();
  const vysledek =
    (await hledejWiki("en.wikipedia.org", dotaz)) ||
    (await hledejWiki("cs.wikipedia.org", dotaz));
  WIKI_CACHE.set(id, vysledek);
  return vysledek;
}

// Za tímhle nadpisem už v plaintextu nic čitelného není (seznamy odkazů, citace) —
// článek se usekne před první z těchto sekcí (EN i CZ varianty)
const WIKI_STOP_SEKCE = new Set([
  "references", "external links", "see also", "further reading", "notes",
  "bibliography", "sources", "footnotes",
  "reference", "externí odkazy", "odkazy", "literatura", "poznámky", "související články",
]);

// Plaintext extract (nadpisy jako "== Plot ==") -> HTML s pořádnými odstavci.
// DŮLEŽITÉ: MediaWiki extract odděluje jednotlivé odstavce JEN JEDNÍM \n — dvojitý
// \n\n se objevuje pouze před nadpisem sekce. Proto je každý neprázdný řádek vlastní
// <p> (i položky seznamů typu Cast — vyjde to jako spaced list, ne jako slitý blok).
// Prázdné řádky (jen kolem nadpisů) se přeskočí, nenesou obsah.
function wikiTextNaHtml(text) {
  const vystup = [];
  for (const radek of String(text).split("\n")) {
    if (!radek.trim()) continue;
    const nadpis = radek.match(/^(={2,})\s*(.+?)\s*={2,}$/);
    if (nadpis) {
      if (WIKI_STOP_SEKCE.has(nadpis[2].trim().toLowerCase())) break;
      // úroveň podle počtu "=" (== hlavní, === podsekce)
      const trida = nadpis[1].length > 2 ? "dash-wiki-nadpis dash-wiki-podnadpis" : "dash-wiki-nadpis";
      vystup.push(`<span class="${trida}">${escapeHtml(nadpis[2])}</span>`);
      continue;
    }
    vystup.push(`<p>${escapeHtml(radek)}</p>`);
  }
  return vystup.join("");
}

// Doplní wiki box v otevřeném dashboardu (volá se async po vykreslení skeletonu).
// Guard: mezitím mohl uživatel přejít na jiný film — pak výsledek zahodit.
async function naplnWikiBox(film, typ) {
  const overlay = document.getElementById("dashboard-film");
  const id = akceId({ typAkce: typ, data: film });
  const wiki = await nactiWiki(film, typ);
  if (overlay.hidden || decodeURIComponent(overlay.dataset.filmId || "") !== id) return;
  const box = overlay.querySelector(".dash-wiki-obsah");
  if (!box) return;
  if (!wiki) {
    box.innerHTML =
      '<p class="dash-wiki-nenalezeno">Na Wikipedii se nepodařilo nic dohledat.</p>';
    return;
  }
  // plakát plave vpravo uvnitř scrollovatelného textu — novinová sazba
  box.innerHTML = `
    <div class="dash-wiki-text">${wiki.obrazek ? `<img class="dash-wiki-obrazek" src="${escapeHtml(wiki.obrazek)}" alt="" loading="lazy">` : ""}${wikiTextNaHtml(wiki.text)}</div>
    <a class="dash-wiki-odkaz" href="${escapeHtml(wiki.url)}" target="_blank" rel="noopener">číst celé na Wikipedii (${escapeHtml(wiki.titul)}) →</a>`;
}

// ---- IMDb přímý odkaz (druhá povolená API výjimka — veřejný, CORS-povolený
// suggest endpoint, který IMDb sám používá pro našeptávač; bez klíče, bez AI) ----
// RT a Metacritic obdobný endpoint nemají (ověřeno — CORS blokuje), proto tam
// zůstává jen site-scoped Google z dashBoxy výše.

const IMDB_CACHE = new Map(); // domaId -> "tt1234567" | null

async function imdbId(film, typ) {
  const id = akceId({ typAkce: typ, data: film });
  if (film.imdbId) return film.imdbId; // filmotéka i čekárna ho nesou v datech, dohledávají se jen kina
  if (IMDB_CACHE.has(id)) return IMDB_CACHE.get(id);
  const nazev = (film.nazevOrig || film.nazevCz || "").trim();
  const slug = nazev.toLowerCase().replace(/[^a-z0-9]+/g, "");
  let vysledek = null;
  if (slug) {
    try {
      const r = await fetch(
        `https://v2.sg.media-imdb.com/suggestion/${slug[0]}/${encodeURIComponent(slug)}.json`
      );
      if (r.ok) {
        const j = await r.json();
        const kandidati = (j.d || []).filter((x) => x.qid === "movie" || x.q === "feature");
        const rok = Number(film.rok) || null;
        // přesná shoda roku vyhrává (řeší remaky/stejnojmenné filmy)
        const presny = rok ? kandidati.find((k) => k.y === rok) : null;
        if (presny) {
          vysledek = presny.id;
        } else if (rok) {
          // bez přesné shody zkusit nejbližší rok, s tolerancí (premiéra vs. certifikace apod.)
          const nejblizsi = kandidati.slice().sort((a, b) => Math.abs(a.y - rok) - Math.abs(b.y - rok))[0];
          if (nejblizsi && Math.abs(nejblizsi.y - rok) <= 1) vysledek = nejblizsi.id;
        } else if (kandidati.length) {
          // Filmy (karty z kin) rok v datech nemají — bereme nejprominentnějšího kandidáta
          // podle IMDb ranku (nižší = známější). U artových/klasických titulů z Bobova
          // programu skoro vždy jasně vyhraje skutečný film nad dokumenty o natáčení,
          // remaky apod. (viz "Anatomie pádu" — film rank ~1000 vs. dokument rank ~277000).
          vysledek = kandidati.slice().sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity))[0].id;
        }
      }
    } catch {
      /* selhání = zůstane null, box spadne na fallback vyhledávání */
    }
  }
  IMDB_CACHE.set(id, vysledek);
  return vysledek;
}

// Doplní přímé odkazy do IMDb a Stremio boxíků v otevřeném dashboardu (guard jako
// u wiki boxu). Obojí staví na stejném dohledaném ID, proto jeden společný lookup —
// Stremio adresuje obsah přes IMDb ID stejně jako IMDb samo (Cinemeta addon).
async function naplnImdbAStremio(film, typ) {
  const overlay = document.getElementById("dashboard-film");
  const id = akceId({ typAkce: typ, data: film });
  const tt = await imdbId(film, typ);
  if (!tt || overlay.hidden || decodeURIComponent(overlay.dataset.filmId || "") !== id) return;
  const imdbBox = document.getElementById("dash-imdb-box");
  if (imdbBox) imdbBox.href = `https://www.imdb.com/title/${tt}/`;
  const stremioBox = document.getElementById("dash-stremio-box");
  // detail deep link (bez autoPlay) — otevře stránku filmu ve Stremiu, uživatel
  // si vybere zdroj sám; autoPlay=true by u nenainstalovaných/nenaladěných
  // addonů mohlo skončit prázdnou obrazovkou místo přehledu zdrojů
  if (stremioBox) stremioBox.href = `stremio:///detail/movie/${tt}/${tt}`;
}

// Řádky "Režie / Scénář / Kamera / Hrají" v hlavičce dashboardu. Pole `hraji`, `scenar`
// a `kamera` jsou v datech jako "Jméno, Jméno" (doplňuje je tvurci.py z Wikidat a OMDb);
// co chybí, se nevykreslí. Ve filmotéce je každé jméno klikací = vyhledá jeho filmy.
function vykresliTvurce(film, typ) {
  const jmena = (text) => (text || "").split(",").map((j) => j.trim()).filter(Boolean);
  const radky = [
    ["Režie", jmena(film.rezie)],
    ["Scénář", jmena(film.scenar)],
    ["Kamera", jmena(film.kamera)],
    ["Hrají", jmena(film.hraji)],
  ].filter(([, j]) => j.length);
  return `<dl class="dash-tvurci">${radky
    .map(([popisek, j]) => `<dt>${popisek}</dt><dd>${j
      // jméno i s čárkou v jednom nezalomitelném kusu, ať čárka neuteče na nový řádek
      .map((jm, i) => `<span class="dash-jmeno-obal">${typ === "filmy_doma"
        ? `<button type="button" class="dash-jmeno" data-hledat="${escapeHtml(jm)}" title="Vyhledat ve filmotéce">${escapeHtml(jm)}</button>`
        : escapeHtml(jm)}${i < j.length - 1 ? "," : ""}</span>`)
      .join(" ")}</dd>`)
    .join("")}</dl>`;
}

// ---- filmografie režisérů (data/filmografie.json) ----
// {osoby: {"Q…": {jmeno, filmy: [[název, rok, imdbId], …]}}, filmy: {imdbId: ["Q…", …]}}
// Klíčem je osoba z Wikidat, ne jméno — jinak by se slili třeba dva režiséři George Miller.
// Soubor se stahuje až při prvním otevření detailu; když chybí, zůstane seznam jen z filmotéky.
let FILMOGRAFIE = null; // Promise, ať se nestahuje dvakrát

function nactiFilmografie() {
  if (!FILMOGRAFIE) {
    FILMOGRAFIE = fetch("data/filmografie.json", { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return FILMOGRAFIE;
}

function vykresliTile(p, typP) {
  return `
      <button type="button" class="dash-tile" data-film-id="${encodeURIComponent(akceId({ typAkce: typP, data: p }))}" data-typ="${escapeHtml(typP)}">
        <span class="dash-tile-nazev">${escapeHtml(p.nazevCz)}</span>
        <span class="dash-tile-meta">${escapeHtml(p.rok || "—")} · <strong>${escapeHtml(hodnotaNebo(typP === "filmy_doma" ? skoreDoma(p) : p.estetickeSkore))}</strong></span>
      </button>`;
}

// Přepíše pás "Další od…" úplnou filmografií: chronologicky, filmy z filmotéky jako
// normální dlaždice se skóre, ostatní ztlumeně s odkazem na IMDb.
async function naplnFilmografii(film, typ) {
  if (typ !== "filmy_doma" || !film.imdbId) return;
  const id = akceId({ typAkce: typ, data: film });
  const data = await nactiFilmografie();
  const overlay = document.getElementById("dashboard-film");
  // mezitím mohl Bob přejít na jiný film
  if (overlay.hidden || decodeURIComponent(overlay.dataset.filmId || "") !== id) return;
  // Stálé dvojice (Coenové, Wachowski) mají skoro totožný seznam → sloučit do jednoho:
  // když se s už zařazeným překrývá aspoň z poloviny kratšího z nich.
  const osoby = [];
  for (const q of data?.filmy[film.imdbId] || []) {
    const o = data.osoby[q];
    if (!o) continue;
    const spolu = osoby.find((x) => {
      const ma = new Set(x.filmy.map((f) => f[2]));
      const spolecne = o.filmy.filter((f) => ma.has(f[2])).length;
      return spolecne > 1 && spolecne >= Math.min(x.filmy.length, o.filmy.length) / 2;
    });
    if (!spolu) {
      osoby.push({ jmeno: o.jmeno, filmy: o.filmy });
      continue;
    }
    const ma = new Set(spolu.filmy.map((f) => f[2]));
    spolu.jmeno += `, ${o.jmeno}`;
    spolu.filmy = [...spolu.filmy, ...o.filmy.filter((f) => !ma.has(f[2]))];
  }
  const pas = document.getElementById("dash-pas");
  if (!osoby.length || !pas) return;

  const mame = new Map(FILMY_DOMA.filter((f) => f.data.imdbId).map((f) => [f.data.imdbId, f.data]));
  const vKosi = new Set([...KOS_MAPA.entries()].filter(([idK]) => SMAZANE.has(idK)).map(([, k]) => k.polozka.data.imdbId));
  // u našich filmů platí náš rok (Wikidata ho občas nemají nebo berou jinou premiéru)
  const rokFilmu = ([, rok, tt]) => Number(mame.get(tt)?.rok || rok) || 0;
  pas.innerHTML = osoby
    .map((o) => {
      // aktuální film v seznamu zůstává (označený), ať je vidět, kde v jeho dráze leží
      const nase = o.filmy.filter(([, , tt]) => mame.has(tt)).length;
      const polozky = [...o.filmy]
        .sort((a, b) => rokFilmu(a) - rokFilmu(b))
        .map(([nazev, rok, tt]) => {
          if (tt === film.imdbId) {
            return `<div class="dash-tile dash-tile-tenhle"><span class="dash-tile-nazev">${escapeHtml(film.nazevCz)}</span><span class="dash-tile-meta">${escapeHtml(film.rok)} · tenhle film</span></div>`;
          }
          if (mame.has(tt)) return vykresliTile(mame.get(tt), "filmy_doma");
          return `<a class="dash-tile dash-tile-chybi" href="https://www.imdb.com/title/${escapeHtml(tt)}/" target="_blank" rel="noopener" title="Otevřít na IMDb"><span class="dash-tile-nazev">${escapeHtml(nazev)}</span><span class="dash-tile-meta">${escapeHtml(rok || "—")} · ${vKosi.has(tt) ? "v koši" : "není ve filmotéce"} ↗</span></a>`;
        })
        .join("");
      return `
        <h3>Filmografie: ${escapeHtml(o.jmeno)}</h3>
        <p class="dash-pas-soucet">ve filmotéce ${nase} z ${o.filmy.length}</p>
        <div class="dash-tiles">${polozky}</div>`;
    })
    .join("");
}

function vykresliDashboard(film, typ) {
  const id = akceId({ typAkce: typ, data: film });
  const zanry = (film.zanr || "")
    .split(",").map((z) => z.trim()).filter(Boolean)
    .map((z) => `<span class="dash-zanr">${escapeHtml(z)}</span>`).join("");

  // filmotéka: obě metriky po případné srážce dudlíku (kina dudlík nemají — helpery vrací
  // hodnotu beze změny, když film pole dobovaZatez nemá)
  const prumer = typ === "filmy_doma" ? prumerDoma(film) : film.hodnoceni?.vazenePrumer;
  // AI skóre (po dudlíku) a Bobovo ze žebříčku, které ho přebíjí
  const estAI = typ === "filmy_doma" ? skoreDomaAI(film) : film.estetickeSkore;
  const bob = bobovoSkore(id);
  const estSkore = bob ?? estAI;
  const srazka = typ === "filmy_doma" && bob === null ? dobovaPenalizace(film) : 0;

  // Hlavní text: popis, pak (jen když se liší) duvodSkore, pak vlastní recenze — stejné
  // pořadí jako na kartě "Filmy". U filmotéky je popis===duvodSkore (dočasná vlastnost
  // kontraktu), takže se ukáže jen jednou; vlastniRecenze tam navíc vůbec není.
  const textBloky = [`<p class="dash-popis">${escapeHtml(hodnotaNebo(film.popis))}</p>`];
  if (film.duvodSkore && film.duvodSkore !== film.popis) {
    textBloky.push(`<p class="dash-duvod">${escapeHtml(film.duvodSkore)}</p>`);
  }
  if (film.vlastniRecenze) {
    textBloky.push(`<p class="dash-duvod">${escapeHtml(film.vlastniRecenze)}</p>`);
  }

  // žlutý řádek pod skóre: filmotéka má films101, běžné filmy RT/MC/IMDb z OMDb
  // (stejná pole jako karta, jen kompaktněji) — obojí sdílí vážený průměr na začátku.
  let skoreVedlejsi = prumer != null
    ? `<span>${IKONA_PRUMER}${escapeHtml(typ === "filmy_doma" ? Math.round(prumer) : prumer)} vážený průměr</span>`
    : "";
  if (typ === "filmy_doma") {
    const f101 = film.hodnoceni?.films101;
    if (f101 != null) skoreVedlejsi += `<span><strong>f101</strong> ${escapeHtml(f101)}/5</span>`;
  }
  // RT/MC/IMDb z OMDb mají kina i filmy z čekárny (filmotéka z films101 je nemá → nic)
  {
    skoreVedlejsi += [
      ["RT", film.hodnoceni?.rottenTomatoes],
      ["MC", film.hodnoceni?.metacritic],
      ["IMDb", film.hodnoceni?.imdb],
    ]
      .filter(([, v]) => v !== null && v !== undefined)
      .map(([n, v]) => `<span><strong>${n}</strong> ${escapeHtml(v)}</span>`)
      .join("");
  }

  // "kde a kdy" — jen běžné filmy mají skutečné projekce, filmotéka nikdy (blok se nezobrazí)
  const projekceBlok = film.projekce && film.projekce.length
    ? `<div class="dash-sekce dash-projekce">
        <h3>Kde a kdy</h3>
        ${film.specialniProjekce ? `<span class="stitek-special">${escapeHtml(hodnotaNebo(film.specialniPopis, "Speciální projekce"))}</span>` : ""}
        <ul class="projekce-seznam">${film.projekce.map((p) => vykresliRadekProjekce(p)).join("")}</ul>
      </div>`
    : "";

  const pribuzne = dashPribuzne(film, typ);
  const tiles = pribuzne.polozky
    .map(({ data: p, typ: typP }) => vykresliTile(p, typP))
    .join("");
  const hledatRezisera = pribuzne.rezie && typ === "filmy_doma"
    ? `<button type="button" class="dash-hledat-rezisera" data-hledat="${escapeHtml(film.rezie)}">vyhledat ve filmotéce →</button>`
    : "";

  const boxy = dashBoxy(film)
    .map(([sekce, polozky]) => `
      <div class="dash-sekce">
        <h3>${escapeHtml(sekce)}</h3>
        <div class="dash-linky">
          ${polozky.map(([emoji, popisek, url, cely, znacka]) => `
            <a class="dash-box${cely ? " dash-box-cely" : ""}"${znacka ? ` id="${znacka}"` : ""}
               href="${escapeHtml(url)}" target="_blank" rel="noopener">
              <span class="dash-box-emoji" aria-hidden="true">${emoji}</span>${escapeHtml(popisek)}
            </a>`).join("")}
        </div>
      </div>`)
    .join("");

  return `
    <div class="dash-obsah">
      <button type="button" class="dash-zavrit" aria-label="Zavřít">×</button>

      <header class="dash-hlavicka">
        <div class="dash-titulky">
          <h2>${escapeHtml(film.nazevCz)}</h2>
          ${film.nazevOrig && film.nazevOrig !== film.nazevCz ? `<p class="dash-orig">${escapeHtml(film.nazevOrig)}</p>` : ""}
          ${film.rok ? `<p class="dash-meta">${escapeHtml(film.rok)}</p>` : ""}
          ${vykresliTvurce(film, typ)}
          <div class="dash-zanry">${zanry}</div>
        </div>
        <div class="dash-skore-blok">
          <div class="dash-skore-hlavni">
            <div class="skore dash-skore skore-klik${VIDENO.has(id) || poradiVZebricku(id) ? " videno" : ""}${bob !== null ? " bobovo" : ""}"
                 data-id="${encodeURIComponent(id)}" data-ai="${escapeHtml(hodnotaNebo(estAI))}"
                 title="${bob !== null ? "Tvoje skóre ze žebříčku" : `Estetické skóre${srazka ? ` po srážce −${srazka} za dobovou zátěž` : ""}`} · klik = viděno, další klik = žebříček">${escapeHtml(hodnotaNebo(estSkore))}</div>
            <span class="dash-skore-popisek">${bob !== null ? `tvoje skóre (AI ${escapeHtml(hodnotaNebo(estAI))})` : srazka ? `estetické skóre −${srazka} (dudlík)` : "estetické skóre"}</span>
          </div>
          <div class="dash-skore-vedlejsi">
            ${skoreVedlejsi}
          </div>
          ${vykresliSrdce(id, OBLIBENE.has(id))}
        </div>
      </header>

      <div class="dash-telo">
        <div class="dash-hlavni">
          ${vykresliDashTrailer(film)}
          ${textBloky.join("")}
          ${projekceBlok}
          <div class="dash-sekce dash-wiki">
            <h3>Wikipedia</h3>
            <div class="dash-wiki-obsah">
              <p class="dash-wiki-nacitani">Načítám z Wikipedie…</p>
            </div>
          </div>
        </div>
        <aside class="dash-boxy">
          ${boxy}
          <div class="dash-sekce dash-pas" id="dash-pas">
            <h3>${escapeHtml(pribuzne.titulek)} ${hledatRezisera}</h3>
            ${tiles ? `<div class="dash-tiles">${tiles}</div>` : `<p class="dash-pas-prazdny">${typ === "filmy_doma" ? "V žebříčku není nic dalšího podobného — tenhle je prostě unikát." : "Nic podobného zrovna nehraje ani není ve filmotéce."}</p>`}
          </div>
        </aside>
      </div>
    </div>`;
}

// Facade traileru -> skutečný YT přehrávač (sdílí karta v seznamu i dashboard)
function prehrajFacade(facade) {
  const id = facade.dataset.ytId;
  facade.parentElement.innerHTML =
    `<iframe class="trailer-embed" src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0" ` +
    `title="Trailer" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture" ` +
    `allowfullscreen></iframe>`;
}

// Přepne oblíbenost + synchronizuje VŠECHNA srdíčka téhož filmu na stránce
// (karta v seznamu a dashboard můžou být vidět zároveň)
function prepniSrdce(srdce) {
  const id = decodeURIComponent(srdce.dataset.id);
  const noveOblibene = !OBLIBENE.has(id);
  if (noveOblibene) OBLIBENE.add(id);
  else OBLIBENE.delete(id);
  ulozOblibene();
  document.querySelectorAll(".srdce").forEach((s) => {
    if (decodeURIComponent(s.dataset.id || "") !== id) return;
    s.classList.toggle("je-oblibene", noveOblibene);
    s.setAttribute("aria-pressed", noveOblibene);
  });
  // když je zapnutý filtr oblíbených, odznačená karta musí zmizet → překreslit
  if (JEN_OBLIBENE) prekresli();
}

// typ: "filmy_doma" (filmotéka) nebo "filmy" (právě hrané v kinech) — sdílený dashboard,
// jen pár drobností (žlutý řádek, projekce, příbuzné) se podle něj chovají jinak.
function otevriDashboardFilmu(film, typ) {
  const overlay = document.getElementById("dashboard-film");
  overlay.dataset.filmId = encodeURIComponent(akceId({ typAkce: typ, data: film })); // pro guard async doplnění
  overlay.dataset.typ = typ;
  overlay.innerHTML = vykresliDashboard(film, typ);
  overlay.hidden = false;
  overlay.scrollTop = 0; // při brouzdání tile → tile začínat vždy nahoře
  document.body.classList.add("dashboard-otevreny"); // zamkne scroll pozadí
  naplnWikiBox(film, typ); // wiki box se dolije async, skeleton už stojí
  naplnFilmografii(film, typ); // "Další od režiséra" → úplná filmografie
  naplnImdbAStremio(film, typ); // IMDb + Stremio odkazy se přepnou na přímé, jakmile se dohledá ID
}

function zavriDashboard() {
  const overlay = document.getElementById("dashboard-film");
  overlay.hidden = true;
  overlay.innerHTML = ""; // uklidit případný hrající YT iframe
  document.body.classList.remove("dashboard-otevreny");
}

// Render filmotéky: fulltext filtr + srdíčka/špička + dávkování po DOMA_DAVKA kartách.
// "Zobrazit další" je poslední prvek gridu a jen zvedne DOMA_LIMIT.
// Rozebere fulltextový dotaz filmotéky: rozmezí let ("1950-1960", i s pomlčkou/en-dash
// a mezerami okolo) se vyloupne jako číselný filtr roku, zbytek jede dál substringem.
// Díky tomu funguje i kombinace "bergman 1950-1960". Prohozené meze se srovnají.
// Samotný rok: 1968 = pětiletka 1968–1972 NEBO číslo v názvu (rokVNazvu — jinak by "2001"
// nenašlo Vesmírnou odyseu z 1968), "1968" v uvozovkách = přísně jen ten rok.
// Holé číslo mimo 1900..příští rok (2046, Blade Runner 2049) zůstává obyčejný text.
function rozeberDotazDoma(text) {
  let rozsahLet = null;
  let rokVNazvu = null;
  let zbytek = text.replace(/(\d{4})\s*[-–]\s*(\d{4})/, (_, od, do_) => {
    od = Number(od);
    do_ = Number(do_);
    rozsahLet = od <= do_ ? [od, do_] : [do_, od];
    return " ";
  });
  if (!rozsahLet) {
    // stačí jedna uvozovka, ať výsledky neproblikávají při psaní; mobil je mění na „ “
    zbytek = zbytek.replace(/(["„“”]?)(?<!\d)(\d{4})(?!\d)(["„“”]?)/g, (cele, pred, cislo, po) => {
      const rok = Number(cislo);
      if (rozsahLet) return cele;
      if (pred || po) {
        rozsahLet = [rok, rok];
      } else {
        if (rok < 1900 || rok > new Date().getFullYear() + 1) return cele;
        rozsahLet = [rok, rok + 4];
        rokVNazvu = cislo;
      }
      return " ";
    });
  }
  // čárka = A ZÁROVEŇ: "cekarna, serial" → obě podmínky musí platit. Termín, který je
  // přesně slovem druhu (film/seriál/dokument), nefiltruje substringem, ale podle druhu
  // — "film" by jinak chytal i žánry "Film-Noir"/"Period Film". Víc druhů = NEBO.
  const terminy = [];
  const druhy = new Set();
  zbytek.split(",").forEach((kus) => {
    const t = bezDiakritiky(kus.replace(/\s+/g, " ").trim());
    if (!t) return;
    if (DRUH_SLOVA[t]) druhy.add(DRUH_SLOVA[t]);
    else terminy.push(t);
  });
  return { rozsahLet, rokVNazvu, terminy, druhy };
}

// slova, kterými se v hledání filmotéky vybírá druh (bez diakritiky, viz druhFilmuDoma)
const DRUH_SLOVA = {
  film: "film", filmy: "film",
  serial: "serial", serialy: "serial",
  dokument: "dokument", dokumenty: "dokument", dokumentarni: "dokument",
  dokumentarka: "dokument", dokumentarky: "dokument",
};

// Druh položky filmotéky podle žánru: seriál (čekárna mu dává na začátek "Seriál, "),
// dokument ("Documentary" — i v kombinaci, např. Nanook), jinak film.
// Seriál má přednost: dokumentární seriál (Clarksonova farma) je seriál.
function druhFilmuDoma(f) {
  const zanr = f.zanr || "";
  if (/^seri[aá]l/i.test(zanr)) return "serial";
  if (/documentary/i.test(zanr)) return "dokument";
  return "film";
}

function prekresliDoma() {
  const kontejner = document.getElementById("seznam-akci");
  const prazdnyStav = document.getElementById("prazdny-stav");
  const { rozsahLet, rokVNazvu, terminy, druhy } = rozeberDotazDoma(HLEDANI_DOMA);

  const filmy = (FILMY_DOMA || []).filter((f) => {
    if (rozsahLet) {
      const rok = Number(f.data.rok);
      const vRozsahu = rok && rok >= rozsahLet[0] && rok <= rozsahLet[1];
      const vNazvu = rokVNazvu && `${f.data.nazevCz || ""} ${f.data.nazevOrig || ""}`.includes(rokVNazvu);
      if (!vRozsahu && !vNazvu) return false;
    }
    if (druhy.size && !druhy.has(f.druh)) return false;
    if (!terminy.every((t) => f.hledaci.includes(t))) return false;
    if (JEN_OBLIBENE && !OBLIBENE.has(domaId(f.data))) return false;
    if (JEN_TOP && (skoreDoma(f.data) ?? -1) < TOP_PRAH) return false;
    return true;
  });

  if (filmy.length === 0) {
    kontejner.innerHTML = "";
    prazdnyStav.hidden = false;
    return;
  }

  prazdnyStav.hidden = true;
  const videt = filmy.slice(0, DOMA_LIMIT);
  let html = videt.map((f) => vykresliKartuFilmuDoma(f.data, domaId(f.data))).join("");
  if (filmy.length > DOMA_LIMIT) {
    // neviditelná zarážka pro infinite scroll — když se přiblíží do viewportu,
    // IntersectionObserver (viz init) zvedne DOMA_LIMIT a překreslí
    html += '<div id="doma-zarazka" aria-hidden="true"></div>';
  }
  kontejner.innerHTML = html;
  const zarazka = document.getElementById("doma-zarazka");
  if (DOMA_OBSERVER) {
    DOMA_OBSERVER.disconnect(); // stará zarážka je po innerHTML pryč, nedržet ji
    if (zarazka) DOMA_OBSERVER.observe(zarazka);
  }
}

// ---- filtrování a řazení ----

// překrývá se rozmezí výstavy [datumOd, datumDo] s filtrem? (obě meze filtru volitelné)
// Výstava nemá projekce, ale interval trvání — "spadá do filtru" = intervaly se protnou.
function maVystavaVRozmezi(data, datumOd, datumDo) {
  const od = parsujDatum(data.datumOd);
  const do_ = parsujDatum(data.datumDo) || od;
  if (!od) return true; // bez data radši nechat projít, ne skrýt
  if (datumDo && od > datumDo) return false; // výstava začíná až po konci filtru
  if (datumOd && (do_ || od) < datumOd) return false; // výstava skončila před filtrem
  return true;
}

// rozhodne podle typu akce, jestli položka spadá do datumového filtru
function maAkceVRozmezi(polozka, datumOd, datumDo) {
  // výstava má trvání (interval) → překryv; termínový typ (koncert/divadlo) s víc termíny
  // se filtruje jako filmové projekce (aspoň jeden termín v rozsahu), jednorázový přes interval.
  if (polozka.typAkce === "vystavy") {
    return maVystavaVRozmezi(polozka.data, datumOd, datumDo);
  }
  if (jeTerminovy(polozka.typAkce)) {
    const terminy = polozka.data.terminy;
    if (Array.isArray(terminy) && terminy.length) {
      return maProjekciVRozmezi(terminy, datumOd, datumDo);
    }
    return maVystavaVRozmezi(polozka.data, datumOd, datumDo);
  }
  return maProjekciVRozmezi(polozka.data.projekce, datumOd, datumDo);
}

// má akce aspoň jednu projekci v zadaném rozmezí (obě meze volitelné)?
function maProjekciVRozmezi(projekce, datumOd, datumDo) {
  if (!projekce || projekce.length === 0) return true; // bez dat radši nechat projít, ne skrýt
  return projekce.some((p) => {
    const d = parsujDatum(p.datum);
    if (!d) return true;
    if (datumOd && d < datumOd) return false;
    if (datumDo && d > datumDo) return false;
    return true;
  });
}

// aktuálně nastavený datumový filtr (obě meze volitelné). Sdílí ho filtrování
// i vykreslení, ať se karta a její projekce řídí stejným rozsahem.
function ziskejAktivniRozsah() {
  const datumOdRetezec = document.getElementById("filtr-od").value; // formát YYYY-MM-DD z <input type=date>
  const datumDoRetezec = document.getElementById("filtr-do").value;
  // POZOR: new Date("2026-07-05") se parsuje jako UTC půlnoc, kdežto datumy projekcí
  // parsujeme lokálně (parsujDatum). To by rozhodilo hranice o offset pásma. Proto
  // vstup z <input type=date> parsujeme taky ručně jako lokální čas.
  return {
    datumOd: parsujIsoDatum(datumOdRetezec, false),
    datumDo: parsujIsoDatum(datumDoRetezec, true), // horní mez = konec dne, ať "do" zahrnuje celý den
  };
}

// Estetické skóre akce pro řazení a hvězdu: Bobovo ze žebříčku (kinofilm, co viděl),
// jinak to z dat
function skoreAkce(polozka) {
  return bobovoSkore(akceId(polozka)) ?? polozka.data.estetickeSkore;
}

function ziskejFiltrovaneARazene() {
  const typFiltr = document.getElementById("filtr-typ").value;
  const razeniPodle = document.getElementById("razeni").value;
  const { datumOd, datumDo } = ziskejAktivniRozsah();

  let vysledek = VSECHNY_AKCE.filter((polozka) => {
    if (typFiltr !== "vse" && polozka.typAkce !== typFiltr) return false;
    if (JEN_OBLIBENE && !OBLIBENE.has(akceId(polozka))) return false;
    if (JEN_TOP && (skoreAkce(polozka) ?? -1) < TOP_PRAH) return false;
    if ((datumOd || datumDo) && !maAkceVRozmezi(polozka, datumOd, datumDo)) return false;
    return true;
  });

  vysledek.sort((a, b) => {
    if (razeniPodle === "estetickeSkore") {
      return (skoreAkce(b) ?? -1) - (skoreAkce(a) ?? -1) || remizaPodleZebricku(akceId(a), akceId(b));
    }
    if (razeniPodle === "vazenePrumer") {
      return (b.data.hodnoceni?.vazenePrumer ?? -1) - (a.data.hodnoceni?.vazenePrumer ?? -1);
    }
    if (razeniPodle === "datum") {
      // výstavy i termínové typy řadí podle začátku (datumOd), filmy podle nejbližší projekce
      const podleData = (x) =>
        x.typAkce === "vystavy" || jeTerminovy(x.typAkce)
          ? parsujDatum(x.data.datumOd)
          : nejblizsiDatumProjekce(x.data.projekce);
      const dA = podleData(a);
      const dB = podleData(b);
      if (!dA && !dB) return 0;
      if (!dA) return 1;
      if (!dB) return -1;
      return dA - dB;
    }
    return 0;
  });

  return vysledek;
}

// ---- vykreslení ----

// nechá jen projekce spadající do rozsahu; když rozsah není nastavený, vrátí vše
function projekceVRozmezi(projekce, rozsah) {
  if (!projekce) return [];
  const { datumOd, datumDo } = rozsah || {};
  if (!datumOd && !datumDo) return projekce;
  return projekce.filter((p) => {
    const d = parsujDatum(p.datum);
    if (!d) return true; // bez parsovatelného data radši nechat, ať se něco ukáže
    if (datumOd && d < datumOd) return false;
    if (datumDo && d > datumDo) return false;
    return true;
  });
}

// jeden řádek projekce (datum · čas + kino s odkazem). Sdílí ho karta i modal.
// vsechny (nepovinné): když je předáno, za čas se přidá odkaz "(N)" na modal se všemi projekcemi.
function vykresliRadekProjekce(p, vsechny) {
  const misto = escapeHtml(hodnotaNebo(p.misto));
  const datum = escapeHtml(hodnotaNebo(p.datum));
  const cas = escapeHtml(hodnotaNebo(p.cas));
  const odkazOtevreny = p.odkaz
    ? `<a href="${escapeHtml(p.odkaz)}" target="_blank" rel="noopener">${misto}</a>`
    : misto;
  // odkaz s počtem DALŠÍCH projekcí (celkem − tahle jedna), otevře modal
  const vic =
    vsechny && vsechny.length > 1
      ? ` <a class="vic-projekci" href="#" data-projekce="${encodeURIComponent(JSON.stringify(vsechny))}">(${vsechny.length - 1})</a>`
      : "";
  return `<li><span class="proj-cas">${datum} · ${cas}${vic}</span> <span class="proj-misto">${odkazOtevreny}</span></li>`;
}

// V kartě ukážeme jen první projekci. Když je jich víc, za čas přijde odkaz "(N)" na modal.
function vykresliProjekce(projekce, rozsah) {
  const viditelne = projekceVRozmezi(projekce, rozsah);
  if (!viditelne || viditelne.length === 0) {
    return "<div class='projekce-blok'><p class='poznamka-hodnoceni'>Zatím žádné projekce v nabídce.</p></div>";
  }
  const radek = vykresliRadekProjekce(viditelne[0], viditelne);
  return `<div class="projekce-blok"><ul class="projekce-seznam">${radek}</ul></div>`;
}

// vytáhne 11znakové ID videa z různých podob YouTube URL
// (youtu.be/ID, watch?v=ID, embed/ID, shorts/ID, v/ID). Když to není YT, vrátí null.
function youtubeId(url) {
  if (!url) return null;
  const m = String(url).match(
    /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|v\/))([\w-]{11})/
  );
  return m ? m[1] : null;
}

// "facade" trailer: v kartě je jen lehký náhled (thumbnail + play). Skutečný přehrávač
// se natáhne až po kliknutí (viz delegovaný listener v init) — ať appka nebrzdí desítkami
// iframů najednou. Když trailer chybí, vrátí "". Ne-YT odkaz spadne na prostý proklik.
function vykresliTrailer(trailerUrl) {
  if (!trailerUrl) return "";
  // ochrana proti AI datům: string "null" (i s poznámkou "null (nenalezen…)") = žádný trailer
  if (/^null\b/.test(String(trailerUrl).trim())) return "";
  const id = youtubeId(trailerUrl);
  if (!id) {
    return `<a class="trailer-odkaz" href="${escapeHtml(trailerUrl)}" target="_blank" rel="noopener">▶ Přehrát trailer</a>`;
  }
  // thumbnail jako <img loading="lazy"> (ne background-image) — stáhne se až když se
  // karta blíží do viewportu. Zásadní pro filmotéku (tisíce karet), potěší i akce.
  const thumb = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  return `
    <div class="trailer">
      <button type="button" class="trailer-facade" data-yt-id="${id}" aria-label="Přehrát trailer">
        <img class="trailer-thumb" src="${thumb}" alt="" loading="lazy">
        <span class="trailer-play" aria-hidden="true"></span>
      </button>
    </div>`;
}

// malá ikonka "průměru" (mini sloupcový graf) před váženým průměrem
const IKONA_PRUMER =
  '<svg class="ikona-prumer" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
  '<rect x="3" y="11" width="4" height="10" rx="1"/>' +
  '<rect x="10" y="5" width="4" height="16" rx="1"/>' +
  '<rect x="17" y="14" width="4" height="7" rx="1"/></svg>';

// Řádek hodnocení (žlutě, jako kolečko skóre): vpředu vážený průměr s ikonkou, za ním
// rozpad zdrojů jen s první hodnotou (bez /10 a %). poznamkaHodnoceni schválně nezobrazujeme.
function vykresliHodnoceniRadek(hodnoceni) {
  const prumer =
    hodnoceni && hodnoceni.vazenePrumer !== null && hodnoceni.vazenePrumer !== undefined
      ? `<span class="prumer">${IKONA_PRUMER}${escapeHtml(hodnoceni.vazenePrumer)}</span>`
      : "";

  const zdroje = hodnoceni
    ? [
        ["RT", hodnoceni.rottenTomatoes],
        ["MC", hodnoceni.metacritic],
        ["IMDb", hodnoceni.imdb],
      ]
        .filter(([, hodnota]) => hodnota !== null && hodnota !== undefined)
        .map(([nazev, hodnota]) => `<span class="zdroj"><strong>${nazev}</strong> ${escapeHtml(hodnota)}</span>`)
        .join("")
    : "";

  // když film nemá žádné hodnocení, ať řádek nezeje prázdnotou — žlutý nápis "Bez hodnocení"
  const obsah = prumer + zdroje || '<span class="bez-hodnoceni">Bez hodnocení</span>';
  return `<div class="hodnoceni-radek">${obsah}</div>`;
}

function vykresliKartuFilmu(film, rozsah, id) {
  // film z kina, který Bob viděl a zařadil do žebříčku, ukáže jeho skóre
  const skore = hodnotaNebo(bobovoSkore(id) ?? film.estetickeSkore, "—");

  return `
    <article class="karta" data-film-id="${encodeURIComponent(id)}" data-typ-akce="filmy">
      <div class="karta-vrch">
        <div class="karta-vrch-text">
          <div class="karta-titulky">
            <h2>${escapeHtml(film.nazevCz)}</h2>
            ${film.nazevOrig && film.nazevOrig !== film.nazevCz ? `<p class="nazev-orig">${escapeHtml(film.nazevOrig)}</p>` : ""}
          </div>

          <div class="meta-blok">
            <div class="meta-radek">${escapeHtml(hodnotaNebo(film.rezie))}</div>
            <div class="meta-radek">${escapeHtml(hodnotaNebo(film.zanr))}</div>
            ${vykresliHodnoceniRadek(film.hodnoceni)}
          </div>
        </div>

        <div class="karta-vpravo">
          <div class="skore" title="Estetické skóre">${escapeHtml(skore)}</div>
          ${vykresliSrdce(id, OBLIBENE.has(id))}
        </div>
      </div>

      ${film.specialniProjekce ? `<span class="stitek-special">${escapeHtml(hodnotaNebo(film.specialniPopis, "Speciální projekce"))}</span>` : ""}

      <p class="popis">${escapeHtml(hodnotaNebo(film.popis))}</p>

      ${film.duvodSkore ? `<p class="duvod-skore">${escapeHtml(film.duvodSkore)}</p>` : ""}

      ${film.vlastniRecenze ? `<p class="recenze">${escapeHtml(film.vlastniRecenze)}</p>` : ""}

      ${vykresliProjekce(film.projekce, rozsah)}

      ${vykresliTrailer(film.trailerUrl)}
    </article>
  `;
}

// datum rozmezí "01.08.2026 – 30.08.2026"; když od==do, jen jeden datum
function vykresliRozmeziDatumu(datumOd, datumDo) {
  const od = hodnotaNebo(datumOd, "");
  const do_ = hodnotaNebo(datumDo, "");
  if (od && do_ && od !== do_) return `${escapeHtml(od)} – ${escapeHtml(do_)}`;
  return escapeHtml(od || do_ || "—");
}

// thumbnail v 16:9 rámu (na místě filmového traileru), klikací na detail výstavy
function vykresliThumbnail(thumbnail, url, nazev) {
  if (!thumbnail) return "";
  const obrazek = `<img class="vystava-obrazek" src="${escapeHtml(thumbnail)}" alt="${escapeHtml(nazev)}" loading="lazy">`;
  if (!url) return `<div class="vystava-thumb">${obrazek}</div>`;
  return `<a class="vystava-thumb" href="${escapeHtml(url)}" target="_blank" rel="noopener" aria-label="Otevřít detail výstavy">${obrazek}</a>`;
}

function vykresliKartuVystavy(v, id) {
  const skore = hodnotaNebo(v.estetickeSkore, "—");
  // dolní blok: datum rozmezí + galerie (odkaz), přilepený dolů jako u filmových projekcí
  const galerie = v.url
    ? `<a href="${escapeHtml(v.url)}" target="_blank" rel="noopener">${escapeHtml(hodnotaNebo(v.misto))}</a>`
    : escapeHtml(hodnotaNebo(v.misto));

  return `
    <article class="karta karta-vystava">
      <div class="karta-vrch">
        <div class="karta-vrch-text">
          <div class="karta-titulky">
            <h2>${escapeHtml(v.nazevCz)}</h2>
            <p class="vystava-zanr">${escapeHtml(hodnotaNebo(v.zanr, ""))}</p>
          </div>
        </div>

        <div class="karta-vpravo">
          <div class="skore" title="Estetické skóre">${escapeHtml(skore)}</div>
          ${vykresliSrdce(id, OBLIBENE.has(id))}
        </div>
      </div>

      <p class="popis popis-vystava">${escapeHtml(hodnotaNebo(v.popis))}</p>

      ${v.duvodSkore ? `<p class="duvod-skore">${escapeHtml(v.duvodSkore)}</p>` : ""}

      <div class="projekce-blok">
        <ul class="projekce-seznam">
          <li><span class="proj-cas">${vykresliRozmeziDatumu(v.datumOd, v.datumDo)}</span> <span class="proj-misto">${galerie}</span></li>
        </ul>
      </div>

      ${vykresliThumbnail(v.thumbnail, v.url, v.nazevCz)}
    </article>
  `;
}

// Termíny koncertu ve tvaru {datum, cas, misto, odkaz} — ať se dají recyklovat filmové
// řádky projekcí i popup „(N)". Buď víc termínů z pole `terminy` (RAW extra u vícetermínových
// akcí), nebo jeden odvozený z datumOd/cas. Místo a odkaz jsou u koncertu společné pro všechny.
function normalizniTerminyKoncertu(k) {
  const spolecne = { misto: k.misto, odkaz: k.url };
  if (Array.isArray(k.terminy) && k.terminy.length) {
    return k.terminy.map((t) => ({ datum: t.datum, cas: t.cas, ...spolecne }));
  }
  return [{ datum: k.datumOd, cas: k.cas, ...spolecne }];
}

// CSS třída karty podle termínového typu — každý typ má vlastní barvu akcentu (klasika modrá,
// jazz&blues fialová, divadlo červená). Nový termínový typ = řádek sem + barva v CSS.
const TERMINOVA_CSS_TRIDA = {
  koncerty_klasika: "karta-koncert",
  koncerty_jazzblues: "karta-jazzblues",
  divadlo: "karta-divadlo",
  party: "karta-party",
  odborne_psychoterapie: "karta-psychoterapie",
  verejnost_psychoterapie: "karta-psychoterapie", // schválně stejný teal jako odborné
  picovinky: "karta-picovinky",
};

// Karta termínového typu (koncert/divadlo) = klon výstavní (stejný skeleton), akcent podle typu
// (viz .karta-koncert / .karta-jazzblues / .karta-divadlo v CSS). Dolní blok = datum · čas +
// místo (odkaz) + volitelně cena. Když má akce víc termínů, přidá se za čas klikací „(N)" na
// modal se všemi termíny — přesně jako projekce u filmů.
function vykresliKartuTerminu(k, id, rozsah, typAkce) {
  const cssTrida = TERMINOVA_CSS_TRIDA[typAkce] || "karta-koncert";
  const skore = hodnotaNebo(k.estetickeSkore, "—");
  const klub = k.url
    ? `<a href="${escapeHtml(k.url)}" target="_blank" rel="noopener">${escapeHtml(hodnotaNebo(k.misto))}</a>`
    : escapeHtml(hodnotaNebo(k.misto));
  // cena jako decentní přívěsek na konec řádku, když je vyplněná
  const cena = k.cena ? ` <span class="koncert-cena">${escapeHtml(k.cena)}</span>` : "";

  // termíny profiltrované aktivním datumovým rozsahem (stejně jako projekce u filmu)
  const terminy = normalizniTerminyKoncertu(k);
  const viditelne = projekceVRozmezi(terminy, rozsah);
  const prvni = viditelne[0];

  let radek;
  if (prvni) {
    const datum = escapeHtml(hodnotaNebo(prvni.datum));
    const cas = prvni.cas ? ` · ${escapeHtml(prvni.cas)}` : "";
    // „(N)" na modal jen když je v rozsahu víc termínů (N = počet DALŠÍCH, jako u filmů)
    const vic =
      viditelne.length > 1
        ? ` <a class="vic-projekci" href="#" data-projekce="${encodeURIComponent(JSON.stringify(viditelne))}">(${viditelne.length - 1})</a>`
        : "";
    radek = `<li><span class="proj-cas">${datum}${cas}${vic}</span> <span class="proj-misto">${klub}${cena}</span></li>`;
  } else {
    // žádný termín v rozsahu — spadneme na rozmezí trvání, ať řádek nezeje prázdnotou
    radek = `<li><span class="proj-cas">${vykresliRozmeziDatumu(k.datumOd, k.datumDo)}</span> <span class="proj-misto">${klub}${cena}</span></li>`;
  }

  return `
    <article class="karta ${cssTrida}">
      <div class="karta-vrch">
        <div class="karta-vrch-text">
          <div class="karta-titulky">
            <h2>${escapeHtml(k.nazevCz)}</h2>
            ${k.autor ? `<p class="vystava-zanr">${escapeHtml(k.autor)}</p>` : `<p class="vystava-zanr">${escapeHtml(hodnotaNebo(k.zanr, ""))}</p>`}
          </div>
        </div>

        <div class="karta-vpravo">
          <div class="skore" title="Estetické skóre">${escapeHtml(skore)}</div>
          ${vykresliSrdce(id, OBLIBENE.has(id))}
        </div>
      </div>

      <p class="popis popis-vystava">${escapeHtml(hodnotaNebo(k.popis))}</p>

      ${k.duvodSkore ? `<p class="duvod-skore">${escapeHtml(k.duvodSkore)}</p>` : ""}

      <div class="projekce-blok">
        <ul class="projekce-seznam">${radek}</ul>
      </div>

      ${vykresliThumbnail(k.thumbnail, k.url, k.nazevCz)}
    </article>
  `;
}

function vykresliKartu(polozka, rozsah) {
  const id = akceId(polozka); // generické ID pro srdíčko/oblíbené, funguje napříč typy
  switch (polozka.typAkce) {
    case "filmy":
      return vykresliKartuFilmu(polozka.data, rozsah, id);
    case "vystavy":
      return vykresliKartuVystavy(polozka.data, id);
    case "koncerty_klasika":
    case "koncerty_jazzblues":
    case "divadlo":
    case "party":
    case "odborne_psychoterapie":
    case "verejnost_psychoterapie":
    case "picovinky":
      return vykresliKartuTerminu(polozka.data, id, rozsah, polozka.typAkce);
    default:
      return "";
  }
}

function prekresli() {
  // režim "filmy na doma" má vlastní render (jiná data, fulltext, dávkování)
  if (REZIM_DOMA) {
    prekresliDoma();
    return;
  }

  const kontejner = document.getElementById("seznam-akci");
  const prazdnyStav = document.getElementById("prazdny-stav");
  const akce = ziskejFiltrovaneARazene();
  const rozsah = ziskejAktivniRozsah(); // karty zobrazí jen projekce z tohoto rozsahu

  if (akce.length === 0) {
    kontejner.innerHTML = "";
    prazdnyStav.hidden = false;
    return;
  }

  prazdnyStav.hidden = true;
  kontejner.innerHTML = akce.map((polozka) => vykresliKartu(polozka, rozsah)).join("");
}

// Hezké popisky do filtru pro slugy, kde by prosté "první písmeno velké" nestačilo
// (typicky víceslovné/podtypové slugy). Co tu není, spadne na fallback (capitalize).
const POPISKY_TYPU = {
  koncerty_klasika: "Klasika",
  koncerty_jazzblues: "Jazz&Blues",
  divadlo: "Divadlo",
  party: "Party",
  odborne_psychoterapie: "Psychoterapie",
  verejnost_psychoterapie: "Psychoterapie (veřejnost)",
  picovinky: "Píčovinky",
};

// naplní select "Typ akce" podle toho, jaké typy skutečně přišly v datech
function naplnFiltrTypu() {
  const select = document.getElementById("filtr-typ");
  const typy = [...new Set(VSECHNY_AKCE.map((a) => a.typAkce))];
  for (const typ of typy) {
    const option = document.createElement("option");
    option.value = typ;
    option.textContent = POPISKY_TYPU[typ] || typ.charAt(0).toUpperCase() + typ.slice(1);
    select.appendChild(option);
  }
}

// ---- rychlé volby data (dnes / týden / měsíc / vše) ----

// Date -> "YYYY-MM-DD" pro naplnění <input type="date">
function naFormatVstupu(datum) {
  const rok = datum.getFullYear();
  const mesic = String(datum.getMonth() + 1).padStart(2, "0");
  const den = String(datum.getDate()).padStart(2, "0");
  return `${rok}-${mesic}-${den}`;
}

function nastavRychlyRozsah(rozsah) {
  const vstupOd = document.getElementById("filtr-od");
  const vstupDo = document.getElementById("filtr-do");
  const dnes = new Date();

  // pomocník: Date posunutý o dané dny/měsíce od dneška (nemutuje dnes)
  const posun = ({ dny = 0, mesice = 0 }) => {
    const d = new Date(dnes);
    d.setDate(d.getDate() + dny);
    d.setMonth(d.getMonth() + mesice);
    return d;
  };

  if (rozsah === "vse") {
    vstupOd.value = "";
    vstupDo.value = "";
  } else if (rozsah === "dnes") {
    vstupOd.value = naFormatVstupu(dnes);
    vstupDo.value = naFormatVstupu(dnes);
  } else if (rozsah === "zitra") {
    const zitra = posun({ dny: 1 });
    vstupOd.value = naFormatVstupu(zitra);
    vstupDo.value = naFormatVstupu(zitra);
  } else if (rozsah === "tyden") {
    vstupOd.value = naFormatVstupu(dnes);
    vstupDo.value = naFormatVstupu(posun({ dny: 7 }));
  } else if (rozsah === "pristi-tyden") {
    // navazující okno: den po „tomto týdnu" až o týden dál
    vstupOd.value = naFormatVstupu(posun({ dny: 8 }));
    vstupDo.value = naFormatVstupu(posun({ dny: 14 }));
  } else if (rozsah === "mesic") {
    vstupOd.value = naFormatVstupu(dnes);
    vstupDo.value = naFormatVstupu(posun({ mesice: 1 }));
  } else if (rozsah === "pristi-mesic") {
    // navazující okno: den po „tomto měsíci" až o měsíc dál
    vstupOd.value = naFormatVstupu(posun({ dny: 1, mesice: 1 }));
    vstupDo.value = naFormatVstupu(posun({ mesice: 2 }));
  }

  prekresli();
}

// ---- inicializace ----

// Zrcadlo žebříčku pro mobil. Žebříček, kotvy, viděno, koš i srdíčka žijí
// v localStorage desktopu — mobil je neznal a ukazoval jen AI skóre (jiné pořadí
// i barvy). data/zebricek.json je snímek Bobovy zálohy (support/zebricek_do_dat.py),
// který jede na GitHub spolu s daty. Dotykové zařízení (hover: none = mobil,
// "na koukání") ho převezme: žebříček, kotvy, druhy, viděno a triáž NAHRADÍ
// (desktop je zdroj pravdy), srdíčka jen přidá (ať nezmizí ta naklikaná v kině).
// Jen když přijde NOVÝ snímek (verze = čas zálohy) — mezi snímky mobil nechává
// svoje lokální změny. Desktop (s myší) soubor ignoruje: jeho stav je čerstvější
// a přepsání by mu smazalo, co Bob mezitím zařadil.
const ZRCADLO_VERZE_KLIC = "akce-zrcadlo-verze";

async function nactiZrcadloZebricku() {
  if (!window.matchMedia("(hover: none)").matches) return;
  let z;
  try {
    const r = await fetch("data/zebricek.json", { cache: "no-cache" });
    if (!r.ok) return;
    z = await r.json();
  } catch {
    return; // soubor chybí / offline — mobil jede se svým
  }
  let posledni = null;
  try { posledni = localStorage.getItem(ZRCADLO_VERZE_KLIC); } catch { /* privátní režim */ }
  if (!z?.verze || z.verze === posledni) return;

  const pole = (x) => (Array.isArray(x) ? x.filter((i) => typeof i === "string") : []);
  const objekt = (x) => (x && typeof x === "object" && !Array.isArray(x) ? x : {});
  ZEBRICEK = pole(z.zebricek);
  ZEB_KOTVY = Object.fromEntries(Object.entries(objekt(z.zebricekSkore))
    .filter(([, s]) => typeof s === "number" && Number.isFinite(s)));
  ZEB_DRUH_RUCNE = Object.fromEntries(Object.entries(objekt(z.zebricekDruh))
    .filter(([, d]) => jeDruhZebricku(d)));
  VIDENO = new Set(pole(z.videno));
  CEKARNA_PRIJATE = new Set(pole(z.cekarnaPrijate));
  SMAZANE = new Set(pole(z.smazane));
  pole(z.oblibene).forEach((id) => OBLIBENE.add(id));

  ulozZebricek();
  ulozKotvy();
  ulozDruhyZebricku();
  ulozVideno();
  ulozTriaz();
  ulozOblibene();
  prepocitejSkoreZebricku();
  try { localStorage.setItem(ZRCADLO_VERZE_KLIC, z.verze); } catch { /* nevadí */ }
}

async function init() {
  await nactiZrcadloZebricku();
  VSECHNY_AKCE = await nactiVsechnaData();
  naplnFiltrTypu();
  prekresli();

  // Hamburger na mobilu (schovaný na desktopu přes CSS): sbaluje/rozbaluje blok
  // typ/řazení/datum/rychlá volba. Hledací pole filmotéky je schválně mimo tenhle
  // obal (viz HTML) — zůstává vidět i po sbalení.
  const menuTlacitko = document.getElementById("menu-prepinac");
  const ovladaciObsah = document.getElementById("ovladaci-obsah");
  menuTlacitko.addEventListener("click", () => {
    const otevreno = ovladaciObsah.classList.toggle("otevreno");
    menuTlacitko.classList.toggle("aktivni", otevreno);
    menuTlacitko.setAttribute("aria-expanded", otevreno);
    menuTlacitko.querySelector(".menu-text").textContent = otevreno ? "Zavřít filtry" : "Filtry a řazení";
  });

  // Na mobilu (≤600px) se hvězda ("jen špička") a pás (filmotéka) přesunou vedle
  // hamburgeru, ať jsou vidět bez otevírání menu — jsou to přepínače režimu, na
  // rozdíl od typu/řazení/data se sahá často. Přesouvá se ten samý DOM uzel (ne
  // kopie), takže si nese aktivní stav i navěšený listener s sebou — žádná
  // duplicitní ID, žádné ruční syncování dvou tlačítek.
  const hvezdaTlacitko = document.getElementById("filtr-top");
  const pasTlacitko = document.getElementById("rezim-doma");
  const dudlikTlacitko = document.getElementById("filtr-frack"); // jede s nimi (vidět jen v režimu doma)
  const kostkaTlacitko = document.getElementById("zamichat-doma"); // dtto
  const srdceTlacitko = document.getElementById("filtr-oblibene"); // kotva pro návrat na desktopu
  const mobilniPrepinace = document.getElementById("mobilni-prepinace");
  const jeMobil = window.matchMedia("(max-width: 600px)");

  function aktualizujUmisteniPrepinacu() {
    if (jeMobil.matches) {
      mobilniPrepinace.append(hvezdaTlacitko, pasTlacitko, dudlikTlacitko, kostkaTlacitko);
    } else if (srdceTlacitko.nextElementSibling !== hvezdaTlacitko) {
      // vrátit zpět do rychlé volby, za srdíčko, v původním pořadí
      srdceTlacitko.after(hvezdaTlacitko, pasTlacitko, dudlikTlacitko, kostkaTlacitko);
    }
  }

  aktualizujUmisteniPrepinacu();
  jeMobil.addEventListener("change", aktualizujUmisteniPrepinacu);

  // Export/import zálohy: primárně tiché čtení/zápis do vybrané složky (viz výše),
  // se spadnutím na klasické stažení/nahrání, když API chybí NEBO cokoliv selže
  // (zrušený výběr složky bereme jako "AbortError" a nic nehlásíme — to je normální
  // uživatelovo rozmyšlení, ne chyba).
  document.getElementById("export-zaloha").addEventListener("click", async () => {
    if (!PODPORA_FS_API) return exportujZalohu();
    try {
      const slozka = await exportujZalohuAutomaticky();
      zobrazToast(`Záloha uložena do ${slozka}/${ZALOHA_SOUBOR}`);
    } catch (chyba) {
      if (chyba.name !== "AbortError") {
        console.warn("Automatický zápis zálohy selhal, padám na stažení:", chyba);
        exportujZalohu();
      }
    }
  });

  const importSoubor = document.getElementById("import-soubor");
  document.getElementById("import-zaloha").addEventListener("click", async () => {
    if (!PODPORA_FS_API) return importSoubor.click();
    try {
      await naimportujZalohuAutomaticky();
    } catch (chyba) {
      if (chyba.name !== "AbortError") {
        console.warn("Automatické čtení zálohy selhalo, padám na výběr souboru:", chyba);
        importSoubor.click();
      }
    }
  });
  importSoubor.addEventListener("change", (e) => {
    const soubor = e.target.files[0];
    if (soubor) naimportujZalohu(soubor);
    e.target.value = ""; // reset, ať jde nahrát i ten samý soubor znovu
  });

  document.getElementById("filtr-typ").addEventListener("change", prekresli);
  document.getElementById("razeni").addEventListener("change", prekresli);
  document.getElementById("filtr-od").addEventListener("change", prekresli);
  document.getElementById("filtr-do").addEventListener("change", prekresli);

  document.querySelectorAll(".rychle-volby button[data-rozsah]").forEach((tlacitko) => {
    tlacitko.addEventListener("click", () => nastavRychlyRozsah(tlacitko.dataset.rozsah));
  });

  // Delegovaný klik na kontejner karet (karty se překreslují přes innerHTML, tak posloucháme
  // na rodiči): buď spustit trailer, nebo otevřít modal se všemi projekcemi.
  // infinite scroll filmotéky: když se zarážka na konci seznamu přiblíží k viewportu
  // (s předstihem 1200px, ať to uživatel nepostřehne), přidá se další dávka karet
  DOMA_OBSERVER = new IntersectionObserver(
    (zaznamy) => {
      if (zaznamy.some((z) => z.isIntersecting)) {
        DOMA_LIMIT += DOMA_DAVKA;
        prekresli();
      }
    },
    { rootMargin: "1200px 0px" }
  );

  document.getElementById("seznam-akci").addEventListener("click", (e) => {
    const facade = e.target.closest(".trailer-facade");
    if (facade) {
      prehrajFacade(facade);
      return;
    }
    const vic = e.target.closest(".vic-projekci");
    if (vic) {
      e.preventDefault(); // je to <a href="#">, ať to neskáče na začátek stránky
      const nazev = vic.closest(".karta")?.querySelector("h2")?.textContent || "";
      const projekce = JSON.parse(decodeURIComponent(vic.dataset.projekce));
      otevriModalProjekci(nazev, projekce);
      return;
    }
    const srdce = e.target.closest(".srdce");
    if (srdce) {
      prepniSrdce(srdce);
      return;
    }
    // ✓/✕ triáže čekárny (nesmí otevřít dashboard)
    const triaz = e.target.closest(".triaz-btn");
    if (triaz) {
      triazFilmu(decodeURIComponent(triaz.dataset.id), triaz.dataset.akce);
      return;
    }
    // kolečko skóre ve filmotéce: neviděno → viděno → žebříček (nesmí otevřít dashboard)
    const kolecko = e.target.closest(".skore-klik");
    if (kolecko) {
      klikNaKolecko(decodeURIComponent(kolecko.dataset.id));
      return;
    }
    // klik kamkoli jinam na kartu filmotéky (mimo odkazy) otevře dashboard filmu
    const kartaDoma = e.target.closest(".karta-doma");
    if (kartaDoma && !e.target.closest("a")) {
      const film = DOMA_MAPA.get(decodeURIComponent(kartaDoma.dataset.filmId || ""));
      if (film) otevriDashboardFilmu(film, "filmy_doma");
      return;
    }
    // totéž pro kartu filmu v sekci "Filmy" (aktuálně hrané v kinech) — jiný dataset,
    // stejný dashboard (viz typ-aware větve v vykresliDashboard/dashPribuzne)
    const kartaFilmu = e.target.closest('.karta[data-typ-akce="filmy"]');
    if (kartaFilmu && !e.target.closest("a")) {
      const idFilmu = decodeURIComponent(kartaFilmu.dataset.filmId || "");
      const film = VSECHNY_AKCE.find((a) => a.typAkce === "filmy" && akceId(a) === idFilmu)?.data;
      if (film) otevriDashboardFilmu(film, "filmy");
    }
  });

  // horní přepínač "jen oblíbené"
  const prepinacOblibene = document.getElementById("filtr-oblibene");
  prepinacOblibene.innerHTML = IKONA_SRDCE;
  prepinacOblibene.addEventListener("click", () => {
    JEN_OBLIBENE = !JEN_OBLIBENE;
    prepinacOblibene.classList.toggle("aktivni", JEN_OBLIBENE);
    prepinacOblibene.setAttribute("aria-pressed", JEN_OBLIBENE);
    prekresli();
  });

  // horní přepínač "jen špička" (skóre 80 a výš)
  const prepinacTop = document.getElementById("filtr-top");
  prepinacTop.innerHTML = IKONA_HVEZDA;
  prepinacTop.addEventListener("click", () => {
    JEN_TOP = !JEN_TOP;
    prepinacTop.classList.toggle("aktivni", JEN_TOP);
    prepinacTop.setAttribute("aria-pressed", JEN_TOP);
    prekresli();
  });

  // přepínač režimu "filmy na doma" (filmový pás): přepne pohled, schová běžné filtry
  // (CSS přes body.rezim-doma) a při prvním zapnutí líně stáhne 3+ MB JSON
  const prepinacDoma = document.getElementById("rezim-doma");
  prepinacDoma.innerHTML = IKONA_PAS;
  prepinacDoma.addEventListener("click", async () => {
    REZIM_DOMA = !REZIM_DOMA;
    prepinacDoma.classList.toggle("aktivni", REZIM_DOMA);
    prepinacDoma.setAttribute("aria-pressed", REZIM_DOMA);
    document.body.classList.toggle("rezim-doma", REZIM_DOMA);
    if (REZIM_DOMA && !FILMY_DOMA) {
      document.getElementById("seznam-akci").innerHTML =
        '<p class="nacitani">Načítám filmotéku…</p>';
      await nactiFilmyDoma();
    }
    DOMA_LIMIT = DOMA_DAVKA; // každé zapnutí začíná od první dávky
    window.scrollTo(0, 0);
    prekresli();
  });

  // dudlík "rozmazlenej frack": zapne/vypne srážku za dobovou zátěž (viz FRACK nahoře),
  // přeřadí filmotéku a překreslí od první dávky. Stav přežije reload (localStorage).
  const prepinacFrack = document.getElementById("filtr-frack");
  prepinacFrack.innerHTML = IKONA_DUDLIK;
  prepinacFrack.classList.toggle("aktivni", FRACK);
  prepinacFrack.setAttribute("aria-pressed", FRACK);
  prepinacFrack.addEventListener("click", () => {
    FRACK = !FRACK;
    prepinacFrack.classList.toggle("aktivni", FRACK);
    prepinacFrack.setAttribute("aria-pressed", FRACK);
    try {
      localStorage.setItem(FRACK_KLIC, FRACK ? "1" : "0");
    } catch (_) { /* bez persistence to jede taky */ }
    seradFilmyDoma();
    DOMA_LIMIT = DOMA_DAVKA;
    window.scrollTo(0, 0);
    if (REZIM_DOMA) prekresli();
  });

  // kostka: zapnout = zamíchat filmotéku náhodně, vypnout = zpátky podle skóre
  // (viz ZAMICHANO nahoře). Při hodu se ikonka krátce zatočí (CSS .hod).
  const prepinacKostka = document.getElementById("zamichat-doma");
  prepinacKostka.innerHTML = IKONA_KOSTKA;
  prepinacKostka.addEventListener("click", () => {
    ZAMICHANO = !ZAMICHANO;
    prepinacKostka.classList.toggle("aktivni", ZAMICHANO);
    prepinacKostka.setAttribute("aria-pressed", ZAMICHANO);
    if (ZAMICHANO) {
      zamichejFilmyDoma();
      prepinacKostka.classList.remove("hod");
      void prepinacKostka.offsetWidth; // restart animace i při rychlém opakování
      prepinacKostka.classList.add("hod");
    } else {
      seradFilmyDoma();
    }
    DOMA_LIMIT = DOMA_DAVKA;
    window.scrollTo(0, 0);
    if (REZIM_DOMA) prekresli();
  });

  // fulltext ve filmotéce — filtruje při psaní, každá změna resetuje dávkování
  const hledani = document.getElementById("hledani-doma");
  hledani.addEventListener("input", () => {
    HLEDANI_DOMA = hledani.value;
    DOMA_LIMIT = DOMA_DAVKA;
    if (REZIM_DOMA) prekresli();
  });

  nastavModal();
  nastavDashboard();
  nastavZebricek();
}

// vytvoří fullscreen overlay dashboardu a nadrátuje interakce (delegovaně, obsah se
// generuje při každém otevření znovu): zavření, trailer, srdíčko, brouzdání po tiles
function nastavDashboard() {
  const overlay = document.createElement("div");
  overlay.id = "dashboard-film";
  overlay.className = "dash-overlay";
  overlay.hidden = true;
  document.body.appendChild(overlay);

  overlay.addEventListener("click", (e) => {
    if (e.target.closest(".dash-zavrit")) {
      zavriDashboard();
      return;
    }
    const facade = e.target.closest(".trailer-facade");
    if (facade) {
      prehrajFacade(facade);
      return;
    }
    const srdce = e.target.closest(".srdce");
    if (srdce) {
      prepniSrdce(srdce);
      return;
    }
    // kolečko skóre v dashboardu: stejné řetězení jako na kartě (viděno → žebříček).
    // Když klik povede na otevření žebříčku, dashboard se zavře — panel by jinak
    // zůstal schovaný pod fullscreen overlayem a klik by vypadal, že nic nedělá.
    const kolecko = e.target.closest(".skore-klik");
    if (kolecko) {
      const idKolecka = decodeURIComponent(kolecko.dataset.id);
      if (VIDENO.has(idKolecka) || poradiVZebricku(idKolecka)) zavriDashboard();
      klikNaKolecko(idKolecka);
      return;
    }
    // tile příbuzného filmu → otevřít jeho dashboard (brouzdání filmotékou i kartami
    // "Filmy" napříč); typ tile určuje, ve kterém datasetu se film hledá
    // (dlaždice filmu, co ve filmotéce není, je obyčejný odkaz na IMDb — bez data-typ)
    const tile = e.target.closest(".dash-tile[data-typ]");
    if (tile) {
      const typTile = tile.dataset.typ;
      const idTile = decodeURIComponent(tile.dataset.filmId || "");
      const filmTile =
        typTile === "filmy_doma"
          ? DOMA_MAPA.get(idTile)
          : VSECHNY_AKCE.find((a) => a.typAkce === typTile && akceId(a) === idTile)?.data;
      if (filmTile) otevriDashboardFilmu(filmTile, typTile);
      return;
    }
    // klik na jméno tvůrce / „vyhledat ve filmotéce" → zavřít dashboard a nalít jméno do fulltextu
    const hledat = e.target.closest(".dash-hledat-rezisera, .dash-jmeno");
    if (hledat) {
      zavriDashboard();
      const vstup = document.getElementById("hledani-doma");
      vstup.value = hledat.dataset.hledat || "";
      vstup.dispatchEvent(new Event("input"));
      window.scrollTo(0, 0);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !overlay.hidden) zavriDashboard();
  });
}

// ---- panel žebříčku (pravý sloupec) ----
// Otevírá se klikem na zelené kolečko viděného filmu. Nahoře čekající film (sticky),
// pod ním skrolovací žebříček. Zařazení: číslo do inputu, klik na řádek („NAD něj"),
// nebo „na konec". Přeřazení: šipky ↕ na řádku — film vyskočí nahoru jako čekající
// a zařazuje se znovu stejným mechanismem. Kolečko řádku = Bobovo skóre (plné =
// kotva napsaná ručně, obrys = dopočet z pozice); klik na něj = zadat/přepsat číslo.

// Dohledá film podle ID napříč datasety (filmotéka + načtené akce). Žebříček drží
// jen ID, takže musí přežít i film, který už v žádných datech není — fallback
// vyloupne název přímo z ID ("typ::nazev|rezie").
function filmPodleId(id) {
  if (DOMA_MAPA.has(id)) return { film: DOMA_MAPA.get(id), typ: "filmy_doma" };
  if (KOS_MAPA.has(id)) return { film: KOS_MAPA.get(id).polozka.data, typ: "filmy_doma" };
  const akce = VSECHNY_AKCE.find((a) => akceId(a) === id);
  return akce ? { film: akce.data, typ: akce.typAkce } : null;
}

function popisFilmuZId(id) {
  const nalez = filmPodleId(id);
  if (nalez) {
    const f = nalez.film;
    return { nazev: f.nazevCz || f.nazevOrig || "?", rok: f.rok || null };
  }
  // film v datech není (např. kinofilm z minulého měsíce) — název z ID
  const zaTypem = id.split("::")[1] || id;
  return { nazev: zaTypem.split("|")[0] || id, rok: null };
}

// Zařadí film na 1-based pozici v AKTIVNÍ záložce (počítáno bez něj — při
// přeřazování se nejdřív vyjme, pak vloží). Zařazený film je automaticky viděný.
// Jiný druh než záložka → zeptat se; potvrzení = Bobovo ruční přeřazení druhu.
function zaradFilm(id, pozice) {
  const prirozeny = druhPrirozeny(id);
  if (ZEB_ZALOZKA !== druhVZebricku(id)) {
    if (ZEB_ZALOZKA !== prirozeny &&
        !confirm(`Vole, tohle je ${nazevDruhu(prirozeny)}. Fakt ho chceš do žebříčku „${nazevDruhu(ZEB_ZALOZKA)}“?`)) {
      return;
    }
    if (ZEB_ZALOZKA === prirozeny) delete ZEB_DRUH_RUCNE[id]; // návrat domů = žádná výjimka
    else ZEB_DRUH_RUCNE[id] = ZEB_ZALOZKA;
    ulozDruhyZebricku();
  }
  const stary = ZEBRICEK.indexOf(id);
  if (stary !== -1) ZEBRICEK.splice(stary, 1);
  // pozice v záložce → index v celém poli: NAD n-tý film záložky, nebo za její poslední
  const zalozka = ZEBRICEK.filter((x) => druhVZebricku(x) === ZEB_ZALOZKA);
  pozice = Math.max(1, Math.min(Math.floor(pozice), zalozka.length + 1));
  const index = pozice <= zalozka.length
    ? ZEBRICEK.indexOf(zalozka[pozice - 1])
    : zalozka.length ? ZEBRICEK.indexOf(zalozka[zalozka.length - 1]) + 1 : ZEBRICEK.length;
  ZEBRICEK.splice(index, 0, id);
  if (!VIDENO.has(id)) {
    VIDENO.add(id);
    ulozVideno();
  }
  ulozZebricek();
  // přesun/vložení = nové číslo podle sousedů (kotva padá, Bob si ji může napsat znovu)
  zrusKotvu(id);
  ZEBRICEK_PENDING = null;
  zmenaSkoreZebricku();
  prekresliZebricek(id); // čerstvě zařazený se zvýrazní a odscrolluje do záběru
}

// Bob napsal číslo do kolečka v panelu. Prázdné = zrušit kotvu (zpět na dopočet);
// jinak oříznout do 0–100 a zaokrouhlit.
function nastavKotvu(id, hodnota) {
  const text = String(hodnota).trim();
  if (text === "") {
    zrusKotvu(id);
  } else {
    const cislo = Number(text);
    if (!Number.isFinite(cislo)) return;
    ZEB_KOTVY[id] = Math.max(0, Math.min(100, Math.round(cislo)));
    ulozKotvy();
  }
  zmenaSkoreZebricku();
}

function zrusKotvu(id) {
  if (!(id in ZEB_KOTVY)) return;
  delete ZEB_KOTVY[id];
  ulozKotvy();
}

// detail filmu z panelu žebříčku. Filmotéka se stahuje líně (až po kliku na pás),
// takže když je panel otevřený nad kiny, film v DOMA_MAPA ještě není → dotáhnout a zkusit znova.
async function otevriDetailZeZebricku(id) {
  let nalez = filmPodleId(id);
  if (!nalez) {
    await nactiFilmyDoma();
    nalez = filmPodleId(id);
  }
  if (nalez) otevriDashboardFilmu(nalez.film, nalez.typ);
  else zobrazToast("Tenhle film už v datech není — detail nemám z čeho ukázat.");
}

function otevriZebricek(id) {
  const panel = document.getElementById("zebricek-panel");
  let zvyraznit = null;
  if (id) {
    ZEB_ZALOZKA = druhVZebricku(id); // panel se otevře rovnou na žebříčku druhu filmu
    // zařazený film se jen ukáže na svém místě; nezařazený čeká nahoře na zařazení
    if (poradiVZebricku(id)) zvyraznit = id;
    else ZEBRICEK_PENDING = id;
  }
  panel.hidden = false;
  document.body.classList.add("zebricek-otevreny"); // odsune obsah stránky doleva
  prekresliZebricek(zvyraznit);
}

function zavriZebricek() {
  const panel = document.getElementById("zebricek-panel");
  panel.hidden = true;
  ZEBRICEK_PENDING = null;
  document.body.classList.remove("zebricek-otevreny");
}

function prekresliZebricek(zvyraznitId) {
  const panel = document.getElementById("zebricek-panel");
  if (!panel || panel.hidden) return;
  // čekající film se ze seznamu schová — čísla řádků pak rovnou odpovídají pozicím,
  // na které by se zařadil (přesně jak to Bob popsal: "vyskočí nahoru z místa")
  const viditelne = ZEBRICEK.filter((id) => id !== ZEBRICEK_PENDING && druhVZebricku(id) === ZEB_ZALOZKA);

  // čtvrtá záložka = koš smazaných filmů (skóre jen na koukání, detail a vrátit)
  const vKosi = ZEB_ZALOZKA === "kos";

  let pendingHtml = "";
  if (ZEBRICEK_PENDING && !vKosi) { // do koše se nezařazuje — čekající film počká na návrat do žebříčku
    const { nazev, rok } = popisFilmuZId(ZEBRICEK_PENDING);
    pendingHtml = `
      <div class="zeb-pending">
        <p class="zeb-pending-titul">${escapeHtml(nazev)}${rok ? ` <span class="zeb-rok">(${escapeHtml(rok)})</span>` : ""}</p>
        <form class="zeb-form">
          <input type="number" class="zeb-input" min="1" max="${viditelne.length + 1}" placeholder="pořadí" autocomplete="off">
          <button type="submit">Zařadit</button>
        </form>
        <p class="zeb-napoveda">…nebo klikni na řádek vedle názvu — zařadí se nad ten film. (Název otevře detail.)</p>
        <button type="button" class="zeb-odvidet">zrušit viděno</button>
      </div>`;
  }

  // koš: seřazený podle skóre (nejvyšší nahoře) — Bob sem hází i dobré filmy, na které
  // zrovna nebyla nálada, a vrací se k nim. Skóre = totéž číslo jako kolečko karty
  // (Bobovo ze žebříčku, jinak AI, s dudlíkem po srážce). Při shodě / bez skóre
  // rozhoduje čerstvost smazání (Set drží pořadí mazání, reverse = nejčerstvější první).
  const skoreVKosi = (id) => {
    const film = KOS_MAPA.get(id)?.polozka.data;
    const s = film ? skoreDoma(film) : bobovoSkore(id);
    return typeof s === "number" ? Math.round(s) : null;
  };
  const radkyKose = [...SMAZANE].reverse()
    .map((id) => ({ id, sk: skoreVKosi(id) }))
    .sort((a, b) => (b.sk ?? -1) - (a.sk ?? -1))
    .map(({ id, sk }) => {
      const { nazev, rok } = popisFilmuZId(id);
      const bob = bobovoSkore(id) !== null;
      return `
      <li class="zeb-radek zeb-kos-radek" data-id="${encodeURIComponent(id)}">
        <span class="zeb-kos-skore${bob ? " zeb-kos-bob" : ""}" title="${bob ? "Tvoje skóre ze žebříčku" : "Odhad skóre (AI)"}">${sk ?? "—"}</span>
        <span class="zeb-nazev-obal"><button type="button" class="zeb-nazev" title="Otevřít detail filmu">${escapeHtml(nazev)}${rok ? ` <span class="zeb-rok">${escapeHtml(rok)}</span>` : ""}</button></span>
        <button type="button" class="zeb-vratit" title="Vrátit do filmotéky">vrátit</button>
      </li>`;
    })
    .join("");

  const radky = vKosi ? radkyKose : viditelne
    .map((id, i) => {
      const { nazev, rok } = popisFilmuZId(id);
      // barva kolečka podle druhu (tři odstíny zelené) — v záložce jsou všechny stejné
      const druh = ZEB_ZALOZKA;
      const sk = ZEB_SKORE.get(id);
      const titulSk = sk
        ? sk.kotva ? "Tvoje skóre (napsané ručně) · klik = přepsat, smazat = dopočet" : "Dopočteno z pozice mezi kotvami · klik = napsat vlastní"
        : "Zatím bez skóre · klik = napsat";
      return `
      <li class="zeb-radek zeb-druh-${druh}${ZEBRICEK_PENDING ? " zeb-cil" : ""}${id === zvyraznitId ? " zeb-zvyraznen" : ""}" data-id="${encodeURIComponent(id)}">
        <button type="button" class="zeb-skore${sk?.kotva ? " zeb-kotva" : ""}" title="${titulSk}">${sk ? sk.skore : "—"}</button>
        <span class="zeb-pozice">${i + 1}.</span>
        <span class="zeb-nazev-obal"><button type="button" class="zeb-nazev" title="Otevřít detail filmu">${escapeHtml(nazev)}${rok ? ` <span class="zeb-rok">${escapeHtml(rok)}</span>` : ""}</button></span>
        <button type="button" class="zeb-preradit" title="Přeřadit — film vyskočí nahoru k novému zařazení">↕</button>
        <button type="button" class="zeb-smazat" title="Vyřadit ze žebříčku (viděno zůstane)">×</button>
      </li>`;
    })
    .join("");

  const konec = ZEBRICEK_PENDING && !vKosi
    ?`<li class="zeb-konec"><button type="button" class="zeb-na-konec">zařadit na konec (${viditelne.length + 1}.)</button></li>`
    : "";

  panel.innerHTML = `
    <header class="zeb-hlavicka">
      <h3>Žebříček</h3>
      <span class="zeb-legenda" role="tablist">
        ${ZEB_DRUHY.map(([k, popisek]) => `
          <button type="button" role="tab" class="zeb-zalozka zeb-druh-${k}${k === ZEB_ZALOZKA ? " aktivni" : ""}"
                  data-druh="${k}" aria-selected="${k === ZEB_ZALOZKA}"><i></i>${popisek}
            <span class="zeb-pocet">${ZEBRICEK.filter((id) => druhVZebricku(id) === k).length}</span></button>`).join("")}
        <button type="button" role="tab" class="zeb-zalozka zeb-druh-kos${vKosi ? " aktivni" : ""}"
                data-druh="kos" aria-selected="${vKosi}" aria-label="koš" title="Koš — smazané filmy, odtud jde film vrátit">${IKONA_KOS}<span class="zeb-pocet">${SMAZANE.size}</span></button>
      </span>
      <button type="button" class="zeb-zavrit" aria-label="Zavřít">×</button>
    </header>
    ${pendingHtml}
    ${radky || konec
      ? `<ol class="zeb-seznam">${radky}${konec}</ol>`
      : vKosi
        ? `<p class="zeb-prazdny">Koš je prázdný — film sem spadne křížkem ✕ na kartě filmotéky.</p>`
        : `<p class="zeb-prazdny">Žebříček „${nazevDruhu(ZEB_ZALOZKA)}" je prázdný — klikni na zelené kolečko viděného filmu a zařaď ho.</p>`}`;

  const vstup = panel.querySelector(".zeb-input");
  if (vstup) vstup.focus();
  const zvyraznen = panel.querySelector(".zeb-zvyraznen");
  if (zvyraznen) zvyraznen.scrollIntoView({ block: "center" });
}

// vytvoří panel a nadrátuje interakce (delegovaně — obsah se generuje při každé změně)
function nastavZebricek() {
  const panel = document.createElement("aside");
  panel.id = "zebricek-panel";
  panel.className = "zebricek-panel";
  panel.hidden = true;
  document.body.appendChild(panel);

  panel.addEventListener("click", (e) => {
    if (e.target.closest(".zeb-zavrit")) {
      zavriZebricek();
      return;
    }
    const zalozka = e.target.closest(".zeb-zalozka");
    if (zalozka) {
      ZEB_ZALOZKA = zalozka.dataset.druh; // čekající film zůstává nahoře, jde zařadit i sem
      prekresliZebricek();
      return;
    }
    // "zrušit viděno" u čekajícího filmu — jediná cesta, jak film odviděnit
    // (klik na kolečko už viděné jen otevírá tenhle panel)
    if (e.target.closest(".zeb-odvidet") && ZEBRICEK_PENDING) {
      const id = ZEBRICEK_PENDING;
      VIDENO.delete(id);
      ulozVideno();
      const idx = ZEBRICEK.indexOf(id);
      if (idx !== -1) {
        ZEBRICEK.splice(idx, 1);
        ulozZebricek();
      }
      zrusKotvu(id);
      ZEBRICEK_PENDING = null;
      zmenaSkoreZebricku();
      prekresliZebricek();
      return;
    }
    if (e.target.closest(".zeb-na-konec") && ZEBRICEK_PENDING) {
      zaradFilm(ZEBRICEK_PENDING, Infinity); // za poslední film aktivní záložky
      return;
    }
    // klik na kolečko skóre → místo něj políčko na číslo (Enter/opuštění = uložit,
    // Esc = zpět, prázdné = zrušit kotvu a nechat dopočet)
    const skoreTlacitko = e.target.closest(".zeb-skore");
    if (skoreTlacitko) {
      const id = decodeURIComponent(skoreTlacitko.closest(".zeb-radek").dataset.id);
      const vstup = document.createElement("input");
      vstup.type = "number";
      vstup.min = "0";
      vstup.max = "100";
      vstup.className = "zeb-skore-input";
      vstup.value = ZEB_KOTVY[id] ?? ZEB_SKORE.get(id)?.skore ?? "";
      let hotovo = false;
      const uloz = (potvrdit) => {
        if (hotovo) return;
        hotovo = true;
        if (potvrdit) nastavKotvu(id, vstup.value);
        prekresliZebricek();
      };
      vstup.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") uloz(true);
        if (ev.key === "Escape") {
          ev.stopPropagation(); // Esc zavře jen políčko, ne celý panel
          uloz(false);
        }
      });
      vstup.addEventListener("blur", () => uloz(true));
      skoreTlacitko.replaceWith(vstup);
      vstup.focus();
      vstup.select();
      return;
    }
    const poradiTlacitko = e.target.closest(".zeb-preradit");
    if (poradiTlacitko) {
      // přeřazení: film vyskočí nahoru jako čekající (v poli zůstává, ze seznamu
      // se jen schová — když se panel zavře bez zařazení, nic se neztratí)
      ZEBRICEK_PENDING = decodeURIComponent(poradiTlacitko.closest(".zeb-radek").dataset.id);
      prekresliZebricek();
      return;
    }
    const smazat = e.target.closest(".zeb-smazat");
    if (smazat) {
      const id = decodeURIComponent(smazat.closest(".zeb-radek").dataset.id);
      const idx = ZEBRICEK.indexOf(id);
      if (idx !== -1) {
        ZEBRICEK.splice(idx, 1);
        ulozZebricek();
      }
      zrusKotvu(id);
      zmenaSkoreZebricku();
      prekresliZebricek();
      return;
    }
    if (e.target.closest(".zeb-skore-input")) return; // klik do políčka skóre nic nespouští
    const vratit = e.target.closest(".zeb-vratit");
    if (vratit) {
      vratZKose(decodeURIComponent(vratit.closest(".zeb-radek").dataset.id));
      return;
    }
    // klik na název = vždycky detail filmu (i když nahoře čeká film k zařazení —
    // zařazuje se klikem na zbytek řádku)
    const nazevTlacitko = e.target.closest(".zeb-nazev");
    if (nazevTlacitko) {
      otevriDetailZeZebricku(decodeURIComponent(nazevTlacitko.closest(".zeb-radek").dataset.id));
      return;
    }
    const radek = e.target.closest(".zeb-radek");
    if (radek) {
      const cilId = decodeURIComponent(radek.dataset.id);
      if (ZEBRICEK_PENDING && ZEB_ZALOZKA !== "kos") {
        // zařadit NAD kliknutý film — pozice = jeho číslo v zobrazeném (filtrovaném) seznamu
        const zalozkaBez = ZEBRICEK.filter((x) => x !== ZEBRICEK_PENDING && druhVZebricku(x) === ZEB_ZALOZKA);
        zaradFilm(ZEBRICEK_PENDING, zalozkaBez.indexOf(cilId) + 1);
      } else {
        // bez čekajícího filmu je klik na řádek zkratka na dashboard
        const nalez = filmPodleId(cilId);
        if (nalez) otevriDashboardFilmu(nalez.film, nalez.typ);
      }
    }
  });

  panel.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!ZEBRICEK_PENDING) return;
    const hodnota = Number(panel.querySelector(".zeb-input")?.value);
    if (!Number.isFinite(hodnota) || hodnota < 1) return;
    zaradFilm(ZEBRICEK_PENDING, hodnota);
  });

  // Esc zavírá panel, jen když nad ním zrovna neleží dashboard (ten má vlastní Esc
  // a jeden stisk má zavřít jen vrchní vrstvu). Capture fáze = tenhle test proběhne
  // DŘÍV, než dashboardový listener stihne overlay schovat — jinak by jeden Esc
  // zavřel obojí naráz.
  document.addEventListener(
    "keydown",
    (e) => {
      // (Esc v políčku skóre zavře jen políčko — řeší jeho vlastní listener)
      if (document.activeElement?.classList.contains("zeb-skore-input")) return;
      if (e.key === "Escape" && !panel.hidden && document.getElementById("dashboard-film").hidden) {
        zavriZebricek();
      }
    },
    true
  );
}

// ---- modal se všemi projekcemi ----

// vykreslí obsah modalu a zobrazí ho. Seznam projekcí je už profiltrovaný podle aktivního filtru.
function otevriModalProjekci(nazev, projekce) {
  const modal = document.getElementById("modal-projekci");
  modal.querySelector(".modal-nazev").textContent = nazev;
  modal.querySelector(".projekce-seznam").innerHTML = projekce.map(vykresliRadekProjekce).join("");
  modal.hidden = false;
}

function zavriModal() {
  document.getElementById("modal-projekci").hidden = true;
}

// modal vytvoříme jednou v JS (ať index.html zůstane čistý) a nadrátujeme zavírání:
// křížek, klik do pozadí (overlay) i Esc.
function nastavModal() {
  const modal = document.createElement("div");
  modal.id = "modal-projekci";
  modal.className = "modal-overlay";
  modal.hidden = true;
  modal.innerHTML = `
    <div class="modal-okno" role="dialog" aria-modal="true" aria-labelledby="modal-nadpis">
      <button type="button" class="modal-zavrit" aria-label="Zavřít">×</button>
      <h3 id="modal-nadpis"><span class="modal-nazev"></span> — všechny projekce</h3>
      <ul class="projekce-seznam"></ul>
    </div>`;
  document.body.appendChild(modal);

  modal.querySelector(".modal-zavrit").addEventListener("click", zavriModal);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) zavriModal(); // klik do ztmaveného pozadí, ne do okna
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modal.hidden) zavriModal();
  });
}

init();
