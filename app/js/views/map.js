// V1 - Choropleth map of the homicide rate per 100k in the brushed period, or
// of its change vs. the base period (metric selector).
// Requirements: R2 (locate high-rate / high-change cantons), R3 (select),
// R5 (uncertainty).
//
// Encoding decisions (Munzner level 3):
// - Rate classes with fixed breaks (doubling: 5, 10, 20, 40, 80, 160 per 100k),
//   so colors stay comparable when the brushed period changes.
// - Legend filter: hovering/clicking a legend class dims every other canton
//   (finding the few cantons of the top class, task T1).
// - Darker = higher rate (sequential reds with monotonic lightness).
// - Zero victims -> white (a true zero, not missing data).
// - Fewer than MIN_CASES victims in the period -> hatched (unstable rate).
// - Change metric: rate(brushed period) - rate(2014-2018), in points per
//   100k, on a diverging blue-gray-red scale with fixed breaks; hatched when
//   either period rests on fewer than MIN_CASES victims.
// - Zoom/pan (wheel, drag, buttons): many small cantons (e.g. around
//   Guayaquil) are too small to locate or click at full extent (R2, R3).
// - Galápagos in an inset drawn at the same scale as the mainland, so areas
//   remain comparable; only its position is moved.
// - Density metric (heatmap, professor's feedback): WHERE homicides happen,
//   not the risk per inhabitant. Kernel density (d3.contourDensity) over
//   grid-cell centres (~5.5 km, src/06_densidad.py), weighted by victims per
//   YEAR of the brushed period (2026 counts as LAST_MONTH/12), so a wider brush
//   does not darken the map. Fixed thresholds in victims/year/100 km2.
//   Coverage = victims on the map / all victims in the period; below
//   MIN_COVERAGE (missing coordinates, mostly 2017-2019) the layer is faded
//   and a warning is shown. Cantons stay on top, transparent, so hover,
//   click and selection keep working.

import { ICONS } from "../icons.js";
import { state, events, toggleCanton, setMetric, colorOf, isSelected, MIN_CASES, LAST_YEAR, LAST_MONTH, BASE_PERIOD } from "../state.js";
import { periodStats, nationalPeriodStats } from "../data.js";
import { showTooltip, moveTooltip, hideTooltip, fmtInt, fmtRate, fmtChange, niceName } from "../tooltip.js";

// Normal size; in full screen the map is redrawn at the screen's size (main.js)
const BASE_W = 640;
const BASE_H = 600;
let W = BASE_W;
let H = BASE_H;
let legendX = 14;
// 160 added after peer review round 1 (2026-12-06): with 80 as the top break,
// 18 cantons shared the darkest class in 2021-2026 and the maximum
// (Puebloviejo, 190.6) could not be found by color (task T1).
const BREAKS = [5, 10, 20, 40, 80, 160];
// Single-hue red sequential palette (ColorBrewer "Reds"; red was asked for in
// the week-3 peer feedback, see docs/comparacion_paletas.png). One color per
// class, light -> dark, with no hue change (the previous gray -> red ramp read
// as two categories). Reds-9 without its two lightest tones, so that the first
// class stays distinct from the white zero fill.
// CIELAB L* 81, 71, 63, 54, 43, 35, 20 (adjacent dE >= 11): lightness is
// monotonic, so the order still reads without hue.
const COLORS = ["#fcbba1", "#fc9272", "#fb6a4a", "#ef3b2c", "#cb181d", "#a50f15", "#67000d"];
// Density keeps its six classes (one color per DENSITY_BREAKS threshold)
const DENSITY_COLORS = ["#fcbba1", "#fc9272", "#fb6a4a", "#de2d26", "#a50f15", "#67000d"];
const ZERO_FILL = "#ffffff";

const color = d3.scaleThreshold().domain(BREAKS).range(COLORS);

// Change vs. base period (points per 100k per year). Asymmetric breaks: the
// distribution is mostly increases (median +6.6, p90 +61 for 2021-2026).
// 160 added with the rate break (Puebloviejo +178.5; next is +115.5).
// Red side L* 90, 75, 55, 38, 29, 13 (RdBu, with its darkest red split in two).
const CHANGE_BREAKS = [-10, -2, 2, 10, 20, 40, 80, 160];
const CHANGE_COLORS = ["#2166ac", "#92c5de", "#e6e6e6", "#fddbc7", "#f4a582", "#d6604d", "#b2182b", "#8a0c26", "#4a0016"];
const changeColor = d3.scaleThreshold().domain(CHANGE_BREAKS).range(CHANGE_COLORS);

// Density: Gaussian kernel sd (km), wider than a grid cell so cells do not
// show. Thresholds in victims per year per 100 km2, x4 steps: the smoothed
// density spans ~3 orders of magnitude (max ~19 in 2014-2018, ~320 in 2025).
// One threshold per COLORS entry; below the first one nothing is drawn.
const DENSITY_BANDWIDTH_KM = 10;
const DENSITY_BREAKS = [0.25, 1, 4, 16, 64, 256];
const MIN_COVERAGE = 0.8;
const GALAPAGOS_MAX_LON = -85; // cells west of this are drawn in the inset
const EARTH_RADIUS_KM = 6371;

let svg, zoomG, provinceLayer, paths, hatch, densityLayer, selectionLayer, features, data, statsByCode, baseByCode;
let projMain, projGal, kmPerPx;

export function initMap(container, _data, width, height) {
  data = _data;
  W = width || BASE_W;
  H = height || BASE_H;
  const topo = data.topo;
  const mainland = topojson.feature(topo, topo.objects.continente);
  const galapagos = topojson.feature(topo, topo.objects.galapagos);

  svg = d3
    .select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${W} ${H}`)
    .attr("role", "img")
    .attr("aria-label", "Mapa de Ecuador por cantón con la tasa de homicidios por 100 mil habitantes en el periodo seleccionado");

  // Hatch pattern: alternating light and dark strokes so it is visible on
  // both ends of the color ramp.
  const defs = svg.append("defs");
  const pat = defs
    .append("pattern")
    .attr("id", "hatch")
    .attr("patternUnits", "userSpaceOnUse")
    .attr("width", 6)
    .attr("height", 6)
    .attr("patternTransform", "rotate(45)");
  pat.append("line").attr("x1", 0).attr("y1", 0).attr("x2", 0).attr("y2", 6).attr("stroke", "#fff").attr("stroke-width", 2).attr("stroke-opacity", 0.85);
  pat.append("line").attr("x1", 3).attr("y1", 0).attr("x2", 3).attr("y2", 6).attr("stroke", "#222").attr("stroke-width", 1).attr("stroke-opacity", 0.45);

  // Projections: mainland fills the right side; Galápagos goes into an inset
  // at the top left, at the same scale when it fits.
  projMain = d3.geoMercator().fitExtent([[190, 12], [W - 12, H - 12]], mainland);
  const inset = { x: 10, y: 12, w: 200, h: 170 };
  // On a wide screen the height limits the mainland and fitExtent centers it,
  // leaving a gap on each side. Moving the inset and legend right by that gap
  // centers inset + mainland as one block.
  const shift = Math.max(0, d3.geoPath(projMain).bounds(mainland)[0][0] - 190);
  inset.x += shift;
  legendX = 14 + shift;
  projGal = d3.geoMercator().fitExtent([[inset.x + 10, inset.y + 22], [inset.x + inset.w - 10, inset.y + inset.h - 10]], galapagos);
  const sameScale = projGal.scale() >= projMain.scale();
  if (sameScale) {
    // Same scale as the mainland, centered on the archipelago's bounding box
    const [[lon0, lat0], [lon1, lat1]] = d3.geoBounds(galapagos);
    projGal
      .scale(projMain.scale())
      .center([(lon0 + lon1) / 2, (lat0 + lat1) / 2])
      .translate([inset.x + inset.w / 2, inset.y + 12 + (inset.h - 12) / 2]);
  }
  // Mercator scale = px per radian at the equator (Ecuador spans 5°S-1.5°N,
  // so the error is < 0.5%). ponytail: one bandwidth for both projections,
  // only exact while Galápagos keeps the mainland scale (sameScale).
  kmPerPx = EARTH_RADIUS_KM / projMain.scale();
  const pathMain = d3.geoPath(projMain);
  const pathGal = d3.geoPath(projGal);

  features = [
    ...mainland.features.map((f) => ({ f, path: pathMain })),
    ...galapagos.features.map((f) => ({ f, path: pathGal })),
  ].map(({ f, path }) => ({ code: f.properties.codigo_canton, d: path(f) }));

  zoomG = svg.append("g").attr("class", "zoom-layer");
  const g = zoomG.append("g").attr("class", "cantons");

  // Inset frame
  g.append("rect")
    .attr("class", "inset-frame")
    .attr("x", inset.x)
    .attr("y", inset.y)
    .attr("width", inset.w)
    .attr("height", inset.h);
  g.append("text")
    .attr("class", "inset-label")
    .attr("x", inset.x + 8)
    .attr("y", inset.y + 15)
    .text(sameScale ? "Galápagos (misma escala, posición desplazada)" : "Galápagos (escala distinta)");

  // Density contours: above the inset frame, below the (transparent) cantons
  densityLayer = g.append("g").attr("class", "density-layer").attr("pointer-events", "none");

  paths = g
    .selectAll("path.canton")
    .data(features, (d) => d.code)
    .join("path")
    .attr("class", "canton")
    .attr("d", (d) => d.d)
    .on("pointerenter", onEnter)
    .on("pointermove", (event) => moveTooltip(event))
    .on("pointerleave", onLeave)
    .on("click", onClick);

  // Hatch overlay for unstable rates (no pointer events: clicks go to the canton)
  hatch = zoomG.append("g").attr("class", "hatch-layer").attr("pointer-events", "none");
  // Province borders (professor's feedback: show the province level when
  // zoomed out). Only borders between cantons of different provinces (first
  // two digits of the code); rates stay per canton.
  // ponytail: borders only, not semantic zoom (no province rates); see paper notes.
  const sameProvince = (a, b) => a.properties.codigo_canton.slice(0, 2) === b.properties.codigo_canton.slice(0, 2);
  provinceLayer = zoomG
    .append("path")
    .attr("class", "province-borders")
    .attr("pointer-events", "none")
    .attr("d", pathMain(topojson.mesh(topo, topo.objects.continente, (a, b) => a !== b && !sameProvince(a, b))));
  // Outlines of selected cantons, drawn on top
  selectionLayer = zoomG.append("g").attr("class", "selection-layer").attr("pointer-events", "none");

  drawLegend();
  initZoom(container);
  initMetricSelector();

  events.on("period.map", update);
  events.on("metric.map", () => {
    update();
    drawLegend();
  });
  events.on("selection.map", updateSelection);
  update();
}

function computeStats() {
  statsByCode = new Map();
  baseByCode = new Map();
  for (const { code } of features) {
    const rows = data.annualByCanton.get(code) || [];
    statsByCode.set(code, periodStats(rows, state.period));
    baseByCode.set(code, periodStats(rows, BASE_PERIOD));
  }
}

const isChange = () => state.metric === "cambio";
const isDensity = () => state.metric === "densidad";

// Zero = no victims in the period (or in both periods for the change metric)
function isZero(code) {
  const s = statsByCode.get(code);
  return isChange() ? s.victims === 0 && baseByCode.get(code).victims === 0 : s.victims === 0;
}

function isUnstable(code) {
  if (isDensity() || isZero(code)) return false;
  const s = statsByCode.get(code);
  return isChange() ? s.victims < MIN_CASES || baseByCode.get(code).victims < MIN_CASES : s.victims < MIN_CASES;
}

function fillOf(code) {
  const s = statsByCode.get(code);
  if (isDensity()) return "transparent"; // painted, so it still gets pointer events
  if (!s || s.rate == null) return "#ccc"; // no population: should not happen (all 221 match)
  if (isZero(code)) return ZERO_FILL;
  return isChange() ? changeColor(s.rate - baseByCode.get(code).rate) : color(s.rate);
}

function update() {
  const t0 = performance.now();
  computeStats();
  paths
    .attr("fill", (d) => fillOf(d.code))
    .classed("is-zero", (d) => !isDensity() && isZero(d.code));
  svg.classed("is-density", isDensity());
  drawDensity();

  const unstable = features.filter((d) => isUnstable(d.code));
  hatch
    .selectAll("path")
    .data(unstable, (d) => d.code)
    .join("path")
    .attr("d", (d) => d.d)
    .attr("fill", "url(#hatch)");

  if (!isDensity()) applyLegendFilter(legendFilter);
  updateSelection();
  console.info(`[perf] map update ${(performance.now() - t0).toFixed(1)} ms`);
}

// Years in the period, with the partial last year weighted by its months
function yearsIn([from, to]) {
  let years = 0;
  for (let y = from; y <= to; y++) years += y === LAST_YEAR ? LAST_MONTH / 12 : 1;
  return years;
}

function drawDensity() {
  const coverageNote = d3.select("#map-coverage");
  if (!isDensity()) {
    densityLayer.selectAll("path").remove();
    coverageNote.text("").classed("is-warning", false);
    return;
  }
  const [from, to] = state.period;
  const rows = data.density.filter((d) => d.year >= from && d.year <= to);
  const years = yearsIn(state.period);
  const byCell = d3.rollup(rows, (v) => d3.sum(v, (d) => d.victims), (d) => d.lon, (d) => d.lat);
  const points = [];
  for (const [lon, byLat] of byCell) {
    const proj = lon < GALAPAGOS_MAX_LON ? projGal : projMain;
    for (const [lat, victims] of byLat) {
      const [x, y] = proj([lon, lat]);
      points.push({ x, y, w: victims / years });
    }
  }
  // contourDensity returns weighted points per square pixel
  const pxPerArea = kmPerPx ** 2 / 100; // (victims / 100 km2) -> victims / px2
  const contours = d3
    .contourDensity()
    .x((d) => d.x)
    .y((d) => d.y)
    .weight((d) => d.w)
    .size([W, H])
    .cellSize(2)
    .bandwidth(DENSITY_BANDWIDTH_KM / kmPerPx)
    .thresholds(DENSITY_BREAKS.map((t) => t * pxPerArea))(points);

  const coverage = d3.sum(rows, (d) => d.victims) / nationalPeriodStats(data, state.period).victims;
  const low = coverage < MIN_COVERAGE;
  densityLayer
    .attr("opacity", low ? 0.35 : 1)
    .selectAll("path")
    .data(contours)
    .join("path")
    .attr("d", d3.geoPath())
    .attr("fill", (_, i) => DENSITY_COLORS[i]);

  const pct = fmtRate(100 * coverage);
  coverageNote.classed("is-warning", low).text(
    low
      ? `⚠ Coordenadas incompletas (sobre todo 2017–2019): el mapa muestra solo el ${pct} % de las víctimas del periodo. No compares su intensidad con otros periodos; para eso usa Tasa.`
      : `El mapa muestra el ${pct} % de las víctimas del periodo; el resto no tiene coordenada válida o se omitió por privacidad (celdas con menos de 3 víctimas en 2014–2026).`
  );
}

function updateSelection() {
  const selected = features.filter((d) => isSelected(d.code));
  // Dark halo under a colored stroke: the outline stays visible on any palette
  // (the orange/vermillion selection colors alone vanish on red classes).
  const g = selectionLayer
    .selectAll("g.sel")
    .data(selected, (d) => d.code)
    .join((enter) => {
      const e = enter.append("g").attr("class", "sel");
      e.append("path").attr("class", "sel-halo").attr("d", (d) => d.d);
      e.append("path").attr("class", "sel-stroke").attr("d", (d) => d.d);
      return e;
    });
  g.select(".sel-stroke").attr("stroke", (d) => colorOf(d.code));
  paths.classed("is-selected", (d) => isSelected(d.code));
}

function onEnter(event, d) {
  d3.select(this).raise().classed("is-hover", true);
  const info = data.cantons.get(d.code);
  const s = statsByCode.get(d.code);
  const [from, to] = state.period;
  const periodLabel = from === to ? `${from}` : `${from}–${to}`;
  const notes = [];
  const b = baseByCode.get(d.code);
  if (s.victims === 0) notes.push("Sin homicidios registrados en el periodo (cero real).");
  else if (s.victims < MIN_CASES) notes.push(`Menos de ${MIN_CASES} víctimas: tasa inestable.`);
  if (isChange() && b.victims < MIN_CASES) notes.push(`Periodo base con menos de ${MIN_CASES} víctimas: cambio inestable.`);
  if (to === LAST_YEAR) notes.push("2026: enero–agosto, datos preliminares.");
  const changeRows = isChange()
    ? `<tr><td>Tasa ${BASE_PERIOD.join("–")} (${fmtInt(b.victims)} víct.)</td><td>${fmtRate(b.rate)}</td></tr>
       <tr><td>Cambio (puntos por 100 mil)</td><td><b>${fmtChange(s.rate - b.rate)}</b></td></tr>`
    : "";
  showTooltip(
    event,
    `<strong>${niceName(info.canton)}</strong>
     <div class="tt-sub">Periodo ${periodLabel}</div>
     <table>
       <tr><td>Víctimas</td><td>${fmtInt(s.victims)}</td></tr>
       <tr><td>Población (${to})</td><td>${fmtInt(s.population)}</td></tr>
       <tr><td>Tasa por 100 mil hab./año</td><td>${isChange() ? fmtRate(s.rate) : `<b>${fmtRate(s.rate)}</b>`}</td></tr>
       ${changeRows}
     </table>
     ${notes.map((n) => `<div class="tt-note">${n}</div>`).join("")}
     <div class="tt-hint">${isSelected(d.code) ? "Clic para quitar de la selección" : "Clic para seleccionar"}</div>`
  );
}

function onLeave() {
  d3.select(this).classed("is-hover", false);
  hideTooltip();
}

function onClick(event, d) {
  toggleCanton(d.code); // a full selection is reported by main.js ("full" event)
  onEnter.call(this, event, d); // refresh the hint text
}

function initZoom(container) {
  d3.select(container).select(".zoom-controls").remove(); // redraw: no duplicate buttons
  const zoom = d3
    .zoom()
    .scaleExtent([1, 12])
    .translateExtent([[0, 0], [W, H]])
    .on("zoom", (event) => {
      zoomG.attr("transform", event.transform);
      // Strong when zoomed out, faint when zoomed in (cantons take over)
      provinceLayer.style("opacity", Math.max(0.3, 1 - (event.transform.k - 1) / 4));
    });
  svg.call(zoom).on("dblclick.zoom", null);
  const bar = d3.select(container).insert("div", "svg").attr("class", "zoom-controls");
  const btn = (html, aria, fn) => bar.append("button").attr("type", "button").attr("aria-label", aria).attr("title", aria).html(html).on("click", fn);
  btn(ICONS.plus, "Acercar", () => svg.transition().duration(300).call(zoom.scaleBy, 2));
  btn(ICONS.minus, "Alejar", () => svg.transition().duration(300).call(zoom.scaleBy, 0.5));
  btn(ICONS.reset, "Restablecer zoom", () => svg.transition().duration(300).call(zoom.transform, d3.zoomIdentity));
}

// Metric buttons live in index.html (#metric-selector); they only call setMetric.
function initMetricSelector() {
  const buttons = d3.selectAll("#metric-selector button");
  const sync = () => {
    buttons.attr("aria-pressed", function () { return this.value === state.metric; });
    d3.select("#map-title").text(isDensity() ? "Densidad de homicidios" : isChange() ? "Cambio de la tasa vs. 2014–2018" : "Tasa por cantón");
    d3.select("#map-note").text(
      isDensity()
        ? "Dónde ocurren los homicidios: víctimas por año por 100 km², suavizadas (radio de 10 km). No es el riesgo por habitante: las ciudades grandes destacan por su población; para eso usa Tasa."
        : isChange()
        ? "Tasa del periodo elegido menos la tasa 2014–2018, en puntos por 100 mil hab./año. Rojo: aumento; azul: descenso."
        : "Víctimas por 100 mil habitantes por año en el periodo elegido en la línea de tiempo."
    );
  };
  buttons.on("click", function () { setMetric(this.value); });
  events.on("metric.mapbuttons", sync);
  sync();
}

function drawLegend() {
  legendFilter = null; // a new metric has other classes
  applyLegendFilter(null);
  if (isDensity()) return drawDensityLegend();
  const change = isChange();
  const C = change ? CHANGE_COLORS : COLORS;
  const B = change ? CHANGE_BREAKS : BREAKS;
  const fmt = change ? (v) => (v > 0 ? `+${v}` : `${v}`.replace("-", "−")) : (v) => v;
  const items = [
    { key: ZERO_FILL, fill: ZERO_FILL, label: change ? "0 en ambos periodos" : "0 (sin homicidios)" },
    ...C.map((c, i) => ({
      key: c,
      fill: c,
      label: i === 0 ? `< ${fmt(B[0])}` : i === C.length - 1 ? `≥ ${fmt(B[i - 1])}` : `${fmt(B[i - 1])} a < ${fmt(B[i])}`,
    })),
    { key: "hatch", fill: "url(#hatch)", under: C[change ? 4 : 2], label: `< ${MIN_CASES} víctimas (inestable)` },
  ];
  svg.select("g.legend").remove();
  const lg = svg.append("g").attr("class", "legend").attr("transform", `translate(${legendX}, ${H - 94 - items.length * 22})`);
  lg.append("text").attr("class", "legend-title").attr("y", 0)
    .text(change ? `Cambio vs. ${BASE_PERIOD.join("–")} (por 100 mil)` : "Tasa por 100 mil hab./año");

  const row = lg
    .selectAll("g.item")
    .data(items)
    .join("g")
    .attr("class", "item legend-class")
    .attr("role", "button")
    .attr("tabindex", 0)
    .attr("aria-label", (d) => `Resaltar cantones: ${d.label}`)
    .attr("transform", (_, i) => `translate(0, ${14 + i * 22 + (i === items.length - 1 ? 8 : 0)})`)
    // Hover previews a class; click (or Enter) locks it until clicked again
    .on("pointerenter", (_, d) => applyLegendFilter(d.key))
    .on("pointerleave", () => applyLegendFilter(legendFilter))
    .on("click", (event, d) => {
      event.stopPropagation();
      legendFilter = legendFilter === d.key ? null : d.key;
      applyLegendFilter(legendFilter);
    })
    .on("keydown", function (event, d) {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        this.dispatchEvent(new MouseEvent("click"));
      }
    });
  // Wide invisible hit area, so the label is clickable too, not only the swatch
  row.append("rect").attr("class", "legend-hit").attr("x", -4).attr("y", -3).attr("width", 190).attr("height", 22);
  row.filter((d) => d.under).append("rect").attr("width", 22).attr("height", 16).attr("fill", (d) => d.under);
  row.append("rect").attr("class", "swatch").attr("width", 22).attr("height", 16).attr("fill", (d) => d.fill).attr("stroke", "#999").attr("stroke-width", 0.5);
  row.append("text").attr("x", 30).attr("y", 12).text((d) => d.label);
  provinceKey(lg, 14 + items.length * 22 + 8);
  lg.append("text").attr("class", "legend-hint").attr("y", 14 + items.length * 22 + 8 + 34)
    .text("Clic en un color: resaltar esos cantones");
  legendBackground(lg);
}

// Legend filter (R2): dim every canton outside one class, so a class with few
// or small cantons (e.g. the top one) can be found without scanning the map.
// Key = the class fill, or "hatch" for unstable rates. Survives period changes
// (update() reapplies it); reset when the metric changes.
let legendFilter = null;

function applyLegendFilter(key) {
  const out = (d) => key != null && (key === "hatch" ? !isUnstable(d.code) : fillOf(d.code) !== key);
  paths.classed("is-dimmed", out);
  hatch.selectAll("path").classed("is-dimmed", out);
  svg.selectAll("g.legend-class").classed("is-active", (d) => d.key === legendFilter);
}

// White card behind the legend: when zoomed in, the map passes under it
function legendBackground(lg) {
  const b = lg.node().getBBox();
  lg.insert("rect", ":first-child").attr("class", "legend-bg")
    .attr("x", b.x - 8).attr("y", b.y - 6).attr("width", b.width + 16).attr("height", b.height + 12).attr("rx", 6);
}

// Legend row for the province borders, shared by both legends
function provinceKey(lg, y) {
  const k = lg.append("g").attr("class", "item").attr("transform", `translate(0, ${y})`);
  k.append("line").attr("class", "province-borders").attr("x1", 0).attr("x2", 22).attr("y1", 8).attr("y2", 8);
  k.append("text").attr("x", 30).attr("y", 12).text("Límite provincial");
}

function drawDensityLegend() {
  const fmt = (v) => `${v}`.replace(".", ",");
  const B = DENSITY_BREAKS;
  svg.select("g.legend").remove();
  const lg = svg.append("g").attr("class", "legend").attr("transform", `translate(${legendX}, ${H - 230})`);
  lg.append("text").attr("class", "legend-title").attr("y", 0).text("Víctimas por año por 100 km²");
  const items = [
    { fill: ZERO_FILL, label: `< ${fmt(B[0])} o sin datos` },
    ...DENSITY_COLORS.map((c, i) => ({ fill: c, label: i === DENSITY_COLORS.length - 1 ? `≥ ${fmt(B[i])}` : `${fmt(B[i])} a < ${fmt(B[i + 1])}` })),
  ];
  const row = lg
    .selectAll("g.item")
    .data(items)
    .join("g")
    .attr("class", "item")
    .attr("transform", (_, i) => `translate(0, ${14 + i * 22})`);
  row.append("rect").attr("width", 22).attr("height", 16).attr("fill", (d) => d.fill).attr("stroke", "#999").attr("stroke-width", 0.5);
  row.append("text").attr("x", 30).attr("y", 12).text((d) => d.label);
  provinceKey(lg, 14 + items.length * 22);
  legendBackground(lg);
}
