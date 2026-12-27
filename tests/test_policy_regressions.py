"""Policy layout regressions. All examples are synthetic and stay in memory."""
import unittest

from tests.pdf_samples import make_pdf
from tests.test_extraction import read
from tests.test_policy import fields


def values(policy, name):
    return [entry.value for entry in policy[name].entries]


class PolicyRegressions(unittest.TestCase):
    def test_premium_scope_and_line_breaks_preserve_both_quotes(self):
        for alternative in ("The annual premium for this policy is\n$1,900.",
                            "Your yearly cost for the policy period is $1,900.",
                            "The 12-month premium for your policy shall be $1,900."):
            with self.subTest(alternative=alternative):
                field = fields("Annual premium: $1,200", alternative)["annual_premium"]
                self.assertEqual(field.status, "review")
                self.assertEqual([(e.value, e.sources[0].page_number) for e in field.entries],
                                 [("$1,200", 1), ("$1,900", 2)])
                self.assertEqual(field.entries[1].sources[0].quote, alternative)
        same = fields("Annual premium: $1,200", "The yearly premium for your policy is $1200.00.",
                      "For example, the annual premium for this policy is $5,000.")["annual_premium"]
        self.assertEqual(same.status, "confirmed")
        self.assertEqual([s.page_number for s in same.entries[0].sources], [1, 2])

    def test_continued_exclusions_keep_local_sources_and_end_at_security_section(self):
        policy = fields("Exclusions:\n1. War\nContinued on next page",
                        "Exclusions (continued)\n2. Fraud", "3. Prior acts\nSecurity controls:\n- Keep daily backups.")
        field = policy["exclusions"]
        self.assertEqual(field.status, "confirmed")
        self.assertEqual([(e.value, e.sources[0].page_number, e.sources[0].heading) for e in field.entries],
                         [("War", 1, "Exclusions:"), ("Fraud", 2, "Exclusions (continued)"), ("Prior acts", 3, "")])
        self.assertEqual(values(policy, "security_conditions"), ["Keep daily backups."])

    def test_unclear_exclusion_continuation_needs_review(self):
        for last in ("Prior acts.\nClaims:\n- Notify us promptly.", "Continued on next page",
                     "Exclusions (continued)", ":image", ":broken"):
            with self.subTest(last=last):
                doc = read(make_pdf("Exclusions:\n- War", last))
                self.assertEqual(doc.policy["exclusions"].status, "review")
                self.assertEqual(values(doc.policy, "exclusions"), ["War"])
        doc = read(make_pdf("Exclusions:\n- War", ":image", "- Unrelated item"))
        self.assertEqual(values(doc.policy, "exclusions"), ["War"])

    def test_expiration_ignores_times_and_is_not_the_start(self):
        for term in (
            "Policy Period: From July 1, 2025 at 12:01 a.m.\nTo July 1, 2026 at 12:01 a.m. local time",
            "Policy Period: July 1, 2025–July 1, 2026 (both days at 12:01 AM)",
            "Effective Date: July 1, 2025 Expiration Date: July 1, 2026",
            "Effective Date | Expiration Date\nJuly 1, 2025 | July 1, 2026",
        ):
            with self.subTest(term=term):
                policy = fields(term)
                self.assertEqual(values(policy, "start_date"), ["July 1, 2025"])
                self.assertEqual(values(policy, "expiration_date"), ["July 1, 2026"])
                self.assertEqual(policy["expiration_date"].status, "confirmed")

    def test_no_expiration_invented_from_incomplete_period(self):
        policy = fields("Policy Period: From May 3, 2025\nIssue date: May 1, 2025")
        self.assertEqual(values(policy, "start_date"), ["May 3, 2025"])
        self.assertEqual(policy["expiration_date"].status, "missing")

    def test_issue_date_is_not_expiration_and_reformatted_dates_agree(self):
        policy = fields("Policy period: 2026-01-01 through 2027-01-01, issued 2025-12-30",
                        "Expiration date: January 1, 2027")
        end = policy["expiration_date"]
        self.assertEqual(end.status, "confirmed")
        self.assertEqual(values(policy, "expiration_date"), ["2027-01-01"])
        self.assertEqual([s.page_number for s in end.entries[0].sources], [1, 2])

    def test_dates_split_after_label_and_ambiguous_end_date(self):
        policy = fields("Policy Period:\n2026-01-01 -\n2027-01-01")
        self.assertEqual(values(policy, "expiration_date"), ["2027-01-01"])
        self.assertEqual(fields("Policy expires on: 05/06/2027")["expiration_date"].status, "review")
        timed = fields("Expiration date: 12:01 a.m.\nMay 1, 2027")
        self.assertEqual(values(timed, "expiration_date"), ["May 1, 2027"])
        self.assertEqual(timed["expiration_date"].status, "confirmed")
        self.assertEqual(fields("Expiration date: May 1, 2027 if renewed")["expiration_date"].status, "review")

    def test_running_titles_and_footers_are_not_policy_values(self):
        one = "Business Interruption | Cyber Policy\nAnnual Premium: $900\nDeductible: $200\nExpiration Date: 2020-01-01 | Page 1 of 2"
        two = "Business Interruption | Cyber Policy\nPolicy Exclusions:\n- War\nExpiration Date: 2020-01-01 | Page 2 of 2"
        doc = read(make_pdf(one, two))
        self.assertEqual(doc.pages[0].text, one)
        self.assertEqual(doc.pages[1].text, two)
        self.assertEqual(doc.policy["business_interruption"].status, "missing")
        self.assertEqual(doc.policy["expiration_date"].status, "missing")
        self.assertEqual(values(doc.policy, "exclusions"), ["War"])

    def test_deductible_definitions_and_retention_periods_are_not_costs(self):
        policy = fields("Deductible: $1,000 per claim\nDefinitions\n"
                        "Deductible means the part of a loss paid by you.\n"
                        "The deductible is defined in Section 3.\n"
                        "Retention period: 30 days\nDeductible: See definition 4.1")
        self.assertEqual(values(policy, "deductibles"), ["$1,000 per claim"])
        self.assertEqual(policy["deductibles"].status, "confirmed")

    def test_repeated_amount_links_to_the_right_occurrence(self):
        text = "Annual premium: $500\nDeductible (per claim): $500\nDeductible:\n$500"
        policy = fields(text)
        first, second = policy["deductibles"].entries
        self.assertEqual(first.context, "per claim")
        self.assertEqual(second.sources[0].offset, text.rindex("$500"))
        self.assertEqual(second.sources[0].heading, "Deductible:")

    def test_waiting_periods_are_durations_with_a_scope(self):
        policy = fields("Business Interruption Waiting Period: 12 consecutive hours after an outage.\n"
                        "Waiting period for Network Recovery: 8 hours\n"
                        "The insured must report a claim within 24 hours.\n"
                        "Waiting period means the time before coverage begins.")
        entries = policy["waiting_periods"].entries
        self.assertEqual([(e.context, e.value) for e in entries],
                         [("Business Interruption", "12 consecutive hours"), ("Network Recovery", "8 hours")])

    def test_waiting_period_in_prose_and_no_deadline_leak(self):
        policy = fields("A 12-hour waiting period applies to Business Interruption.\n"
                        "The waiting period is defined in the schedule. Notify us within 48 hours.")
        self.assertEqual(values(policy, "waiting_periods"), ["12-hour"])
        self.assertEqual(policy["waiting_periods"].entries[0].context, "Business Interruption")
        self.assertFalse(values(policy, "deductibles"))

    def test_waiting_period_label_order(self):
        policy = fields("Network Recovery: Waiting Period: 6 hours\nBusiness Interruption - 24-hour waiting period")
        self.assertEqual([(e.context, e.value) for e in policy["waiting_periods"].entries],
                         [("Network Recovery", "6 hours"), ("Business Interruption", "24-hour")])

    def test_named_limits_preserve_basis_and_order(self):
        policy = fields("Individual Coverage Limits:\n1. Network Security - $500,000 per claim\n"
                        "2. Data Breach Response:\n$75,000\n3. Network Security - $1,000,000 aggregate\n"
                        "Policy exclusions:\n- War")
        limits = policy["individual_coverage_limits"].entries
        self.assertEqual([(e.context, e.value) for e in limits], [
            ("Network Security", "$500,000 per claim"), ("Network Security", "$1,000,000 aggregate"),
            ("Data Breach Response", "$75,000")])
        self.assertEqual(policy["individual_coverage_limits"].status, "confirmed")
        self.assertEqual(policy["total_coverage_limit"].status, "missing")

    def test_table_limits_do_not_pick_up_totals_or_costs(self):
        policy = fields("Coverage | Limit of Insurance | Deductible\n"
                        "Data Breach | $80,000 | $500\n"
                        "Policy Aggregate Limit | $1,000,000 | -\n"
                        "Annual Premium: $999")
        self.assertEqual(values(policy, "individual_coverage_limits"), ["$80,000"])
        self.assertEqual(values(policy, "deductibles"), ["$500"])
        self.assertEqual(values(policy, "total_coverage_limit"), ["$1,000,000"])

    def test_plain_limit_heading_and_embedded_waiting_period(self):
        policy = fields("Coverage Limits\nNetwork Security: $50,000\n"
                        "Business Interruption - $250,000 (waiting period: 12 hours)")
        self.assertEqual(values(policy, "individual_coverage_limits"), ["$50,000", "$250,000"])
        self.assertEqual(values(policy, "waiting_periods"), ["12 hours"])
        self.assertEqual(policy["waiting_periods"].entries[0].context, "Business Interruption")

    def test_schedule_ending_in_na_does_not_consume_next_row(self):
        policy = fields("Coverage | Status | Limit\nRansomware | Excluded | N/A\n"
                        "Data breach | Included | $20,000")
        self.assertEqual(values(policy, "ransomware"), ["Excluded"])
        self.assertEqual(values(policy, "data_breach"), ["Included"])
        self.assertEqual(values(policy, "individual_coverage_limits"), ["N/A", "$20,000"])

    def test_wrapped_exclusions_are_whole_sentences_with_verbatim_sources(self):
        text = "Exclusions:\r\n1. Losses caused by a deliberate\r\n  act of the insured.\r\n2. War."
        policy = fields(text)
        self.assertEqual(values(policy, "exclusions"), ["Losses caused by a deliberate act of the insured.", "War."])
        self.assertEqual(policy["exclusions"].entries[0].sources[0].quote,
                         "1. Losses caused by a deliberate\r\n  act of the insured.")

    def test_security_conditions_are_separate_even_without_colon(self):
        policy = fields("Policy Exclusions\n- War\n- Failure to maintain backups is excluded.\n"
                        "Minimum Security Requirements\n- You must use multi-factor\n"
                        "authentication on all remote accounts.\n- Keep daily backups.\n"
                        "Claim requirements\n- Report claims immediately.")
        self.assertEqual(values(policy, "exclusions"), ["War", "Failure to maintain backups is excluded."])
        self.assertEqual(values(policy, "security_conditions"), [
            "You must use multi-factor authentication on all remote accounts.", "Keep daily backups."])
        self.assertEqual(values(policy, "claim_requirements"), ["Report claims immediately."])

    def test_excluded_security_failure_is_distinct_from_security_duty(self):
        policy = fields("Exclusions:\n1. Failure to maintain MFA\n2. War\n"
                        "Security controls:\n3. Must maintain backups.")
        self.assertEqual(values(policy, "exclusions"), ["Failure to maintain MFA", "War"])
        self.assertEqual(values(policy, "security_conditions"), ["Must maintain backups."])

    def test_numbered_sections_stop_at_the_next_heading(self):
        policy = fields("Section III - Exclusions\n- War\nSection IV - Security Requirements\n"
                        "- Use MFA.\nSection V - Definitions\n- An event is a loss.")
        self.assertEqual(values(policy, "exclusions"), ["War"])
        self.assertEqual(values(policy, "security_conditions"), ["Use MFA."])

    def test_wrapped_insurer_reference_does_not_become_a_provider(self):
        policy = fields("The insured must notify the\ninsurer within 24 hours.")
        self.assertEqual(policy["insurance_provider"].status, "missing")
        self.assertEqual(values(policy, "claim_requirements"),
                         ["The insured must notify the insurer within 24 hours."])

    def test_separate_duties_in_one_paragraph(self):
        policy = fields("Claim Reporting Requirements:\n"
                        "Report claims within 24 hours. Submit proof of loss within 30 days.")
        claims = policy["claim_requirements"].entries
        self.assertEqual([(e.context, e.deadlines) for e in claims],
                         [("Notice", ["within 24 hours"]), ("Proof of loss", ["within 30 days"])])

    def test_claim_deadlines_attach_to_the_right_step(self):
        policy = fields("Claim requirements:\n1. You must notify the insurer\nwithin 48 hours of discovery.\n"
                        "2. Submit a signed proof of loss within 60 days.\n3. Cooperate with the investigation.")
        claims = policy["claim_requirements"]
        self.assertEqual([entry.context for entry in claims.entries], ["Notice", "Proof of loss", "Cooperation"])
        self.assertEqual([entry.deadlines for entry in claims.entries], [["within 48 hours"], ["within 60 days"], []])
        self.assertEqual(claims.status, "confirmed")
        self.assertIn("insurer within 48 hours of discovery.", claims.entries[0].value)

    def test_continued_claim_has_exact_sources_on_both_physical_pages(self):
        doc = read(make_pdf("Claim requirements:\n- You must notify the insurer\nPage 1 of 2",
                            "Page 2 of 2\nwithin 48 hours of discovery.\nDefinitions"))
        entry = doc.policy["claim_requirements"].entries[0]
        self.assertEqual(entry.value, "You must notify the insurer within 48 hours of discovery.")
        self.assertEqual([(s.page_number, s.quote) for s in entry.sources],
                         [(1, "- You must notify the insurer"), (2, "within 48 hours of discovery.")])
        for source in entry.sources:
            self.assertIn(source.quote, doc.pages[source.page_number - 1].text)

    def test_never_join_across_unreadable_pages(self):
        doc = read(make_pdf("Claims: Notify us", ":image", "within 20 days."))
        self.assertEqual(values(doc.policy, "claim_requirements"), ["Notify us"])
        self.assertEqual(doc.policy["claim_requirements"].entries[0].deadlines, [])
