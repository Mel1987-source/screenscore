// Home rows ("rails"), Netflix-style: short horizontal lists you swipe through. All built locally
// from the IMDb dataset and the Watchlist; "Όλα ›" opens the full list with the matching tool.
import { showDatasetList } from "./common.js";
import { $, IMG_BASE, escapeHtml, periodRange, state } from "./core.js";
import { openDetails } from "./details.js";
import { addedDays, awardsData, datasetItemByImdb, hasImdbData, queryImdbData } from "./imdbData.js";
import { primaryRating, smoothedRankingScore } from "./ratings.js";
import { ratingClass } from "./render.js";
import { matchesService } from "./services.js";

const PER_RAIL = 20;
const byScore = (a, b) => smoothedRankingScore(b) - smoothedRankingScore(a);
const tt = (n) => `tt${String(n).padStart(7, "0")}`;

function oscarWinners() {
  const aw = awardsData();
  if (!aw?.cats?.length) return [];
  const idx = new Set(aw.cats.map((c, i) => (c.code === "oscar_picture" || c.code === "oscar_intl" ? i : -1)).filter((i) => i >= 0));
  return aw.list
    .filter(([, a, , won]) => won && idx.has(a))
    .sort((a, b) => (b[2] || 0) - (a[2] || 0))
    .map(([n]) => datasetItemByImdb(tt(n)))
    .filter(Boolean);
}

// [id, title, items(), "Όλα" action]
const RAILS = [
  [
    "new",
    "Νέα στο Netflix & Cinobo",
    () => queryImdbData({ addedWithin: 30, where: 3, service: 3 }).sort((a, b) => addedDays(a, 3) - addedDays(b, 3) || byScore(a, b)),
    () => $("newOnBtn").click(),
  ],
  ["year", "Καλύτερα των τελευταίων 365 ημερών", () => queryImdbData({ yearRange: periodRange("365") }).sort(byScore), () => $("lastYearBtn").click()],
  [
    "oscar",
    "Βραβευμένα με Oscar",
    oscarWinners,
    () => {
      const items = oscarWinners();
      showDatasetList(items, "Βραβευμένα με Oscar · Καλύτερη & Διεθνής Ταινία", "πηγή Wikidata", { sort: "none", limit: 300 });
    },
  ],
  [
    "watch",
    "Από τη Watchlist σου",
    () => state.watchlist.filter((x) => (x._watchStatus || "want") === "want").slice().reverse(),
    () => document.querySelector('.nav-item[data-view="watchlist"]')?.click(),
  ],
  [
    "twist",
    "Με ανατροπή (plot twist)",
    () => queryImdbData({ genre: "twist" }).sort(byScore),
    () => {
      $("genreFilter").value = "twist";
      $("genreFilter").dispatchEvent(new Event("change", { bubbles: true }));
      $("resultsTitle").scrollIntoView({ behavior: "smooth", block: "start" });
    },
  ],
];

function itemHtml(x, i) {
  const r = primaryRating(x).value;
  const img = x.poster_path ? `<img src="${IMG_BASE}${x.poster_path}" alt="" loading="lazy">` : `<span class="rail-noposter">${escapeHtml(x._title || "")}</span>`;
  return `<button type="button" class="rail-item" data-i="${i}" aria-label="${escapeHtml(x._title || "")}">
    <span class="rail-poster">${img}${r ? `<span class="poster-rating ${ratingClass(r)}">★ ${r.toFixed(1)}</span>` : ""}</span>
    <span class="rail-title">${escapeHtml(x._title || "")}</span></button>`;
}

export function renderRails() {
  const box = document.getElementById("rails");
  if (!box) return;
  if (!hasImdbData()) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = "";
  for (const [id, title, getItems, more] of RAILS) {
    let items = [];
    try {
      items = getItems().filter(matchesService).slice(0, PER_RAIL);
    } catch (e) {
      items = [];
    }
    if (items.length < 3) continue; // a near-empty row looks broken: skip it
    const sec = document.createElement("section");
    sec.className = "rail";
    sec.dataset.rail = id;
    sec.innerHTML = `<div class="rail-head"><h3>${escapeHtml(title)}</h3><button type="button" class="rail-more">Όλα ›</button></div>
      <div class="rail-track">${items.map(itemHtml).join("")}</div>`;
    sec.querySelector(".rail-more").onclick = more;
    sec.querySelectorAll(".rail-item").forEach((b) => (b.onclick = () => openDetails(items[Number(b.dataset.i)])));
    box.appendChild(sec);
  }
}
