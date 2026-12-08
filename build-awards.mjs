// Awards & festivals (real data, not keywords): Wikidata ("award received" / "nominated for")
// and Wikipedia (Italy's Oscar submissions). Run by build-imdb-data.mjs; the result goes into
// imdb-titles.json as "awards". If the sources cannot be reached, the last good copy is reused
// (kept in tmdb-map.json under "_awards"), so the app never loses the lists.
const WP_API = process.env.WIKIPEDIA_API || "https://en.wikipedia.org/w/api.php";
const SPARQL = process.env.WIKIDATA_SPARQL || "https://query.wikidata.org/sparql";
const UA = "ScreenScore/1.0 (personal, non-commercial app; https://github.com/Mel1987-source/screenscore)";

// Each award: the English Wikipedia article (resolved to its Wikidata item at build time) and a known
// Wikidata id as fallback. "kind": movie / tv, only to group the menu.
export const AWARDS = [
  { code: "oscar_picture", label: "Oscar Καλύτερης Ταινίας", page: "Academy Award for Best Picture", qid: "Q102427" },
  { code: "oscar_director", label: "Oscar Σκηνοθεσίας", page: "Academy Award for Best Director" },
  { code: "oscar_intl", label: "Oscar Διεθνούς (Ξενόγλωσσης) Ταινίας", page: "Academy Award for Best International Feature Film", qid: "Q105304" },
  { code: "oscar_animated", label: "Oscar Ταινίας Κινουμένων Σχεδίων", page: "Academy Award for Best Animated Feature" },
  { code: "palme", label: "Χρυσός Φοίνικας · Κάννες", page: "Palme d'Or", qid: "Q179808" },
  { code: "lion", label: "Χρυσός Λέων · Βενετία", page: "Golden Lion", qid: "Q209459" },
  { code: "bear", label: "Χρυσή Άρκτος · Βερολίνο", page: "Golden Bear", qid: "Q154590" },
  { code: "bafta", label: "BAFTA Καλύτερης Ταινίας", page: "BAFTA Award for Best Film", qid: "Q139184" },
  { code: "globe_drama", label: "Χρυσή Σφαίρα · Ταινία (Δράμα)", page: "Golden Globe Award for Best Motion Picture – Drama" },
  { code: "globe_comedy", label: "Χρυσή Σφαίρα · Ταινία (Κωμωδία/Μιούζικαλ)", page: "Golden Globe Award for Best Motion Picture – Musical or Comedy" },
  { code: "emmy_drama", label: "Emmy Δραματικής Σειράς", page: "Primetime Emmy Award for Outstanding Drama Series", kind: "tv" },
  { code: "emmy_comedy", label: "Emmy Κωμικής Σειράς", page: "Primetime Emmy Award for Outstanding Comedy Series", kind: "tv" },
  { code: "emmy_limited", label: "Emmy Μίνι Σειράς", page: "Primetime Emmy Award for Outstanding Limited or Anthology Series", kind: "tv" },
];
const ITALY_PAGE = "List of Italian submissions for the Academy Award for Best International Feature Film";

async function getJson(url, attempt = 0) {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (r.status === 429 || r.status >= 500) throw new Error(`HTTP ${r.status}`);
    if (!r.ok) throw new Error(`HTTP ${r.status} ${url.slice(0, 120)}`);
    return await r.json();
  } catch (e) {
    if (attempt < 3) {
      await new Promise((res) => setTimeout(res, 2000 * (attempt + 1)));
      return getJson(url, attempt + 1);
    }
    throw e;
  }
}
const wp = (params) => getJson(`${WP_API}?${new URLSearchParams({ format: "json", formatversion: "2", ...params })}`);
async function sparql(query) {
  const d = await getJson(`${SPARQL}?${new URLSearchParams({ query, format: "json" })}`);
  return d.results.bindings.map((b) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.value])));
}
const qidOf = (uri) => String(uri || "").split("/").pop();
const imdbNum = (tt) => (/^tt\d+$/.test(tt || "") ? Number(tt.slice(2)) : 0);

// Wikipedia article titles → Wikidata ids (follows redirects).
async function wikidataIds(titles) {
  const out = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const d = await wp({ action: "query", prop: "pageprops", ppprop: "wikibase_item", redirects: "1", titles: batch.join("|") });
    const rename = new Map();
    for (const n of [...(d.query?.normalized || []), ...(d.query?.redirects || [])]) rename.set(n.from, n.to);
    const byTitle = new Map((d.query?.pages || []).map((p) => [p.title, p.pageprops?.wikibase_item]));
    for (const t of batch) {
      let cur = t;
      for (let k = 0; k < 3 && rename.has(cur); k++) cur = rename.get(cur);
      if (byTitle.get(cur)) out.set(t, byTitle.get(cur));
    }
  }
  return out;
}

async function awardLists() {
  const resolved = await wikidataIds(AWARDS.map((a) => a.page)).catch(() => new Map());
  const qids = AWARDS.map((a) => resolved.get(a.page) || a.qid || "");
  const codeByQid = new Map(qids.map((q, i) => [q, i]).filter(([q]) => q));
  const values = [...codeByQid.keys()].map((q) => `wd:${q}`).join(" ");
  const rows = await sparql(`SELECT ?imdb ?award ?won (MIN(?d) AS ?date) (MIN(?p) AS ?pub) WHERE {
  VALUES ?award { ${values} }
  { ?film p:P166 ?st . ?st ps:P166 ?award . BIND(1 AS ?won) }
  UNION
  { ?film p:P1411 ?st . ?st ps:P1411 ?award . BIND(0 AS ?won) }
  ?film wdt:P345 ?imdb .
  OPTIONAL { ?st pq:P585 ?d . }
  OPTIONAL { ?film wdt:P577 ?p . }
} GROUP BY ?imdb ?award ?won`);
  const best = new Map(); // imdb:award → [imdbNum, awardIndex, year, won]
  for (const r of rows) {
    const n = imdbNum(r.imdb),
      a = codeByQid.get(qidOf(r.award));
    if (!n || a === undefined) continue;
    const year = Number(String(r.date || r.pub || "").slice(0, 4)) || 0;
    const won = Number(r.won) ? 1 : 0;
    const k = `${n}:${a}`,
      prev = best.get(k);
    if (!prev || won > prev[3] || (won === prev[3] && year && (!prev[2] || year < prev[2]))) best.set(k, [n, a, year, won]);
  }
  const list = [...best.values()];
  const perAward = AWARDS.map((_, i) => list.filter((x) => x[1] === i && x[3]).length);
  AWARDS.forEach((a, i) => console.log(`  ${a.code}: ${perAward[i]} winners, ${list.filter((x) => x[1] === i).length} entries (${qids[i] || "no Wikidata id"})`));
  // Sanity check: a broken query must not wipe the lists.
  if (perAward.filter((n) => n >= 10).length < 5) throw new Error("award lists look incomplete");
  return list;
}

// ---- Italy's submissions for Best International Feature Film (Wikipedia table) ----
const strip = (html) =>
  String(html)
    .replace(/<sup[\s\S]*?<\/sup>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#160;|&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
export function resultCode(text) {
  const t = text.toLowerCase();
  if (/won/.test(t)) return /honorary/.test(t) ? "honorary" : "won";
  if (/shortlist/.test(t)) return "shortlist";
  if (/not nominated/.test(t)) return "not";
  if (/nominated|nominee/.test(t)) return "nominated";
  if (/disqualif|withdrawn|rejected/.test(t)) return "out";
  if (/pending|tba|tbd|to be/.test(t)) return "pending";
  return "not";
}
export function parseSubmissions(html) {
  const tables = html.match(/<table[^>]*wikitable[\s\S]*?<\/table>/g) || [];
  const table = tables.find((t) => /Result/i.test(t.slice(0, 3000)) && /Director/i.test(t.slice(0, 3000)));
  if (!table) return [];
  const out = [];
  let lastYear = 0;
  for (const tr of table.match(/<tr[\s\S]*?<\/tr>/g) || []) {
    const cells = tr.match(/<t[hd][\s\S]*?<\/t[hd]>/g) || [];
    if (cells.length < 3 || /<th[^>]*>\s*(Year|Film)/i.test(cells[0] + cells[1])) continue;
    const y = strip(cells[0]).match(/\b(19[4-9]\d|20\d\d)\b/);
    const year = y ? Number(y[1]) : lastYear;
    if (!year) continue;
    lastYear = year;
    // The film is the first cell after the year that links to an article (the year cell links to the ceremony).
    const filmCell = y ? cells[1] : cells[0];
    const link = filmCell.match(/<a [^>]*href="\/wiki\/([^"#]+)"[^>]*>/);
    const title = strip(filmCell);
    if (!title) continue;
    out.push({ year, title, page: link ? decodeURIComponent(link[1]).replace(/_/g, " ") : "", result: resultCode(strip(cells[cells.length - 1])) });
  }
  return out;
}
async function italySubmissions() {
  const d = await wp({ action: "parse", page: ITALY_PAGE, prop: "text", redirects: "1" });
  const rows = parseSubmissions(d.parse?.text || "");
  if (rows.length < 40) throw new Error(`only ${rows.length} rows in the Italian submissions table`);
  const ids = await wikidataIds([...new Set(rows.map((r) => r.page).filter(Boolean))]);
  const qids = [...new Set(ids.values())];
  const imdbByQid = new Map();
  for (let i = 0; i < qids.length; i += 200) {
    const part = qids.slice(i, i + 200);
    const res = await sparql(`SELECT ?item ?imdb WHERE { VALUES ?item { ${part.map((q) => `wd:${q}`).join(" ")} } ?item wdt:P345 ?imdb . FILTER(STRSTARTS(?imdb, "tt")) }`);
    for (const r of res) imdbByQid.set(qidOf(r.item), imdbNum(r.imdb));
  }
  const list = rows.map((r) => [r.year, imdbByQid.get(ids.get(r.page)) || 0, r.result, r.title]);
  console.log(`  Italy: ${list.length} submissions, ${list.filter((r) => r[1]).length} with an IMDb id`);
  return list;
}

// Returns { awards: {cats, list}, italy } for imdb-titles.json; reuses the last good copy on failure.
export async function buildAwards(map) {
  const cache = (map._awards = map._awards || {});
  try {
    cache.list = await awardLists();
    cache.at = new Date().toISOString().slice(0, 10);
  } catch (e) {
    console.warn(`  Awards from Wikidata failed (${e.message}); keeping the copy from ${cache.at || "—"}`);
  }
  try {
    cache.italy = await italySubmissions();
    cache.italyAt = new Date().toISOString().slice(0, 10);
  } catch (e) {
    console.warn(`  Italian submissions failed (${e.message}); keeping the copy from ${cache.italyAt || "—"}`);
  }
  return {
    cats: AWARDS.map((a) => ({ code: a.code, label: a.label, kind: a.kind || "movie" })),
    list: cache.list || [],
    at: cache.at || "",
    italy: cache.italy || [],
    italyAt: cache.italyAt || "",
  };
}
