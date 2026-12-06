// Entry point: load the data once, then start every view.
import { loadData } from "./data.js";
import { state, events, removeCanton, clearSelection, colorOf, toggleCanton, isSelected, MAX_SELECTED, BASE_PERIOD, RECENT_PERIOD } from "./state.js";
import { initMap } from "./views/map.js";
import { initTimeline } from "./views/timeline.js";
import { initSlope } from "./views/slope.js";
import { niceName, fmtRate } from "./tooltip.js";
import { nationalPeriodStats } from "./data.js";
import { ICONS } from "./icons.js";

const t0 = performance.now();

loadData()
  .then((data) => {
    // Map: fixed size normally (keeps its shape), screen size in full screen
    responsive("#map", (sel, d, w, h) => initMap(sel, d, h ? w : 0, h), data);
    responsive("#timeline", initTimeline, data);
    responsive("#slope", initSlope, data);
    initSelectionBar(data);
    initSearch(data);
    // Header context: same national rates as the slope chart, read from the data
    d3.select("#ctx-base").text(fmtRate(nationalPeriodStats(data, BASE_PERIOD).rate));
    d3.select("#ctx-recent").text(fmtRate(nationalPeriodStats(data, RECENT_PERIOD).rate));
    initFullscreen();
    d3.select("#loading").remove();
    console.info(`[perf] first render ${(performance.now() - t0).toFixed(0)} ms after start`);
  })
  .catch((err) => {
    console.error(err);
    d3.select("#loading").text("No se pudieron cargar los datos. Ejecuta la página con un servidor local (python -m http.server).");
  });

// Redraw a chart at its panel's real width in px, so it fills the panel and
// its text keeps the CSS size (a fixed viewBox only scales, leaving empty
// bands and tiny text). Fires on load, window resize and full screen.
// Height comes from the view's own aspect ratio, except in full screen,
// where the panel has the screen's height.
// Re-running init is safe: listeners are namespaced (events.on("x.view"))
// and replaced, and the views redraw selection and period from state.
// The map keeps its fixed size except in full screen (zoom resets on redraw).
function responsive(selector, init, data) {
  const el = document.querySelector(selector);
  let last = "";
  new ResizeObserver(() => {
    const w = el.clientWidth;
    const controls = el.querySelector(".zoom-controls")?.offsetHeight ?? 0; // map buttons sit above its svg
    const h = document.fullscreenElement?.contains(el) ? el.clientHeight - controls : 0;
    if (!w || `${w}x${h}` === last) return;
    last = `${w}x${h}`;
    el.querySelector(":scope > svg")?.remove();
    init(selector, data, w, h);
  }).observe(el);
}

// One full-screen button per view. Every chart uses a viewBox, so it rescales
// on its own; Esc (native) or the same button exits.
function initFullscreen() {
  if (!document.fullscreenEnabled) return; // e.g. iPhone Safari: no button
  const buttons = d3
    .selectAll(".panel")
    .append("button")
    .attr("type", "button")
    .attr("class", "fullscreen-btn")
    .on("click", function () {
      if (document.fullscreenElement) document.exitFullscreen();
      else this.parentNode.requestFullscreen();
    });
  const isFull = (btn) => document.fullscreenElement === btn.parentNode;
  const sync = () =>
    buttons
      .classed("is-exit", function () { return isFull(this); })
      .html(function () { return isFull(this) ? `${ICONS.close}<span>Salir</span>` : ICONS.expand; })
      .attr("aria-label", function () { return isFull(this) ? "Salir de pantalla completa" : "Ver en pantalla completa"; });
  document.addEventListener("fullscreenchange", sync);
  sync();
}

// Selection chips: name + color swatch + remove button (the canton is
// identified by text, never by color alone).
function initSelectionBar(data) {
  const bar = d3.select("#selection-chips");
  d3.select("#clear-selection").on("click", clearSelection);

  function render() {
    const items = state.selected.map((s) => ({ ...s, info: data.cantons.get(s.code) }));
    bar
      .selectAll("li")
      .data(items, (d) => d.code)
      .join((enter) => {
        const li = enter.append("li").attr("class", "chip");
        li.append("span").attr("class", "swatch");
        li.append("span").attr("class", "chip-name");
        li.append("button").attr("type", "button").attr("class", "chip-remove").html(ICONS.closeSmall);
        return li;
      })
      .call((li) => {
        li.select(".swatch").style("background", (d) => colorOf(d.code));
        li.select(".chip-name").text((d) => niceName(d.info.canton));
        li.select(".chip-remove")
          .attr("aria-label", (d) => `Quitar ${niceName(d.info.canton)}`)
          .on("click", (_, d) => removeCanton(d.code));
      });
    d3.select("#selection-empty").style("display", items.length ? "none" : null);
    d3.select("#clear-selection").property("disabled", !items.length);
    d3.select("#selection-count").text(`${items.length}/${MAX_SELECTED}`);
  }

  events.on("selection.bar", render);
  let msgTimer;
  events.on("full.bar", () => {
    d3.select("#selection-msg").text(`Máximo ${MAX_SELECTED} cantones. Quita uno para agregar otro.`).classed("visible", true);
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => d3.select("#selection-msg").classed("visible", false), 2500);
  });
  render();
}

// Search box (peer review P1: small cantons such as Putumayo are hard to find
// on the map). Matching ignores case and accents ("duran" finds Durán) and
// covers both the short and the official name ("bucay", "elizalde").
const PROVINCES = ["Azuay", "Bolívar", "Cañar", "Carchi", "Cotopaxi", "Chimborazo", "El Oro", "Esmeraldas", "Guayas", "Imbabura", "Loja", "Los Ríos", "Manabí", "Morona Santiago", "Napo", "Pastaza", "Pichincha", "Tungurahua", "Zamora Chinchipe", "Galápagos", "Sucumbíos", "Orellana", "Santo Domingo de los Tsáchilas", "Santa Elena"];
const fold = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
const MAX_RESULTS = 8;

function initSearch(data) {
  const input = d3.select("#search");
  const list = d3.select("#search-list");
  const entries = [...data.cantons.values()]
    .map((c) => {
      const name = niceName(c.canton);
      return { code: c.code, name, province: PROVINCES[+c.province - 1] ?? "", words: fold(`${name} ${c.canton}`).split(" "), key: fold(`${name} ${c.canton}`) };
    })
    .sort((a, b) => d3.ascending(a.name, b.name));
  let results = [];
  let active = -1;

  // Name starts with the query first, then a word starts with it, then anywhere
  function search(q) {
    q = fold(q);
    if (!q) return [];
    const rank = (e) => (e.key.startsWith(q) ? 0 : e.words.some((w) => w.startsWith(q)) || e.key.includes(` ${q}`) ? 1 : e.key.includes(q) ? 2 : 3);
    return entries.map((e) => [rank(e), e]).filter(([r]) => r < 3).sort((a, b) => a[0] - b[0]).slice(0, MAX_RESULTS).map(([, e]) => e);
  }

  function render() {
    const open = results.length > 0 || fold(input.property("value")) !== "";
    list.attr("hidden", open ? null : true);
    input.attr("aria-expanded", open).attr("aria-activedescendant", active >= 0 ? `search-opt-${results[active].code}` : null);
    if (!open) return;
    if (!results.length) {
      list.html("").append("li").attr("class", "search-empty").text("Ningún cantón coincide");
      return;
    }
    list.select(".search-empty").remove();
    list
      .selectAll("li")
      .data(results, (d) => d.code)
      .join("li")
      .attr("role", "option")
      .attr("id", (d) => `search-opt-${d.code}`)
      .attr("aria-selected", (_, i) => i === active)
      .classed("active", (_, i) => i === active)
      .classed("chosen", (d) => isSelected(d.code))
      .html((d) => `<span>${d.name}</span><small>${d.province}${isSelected(d.code) ? " · ya seleccionado" : ""}</small>`)
      .on("mousedown", (event) => event.preventDefault()) // keep focus in the input
      .on("click", (_, d) => choose(d));
  }

  function choose(d) {
    if (!isSelected(d.code)) toggleCanton(d.code); // never removes: chips do that
    input.property("value", "");
    results = [];
    active = -1;
    render();
  }

  input
    .on("input", () => {
      results = search(input.property("value"));
      active = results.length ? 0 : -1;
      render();
    })
    .on("keydown", (event) => {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (!results.length) return;
        event.preventDefault();
        active = (active + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
        render();
      } else if (event.key === "Enter" && active >= 0) {
        event.preventDefault();
        choose(results[active]);
      } else if (event.key === "Escape") {
        input.property("value", "");
        results = [];
        active = -1;
        render();
      }
    })
    .on("blur", () => {
      results = [];
      active = -1;
      list.attr("hidden", true);
      input.attr("aria-expanded", false).attr("aria-activedescendant", null);
    });
}
