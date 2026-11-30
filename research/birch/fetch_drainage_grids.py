"""Fetch only the portions of the HydroSHEDS v2 COGs needed for this crossing."""
import argparse
from pathlib import Path

import rasterio
from rasterio.windows import Window, from_bounds

SOURCE = "https://data.hydrosheds.org/file/hydrosheds-v2/{kind}/1s/n50w110_{kind}_1s_v2r0.tif"
# The direction window has a large margin around the independent WSC gross basin.
# The build rejects any watershed which touches this work window.
BOUNDS = {"DIR": (-104.70, 51.04, -103.55, 51.95),
          "ACC": (-103.88, 51.74, -103.865, 51.755)}


def fetch(directory):
    directory.mkdir(parents=True, exist_ok=True)
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR",
                      GDAL_HTTP_CONNECTTIMEOUT="20", GDAL_HTTP_TIMEOUT="90"):
        for kind, bounds in BOUNDS.items():
            with rasterio.open(SOURCE.format(kind=kind)) as src:
                raw = from_bounds(*bounds, transform=src.transform)
                window = Window(round(raw.col_off), round(raw.row_off), round(raw.width), round(raw.height))
                data = src.read(1, window=window)
                with rasterio.open(directory / f"{kind}.tif", "w", driver="GTiff",
                                   width=data.shape[1], height=data.shape[0], count=1,
                                   crs=src.crs, transform=src.window_transform(window),
                                   dtype=data.dtype, compress="deflate", nodata=src.nodata) as dst:
                    dst.write(data, 1)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    fetch(parser.parse_args().directory)
