"""Run with .venv/bin/python -m unittest discover -s tests."""

import asyncio
from io import BytesIO
import json
import unittest
from unittest.mock import patch

from app.main import app
from app.services.pdf_extraction import extract_document
from tests.pdf_samples import make_pdf


def read(data: bytes):
    return extract_document("sample.pdf", BytesIO(data))


class ExtractionTests(unittest.TestCase):
    def test_all_pages_in_order(self):
        doc = read(make_pdf("Page A", "Page B", "End"))
        self.assertEqual(doc.status, "ok")
        self.assertEqual(doc.page_count, 3)
        self.assertEqual([(p.page_number, p.text) for p in doc.pages],
                         [(1, "Page A"), (2, "Page B"), (3, "End")])

    def test_page_failures_keep_numbers(self):
        doc = read(make_pdf("Start", ":broken", "", ":image", "End"))
        self.assertEqual(doc.status, "partial")
        self.assertEqual([p.status for p in doc.pages],
                         ["ok", "error", "no_text", "no_text", "ok"])
        self.assertEqual(doc.pages[-1].page_number, 5)
        self.assertEqual(doc.pages[-1].text, "End")
        self.assertEqual([p.text for p in doc.pages[1:4]], ["", "", ""])

    def test_unreadable_page_is_not_blank(self):
        doc = read(make_pdf(":broken"))
        self.assertEqual(doc.status, "unreadable")
        self.assertEqual(doc.pages[0].status, "error")

    def test_image_only(self):
        doc = read(make_pdf(":image", ":image"))
        self.assertEqual(doc.status, "no_text")
        self.assertEqual(doc.page_count, 2)
        self.assertTrue(all(not p.text for p in doc.pages))

    def test_blank_page(self):
        doc = read(make_pdf(""))
        self.assertEqual(doc.status, "no_text")
        self.assertEqual(doc.pages[0].page_number, 1)

    def test_zero_bytes_and_no_pages(self):
        for data in (b"", make_pdf()):
            doc = read(data)
            self.assertEqual(doc.status, "empty")
            self.assertEqual(doc.pages, [])

    def test_encrypted(self):
        doc = read(make_pdf("Private text", encrypted=True))
        self.assertEqual(doc.status, "encrypted")
        self.assertEqual(doc.pages, [])
        self.assertNotIn("Private text", doc.model_dump_json())

    def test_non_pdf(self):
        self.assertEqual(read(b"plain text").status, "invalid")
        doc = extract_document("wrong.txt", BytesIO(make_pdf("text")))
        self.assertEqual(doc.status, "invalid")


async def post_files(files, *, ai_review=False, timeout=10):
    """Send a multipart request directly through FastAPI without another HTTP client."""
    parts = []
    if ai_review:
        parts.append(b'--sample\r\nContent-Disposition: form-data; name="ai_review"\r\n\r\ntrue\r\n')
    for name, data in files:
        parts.append((
            f'--sample\r\nContent-Disposition: form-data; name="files"; filename="{name}"\r\n'
            'Content-Type: application/pdf\r\n\r\n'
        ).encode() + data + b"\r\n")
    body = b"".join(parts) + b"--sample--\r\n"
    scope = {
        "type": "http", "asgi": {"version": "3.0", "spec_version": "2.4"},
        "method": "POST", "path": "/api/extract", "query_string": b"",
        "headers": [(b"content-type", b"multipart/form-data; boundary=sample")],
    }
    sent = []
    chunks = iter(body[i:i + 65536] for i in range(0, len(body), 65536))

    async def receive():
        chunk = next(chunks, b"")
        return {"type": "http.request", "body": chunk, "more_body": bool(chunk)}

    async def send(message):
        sent.append(message)

    await asyncio.wait_for(app(scope, receive, send), timeout=timeout)
    return sent[0]["status"], dict(sent[0]["headers"]), json.loads(sent[1]["body"])


class UploadTests(unittest.IsolatedAsyncioTestCase):
    async def test_mixed_batch(self):
        files = [
            ("same.pdf", make_pdf("First", "Second")),
            ("damaged.pdf", b"%PDF-1.7\ntruncated"),
            ("locked.pdf", make_pdf("Private", encrypted=True)),
            ("empty.pdf", b""),
            ("scan.pdf", make_pdf(":image")),
            ("same.pdf", make_pdf("Last")),
        ]
        status, headers, response = await post_files(files)
        self.assertEqual(status, 200)
        self.assertEqual(headers[b"cache-control"], b"no-store")
        docs = response["documents"]
        self.assertEqual([d["filename"] for d in docs], [name for name, _ in files])
        self.assertEqual([d["status"] for d in docs],
                         ["ok", "unreadable", "encrypted", "empty", "no_text", "ok"])
        self.assertEqual(docs[0]["page_count"], 2)
        self.assertEqual(docs[0]["pages"][1]["text"], "Second")
        self.assertEqual(docs[-1]["pages"], [{"page_number": 1, "text": "Last", "status": "ok"}])

    async def test_request_uploads_closed(self):
        # Include a large invalid file to exercise temporary disk buffering.
        with patch("app.main.extract_document", wraps=extract_document) as extract:
            status, _, _ = await post_files([
                ("large.pdf", b"x" * 2_000_000), ("good.pdf", make_pdf("Hello"))
            ])
        self.assertEqual(status, 200)
        self.assertEqual(extract.call_count, 2)
        for call in extract.call_args_list:
            self.assertTrue(call.args[1].closed)

    async def test_no_files(self):
        status, _, _ = await post_files([])
        self.assertEqual(status, 422)
