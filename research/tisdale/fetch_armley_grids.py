"""Extract the full-resolution Armley window from the two public HydroSHEDS v2 COGs."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import time

import rasterio
from rasterio.windows import Window, from_bounds, intersect

SOURCE = 'https://data.hydrosheds.org/file/hydrosheds-v2/{kind}/1s/n50w110_{kind}_1s_v2r0.tif'
BOUNDS = {'DIR': (-106.1, 52.15, -103.87, 53.45), 'ACC': (-104.105, 53.09, -103.99, 53.18)}


def read_range(url, bounds):
    start, stop = bounds
    length = stop - start
    # The public CDN can return a full response to a range request. Bound each
    # transfer and retry transient failures without accepting any unverified bytes.
    for attempt in range(4):
        response = subprocess.run(['curl', '--fail', '--silent', '--show-error', '--location',
                                   '--max-time', '60', '--range', f'{start}-{stop-1}',
                                   '--max-filesize', str(length), '--write-out', '%{response_code}', url],
                                  capture_output=True)
        if response.returncode == 0 and response.stdout[-3:] == b'206' and len(response.stdout) == length + 3:
            return response.stdout[:-3]
        if attempt < 3:
            time.sleep(attempt + 1)
    raise ValueError(f'Public provider did not return bytes {start}-{stop-1} from {url}.')


def fetch_grid(directory, kind):
    url = SOURCE.format(kind=kind)
    with TemporaryDirectory(dir=directory) as temp:
        sparse = Path(temp) / 'window-input.tif'
        # Both source COGs keep their full-resolution tile indexes in this header.
        sparse.write_bytes(read_range(url, (0, 262144)))
        with rasterio.open(sparse) as index:
            raw = from_bounds(*BOUNDS[kind], transform=index.transform)
            window = Window(*(round(n) for n in (raw.col_off, raw.row_off, raw.width, raw.height)))
            pieces = []
            for (row, col), block in index.block_windows(1):
                if intersect(window, block):
                    position = int(index.get_tag_item(f'BLOCK_OFFSET_{col}_{row}', 'TIFF', 1))
                    size = index.block_size(1, row, col)
                    if position <= 0 or size <= 0:
                        raise ValueError('Missing full-resolution block index.')
                    pieces.append((position, position + size))
        ranges = []
        for start, stop in sorted(pieces):
            if ranges and start - ranges[-1][1] <= 16 and stop - ranges[-1][0] < 4_000_000:
                ranges[-1] = (ranges[-1][0], stop)
            else:
                ranges.append((start, stop))
        with sparse.open('r+b') as handle, ThreadPoolExecutor(max_workers=3) as pool:
            for (start, _), data in zip(ranges, pool.map(lambda b: read_range(url, b), ranges), strict=True):
                handle.seek(start)
                handle.write(data)
        with rasterio.open(sparse) as src:
            data = src.read(1, window=window)
            with rasterio.open(directory / f'{kind}.tif', 'w', driver='GTiff', count=1,
                               width=data.shape[1], height=data.shape[0], dtype=data.dtype,
                               transform=src.window_transform(window), crs=src.crs, nodata=src.nodata,
                               compress='deflate') as dst:
                dst.write(data, 1)
        print(f'{kind}: {len(pieces)} full-resolution tiles for {data.shape[0]} by {data.shape[1]} cells.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    target = parser.parse_args().directory
    target.mkdir(parents=True, exist_ok=True)
    for layer in ('ACC', 'DIR'):
        fetch_grid(target, layer)
