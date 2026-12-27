"""Document-level checks on synthetic text, including a second validation pass."""
import unittest

from app.services.policy_extraction import supplement_policy
from app.services.policy_text import Passage
from tests.test_policy import fields


APPLIES = "This endorsement applies to this policy."
REPLACE = "The deductible of $250 is replaced by $500."


class DocumentChecks(unittest.TestCase):
    def checked(self, *pages):
        result = fields(*pages)
        original = dict(enumerate(pages, 1))
        for field in result.values():
            for entry in field.entries:
                self.assertTrue(Passage(entry.sources).matches(original))
        self.assertEqual(result, supplement_policy(result, original, []))
        return result

    def test_zero_and_ambiguous_limits_across_risks(self):
        for label, key in (("Data breach", "data_breach"), ("Ransomware", "ransomware"),
                           ("Social engineering fraud", "social_engineering_fraud"),
                           ("Business interruption", "business_interruption")):
            for term in ("The total coverage limit is $0.", "Limit: $0",
                         f"{label} sub-limit: USD 0.00 per claim", f"{label} limit: N/A"):
                with self.subTest(label=label, term=term):
                    result = self.checked(f"{label}: Included", term)
                    self.assertEqual(result[key].status, "review")
                    self.assertEqual(result[key].entries[0].sources[0].page_number, 1)
                    limits = result["individual_coverage_limits"].entries + result["total_coverage_limit"].entries
                    self.assertTrue(any(s.page_number == 2 for e in limits for s in e.sources))

    def test_cross_page_qualification_and_conflicting_cost(self):
        for term in ("Only if approved in writing.", "This benefit requires prior consent.",
                     "Prior written approval is required for this coverage.",
                     "Coverage conditions:\nWritten approval is required.",
                     "This coverage is excluded.", "A maximum of $0 applies to this coverage.",
                     "Ransomware limit: ZERO", "Ransomware limit\n$0 per claim",
                     "Deductible: $800\nYour deductible is $1,200."):
            with self.subTest(term=term):
                result = self.checked("Ransomware: Included", term)
                self.assertEqual(result["ransomware"].status, "review")
        other = self.checked("Data breach: Included", "Ransomware deductible: $100\nRansomware limit: $0")
        self.assertEqual(other["data_breach"].status, "confirmed")

    def test_repeat_material_lines_keep_all_sources(self):
        result = self.checked("Policy number: A-5\nRansomware: Included\nRansomware limit: $0",
                              "Policy number: A-5\nAnnual premium: $800\nRansomware limit: $0")
        self.assertEqual(result["ransomware"].status, "review")
        limit, = result["individual_coverage_limits"].entries
        self.assertEqual([s.page_number for s in limit.sources], [1, 2])

    def test_claim_notice_change_has_a_reviewable_step(self):
        result = self.checked("Claims: Notify us within 30 days.",
                              "ENDORSEMENT\nThe claim notice period is changed to 2 days.")
        field = result["claim_requirements"]
        self.assertEqual(field.status, "review")
        self.assertTrue(any(e.amendment_pending and e.context == "Notice" for e in field.entries))

    def test_applicability_must_be_unqualified(self):
        for change in (f"Draft endorsement\n{APPLIES}\n{REPLACE}",
                       f"Endorsement for policy B-3\n{APPLIES}\n{REPLACE}",
                       f"{APPLIES}\n{REPLACE}\nEffective only if approved.",
                       f"{APPLIES}\nFor network security only.\n{REPLACE}",
                       f"{APPLIES}\nThe deductible of $250 is replaced by CAD 500.",
                       f"{APPLIES}\nThe deductible of $250 is replaced by $500 per loss."):
            with self.subTest(change=change):
                result = self.checked("Policy number: A-1\nDeductible: $250", change)
                entries = result["deductibles"].entries
                self.assertEqual(result["deductibles"].status, "review")
                self.assertTrue(any(e.amendment_pending for e in entries))
                self.assertEqual({s.page_number for e in entries for s in e.sources}, {1, 2})
                self.assertFalse(any(e.replaces for e in entries))

    def test_exact_substitution_is_stable_on_second_pass(self):
        result = self.checked("Total coverage limit: $1,000,000",
                              f"{APPLIES}\nThe total coverage limit of $1 million is replaced by $500,000.")
        entry, = result["total_coverage_limit"].entries
        self.assertEqual((entry.replaces, entry.value), ("$1,000,000", "$500,000"))
        self.assertFalse(entry.review_reason)
        self.assertEqual([s.page_number for s in entry.sources], [2, 2, 1])

    def test_conflicting_policy_numbers_prevent_a_replacement(self):
        result = self.checked("Policy number: A-100\nDeductible: $250",
                              f"Policy number: B-200\n{APPLIES}\n{REPLACE}")
        self.assertEqual(result["deductibles"].status, "review")
        self.assertFalse(any(e.replaces for e in result["deductibles"].entries))

    def test_an_introductory_clause_can_change_the_following_line(self):
        for intro in ("This policy is amended as follows:", "The following provisions are superseded:"):
            with self.subTest(intro=intro):
                result = self.checked("Annual premium: $800", intro + "\nDeductible: $200")
                field = result["deductibles"]
                self.assertEqual(field.status, "review")
                self.assertTrue(any(s.quote == intro for e in field.entries for s in e.sources))
        result = self.checked("Annual premium: $800", "Schedule 5 supersedes all prior terms.")
        self.assertEqual(result["annual_premium"].status, "review")
        unchanged = self.checked("Annual premium: $800", "Endorsement\nNo changes to the annual premium.")
        self.assertEqual(unchanged["annual_premium"].status, "confirmed")

    def test_supersession_without_a_parseable_amount(self):
        for change in ("This endorsement supersedes all prior provisions.",
                       "Superseded by the attached rider.", "New annual premium: $1,600",
                       "Change of deductible to $200.",
                       "The prior deductible no longer applies.",
                       "The deductible is hereby amended as set out in Schedule B.",
                       "Rider 2\nThe new waiting period is listed elsewhere.",
                       "Endorsement\nThe deductible is unchanged but the premium is changed to $900."):
            with self.subTest(change=change):
                result = self.checked("Deductible: $100\nAnnual premium: $500\nWaiting period: 12 hours", change)
                self.assertTrue(any(e.amendment_pending for f in result.values() for e in f.entries))

    def test_ordinary_alternative_wording_and_explicit_scope(self):
        for key, original, alternate in (
            ("deductibles", "Deductible: $100", "Your deductible is $200."),
            ("annual_premium", "Annual premium: $500", "The policy's annual premium is $900."),
            ("annual_premium", "Annual premium: $500", "The yearly premium is\n$900."),
            ("annual_premium", "Annual premium: $500", "The annual premium will be $1,000."),
            ("annual_premium", "Annual premium: $500", "The yearly premium is $700. Taxes apply."),
            ("deductibles", "Deductible: $500", "A $1,000 deductible applies to each loss."),
            ("deductibles", "Deductible: $500", "The policyholder pays the first $1,000 of each claim."),
            ("total_coverage_limit", "Total limit: $600", "The policy limit is $200."),
            ("waiting_periods", "Waiting period: 6 hours", "Time excess: twelve hours"),
            ("expiration_date", "Expiry: 2028-05-01", "Insurance ends on 2027-05-01."),
        ):
            with self.subTest(key=key):
                field = self.checked(original, alternate)[key]
                self.assertEqual(field.status, "review")
                self.assertEqual({s.page_number for e in field.entries for s in e.sources}, {1, 2})
        result = self.checked("Data breach deductible: $500", "Ransomware deductible: $700")
        self.assertEqual(result["deductibles"].status, "confirmed")
