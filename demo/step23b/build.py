"""Create three fictional two-page acceptance fixtures. No application code or scoring is used."""
from pathlib import Path
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

def price(value):
    return "$" + format(value, ",")

def build(file, name, number, base, final, deductible, total, wait, limits, notice, duty, exclusions, security):
    writer = PdfWriter()
    writer.add_metadata({"/Title": f"{name} | Fictional test policy"})
    fonts = DictionaryObject()
    for key, face in [("R", "Helvetica"), ("B", "Helvetica-Bold")]:
        fonts[NameObject("/"+key)] = writer._add_object(DictionaryObject({
            NameObject("/Type"): NameObject("/Font"), NameObject("/Subtype"): NameObject("/Type1"),
            NameObject("/BaseFont"): NameObject("/"+face)}))

    def row(y, words, size=13, bold=False, color="0.05 0.12 0.24"):
        face = "B" if bold else "R"
        lines.append(f"BT {color} rg /{face} {size} Tf 42 {y} Td <{words.encode('ascii').hex()}> Tj ET")

    def section(y, title):
        lines.append(f"0.92 0.96 1 rg 34 {y-8} 544 30 re f")
        row(y,title,14,True,"0.03 0.25 0.50")

    for n in [1,2]:
        page=writer.add_blank_page(width=612,height=792)
        page[NameObject("/Resources")]=DictionaryObject({NameObject("/Font"):fonts})
        lines=["0.05 0.19 0.36 rg 0 695 612 97 re f"]
        row(756,"FICTIONAL TEST ONLY   /   NO VALID INSURANCE",12,True,"1 1 1")
        row(715,name,24,True,"1 1 1")
        if n==1:
            section(653,"Declarations")
            row(617,"Insurer: "+name)
            row(593,"Policy number: "+number)
            row(569,"Named insured: Lakeshore Ceramics LLC (fictional)")
            row(545,"Policy period: January 1, 2027 to December 31, 2027")
            row(521,"Annual premium: "+price(base))
            row(497,"Deductible: "+price(deductible)+" per incident")
            row(473,"Total coverage limit: "+price(total))
            row(449,f"Business interruption waiting period: {wait} hours")
            section(399,"Coverage schedule")
            for y,label,amount in zip([359,325,291,257],["Ransomware","Data breach","Business interruption","Social engineering fraud"],limits):
                row(y,label+": "+("Covered up to "+price(amount) if amount else "Not covered"))
            row(207,"The listed benefits share one annual cap. A single event has one deductible.")
            row(180,"For an insured loss, we pay reasonable response costs and lost net income")
            row(158,"where the corresponding benefit is included in the schedule above.")
            row(109,"Read the changes on page 2 before paying the invoice.",13,True)
        else:
            section(652,"Claim requirements:")
            row(615,f"- You must notify the insurer within {notice}.")
            row(587,"- "+duty)
            section(538,"Policy exclusions:")
            row(500,"- "+exclusions[0])
            row(472,"- "+exclusions[1])
            section(419,"Security requirements:")
            row(381,"- You must maintain "+security+".")
            section(320,"Billing")
            row(281,"Payment terms: One payment at the start of the policy year.")
            row(220,"This endorsement applies to this policy.",14,True)
            row(188,"The annual premium of "+price(base)+" is replaced by "+price(final)+".")
            row(156,"End of endorsement.")
        row(42,f"FICTIONAL   /   FOR SOFTWARE TESTING ONLY                         Page {n} of 2",11,True)
        stream=DecodedStreamObject()
        stream.set_data("\n".join(lines).encode("ascii"))
        page[NameObject("/Contents")]=writer._add_object(stream)
    writer.write(str(Path(__file__).with_name(file+".pdf")))

if __name__=="__main__":
    build("01-Birch-Lane","Birch Lane Mutual","BL-4815",1450,1390,2000,400000,36,
          [0,125000,80000,0],"72 hours","You must keep receipts for all repairs.",
          ["Prior incidents","Unlicensed software"],"weekly backups")
    build("02-Quartz-Point","Quartz Point Assurance","QP-9682",4250,4120,8000,3000000,6,
          [800000,1250000,600000,200000],"21 days","You must send proof of loss within 45 days.",
          ["War","Deliberate acts"],"daily backups")
    build("03-Larkspur","Larkspur Indemnity","LI-6317",3150,2950,4000,1250000,10,
          [300000,600000,275000,65000],"15 days","You must preserve evidence.",
          ["Physical property damage","Contractual fines"],"multi-factor authentication")
