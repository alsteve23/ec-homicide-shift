// V4 - Victim profile: share of victims by category, national vs. each
// selected canton, over the brushed period.
// Requirements: R4 (compare the selection's profile with the national
// pattern), R5 (small counts, missing values).
//
// Encoding decisions (Munzner level 3):
// - Horizontal grouped bars: length on a common baseline, one group per
//   category; national bar in gray first, then each selected canton in its
//   Okabe-Ito color, with the percentage as a direct label.
// - Proportions exclude "Sin dato"; the excluded count is reported in the
//   note so missing data is visible, not silently dropped.
// - Series resting on fewer than MIN_CASES victims are drawn faded and
//   flagged in the legend text (not by color alone).
// - Motive is labelled as presumed by the police (not a judicial finding).

import { state, events, colorOf, MIN_CASES, LAST_YEAR } from "../state.js";
import { showTooltip, moveTooltip, hideTooltip, fmtInt, niceName } from "../tooltip.js";

const MISSING = "Sin dato";
const NATIONAL_COLOR = "#8a8a8a";

const VARIABLES = [
  {
    key: "arma_grupo",
    label: "Arma",
    categories: [["Fuego", "Arma de fuego"], ["Blanca", "Arma blanca"], ["Otra", "Otra"]],
  },
  {
    key: "grupo_edad",
    label: "Edad",
    categories: ["0-17", "18-24", "25-34", "35-44", "45-59", "60+"].map((c) => [c, `${c.replace("-", "–")} años`]),
  },
  {
    key: "motivo_grupo",
    label: "Motivo presunto (policial)",
    categories: [["Amenaza", "Amenaza"], ["Drogas", "Drogas"], ["Riñas", "Riñas"], ["Robo", "Robo"], ["Interpersonal", "Interpersonal"], ["Otros", "Otros"]],
  },
  { key: "area_hecho", label: "Área", categories: [["URBANO", "Urbana"], ["RURAL", "Rural"]] },
];

const W = 560;
const M = { top: 8, right: 56, bottom: 24, left: 112 };
const BAR = 13;
const GROUP_PAD = 12;
const LEGEND_ROW = 18;

let data, current = VARIABLES[0], svg, nationalRows;

export function initProfile(container, _data) {
  data = _data;
  // National rows per variable = all cantons together (computed once)
  nationalRows = new Map(VARIABLES.map((v) => [v.key, [...data.profile.get(v.key).values()].flat()]));

  d3.select("#profile-tabs")
    .selectAll("button")
    .data(VARIABLES)
    .join("button")
    .attr("type", "button")
    .attr("role", "tab")
    .text((v) => v.label)
    .on("click", (_, v) => {
      current = v;
      update();
    });

  svg = d3.select(container).append("svg").attr("role", "img");

  events.on("selection.profile", update);
  events.on("period.profile", update);
  update();
}

// Count victims by category over the period; missing kept apart.
function summarize(rows, [from, to]) {
  const counts = new Map(current.categories.map(([c]) => [c, 0]));
  let missing = 0;
  for (const d of rows) {
    if (d.year < from || d.year > to) continue;
    if (d.category === MISSING) missing += d.victims;
    else counts.set(d.category, (counts.get(d.category) || 0) + d.victims);
  }
  const total = d3.sum(counts.values());
  return { counts, total, missing };
}

function update() {
  const t0 = performance.now();
  d3.selectAll("#profile-tabs button").attr("aria-selected", (v) => v === current);

  const series = [
    { key: "nacional", name: "Nacional", color: NATIONAL_COLOR, ...summarize(nationalRows.get(current.key), state.period) },
    ...state.selected.map((s) => ({
      key: s.code,
      name: niceName(data.cantons.get(s.code).canton),
      color: colorOf(s.code),
      ...summarize(data.profile.get(current.key).get(s.code) || [], state.period),
    })),
  ];
  for (const s of series) s.unstable = s.total < MIN_CASES;

  const missingNote = series
    .filter((s) => s.missing > 0)
    .map((s) => `${s.name}: ${fmtInt(s.missing)}`)
    .join(", ");
  d3.select("#profile-note").html(
    `${current.key === "motivo_grupo" ? "<b>Motivo presunto según el registro policial, no un hecho judicial.</b> " : ""}` +
      `Porcentaje de víctimas en cada categoría${missingNote ? `, sin contar “Sin dato” (${missingNote})` : ""}.` +
      `${state.selected.length ? "" : " Selecciona cantones para compararlos con el total nacional."}`
  );

  const cats = current.categories;
  const groupH = series.length * BAR + GROUP_PAD;
  const legendH = series.length * LEGEND_ROW + 8;
  const H = M.top + legendH + cats.length * groupH + M.bottom;
  const innerW = W - M.left - M.right;
  svg.attr("viewBox", `0 0 ${W} ${H}`).attr("aria-label", `Perfil de las víctimas por ${current.label}: nacional y cantones seleccionados`);

  const share = (s, c) => (s.total > 0 ? s.counts.get(c) / s.total : null);
  const xmax = d3.max(series, (s) => d3.max(cats, ([c]) => share(s, c))) || 1;
  const x = d3.scaleLinear().domain([0, Math.min(1, xmax * 1.05)]).range([0, innerW]).nice();
  const yGroup = (i) => M.top + legendH + i * groupH;

  // Legend: name + n (identity never by color alone)
  svg.selectAll("g.p-legend").data([null]).join("g").attr("class", "p-legend")
    .attr("transform", `translate(${M.left},${M.top})`)
    .selectAll("g")
    .data(series, (s) => s.key)
    .join((enter) => {
      const e = enter.append("g");
      e.append("rect").attr("width", 12).attr("height", 12).attr("rx", 2);
      e.append("text").attr("x", 18).attr("y", 10);
      return e;
    })
    .attr("transform", (_, i) => `translate(0,${i * LEGEND_ROW})`)
    .call((g) => {
      g.select("rect").attr("fill", (s) => s.color).attr("fill-opacity", (s) => (s.unstable ? 0.4 : 1));
      g.select("text").text(
        (s) => `${s.name} · n = ${fmtInt(s.total)}${s.unstable ? ` (menos de ${MIN_CASES}: proporciones inestables)` : ""}`
      );
    });

  // Axis
  svg.selectAll("g.x-axis").data([null]).join("g").attr("class", "axis x-axis")
    .attr("transform", `translate(${M.left},${H - M.bottom})`)
    .call(d3.axisBottom(x).ticks(5, "%").tickSizeOuter(0))
    .call((g) => g.selectAll(".grid").remove())
    .call((g) => g.selectAll(".tick line").clone().attr("class", "grid").attr("y2", -(cats.length * groupH)));

  // Category groups
  const groups = svg.selectAll("g.p-group")
    .data(cats, ([c]) => `${current.key}-${c}`)
    .join((enter) => {
      const e = enter.append("g").attr("class", "p-group");
      e.append("text").attr("class", "p-cat").attr("x", -8).attr("text-anchor", "end").attr("dy", "0.35em");
      return e;
    })
    .attr("transform", (_, i) => `translate(${M.left},${yGroup(i)})`);
  groups.select(".p-cat").attr("y", (series.length * BAR) / 2).text(([, label]) => label);

  groups.each(function ([c, label]) {
    const items = series.map((s) => ({ s, c, label, v: share(s, c) }));
    const g = d3.select(this);
    g.selectAll("rect.p-bar")
      .data(items, (d) => d.s.key)
      .join("rect")
      .attr("class", "p-bar")
      .attr("y", (_, i) => i * BAR)
      .attr("height", BAR - 2)
      .attr("fill", (d) => d.s.color)
      .attr("fill-opacity", (d) => (d.s.unstable ? 0.4 : 1))
      .on("pointerenter", (event, d) => showTooltip(event, tooltipHtml(d)))
      .on("pointermove", (event) => moveTooltip(event))
      .on("pointerleave", hideTooltip)
      .transition()
      .duration(300)
      .attr("width", (d) => x(d.v ?? 0));
    g.selectAll("text.p-val")
      .data(items, (d) => d.s.key)
      .join("text")
      .attr("class", "p-val")
      .attr("y", (_, i) => i * BAR + (BAR - 2) / 2)
      .attr("dy", "0.35em")
      .text((d) => (d.v == null ? "—" : d3.format(".0%")(d.v)))
      .transition()
      .duration(300)
      .attr("x", (d) => x(d.v ?? 0) + 4);
  });
  console.info(`[perf] profile update ${(performance.now() - t0).toFixed(1)} ms`);
}

function tooltipHtml({ s, c, label, v }) {
  const [from, to] = state.period;
  return `<strong>${s.name}</strong>
    <div class="tt-sub">${current.label}: ${label} · ${from === to ? from : `${from}–${to}`}</div>
    <table>
      <tr><td>Víctimas en la categoría</td><td>${fmtInt(s.counts.get(c))}</td></tr>
      <tr><td>Víctimas con dato</td><td>${fmtInt(s.total)}</td></tr>
      <tr><td>Porcentaje</td><td><b>${v == null ? "—" : d3.format(".1%")(v).replace(".", ",")}</b></td></tr>
    </table>
    ${s.unstable ? `<div class="tt-note">Menos de ${MIN_CASES} víctimas: proporción inestable.</div>` : ""}
    ${to === LAST_YEAR ? `<div class="tt-note">2026: enero–agosto, datos preliminares.</div>` : ""}`;
}
