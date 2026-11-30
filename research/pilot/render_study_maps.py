"""Render the two case-index map thumbnails from the published drainage models (Pillow)."""
import json
from math import cos, radians
from pathlib import Path

from PIL import Image, ImageDraw

DATA = Path(__file__).resolve().parents[2] / "public" / "data"
OUTPUT = DATA.parent / "study-maps"


def polygons(feature):
    geometry = feature["geometry"]
    if geometry["type"] == "Polygon":
        return [geometry["coordinates"]]
    return geometry["coordinates"]


def draw_map(site):
    features = json.loads((DATA / f"{site}-section-drainage.geojson").read_text())["features"]
    areas = [f for f in features if f["properties"]["kind"] == "crossing-catchment"]
    points = [p for area in areas for polygon in polygons(area) for p in polygon[0]]
    west, south = map(min, zip(*points))
    east, north = map(max, zip(*points))
    lon_scale = cos(radians((north + south) / 2))
    size = 480
    scale = (size - 56) / max((east - west) * lon_scale, north - south)

    def project(point):
        return (size / 2 + (point[0] - (west + east) / 2) * lon_scale * scale,
                size / 2 - (point[1] - (south + north) / 2) * scale)

    image = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    # Each area is separate, so internal holes preserve any other underlying geometry.
    for area in sorted(areas, key=lambda f: -f["properties"]["areaKm2"]):
        layer = Image.new("RGBA", image.size)
        pen = ImageDraw.Draw(layer)
        for outer, *holes in polygons(area):
            pen.polygon([project(p) for p in outer], fill="#c5dbcc", outline="#578b71", width=2)
            for hole in holes:
                pen.polygon([project(p) for p in hole], fill=(0, 0, 0, 0))
        image.alpha_composite(layer)
    pen = ImageDraw.Draw(image)
    for f in features:
        kind, geometry = f["properties"]["kind"], f["geometry"]
        if kind in ("upstream-network", "creek", "stream", "section"):
            lines = geometry["coordinates"] if geometry["type"] == "MultiLineString" else [geometry["coordinates"]]
            for line in lines:
                pen.line([project(p) for p in line], fill="#763f2c" if kind == "section" else "#5d9199",
                         width=4 if kind == "section" else 2)
        if kind == "crossing":
            x, y = project(geometry["coordinates"])
            pen.ellipse((x-5, y-5, x+5, y+5), fill="#95462e", outline="#f8f8f0", width=1)
    image.resize((240, 240), Image.Resampling.LANCZOS).save(OUTPUT / f"{site}.png")


if __name__ == "__main__":
    OUTPUT.mkdir(exist_ok=True)
    for study in ("birch", "armley"):
        draw_map(study)
