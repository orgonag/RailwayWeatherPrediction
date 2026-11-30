"""Read a bounded public Facebook Page photo in memory for human review."""

import os
from http.client import HTTPException
import re
import shutil
import struct
import subprocess
import time
from urllib.error import HTTPError
from urllib.parse import urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

MAX_BYTES = 2_000_000
MAX_PIXELS = 6_000_000
MAX_EDGE = 4096
MAX_PHOTOS = 4


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, hdrs, newurl):
        # Inspect each redirect before opening it. urllib must never follow on its own.
        return None


def allowed_image_url(url):
    if not isinstance(url, str) or len(url) > 8192 or any(ord(c) < 33 for c in url):
        return False
    try:
        parts = urlsplit(url)
        return (parts.scheme == 'https' and parts.username is None and parts.password is None
                and parts.port in (None, 443) and not parts.fragment
                and re.fullmatch(r'(?:[a-z0-9-]+\.)+fbcdn\.net', parts.hostname or '') is not None)
    except ValueError:
        return False


def small_image(body, mime):
    """Reject mismatched formats and oversized raster dimensions before OCR decoding."""
    if mime == 'image/png' and body.startswith(b'\x89PNG\r\n\x1a\n') and body[12:16] == b'IHDR' and len(body) >= 24:
        width, height = struct.unpack_from('>II', body, 16)
    elif mime == 'image/jpeg' and body.startswith(b'\xff\xd8'):
        pos = 2
        while pos + 4 <= len(body) and body[pos] == 255:
            if body[pos + 1] == 255:
                pos += 1
                continue
            marker = body[pos + 1]
            length = int.from_bytes(body[pos + 2:pos + 4], 'big')
            if length < 2 or pos + 2 + length > len(body) or marker in (0xDA, 0xD9):
                return False
            if marker in (0xC0, 0xC1, 0xC2):
                if length < 8:
                    return False
                height, width = struct.unpack_from('>HH', body, pos + 5)
                break
            pos += length + 2
        else:
            return False
    else:
        return False
    return 0 < width <= MAX_EDGE and 0 < height <= MAX_EDGE and width * height <= MAX_PIXELS


def photo_bytes(url, opener=None):
    opener = opener or build_opener(NoRedirect())
    deadline = time.monotonic() + 6
    for _ in range(3):
        if not allowed_image_url(url) or time.monotonic() >= deadline:
            return None
        # No authorization, cookie or referer is attached to this separate media request.
        request = Request(url, headers={'Accept': 'image/jpeg,image/png'})
        try:
            response = opener.open(request, timeout=min(3, max(0.1, deadline - time.monotonic())))
        except HTTPError as error:
            try:
                if error.code not in (301, 302, 303, 307, 308) or not error.headers or not error.headers.get('Location'):
                    return None
                url = urljoin(url, error.headers['Location'])
            finally:
                error.close()
            continue
        with response:
            mime = response.headers.get_content_type()
            if (mime not in ('image/png', 'image/jpeg') or response.status != 200
                or int(response.headers.get('Content-Length') or 0) > MAX_BYTES):
                return None
            image = bytearray()
            while len(image) <= MAX_BYTES and time.monotonic() < deadline:
                chunk = response.read1(min(65536, MAX_BYTES + 1 - len(image)))
                if not chunk:
                    return bytes(image) if small_image(image, mime) else None
                image.extend(chunk)
            return None
    return None


def read_photo(url):
    engine = shutil.which('tesseract')
    if not engine:
        return None
    try:
        image = photo_bytes(url)
        if image is None:
            return None
        # Keep data off disk and API secrets out of the engine's environment.
        env = {key: os.environ[key] for key in ('PATH', 'LANG', 'TESSDATA_PREFIX') if key in os.environ}
        env['OMP_THREAD_LIMIT'] = '1'
        result = subprocess.run([engine, 'stdin', 'stdout', '-l', 'eng', '--psm', '6'], input=image, env=env,
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=6, check=False)
        if result.returncode != 0:
            return None
        return result.stdout[:24000].decode('utf-8', 'replace')
    except (OSError, ValueError, HTTPException, subprocess.TimeoutExpired):
        # Do not surface exceptions: network errors can carry a signed media URL.
        return None
