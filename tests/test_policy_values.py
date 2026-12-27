"""Manual regression cases and alternate declarations, with local test data only."""

import unittest

from app.services.policy_extraction import CONFLICT
from tests.pdf_samples import manual_regression
from tests.test_extraction import read
from tests.test_policy import fields


def limits(policy):
    return [(e.context, e.value) for e in policy["individual_coverage_limits"].entries]


class ManualRegressions(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = read(manual_regression())
        cls.policy = cls.doc.policy

    def test_end_of_sample_is_not_an_expiration(self):
        field = self.policy["expiration_date"]
        self.assertIn("OF FICTIONAL SAMPLE - NOT VALID INSURANCE", self.doc.pages[1].text)
        self.assertEqual([e.value for e in field.entries], ["July 1, 2027"])
        self.assertEqual(field.status, "confirmed")
        self.assertEqual([s.page_number for s in field.entries[0].sources], [1])

    def test_all_coverage_amounts_with_sources(self):
        self.assertEqual(limits(self.policy), [
            ("Ransomware", "$200,000"), ("Data Breach Response", "$300,000"),
            ("Business Interruption", "$400,000"), ("Social Engineering Fraud", "$25,000"),
        ])
        self.assertEqual(self.policy["individual_coverage_limits"].status, "confirmed")
        for entry in self.policy["individual_coverage_limits"].entries:
            source, = entry.sources
            self.assertEqual(source.page_number, 1)
            self.assertIn(entry.value, source.quote)
            self.assertTrue(self.doc.pages[0].text.startswith(source.quote, source.offset))

    def test_covered_incident_is_a_valid_basis(self):
        field = self.policy["deductibles"]
        self.assertEqual(field.status, "confirmed")
        self.assertEqual(field.entries[0].value, "$5,000 per covered incident")
        self.assertEqual(field.entries[0].sources[0].page_number, 1)

    def test_limit_and_coverage_condition_are_complementary(self):
        field = self.policy["business_interruption"]
        self.assertEqual(field.status, "confirmed")
        self.assertEqual(len(field.entries), 1)
        self.assertIn("begins after a 12-hour waiting period", field.entries[0].value)
        self.assertEqual(field.entries[0].sources[0].page_number, 2)
        self.assertEqual(self.policy["waiting_periods"].entries[0].value, "12-hour")


class AlternativeFormats(unittest.TestCase):
    def test_document_end_and_unrelated_text_are_not_dates(self):
        for footer in ("End of Document", "END OF CERTIFICATE 2026-04-19",
                       "END OF EXHIBIT B", "Endorsements", "Expiration Date:\nLegal notices"):
            with self.subTest(footer=footer):
                self.assertEqual(fields(footer)["expiration_date"].status, "missing")
        for label in ("End date", "Policy end", "End", "Expiry", "End of policy period"):
            with self.subTest(label=label):
                field = fields(f"{label}: 2028-06-30")["expiration_date"]
                self.assertEqual(field.status, "confirmed")
                self.assertEqual(field.entries[0].value, "2028-06-30")

    def test_date_uncertainty_is_preserved(self):
        for value in ("02/03/2027", "2027-02-30", "TBD", "04/20/27"):
            with self.subTest(value=value):
                self.assertEqual(fields("Expiration Date: " + value)["expiration_date"].status, "review")
        field = fields("Policy end: 2027-02-01", "Expiry date: 2027-02-08")["expiration_date"]
        self.assertEqual([e.review_reason for e in field.entries], [CONFLICT, CONFLICT])

    def test_deductible_wording_in_lists_and_tables(self):
        for text in ("Deductible: USD 2,000 for each covered loss.",
                     "Deductibles:\nNetwork Security - $3,500 per insured occurrence",
                     "Coverage Limit Deductible\nData Breach $50,000 $750 each covered claim"):
            with self.subTest(text=text):
                self.assertEqual(fields(text)["deductibles"].status, "confirmed")

    def test_conditional_or_conflicting_cost_is_not_accepted(self):
        field = fields("Deductible: $5,000 per covered incident if approved")["deductibles"]
        self.assertEqual(field.status, "review")
        self.assertEqual(fields("Retention: $900 each covered event", "Retention: $800 each covered event")
                         ["deductibles"].status, "review")

    def test_split_amount_basis_keeps_verbatim_quote(self):
        raw = "Deductible: $8,500\nper covered incident"
        field = fields(raw)["deductibles"]
        self.assertEqual(field.status, "confirmed")
        self.assertEqual(field.entries[0].value, "$8,500 per covered incident")
        self.assertEqual(field.entries[0].sources[0].quote, raw)

    def test_explicit_limits_without_standard_schedule_header(self):
        policy = fields("Data Breach Response Coverage: Up to $75,000 per claim\n"
                        "Ransomware Coverage - $125,000\n"
                        "Business Interruption ........ USD 65,000\n"
                        "Social Engineering Fraud: $15,000 sublimit")
        self.assertEqual(limits(policy), [
            ("Data Breach Response", "$75,000 per claim"), ("Ransomware", "$125,000"),
            ("Business Interruption", "USD 65,000"), ("Social Engineering Fraud", "$15,000"),
        ])
        self.assertEqual(policy["business_interruption"].status, "review")

    def test_stacked_labels_keep_context_and_evidence(self):
        policy = fields("Business Interruption Coverage\nLimit: $85,000 per occurrence\n"
                        "Social Engineering Fraud:\n$12,000")
        self.assertEqual(limits(policy), [("Business Interruption", "$85,000 per occurrence"),
                                          ("Social Engineering Fraud", "$12,000")])
        first = policy["individual_coverage_limits"].entries[0]
        self.assertEqual(first.sources[0].heading, "Business Interruption Coverage")
        self.assertEqual(first.sources[0].quote, "Limit: $85,000 per occurrence")

    def test_prose_and_equivalent_coverage_statements(self):
        policy = fields("Business interruption is covered up to $80,000 per event.",
                        "Business Interruption Coverage: Included",
                        "Business interruption coverage applies after a 24-hour waiting period.")
        self.assertEqual(limits(policy), [("Business interruption", "$80,000 per event")])
        self.assertEqual(policy["business_interruption"].status, "confirmed")
        self.assertEqual([e.sources[0].page_number for e in policy["business_interruption"].entries], [1, 2, 3])

    def test_non_limits_never_appear_as_benefits(self):
        policy = fields("Annual Premium: $9,000\nTotal Coverage Limit: $500,000\n"
                        "Business Interruption: $1,000 deductible\nData breach: $700 premium\n"
                        "Ransomware: $20,000 demanded by an attacker\n"
                        "Ransomware response costs were $300.\nData Breach: 72 hours\n"
                        "Cost of coverage: $8,500")
        self.assertEqual(limits(policy), [])

    def test_combined_labels_and_non_table_benefits(self):
        policy = fields("Coverage Limits and Sublimits\n"
                        "Ransomware / Cyber Extortion — $125,000\n"
                        "Business Interruption and Extra Expense: $70,000\n"
                        "Privacy Liability - EUR 400,000 per insured event")
        self.assertEqual(limits(policy), [
            ("Ransomware / Cyber Extortion", "$125,000"),
            ("Business Interruption and Extra Expense", "$70,000"),
            ("Privacy Liability", "EUR 400,000 per insured event"),
        ])

    def test_qualified_amount_keeps_its_condition(self):
        policy = fields("Business Interruption Coverage: Up to $200,000 per incident, "
                        "subject to a 12-hour waiting period.")
        self.assertEqual(limits(policy), [("Business Interruption", "$200,000 per incident")])
        self.assertEqual(policy["individual_coverage_limits"].status, "review")
        self.assertEqual(policy["business_interruption"].status, "review")
        self.assertIn("subject to", policy["business_interruption"].entries[0].value)
        self.assertEqual(policy["waiting_periods"].entries[0].value, "12-hour")

    def test_table_amount_with_coverage_terms_on_another_page(self):
        policy = fields("Coverage Category | Coverage Amount\nBusiness Interruption | £90,000",
                        "Business interruption applies following a 24-hour waiting period.")
        self.assertEqual(limits(policy), [("Business Interruption", "£90,000")])
        self.assertEqual(policy["business_interruption"].status, "confirmed")
        self.assertEqual(policy["business_interruption"].entries[0].sources[0].page_number, 2)

    def test_amount_and_wait_in_one_sentence(self):
        policy = fields("Business Interruption: $210,000 after a waiting period of 18 hours.")
        self.assertEqual(limits(policy), [("Business Interruption", "$210,000")])
        self.assertEqual(policy["waiting_periods"].entries[0].value, "18 hours")
        self.assertFalse(any(e.review_reason == CONFLICT for e in policy["business_interruption"].entries))

    def test_timing_differences_require_review(self):
        policy = fields("Business interruption applies after a 12-hour waiting period.",
                        "Business interruption applies after a 48-hour waiting period.")
        self.assertEqual(policy["business_interruption"].status, "review")
        self.assertEqual(policy["waiting_periods"].status, "review")

    def test_equivalent_amounts_keep_sources_without_conflict(self):
        policy = fields("Business Interruption: $90,000",
                        "Business Interruption Coverage: Covered up to $90000.00")
        field = policy["individual_coverage_limits"]
        self.assertEqual(field.status, "confirmed")
        self.assertEqual([s.page_number for s in field.entries[0].sources], [1, 2])

    def test_conditions_are_not_conflicts_and_do_not_disappear(self):
        coverage = fields("Business Interruption: Included", "Business Interruption: $250,000",
                          "Business interruption applies only if the outage is caused by an attack.")["business_interruption"]
        self.assertEqual(coverage.status, "review")
        self.assertTrue(any("only if" in e.value for e in coverage.entries))
        self.assertTrue(all(e.review_reason != CONFLICT for e in coverage.entries))

    def test_disagreements_still_require_review(self):
        policy = fields("Business Interruption: Included\nBusiness Interruption: $50,000",
                        "Business Interruption: Excluded\nBusiness Interruption Limit: $80,000")
        for key in ("business_interruption", "individual_coverage_limits"):
            with self.subTest(key=key):
                self.assertEqual(policy[key].status, "review")
                self.assertTrue(any(e.review_reason == CONFLICT for e in policy[key].entries))
