"""Prepare policy lines for matching without changing the extracted pages."""

from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
import re

from pydantic import BaseModel


class Source(BaseModel):
    page_number: int
    quote: str
    heading: str = ""
    offset: int


@dataclass
class Passage:
    """Each part points to one contiguous span on one original page."""

    sources: list[Source]

    @property
    def quote(self) -> str:
        return "\n".join(part.quote for part in self.sources)

    def under(self, heading: str):
        self.sources[0].heading = heading

    def matches(self, pages: dict[int, str]) -> bool:
        """Check physical locations, including split sentences and schedule headers."""
        for part in self.sources:
            text = pages.get(part.page_number)
            if (text is None or part.offset < 0 or not part.quote.strip()
                    or not text.startswith(part.quote, part.offset)
                    or (part.heading and text.rfind(part.heading, 0, part.offset) < 0)):
                return False
        return bool(self.sources)


MONTH = (r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|"
         r"Jul(?:y)?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?")
DAY = r"\d{1,2}(?:st|nd|rd|th)?"
DATE = re.compile(
    rf"\b(?:\d{{4}}[-/.]\d{{1,2}}[-/.]\d{{1,2}}|\d{{1,2}}[-/.]\d{{1,2}}[-/.]\d{{4}}|"
    rf"{MONTH}\s+{DAY},?\s+\d{{4}}|{DAY}\s+{MONTH},?\s+\d{{4}})\b", re.I
)
PAGE_MARK = re.compile(
    r"\bpage\s*\d+\s*(?:of|/)\s*\d+\b|^(?:page\s*)?\d+\s+of\s+\d+$|"
    r"^page\s+\d+$|^\d+\s*/\s*\d+$|(?:^|\s)[|–—-]\s*page\s*\d+$|"
    r"^(?:copyright\b|©|all rights reserved\b|confidential(?:$|[ |—-]+(?:page|document|policy))|form (?:no\.?|number)\s)", re.I
)
STRUCTURAL = re.compile(
    r"^(?:(?:policy |general )?exclusions?|definitions|claims?(?: requirements| reporting)?|"
    r"(?:minimum )?security (?:conditions|requirements)|(?:individual )?coverage limits?|"
    r"(?:coverage|insuring agreement)\b.*(?:limit|deductible|retention|status).*)$", re.I
)
# Recurrence at the edge of a page alone cannot disqualify a quoted rate,
# benefit, condition or change. Explicit page furniture is removed separately.
MATERIAL = re.compile(
    r"[$£€]|\b(?:USD|CAD|AUD|GBP|EUR)\s*\d|\b(?:amendments?|endorsements?|rider|"
    r"superseded|replaced|included|excluded|covered|waiting period)\b|"
    r"^policy (?:number|no\.?|id)\s*[:=]", re.I
)
CONTINUATION = re.compile(
    r"^(?:only if|only when|unless|if|except|subject to|provided that|excluding|within|"
    r"no later than|as soon as|after discovery|following discovery|from the date)\b", re.I
)
PROSE = re.compile(
    r"\b(?:must|shall|agree|notify|notification|report|submit|give|provide|cooperate|"
    r"maintain|keep|required|loss(?:es)?|arising|resulting|caused|excluded|does not cover|"
    r"do not cover|excludes?|expenses|damages|coverage for|waiting period of)\b", re.I
)
ITEM = re.compile(r"^(?:[•*\-–▪]|\(?[\da-zA-Z]{1,3}[.)])\s+")
EVENT_BASIS = r"(?:per|each|for each) (?:(?:covered|insured) )?(?:claim|event|occurrence|incident|loss)"
BOUNDARY = re.compile(
    r"^(?:policy|claims?|insurer|effective|expiration|deductible|premium|waiting period|"
    r"definitions?|security requirements|conditions|section|exclusions?|coverage limits?)\b", re.I
)


def _wraps(previous: str, line: str, across_pages: bool) -> bool:
    if "|" in line or "|" in previous or previous.casefold().endswith("n/a"):
        return False
    if re.match(r"^(?:[$€£]|(?:USD|CAD|AUD|GBP|EUR)\s*\d)", line, re.I):
        if re.search(r"\bcovers\b.+\bup to$", previous, re.I):
            return True
        if re.search(r"\b(?:premium|cost) for (?:this|the|your) policy(?: year| period| term)? "
                     r"(?:is|will be|shall be)$", previous, re.I):
            return True
        if not across_pages and re.search(
                r"\b(?:premium|cost|deductible|retention|(?:sub[ -]?)?limit) (?:is|will be|shall be)$",
                previous, re.I):
            return True
    if (not across_pages and re.search(r"\d$", previous)
            and re.fullmatch(rf"{EVENT_BASIS}\.?", line, re.I)):
        return True
    if not across_pages and DATE.search(previous) and DATE.search(line):
        if re.match(r"^(?:(?:to|through|until)\b|[-–—])", line, re.I):
            return True
        if re.search(r"(?:\bto|through|until|[-–—])\s*:?$", previous, re.I) and DATE.match(line):
            return True
    if (not across_pages and DATE.match(line) and not DATE.search(previous)
            and re.match(r"(?:policy )?(?:term|period|effective|start|expiration|expiry|end|expires)\b", previous, re.I)
            and re.search(r"\b(?:from|to|until|at|midnight|local time|[ap]\.?m\.?)\s*$|\d:\d{2}$", previous, re.I)):
        return True
    if ITEM.match(line) or STRUCTURAL.fullmatch(line) or previous.endswith(":"):
        return False
    if (re.search(r"\b(?:are|is)$", previous, re.I)
            and re.match(r"^(?:expressly )?(?:excluded|not covered)\b", line, re.I)):
        return True
    if CONTINUATION.match(line):
        return not across_pages or (not previous.endswith((".", "!", "?")) and bool(PROSE.search(previous)))
    if previous.endswith((".", "!", "?", ";")) or ":" in line:
        return False
    if re.search(r"\s(?:the|an?|any|and|or|by|of|in|for|to|within|from|with)$", previous, re.I):
        return bool(PROSE.search(previous) or line[0].islower())
    if BOUNDARY.match(line):
        return False
    if not line[0].islower() and not re.match(r"^\d+\s+(?:hours?|days?|weeks?)\b", line, re.I):
        return False
    return bool(PROSE.search(previous) or (ITEM.match(previous) and not across_pages))


def _body_rows(text: str) -> list[re.Match]:
    lines = list(re.finditer(r"[^\S\r\n]*\S[^\r\n]*", text))
    return [row for i, row in enumerate(lines)
            if not ((i < 2 or i >= len(lines) - 2) and PAGE_MARK.search(row[0].strip()))]


def _repeated_key(raw: str) -> str:
    return re.sub(r"\s+", " ", raw).strip().casefold()


def passages(pages: Iterable[tuple[int, str]], inline: re.Pattern) -> list[list[Passage]]:
    """Skip running headers and footers for matching only, then join wrapped prose."""
    pages = list(pages)
    rows = [_body_rows(text) for _, text in pages]
    repeated = Counter(
        (i == 0, _repeated_key(lines[i][0])) for lines in rows if len(lines) >= 3 for i in (0, -1)
    )
    result = []
    last = None
    for (number, text), lines in zip(pages, rows):
        current = []
        result.append(current)
        for i, row in enumerate(lines):
            raw = row[0].strip()
            if (len(lines) >= 3 and i in (0, len(lines) - 1) and repeated[i == 0, _repeated_key(raw)] >= 2
                    and len(raw) <= 130 and not raw.endswith(":") and not STRUCTURAL.fullmatch(raw)
                    and not MATERIAL.search(raw)):
                continue
            cursor = row.start()
            for piece in inline.split(raw):
                part = piece.strip()
                if not part:
                    continue
                start = text.index(part, cursor)
                cursor = start + len(part)
                source = Source(page_number=number, quote=part, offset=start)
                if last:
                    end = last.sources[-1]
                    gap = number - end.page_number
                    if gap in (0, 1) and _wraps(last.quote, part, bool(gap)):
                        if gap == 0 and not text[end.offset + len(end.quote):start].strip():
                            end.quote = text[end.offset:cursor]
                        else:
                            last.sources.append(source)
                        continue
                last = Passage([source])
                current.append(last)
    return result
