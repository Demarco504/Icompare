"""Rebuild the three marked demonstration PDFs with the project's pypdf."""
from pathlib import Path

from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject


def money(n):
    return "$" + format(n, ",")


def make_policy(name, number, rgb, premium, deductible, total, wait, limits, exclusions, notice, duty):
    writer = PdfWriter()
    writer.add_metadata({"/Title": f"{name} | Fictional cyber policy", "/Author": "CyberVibeCheck"})
    fonts = DictionaryObject()
    for key, face in (("R", "Helvetica"), ("B", "Helvetica-Bold")):
        fonts[NameObject("/" + key)] = writer._add_object(DictionaryObject({
            NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/" + face)}))

    def text(y, words, size=14, font="R", color="0.06 0.12 0.22"):
        lines.append(f"BT {color} rg /{font} {size} Tf 48 {y} Td <{words.encode('ascii').hex()}> Tj ET")

    def section(y, words):
        lines.append(f"0.93 0.95 0.97 rg 40 {y-9} 532 32 re f")
        text(y, words, 13, "B", rgb)

    risks = ("Ransomware", "Data breach", "Business interruption", "Social engineering fraud")
    for page_no in (1, 2):
        page = writer.add_blank_page(width=612, height=792)
        page["/Resources"][NameObject("/Font")] = fonts
        lines = [f"{rgb} rg 0 665 612 127 re f"]
        text(751, "FICTIONAL DEMO ONLY   /   NOT VALID INSURANCE", 13, "B", "1 1 1")
        text(709, name, 26, "B", "1 1 1")
        text(683, "Small business cyber insurance", 15, "R", "1 1 1")
        if page_no == 1:
            section(616, "Declarations")
            for i, line in enumerate([f"Insurance provider: {name}", f"Policy number: {number}",
                                      "Named insured: Copperfield Bookshop (fictional)",
                                      "Policy period: January 1, 2027 to January 1, 2028"]):
                text(574-i*30, line)
            section(432, "Price and protection")
            text(388, f"Annual premium: {money(premium)}")
            text(355, f"Deductible: {money(deductible)} per claim")
            text(322, f"Total coverage limit: {money(total)}")
            text(289, f"Business interruption waiting period: {wait} hours")
            section(234, "How to pay")
            text(193, "Payment terms: One annual payment at the start of the policy.")
            text(151, "See the next page for covered risks, exclusions and claim steps.", 13)
        else:
            section(616, "Benefits by risk")
            for i, (risk, cap) in enumerate(zip(risks, limits)):
                state = f"Covered up to {money(cap)}" if cap else "Not covered"
                text(574-i*30, f"{risk}: {state}")
            section(430, "Policy exclusions:")
            for i, exclusion in enumerate(exclusions):
                text(387-i*29, "- " + exclusion)
            section(294, "Claim requirements:")
            text(250, f"- You must notify the insurer within {notice} hours.")
            text(218, "- " + duty)
            section(160, "Security requirements:")
            text(119, "- You must keep daily backups of business data.")
        lines.append(f"{rgb} rg 48 78 516 1 re f")
        text(51, f"FICTIONAL DEMO   /   NO COVER IS PROVIDED                         Page {page_no} of 2", 11, "B", rgb)
        stream = DecodedStreamObject()
        stream.set_data("\n".join(lines).encode("ascii"))
        page[NameObject("/Contents")] = writer._add_object(stream)
    with Path(__file__).with_name(name.replace(" ", "-") + ".pdf").open("wb") as output:
        writer.write(output)


if __name__ == "__main__":
    make_policy("Cedar Vale Mutual", "CV-27081", "0.02 0.32 0.32", 1920, 1000, 2000000, 8,
                [250000, 500000, 300000, 75000], ["War", "Deliberate acts by the insured"], 48,
                "You must send proof of loss within 30 days.")
    make_policy("Harbor Finch Insurance", "HF-27142", "0.10 0.24 0.48", 1620, 2500, 1500000, 12,
                [125000, 350000, 150000, 25000], ["Prior acts", "Unlicensed software"], 36,
                "You must keep receipts for all repair costs.")
    make_policy("Summit Grove Assurance", "SG-27313", "0.35 0.20 0.40", 1080, 5000, 1000000, 24,
                [None, 150000, 50000, None], ["Known incidents", "Failure to install security patches"], 72,
                "You must submit a proof of loss within 14 days.")
