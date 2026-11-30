import json
import shutil
import struct
import sys
import unittest
from datetime import datetime, timedelta, timezone
from email.message import Message
from io import BytesIO
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.error import HTTPError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import birch_page_ocr as ocr
import search_birch_social as search

NOTICE = (Path(__file__).parent / 'fixtures/synthetic-road-notice.png').read_bytes()
URL = 'https://scontent.example.fbcdn.net/demo/photo?sig=transient-fixture'
START = datetime(2030, 5, 1, 6, tzinfo=timezone.utc)
END = START + timedelta(days=1)
SRC = 'https://www.facebook.com/example/posts/exampleOriginal'


class Response(BytesIO):
    def __init__(self, body, mime='image/png', size=None):
        super().__init__(body)
        self.headers = Message()
        self.headers['Content-Type'] = mime
        if size is not None:
            self.headers['Content-Length'] = str(size)
        self.status = 200


def page_post(**fields):
    return {'from': {'id': '64'}, 'privacy': {'value': 'EVERYONE'}, 'is_published': True,
            'permalink_url': SRC, 'created_time': search.iso(START),
            'attachments': {'data': [{'media_type': 'photo', 'media': {'image': {'src': URL}}}]}, **fields}


def collect(posts, reader=None):
    get = Mock(return_value={'data': posts})
    pages = list(search.facebook_pages(get, START, END, 'test-token', ['64'], 2, photo_reader=reader))
    return get.call_args[0][1]['fields'], [candidate for _, batch, _ in pages for candidate in batch]


class PagePhotoTests(unittest.TestCase):
    def test_exact_https_hosts_redirects_and_no_bearer(self):
        for url in ('https://scontent.fbcdn.net.evil.test/p', 'https://127.0.0.1/p', 'http://s.fbcdn.net/x',
                    'https://me@s.fbcdn.net/x', 'https://@s.fbcdn.net/x', 'https://s.fbcdn.net:444/x'):
            self.assertFalse(ocr.allowed_image_url(url))
        reader = Mock()
        reader.open.side_effect = [HTTPError(URL, 302, 'redirect', {'Location': 'https://elsewhere.test/'}, None)]
        self.assertIsNone(ocr.photo_bytes(URL, reader))
        self.assertEqual(reader.open.call_count, 1)
        reader.open.reset_mock()
        reader.open.side_effect = [HTTPError(URL, 302, 'redirect', {'Location': '/other-photo'}, None), Response(NOTICE)]
        self.assertEqual(ocr.photo_bytes(URL, reader), NOTICE)
        self.assertTrue(all(not req.has_header('Authorization') and not req.has_header('Cookie')
                            for ((req,), _) in reader.open.call_args_list))
        self.assertEqual(ocr.photo_bytes('https://s.fbcdn.net:bad/p', reader), None)

    def test_byte_type_and_pixel_limits(self):
        huge = NOTICE[:16] + struct.pack('>II', 5000, 5000) + NOTICE[24:]
        for body, mime, size in ((b'<html>', 'image/png', None), (NOTICE, 'application/octet-stream', None),
                                 (NOTICE, 'image/png', ocr.MAX_BYTES + 1), (huge, 'image/png', None),
                                 (NOTICE + b'0' * ocr.MAX_BYTES, 'image/png', None)):
            opener = Mock()
            opener.open.return_value = Response(body, mime, size)
            self.assertIsNone(ocr.photo_bytes(URL, opener))
        # Standard baseline JPEG start-of-frame records carry height, then width.
        frame = b'\xff\xd8\xff\xc0\x00\x0b\x08\x00\x11\x00\x17\x01\x01\x11\x00'
        self.assertTrue(ocr.small_image(frame, 'image/jpeg'))
        self.assertFalse(ocr.small_image(frame[:-3], 'image/jpeg'))

    def test_manual_fallback_and_private_posts_never_read_photos(self):
        fields, records = collect([page_post()])
        self.assertNotIn('media_type,media', fields)
        self.assertIn('Read the attached image', records[0]['reason'])
        reader = Mock(return_value=None)
        fields, records = collect([page_post(privacy={'value': 'CUSTOM'}), page_post(is_hidden=True),
                                   page_post(is_published=False), page_post(created_time=search.iso(END)),
                                   page_post(**{'from': {'id': 'other'}}), page_post()], reader)
        self.assertIn('media_type,media', fields)
        reader.assert_called_once_with(URL)
        self.assertIn('OCR unavailable', records[0]['reason'])
        self.assertNotIn('transient-fixture', json.dumps(records))

    def test_ocr_only_queues_known_geo_hint_and_review(self):
        reader = Mock(return_value='Extra fixture words. Flooding near a fictional site.')
        with patch.object(search, 'PLACES', ('Fictional Site',)):
            _, records = collect([page_post()], reader)
        self.assertIn('Image OCR found water', records[0]['reason'])
        self.assertEqual(records[0]['mentionedPlace'], 'Fictional Site')
        self.assertNotIn('sceneCoordinates', records[0])
        self.assertNotIn('Extra fixture', json.dumps(records))
        self.assertNotIn('transient-fixture', json.dumps(records))

    def test_global_budget_includes_failing_attempts(self):
        reader = Mock(return_value=None)
        _, records = collect([page_post(permalink_url=SRC + str(i)) for i in range(9)], reader)
        self.assertEqual(reader.call_count, ocr.MAX_PHOTOS)
        self.assertEqual(len(records), 9)
        self.assertIn('Read the attached image', records[-1]['reason'])

    @unittest.skipUnless(shutil.which('tesseract'), 'Install Tesseract with English data to run the native OCR check')
    def test_real_engine_detects_flood_report_in_invented_notice(self):
        opener = Mock()
        opener.open.return_value = Response(NOTICE)
        with patch.object(ocr, 'build_opener', return_value=opener):
            _, records = collect([page_post()], ocr.read_photo)
        self.assertIn('Image OCR found water', records[0]['reason'])
        self.assertNotIn('TEST ROAD BULLETIN', json.dumps(records))
        self.assertNotIn('transient-fixture', json.dumps(records))
        self.assertNotIn('scope', records[0])


if __name__ == '__main__':
    unittest.main()
