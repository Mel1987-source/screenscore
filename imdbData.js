import { MIN_IMDB_RATING, minVotesFor } from "./ratings.js";

// Daily IMDb dataset built by scripts/build-imdb-data.mjs (GitHub Actions): the only source of ratings.
// Lists are filtered and ranked locally, with no rating requests and no daily limit.
import { dateStr, DAY_MS, genreForType, includeAnimation, isExcludedTitle, normalize, setAvailableThemes, themeBit } from "./core.js";

let data = null; // { generated, items: [], byTmdb: Map }
let loading = null;

// Pull-to-refresh: forget the loaded file and fetch it again.
export function reloadImdbData() {
  loading = null;
  return loadImdbData(true);
}
export function loadImdbData(force = false) {
  if (!loading)
    loading = fetch(force ? `data/imdb-titles.json?t=${Date.now()}` : "data/imdb-titles.json", { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!json || json.v !== 1 || !Array.isArray(json.rows)) return null;
        const items = json.rows.map(rowToItem).filter((x) => !isExcludedTitle(x));
        searchIndex = null;
        setAvailableThemes(json.tags ? Object.keys(json.tags).map(Number) : null);
        // Award titles outside the rating rules: findable by id (award lists, details), never in normal lists.
        const extra = (json.awards?.extra || []).map(rowToItem).filter((x) => !isExcludedTitle(x));
        const all = items.concat(extra);
        data = {
          generated: json.generated,
          items,
          byTmdb: new Map(all.map((x) => [`${x.media_type}:${x.id}`, x])),
          byImdb: new Map(all.map((x) => [x._imdb.imdbID, x])),
          awards: json.awards || null,
        };
        return data;
      })
      .catch(() => null);
  return loading;
}
// "Genre" value for the plot-twist category (a TMDB keyword tag, not a TMDB genre).
export const TWIST = "twist";
export function hasTwistTags() {
  return hasThemeTag(1);
}
// True once the daily build has produced this category (new categories appear after the next run).
export function hasThemeTag(bit) {
  return Boolean(data?.items.some((x) => x._tags & bit));
}
export function hasImdbData() {
  return Boolean(data);
}
// Hours since the data was built; the daily job normally keeps this under ~27.
export function imdbDataAgeHours() {
  return data ? (Date.now() - new Date(data.generated).getTime()) / 3600000 : 0;
}
export function staleDataWarning() {
  return data && imdbDataAgeHours() > 36 ? ` · ⚠ δεδομένα ${Math.floor(imdbDataAgeHours() / 24)} ημερών: η καθημερινή ενημέρωση στο GitHub δεν ολοκληρώθηκε` : "";
}
export function imdbDataDate() {
  return data ? new Date(data.generated).toLocaleDateString("el-GR") : "";
}

function rowToItem(r) {
  const [imdb, tmdb, type, title, date, rating10, votes, runtime, genreIds, lang, poster, backdrop, where, tags, avail, original, en] = r;
  const media_type = type === 1 ? "tv" : "movie";
  const base = {
    id: tmdb,
    [media_type === "movie" ? "title" : "name"]: title,
    [media_type === "movie" ? "release_date" : "first_air_date"]: date,
    genre_ids: genreIds || [],
    original_language: lang,
    poster_path: poster || null,
    backdrop_path: backdrop || null,
    overview: "",
    popularity: 0,
    vote_average: 0,
    vote_count: 0,
  };
  const x = normalize(base, media_type);
  x._runtime = runtime || 0;
  x._fromDataset = true;
  x._where = where || 0; // 1 = Netflix, 2 = Cinobo (Cyprus)
  x._tags = tags || 0; // theme bits from TMDB keywords, see THEMES in core.js
  // [added on Netflix, added on Cinobo, gone from Netflix, gone from Cinobo] as day numbers (last 30 days only)
  x._avail = Array.isArray(avail) ? avail : null;
  x._orig = original || ""; // original-language title (empty when it equals the Greek title)
  x._alt = en || ""; // international (usually English) title, for search only
  x._imdb = { rating: rating10 / 10, votes, imdbID: `tt${String(imdb).padStart(7, "0")}` };
  return x;
}

// Awards & festivals (Wikidata) and Italy's Oscar submissions (Wikipedia), built daily.
export function awardsData() {
  return data?.awards || null;
}
export function datasetItemByImdb(imdbId) {
  const hit = data?.byImdb.get(imdbId);
  return hit ? { ...hit } : null;
}
export function datasetItem(key) {
  const hit = data?.byTmdb.get(`${key.media_type}:${key.id}`);
  return hit ? { ...hit } : null;
}
// IMDb rating for any TMDB title that is in the dataset.
export function datasetImdbFor(x) {
  const hit = data?.byTmdb.get(`${x.media_type}:${x.id}`);
  return hit ? hit._imdb : null;
}

// "18,53" = all of them, "35|10751" = any of them.
function matchesGenres(ids, expr) {
  if (!expr) return true;
  if (expr.includes("|")) return expr.split("|").some((g) => ids.includes(Number(g)));
  return expr.split(",").every((g) => ids.includes(Number(g)));
}

/**
 * Filters the dataset. All filters are optional.
 * { type: "all"|"movie"|"tv", genre, genreExpr: {movie, tv}, yearRange: [from, to], minRating, language,
 *   minVotes, maxVotes, maxRuntime, minRuntime, olderThanDays, withoutGenres: [], excludeTvGenres: [] }
 */
export function queryImdbData(f = {}) {
  if (!data) return [];
  const cutoff = f.olderThanDays ? dateStr(new Date(Date.now() - f.olderThanDays * DAY_MS)) : "";
  const today = dateStr(new Date());
  return data.items.filter((x) => {
    if (f.type && f.type !== "all" && x.media_type !== f.type) return false;
    const ids = x.genre_ids;
    if (!includeAnimation() && String(f.genre) !== "16" && ids.includes(16)) return false;
    const bit = themeBit(f.genre);
    if (bit) {
      if (!(x._tags & bit)) return false;
    } else if (f.genre && f.genre !== "all") {
      const g = genreForType(f.genre, x.media_type);
      if (g === null || !ids.includes(Number(g))) return false;
    }
    if (f.genreExpr && !matchesGenres(ids, f.genreExpr[x.media_type])) return false;
    if (f.excludeTvGenres && x.media_type === "tv" && ids.some((g) => f.excludeTvGenres.includes(g))) return false;
    const year = Number(String(x._date || "").slice(0, 4));
    if (f.yearRange && !(year >= f.yearRange[0] && year <= f.yearRange[1])) return false;
    if (f.yearRange?.[2] && !(x._date && x._date >= f.yearRange[2])) return false; // exact start (last 365 days)
    if (x._date && x._date > today) return false; // not released yet
    if (cutoff && !(x._date && x._date <= cutoff)) return false;
    if (f.language && f.language !== "all" && x.original_language !== f.language) return false;
    const { rating, votes } = x._imdb;
    // The app-wide floor (≥500 votes, ≥6.0) applies whatever thresholds the dataset was built with.
    if (rating < Math.max(MIN_IMDB_RATING, f.minRating || 0)) return false;
    if (votes < Math.max(minVotesFor(x), f.minVotes || 0)) return false;
    if (f.maxVotes && votes > f.maxVotes) return false;
    if (f.where && !(x._where & f.where)) return false;
    if (f.addedWithin && !(addedDays(x, f.service || 3) <= f.addedWithin)) return false;
    if (f.goneWithin && !(goneDays(x, f.service || 3) <= f.goneWithin)) return false;
    if (f.maxRuntime && !(x._runtime > 0 && x._runtime <= f.maxRuntime)) return false;
    if (f.minRuntime && !(x._runtime >= f.minRuntime)) return false;
    return true;
  });
}

// ===== Netflix / Cinobo arrivals and departures =====
export function dayNumber(date = Date.now()) {
  return Math.floor(date / 86400000);
}
// Days since the title arrived on the given services (bitmask 1 Netflix, 2 Cinobo); Infinity when it did not recently.
export function addedDays(x, mask = 3) {
  const a = x._avail || datasetItem(x)?._avail;
  if (!a) return Infinity;
  const days = [mask & 1 && a[0] ? dayNumber() - a[0] : Infinity, mask & 2 && a[1] ? dayNumber() - a[1] : Infinity];
  return Math.min(...days);
}
export function goneDays(x, mask = 3) {
  const a = x._avail || datasetItem(x)?._avail;
  if (!a) return Infinity;
  const days = [mask & 1 && a[2] ? dayNumber() - a[2] : Infinity, mask & 2 && a[3] ? dayNumber() - a[3] : Infinity];
  return Math.min(...days);
}
// Which services a title arrived on recently: [{name, days}]
export function recentArrivals(x, within = 14) {
  const a = x._avail || datasetItem(x)?._avail;
  if (!a) return [];
  return [
    [a[0], "Netflix"],
    [a[1], "Cinobo"],
  ]
    .filter(([d]) => d && dayNumber() - d <= within)
    .map(([d, name]) => ({ name, days: dayNumber() - d }));
}

// ===== Instant search suggestions (Greek and original titles, accents ignored) =====
export function fold(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}
let searchIndex = null;
export function suggestTitles(query, limit = 8) {
  if (!data) return [];
  const q = fold(query).trim();
  if (q.length < 2) return [];
  if (!searchIndex) searchIndex = data.items.map((x) => [[fold(x._title), fold(x._orig), fold(x._alt)].filter(Boolean), x]);
  const starts = [],
    contains = [];
  for (const [names, x] of searchIndex) {
    if (names.some((n) => n.startsWith(q))) starts.push(x);
    else if (names.some((n) => n.includes(q))) contains.push(x);
  }
  // Rows are stored most-voted first, so each group is already ordered by popularity.
  return [...starts, ...contains].slice(0, limit);
}

// True when a title uses a script most readers here cannot read (Korean, Japanese, Chinese, Cyrillic, Arabic…).
// Latin and Greek titles are readable as they are.
export function isForeignScript(s) {
  return [...String(s || "")].some((ch) => /\p{L}/u.test(ch) && !/\p{Script=Latin}|\p{Script=Greek}/u.test(ch));
}
// The line shown under the Greek title, or "" when the original is the same as the Greek title.
// Non-Latin originals come with the English title first: "Parasite · 기생충".
export function originalTitleOf(x) {
  const d = x._fromDataset ? x : datasetItem(x);
  const o = x._orig || d?._orig || x.original_title || x.original_name || "";
  if (!o || fold(o) === fold(x._title)) return "";
  const en = x._alt || d?._alt || "";
  if (isForeignScript(o) && en && !isForeignScript(en) && fold(en) !== fold(x._title)) return `${en} · ${o}`;
  return o;
}
