import { $, IMG_BASE, IMG_FULL, escapeHtml, genreNames, normalize, state } from "./core.js";
import { loadPersonWorks } from "./discovery.js";
import { datasetItem, originalTitleOf } from "./imdbData.js";
import { PRIOR_VOTES, enrichImdb, fetchCanonicalImdbId, finalCombinedScore, isEligible, primaryRating, reliabilityScore, smoothedRankingScore } from "./ratings.js";
import { ratingClass } from "./render.js";
import { pushTitle } from "./router.js";
import { SERVICES, serviceNames } from "./services.js";
import { api, apiWithRetry, hasTmdbAccess } from "./tmdb.js";
import { persistWatchlist, toggleWatch } from "./watchlist.js";

let currentDetail = null;
export function currentDetailItem() {
  return currentDetail;
}
// Resolves a title from a shared link: current results → IMDb dataset → TMDB.
export async function openTitleByKey(key) {
  const k = `${key.media_type}:${key.id}`;
  let x = state.items.find((y) => `${y.media_type}:${y.id}` === k) || state.watchlist.find((y) => `${y.media_type}:${y.id}` === k) || datasetItem(key);
  if (!x) {
    const d = await apiWithRetry(`/${key.media_type}/${key.id}`, { language: "el-GR" });
    x = normalize({ ...d, genre_ids: (d.genres || []).map((g) => g.id) }, key.media_type);
    enrichImdb([x]);
  }
  enrichImdb([x]); // a saved copy may hold an old (or no) rating: use today's IMDb data
  openDetails(x, { fromRouter: true });
}
export function openDetails(x, { fromRouter = false } = {}) {
  const dialog = $("detailsDialog");
  currentDetail = x;
  $("detailOriginal").textContent = originalTitleOf(x);
  if (!fromRouter) pushTitle(x);
  const kind = x.media_type === "movie" ? "Ταινία" : "Σειρά";
  $("detailTitle").textContent = x._title || "Λεπτομέρειες";
  const poster = $("detailPoster");
  poster.src = x.poster_path ? IMG_BASE + x.poster_path : "";
  poster.style.display = x.poster_path ? "block" : "none";
  poster.alt = x._title || "Αφίσα";
  const posterBtn = $("detailPosterBtn");
  posterBtn.disabled = !x.poster_path;
  posterBtn.style.display = x.poster_path ? "block" : "none";
  updateDetailWatchButton();
  $("detailGenres").textContent = genreNames(x, x.media_type).join(" · ") || "Είδος μη διαθέσιμο";
  const dp = primaryRating(x);
  $("detailRatings").innerHTML = dp.value
    ? `<div class="detail-rating ${ratingClass(dp.value)}"><strong>★ ${dp.value.toFixed(1)}<em>/10</em></strong><span>IMDb</span><small>${dp.votes.toLocaleString("el-GR")} ψήφοι</small></div>`
    : `<div class="detail-rating"><strong>—</strong><span>IMDb</span><small>Χωρίς βαθμολογία</small></div>`;
  setHero(x, x.backdrop_path);
  $("detailMeta").textContent = `${kind} · ${(x._date || "").slice(0, 4) || "Άγνωστο έτος"}`;
  $("detailOverview").textContent = x.overview || "Δεν υπάρχει διαθέσιμη περιγραφή στα ελληνικά.";
  $("detailTmdbBtn").href = `https://www.themoviedb.org/${x.media_type}/${x.id}`;
  const imdb = x._imdb?.imdbID;
  let imdbBtn = document.getElementById("detailImdbBtn");
  const imdbQuery = encodeURIComponent(`${x._title || ""} ${(x._date || "").slice(0, 4)}`.trim());
  if (imdbBtn) {
    imdbBtn.href = imdb ? `https://www.imdb.com/title/${encodeURIComponent(imdb)}/` : `https://www.imdb.com/find/?q=${imdbQuery}`;
    if (!imdb && hasTmdbAccess())
      fetchCanonicalImdbId(x).then((id) => {
        if (id && currentDetail === x) imdbBtn.href = `https://www.imdb.com/title/${id}/`;
      });
  }
  const raw = finalCombinedScore(x),
    adjusted = smoothedRankingScore(x),
    confidence = reliabilityScore(x);
  $("detailRankingInfo").innerHTML =
    `<strong>Βαθμολογία IMDb:</strong> ${raw.toFixed(1)}/10<br><strong>Βαθμολογία κατάταξης:</strong> ${adjusted.toFixed(2)}/10<br><strong>Αξιοπιστία δείγματος:</strong> ${confidence}/100<br><span>Η κατάταξη «τραβά» τίτλους με λίγες ψήφους προς το 7,0/10 (prior ${PRIOR_VOTES.toLocaleString("el-GR")} ψήφων IMDb).</span>`;
  $("detailExtra").innerHTML = "";
  $("detailCredits").innerHTML = "";
  $("detailSimilar").innerHTML = "";
  $("detailOpen").innerHTML = "";
  renderOpenButtons(x);
  loadDetailExtras(x);
  loadStreamingProviders(x);
  if (!dialog.open) dialog.showModal();
}

function isSaved(x) {
  return !!x && state.watchlist.some((y) => y.id === x.id && y.media_type === x.media_type);
}
export function updateDetailWatchButton() {
  const btn = document.getElementById("detailWatchBtn");
  if (!btn || !currentDetail) return;
  const saved = isSaved(currentDetail);
  btn.classList.toggle("saved", saved);
  btn.innerHTML = saved ? "<i>♥</i> <span>Στη Watchlist</span>" : "<i>♡</i> <span>Watchlist</span>";
  btn.setAttribute("aria-pressed", String(saved));
}
// Big picture at the top of the details: the backdrop, or the poster blurred when there is none.
function setHero(x, backdrop) {
  const hero = $("detailHero");
  const src = backdrop ? IMG_BASE.replace("/w500", "/w780") + backdrop : x.poster_path ? IMG_BASE + x.poster_path : "";
  hero.style.backgroundImage = src ? `url("${src}")` : "";
  hero.classList.toggle("from-poster", !backdrop);
}
export function toggleDetailWatch() {
  if (!currentDetail) return;
  toggleWatch(currentDetail);
  updateDetailWatchButton();
}
// Full-size poster: shows the w500 copy at once, then swaps in the original-size file when it has loaded.
export function openPosterViewer() {
  const x = currentDetail;
  if (!x?.poster_path) return;
  const dlg = $("posterDialog"),
    img = $("posterFull"),
    note = $("posterNote");
  img.alt = x._title || "Αφίσα";
  img.src = IMG_BASE + x.poster_path;
  note.textContent = "Φόρτωση πλήρους μεγέθους…";
  note.hidden = false;
  const full = new Image();
  full.onload = () => {
    if (currentDetail === x && dlg.open) {
      img.src = full.src;
      note.hidden = true;
    }
  };
  full.onerror = () => {
    note.textContent = "Δεν υπάρχει μεγαλύτερη έκδοση — εμφανίζεται η διαθέσιμη.";
  };
  full.src = IMG_FULL + x.poster_path;
  if (!dlg.open) dlg.showModal();
}

// Runtime, trailer and an English overview when the Greek one is missing — one TMDB call (two if no Greek text).
// Director / creators and the main cast; each name opens that person's filmography (with the app's rules).
function renderCredits(x, d) {
  const box = $("detailCredits");
  const crew = d.credits?.crew || [];
  const makers =
    x.media_type === "tv" && d.created_by?.length ? d.created_by : crew.filter((c) => c.job === "Director").slice(0, 2);
  const cast = (d.credits?.cast || []).slice(0, 6);
  const btn = (p) => `<button type="button" class="person-link" data-person="${Number(p.id)}" data-name="${escapeHtml(p.name)}">${escapeHtml(p.name)}</button>`;
  const rows = [];
  if (makers.length) rows.push(`<p><span class="credit-label">${x.media_type === "tv" && d.created_by?.length ? "Δημιουργία" : "Σκηνοθεσία"}</span>${makers.map(btn).join(", ")}</p>`);
  if (cast.length) rows.push(`<p><span class="credit-label">Πρωταγωνιστούν</span>${cast.map(btn).join(", ")}</p>`);
  box.innerHTML = rows.join("");
  box.querySelectorAll(".person-link").forEach(
    (b) =>
      (b.onclick = () => {
        $("detailsDialog").close();
        loadPersonWorks({ id: Number(b.dataset.person), name: b.dataset.name });
        $("results").scrollIntoView({ behavior: "smooth" });
      }),
  );
}
// "Similar": TMDB recommendations + similar titles, kept only if they meet the rules, ranked by IMDb.
function renderSimilar(x, d) {
  const box = $("detailSimilar");
  const seen = new Set([`${x.media_type}:${x.id}`]);
  const pool = [...(d.recommendations?.results || []), ...(d.similar?.results || [])]
    .map((r) => normalize(r, r.media_type || x.media_type))
    .filter((r) => {
      const k = `${r.media_type}:${r.id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  enrichImdb(pool);
  const list = pool
    .filter(isEligible)
    .sort((a, b) => smoothedRankingScore(b) - smoothedRankingScore(a))
    .slice(0, 12);
  if (!list.length) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = `<p class="credit-label">Παρόμοια (κατά IMDb)</p><div class="similar-row">${list
    .map(
      (s, i) => `<button type="button" class="similar-item" data-i="${i}">
        ${s.poster_path ? `<img src="${IMG_BASE}${escapeHtml(s.poster_path)}" alt="" loading="lazy">` : '<span class="similar-noposter"></span>'}
        <span class="similar-title">${escapeHtml(s._title)}</span>
        <span class="similar-score">IMDb ${primaryRating(s).value.toFixed(1)}</span>
        ${serviceNames(s).length ? `<span class="similar-svc">${serviceNames(s).map((n) => n.name).join(" · ")}</span>` : ""}
      </button>`,
    )
    .join("")}</div>`;
  box.querySelectorAll(".similar-item").forEach((b) => (b.onclick = () => openDetails(list[Number(b.dataset.i)])));
}
// Open the title on the service: Netflix by search (its title ids are not public), Cinobo via the JustWatch page.
function renderOpenButtons(x) {
  const box = $("detailOpen");
  const names = serviceNames(x).map((s) => s.name);
  const q = encodeURIComponent(x._originalTitle || x._alt || x._title);
  const parts = [];
  if (names.includes("Netflix")) parts.push(`<a class="service-open svc-netflix" href="https://www.netflix.com/search?q=${q}" target="_blank" rel="noopener noreferrer">▶ Δες το στο Netflix</a>`);
  if (names.includes("Cinobo")) parts.push(`<a class="service-open svc-cinobo" href="https://www.themoviedb.org/${x.media_type}/${x.id}/watch?locale=CY" target="_blank" rel="noopener noreferrer">▶ Δες το στο Cinobo</a>`);
  box.innerHTML = parts.join("");
}

export async function loadDetailExtras(x) {
  const box = $("detailExtra");
  try {
    const d = await apiWithRetry(`/${x.media_type}/${x.id}`, {
      language: "el-GR",
      append_to_response: "videos,credits,recommendations,similar",
      include_video_language: "el,en,null",
    });
    const runtime = x.media_type === "movie" ? Number(d.runtime) || 0 : Number((d.episode_run_time || [])[0]) || Number(d.last_episode_to_air?.runtime) || 0;
    if (runtime) rememberRuntime(x, runtime);
    const videos = (d.videos?.results || []).filter((v) => v.site === "YouTube" && /^[\w-]{6,20}$/.test(v.key));
    const trailer = videos.find((v) => v.type === "Trailer" && v.official) || videos.find((v) => v.type === "Trailer") || videos[0];
    const parts = [];
    if (runtime) parts.push(`<span class="streaming-chip">◷ ${runtime} λεπτά${x.media_type === "tv" ? " / επεισόδιο" : ""}</span>`);
    if (x.media_type === "tv" && d.number_of_seasons) parts.push(`<span class="streaming-chip">${d.number_of_seasons} σεζόν · ${d.number_of_episodes || "?"} επεισόδια</span>`);
    if (trailer) parts.unshift(`<a class="trailer-button" href="https://www.youtube.com/watch?v=${trailer.key}" target="_blank" rel="noopener noreferrer">▶ Trailer</a>`);
    box.innerHTML = parts.join(" ");
    if (currentDetail === x) {
      if (!x.backdrop_path && d.backdrop_path) setHero(x, d.backdrop_path);
      x._originalTitle = d.original_title || d.original_name || "";
      renderCredits(x, d);
      renderSimilar(x, d);
      renderOpenButtons(x);
    }
    if (!x.overview && !d.overview) {
      const en = await apiWithRetry(`/${x.media_type}/${x.id}`, { language: "en-US" });
      if (en.overview && $("detailTitle").textContent === (x._title || "Λεπτομέρειες")) {
        $("detailOverview").textContent = en.overview;
        $("detailOverview").insertAdjacentHTML("beforeend", ' <em class="inline-note">(αγγλική περιγραφή)</em>');
      }
    } else if (!x.overview && d.overview) $("detailOverview").textContent = d.overview;
  } catch (e) {
    box.innerHTML = "";
  }
}

export function rememberRuntime(x, runtime) {
  x._runtime = runtime;
  const saved = state.watchlist.find((y) => y.id === x.id && y.media_type === x.media_type);
  if (saved && saved._runtime !== runtime) {
    saved._runtime = runtime;
    persistWatchlist();
  }
}

// Only Netflix and Cinobo matter: live check from TMDB (JustWatch), falling back to the daily data.
export async function loadStreamingProviders(x) {
  const box = $("detailStreaming");
  const show = (names, link) => {
    box.innerHTML =
      "<strong>Netflix / Cinobo στην Κύπρο</strong>" +
      (names.length
        ? `<div class="streaming-list">${names.map((n) => `<span class="service-chip svc-${n.toLowerCase()}">${n}</span>`).join("")}</div>`
        : "<br>Δεν είναι διαθέσιμο στο Netflix ή στο Cinobo.") +
      (link ? `<p><a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">Όλες οι επιλογές (JustWatch/TMDB) ↗</a></p>` : "") +
      '<p class="inline-note">Η διαθεσιμότητα αλλάζει συχνά· πηγή: JustWatch μέσω TMDB.</p>';
  };
  show(serviceNames(x).map((s) => s.name));
  if (!hasTmdbAccess()) return;
  try {
    const data = await api(`/${x.media_type}/${x.id}/watch/providers`);
    const cy = data.results?.CY;
    const offers = [...(cy?.flatrate || []), ...(cy?.free || []), ...(cy?.ads || [])].map((p) => p.provider_name || "");
    const names = SERVICES.map((s) => s.name).filter((n) => offers.some((o) => o.toLowerCase().startsWith(n.toLowerCase())));
    if (currentDetail === x) show(names, cy?.link);
  } catch (e) {}
}
