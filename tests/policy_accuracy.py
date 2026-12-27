"""Hand-labelled expectations for synthetic PDFs. Run with python -m tests.policy_accuracy."""

import asyncio
from collections import Counter

from app.services.ollama import ollama
from tests.pdf_samples import (
    alternate_terms, conflicting_terms, make_pdf, manual_regression, narrative, unrelated_values, wrapped_policy,
)
from tests.test_extraction import post_files


def expected(field, value, pages=1, context="", status="confirmed"):
    return field, value, context, (pages,) if isinstance(pages, int) else pages, status


def second_schedule():
    return make_pdf(
        "Name of insurer: River Mutual\nContract number: NB-971\n"
        "Insurance runs from 2026-07-01 through 2027-07-01.\nYour yearly cost is $906.",
        "Overall cap: $1.2 million\nYour excess: $750 per occurrence\n"
        "For forensic expenses, we pay up to $45,000 per event.",
    )


def amended_cost():
    return make_pdf(
        "Policy ID: AB-18\nAnnual premium: $1,050\nDeductible: $850 per loss",
        "Insurance expires on 2027-02-29.\nThe insured pays the first $990 per loss.\n"
        "Time excess: 14 hours\nWe exclude expenses caused by prior acts.\n"
        "Any broker fee is payable separately.",
    )


# Include every expected row, including review-only mentions, and count extra
# results against precision. No expected answers go into the application prompt.
CASES = {
    narrative: [
        expected("insurance_provider", "Pine Creek Mutual"),
        expected("policy_number", "PCR-923"),
        expected("start_date", "April 15, 2026"),
        expected("expiration_date", "April 15, 2027"),
        expected("annual_premium", "$1,735.50"),
        expected("total_coverage_limit", "$2,000,000"),
        expected("deductibles", "$2,500 per covered incident", 2),
        expected("individual_coverage_limits", "$75,000", 2, "data breach response"),
        expected("individual_coverage_limits", "$190,000 per claim", 2, "business interruption"),
        expected("data_breach", "We will pay up to $75,000 for data breach response.", 2, status="review"),
        expected("business_interruption", "For business interruption, we will pay no more than $190,000 per claim.",
                 2, status="review"),
    ],
    alternate_terms: [
        expected("insurance_provider", "Summit Underwriters"),
        expected("policy_number", "CX-422"),
        expected("start_date", "2026-03-31"),
        expected("expiration_date", "2027-03-31"),
        expected("annual_premium", "USD 1,275"),
        expected("total_coverage_limit", "USD 900,000"),
        # A share of loss could be another cost. The type of cost needs review.
        expected("deductibles", "USD 1,200", 1, "each loss", "review"),
        expected("individual_coverage_limits", "USD 66,000", 1, "network security"),
        expected("waiting_periods", "10 hours", 2, "business interruption"),
        expected("business_interruption", "The initial 10 hours of business interruption are not covered.",
                 2, status="review"),
        expected("exclusions", "We will not pay for loss caused by deliberate misconduct.", 2),
        expected("security_conditions", "Remote access requires multi-factor authentication.", 2),
        expected("claim_requirements", "You must send written notice of a claim within 72 hours of discovery.",
                 (2, 3), "Notice"),
    ],
    conflicting_terms: [
        expected("annual_premium", "$1,200", status="review"),
        expected("annual_premium", "$1,900", 2, status="review"),
        expected("expiration_date", "04/05/2027", status="review"),
        expected("deductibles", "$900 per claim", 2, status="review"),
    ],
    unrelated_values: [],
    manual_regression: [
        expected("expiration_date", "July 1, 2027"),
        expected("deductibles", "$5,000 per covered incident"),
        expected("individual_coverage_limits", "$200,000", 1, "Ransomware"),
        expected("individual_coverage_limits", "$300,000", 1, "Data Breach Response"),
        expected("individual_coverage_limits", "$400,000", 1, "Business Interruption"),
        expected("individual_coverage_limits", "$25,000", 1, "Social Engineering Fraud"),
        expected("waiting_periods", "12-hour", 2, "Business interruption"),
        expected("business_interruption", "Business interruption coverage begins after a 12-hour waiting period.",
                 2, "Coverage conditions"),
        expected("ransomware", "Ransomware: $200,000", status="review"),
        expected("data_breach", "Data Breach Response: $300,000", status="review"),
        expected("social_engineering_fraud", "Social Engineering Fraud: $25,000", status="review"),
    ],
    wrapped_policy: [
        expected("start_date", "July 1, 2025"),
        expected("expiration_date", "July 1, 2026"),
        expected("deductibles", "$5,000"),
        expected("waiting_periods", "12 hours", 1, "Business Interruption"),
        expected("exclusions", "War"),
        expected("security_conditions", "Keep daily backups."),
        expected("business_interruption", "Business Interruption Waiting Period: 12 hours", status="review"),
        expected("claim_requirements", "You must notify the insurer within 48 hours of discovery.", (1, 2), "Notice"),
    ],
    second_schedule: [
        expected("insurance_provider", "River Mutual"),
        expected("policy_number", "NB-971"),
        expected("start_date", "2026-07-01"),
        expected("expiration_date", "2027-07-01"),
        expected("annual_premium", "$906"),
        expected("total_coverage_limit", "$1.2 million", 2),
        expected("deductibles", "$750 per occurrence", 2),
        expected("individual_coverage_limits", "$45,000 per event", 2, "forensic expenses"),
    ],
    amended_cost: [
        expected("policy_number", "AB-18"),
        expected("annual_premium", "$1,050"),
        expected("deductibles", "$850 per loss", status="review"),
        expected("expiration_date", "2027-02-29", 2, status="review"),
        expected("deductibles", "$990 per loss", 2, status="review"),
        expected("waiting_periods", "14 hours", 2),
        expected("exclusions", "We exclude expenses caused by prior acts.", 2),
    ],
}


def score(documents, *, assisted):
    hits = emitted = requested = citations = new = 0
    assert len(documents) == len(CASES)
    for (sample, labels), doc in zip(CASES.items(), documents):
        if assisted:
            assert doc["ai_review"]["status"] == "complete", sample.__name__
        actual = []
        for field, group in doc["policy"].items():
            for entry in group["entries"]:
                assert entry["sources"]
                for s in entry["sources"]:
                    original = doc["pages"][s["page_number"] - 1]
                    assert original["page_number"] == s["page_number"]
                    assert original["text"].startswith(s["quote"], s["offset"])
                    citations += 1
                pages = tuple(s["page_number"] for s in entry["sources"])
                actual.append((field, entry["value"], entry["context"], pages, group["status"]))
                new += bool(entry.get("ai_assisted"))
        correct = (Counter(actual) & Counter(labels)).total()
        hits += correct
        emitted += len(actual)
        requested += len(labels)
        print(f"{sample.__name__}: {correct}/{len(labels)} exact, {len(actual)-correct} unexpected")
        if assisted:
            for item in (Counter(labels) - Counter(actual)):
                print("  Missed", item)
            for item in (Counter(actual) - Counter(labels)):
                print("  Unexpected", item)
    print(f"Precision {hits}/{emitted}, recall {hits}/{requested}, {citations} citations checked, {new} AI additions")
    return hits, emitted


async def run():
    files = [(sample.__name__ + ".pdf", sample()) for sample in CASES]
    print("Rules only")
    _, _, plain = await post_files(files)
    initial, _ = score(plain["documents"], assisted=False)
    print("Rules and local Qwen")
    status, _, results = await post_files(files, ai_review=True, timeout=120 * len(files))
    assert status == 200
    hits, emitted = score(results["documents"], assisted=True)
    assert hits > initial and hits == emitted, "Check missed facts and false positives"


if __name__ == "__main__":
    try:
        asyncio.run(run())
    finally:
        ollama.stop()
