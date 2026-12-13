import { checkWatchlistArrivals } from "./alerts.js";
import { openCompare, showAnalytics, v25ScoreEngine } from "./analysis.js";
import { awardsTool, italyOscarTool } from "./awards.js";
import { $, escapeHtml, genreOptions, setStatus, state } from "./core.js";
import { currentDetailItem, openDetails, openPosterViewer, openTitleByKey, toggleDetailWatch, updateDetailWatchButton } from "./details.js";
import { loadDiscover } from "./discover.js";
import { loadRecommendations, openNewOnServices, openNewReleaseChoices, openPeopleSearch, pickTonight, v24Franchise, v24Mood, v24Runtime, v26HiddenGems } from "./discovery.js";
import { fold, hasImdbData, loadImdbData, originalTitleOf, reloadImdbData, suggestTitles } from "./imdbData.js";
import { openImport } from "./importer.js";
import { importBackupFile, openBackup, v24FamilyList, v24Layout, v24SaveFilters, v25Profile } from "./personal.js";
import { renderRails } from "./rails.js";
import { renderSkeleton } from "./render.js";
import { applyUrlToFilters, initRouter, leaveTitle, setToolInUrl, titleFromUrl, titleShareUrl, toolFromUrl } from "./router.js";
import { serviceNames } from "./services.js";
import { openSettings } from "./settings.js";
import { startSync, syncConfigured, syncNow } from "./sync.js";
import { hasTmdbAccess } from "./tmdb.js";
import { onWatchlistChange, populateWatchGenres, renderWatchlist } from "./watchlist.js";

// Details dialog ↔ URL: closing (button, Esc or back) keeps the address bar and history in step.
let closingFromPopstate = false;
$("closeDetails").addEventListener("click", () => $("detailsDialog").close());
// Swipe down to close the details sheet (only when it is scrolled to the top).
{
  const dlg = $("detailsDialog"),
    card = dlg.querySelector(".details-card");
  let startY = null,
    dy = 0;
  dlg.addEventListener("touchstart", (e) => {
    startY = dlg.scrollTop <= 0 ? e.touches[0].clientY : null;
    dy = 0;
  }, { passive: true });
  dlg.addEventListener("touchmove", (e) => {
    if (startY === null) return;
    dy = Math.max(0, e.touches[0].clientY - startY);
    if (dy > 0) card.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  dlg.addEventListener("touchend", () => {
    if (startY === null) return;
    card.style.transition = "transform .2s ease";
    if (dy > 110) dlg.close();
    card.style.transform = "";
    setTimeout(() => (card.style.transition = ""), 220);
    startY = null;
  });
}
$("detailWatchBtn").addEventListener("click", toggleDetailWatch);
$("detailPosterBtn").addEventListener("click", openPosterViewer);
$("closePoster").addEventListener("click", () => $("posterDialog").close());
// Tap anywhere on the full-size poster view to close it.
$("posterDialog").addEventListener("click", (e) => {
  if (e.target.id !== "posterFull") $("posterDialog").close();
});
$("posterFull").addEventListener("click", () => $("posterDialog").close());
$("detailsDialog").addEventListener("close", () => {
  if ($("posterDialog").open) $("posterDialog").close();
});
onWatchlistChange(updateDetailWatchButton);
$("detailsDialog").addEventListener("close", () => leaveTitle(closingFromPopstate));
window.addEventListener("popstate", () => {
  const t = titleFromUrl();
  const dialog = $("detailsDialog");
  if (!t && dialog.open) {
    closingFromPopstate = true;
    dialog.close();
    closingFromPopstate = false;
  } else if (t && !dialog.open) openTitleByKey(t).catch(() => {});
});
$("detailShareBtn").addEventListener("click", async () => {
  const x = currentDetailItem();
  if (!x) return;
  const url = titleShareUrl(x);
  try {
    if (navigator.share) await navigator.share({ title: x._title, url });
    else {
      await navigator.clipboard.writeText(url);
      const label = $("detailShareBtn").querySelector("span");
      label.textContent = "Ο σύνδεσμος αντιγράφηκε";
      setTimeout(() => (label.textContent = "Κοινοποίηση"), 2500);
    }
  } catch (e) {}
});

$("settingsBtn").addEventListener("click", openSettings);
// Collapsible "Φίλτρα" and "Εργαλεία" (v46): the home page stays short.
for (const [btnId, bodyId] of [["filtersToggle", "filterBody"], ["toolsToggle", "toolsBody"]]) {
  $(btnId).addEventListener("click", () => {
    const open = $(bodyId).hidden;
    $(bodyId).hidden = !open;
    $(btnId).setAttribute("aria-expanded", String(open));
  });
}
$("serviceFilter").addEventListener("change", renderRails);
onWatchlistChange(renderRails);

$("noticeSettings").addEventListener("click", openSettings);

$("navSettings").addEventListener("click", openSettings);

$("settingsForm").addEventListener("submit", (e) => {
  e.preventDefault();
  state.key = $("apiKey").value.trim();
  state.proxy = $("workerProxyUrl").value.trim().replace(/\/$/, "");
  state.showAdult = $("showAdult").checked;
  localStorage.setItem("screenscore_tmdb_key", state.key);
  localStorage.setItem("screenscore_proxy_url", state.proxy);
  localStorage.setItem("screenscore_adult", state.showAdult);
  localStorage.setItem("screenscore_include_animation", $("includeAnimation").checked);
  state.syncToken = $("syncToken").value.trim();
  localStorage.setItem("screenscore_sync_token", state.syncToken);
  $("settingsDialog").close();
  if (syncConfigured()) syncNow();
  if (state.key || state.proxy || hasImdbData()) loadDiscover();
  else {
    $("notice").hidden = false;
    setStatus("Αναμονή σύνδεσης δεδομένων");
  }
});

$("clearKey").addEventListener("click", () => {
  $("apiKey").value = "";
  state.key = "";
  localStorage.removeItem("screenscore_tmdb_key");
  $("settingsMessage").textContent = "Το κλειδί αφαιρέθηκε από αυτή τη συσκευή.";
});

$("typeFilter").addEventListener("change", () => {
  genreOptions();
  loadDiscover();
});

$("genreFilter").addEventListener("change", loadDiscover);

$("serviceFilter").addEventListener("change", loadDiscover);

$("syncNowBtn").addEventListener("click", () => {
  state.syncToken = $("syncToken").value.trim();
  state.proxy = $("workerProxyUrl").value.trim().replace(/\/$/, "");
  if (!syncConfigured()) {
    $("syncStatus").textContent = "Χρειάζονται Worker URL και κωδικός συγχρονισμού.";
    return;
  }
  syncNow();
});

$("sortFilter").addEventListener("change", loadDiscover);

["periodFilter", "minRatingFilter", "countryFilter", "languageFilter"].forEach((id) => $(id).addEventListener("change", loadDiscover));

["watchStatusFilter", "watchGenreFilter", "watchRatingFilter"].forEach((id) => $(id).addEventListener("change", renderWatchlist));

$("searchBtn").addEventListener("click", () => {
  state.query = $("searchInput").value;
  loadDiscover();
});

$("searchInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    state.query = e.target.value;
    loadDiscover();
  }
});

document.querySelectorAll(".nav-item[data-view]").forEach((btn) =>
  btn.addEventListener("click", () => {
    document.querySelectorAll(".nav-item").forEach((x) => {
      x.classList.remove("active");
      x.removeAttribute("aria-current");
    });
    btn.classList.add("active");
    btn.setAttribute("aria-current", "page");
    if (btn.dataset.view === "watchlist") $("watchlist").scrollIntoView({ behavior: "smooth", block: "start" });
    else window.scrollTo({ top: 0, behavior: "smooth" });
  }),
);

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("./sw.js").catch(() => {});

genreOptions();

populateWatchGenres();

renderWatchlist();

// Each tool has a short name, so it can be opened from a link (?tool=gems).
const TOOLS = [
  ["newOnBtn", openNewOnServices, "new-on"],
  ["recommendBtn", loadRecommendations, "foryou"],
  ["newReleasesBtn", openNewReleaseChoices, "new"],
  ["hiddenGemsBtn", v26HiddenGems, "gems"],
  ["moodBtn", v24Mood, "mood"],
  ["peopleSearchBtn", openPeopleSearch, "people"],
  ["franchiseBtn", v24Franchise, "franchise"],
  ["awardsBtn", awardsTool, "awards"],
  ["italyOscarBtn", italyOscarTool, "italy"],
  ["runtimeBtn", v24Runtime, "runtime"],
  ["tonightBtn", pickTonight, "tonight"],
  ["statsBtn", showAnalytics, "analysis"],
  ["compareBtn", openCompare, "compare"],
  ["scoreEngineBtn", v25ScoreEngine, "scoring"],
  ["profileBtn", v25Profile, "profile"],
  ["savedFiltersBtn", v24SaveFilters, "filters"],
  ["familyBtn", v24FamilyList, "group"],
  ["layoutBtn", v24Layout, "layout"],
  ["backupBtn", openBackup, "backup"],
  ["importBtn", openImport, "import"],
];
// Best of the last 365 days, all categories: resets the main filters and ranks by IMDb.
$("lastYearBtn").addEventListener("click", () => {
  $("searchInput").value = "";
  $("typeFilter").value = "all";
  genreOptions();
  $("genreFilter").value = "all";
  $("sortFilter").value = "score";
  $("periodFilter").value = "365";
  $("minRatingFilter").value = $("minRatingFilter").options[0].value;
  if ($("countryFilter").value !== "all") $("countryFilter").value = "all";
  if ($("languageFilter").value !== "all") $("languageFilter").value = "all";
  const panel = $("toolPanel");
  if (panel) panel.hidden = true;
  loadDiscover();
  $("resultsTitle").scrollIntoView({ behavior: "smooth", block: "start" });
});
for (const [id, fn, name] of TOOLS)
  $(id).addEventListener("click", async () => {
    setToolInUrl(name);
    // The tools sit above the list: a tool that fills the list scrolls down to it once it has loaded,
    // a tool that opens its own panel keeps the panel in view (showTool scrolls to it).
    $("toolPanel").hidden = true;
    try {
      await fn();
    } finally {
      if ($("toolPanel").hidden) $("resultsTitle").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });

$("importBackupFile").addEventListener("change", (e) => {
  importBackupFile(e.target.files?.[0]);
  e.target.value = "";
});

$("standardResultsBtn").addEventListener("click", () => {
  $("searchInput").value = "";
  $("toolPanel").hidden = true;
  setToolInUrl(null);
  loadDiscover();
});

(function () {
  const mode = localStorage.getItem("screenscore_results_layout");
  if (mode === "list") $("results").classList.add("list-view");
  if (mode === "poster") $("results").classList.add("poster-view");
})();

// Trakt (v27) and OMDb (v29) are gone: free the space their caches and keys used on this device.
try {
  ["screenscore_platforms", "screenscore_trakt_cache", "screenscore_trakt_client_id", "screenscore_omdb_cache", "screenscore_omdb_daily", "screenscore_omdb_key", "screenscore_omdb_via_proxy"].forEach((k) => localStorage.removeItem(k));
} catch (e) {}

// Text size (small / normal / large): applied immediately and remembered on this device.
function applyTextSize(size) {
  document.documentElement.dataset.text = size;
  try {
    localStorage.setItem("screenscore_text_size", size);
  } catch (e) {}
}
document.querySelectorAll('input[name="textSize"]').forEach((r) => {
  r.checked = r.value === (document.documentElement.dataset.text || "normal");
  r.addEventListener("change", () => applyTextSize(r.value));
});

// Theme: auto (follows the phone) / dark / light.
document.querySelectorAll('input[name="theme"]').forEach((r) => {
  r.checked = r.value === (document.documentElement.dataset.theme || "auto");
  r.addEventListener("change", () => window.__applyTheme?.(r.value));
});

// Instant title suggestions from the IMDb data while typing (Greek or original title, accents ignored).
const suggestBox = $("searchSuggest");
let suggestions = [];
function hideSuggestions() {
  suggestBox.hidden = true;
  $("searchInput").setAttribute("aria-expanded", "false");
}
$("searchInput").addEventListener("input", () => {
  suggestions = suggestTitles($("searchInput").value);
  if (!suggestions.length) return hideSuggestions();
  suggestBox.innerHTML = suggestions
    .map((x, i) => {
      const svc = serviceNames(x).map((s) => s.name).join(" · ");
      const orig = originalTitleOf(x) || (x._alt && fold(x._alt) !== fold(x._title) ? x._alt : ""); // e.g. "Parasite · 기생충"
      const extra = orig ? ` <em>${escapeHtml(orig)}</em>` : "";
      return `<li role="option" data-i="${i}"><strong>${escapeHtml(x._title)}</strong>${extra}<span>${String(x._date || "").slice(0, 4)} · IMDb ${x._imdb.rating.toFixed(1)}${svc ? " · " + svc : ""}</span></li>`;
    })
    .join("");
  suggestBox.hidden = false;
  $("searchInput").setAttribute("aria-expanded", "true");
});
// pointerdown fires before the input loses focus, so the tap is not lost.
suggestBox.addEventListener("pointerdown", (e) => {
  const li = e.target.closest("li[data-i]");
  if (!li) return;
  e.preventDefault();
  hideSuggestions();
  $("searchInput").blur();
  openDetails(suggestions[Number(li.dataset.i)]);
});
$("searchInput").addEventListener("blur", () => setTimeout(hideSuggestions, 150));
$("searchInput").addEventListener("keydown", (e) => {
  if (e.key === "Escape" || e.key === "Enter") hideSuggestions();
});

// Pull to refresh (home-screen web apps on iPhone have no browser reload gesture).
(function () {
  const ptr = $("ptr");
  let startY = null,
    pull = 0,
    busy = false;
  window.addEventListener(
    "touchstart",
    (e) => {
      if (busy || window.scrollY > 0 || document.querySelector("dialog[open]")) return (startY = null);
      startY = e.touches[0].clientY;
    },
    { passive: true },
  );
  window.addEventListener(
    "touchmove",
    (e) => {
      if (startY === null) return;
      pull = Math.max(0, Math.min(120, (e.touches[0].clientY - startY) * 0.5));
      ptr.style.height = `${pull}px`;
      ptr.classList.toggle("ready", pull > 70);
      $("ptrText").textContent = pull > 70 ? "Άφησε για ανανέωση" : "Τράβηξε για ανανέωση";
    },
    { passive: true },
  );
  window.addEventListener("touchend", async () => {
    if (startY === null) return;
    startY = null;
    if (pull <= 70) {
      ptr.style.height = "0px";
      return;
    }
    busy = true;
    ptr.classList.add("loading");
    $("ptrText").textContent = "Ανανέωση…";
    try {
      await reloadImdbData();
      genreOptions({ keep: true });
      renderRails();
      await loadDiscover();
      checkWatchlistArrivals();
      if (syncConfigured()) await syncNow();
    } finally {
      busy = false;
      pull = 0;
      ptr.classList.remove("loading", "ready");
      ptr.style.height = "0px";
    }
  });
})();

// Start-up runs last, after every function and listener above is defined.
async function start() {
  initRouter();
  const linkedTitle = titleFromUrl();
  const linkedTool = toolFromUrl();
  applyUrlToFilters();
  renderSkeleton();
  await loadImdbData();
  genreOptions({ keep: true }); // list only the categories that today's data has
  renderRails();
  if (hasTmdbAccess() || hasImdbData()) loadDiscover();
  else {
    $("notice").hidden = false;
    $("results").innerHTML = "";
  }
  checkWatchlistArrivals();
  if (linkedTitle) openTitleByKey(linkedTitle).catch(() => {});
  const entry = TOOLS.find((x) => x[2] === linkedTool);
  if (entry) entry[1]();
  startSync();
}
start();
