"""Offline validation of local AI suggestions, including intentionally wrong ones."""

import json
import unittest
from unittest.mock import patch

from app.services.ai_review import review_pages
from app.services.assisted_extraction import recover
from app.services.ollama import ollama
from app.services.policy_extraction import CONFLICT, Finding, _supported, amount_identity
from app.services.policy_text import Passage, Source
from tests.pdf_samples import (
    alternate_terms, conflicting_terms, make_pdf, manual_regression, narrative, unrelated_values,
)
from tests.policy_accuracy import CASES
from tests.test_ai_review import reply
from tests.test_extraction import post_files, read


def response(*links):
    data = {"facts": [{"field": field, "passage_id": n} for n, field in links]}
    return {"message": {"content": json.dumps(data)}}


def assisted(pdf, *links):
    doc = read(pdf)
    with patch.object(ollama, "chat", side_effect=[reply(), response(*links)]):
        doc.ai_review = review_pages(doc.pages, doc.policy)
    return doc


class StructuredTests(unittest.TestCase):
    def check_rows(self, sample, *links):
        doc = assisted(sample(), *links)
        self.assertEqual(doc.ai_review.status, "complete")
        actual = [(k, e.value, e.context, tuple(s.page_number for s in e.sources), f.status)
                  for k, f in doc.policy.items() for e in f.entries]
        self.assertCountEqual(actual, CASES[sample])
        return doc

    def test_narrative_gaps(self):
        self.assertEqual(read(narrative()).policy["deductibles"].status, "missing")
        doc = self.check_rows(narrative, (1, "insurance_provider"), (2, "policy_number"),
                              (3, "start_date"), (4, "expiration_date"), (5, "annual_premium"),
                              (6, "total_coverage_limit"), (7, "deductibles"),
                              (8, "individual_coverage_limits"), (9, "individual_coverage_limits"))
        self.assertTrue(doc.policy["annual_premium"].entries[0].ai_assisted)
        self.assertEqual(doc.pages, read(narrative()).pages)

    def test_alternate_labels_dates_and_wrapped_claim(self):
        doc = self.check_rows(alternate_terms, (1, "insurance_provider"), (2, "policy_number"),
                              (3, "start_date"), (3, "expiration_date"), (4, "annual_premium"),
                              (5, "total_coverage_limit"), (6, "deductibles"),
                              (7, "individual_coverage_limits"), (8, "waiting_periods"),
                              (9, "exclusions"), (10, "security_conditions"), (11, "claim_requirements"))
        entry, = doc.policy["claim_requirements"].entries
        self.assertEqual(entry.deadlines, ["within 72 hours"])
        for source in entry.sources:
            self.assertTrue(doc.pages[source.page_number - 1].text.startswith(source.quote, source.offset))

    def test_four_manual_regressions_with_wrong_model_proposals(self):
        # Wrong expiration from the footer, switched amount roles and inferred
        # coverage from a limit must leave the actual conditions untouched.
        doc = self.check_rows(manual_regression)
        for line, key in [("END OF FICTIONAL SAMPLE - NOT VALID INSURANCE", "expiration_date"),
                          ("Deductible: $5,000 per covered incident", "individual_coverage_limits"),
                          ("Ransomware: $200,000", "deductibles"),
                          ("Business Interruption: $400,000", "business_interruption"),
                          ("Business interruption coverage begins after a 12-hour waiting period.",
                           "individual_coverage_limits")]:
            self.assertIsNone(recover(key, Passage([Source(page_number=1, quote=line, offset=0)])))
        self.assertEqual(doc.policy, read(manual_regression()).policy)

    def test_conflict_conditional_cost_and_ambiguous_date(self):
        doc = self.check_rows(conflicting_terms, (2, "expiration_date"), (3, "annual_premium"),
                              (4, "deductibles"))
        premiums = doc.policy["annual_premium"].entries
        self.assertEqual([e.review_reason for e in premiums], [CONFLICT, CONFLICT])
        self.assertEqual([e.ai_assisted for e in premiums], [False, True])

    def test_decoys_do_not_fill_missing_fields(self):
        self.check_rows(unrelated_values, (1, "annual_premium"), (2, "deductibles"),
                        (3, "expiration_date"))

    def test_crossed_roles_and_negations(self):
        doc = assisted(narrative(), (3, "expiration_date"), (4, "start_date"), (5, "total_coverage_limit"),
                       (6, "individual_coverage_limits"), (7, "annual_premium"), (8, "deductibles"))
        self.assertEqual(doc.policy, read(narrative()).policy)
        pdf = make_pdf("We do not pay up to $1,000 for network security.\n"
                       "You need not send written notice of a claim within 5 days.\n"
                       "Remote access does not require MFA.\nYour insurer will send you a bill.")
        doc = assisted(pdf, (1, "individual_coverage_limits"), (2, "claim_requirements"),
                       (3, "security_conditions"), (4, "insurance_provider"))
        self.assertEqual(doc.policy, read(pdf).policy)

    def test_untrusted_values_or_bad_ids_keep_fallback(self):
        for fact in [{"field": "annual_premium", "passage_id": 5, "value": "$99"},
                     {"field": "annual_premium", "passage_id": 5, "page_number": 2},
                     {"field": "invented", "passage_id": 5},
                     {"field": "start_date", "passage_id": 100},
                     {"field": "annual_premium", "passage_id": True}]:
            with self.subTest(fact=fact):
                doc = read(narrative())
                content = json.dumps({"facts": [fact]})
                with patch.object(ollama, "chat", side_effect=[reply(1), {"message": {"content": content}}]):
                    result = review_pages(doc.pages, doc.policy)
                self.assertEqual(result.status, "partial")
                self.assertEqual(result.highlights[0].quote, "The insurer for this policy is Pine Creek Mutual.")
                self.assertEqual(doc.policy, read(narrative()).policy)

    def test_duplicate_value_keeps_all_sources_and_no_conflict(self):
        pdf = make_pdf("Annual premium: $1,200.00", "Cost per year: $1200.")
        doc = assisted(pdf, (2, "annual_premium"), (2, "annual_premium"))
        entry, = doc.policy["annual_premium"].entries
        self.assertEqual(entry.value, "$1,200.00")
        self.assertEqual([s.page_number for s in entry.sources], [1, 2])
        self.assertEqual(doc.policy["annual_premium"].status, "confirmed")

    def test_same_scope_conflicts_distinct_basis_does_not(self):
        pdf = make_pdf("Network security: $50,000 per claim",
                       "We will pay up to $20,000 per claim for network security.\n"
                       "We will pay up to $80,000 aggregate for network security.")
        doc = assisted(pdf, (2, "individual_coverage_limits"), (3, "individual_coverage_limits"))
        entries = doc.policy["individual_coverage_limits"].entries
        self.assertEqual([e.review_reason for e in entries], [CONFLICT, CONFLICT, ""])

    def test_denied_coverage_and_cap_are_not_both_confirmed(self):
        doc = assisted(make_pdf("Ransomware: Not covered", "We will pay up to $100,000 for ransomware."),
                       (2, "individual_coverage_limits"))
        self.assertEqual(doc.policy["ransomware"].status, "review")
        self.assertEqual(doc.policy["individual_coverage_limits"].status, "review")

    def test_dates_invalid_order_and_unambiguous_alternate_format(self):
        for date, status in [("2026-02-29", "review"), ("2025-02-01", "review"),
                             ("30/06/2027", "confirmed"), ("May 1, 2027", "confirmed")]:
            pdf = make_pdf("Start date: 2026-01-01", "Coverage ends on " + date + ".")
            doc = assisted(pdf, (2, "expiration_date"))
            self.assertEqual(doc.policy["expiration_date"].status, status)
            if date == "2025-02-01":
                self.assertEqual(doc.policy["start_date"].status, "review")

    def test_currency_precision_grouping_scale_and_basis(self):
        for value in ("$1,20", "$5,000.999", "USD £250", "$50%", "$15 plus $5", "101%"):
            self.assertIsNone(amount_identity("deductibles", value))
        self.assertEqual(amount_identity("individual_coverage_limits", "$1.5 million per claim"),
                         amount_identity("individual_coverage_limits", "$1,500,000.00 each claim"))
        self.assertNotEqual(amount_identity("deductibles", "USD 500"),
                            amount_identity("deductibles", "CAD 500"))

    def test_exact_grounding_rejects_partial_number_and_invented_scope(self):
        line = "Network security: $50,000"
        source = Source(page_number=2, offset=0, quote=line)
        for value, context in [("$50", "Network security"), ("$50,000", "Funds transfer fraud")]:
            entry = Finding(value=value, context=context, sources=[source])
            self.assertFalse(_supported("individual_coverage_limits", entry, {2: line}))

    def test_partial_pdf_and_interrupted_batch(self):
        doc = assisted(make_pdf(":image", "Cost per year: $875"), (1, "annual_premium"))
        self.assertEqual(doc.ai_review.status, "partial")
        self.assertEqual(doc.policy["annual_premium"].status, "review")
        self.assertEqual(doc.policy["annual_premium"].entries[0].sources[0].page_number, 2)
        pdf = make_pdf("Cost per year: $520\n" + "a" * 4000, "B" * 4000)
        doc = read(pdf)
        with patch.object(ollama, "chat", side_effect=[
            reply(), reply(), response((1, "annual_premium")), TimeoutError()
        ]) as chat:
            self.assertEqual(review_pages(doc.pages, doc.policy).status, "partial")
            self.assertEqual(chat.call_count, 4)
        self.assertEqual(doc.policy, read(pdf).policy)


class UploadTests(unittest.IsolatedAsyncioTestCase):
    async def test_identically_named_documents_stay_separate(self):
        files = [("same.pdf", make_pdf("Cost per year: $875")),
                 ("same.pdf", make_pdf("Cost per year: $1,922"))]
        with patch.object(ollama, "chat", side_effect=[reply(), response((1, "annual_premium"))] * 2):
            status, headers, result = await post_files(files, ai_review=True)
        self.assertEqual(status, 200)
        self.assertEqual(headers[b"cache-control"], b"no-store")
        for doc, amount in zip(result["documents"], ["$875", "$1,922"]):
            entry, = doc["policy"]["annual_premium"]["entries"]
            self.assertTrue(entry["ai_assisted"])
            self.assertEqual(entry["value"], amount)
            self.assertEqual(entry["sources"][0]["quote"], "Cost per year: " + amount)
