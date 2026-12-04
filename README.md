# Cantón a Cantón

**Visualizing the Geographic Shift of Intentional Homicides in Ecuador (2014–2026)**

Interactive visualization of intentional homicide victims by canton (221 cantons), January 2014 – August 2026. Course project for Data Visualization (ECMC-COM-1128, 2026SEM02), designed with Munzner's nested model.

**Analytical question:** which cantons escalated in homicidal violence between the base period (2014–2018) and the recent period (2021–2026), when did the escalation start, and how does the profile of their victims differ from the national pattern?

## The prototype

| View | What it shows | Requirement |
|---|---|---|
| V1 Map | Three metrics: rate per 100k in the brushed period (sequential reds), change vs. 2014–2018 (diverging), or density of homicides (heatmap: kernel density over ~5.5 km grid cells, victims per year per 100 km²; where homicides happen, not the risk per inhabitant). Hatching = fewer than 20 victims (unstable rate); white = true zero; the density layer is faded with a warning when fewer than 80% of the period's victims have a usable coordinate. Galápagos inset at the same scale. Zoom/pan. | R2, R5 |
| V2 Monthly timeline | 3-month annualized rate per 100k: national line in gray, selected cantons in color; 2026 dashed (preliminary). The brush (snapped to whole years) sets the period for V1 and V4. | R1, R5 |
| V3 Slope chart | Base vs. recent rate for every canton on a common symlog scale, with the national line. Faint lines rest on fewer than 20 victims. | R2, R3 |
| V4 Victim profile | Share of victims by weapon, age group, presumed motive (police) and area: national vs. each selected canton, over the brushed period. | R4 |

Coordination: clicking a canton in V1 or V3 selects it in every view (max. 5, Okabe-Ito colors kept per slot). One shared state (`app/js/state.js`) broadcasts `selection`, `period`, `metric` and `full` events with `d3.dispatch`; views never modify each other. Every view has a full-screen button.

Stack: static HTML + ES modules + D3 v7.9.0 + topojson-client v3.1.0 (pinned, from jsDelivr). No build step.

## Run locally

```bash
cd app
python -m http.server 8000
# open http://localhost:8000
```

A local server is required: `fetch` does not work from `file://`.

Deployment: `.github/workflows/pages.yml` publishes `app/` to GitHub Pages on every push to `main` that touches `app/` (enable *Settings → Pages → Source: GitHub Actions* once).

## Reproduce the data

Raw data are not in the repository (`data/raw/` is git-ignored).

1. Download from the Ministerio del Interior open data portal ([datosabiertos.gob.ec/dataset/homicidios-intencionales](https://www.datosabiertos.gob.ec/dataset/homicidios-intencionales)) into `data/raw/`:
   - `mdi_homicidiosintencionales_pm_2014_2025.xlsx`
   - `mdi_homicidiosintencionales_pm_2026_enero_agosto.xlsx`
   - data dictionaries `dd_2025.xlsx`, `dd_historica.xlsx` (reference only)
2. Download the INEC canton layer (`cantones` shapefile, [INEC Geoportal](https://geonode.inec.gob.ec/)) into `data/external/cantones/`. The INEC population projections (rev. 2024) are already in `data/external/`.
3. Run the pipeline (Python 3, `pip install -r requirements.txt`; step 4 also needs Node.js for a pinned mapshaper via `npx`):

```bash
python src/01_limpieza.py     # clean + merge victim records -> data/interim/ (git-ignored)
python src/02_poblacion.py    # population by canton-year with DPA codes
python src/03_agregados.py    # aggregates for the views (checks yearly totals)
python src/04_geometrias.py   # simplified TopoJSON (mainland + Galápagos)
python src/06_densidad.py     # ~5.5 km density grid from coordinates (run before 05)
python src/05_app_data.py     # copy publishable aggregates to app/data/
```

Every script stops with `[FAIL]` if a check fails (e.g. yearly totals: 1,310 in 2014 … 9,283 in 2025; 5,676 in Jan–Aug 2026).

## Repository

```
app/          prototype (index.html, css/, js/state.js, js/views/{map,timeline,slope,profile}.js, data/)
data/         raw/ (ignored), external/ (INEC), processed/ (published aggregates)
docs/         data_dictionary.md, sources.md, paper_notas.md
notebooks/    exploration (profiling, file comparison)
src/          reproducible pipeline 01–06
```

## Data ethics

Only aggregates are published: by canton (month, year or category) and, for the density layer, victims per ~5.5 km grid cell and year, with cells under 3 victims over 2014–2026 suppressed. Raw coordinates, individual records and personal attributes never leave `data/raw/` and `data/interim/`; `src/05_app_data.py` refuses files with individual-level columns. The motive is a **police presumption** at the time of recording, not a judicial finding, and is labelled as such. 2026 data are partial (January–August) and preliminary.

See `docs/data_dictionary.md` for cleaning decisions and groupings, and `docs/sources.md` for sources.
