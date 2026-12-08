// Awards & festivals and Italy's Oscar submissions: real lists (Wikidata / Wikipedia), built daily
// into the IMDb dataset. Here the app's rating rules do NOT apply: every title on the list is shown.
import { requireImdbData, showDatasetList, showTool } from "./common.js";
import { $, escapeHtml } from "./core.js";
import { awardsData, datasetItemByImdb } from "./imdbData.js";

const FESTIVALS = new Set(["palme", "lion", "bear"]);
const GROUPS = [
  ["Oscar", (c) => c.code.startsWith("oscar_")],
  ["Φεστιβάλ", (c) => FESTIVALS.has(c.code)],
  ["Άλλα βραβεία ταινιών", (c) => c.kind !== "tv" && !c.code.startsWith("oscar_") && !FESTIVALS.has(c.code)],
  ["Σειρές", (c) => c.kind === "tv"],
];
const tt = (n) => `tt${String(n).padStart(7, "0")}`;
const thisYear = new Date().getFullYear();

function yearOptions(from, to, selected) {
  let html = "";
  for (let y = to; y >= from; y--) html += `<option value="${y}"${y === selected ? " selected" : ""}>${y}</option>`;
  return html;
}
function noData() {
  showTool(
    "<h3>Βραβεία & φεστιβάλ</h3><p>Τα δεδομένα βραβείων δεν έχουν φτιαχτεί ακόμα. Θα εμφανιστούν μετά την επόμενη καθημερινή ενημέρωση (GitHub Actions → Build data & deploy).</p>",
  );
}
// Year-descending, then winners first, then IMDb rating.
const byYear = (a, b) => (b._awardYear || 0) - (a._awardYear || 0) || (b._awardWon ? 1 : 0) - (a._awardWon ? 1 : 0) || (b._imdb?.rating || 0) - (a._imdb?.rating || 0);
const byRating = (a, b) => (b._imdb?.rating || 0) - (a._imdb?.rating || 0) || (b._imdb?.votes || 0) - (a._imdb?.votes || 0);

// ---------- Awards & festivals ----------
export function awardsTool() {
  if (!requireImdbData()) return;
  const aw = awardsData();
  if (!aw?.cats?.length || !aw.list?.length) return noData();
  const years = aw.list.map((x) => x[2]).filter(Boolean);
  const minYear = Math.min(...years, 1930);
  const options = GROUPS.map(([label, test]) => {
    const opts = aw.cats
      .map((c, i) => ({ ...c, i }))
      .filter(test)
      .map((c) => `<option value="${c.i}">${escapeHtml(c.label)}</option>`)
      .join("");
    return opts ? `<optgroup label="${label}">${opts}</optgroup>` : "";
  }).join("");
  showTool(`<h3>Βραβεία & φεστιβάλ</h3>
    <p>Πραγματικές λίστες νικητών και υποψηφίων από τη Wikidata${aw.at ? ` (ενημέρωση ${escapeHtml(aw.at)})` : ""}.</p>
    <label for="awardCat">Βραβείο</label><select id="awardCat">${options}</select>
    <label for="awardWon">Αποτέλεσμα</label><select id="awardWon"><option value="won">Μόνο νικητές</option><option value="all">Νικητές & υποψήφιοι / διαγωνιστικό</option></select>
    <div class="year-range"><div><label for="awardFrom">Από</label><select id="awardFrom">${yearOptions(minYear, thisYear, minYear)}</select></div>
    <div><label for="awardTo">Έως</label><select id="awardTo">${yearOptions(minYear, thisYear, thisYear)}</select></div></div>
    <label for="awardSort">Σειρά</label><select id="awardSort"><option value="year">Χρονιά (νεότερα πρώτα)</option><option value="rating">Βαθμολογία IMDb</option></select>
    <div class="tool-actions"><button class="primary-button" id="awardGo">Εμφάνιση</button></div>`);
  $("awardGo").onclick = () => showAwardList(aw);
}

function showAwardList(aw) {
  const idx = Number($("awardCat").value);
  const cat = aw.cats[idx];
  const winnersOnly = $("awardWon").value === "won";
  let from = Number($("awardFrom").value),
    to = Number($("awardTo").value);
  if (from > to) [from, to] = [to, from];
  const festival = FESTIVALS.has(cat.code);
  const items = [];
  for (const [n, a, year, won] of aw.list) {
    if (a !== idx || (winnersOnly && !won)) continue;
    if (year && (year < from || year > to)) continue;
    if (!year && (from > 1930 || to < thisYear)) continue; // unknown year only in the full range
    const x = datasetItemByImdb(tt(n));
    if (!x) continue;
    x._awardYear = year;
    x._awardWon = Boolean(won);
    x._award = `${won ? "🏆 Νικητής" : festival ? "Στο διαγωνιστικό" : "Υποψήφιο"} · ${cat.label}${year ? ` ${year}` : ""}`;
    items.push(x);
  }
  items.sort($("awardSort").value === "rating" ? byRating : byYear);
  const title = `${cat.label} · ${winnersOnly ? "νικητές" : festival ? "νικητές & διαγωνιστικό" : "νικητές & υποψήφιοι"} · ${from}–${to}`;
  showDatasetList(items, title, "πηγή Wikidata · όλοι οι τίτλοι, χωρίς όριο IMDb", { sort: "none", limit: 1000 });
}

// ---------- Italy: Oscar submissions (Best International Feature Film) ----------
const RESULT = {
  won: "🏆 Κέρδισε το Oscar",
  honorary: "🏆 Τιμητικό Oscar",
  nominated: "⭐ Υποψήφια για Oscar",
  shortlist: "Shortlist (τελική λίστα)",
  not: "Δεν προτάθηκε",
  pending: "Εκκρεμεί",
  out: "Αποκλείστηκε",
};
const FILTERS = {
  all: () => true,
  nominated: (r) => ["won", "honorary", "nominated"].includes(r),
  won: (r) => r === "won" || r === "honorary",
};

export function italyOscarTool() {
  if (!requireImdbData()) return;
  const aw = awardsData();
  if (!aw?.italy?.length) return noData();
  const years = aw.italy.map((r) => r[0]);
  const minY = Math.min(...years),
    maxY = Math.max(...years);
  showTool(`<h3>Ιταλία · Oscar Διεθνούς Ταινίας</h3>
    <p>Όλες οι ταινίες που έστειλε η Ιταλία για το Oscar Ξενόγλωσσης / Διεθνούς Ταινίας, από τη Wikipedia${aw.italyAt ? ` (ενημέρωση ${escapeHtml(aw.italyAt)})` : ""}.</p>
    <label for="itResult">Αποτέλεσμα</label><select id="itResult"><option value="all">Όλες οι υποβολές</option><option value="nominated">Υποψήφιες & νικήτριες</option><option value="won">Μόνο νικήτριες</option></select>
    <div class="year-range"><div><label for="itFrom">Από</label><select id="itFrom">${yearOptions(minY, maxY, minY)}</select></div>
    <div><label for="itTo">Έως</label><select id="itTo">${yearOptions(minY, maxY, maxY)}</select></div></div>
    <label for="itSort">Σειρά</label><select id="itSort"><option value="year">Χρονιά (νεότερες πρώτα)</option><option value="rating">Βαθμολογία IMDb</option></select>
    <div class="tool-actions"><button class="primary-button" id="itGo">Εμφάνιση</button></div>
    <div id="itHidden"></div>`);
  $("itGo").onclick = () => showItaly(aw);
}

function showItaly(aw) {
  const test = FILTERS[$("itResult").value] || FILTERS.all;
  let from = Number($("itFrom").value),
    to = Number($("itTo").value);
  if (from > to) [from, to] = [to, from];
  const picked = aw.italy.filter(([year, , result]) => year >= from && year <= to && test(result));
  const items = [],
    hidden = [];
  for (const [year, n, result, title] of picked) {
    const x = n ? datasetItemByImdb(tt(n)) : null;
    if (!x) {
      hidden.push(`${year} · ${title}${RESULT[result] && result !== "not" ? ` (${RESULT[result]})` : ""}`);
      continue;
    }
    x._awardYear = year;
    x._awardWon = result === "won" || result === "honorary";
    x._award = `🇮🇹 Υποβολή Ιταλίας ${year} · ${RESULT[result] || result}`;
    items.push(x);
  }
  items.sort($("itSort").value === "rating" ? byRating : byYear);
  $("itHidden").innerHTML = hidden.length
    ? `<details class="tool-hidden"><summary>${hidden.length} ταινίες δεν εμφανίζονται</summary><p>Δεν βρέθηκαν στο IMDb ή στο TMDB (π.χ. λείπει σύνδεσμος στη Wikipedia):</p><ul>${hidden.map((h) => `<li>${escapeHtml(h)}</li>`).join("")}</ul></details>`
    : "";
  const label = { all: "όλες οι υποβολές", nominated: "υποψήφιες & νικήτριες", won: "νικήτριες" }[$("itResult").value];
  showDatasetList(items, `Ιταλία · Oscar Διεθνούς Ταινίας · ${label} · ${from}–${to}`, `${items.length} από ${picked.length} υποβολές · πηγή Wikipedia · χωρίς όριο IMDb`, { sort: "none", limit: 1000 });
}
