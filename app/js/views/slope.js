// V3 - Slope chart: rate in the base period (2014-2018) vs. the recent period
// (2021-2026), one line per canton, national line as reference.
// Requirements: R2 (cantons with the largest change), R3 (compare the
// selection against all cantons and the national line), R5 (unstable rates).
//
// Encoding decisions (Munzner level 3):
// - Position on a common scale is read more accurately than map color
//   (Cleveland & McGill, 1984) and is free of the map's area bias: a small
//   urban canton weighs the same as a large Amazon canton.
// - Symlog y scale with ticks at the map's doubling breaks (5, 10, 20, 40,
//   80, 160): equal steps read as equal ratios, and 0 stays on the axis.
// - Context = only cantons with >= MIN_CASES victims in both periods (56 of
//   221) by default: drawing all 221 lines over-plotted the chart, and the
//   hidden ones rest on unstable rates anyway (R5). A checkbox shows all of
//   them (unstable ones fainter). Selected cantons are always drawn.
// - Selected cantons in their selection color with direct labels.
// - Periods are fixed (the question compares these two); the brush does not
//   affect this view.

import { events, toggleCanton, colorOf, isSelected, state, MIN_CASES, BASE_PERIOD, RECENT_PERIOD } from "../state.js";
import { periodStats, nationalPeriodStats } from "../data.js";
import { showTooltip, moveTooltip, hideTooltip, fmtInt, fmtRate, fmtChange, niceName } from "../tooltip.js";

// Size in px: width from the panel on every init (see responsive() in main.js).
// Taller ratio than V2: a flat chart hides the slopes, which are the message.
let W = 760;
let H = 380;
const MIN_H = 200;
const M = { top: 34, right: 150, bottom: 30, left: 150 };
const TICKS = [0, 5, 10, 20, 40, 80, 160];

let data, rows, national, x, y, gContext, gHit, gSel, gLabels, gHover;
let showAll = false;

export function initSlope(container, _data, width, height) {
  data = _data;
  if (width) {
    W = width;
    H = height ? Math.max(height, MIN_H) : Math.round(width * 0.65);
  }
  rows = [...data.cantons.keys()].map((code) => {
    const annual = data.annualByCanton.get(code) || [];
    const base = periodStats(annual, BASE_PERIOD);
    const recent = periodStats(annual, RECENT_PERIOD);
    return {
      code,
      name: niceName(data.cantons.get(code).canton),
      base,
      recent,
      unstable: base.victims < MIN_CASES || recent.victims < MIN_CASES,
    };
  });
  national = { base: nationalPeriodStats(data, BASE_PERIOD), recent: nationalPeriodStats(data, RECENT_PERIOD) };

  const svg = d3
    .select(container)
    .append("svg")
    .attr("viewBox", `0 0 ${W} ${H}`)
    .attr("role", "img")
    .attr("aria-label", "Gráfico de pendientes: tasa de cada cantón en 2014–2018 frente a 2021–2026");
  const g = svg.append("g").attr("transform", `translate(${M.left},${M.top})`);
  const innerW = W - M.left - M.right;
  const innerH = H - M.top - M.bottom;

  x = (p) => (p === "base" ? 0 : innerW);
  const ymax = d3.max(rows, (d) => Math.max(d.base.rate, d.recent.rate));
  y = d3.scaleSymlog().constant(5).domain([0, Math.max(ymax, 160)]).range([innerH, 0]);

  // Grid + tick labels on both axes
  const grid = g.append("g").attr("class", "slope-grid");
  for (const t of TICKS) {
    grid.append("line").attr("x1", 0).attr("x2", innerW).attr("y1", y(t)).attr("y2", y(t));
    grid.append("text").attr("x", innerW / 2).attr("y", y(t) - 3).attr("text-anchor", "middle").text(t);
  }
  for (const [p, label] of [["base", `${BASE_PERIOD.join("–")}`], ["recent", `${RECENT_PERIOD[0]}–ago ${RECENT_PERIOD[1]}*`]]) {
    g.append("line").attr("class", "slope-axis").attr("x1", x(p)).attr("x2", x(p)).attr("y1", 0).attr("y2", innerH);
    g.append("text").attr("class", "slope-period").attr("x", x(p)).attr("y", -14).attr("text-anchor", "middle").text(label);
  }
  g.append("text").attr("class", "axis-title").attr("x", innerW / 2).attr("y", innerH + 22).attr("text-anchor", "middle")
    .text("Tasa por 100 mil hab./año (escala logarítmica). * 2026 preliminar");

  const line = (d) => `M${x("base")},${y(d.base.rate)}L${x("recent")},${y(d.recent.rate)}`;

  // Context lines (stable cantons, or all with the checkbox)
  gContext = g.append("g").attr("class", "slope-context");

  // National reference
  g.append("path").attr("class", "slope-national").attr("d", line(national));

  gSel = g.append("g").attr("class", "slope-selected");
  gLabels = g.append("g").attr("class", "slope-labels");
  gHover = g.append("path").attr("class", "slope-hover").attr("pointer-events", "none");

  // Wide invisible strokes as hit areas (thin lines are hard to click)
  gHit = g.append("g").attr("class", "slope-hit");

  const stableCount = rows.filter((d) => !d.unstable).length;
  d3.select("#slope-show-all")
    .property("checked", showAll)
    .on("change", function () {
      showAll = this.checked;
      update();
    });
  d3.select("#slope-count").text(`${stableCount} de ${rows.length}`);

  events.on("selection.slope", update);
  update();
}

function drawContext(line) {
  const visible = rows.filter((d) => showAll || !d.unstable || isSelected(d.code));
  gContext
    .selectAll("path")
    .data(visible.filter((d) => !isSelected(d.code)), (d) => d.code)
    .join("path")
    .attr("d", line)
    .classed("unstable", (d) => d.unstable);
  gHit
    .selectAll("path")
    .data(visible, (d) => d.code)
    .join((enter) => enter.append("path").attr("d", line).call(bindHit));
}

function bindHit(sel) {
  sel
    .on("pointerenter", onEnter)
    .on("pointermove", (event) => moveTooltip(event))
    .on("pointerleave", () => {
      gHover.attr("d", null);
      hideTooltip();
    })
    .on("click", (event, d) => {
      toggleCanton(d.code);
      onEnter(event, d);
    });
}

function update() {
  const line = (d) => `M${x("base")},${y(d.base.rate)}L${x("recent")},${y(d.recent.rate)}`;
  const selected = state.selected.map((s) => rows.find((r) => r.code === s.code));
  drawContext(line);

  gSel
    .selectAll("g")
    .data(selected, (d) => d.code)
    .join((enter) => {
      const e = enter.append("g");
      e.append("path");
      e.append("circle").attr("class", "end-base").attr("r", 3.5);
      e.append("circle").attr("class", "end-recent").attr("r", 3.5);
      return e;
    })
    .call((sel) => {
      sel.select("path").attr("d", line).attr("stroke", (d) => colorOf(d.code)).classed("unstable", (d) => d.unstable);
      sel.select(".end-base").attr("cx", x("base")).attr("cy", (d) => y(d.base.rate)).attr("fill", (d) => colorOf(d.code));
      sel.select(".end-recent").attr("cx", x("recent")).attr("cy", (d) => y(d.recent.rate)).attr("fill", (d) => colorOf(d.code));
    });

  // Direct labels on both sides (national included), nudged apart
  const nat = { ...national, code: "nacional", name: "Nacional" };
  const labels = ["base", "recent"].flatMap((p) =>
    dodge([nat, ...selected].map((d) => ({ d, p, y: y(d[p].rate) })), 12).map((l) => ({ ...l, key: `${l.d.code}-${l.p}` }))
  );
  gLabels
    .selectAll("text")
    .data(labels, (l) => l.key)
    .join("text")
    .attr("x", (l) => (l.p === "base" ? x("base") - 8 : x("recent") + 8))
    .attr("y", (l) => l.y)
    .attr("dy", "0.35em")
    .attr("text-anchor", (l) => (l.p === "base" ? "end" : "start"))
    .attr("fill", (l) => colorOf(l.d.code) || "#333")
    .attr("class", (l) => (l.d === nat ? "national" : null))
    .text((l) => `${l.d.name} ${fmtRate(l.d[l.p].rate)}`);
}

// Push overlapping labels apart (simple top-down pass)
function dodge(items, gap) {
  items.sort((a, b) => a.y - b.y);
  for (let i = 1; i < items.length; i++) if (items[i].y - items[i - 1].y < gap) items[i].y = items[i - 1].y + gap;
  return items;
}

function onEnter(event, d) {
  gHover.attr("d", `M${x("base")},${y(d.base.rate)}L${x("recent")},${y(d.recent.rate)}`);
  const notes = [];
  if (d.base.victims < MIN_CASES) notes.push(`Menos de ${MIN_CASES} víctimas en ${BASE_PERIOD.join("–")}: tasa inestable.`);
  if (d.recent.victims < MIN_CASES) notes.push(`Menos de ${MIN_CASES} víctimas en ${RECENT_PERIOD.join("–")}: tasa inestable.`);
  showTooltip(
    event,
    `<strong>${d.name}</strong>
     <table>
       <tr><td></td><td class="muted">Víctimas</td><td class="muted">Tasa</td></tr>
       <tr><td>${BASE_PERIOD.join("–")}</td><td>${fmtInt(d.base.victims)}</td><td>${fmtRate(d.base.rate)}</td></tr>
       <tr><td>${RECENT_PERIOD.join("–")}*</td><td>${fmtInt(d.recent.victims)}</td><td>${fmtRate(d.recent.rate)}</td></tr>
       <tr><td>Población (${RECENT_PERIOD[1]})</td><td colspan="2">${fmtInt(d.recent.population)}</td></tr>
       <tr><td>Cambio (por 100 mil)</td><td colspan="2"><b>${fmtChange(d.recent.rate - d.base.rate)}</b></td></tr>
     </table>
     ${notes.map((n) => `<div class="tt-note">${n}</div>`).join("")}
     <div class="tt-note">* 2026: enero–agosto, preliminar.</div>
     <div class="tt-hint">${isSelected(d.code) ? "Clic para quitar de la selección" : "Clic para seleccionar"}</div>`
  );
}
