"""Local premium math, evidence, ambiguity and upload regressions."""

import unittest
from unittest.mock import patch

from app.services.comparison import compare_premiums
from app.services.policy_extraction import Finding, PolicyField, extract_policy
from app.services.policy_text import Source
from tests.pdf_samples import comparison_sample, declarations, make_pdf, schedule, wrapped_policy
from tests.test_extraction import post_files


def prices(*text):
    pages = dict(enumerate(text, 1))
    annual = extract_policy(pages.items())["annual_premium"]
    return compare_premiums(annual, pages)


class ComparisonTests(unittest.TestCase):
    def test_round_to_cents_independently_from_original(self):
        cost = prices("Annual premium: $1,845.06")
        self.assertEqual(cost.equivalents.model_dump(), {
            "annual": "$1,845.06", "quarterly": "$461.27", "monthly": "$153.76",
        })
        self.assertEqual(cost.rates[0].entry.value, "$1,845.06")
        self.assertFalse(cost.terms)
        self.assertEqual(prices("Annual premium: $0").equivalents.monthly, "$0.00")

    def test_explicit_rates_and_currency(self):
        for line, period, annual, quarterly, monthly in [
            ("Quarterly premium: CAD 600", "quarterly", "CAD 2,400.00", "CAD 600.00", "CAD 200.00"),
            ("Premium: £112 per month", "monthly", "£1,344.00", "£336.00", "£112.00"),
            ("Monthly premium: €25.50", "monthly", "€306.00", "€76.50", "€25.50"),
            ("Premium (quarterly): $10", "quarterly", "$40.00", "$10.00", "$3.33"),
            ("Premium: USD 25 annually", "annual", "USD 25.00", "USD 6.25", "USD 2.08"),
            ("Yearly premium: $1.2 million", "annual", "$1,200,000.00", "$300,000.00", "$100,000.00"),
        ]:
            with self.subTest(line=line):
                result = prices(line)
                self.assertEqual(result.rates[0].period, period)
                eq = result.equivalents
                self.assertEqual((eq.annual, eq.quarterly, eq.monthly), (annual, quarterly, monthly))
                self.assertEqual(result.rates[0].entry.sources[0].quote, line)

    def test_payment_amount_does_not_change_premium(self):
        for line in ["Payment plan: 12 monthly payments of $175.", "Premium payable in 12 installments.",
                     "Billing: quarterly", "Monthly payment: $175", "Premium payment terms: Monthly"]:
            with self.subTest(line=line):
                result = prices("Annual premium: $1,800", line)
                self.assertEqual(result.equivalents.monthly, "$150.00")
                self.assertEqual(result.terms[0].value, line)
                self.assertEqual(result.terms[0].sources[0].page_number, 2)
                self.assertIsNone(prices(line).equivalents)

    def test_distinct_terms_and_mixed_rate_periods(self):
        result = prices("Annual premium: $1,200\nPremium: $100 monthly",
                        "Payment frequency: monthly\nPayment frequency: quarterly")
        self.assertEqual(result.equivalents.quarterly, "$300.00")
        self.assertTrue(all(t.review_reason for t in result.terms))
        self.assertEqual(len(result.rates), 2)
        self.assertEqual(len(result.terms), 2)

    def test_no_price_for_unknown_or_excluded_coverage(self):
        for line in ("Ransomware: Excluded", "Deductible: $2,500", "Coverage limit: $50,000",
                     "A monthly premium of $150 may apply.", "Broker fee: $25", "No text", ""):
            result = prices(line)
            self.assertIsNone(result.equivalents)
            self.assertEqual(result.rates, [])
            self.assertEqual(result.problem, "")

    def test_unclear_or_conflicting_prices_have_no_math(self):
        for line in ["Annual premium: $450 if approved", "Annual premium: $1,12", "Premium: $600",
                     "Annual premium: 1400", "Quarterly premium: $100 or $200",
                     "Monthly premium: $100\nAnnual premium: $1000",
                     "Annual premium: $1,200\nAnnual premium: $1,600",
                     "Quarterly premium: $300\nMonthly premium: CAD 100"]:
            with self.subTest(line=line):
                result = prices(line)
                self.assertIsNone(result.equivalents)
                self.assertTrue(result.problem)

    def test_repeated_annual_quotes_keep_both_page_links(self):
        result = prices("Annual premium: $1,200", "Annual premium: $1200.00")
        entry, = result.rates
        self.assertEqual(result.equivalents.monthly, "$100.00")
        self.assertEqual([s.page_number for s in entry.entry.sources], [1, 2])

    def test_reject_unverified_source_or_substring(self):
        line = "Annual premium: $500"
        for value, position, quote in [("$50", 0, line), ("$500", 1, line), ("$900", 0, "Annual premium: $900")]:
            source = Source(page_number=1, offset=position, quote=quote)
            field = PolicyField(entries=[Finding(value=value, sources=[source])])
            self.assertIsNone(compare_premiums(field, {1: line}).equivalents)

    def test_money_stays_exact_for_large_amounts(self):
        result = prices("Monthly premium: $90,071,992,547,409.91")
        self.assertEqual(result.equivalents.annual, "$1,080,863,910,568,918.92")


class ComparisonApiTests(unittest.IsolatedAsyncioTestCase):
    async def test_one_to_five_in_order_even_with_same_filename(self):
        samples = [comparison_sample(), schedule(), wrapped_policy(), declarations(),
                   make_pdf("Monthly premium: $22.50")]
        for count in range(1, 6):
            with self.subTest(count=count):
                status, headers, result = await post_files([("same.pdf", d) for d in samples[:count]])
                self.assertEqual((status, headers[b"cache-control"]), (200, b"no-store"))
                docs = result["documents"]
                self.assertEqual(len(docs), count)
                actual = [doc["premium_comparison"]["equivalents"] for doc in docs]
                self.assertEqual([eq and eq["monthly"] for eq in actual],
                                 ["$153.76", None, None, "$154.17", "$22.50"][:count])
                for doc in docs:
                    cost = doc["premium_comparison"]
                    for entry in cost["terms"] + [rate["entry"] for rate in cost["rates"]]:
                        self.assertTrue(entry["sources"])
                        for source in entry["sources"]:
                            text = doc["pages"][source["page_number"] - 1]["text"]
                            self.assertTrue(text.startswith(source["quote"], source["offset"]))

    async def test_failed_and_partial_files_do_not_shift_results(self):
        _, _, result = await post_files([("one.pdf", b""), ("two.pdf", make_pdf(":image")),
                                         ("three.pdf", make_pdf(":image", "Annual premium: $300"))])
        empty, scan, partial = result["documents"]
        self.assertNotIn("premium_comparison", empty)
        self.assertNotIn("premium_comparison", scan)
        self.assertEqual(partial["status"], "partial")
        rate, = partial["premium_comparison"]["rates"]
        self.assertEqual(rate["entry"]["sources"][0]["page_number"], 2)

    async def test_comparison_error_keeps_extraction(self):
        with patch("app.main.compare_premiums", side_effect=ValueError("sensitive")):
            status, _, result = await post_files([("a.pdf", declarations())])
        doc, = result["documents"]
        self.assertEqual(status, 200)
        self.assertEqual(doc["policy"]["annual_premium"]["entries"][0]["value"], "$1,850")
        self.assertNotIn("sensitive", doc["message"])
        self.assertNotIn("premium_comparison", doc)
