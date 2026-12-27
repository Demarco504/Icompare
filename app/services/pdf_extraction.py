"""Read embedded text from a single local upload without saving a copy."""

from typing import BinaryIO, Literal

from pydantic import BaseModel, Field, computed_field
from pypdf import PdfReader
from pypdf.errors import DependencyError, FileNotDecryptedError, WrongPasswordError

from app.services.ai_review import Review
from app.services.comparison import PremiumComparison
from app.services.policy_extraction import PolicyField, extract_policy


class PageText(BaseModel):
    page_number: int
    status: Literal["ok", "no_text", "error"]
    text: str = ""


class DocumentText(BaseModel):
    filename: str
    status: Literal["ok", "partial", "no_text", "empty", "encrypted", "invalid", "unreadable"]
    message: str
    pages: list[PageText] = Field(default_factory=list)
    policy: dict[str, PolicyField] | None = None
    ai_review: Review | None = Field(default=None, exclude_if=lambda value: value is None)
    premium_comparison: PremiumComparison | None = Field(default=None, exclude_if=lambda value: value is None)

    @computed_field
    @property
    def page_count(self) -> int:
        return len(self.pages)


def _read_page(reader: PdfReader, number: int) -> PageText:
    try:
        text = reader.pages[number - 1].extract_text()
        if not text.strip():
            return PageText(page_number=number, status="no_text")
        # Malformed font maps can yield lone surrogates that cannot go into JSON.
        text = text.encode("utf-8", errors="replace").decode("utf-8")
        return PageText(page_number=number, status="ok", text=text)
    except Exception:
        # Damaged content streams can raise different parser and codec errors.
        # Keep this page's position so later references still match the PDF.
        return PageText(page_number=number, status="error")


def extract_document(filename: str, stream: BinaryIO) -> DocumentText:
    """Use the PDF's physical page order, starting at 1 for each document."""
    encrypted = "This PDF is locked. Choose a copy without a password."
    try:
        header = stream.read(5)
        if not header:
            return DocumentText(filename=filename, status="empty", message="This file is empty.")
        if not filename.lower().endswith(".pdf") or header != b"%PDF-":
            return DocumentText(
                filename=filename, status="invalid", message="Choose a valid PDF file."
            )
        stream.seek(0)
        with PdfReader(stream) as reader:
            if reader.is_encrypted:
                return DocumentText(filename=filename, status="encrypted", message=encrypted)
            pages = [_read_page(reader, n) for n in range(1, len(reader.pages) + 1)]
    except (DependencyError, FileNotDecryptedError, WrongPasswordError):
        return DocumentText(filename=filename, status="encrypted", message=encrypted)
    except Exception:
        # Do not expose parser details or let a bad PDF discard other files.
        return DocumentText(
            filename=filename, status="unreadable",
            message="We couldn’t open this PDF. It may be damaged. Try another copy.",
        )

    total = len(pages)
    found = sum(page.status == "ok" for page in pages)
    if not total:
        status, message = "empty", "This PDF has no pages."
    elif found:
        status = "ok" if found == total else "partial"
        message = f"Text found on {found} of {total} {'page' if total == 1 else 'pages'}."
    elif any(page.status == "error" for page in pages):
        status, message = "unreadable", "We couldn’t read the text. Try another copy."
    else:
        status = "no_text"
        message = "No text found. The pages may be blank or scanned. Try a PDF with text you can select."
    document = DocumentText(filename=filename, status=status, message=message, pages=pages)
    if found:
        try:
            document.policy = extract_policy(
                ((page.page_number, page.text) for page in pages if page.status == "ok"),
                partial=found != total,
            )
        except Exception:
            # A matching error must not discard the original pages or the rest of the batch.
            document.message += " We couldn’t list the policy details. Check the page text."
    return document
