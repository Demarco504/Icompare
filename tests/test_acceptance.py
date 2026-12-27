"""Independent variants of the founder's declaration, notice and endorsement formats."""
import unittest
from pathlib import Path

from tests.test_policy import fields
from tests.test_extraction import read


class Acceptance(unittest.TestCase):
    def test_named_grant_requires_both_schedule_and_prose_for_alias(self):
        policy = fields("Ransomware / cyber extortion $63,100\nData breach response $89,000",
                        "Cyber extortion covers crisis response costs up to\n$63,100. Data breach response covers legal fees up to $89,000.")
        grant = policy["ransomware"].entries[0]
        self.assertEqual(policy["ransomware"].status, "confirmed")
        self.assertEqual([s.page_number for s in grant.sources], [2, 1])
        self.assertEqual(policy["data_breach"].entries[0].value, "Data breach response covers legal fees up to $89,000.")
        self.assertEqual(policy["data_breach"].status, "confirmed")

    def test_caps_or_qualifications_cannot_supply_an_unconditional_grant(self):
        for opening, text in [
            ("Ransomware / cyber extortion $72,000", ""),
            ("Ransomware $72,000", "Cyber extortion covers expenses up to $72,000."),
            ("Ransomware / cyber extortion $72,000", "Cyber extortion covers expenses up to $80,000."),
            ("Ransomware / cyber extortion $72,000", "Cyber extortion covers costs only if approved up to $72,000."),
            ("Ransomware / cyber extortion $72,000", "Cyber extortion covers costs up to $72,000. Subject to approval."),
            ("Ransomware / cyber extortion $72,000", "Cyber extortion covers costs up to $72,000.\nCyber extortion: Excluded"),
            ("Ransomware / cyber extortion $72,000\nPer-claim deductible $72,000", "Cyber extortion covers costs up to $72,000."),
        ]:
            with self.subTest(opening=opening, text=text):
                self.assertNotEqual(fields(opening, text)["ransomware"].status, "confirmed")

    def test_prompt_duty_and_hard_limit_are_complementary(self):
        policy = fields("5. Claims reporting\nNotify the insurer promptly but no later than 9 calendar days after discovery.\n"
                        "6. Legal notices\nThis is an example.")
        claims = policy["claim_requirements"]
        self.assertEqual(claims.status, "confirmed")
        self.assertEqual(len(claims.entries), 1)
        self.assertEqual(claims.entries[0].deadlines, ["promptly", "no later than 9 calendar days"])

    def test_competing_numeric_notice_times_stay_flagged(self):
        policy = fields("Claims reporting:\n- Notify us promptly and no later than 6 days.",
                        "Claims reporting:\n- Notify us within 4 days.")
        self.assertEqual(policy["claim_requirements"].status, "review")
        self.assertTrue(all("which deadline" in e.review_reason for e in policy["claim_requirements"].entries))

    def test_aggregate_and_deductible_are_separate(self):
        policy = fields("Aggregate policy limit $650,000\nPer-claim deductible $750")
        self.assertEqual(policy["total_coverage_limit"].entries[0].value, "$650,000")
        entry = policy["deductibles"].entries[0]
        self.assertEqual((entry.context,entry.value), ("Per-claim", "$750"))

    def test_independent_documents_keep_original_and_replacement_sources(self):
        folder = Path(__file__).resolve().parents[1] / "demo" / "step23b"
        files = sorted(folder.glob("*.pdf"))
        self.assertEqual(len(files),3)
        for path, expected in zip(files,[("$1,450","$1,390"),("$4,250","$4,120"),("$3,150","$2,950")]):
            doc = read(path.read_bytes())
            premium = doc.policy["annual_premium"].entries[0]
            self.assertEqual((premium.replaces, premium.value), expected)
            self.assertEqual([s.page_number for s in premium.sources], [2,2,1])
            self.assertEqual(len(doc.policy["security_conditions"].entries),1)
            for field in doc.policy.values():
                for entry in field.entries:
                    for s in entry.sources:
                        self.assertTrue(doc.pages[s.page_number-1].text.startswith(s.quote,s.offset))
