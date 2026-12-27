"""Create small test PDFs in memory for the API and browser tests."""

from io import BytesIO
from secrets import token_hex

from pypdf import PdfWriter
from pypdf.generic import (
    DecodedStreamObject, DictionaryObject, NameObject, NumberObject,
)


def make_pdf(*pages: str, encrypted: bool = False) -> bytes:
    writer = PdfWriter()
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })
    for value in pages:
        page = writer.add_blank_page(width=612, height=792)
        if not value:
            continue
        content = DecodedStreamObject()
        if value == ":image":
            image = DecodedStreamObject()
            image.set_data(b"\xff\x00\x00")
            image.update({
                NameObject("/Type"): NameObject("/XObject"),
                NameObject("/Subtype"): NameObject("/Image"),
                NameObject("/ColorSpace"): NameObject("/DeviceRGB"),
                NameObject("/Width"): NumberObject(1),
                NameObject("/Height"): NumberObject(1),
                NameObject("/BitsPerComponent"): NumberObject(8),
            })
            page["/Resources"][NameObject("/XObject")] = DictionaryObject({
                NameObject("/Photo"): writer._add_object(image)
            })
            content.set_data(b"q 200 0 0 200 100 300 cm /Photo Do Q")
        else:
            page["/Resources"][NameObject("/Font")] = DictionaryObject({
                NameObject("/F1"): font
            })
            lines = [f"<{line.encode('ascii').hex()}> Tj" for line in value.splitlines()]
            text = " T* ".join(lines)
            content.set_data(f"BT /F1 12 Tf 18 TL 50 720 Td {text} ET".encode("ascii"))
            if value == ":broken":
                content[NameObject("/Filter")] = NameObject("/InvalidFilter")
        page[NameObject("/Contents")] = writer._add_object(content)
    if encrypted:
        writer.encrypt(token_hex(16))  # Disposable key for the locked-file test only.
    out = BytesIO()
    writer.write(out)
    return out.getvalue()


def declarations():
    return make_pdf(
        """Insurance Provider: Example Insurance Co.
Policy Number: TEST-100
Effective date: January 1, 2026
Expiration date: January 1, 2027
Annual Premium: $1,850
Total Coverage Limit: $2,000,000
Deductible: $2,500 per claim
Data Breach Waiting Period: 8 hours""",
        """Ransomware Coverage: Included
Data Breach Coverage: Covered up to $80,000
Business Interruption: Not covered
Social Engineering Fraud: Optional
Policy Exclusions:
- War
- Intentional acts
Claim Requirements:
- You must notify the insurer within 48 hours.""",
    )


def schedule():
    return make_pdf(
        """CARRIER
Example Mutual
Policy No. X-111
Policy term: 2026-06-01 through 2027-06-01
Annual premium $1,200
Policy Aggregate Limit $500,000""",
        """Coverage | Status | Limit | Retention
Ransomware | Excluded | N/A | N/A
Data breach | Included | $200,000 | $1,000
Social engineering fraud | Covered | $50,000 | $500
Network security | Included | $250,000 | $1,500
Annual premium: $1,600""",
    )


def wrapped_policy():
    return make_pdf(
        """Cyber Policy | Page 1 of 2
Policy Period: From July 1, 2025 at 12:01 a.m.
To July 1, 2026 at 12:01 a.m.
Deductible: $5,000
Business Interruption Waiting Period: 12 hours
Policy Exclusions:
- War
Security Conditions
- Keep daily backups.
Claims:
- You must notify the insurer
Page 1 of 2""",
        """Cyber Policy | Page 2 of 2
within 48 hours of discovery.
Definitions
Deductible means the amount you pay.
Page 2 of 2""",
    )


def manual_regression():
    """Synthetic layout reproducing the four reported symptoms."""
    return make_pdf(
        """Expiration Date: July 1, 2027
Deductible: $5,000 per covered incident
Coverage Schedule
Ransomware: $200,000
Data Breach Response: $300,000
Business Interruption: $400,000
Social Engineering Fraud: $25,000""",
        """Business interruption coverage begins after a 12-hour waiting period.
END OF FICTIONAL SAMPLE - NOT VALID INSURANCE""",
    )


def narrative():
    return make_pdf(
        """The insurer for this policy is Pine Creek Mutual.
Your policy reference is PCR-923.
Coverage starts on April 15, 2026.
Coverage ends on April 15, 2027.
The premium for this policy year is $1,735.50.
The most we will pay for all claims combined is $2,000,000.""",
        """You pay the first $2,500 per covered incident.
We will pay up to $75,000 for data breach response.
For business interruption, we will pay no more than $190,000 per claim.""",
    )


def alternate_terms():
    return make_pdf(
        """Your insurer: Summit Underwriters
Policy reference: CX-422
Period of cover: 2026-03-31 to 2027-03-31
Cost per year: USD 1,275
Maximum payout for all claims: USD 900,000
Your share of each loss: USD 1,200
The maximum payable for network security is USD 66,000.""",
        """The initial 10 hours of business interruption are not covered.
We will not pay for loss caused by deliberate misconduct.
Remote access requires multi-factor authentication.
You must send written notice of a claim""",
        "within 72 hours of discovery.",
    )


def conflicting_terms():
    return make_pdf(
        "Annual premium: $1,200\nPolicy ends on 04/05/2027.",
        "The yearly premium is $1,900.\nYou pay the first $900 per claim if approved.",
    )


def unrelated_values():
    return make_pdf(
        """A monthly premium of $150 applies.
The broker charged a fee of $900.
Invoice due date: 2026-09-12
The deductible means the portion of a loss paid by you.
For example, you pay the first $300 per incident.
END OF EXHIBIT 2027-06-19""",
    )


def comparison_sample():
    return make_pdf(
        """Insurer: North Mutual
Policy number: NORTH-24
Annual premium: $1,845.06
Payment plan: 12 monthly payments of $175.
Deductible: $875 per covered incident
Total limit: $1,500,000""",
        """Data breach: $121,000 per claim
Business interruption waiting period: 6 hours
Ransomware: Not covered
Exclusions:
- Prior claims.
Claims:
- You must notify the insurer within 36 hours.""",
    )


if __name__ == "__main__":
    import json
    from base64 import b64encode

    samples = [make_pdf("First page", ":image", "Last page <test>"), declarations(), schedule(),
               wrapped_policy(), manual_regression(), narrative(), comparison_sample()]
    print(json.dumps([b64encode(pdf).decode() for pdf in samples]))
