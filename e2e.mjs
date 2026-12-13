// End-to-end test: builds a small IMDb dataset with the real build script against a mock IMDb/TMDB
// server, serves the app with it, and checks every main feature in a real browser (Playwright).
// Run: npm test   (first time: npx playwright install chromium)
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const repo = path.dirname(fileURLToPath(import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "screenscore-"));
// Copy the app (everything except tests, build script and Worker) into a temporary site.
for (const f of fs.readdirSync(repo)) if (/\.(html|css|js|png|webmanifest)$/.test(f) && f !== "worker-api.js") fs.copyFileSync(path.join(repo, f), path.join(root, f));
let failures = 0;

// --- 1. Mock IMDb files + TMDB /find, then run the real build script ---
let ratings = "tconst\taverageRating\tnumVotes\n",
  basics = "tconst\ttitleType\tprimaryTitle\toriginalTitle\tisAdult\tstartYear\tendYear\truntimeMinutes\tgenres\n";
const types = ["movie", "tvSeries", "tvEpisode", "short", "tvMiniSeries", "movie"];
for (let i = 1; i <= 3000; i++) {
  const id = "tt" + String(i).padStart(7, "0");
  ratings += `${id}\t${(5 + (i % 50) / 10).toFixed(1)}\t${i * 37}\n`;
  basics += `${id}\t${types[i % 6]}\t${i === 2994 ? "Parasite" : `Title ${i}`}\t${i === 2994 ? "기생충" : i % 4 === 0 ? `Originál ${i}` : `Title ${i}`}\t${i % 97 === 0 ? 1 : 0}\t${1960 + (i % 64)}\t\\N\t${i % 5 === 0 ? "\\N" : 80 + (i % 60)}\tDrama\n`;
}
// Two films with only 300 votes: 9996 is on Cinobo (allowed, floor 200), 9997 is not (excluded, floor 500).
for (const id of ["tt0009996", "tt0009997"]) {
  ratings += `${id}\t7.5\t300\n`;
  basics += `${id}\tmovie\tLow ${id}\tLow\t0\t2015\t\\N\t95\tDrama\n`;
}
// ---- Awards mock data ----
const { AWARDS } = await import("./build-awards.mjs");
const ttOf = (n) => `tt${String(n).padStart(7, "0")}`;
const wikiQid = (t) => (AWARDS.findIndex((a) => a.page === t) >= 0 ? `Q${9000 + AWARDS.findIndex((a) => a.page === t)}` : /^Film \d+$/.test(t) ? `Q${800000 + Number(t.slice(5))}` : undefined);
// Italy: 50 submissions 1956–2005, films n = 1200 + 6k (some are not in the app's data), plus one without an article.
const italyResult = (k) => (k % 10 === 0 ? "Won Academy Award" : k % 4 === 1 ? "Nominated" : k % 7 === 2 ? "Made shortlist" : "Not nominated");
function italyTableHtml() {
  let rows = "<tr><th>Year (Ceremony)</th><th>Film title used in nomination</th><th>Original title</th><th>Director(s)</th><th>Result</th></tr>";
  for (let k = 0; k < 50; k++) rows += `<tr><td><a href="/wiki/Ceremony_${k}">${1956 + k}</a> (${29 + k}th)</td><td><i><a href="/wiki/Film_${1200 + 6 * k}">Film ${1200 + 6 * k}</a></i></td><td>Orig</td><td>Director</td><td>${italyResult(k)}<sup>[1]</sup></td></tr>`;
  rows += `<tr><td>2006 (79th)</td><td><i>Lost Film</i></td><td>—</td><td>Nobody</td><td>Not nominated</td></tr>`;
  return `<p>Intro</p><table class="wikitable sortable">${rows}</table><table class="wikitable"><tr><th>Shortlist</th></tr></table>`;
}
// Wikidata: each award has 40 entries (every third one a winner), years 1960–1999; 1284 won Best Picture in 2020.
function sparqlMock(q) {
  const b = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { value: String(v) }]));
  if (q.includes("P166")) {
    const out = [];
    AWARDS.forEach((_, i) => {
      for (let k = 0; k < 40; k++) {
        const first = i === 0 && k === 0;
        const n = first ? 1284 : 14 + ((i * 131 + k * 37) % 2980);
        out.push(b({ imdb: ttOf(n), award: `http://www.wikidata.org/entity/Q${9000 + i}`, won: first || k % 3 === 0 ? 1 : 0, date: `${first ? 2020 : 1960 + k}-03-01T00:00:00Z` }));
      }
    });
    return out;
  }
  return [...q.matchAll(/wd:Q8(\d{5})/g)].map((m) => b({ item: `http://www.wikidata.org/entity/Q8${m[1]}`, imdb: ttOf(Number(m[1])) }));
}
const gz = { "/title.ratings.tsv.gz": zlib.gzipSync(ratings), "/title.basics.tsv.gz": zlib.gzipSync(basics) };
const dataSrv = http
  .createServer((q, s) => {
    const u = new URL(q.url, "http://x");
    if (gz[u.pathname]) return s.end(gz[u.pathname]);
    const json = (o) => s.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(o));
    // ---- Awards mocks (Wikipedia API + Wikidata SPARQL) ----
    if (u.pathname === "/w/api.php") {
      if (u.searchParams.get("action") === "parse") return json({ parse: { text: italyTableHtml() } });
      const titles = (u.searchParams.get("titles") || "").split("|");
      return json({ query: { pages: titles.map((t) => ({ title: t, pageprops: { wikibase_item: wikiQid(t) } })) } });
    }
    if (u.pathname === "/sparql") return json({ results: { bindings: sparqlMock(u.searchParams.get("query") || "") } });
    if (/^\/3\/watch\/providers\/(movie|tv)$/.test(u.pathname))
      return json({ results: [{ provider_id: 8, provider_name: "Netflix" }, { provider_id: 1796, provider_name: "Netflix basic with Ads" }, { provider_id: 555, provider_name: "Cinobo" }, { provider_id: 9, provider_name: "Amazon Prime Video" }] });
    if (u.pathname === "/3/search/keyword") {
      const q = u.searchParams.get("query");
      return json({ results: q === "plot twist" ? [{ id: 901, name: "plot twist" }, { id: 902, name: "oliver twist" }] : q === "twist ending" ? [{ id: 903, name: "twist ending" }] : q === "time travel" ? [{ id: 904, name: "time travel" }, { id: 905, name: "time travel romance" }] : [] });
    }
    const dm = u.pathname.match(/^\/3\/discover\/(movie|tv)$/);
    if (dm && u.searchParams.has("with_keywords")) {
      // Plot twist: ids divisible by 5 (only if the exact keyword ids were used)
      if (u.searchParams.get("with_keywords") === "904") return json({ page: 1, total_pages: 1, results: Array.from({ length: 3000 }, (_, i) => i + 1).filter((n) => n % 13 === 0).map((id) => ({ id })) });
      if (u.searchParams.get("with_keywords") !== "901|903") return json({ page: 1, total_pages: 1, results: [] });
      const ids = Array.from({ length: 3000 }, (_, i) => i + 1).filter((n) => n % 5 === 0);
      return json({ page: 1, total_pages: 1, results: ids.map((id) => ({ id })) });
    }
    if (dm) {
      // Netflix: ids divisible by 3 · Cinobo: ids divisible by 7 (2 pages each, to exercise paging)
      const prov = u.searchParams.get("with_watch_providers");
      const div = prov.includes("555") ? 7 : 3;
      let ids = [...Array.from({ length: 3000 }, (_, i) => i + 1), 9996, 9997].filter((n) => n % div === 0);
      if (round === 2 && div === 3) ids = [...ids.filter((n) => n % 9 !== 0), ...Array.from({ length: 3000 }, (_, i) => i + 1).filter((n) => n % 11 === 1 && n % 3 !== 0)];
      const page = +u.searchParams.get("page");
      return json({ page, total_pages: 2, results: ids.filter((_, i) => i % 2 === page - 1).map((id) => ({ id })) });
    }
    const ext = u.pathname.match(/^\/3\/(movie|tv)\/(\d+)\/external_ids$/);
    if (ext) return json({ imdb_id: "tt" + String(ext[2]).padStart(7, "0") });
    const m = u.pathname.match(/^\/3\/find\/tt(\d+)$/);
    if (!m) return s.writeHead(404).end();
    if (+m[1] >= 9996) return json({ movie_results: [{ id: +m[1], title: "Ταινία " + m[1], release_date: "2015-01-01", poster_path: "/p.jpg", genre_ids: [18], original_language: "el" }], tv_results: [] });
    const n = +m[1];
    // A few recent titles for the "last 365 days" filter: n % 83 → 30 days ago, n % 89 → 400 days ago.
    const daysAgo = (d) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
    const recent = n % 83 === 0 ? daysAgo(30) : n % 89 === 0 ? daysAgo(400) : "";
    const body = n % 11 === 0 ? { movie_results: [], tv_results: [] } : types[n % 6].startsWith("tv")
      ? { movie_results: [], tv_results: [{ id: n, name: "Σειρά " + n, first_air_date: recent || "2010-01-01", poster_path: "/p.jpg", genre_ids: [18], original_language: "en" }] }
      : { movie_results: [{ id: n, title: "Ταινία " + n, release_date: recent || "2001-02-03", poster_path: "/p.jpg", genre_ids: [18, 53], original_language: n % 71 === 0 ? "hi" : n % 73 === 0 ? "te" : "el" }], tv_results: [] };
    s.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
  })
  .listen(0);
const dataPort = dataSrv.address().port;
// Two daily runs: the first records a baseline, the second sees Netflix gain and lose titles.
let round = 1;
for (round of [1, 2])
  await new Promise((res, rej) => {
    const p = spawn(process.execPath, [path.join(repo, "build-imdb-data.mjs"), path.join(root, "data")], {
      env: { ...process.env, TMDB_TOKEN: "test", IMDB_BASE_URL: `http://localhost:${dataPort}`, TMDB_API_BASE: `http://localhost:${dataPort}/3`, WIKIPEDIA_API: `http://localhost:${dataPort}/w/api.php`, WIKIDATA_SPARQL: `http://localhost:${dataPort}/sparql` },
      stdio: "inherit",
    });
    p.on("exit", (code) => (code === 0 ? res() : rej(new Error("build script failed"))));
  });
dataSrv.close();

// --- 2. Serve the app ---
let serveData = true;
const srv = http.createServer((req, res) => { let p = decodeURIComponent(new URL(req.url, "http://x").pathname); if (p === "/") p = "/index.html";
  if (!serveData && p.startsWith("/data/")) return res.writeHead(404).end();
  const f = path.join(root, p); if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "Content-Type": { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" }[path.extname(f)] || "image/png" }); res.end(fs.readFileSync(f)); }).listen(8770);
const errors = [], calls = [];
const ok = (name, cond, extra = "") => {
  if (!cond) failures++;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${extra ? " · " + extra : ""}`);
};
function tmdb(u) {
  const p = u.pathname.replace(/^\/3/, "").replace(/^\/tmdb/, ""); const q = u.searchParams; calls.push(p + "?" + q);
  let m;
  if ((m = p.match(/^\/discover\/(movie|tv)$/)))
    return { page: 1, total_pages: 1, results: [{ id: m[1] === "movie" ? 2999 : 2998, title: "Platform Movie", name: "Platform Show", vote_average: 8, vote_count: 900, genre_ids: [18], release_date: "2015-01-01", first_air_date: "2015-01-01" }, { id: 777, title: "Obscure", name: "Obscure", vote_average: 9.9, vote_count: 60, genre_ids: [18], release_date: "2020-01-01", first_air_date: "2020-01-01" }] };
  if (p === "/search/multi" && q.get("query") === "cinobo")
    return { results: [9996, 9997].map((id) => ({ media_type: "movie", id, title: "Ταινία " + id, vote_average: 8, vote_count: 40, genre_ids: [18] })) };
  if (p === "/search/multi") return { results: [{ media_type: "movie", id: 2999, title: "Ταινία 2999", vote_average: 1, vote_count: 5, genre_ids: [18] }, { media_type: "movie", id: 4242, title: "Νέα ταινία", vote_average: 9, vote_count: 3, genre_ids: [18] }] };
  if ((m = p.match(/^\/find\/tt(\d+)$/))) return { movie_results: [{ id: 5000 + +m[1], title: "Βρέθηκε μέσω find", release_date: "1999-01-01", genre_ids: [18], vote_average: 7, vote_count: 100 }], tv_results: [] };
  if (p === "/search/movie") return { results: q.get("query") === "Unknown Film" ? [] : [{ id: 9000 + q.get("query").length, title: q.get("query"), release_date: `${q.get("year") || 2000}-01-01`, genre_ids: [35], vote_average: 7, vote_count: 50 }] };
  if (p.startsWith("/watch/providers/")) return { results: [{ provider_id: 8, provider_name: "Netflix", display_priorities: { CY: 1 } }, { provider_id: 337, provider_name: "Disney Plus", display_priorities: { CY: 2 } }] };
  if ((m = p.match(/^\/(movie|tv)\/(\d+)\/watch\/providers$/)))
    return { results: { CY: { flatrate: [{ provider_name: "Amazon Prime Video" }, ...(+m[2] % 7 === 0 ? [{ provider_name: "Cinobo" }] : []), ...(+m[2] % 3 === 0 ? [{ provider_name: "Netflix" }] : [])] } } };
  if ((m = p.match(/^\/(movie|tv)\/(\d+)$/)))
    return {
      id: +m[2], title: "Λεπτομέρεια", original_title: "Original " + m[2], overview: `Ελληνική περίληψη ${m[2]}`, runtime: 100, genres: [{ id: 18 }], videos: { results: [] },
      credits: { cast: [{ id: 50, name: "Actor A" }, { id: 51, name: "Actor B" }], crew: [{ id: 60, name: "Dir B", job: "Director" }, { id: 61, name: "Grip", job: "Grip" }] },
      recommendations: { results: [{ id: 2999, media_type: "movie", title: "Ταινία 2999", genre_ids: [18] }, { id: 777, media_type: "movie", title: "Obscure", genre_ids: [18] }] },
      similar: { results: [{ id: 2999, media_type: "movie", title: "Ταινία 2999", genre_ids: [18] }] },
    };
  if ((m = p.match(/^\/person\/(\d+)\/combined_credits$/))) return { cast: [{ id: 2999, media_type: "movie", title: "Ταινία 2999", genre_ids: [18] }], crew: [] };
  return { results: [] };
}
const kv = { doc: null };
async function setup(ctx, init) {
    await ctx.route("https://api.themoviedb.org/**", (r) => r.fulfill({ json: tmdb(new URL(r.request().url())) }));
  await ctx.route("https://proxy.example/**", async (r) => { const u = new URL(r.request().url());
    if (u.pathname === "/sync") { if (r.request().headers()["authorization"] !== "Bearer s3cret") return r.fulfill({ status: 401, json: {} });
      if (r.request().method() === "PUT") { kv.doc = r.request().postData(); return r.fulfill({ status: 204, body: "" }); }
      return r.fulfill({ status: 200, body: kv.doc || "{}", contentType: "application/json" }); }
    return r.fulfill({ json: tmdb(u) }); });
  await ctx.route("https://image.tmdb.org/**", (r) => r.fulfill({ status: 404 }));
  // v46: filters and tools are collapsed on the home page; the tests work with them expanded
  // (the toggles themselves are tested separately).
  await ctx.addInitScript(() => document.addEventListener("DOMContentLoaded", () => {
    if (window.__keepCollapsed) return;
    for (const [b, id] of [["filtersToggle", "filterBody"], ["toolsToggle", "toolsBody"]]) {
      const el = document.getElementById(id);
      if (el) { el.hidden = false; document.getElementById(b)?.setAttribute("aria-expanded", "true"); }
    }
  }));
  await ctx.addInitScript((init) => {
    try {
      if (!sessionStorage.getItem("i")) {
        for (const [k, v] of Object.entries(init)) localStorage.setItem(k, v);
        sessionStorage.setItem("i", 1);
      }
    } catch (e) {}
  }, init);
}
const status = (page) => page.textContent("#statusText");
const waitStatus = (page, re) =>
  page.waitForFunction((s) => new RegExp(s).test(document.getElementById("statusText").textContent), re.source, { timeout: 30000 }).catch(async (e) => {
    // Explain *why* the app did not get there: usually a missing or outdated file after an incomplete upload.
    const missing = [];
    for (const f of fs.readdirSync(repo).filter((f) => f.endsWith(".js") && !["sw.js", "worker-api.js"].includes(f))) {
      const src = fs.readFileSync(path.join(repo, f), "utf8");
      for (const m of src.matchAll(/from "\.\/([\w-]+\.js)"/g)) if (!fs.existsSync(path.join(repo, m[1]))) missing.push(`${f} → ${m[1]}`);
    }
    console.log("\n=== The app did not finish loading ===");
    console.log("Status line:", await page.textContent("#statusText").catch(() => "?"));
    console.log("Page errors:", errors.length ? errors.join(" | ") : "none");
    if (typeof consoleErrors !== "undefined" && consoleErrors.length) console.log("Console errors:", [...new Set(consoleErrors)].slice(0, 5).join(" | "));
    if (missing.length) console.log("MISSING FILES (upload them again):", [...new Set(missing)].join(", "));
    throw e;
  });
const browser = await chromium.launch();
const ctxA = await browser.newContext(); await setup(ctxA, { screenscore_tmdb_key: "abc" });
const page = await ctxA.newPage(); page.on("pageerror", (e) => errors.push(e.message));
const consoleErrors = [];
page.on("console", (m) => m.type() === "error" && consoleErrors.push(m.text()));
let t0 = Date.now();
await page.goto("http://localhost:8770/"); await waitStatus(page, /δεδομένα IMDb/);
ok("dataset main list", (await page.$$("#results .movie-card")).length === 100, `${Date.now() - t0} ms · ${await status(page)}`);
ok("no discover calls in dataset mode", !calls.some((c) => c.startsWith("/discover")));
const first = await page.$eval("#results .movie-card", (c) => c.querySelector(".rating-score").textContent + " | " + c.querySelector(".votes").textContent);
ok("IMDb rating on card", first.startsWith("IMDb"), first);
const allCards = await page.$$eval("#results .movie-card", (n) => n.map((c) => [parseFloat(c.querySelector(".rating-score").textContent.split("★")[1]), +c.querySelector(".votes").textContent.replace(/\D/g, "")]));
ok("every title ≥6.0 and ≥500 votes", allCards.every(([r, v]) => r >= 6 && v >= 500), `${allCards.length} titles`);
// v46 cards carry no synopsis (it is in the details), so no synopsis requests are made for the list.
await page.$eval("#resultsTitle", (h) => h.scrollIntoView({ block: "start" })); await page.waitForTimeout(600);
const lazyCalls = calls.filter((c) => /^\/(movie|tv)\/\d+\?/.test(c)).length;
ok("v46 cards: no synopsis requests for the list", lazyCalls === 0, `${lazyCalls} requests`);
ok("v46 cards: rating badge + heart on the poster", (await page.$$("#results .card-v2 .poster-rating:not([hidden])")).length === 100 && (await page.$$("#results .poster-heart")).length === 100);
ok("v46: no header logo / tagline", !(await page.$(".brand-mark")) && !/PERSONAL CINEMA GUIDE/i.test(await page.textContent("body")));
const railIds = await page.$$eval("#rails .rail", (n) => n.map((r) => r.dataset.rail));
ok("v46: home rails", railIds.length >= 2 && railIds.includes("year"), JSON.stringify(railIds));
await page.$eval("#rails .rail[data-rail='year'] .rail-item", (b) => b.click()); await page.waitForTimeout(300);
ok("v46: rail item opens details", await page.$eval("#detailsDialog", (d) => d.open));
await page.click("#closeDetails"); await page.waitForTimeout(300);
const wl0 = await page.evaluate(() => JSON.parse(localStorage.getItem("screenscore_watchlist") || "[]").length);
await page.$eval("#results .movie-card:nth-child(3) .poster-heart", (b) => b.click()); await page.waitForTimeout(200);
const wl1 = await page.evaluate(() => JSON.parse(localStorage.getItem("screenscore_watchlist") || "[]").length);
await page.$eval("#results .movie-card:nth-child(3) .poster-heart", (b) => b.click()); await page.waitForTimeout(200);
ok("v46: heart on poster adds/removes", wl1 === wl0 + 1 && (await page.evaluate(() => JSON.parse(localStorage.getItem("screenscore_watchlist") || "[]").length)) === wl0, `${wl0}→${wl1}`);
{
  const p2 = await ctxA.newPage(); await p2.addInitScript(() => (window.__keepCollapsed = true));
  await p2.goto("http://localhost:8770/?type=movie"); await waitStatus(p2, /δεδομένα IMDb/);
  const collapsed = (await p2.$eval("#filterBody", (e) => e.hidden)) && (await p2.$eval("#toolsBody", (e) => e.hidden));
  const summary = await p2.textContent("#filterSummary");
  await p2.click("#filtersToggle");
  ok("v46: filters & tools collapsed, summary shows active filter, toggle opens", collapsed && /Ταινίες/.test(summary) && !(await p2.$eval("#filterBody", (e) => e.hidden)), summary);
  await p2.close();
}
await page.selectOption("#typeFilter", "tv"); await waitStatus(page, /δεδομένα IMDb/);
ok("type filter (dataset)", await page.$$eval("#results .type-tag", (n) => n.every((x) => x.textContent === "Σειρά")));
ok("filters in URL", page.url().includes("type=tv"), page.url());
await page.selectOption("#minRatingFilter", "8.5"); await page.waitForTimeout(200);
const mins = await page.$$eval("#results .rating-score", (n) => n.map((x) => parseFloat(x.textContent.split("★")[1])));
ok("min rating (dataset)", mins.length > 0 && Math.min(...mins) >= 8.5, `${mins.length} titles`);
await page.selectOption("#minRatingFilter", "6"); await page.selectOption("#typeFilter", "all"); await page.waitForTimeout(200);
// Hidden gems from dataset
await page.click("#hiddenGemsBtn"); await page.selectOption("#hgLevel", "rare"); await page.click("#hgGo"); await waitStatus(page, /Hidden Gems · \d+ τίτλοι/);
const gems = await page.$$eval("#results .movie-card", (n) => n.map((c) => [+c.querySelector(".votes").textContent.replace(/\D/g, ""), !!c.querySelector(".svc-cinobo")]));
const gv = gems.map((g) => g[0]);
ok("gems via IMDb votes (≥500, or ≥200 on Cinobo)", gems.length > 0 && Math.max(...gv) <= 10000 && gems.every(([v, cin]) => v >= (cin ? 200 : 500)), `${gems.length} titles, ${Math.min(...gv)}–${Math.max(...gv)}`);
ok("tool in URL", page.url().includes("tool=gems"));
// Details deep link + back button
await page.click("#standardResultsBtn"); await waitStatus(page, /δεδομένα IMDb/);
await page.click("#results .movie-title");
ok("details opens & URL has title", (await page.$eval("#detailsDialog", (d) => d.open)) && /title=(movie|tv)-\d+/.test(page.url()), page.url());
await page.goBack(); await page.waitForTimeout(300);
ok("back button closes details", !(await page.$eval("#detailsDialog", (d) => d.open)) && !page.url().includes("title="), page.url());
await page.click("#results .movie-title"); await page.click("#closeDetails"); await page.waitForTimeout(300);
ok("close button cleans URL", !page.url().includes("title="), page.url());
// v40: tap poster / title → details; Watchlist button in details; full-size poster
await page.click("#results .movie-card .poster-wrap"); await page.waitForTimeout(200);
ok("tap on poster opens details", await page.$eval("#detailsDialog", (d) => d.open));
const wlBefore = await page.evaluate(() => JSON.parse(localStorage.getItem("screenscore_watchlist") || "[]").length);
await page.click("#detailWatchBtn");
const wlAfter = await page.evaluate(() => JSON.parse(localStorage.getItem("screenscore_watchlist") || "[]").length);
ok("Watchlist button in details adds", wlAfter === wlBefore + 1 && /Στη Watchlist/.test(await page.textContent("#detailWatchBtn")), `${wlBefore}→${wlAfter}`);
await page.click("#detailWatchBtn");
ok("Watchlist button in details removes", (await page.evaluate(() => JSON.parse(localStorage.getItem("screenscore_watchlist") || "[]").length)) === wlBefore && /♡ Watchlist/.test(await page.textContent("#detailWatchBtn")));
await page.click("#detailPosterBtn"); await page.waitForTimeout(200);
ok("tap on detail poster opens full size", (await page.$eval("#posterDialog", (d) => d.open)) && /\/t\/p\/(original|w500)\//.test(await page.getAttribute("#posterFull", "src")));
await page.click("#closePoster"); await page.waitForTimeout(150);
ok("poster viewer closes, details stay", !(await page.$eval("#posterDialog", (d) => d.open)) && (await page.$eval("#detailsDialog", (d) => d.open)));
await page.click("#closeDetails"); await page.waitForTimeout(300);
await page.click("#results .movie-card .movie-title"); await page.waitForTimeout(200);
ok("tap on title opens details", await page.$eval("#detailsDialog", (d) => d.open));
await page.click("#closeDetails"); await page.waitForTimeout(300);
await page.goto("http://localhost:8770/?title=movie-2999"); await page.waitForFunction(() => document.getElementById("detailsDialog").open, null, { timeout: 10000 });
ok("shared title link", (await page.textContent("#detailTitle")) === "Ταινία 2999");
await page.goto("http://localhost:8770/?type=tv&sort=votes&tool=gems"); await waitStatus(page, /δεδομένα IMDb/);
ok("filters + tool from link", (await page.$eval("#typeFilter", (s) => s.value)) === "tv" && (await page.$eval("#sortFilter", (s) => s.value)) === "votes" && /Hidden Gems/.test(await page.textContent("#toolPanel")));
// Import IMDb + Letterboxd
await page.goto("http://localhost:8770/"); await waitStatus(page, /δεδομένα IMDb/);
const imdbCsv = 'Const,Your Rating,Date Rated,Title,Original Title,URL,Title Type,IMDb Rating,Runtime (mins),Year,Genres,Num Votes,Release Date,Directors\ntt0002999,9,2024-03-01,"Movie, with comma",x,u,Movie,9.9,100,2001,Drama,1,2001-01-01,"A, B"\ntt0099999,7,2024-03-02,Not In Dataset,x,u,movie,7,100,1999,Drama,1,1999-01-01,x\ntt0000005,8,2024-03-03,An Episode,x,u,TV Episode,8,30,2010,Drama,1,2010-01-01,x\n';
fs.writeFileSync(path.join(root, "ratings.csv"), imdbCsv);
fs.writeFileSync(path.join(root, "lb-ratings.csv"), "Date,Name,Year,Letterboxd URI,Rating\n2024-01-01,Some Film,2011,https://boxd.it/x,4.5\n2024-01-02,Unknown Film,2012,https://boxd.it/y,2\n");
for (const [file, expect] of [[path.join(root, "ratings.csv"), /Νέοι: 2 · ενημερώθηκαν: 0 · δεν βρέθηκαν: 0/], [path.join(root, "lb-ratings.csv"), /Νέοι: 1 · ενημερώθηκαν: 0 · δεν βρέθηκαν: 1/]]) {
  await page.click("#importBtn"); await page.setInputFiles("#importFile", file); await page.click("#importGo");
  await page.waitForFunction(() => /Ολοκληρώθηκε/.test(document.getElementById("importPreview").textContent), null, { timeout: 10000 });
  const txt = await page.textContent("#importPreview"); ok(`import ${path.basename(file)}`, expect.test(txt), txt.slice(0, 80));
}
const wl = await page.evaluate(() => JSON.parse(localStorage.getItem("screenscore_watchlist")).map((x) => [x._title, x._watchStatus, x.personalRating, x.watchedDate]));
ok("imported data correct", wl.length === 3 && wl.some((x) => x[2] === 9 && x[1] === "watched" && x[3] === "2024-03-01") && wl.some((x) => x[0] === "Some Film" && x[2] === 9), JSON.stringify(wl));
// Plot twist category
await page.selectOption("#genreFilter", "twist"); await waitStatus(page, /δεδομένα IMDb/);
const twistIds = await page.$$eval("#results .details-link", (n) => n.map((a) => +a.href.match(/\/(\d+)$/)[1]));
ok("plot twist category (exact keywords only)", twistIds.length > 0 && twistIds.every((id) => id % 5 === 0), `${twistIds.length} titles`);
ok("plot twist in URL", page.url().includes("genre=twist"));
// New theme categories (v42)
await page.selectOption("#genreFilter", "tag:8"); await waitStatus(page, /δεδομένα IMDb|δεν έχει ακόμα/);
const ttIds = await page.$$eval("#results .details-link", (n) => n.map((a) => +a.href.match(/\/(\d+)$/)[1]));
ok("theme: time travel (exact keyword only)", ttIds.length > 0 && ttIds.every((id) => id % 13 === 0), `${ttIds.length} titles`);
ok("theme in URL", page.url().includes("genre=tag%3A8") || page.url().includes("genre=tag:8"), page.url());
ok("themes grouped in the menu", (await page.$$eval("#genreFilter optgroup", (g) => g.map((x) => x.label))).join() === "Είδη,Θεματικές");
const themeOpts = await page.$$eval("#genreFilter optgroup[label='Θεματικές'] option", (o) => o.map((x) => x.value));
ok("only categories that today's data has are listed", themeOpts.includes("twist") && themeOpts.includes("tag:8") && !themeOpts.includes("tag:8192"), JSON.stringify(themeOpts));
await page.selectOption("#genreFilter", "all"); await waitStatus(page, /δεδομένα IMDb/);
// Last 365 days
await page.selectOption("#periodFilter", "365"); await waitStatus(page, /δεδομένα IMDb/);
const yearIds = await page.$$eval("#results .details-link", (n) => n.map((a) => +a.href.match(/\/(\d+)$/)[1]));
ok("period: last 365 days only", yearIds.length > 0 && yearIds.every((id) => id % 83 === 0), JSON.stringify(yearIds));
ok("period 365 in URL + title", page.url().includes("period=365") && /365 ημέρες/.test(await page.textContent("#resultsTitle")));
await page.selectOption("#periodFilter", "all"); await page.selectOption("#sortFilter", "votes"); await waitStatus(page, /δεδομένα IMDb/);
await page.click("#lastYearBtn"); await waitStatus(page, /δεδομένα IMDb/);
const lyIds = await page.$$eval("#results .details-link", (n) => n.map((a) => +a.href.match(/\/(\d+)$/)[1]));
ok("tool: best of the last 365 days", (await page.$eval("#periodFilter", (s) => s.value)) === "365" && (await page.$eval("#sortFilter", (s) => s.value)) === "score" && lyIds.length > 0 && lyIds.every((id) => id % 83 === 0), JSON.stringify(lyIds));
await page.selectOption("#periodFilter", "all"); await waitStatus(page, /δεδομένα IMDb/);
// Awards & festivals (Wikidata) and Italy's Oscar submissions (Wikipedia) — v45
const cardInfo = () => page.$$eval("#results .movie-card", (n) => n.map((c) => ({ id: +c.querySelector(".details-link").href.match(/\/(\d+)$/)[1], award: c.querySelector(".award-line")?.textContent || "", out: /Εκτός ορίου|Χωρίς βαθμολογία/.test(c.querySelector(".rating-label").textContent) })));
await page.click("#awardsBtn"); await page.waitForSelector("#awardCat");
ok("awards menu grouped", (await page.$$eval("#awardCat optgroup", (g) => g.map((x) => x.label))).join() === "Oscar,Φεστιβάλ,Άλλα βραβεία ταινιών,Σειρές");
await page.selectOption("#awardCat", "0"); await page.click("#awardGo"); await waitStatus(page, /Oscar Καλύτερης Ταινίας/);
let aw = await cardInfo();
ok("Oscar Best Picture winners (real list)", aw.length > 5 && aw[0].id === 1284 && /Νικητής .*2020/.test(aw[0].award) && aw.every((c) => /🏆 Νικητής/.test(c.award)), `${aw.length} · ${aw[0]?.id} ${aw[0]?.award}`);
await page.selectOption("#awardWon", "all"); await page.selectOption("#awardFrom", "1970"); await page.selectOption("#awardTo", "1975"); await page.click("#awardGo"); await waitStatus(page, /1970–1975/);
aw = await cardInfo();
const awYears = aw.map((c) => +c.award.match(/(\d{4})$/)[1]);
const awAll = await page.evaluate(async () => { const d = await (await fetch("data/imdb-titles.json")).json(); return d.awards.list.filter((x) => x[1] === 0 && x[2] >= 1970 && x[2] <= 1975).length; });
ok("awards: every listed title in range shown", aw.length === awAll, `${aw.length}/${awAll}`);
ok("awards: year range + nominees", aw.length > 0 && awYears.every((y) => y >= 1970 && y <= 1975) && aw.some((c) => /Υποψήφιο/.test(c.award)), JSON.stringify(awYears));
await page.click("#awardsBtn"); await page.waitForSelector("#awardCat");
await page.selectOption("#awardWon", "all"); await page.click("#awardGo"); await waitStatus(page, /νικητές & υποψήφιοι/);
const awFull = await cardInfo();
const awFullN = await page.evaluate(async () => { const d = await (await fetch("data/imdb-titles.json")).json(); return d.awards.list.filter((x) => x[1] === 0).length; });
ok("awards: no IMDb rule — low-rated nominees shown too", awFull.length === awFullN && awFull.some((c) => c.out), `${awFull.length}/${awFullN}, outside the rules: ${awFull.filter((c) => c.out).length}`);
await page.click("#italyOscarBtn"); await page.waitForSelector("#itResult");
await page.click("#itGo"); await waitStatus(page, /Ιταλία/);
let it = await cardInfo();
const itStatus = await status(page);
ok("Italy: all submissions", it.length > 10 && it.every((c) => /Υποβολή Ιταλίας \d{4}/.test(c.award)) && / από 51 υποβολές/.test(itStatus) && (await page.$$("#itHidden li")).length === 51 - it.length, `${it.length} · ${itStatus}`);
ok("Italy: no IMDb rule (low-rated submissions shown)", it.length > 36 && it.some((c) => c.out), `${it.length} shown, ${it.filter((c) => c.out).length} outside the rules`);
ok("Italy: missing films listed honestly", /Lost Film/.test(await page.textContent("#itHidden")));
await page.selectOption("#itResult", "nominated"); await page.click("#itGo"); await waitStatus(page, /υποψήφιες & νικήτριες/);
it = await cardInfo();
ok("Italy: nominated & winners only", it.length > 0 && it.every((c) => /Κέρδισε|Υποψήφια/.test(c.award)), JSON.stringify(it.map((c) => c.award)));
await page.selectOption("#itResult", "all"); await page.selectOption("#itFrom", "1990"); await page.selectOption("#itTo", "1995"); await page.click("#itGo"); await waitStatus(page, /1990–1995/);
it = await cardInfo();
ok("Italy: year filter", it.length > 0 && it.every((c) => { const y = +c.award.match(/Ιταλίας (\d{4})/)[1]; return y >= 1990 && y <= 1995; }), JSON.stringify(it.map((c) => c.award)));
await page.click("#standardResultsBtn").catch(() => {}); await waitStatus(page, /δεδομένα IMDb/);
// No Indian-language titles (Bollywood etc.) anywhere
const indian = (ids) => ids.filter((id) => (id % 71 === 0 || id % 73 === 0) && [0, 5].includes(id % 6));
const allIds = [];
for (const sort of ["score", "votes", "newest"]) {
  await page.selectOption("#sortFilter", sort); await waitStatus(page, /δεδομένα IMDb/);
  allIds.push(...(await page.$$eval("#results .details-link", (n) => n.map((a) => +a.href.match(/\/(\d+)$/)[1]))));
}
ok("no Hindi/Telugu titles in lists", allIds.length > 100 && indian(allIds).length === 0, JSON.stringify(indian(allIds)));
await page.fill("#searchInput", "Ταινία 1284"); await page.waitForTimeout(400);
const sugOk = /Ταινία 1284/.test(await page.textContent("#searchSuggest"));
await page.fill("#searchInput", "Ταινία 1278"); await page.waitForTimeout(400);
ok("no Hindi titles in search suggestions", sugOk && !/Ταινία 1278/.test(await page.textContent("#searchSuggest")));
await page.fill("#searchInput", ""); await page.selectOption("#sortFilter", "score"); await waitStatus(page, /δεδομένα IMDb/);
ok("Hindi not offered as a language", !(await page.$$eval("#languageFilter option", (o) => o.map((x) => x.value))).includes("hi"));
// Netflix / Cinobo
const chipsOk = await page.$$eval("#results .movie-card", (n) =>
  n.every((c) => {
    const id = +c.querySelector(".details-link").href.match(/\/(\d+)$/)?.[1];
    const chips = [...c.querySelectorAll(".service-chip")].map((x) => x.textContent);
    // Netflix catalogue after the test's second daily run: multiples of 3 except of 9, plus ids ≡1 (mod 11)
    const onNetflix = (id % 3 === 0 && id % 9 !== 0) || (id % 11 === 1 && id % 3 !== 0);
    return !id || (onNetflix === chips.includes("Netflix") && (id % 7 === 0) === chips.includes("Cinobo"));
  }),
);
ok("Netflix / Cinobo badges match the catalogue", chipsOk);
await page.selectOption("#serviceFilter", "2"); await waitStatus(page, /δεδομένα IMDb/);
const cinobo = await page.$$eval("#results .movie-card", (n) => n.map((c) => [...c.querySelectorAll(".service-chip")].map((x) => x.textContent)));
ok("filter: only Cinobo", cinobo.length > 0 && cinobo.every((c) => c.includes("Cinobo")), `${cinobo.length} titles`);
ok("service filter in URL", page.url().includes("service=2"));
await page.click("#results .movie-title"); await page.waitForTimeout(500);
const streamTxt = await page.textContent("#detailStreaming");
ok("details show only Netflix/Cinobo", /Cinobo/.test(streamTxt) && !/Amazon/.test(streamTxt), streamTxt.slice(0, 80));
await page.click("#closeDetails");
await page.selectOption("#serviceFilter", "0");
// Live list (country filter) is ranked only by IMDb
await page.selectOption("#countryFilter", "US"); await waitStatus(page, /Ολοκληρώθηκε.*IMDb ≥/);
const liveCards = await page.$$eval("#results .movie-card", (n) => n.map((c) => c.querySelector(".rating-score").textContent));
ok("live list ranked only by IMDb (unrated & TMDB 9.9 excluded)", liveCards.length === 2 && liveCards.every((t) => t.startsWith("IMDb")), JSON.stringify(liveCards));
await page.selectOption("#countryFilter", "all");
await page.fill("#searchInput", "ταινία"); await page.press("#searchInput", "Enter"); await waitStatus(page, /Αναζήτηση:/);
const searchCards = await page.$$eval("#results .movie-card", (n) => n.map((c) => c.querySelector(".rating-score").textContent));
ok("search shows only titles meeting the rules", searchCards.length === 1 && searchCards[0].startsWith("IMDb"), JSON.stringify(searchCards));
ok("no TMDB rating shown anywhere", !(await page.textContent("#results")).includes("TMDB ★"));
await page.fill("#searchInput", "cinobo"); await page.press("#searchInput", "Enter"); await waitStatus(page, /Αναζήτηση: \d+ τίτλοι για «cinobo»/);
const lowVotes = await page.$$eval("#results .movie-card", (n) => n.map((c) => c.querySelector(".movie-title").textContent + " | " + c.querySelector(".votes").textContent + " | " + [...c.querySelectorAll(".service-chip")].map((x) => x.textContent).join(",")));
ok("Cinobo title with 300 votes shown, non-Cinobo excluded", lowVotes.length === 1 && lowVotes[0].includes("9996") && lowVotes[0].includes("Cinobo"), JSON.stringify(lowVotes));
await page.fill("#searchInput", ""); await page.press("#searchInput", "Enter");
// Sync between two devices
await page.click("#navSettings"); await page.fill("#workerProxyUrl", "https://proxy.example"); await page.fill("#syncToken", "s3cret"); await page.click('#settingsForm button[type=submit]');
await page.waitForTimeout(800);
ok("device A pushed", kv.doc && JSON.parse(kv.doc).watchlist.length === 3);
const ctxB = await browser.newContext(); await setup(ctxB, { screenscore_proxy_url: "https://proxy.example", screenscore_sync_token: "s3cret" });
const pB = await ctxB.newPage(); pB.on("pageerror", (e) => errors.push("B " + e.message));
await pB.goto("http://localhost:8770/"); await pB.waitForFunction(() => /Συγχρονίστηκε/.test(document.getElementById("syncStatus")?.textContent || "") || JSON.parse(localStorage.getItem("screenscore_watchlist") || "[]").length === 3, null, { timeout: 10000 }).catch(() => {});
ok("device B received watchlist", (await pB.evaluate(() => JSON.parse(localStorage.getItem("screenscore_watchlist") || "[]").length)) === 3);
await pB.click("#watchlist .save-button"); await pB.waitForTimeout(2600); // remove one title on B (debounced push)
await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))); await page.waitForTimeout(800);
ok("deletion synced back to A", (await page.evaluate(() => JSON.parse(localStorage.getItem("screenscore_watchlist")).length)) === 2);
// Accessibility smoke checks
const a11y = await page.evaluate(() => ({ unlabeled: [...document.querySelectorAll("button")].filter((b) => !b.textContent.trim() && !b.getAttribute("aria-label")).length, live: document.getElementById("statusText").getAttribute("aria-live") }));
ok("all buttons have a name", a11y.unlabeled === 0, JSON.stringify(a11y));
// ===== v37 features =====
// New on Netflix: day-2 additions are ids %11==1 (not %3); departures are ids %9==0
await page.click("#newOnBtn"); await waitStatus(page, /Νέα · /);
const newIds = await page.$$eval("#results .details-link", (n) => n.map((a) => +a.href.match(/\/(\d+)$/)[1]));
ok("New on Netflix & Cinobo: only titles that arrived", newIds.length > 0 && newIds.every((id) => id % 11 === 1 && id % 3 !== 0), `${newIds.length} titles`);
ok("'New on Netflix' badge on cards", (await page.$$eval("#results .new-chip", (n) => n.map((x) => x.textContent))).every((t) => t.startsWith("Νέο στο Netflix")) && (await page.$$("#results .new-chip")).length > 0);
await page.selectOption("#nsWhat", "gone"); await page.click("#nsGo"); await waitStatus(page, /Έφυγαν · /);
const goneIds = await page.$$eval("#results .details-link", (n) => n.map((a) => +a.href.match(/\/(\d+)$/)[1]));
ok("Gone from Netflix", goneIds.length > 0 && goneIds.every((id) => id % 9 === 0), `${goneIds.length} titles`);
// Watchlist alert: a saved title that is now on Netflix but was last seen nowhere
await page.evaluate(() => localStorage.setItem("screenscore_watchlist", JSON.stringify([{ id: 2994, media_type: "movie", _title: "Αποθηκευμένη", genre_ids: [18], _watchStatus: "want", _seenBits: 0 }])));
await page.goto("http://localhost:8770/"); await waitStatus(page, /δεδομένα IMDb/);
const banner = await page.textContent("#arrivalBanner");
ok("Watchlist alert: arrived on Netflix", (await page.isVisible("#arrivalBanner")) && /Αποθηκευμένη/.test(banner) && /Netflix/.test(banner), banner.replace(/\s+/g, " ").slice(0, 80));
await page.click("#arrivalOk");
ok("alert dismissed and remembered", !(await page.isVisible("#arrivalBanner")) && (await page.evaluate(() => JSON.parse(localStorage.getItem("screenscore_watchlist"))[0]._seenBits)) === 1);
// Richer details
await page.goto("http://localhost:8770/?title=movie-2994"); await page.waitForFunction(() => document.getElementById("detailsDialog").open);
await page.waitForFunction(() => /Dir B/.test(document.getElementById("detailCredits").textContent), null, { timeout: 8000 }).catch(() => {});
ok("details: director and cast", /Σκηνοθεσία.*Dir B/.test(await page.textContent("#detailCredits")) && /Actor A/.test(await page.textContent("#detailCredits")) && !/Grip/.test(await page.textContent("#detailCredits")));
const sim = await page.$$eval("#detailSimilar .similar-item .similar-title", (n) => n.map((x) => x.textContent));
ok("details: similar only within the rules (IMDb-ranked)", sim.length === 1 && sim[0] === "Ταινία 2999", JSON.stringify(sim));
const openHref = await page.getAttribute("#detailOpen .svc-netflix", "href").catch(() => null);
ok("details: open on Netflix", !!openHref && openHref.includes("netflix.com/search?q=Original%202994"), openHref);
await page.click("#detailCredits .person-link"); await waitStatus(page, /Έργα: Dir B/);
ok("tap on a name opens the filmography", (await page.textContent("#resultsTitle")) === "Έργα: Dir B");
// Instant search suggestions
await page.goto("http://localhost:8770/"); await waitStatus(page, /δεδομένα IMDb/);
await page.fill("#searchInput", "ταινια 29"); await page.dispatchEvent("#searchInput", "input");
const sugg = await page.$$eval("#searchSuggest li strong", (n) => n.map((x) => x.textContent));
ok("search suggestions (accents ignored)", sugg.length > 0 && sugg.every((t) => t.startsWith("Ταινία 29")), JSON.stringify(sugg.slice(0, 3)));
await page.dispatchEvent("#searchSuggest li[data-i='0']", "pointerdown");
ok("tap on a suggestion opens the title", await page.$eval("#detailsDialog", (d) => d.open));
await page.click("#closeDetails"); await page.fill("#searchInput", "");
// Original titles under the Greek ones
await page.waitForTimeout(500); // let the "back" navigation from closing the details finish first
await page.goto("http://localhost:8770/"); await waitStatus(page, /δεδομένα IMDb/);
const origs = await page.$$eval("#results .movie-card", (n) => n.slice(0, 5).map((c) => [c.querySelector(".movie-title").textContent, c.querySelector(".original-title")?.textContent || ""]));
ok("original title under the Greek title", origs.every(([t, o]) => o && o.endsWith(t.split(" ")[1])), JSON.stringify(origs.slice(0, 2)));
await page.fill("#searchInput", "title 2988"); await page.dispatchEvent("#searchInput", "input");
const s2988 = await page.$$eval("#searchSuggest li", (n) => n.map((x) => x.textContent));
ok("search by the English title, shows the original", s2988.length >= 1 && s2988[0].includes("Ταινία 2988") && s2988[0].includes("Originál 2988"), JSON.stringify(s2988[0]));
await page.dispatchEvent("#searchSuggest li[data-i='0']", "pointerdown");
ok("details show the original title", (await page.textContent("#detailOriginal")) === "Originál 2988");
await page.click("#closeDetails"); await page.waitForTimeout(400);
await page.fill("#searchInput", "parasite"); await page.dispatchEvent("#searchInput", "input");
const kor = await page.$eval("#searchSuggest li em", (e) => e.textContent).catch(() => "");
ok("Korean title: English first, then Korean", kor === "Parasite · 기생충", kor);
await page.dispatchEvent("#searchSuggest li[data-i='0']", "pointerdown");
ok("details: English · Korean", (await page.textContent("#detailOriginal")) === "Parasite · 기생충");
await page.click("#closeDetails"); await page.fill("#searchInput", "");
// Theme
await page.click("#navSettings"); await page.click('input[name=theme][value=light]', { force: true });
const bg = await page.evaluate(() => getComputedStyle(document.querySelector(".movie-card")).backgroundColor);
ok("light theme", (await page.evaluate(() => document.documentElement.dataset.look)) === "light" && bg === "rgb(255, 255, 255)", bg);
await page.click('input[name=theme][value=dark]', { force: true }); await page.keyboard.press("Escape");
// Pull to refresh
const before = await page.evaluate(() => performance.getEntriesByType("resource").filter((r) => r.name.includes("imdb-titles.json")).length);
await page.evaluate(async () => {
  window.scrollTo(0, 0);
  const t = (y) => new Touch({ identifier: 1, target: document.body, clientX: 100, clientY: y });
  window.dispatchEvent(new TouchEvent("touchstart", { touches: [t(100)] }));
  window.dispatchEvent(new TouchEvent("touchmove", { touches: [t(400)] }));
  window.dispatchEvent(new TouchEvent("touchend", { touches: [] }));
});
await page.waitForTimeout(1200);
const after = await page.evaluate(() => performance.getEntriesByType("resource").filter((r) => r.name.includes("imdb-titles.json")).length);
ok("pull to refresh reloads the IMDb data", after > before, `${before} → ${after}`);

// Without the dataset the app falls back to live TMDB lists
serveData = false;
const ctxC = await browser.newContext();
await setup(ctxC, { screenscore_tmdb_key: "abc" });
const pC = await ctxC.newPage();
pC.on("pageerror", (e) => errors.push("C " + e.message));
await pC.goto("http://localhost:8770/");
await waitStatus(pC, /Χωρίς δεδομένα IMDb/);
ok("without dataset: clear message, no ratings", /Λείπουν τα ημερήσια δεδομένα IMDb/.test(await pC.textContent("#results")));

ok("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
srv.close();
fs.rmSync(root, { recursive: true, force: true });
console.log(failures ? `\n${failures} test(s) failed` : "\nAll tests passed");
process.exit(failures ? 1 : 0);
