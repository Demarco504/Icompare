"""Local premium comparisons. Keep quoted payment instructions separate from arithmetic."""

from decimal import Decimal, ROUND_HALF_UP, localcontext
import re
from typing import Literal

from pydantic import BaseModel

from app.services.policy_extraction import (
    INLINE, PAYMENT_TERM, PERIODIC_PREMIUM, Finding, PolicyField, amount_identity,
)
from app.services.policy_text import Passage, passages

Period = Literal["annual", "quarterly", "monthly"]
PER_YEAR = {"annual": 1, "quarterly": 4, "monthly": 12}
CHECK_PRICE = "Check the price and how often it applies."
OTHER_RATE = re.compile(r"^(?:monthly|quarterly) (?:policy )?premium\b", re.I)
FREQUENCY = re.compile(r"\b(?:monthly|quarterly|annually|yearly|weekly|semi-annually)\b", re.I)


class PremiumRate(BaseModel):
    period: Period | None
    entry: Finding


class Equivalents(BaseModel):
    annual: str
    quarterly: str
    monthly: str


class PremiumComparison(BaseModel):
    rates: list[PremiumRate]
    terms: list[Finding]
    equivalents: Equivalents | None = None
    problem: str = ""


def _quoted_prices(pages: dict[int, str]) -> tuple[list[PremiumRate], list[Finding]]:
    """Read only explicit rate labels. Payments can include fees and never set a rate."""
    rates, terms = [], []
    for group in passages(pages.items(), INLINE):
        for index, passage in enumerate(group):
            line = " ".join(passage.quote.split())
            if not passage.matches(pages):
                continue
            match = PERIODIC_PREMIUM.fullmatch(line)
            if match:
                word = (match[1] or match[2] or match[5]).lower()
                if word in ("year", "annually"):
                    continue  # The main extractor already validated this as annual.
                period = "monthly" if word.startswith("month") else "quarterly"
                value = (match[3] or match[4]).strip()
                rates.append(PremiumRate(period=period, entry=Finding(value=value, sources=passage.sources)))
            elif PAYMENT_TERM.match(line):
                if line.endswith(":"):
                    if index + 1 >= len(group) or not FREQUENCY.match(group[index + 1].quote):
                        continue
                    passage = Passage(passage.sources + group[index + 1].sources)
                terms.append(Finding(value=passage.quote, sources=passage.sources))
            elif OTHER_RATE.match(line):
                rates.append(PremiumRate(period=None, entry=Finding(
                    value=passage.quote, sources=passage.sources, review_reason=CHECK_PRICE
                )))
    cycles = {m[0].lower().replace("yearly", "annually") for e in terms for m in FREQUENCY.finditer(e.value)}
    if len(cycles) > 1:
        for entry in terms:
            entry.review_reason = "More than one way to pay is listed. Check which one applies."
    return rates, terms


def _calculate(currency: str, yearly: Decimal) -> Equivalents:
    prefix = currency.upper() + " " if currency.isalpha() else currency
    amounts = {}
    for period, count in PER_YEAR.items():
        amount = (yearly / count).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
        amounts[period] = f"{prefix}{amount:,.2f}"
    return Equivalents(**amounts)


def compare_premiums(field: PolicyField, pages: dict[int, str]) -> PremiumComparison:
    extra, terms = _quoted_prices(pages)
    rates = []
    for entry in field.entries:
        # A generic "Premium" can be a review item in the annual field.
        period = None if entry.review_reason else "annual"
        rates.append(PremiumRate(period=period, entry=entry))
    rates.extend(extra)
    result = PremiumComparison(rates=rates, terms=terms)
    if not rates:
        return result

    # Annualize first and divide that exact amount independently for each row.
    # Do not smooth disagreements, assume a currency, or estimate from a fee.
    totals = set()
    with localcontext() as ctx:
        ctx.prec = 40
        for rate in rates:
            entry = rate.entry
            amount = amount_identity("annual_premium", entry.value)
            evidence = Passage(entry.sources)
            if (entry.review_reason or not rate.period or not amount or not amount[0]
                    or not evidence.matches(pages)
                    or not re.search(rf"(?<![\d.,]){re.escape(entry.value)}(?!\d|[.,]\d)",
                                     " ".join(evidence.quote.split()))):
                result.problem = CHECK_PRICE
                return result
            totals.add((amount[0], amount[1] * PER_YEAR[rate.period]))
        if len(totals) != 1:
            result.problem = "The prices do not match. Check the PDF."
        else:
            result.equivalents = _calculate(*totals.pop())
    return result
