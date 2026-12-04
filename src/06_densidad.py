"""
06_densidad.py
Aggregate victim coordinates into a ~5.5 km grid for the density layer of V1.

Input:  data/interim/coordenadas.csv        (victim-level, from 01_limpieza.py;
                                             never published)
        data/external/cantones/cantones.shp (INEC, EPSG:32717, full resolution)
        data/processed/canton_anio.csv      (annual totals, conservation check)
Output: data/processed/densidad.csv             anio, celda_lon, celda_lat, victimas
        data/processed/densidad_exclusiones.csv anio, total, en_grilla,
                                                sin_coordenada, fuera_de_canton, suprimidas

Privacy (see docs/data_dictionary.md):
- Only cell centres are written, never a victim's coordinates.
- Cells with fewer than MIN_CELL victims over the WHOLE period are dropped in
  every year. Suppressing per (year, cell) would erase dispersed rural
  violence in every period, including the full one (the brush sums years).

Validation:
- A point is kept only if it falls inside its own recorded canton; the rest
  are excluded and reported (coordinate or canton code is wrong).
- Per year: grid + no coordinate + outside canton + suppressed == total.

Run from anywhere:  python src/06_densidad.py   (after 01 and 03; then run 05)
"""

import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
COORDS_FILE = ROOT / "data" / "interim" / "coordenadas.csv"
SHP_FILE = ROOT / "data" / "external" / "cantones" / "cantones.shp"
TOTALS_FILE = ROOT / "data" / "processed" / "canton_anio.csv"
OUT_FILE = ROOT / "data" / "processed" / "densidad.csv"
EXCL_FILE = ROOT / "data" / "processed" / "densidad_exclusiones.csv"

CELL = 0.05      # cell size in degrees (~5.5 km at the equator). 0.02 (~2.2 km)
                 # suppressed 9.2% of victims (22% in 2014 vs 8% in 2025):
                 # rural, early-period cases; 0.05 suppresses 3.5%.
MIN_CELL = 3     # minimum victims per cell over 2014-2026 (else suppressed)
UTM = "EPSG:32717"


def check(condition: bool, message: str) -> None:
    """Stop the pipeline if a verification fails."""
    if not condition:
        sys.exit(f"[FAIL] {message}")
    print(f"[ok]   {message}")


# ---------------------------------------------------------------------------
# 1. Load and check against the published annual totals
# ---------------------------------------------------------------------------
pts = pd.read_csv(COORDS_FILE, dtype={"codigo_canton": str, "coordenada_x": str, "coordenada_y": str})
totals = pd.read_csv(TOTALS_FILE).groupby("anio")["victimas"].sum()
check(pts.groupby("anio").size().equals(totals), f"coordinate file matches annual totals ({len(pts):,} victims)")

# ---------------------------------------------------------------------------
# 2. Parse ("," or "." decimal separator); 0 or missing = no coordinate
# ---------------------------------------------------------------------------
def parse(s: pd.Series) -> pd.Series:
    return pd.to_numeric(s.str.replace(",", ".", regex=False), errors="coerce")

pts["lon"] = parse(pts["coordenada_x"])
pts["lat"] = parse(pts["coordenada_y"])
has_coord = pts["lon"].notna() & pts["lat"].notna() & (pts["lon"] != 0) & (pts["lat"] != 0)
print(f"[info] without a usable coordinate: {(~has_coord).sum():,}")

# ---------------------------------------------------------------------------
# 3. Point in its own canton (full-resolution polygons, source CRS)
# ---------------------------------------------------------------------------
cantons = gpd.read_file(SHP_FILE)[["code", "geometry"]].set_index("code")
check(cantons.crs == UTM, f"canton layer is in {UTM}")
check(set(pts["codigo_canton"]) <= set(cantons.index), "every recorded canton has a polygon")

p = pts[has_coord]
points = gpd.GeoSeries(gpd.points_from_xy(p["lon"], p["lat"]), index=p.index, crs="EPSG:4326").to_crs(UTM)
own = gpd.GeoSeries(cantons.geometry.reindex(p["codigo_canton"]).values, index=p.index, crs=UTM)
in_canton = pd.Series(False, index=pts.index)
in_canton[p.index] = points.within(own)
outside = has_coord & ~in_canton
print(f"[info] outside their recorded canton: {outside.sum():,}")

# ---------------------------------------------------------------------------
# 4. Grid cells and suppression on the whole-period total
# ---------------------------------------------------------------------------
ok = pts[in_canton].copy()
ok["i"] = np.floor(ok["lon"] / CELL).astype(int)
ok["j"] = np.floor(ok["lat"] / CELL).astype(int)
cell_total = ok.groupby(["i", "j"]).size()
kept_cells = cell_total[cell_total >= MIN_CELL].index
kept = ok.set_index(["i", "j"]).index.isin(kept_cells)
suppressed = pd.Series(False, index=pts.index)
suppressed[ok.index[~kept]] = True
print(f"[info] cells: {len(cell_total):,}, kept: {len(kept_cells):,}; "
      f"victims suppressed (cell total < {MIN_CELL}): {suppressed.sum():,}")

grid = (ok[kept].groupby(["anio", "i", "j"]).size().rename("victimas").reset_index())
grid["celda_lon"] = ((grid["i"] + 0.5) * CELL).round(4)
grid["celda_lat"] = ((grid["j"] + 0.5) * CELL).round(4)
grid = grid[["anio", "celda_lon", "celda_lat", "victimas"]].sort_values(["anio", "celda_lon", "celda_lat"])

# ---------------------------------------------------------------------------
# 5. Conservation check per year and exclusion report
# ---------------------------------------------------------------------------
excl = pd.DataFrame({
    "total": totals,
    "en_grilla": grid.groupby("anio")["victimas"].sum(),
    "sin_coordenada": (~has_coord).groupby(pts["anio"]).sum(),
    "fuera_de_canton": outside.groupby(pts["anio"]).sum(),
    "suprimidas": suppressed.groupby(pts["anio"]).sum(),
}).fillna(0).astype(int)
excl.index.name = "anio"
check((excl["en_grilla"] + excl["sin_coordenada"] + excl["fuera_de_canton"] + excl["suprimidas"]).equals(excl["total"]),
      "every year: grid + no coordinate + outside canton + suppressed == total")
check(not any(c.startswith("coordenada") for c in grid.columns), "no raw coordinate column in the output")
on_centres = np.allclose(((grid["celda_lon"] / CELL) - 0.5).round(), (grid["celda_lon"] / CELL) - 0.5)
check(on_centres, "every published longitude is a cell centre")
check(grid.groupby(["celda_lon", "celda_lat"])["victimas"].sum().ge(MIN_CELL).all(),
      f"every published cell has >= {MIN_CELL} victims over the period")

print("\n[info] exclusions by year:")
print(excl.assign(pct_en_grilla=(100 * excl["en_grilla"] / excl["total"]).round(1)).to_string())

grid.to_csv(OUT_FILE, index=False, encoding="utf-8", lineterminator="\n")
excl.to_csv(EXCL_FILE, encoding="utf-8", lineterminator="\n")
print(f"\nSaved {OUT_FILE.relative_to(ROOT)} ({len(grid):,} rows, {OUT_FILE.stat().st_size / 1024:,.0f} KB)")
print(f"Saved {EXCL_FILE.relative_to(ROOT)}")
