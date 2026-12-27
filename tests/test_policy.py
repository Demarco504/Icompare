"""Synthetic declarations and schedules. These are not real policies."""

import unittest
from unittest.mock import patch

from app.services.policy_extraction import extract_policy
from tests.pdf_samples import declarations, make_pdf, schedule
from tests.test_extraction import post_files, read


def fields(*pages):
    return extract_policy(enumerate(pages, 1))


class PolicyTests(unittest.TestCase):
    def test_declarations_and_coverage(self):
        policy = read(declarations()).policy
        expected = {
            "insurance_provider": "Example Insurance Co.",
            "policy_number": "TEST-100",
            "start_date": "January 1, 2026",
            "expiration_date": "January 1, 2027",
            "annual_premium": "$1,850",
            "total_coverage_limit": "$2,000,000",
            "deductibles": "$2,500 per claim",
            "waiting_periods": "8 hours",
            "individual_coverage_limits": "$80,000",
            "ransomware": "Included",
            "data_breach": "Covered up to $80,000",
            "business_interruption": "Not covered",
            "exclusions": "War",
            "claim_requirements": "You must notify the insurer within 48 hours.",
        }
        self.assertEqual(set(policy), set(expected) | {"social_engineering_fraud"})
        for key, value in expected.items():
            with self.subTest(key=key):
                self.assertEqual(policy[key].status, "confirmed")
                self.assertEqual(policy[key].entries[0].value, value)
        self.assertEqual(policy["social_engineering_fraud"].status, "review")
        self.assertEqual(policy["waiting_periods"].entries[0].context, "Data Breach")
        self.assertEqual(policy["individual_coverage_limits"].entries[0].context, "Data Breach")
        self.assertEqual(policy["exclusions"].entries[1].value, "Intentional acts")

    def test_table_and_split_labels(self):
        policy = read(schedule()).policy
        self.assertEqual(policy["insurance_provider"].entries[0].value, "Example Mutual")
        self.assertEqual(policy["policy_number"].entries[0].value, "X-111")
        self.assertEqual(policy["expiration_date"].entries[0].value, "2027-06-01")
        self.assertEqual(policy["total_coverage_limit"].entries[0].value, "$500,000")
        self.assertEqual(policy["ransomware"].entries[0].value, "Excluded")
        self.assertEqual(policy["social_engineering_fraud"].entries[0].value, "Covered")
        self.assertEqual(policy["business_interruption"].status, "missing")
        self.assertEqual(policy["deductibles"].entries[-1].context, "Network security")
        self.assertEqual(policy["deductibles"].entries[-1].value, "$1,500")
        limit = policy["individual_coverage_limits"].entries[1]
        self.assertEqual((limit.context, limit.value), ("Data breach", "$200,000"))
        self.assertEqual(limit.sources[0].page_number, 2)
        self.assertIn("Retention", limit.sources[0].heading)

    def test_evidence_comes_from_original_pages(self):
        for sample in [schedule(), declarations()]:
            doc = read(sample)
            for field in doc.policy.values():
                for entry in field.entries:
                    self.assertTrue(entry.sources)
                    for source in entry.sources:
                        text = doc.pages[source.page_number - 1].text
                        self.assertIn(source.quote, text)
                        self.assertIn(source.heading, text)

    def test_repeat_and_conflict(self):
        policy = fields("Policy number: TEST-1\nAnnual premium: $99",
                        "Policy number: TEST-1\nAnnual premium: $110")
        number = policy["policy_number"]
        self.assertEqual(number.status, "confirmed")
        self.assertEqual(len(number.entries), 1)
        self.assertEqual([s.page_number for s in number.entries[0].sources], [1, 2])
        premium = policy["annual_premium"]
        self.assertEqual(premium.status, "review")
        self.assertEqual([e.value for e in premium.entries], ["$99", "$110"])
        self.assertTrue(all(e.review_reason for e in premium.entries))

    def test_missing_does_not_mean_excluded(self):
        policy = fields("Named Insured: Acme\nBroker: Test Agency\nInvoice: $34\nMonthly premium: $5")
        self.assertTrue(all(f.status == "missing" and not f.entries for f in policy.values()))

    def test_ambiguous_or_invalid_dates(self):
        for period in ("01/02/2026 to 03/04/2027", "2026-12-31 to 2026-01-01", "unknown"):
            policy = fields("Policy Period: " + period)
            self.assertEqual(policy["start_date"].status, "review")
            self.assertEqual(policy["expiration_date"].status, "review")
        self.assertEqual(fields("Start date: 2025-02-29")["start_date"].status, "review")

    def test_inline_fields_and_scope(self):
        policy = fields("Policy #: A-100 | Annual Premium: $650; Deductible: $1,500\n"
                        "Ransomware: Included\nRansomware limit: $10,000")
        self.assertEqual(policy["policy_number"].entries[0].value, "A-100")
        self.assertEqual(policy["annual_premium"].entries[0].value, "$650")
        self.assertEqual(policy["deductibles"].entries[0].value, "$1,500")
        self.assertEqual(policy["ransomware"].status, "confirmed")
        self.assertEqual(policy["individual_coverage_limits"].entries[0].context, "Ransomware")
        self.assertEqual(policy["total_coverage_limit"].status, "missing")

    def test_space_delimited_schedule(self):
        policy = fields("Coverage Limit Deductible Waiting Period\n"
                        "Business Interruption $700,000 $5,000 12 hours")
        self.assertEqual(policy["business_interruption"].status, "review")
        self.assertEqual(policy["waiting_periods"].entries[0].value, "12 hours")
        self.assertEqual(policy["individual_coverage_limits"].entries[0].value, "$700,000")
        self.assertEqual(policy["deductibles"].entries[0].value, "$5,000")

    def test_conditional_and_conflicting_terms(self):
        policy = fields("Ransomware coverage: Included if purchased\nData breach: Covered\n"
                        "Business interruption is defined below.\nPremium: $50",
                        "Data breach: Excluded\nExclusions: Social engineering fraud")
        for key in ("ransomware", "data_breach", "business_interruption", "social_engineering_fraud", "annual_premium"):
            self.assertEqual(policy[key].status, "review", key)
        self.assertEqual(len(policy["data_breach"].entries), 2)

    def test_excluded_coverage_with_waiting_period_needs_review(self):
        policy = fields("Business Interruption Waiting Period: 8 hours", "Business Interruption: Not covered")
        self.assertEqual(policy["business_interruption"].status, "review")
        self.assertEqual(len(policy["business_interruption"].entries), 2)

    def test_scoped_lists_and_wrapped_labels(self):
        policy = fields("Policy #ABC-123\nDeductibles:\nData breach: $700\nRansomware: $500\n"
                        "Waiting periods:\nBusiness interruption: 12 hours\n"
                        "Individual coverage limits:\nBreach response: $5,000\n"
                        "Ransomware coverage:\nIncluded\nSocial engineering fraud: $25,000 sublimit")
        self.assertEqual(policy["policy_number"].entries[0].value, "ABC-123")
        self.assertEqual([e.context for e in policy["deductibles"].entries], ["Data breach", "Ransomware"])
        self.assertEqual(policy["waiting_periods"].entries[0].context, "Business interruption")
        self.assertEqual([e.value for e in policy["individual_coverage_limits"].entries], ["$5,000", "$25,000"])
        self.assertEqual(policy["ransomware"].status, "confirmed")
        self.assertEqual(policy["ransomware"].entries[0].sources[0].heading, "Ransomware coverage:")
        self.assertEqual(policy["social_engineering_fraud"].status, "review")

    def test_multiple_deadlines_and_wrapped_conditions(self):
        text = "Ransomware: Included\r\n  subject to approval."
        policy = fields(text, "Claims: Notify us within 30 days.", "Claims: Notify us within 60 days.")
        self.assertEqual(policy["ransomware"].status, "review")
        self.assertEqual(policy["ransomware"].entries[0].sources[0].quote, text)
        self.assertEqual(policy["claim_requirements"].status, "review")

    def test_ambiguous_schedule(self):
        policy = fields("Coverage | Status | Limit\nRansomware | Excluded | $250,000\n"
                        "Data breach exclusion | Included | N/A")
        self.assertEqual(policy["ransomware"].status, "review")
        self.assertEqual(policy["data_breach"].status, "review")

    def test_matching_failure_preserves_pages(self):
        with patch("app.services.pdf_extraction.extract_policy", side_effect=ValueError()):
            doc = read(make_pdf("Original text"))
        self.assertIsNone(doc.policy)
        self.assertEqual(doc.pages[0].text, "Original text")
        self.assertIn("Check the page text", doc.message)

    def test_prose_and_section_boundaries(self):
        policy = fields("We do not cover intentional acts.\n"
                        "You must report a claim to us within 14 days.\n"
                        "Exclusions:\n1. War\nDefinitions\n1. Something unrelated")
        self.assertEqual([e.value for e in policy["exclusions"].entries],
                         ["We do not cover intentional acts.", "War"])
        self.assertEqual(policy["claim_requirements"].status, "confirmed")

    def test_unreadable_pages_preserve_text_and_page_numbers(self):
        raw = "Insurer:   Example Mutual\nPolicy ID: Z-98"
        doc = read(make_pdf(":image", ":broken", raw))
        self.assertEqual(doc.pages[2].text, raw)
        entry = doc.policy["insurance_provider"].entries[0]
        self.assertEqual(entry.sources[0].page_number, 3)
        self.assertEqual(entry.sources[0].quote, "Insurer:   Example Mutual")
        self.assertIsNone(read(make_pdf(":image")).policy)
        self.assertIsNone(read(make_pdf("Secret", encrypted=True)).policy)


class PolicyApiTests(unittest.IsolatedAsyncioTestCase):
    async def test_policy_results_stay_with_each_document(self):
        status, _, response = await post_files([
            ("same.pdf", declarations()), ("bad.pdf", b""), ("same.pdf", schedule())
        ])
        self.assertEqual(status, 200)
        first, broken, last = response["documents"]
        self.assertIsNone(broken["policy"])
        self.assertEqual(first["policy"]["policy_number"]["entries"][0]["value"], "TEST-100")
        self.assertEqual(last["policy"]["policy_number"]["entries"][0]["value"], "X-111")
        self.assertEqual(first["policy"]["annual_premium"]["status"], "confirmed")
        self.assertEqual(last["policy"]["annual_premium"]["status"], "review")
        self.assertEqual(last["policy"]["business_interruption"]["status"], "missing")
        self.assertIn("Policy Number: TEST-100", first["pages"][0]["text"])
