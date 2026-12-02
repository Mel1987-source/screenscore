// Watchlist alerts: when a saved title becomes available on Netflix or Cinobo, say so once, inside the app.
// Each saved title remembers which services it was last seen on (_seenBits); new bits trigger the alert.
import { $, escapeHtml, state } from "./core.js";
import { hasImdbData } from "./imdbData.js";
import { serviceBits, SERVICES } from "./services.js";
import { persistWatchlist } from "./watchlist.js";

export function pendingArrivals() {
  const out = [];
  for (const x of state.watchlist) {
    if (x._watchStatus === "watched") continue;
    const now = serviceBits(x);
    if (typeof x._seenBits !== "number") continue; // first time: baseline is set silently in checkWatchlistArrivals
    const fresh = now & ~x._seenBits;
    if (fresh) out.push({ x, services: SERVICES.filter((s) => fresh & s.bit).map((s) => s.name) });
  }
  return out;
}

export function checkWatchlistArrivals() {
  if (!hasImdbData()) return;
  let changed = false;
  for (const x of state.watchlist) {
    const now = serviceBits(x);
    if (typeof x._seenBits !== "number") {
      x._seenBits = now;
      changed = true;
    } else if (x._seenBits & ~now) {
      // Left a service: forget it, so a later return is reported again.
      x._seenBits &= now;
      changed = true;
    }
  }
  if (changed) persistWatchlist({ silent: true });
  renderArrivalBanner();
}

function acknowledge() {
  for (const x of state.watchlist) x._seenBits = serviceBits(x);
  persistWatchlist({ silent: true });
  renderArrivalBanner();
}

export function renderArrivalBanner() {
  const box = $("arrivalBanner");
  if (!box) return;
  const list = pendingArrivals();
  try {
    if (navigator.setAppBadge) list.length ? navigator.setAppBadge(list.length) : navigator.clearAppBadge();
  } catch (e) {}
  if (!list.length) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }
  box.hidden = false;
  box.innerHTML = `<strong>Ήρθαν από τη Watchlist σου</strong><ul>${list
    .slice(0, 6)
    .map(({ x, services }) => `<li>${escapeHtml(x._title)} → <span class="service-chip svc-${services[0].toLowerCase()}">${services.join(" & ")}</span></li>`)
    .join("")}</ul>${list.length > 6 ? `<p>και ${list.length - 6} ακόμα…</p>` : ""}
    <div class="tool-actions"><button class="primary-button" id="arrivalShow">Δες τη Watchlist</button><button class="secondary-button" id="arrivalOk">Εντάξει</button></div>`;
  $("arrivalOk").onclick = acknowledge;
  $("arrivalShow").onclick = () => {
    document.querySelector('.nav-item[data-view="watchlist"]')?.click();
    acknowledge();
  };
}
