"""Serve the CyberVibeCheck interface and process PDFs locally."""

from contextlib import asynccontextmanager
from hashlib import sha256
from pathlib import Path
import re

from fastapi import FastAPI, Form, Response, UploadFile
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles

from app.services.ai_review import review_pages
from app.services.comparison import compare_premiums
from app.services.ollama import ollama
from app.services.pdf_extraction import DocumentText, extract_document
from app.services.summary import SummaryRequest, summarize


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        yield
    finally:
        ollama.stop()


APP_DIR = Path(__file__).resolve().parent
app = FastAPI(title="CyberVibeCheck", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
app.mount("/static", StaticFiles(directory=APP_DIR / "static"), name="static")


@app.get("/")
def index() -> HTMLResponse:
    # The server stays open while local JS/CSS files change. Refresh the
    # entry page and give each changed asset a new browser cache key.
    def versioned(match: re.Match) -> str:
        path = match[0]
        digest = sha256((APP_DIR / path.lstrip("/")).read_bytes()).hexdigest()[:16]
        return f"{path}?v={digest}"

    html = (APP_DIR / "templates" / "index.html").read_text(encoding="utf-8")
    html = re.sub(r'/static/[\w-]+\.(?:js|css|svg)(?=")', versioned, html)
    return HTMLResponse(html, headers={"Cache-Control": "no-store"})


@app.post("/api/summary")
def policy_summary(body: SummaryRequest, response: Response):
    response.headers["Cache-Control"] = "no-store"
    return summarize(body)


@app.post("/api/extract")
def extract(files: list[UploadFile], response: Response,
            ai_review: bool = Form(False)) -> dict[str, list[DocumentText]]:
    """Read the request's temporary uploads in order on a worker thread."""
    response.headers["Cache-Control"] = "no-store"
    documents = []
    for upload in files:
        # Release even a disk-backed temporary file as soon as it has been read.
        with upload.file as stream:
            documents.append(extract_document(upload.filename or "", stream))
    for document in documents:
        if ai_review:
            document.ai_review = review_pages(document.pages, document.policy)
        if document.policy:
            try:
                document.premium_comparison = compare_premiums(
                    document.policy["annual_premium"],
                    {p.page_number: p.text for p in document.pages if p.status == "ok"},
                )
            except Exception:
                document.message += " We couldn’t work out the cost. Check the PDF."
    return {"documents": documents}
