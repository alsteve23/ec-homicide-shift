// V1 - Choropleth map of the homicide rate per 100k in the brushed period, or
// of its change vs. the base period (metric selector).
// Requirements: R2 (locate high-rate / high-change cantons), R3 (select),
// R5 (uncertainty).
//
// Encoding decisions (Munzner level 3):
// - Rate classes with fixed breaks (doubling: 5, 10, 20, 40, 80 per 100k), so
//   colors stay comparable when the brushed period changes.
// - Darker = higher rate (palette under comparison, see PALETTES).
// - Zero victims -> white (a true zero, not missing data).
// - Fewer than MIN_CASES victims in the period -> hatched (unstable rate).
// - Change metric: rate(brushed period) - rate(2014-2018), in points per
//   100k, on a diverging blue-gray-red scale with fixed breaks; hatched when
//   either period rests on fewer than MIN_CASES victims.
// - Zoom/pan (wheel, drag, buttons): many small cantons (e.g. around
//   Guayaquil) are too small to locate or click at full extent (R2, R3).
// - Galápagos in an inset drawn at the same scale as the mainland, so areas
//   remain comparable; only its position is moved.

import { state, events, toggleCanton, setMetric, colorOf, isSelected, MIN_CASES, LAST_YEAR, BASE_PERIOD } from "../state.js";
import { periodStats } from "../data.js";
import { showTooltip, moveTooltip, hideTooltip, fmtInt, fmtRate, fmtChange, niceName } from "../tooltip.js";

const W = 640;
const H = 600;
const BREAKS = [5, 10, 20, 40, 80];
// TEMPORARY palette comparison (week 3 peer feedback, docs/feeedback.md).
// Switch with the buttons above the map; the choice is kept in the URL
// (?paleta=...) so screenshots are reproducible. Once one is chosen, keep
// only that palette and remove the picker.
// Each palette has one color per class (BREAKS.length + 1), light -> dark.
const PALETTES = {
  viridis: {
    label: "Actual (viridis)",
    colors: BREAKS.concat(null).map((_, i, a) => d3.interpolateViridis(1 - (i + 0.5) / a.length)),
  },
  rojos: {
    label: "Paleta 1 (rojos)",
    // neutrals -> reds -> near black; CIELAB L* 85, 69, 52, 41, 21, 9 (monotonic)
    colors: ["#d3d3d3", "#b1a7a6", "#e5383b", "#ba181b", "#660708", "#161a1d"],
  },
  "azul-rojo": {
    label: "Paleta 2 (azul-rojo)",
    // the 5 user colors interpolated in Lab to 6 classes; L* 90, 63, 34, 44, 48: NOT monotonic
    colors: d3.quantize(d3.piecewise(d3.interpolateLab, ["#cce6f4", "#4ba3c3", "#175676", "#ba324f", "#d62839"]), 6),
  },
  "rojo-rosado":{
    label: "Paleta 3 (rojo-rosado)",
    colors: ["#9c191bff", "#ac1c1eff", "#bd1f21ff", "#d02224ff", "#dd2c2fff", "#e35053ff", "#e66063ff", "#ec8385ff", "#f1a7a9ff", "#f6caccff"]
  }
};
let palette = PALETTES[new URLSearchParams(location.search).get("paleta")] ? new URLSearchParams(location.search).get("paleta") : "viridis";
const ZERO_FILL = "#ffffff";

const color = d3.scaleThreshold().domain(BREAKS).range(PALETTES[palette].colors);

// Change vs. base period (points per 100k per year). Asymmetric breaks: the
// distribution is mostly increases (median +6.6, p90 +61 for 2021-2026).
const CHANGE_BREAKS = [-10, -2, 2, 10, 20, 40, 80];
const CHANGE_COLORS = ["#2166ac", "#92c5de", "#e6e6e6", "#fddbc7", "#f4a582", "#d6604d", "#b2182b", "#67001f"];
const changeColor = d3.scaleThreshold().domain(CHANGE_BREAKS).range(CHANGE_COLORS);

let svg, zoomG, paths, hatch, selectionLayer, features, data, statsByCode, baseByCode;

export function initMap(container, _data) {
  data = _data;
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
  // both ends of the viridis ramp.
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
  const projMain = d3.geoMercator().fitExtent([[190, 12], [W - 12, H - 12]], mainland);
  const inset = { x: 10, y: 12, w: 200, h: 170 };
  const projGal = d3.geoMercator().fitExtent([[inset.x + 10, inset.y + 22], [inset.x + inset.w - 10, inset.y + inset.h - 10]], galapagos);
  const sameScale = projGal.scale() >= projMain.scale();
  if (sameScale) {
    // Same scale as the mainland, centered on the archipelago's bounding box
    const [[lon0, lat0], [lon1, lat1]] = d3.geoBounds(galapagos);
    projGal
      .scale(projMain.scale())
      .center([(lon0 + lon1) / 2, (lat0 + lat1) / 2])
      .translate([inset.x + inset.w / 2, inset.y + 12 + (inset.h - 12) / 2]);
  }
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
  // Outlines of selected cantons, drawn on top
  selectionLayer = zoomG.append("g").attr("class", "selection-layer").attr("pointer-events", "none");

  drawPalettePicker(container);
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

// Zero = no victims in the period (or in both periods for the change metric)
function isZero(code) {
  const s = statsByCode.get(code);
  return isChange() ? s.victims === 0 && baseByCode.get(code).victims === 0 : s.victims === 0;
}

function isUnstable(code) {
  if (isZero(code)) return false;
  const s = statsByCode.get(code);
  return isChange() ? s.victims < MIN_CASES || baseByCode.get(code).victims < MIN_CASES : s.victims < MIN_CASES;
}

function fillOf(code) {
  const s = statsByCode.get(code);
  if (!s || s.rate == null) return "#ccc"; // no population: should not happen (all 221 match)
  if (isZero(code)) return ZERO_FILL;
  return isChange() ? changeColor(s.rate - baseByCode.get(code).rate) : color(s.rate);
}

function update() {
  const t0 = performance.now();
  computeStats();
  paths
    .attr("fill", (d) => fillOf(d.code))
    .classed("is-zero", (d) => isZero(d.code));

  const unstable = features.filter((d) => isUnstable(d.code));
  hatch
    .selectAll("path")
    .data(unstable, (d) => d.code)
    .join("path")
    .attr("d", (d) => d.d)
    .attr("fill", "url(#hatch)");

  updateSelection();
  console.info(`[perf] map update ${(performance.now() - t0).toFixed(1)} ms`);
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
  const zoom = d3
    .zoom()
    .scaleExtent([1, 12])
    .translateExtent([[0, 0], [W, H]])
    .on("zoom", (event) => zoomG.attr("transform", event.transform));
  svg.call(zoom).on("dblclick.zoom", null);
  const bar = d3.select(container).insert("div", "svg").attr("class", "zoom-controls");
  const btn = (label, aria, fn) => bar.append("button").attr("type", "button").attr("aria-label", aria).text(label).on("click", fn);
  btn("+", "Acercar", () => svg.transition().duration(300).call(zoom.scaleBy, 2));
  btn("−", "Alejar", () => svg.transition().duration(300).call(zoom.scaleBy, 0.5));
  btn("Restablecer", "Restablecer zoom", () => svg.transition().duration(300).call(zoom.transform, d3.zoomIdentity));
}

// Metric buttons live in index.html (#metric-selector); they only call setMetric.
function initMetricSelector() {
  const buttons = d3.selectAll("#metric-selector button");
  const sync = () => {
    buttons.attr("aria-pressed", function () { return this.value === state.metric; });
    d3.select("#map-title").text(isChange() ? "Cambio de la tasa vs. 2014–2018" : "Tasa por cantón");
    d3.select("#map-note").text(
      isChange()
        ? "Tasa del periodo elegido menos la tasa 2014–2018, en puntos por 100 mil hab./año. Rojo: aumento; azul: descenso."
        : "Víctimas por 100 mil habitantes por año en el periodo elegido en la línea de tiempo."
    );
  };
  buttons.on("click", function () { setMetric(this.value); });
  events.on("metric.mapbuttons", sync);
  sync();
}

function setPalette(key) {
  if (!PALETTES[key] || key === palette) return;
  palette = key;
  color.range(PALETTES[key].colors);
  const url = new URL(location.href);
  url.searchParams.set("paleta", key);
  history.replaceState(null, "", url);
  d3.selectAll(".palette-picker button").attr("aria-pressed", (d) => d === palette);
  update();
  drawLegend();
}

function drawPalettePicker(container) {
  const picker = d3
    .select(container)
    .insert("div", ":first-child")
    .attr("class", "palette-picker")
    .attr("role", "group")
    .attr("aria-label", "Paleta del mapa (comparación temporal)");
  picker.append("span").attr("class", "palette-picker-label").text("Paleta:");
  const btn = picker
    .selectAll("button")
    .data(Object.keys(PALETTES))
    .join("button")
    .attr("type", "button")
    .attr("aria-pressed", (d) => d === palette)
    .on("click", (_, d) => setPalette(d));
  btn.append("span")
    .attr("class", "palette-ramp")
    .selectAll("i")
    .data((d) => PALETTES[d].colors)
    .join("i")
    .style("background", (c) => c);
  btn.append("span").text((d) => PALETTES[d].label);
}

function drawLegend() {
  const change = isChange();
  const COLORS = change ? CHANGE_COLORS : PALETTES[palette].colors;
  const B = change ? CHANGE_BREAKS : BREAKS;
  const fmt = change ? (v) => (v > 0 ? `+${v}` : `${v}`.replace("-", "−")) : (v) => v;
  svg.select("g.legend").remove();
  const lg = svg.append("g").attr("class", "legend").attr("transform", `translate(14, ${H - (change ? 274 : 230)})`);
  lg.append("text").attr("class", "legend-title").attr("y", 0)
    .text(change ? `Cambio vs. ${BASE_PERIOD.join("–")} (por 100 mil)` : "Tasa por 100 mil hab./año");

  const items = [
    { fill: ZERO_FILL, label: change ? "0 en ambos periodos" : "0 (sin homicidios)" },
    ...COLORS.map((c, i) => ({
      fill: c,
      label: i === 0 ? `< ${fmt(B[0])}` : i === COLORS.length - 1 ? `≥ ${fmt(B[i - 1])}` : `${fmt(B[i - 1])} a < ${fmt(B[i])}`,
    })),
    { fill: "url(#hatch)", under: COLORS[change ? 4 : 2], label: `< ${MIN_CASES} víctimas (inestable)` },
  ];
  const row = lg
    .selectAll("g.item")
    .data(items)
    .join("g")
    .attr("class", "item")
    .attr("transform", (_, i) => `translate(0, ${14 + i * 22 + (i === items.length - 1 ? 8 : 0)})`);
  row.filter((d) => d.under).append("rect").attr("width", 22).attr("height", 16).attr("fill", (d) => d.under);
  row.append("rect").attr("width", 22).attr("height", 16).attr("fill", (d) => d.fill).attr("stroke", "#999").attr("stroke-width", 0.5);
  row.append("text").attr("x", 30).attr("y", 12).text((d) => d.label);
}
