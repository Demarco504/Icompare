// Real FastAPI extraction, then the same scoring and decision functions as the browser.
// ICOMPARE_LIVE=1 also exercises local Qwen. All inputs are synthetic, in memory.
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
import test from "node:test";
import scoring from "../app/static/scoring.js";
import recommendations from "../app/static/recommendations.js";
const {decide} = recommendations;

const samples = {
  policyPrice: ["Annual premium: $1,200", "The annual premium for this policy is $1,900."],
  splitExclusions: ["Policy exclusions:\n- War\n- Fraud",
    "- Failure to install patches.\n- Prior acts.\nClaims:\n- You must notify the insurer within 36 hours."],
  incompleteList: ["Exclusions:\n1. War", "3. Prior acts\nClaims:\n- Notify us within 24 hours."],
  other: ["Annual premium: $1,600\nDeductible: $1,500 per incident\nRansomware: Excluded"],
  zero: ["Coverage | Status | Limit | Retention\nRansomware | Included | $0 | $500"],
  split: ["Ransomware: Included", "Ransomware limit: $0"],
  condition: ["Ransomware: Covered", "This coverage applies only if written approval is obtained."],
  amendment: ["Deductible: $250", "ENDORSEMENT\nThe deductible is changed to $10,000 per incident."],
  zeroInline: ["Ransomware: Covered up to $0"],
  revisedLimit: ["Total coverage limit: $2,000,000", "The policy limit is superseded by Schedule B."],
  revisedWait: ["Waiting period: 12 hours", "Rider 7\nThe waiting period is changed to 2 days."],
  revisedPrice: ["Annual premium: $1,000", "AMENDMENT\nThe premium is now $5,000."],
  // Also use the original audit fixtures conflicting_terms and amended_cost below.
};
const extra = {
  inline: ["Ransomware: Covered up to $0"],
  globalZero: ["Ransomware: Included\nTotal coverage limit: $0"],
  ambiguousLimit: ["Coverage | Status | Limit | Retention\nRansomware | Covered | N/A | $100"],
  largeRetention: ["Ransomware: Included\nRansomware limit: $1,000\nRansomware deductible: $1,000"],
  excluded: ["Coverage | Status | Limit | Retention\nRansomware | Excluded | $0 | N/A"],
  positive: ["Ransomware: Included\nRansomware limit: $5,000\nRansomware deductible: $0\nData breach limit: $0"],
  noLimit: ["Ransomware: Included"],
  limitConflict: ["Ransomware: Included\nRansomware limit: $10,000", "Ransomware limit: $20,000"],
  altZero: ["Ransomware: Included", "We will pay up to $0 for ransomware."],
  plainChange: ["Annual premium: $1,050", "The yearly premium is $1,900."],
  altDeductible: ["Deductible: $500", "The insured pays the first $5,000 per loss."],
  altLimit: ["Total coverage limit: $2,000,000", "The most we will pay for all claims combined is $900,000."],
  altWait: ["Waiting period: 6 hours", "Time excess: 48 hours"],
  altAnnual: ["Monthly premium: $100", "The yearly premium is $1,300."],
  repeated: ["Annual premium: $1,200", "Cost per year: $1200.00."],
  excludedDecoy: ["Annual premium: $1,200", "For example, the yearly premium is $4,000.\nBroker fee: $50."],
  uncertain: ["Annual premium: $1,000\nDeductible: $300", "Proposed amendment\nThe deductible is replaced by $9,000."],
  revoked: ["Annual premium: $1,200", "The annual premium shown in the declarations is superseded."],
  ambiguous: ["Total limit: $2,000,000", "Amendment 4\nTotal limit: $500,000"],
  scoped: ["Deductible: $250", "Endorsement applies only to network security.\nThe deductible is changed to $10,000."],
  changedRisk: ["Ransomware: Included", "Endorsement 2\nRansomware coverage is deleted."],
  replaced: ["Deductible: $250 per incident", "This endorsement applies to this policy.\nThe deductible of $250 per incident is replaced by $10,000 per incident."],
  wrongOriginal: ["Deductible: $300", "This endorsement applies to this policy.\nThe deductible of $250 is replaced by $500."],
  otherPolicy: ["Policy number: ABC-1\nDeductible: $250", "Endorsement for policy XYZ-2\nThe deductible of $250 is replaced by $500."],
  conditionalChange: ["Deductible: $250", "This endorsement applies to this policy.\nThe deductible of $250 is replaced by $500 if approved."],
  effective: ["Annual premium: $1,000", "This amendment applies to this policy.\nThe annual premium of $1,000 is replaced by $1,800."],
  chained: ["Annual premium: $1,000", "This amendment applies to this policy.\nThe annual premium of $1,000 is replaced by $1,800.", "The annual premium is changed to $2,500."],
  blanket: ["Annual premium: $1,000", "This endorsement supersedes all prior provisions."],
  lower: ["Deductible: $2,500", "This rider applies to this policy.\nThe deductible of $2,500 is replaced by $2."],
  retention: ["Ransomware: Included", "Deductible: $800\nYour deductible is $1,200."],
  bare: ["Ransomware: Included", "Limit: $0"],
  globalText: ["Ransomware: Included", "The total coverage limit is $0."],
  timeClash: ["Ransomware: Included", "Ransomware waiting period: 4 hours\nRansomware waiting period: 8 hours"],
  draft: ["Deductible: $250", "Draft endorsement\nThis endorsement applies to this policy.\nThe deductible of $250 is replaced by $500."],
  temp: ["Deductible: $250", "This endorsement applies to this policy.\nThe deductible of $250 is replaced by $500.\nEffective only if approved."],
};

function extract(mode) {
  const script = `
import asyncio, json, sys
from contextlib import nullcontext
from unittest.mock import patch
from app.services.ollama import ollama
from tests.pdf_samples import make_pdf, conflicting_terms
from tests.policy_accuracy import amended_cost
from tests.test_extraction import post_files
mode = sys.argv[1]
def empty(messages, schema, timeout):
    return {"message":{"content":json.dumps({k:[] for k in schema["properties"]})}}
files = [(n+".pdf",make_pdf(*p)) for n,p in json.load(sys.stdin).items()]
files += [("conflicting_terms.pdf", conflicting_terms()), ("amended_cost.pdf", amended_cost())]
effects = {"empty":empty, "unavailable":OSError(), "timeout":TimeoutError()}
mock = patch.object(ollama, "chat", side_effect=effects[mode]) if mode in effects else nullcontext()
expected = {"off":None, "unavailable":"unavailable", "busy":"unavailable", "timeout":"unavailable"}.get(mode,"complete")
try:
    out = {}
    with mock, (ollama.lock if mode=="busy" else nullcontext()):
        for i in range(0,len(files),5):
            status,headers,result=asyncio.run(post_files(files[i:i+5],ai_review=mode!="off",timeout=500))
            assert status==200 and headers[b"cache-control"] == b"no-store"
            for doc in result["documents"]:
                assert doc["policy"] and doc["status"]=="ok"
                assert doc.get("ai_review",{}).get("status")==expected, (mode,doc["filename"])
                out[doc["filename"][:-4]]=doc
    print(json.dumps(out))
finally:
    ollama.stop()
`;
  return JSON.parse(execFileSync(".venv/bin/python", ["-c",script,mode], {
    input:JSON.stringify(mode === "live" ? samples : {...samples,...extra}), encoding:"utf8"
  }));
}

const risk = "cyber_risks", ded = "lower_deductibles", price = "lower_premiums";
function item(doc, key = risk, goal = "1000") {
  const score = scoring.score(doc, {priorities:[key],cyber_risks:["ransomware"]}, {[key]:goal});
  return {doc,score};
}
function blocked(doc, other, key, goal, pages) {
  const a = item(doc,key,goal), b = item(other,key,goal);
  assert.equal(a.score.percent, null, doc.filename);
  assert.equal(decide([a,b]).state,"incomplete",doc.filename);
  assert.equal(decide([b,a]).leaders,undefined,doc.filename);
  const evidence = a.score.rows.flatMap(row => row.evidence);
  assert(evidence.every(scoring.evidenceCheck(doc)),doc.filename);
  assert.deepEqual([...new Set(evidence.flatMap(e=>e.sources.map(s=>s.page_number)))].sort(), pages,doc.filename);
}
for (const mode of ["off","unavailable","empty","busy","timeout",...(process.env.ICOMPARE_LIVE ? ["live"] : [])]) {
  const docs = extract(mode);
  test(mode + " — a policy-specific second premium blocks the budget score and winner", () => {
    const doc = docs.policyPrice;
    blocked(doc,docs.other,price,"1500",[1,2]);
    assert.equal(item(doc,price,"1500").score.rows[0].state,"conflict");
    assert.equal(doc.premium_comparison.equivalents,null);
    assert.deepEqual(doc.policy.annual_premium.entries.map(e=>e.value),["$1,200","$1,900"]);
  });
  test(mode + " — exclusions continue through the page break and stop before claims", () => {
    const doc = docs.splitExclusions;
    const field = doc.policy.exclusions;
    assert.deepEqual(field.entries.map(e=>[e.value,e.sources[0].page_number]),
      [["War",1],["Fraud",1],["Failure to install patches.",2],["Prior acts.",2]]);
    assert(field.entries.every(scoring.evidenceCheck(doc)));
    assert.equal(field.status,"confirmed");
    assert.equal(doc.policy.claim_requirements.entries[0].sources[0].page_number,2);
    assert.equal(docs.incompleteList.policy.exclusions.status,"review");
  });
  test(mode + " — a zero limit or separate approval condition prevents a ransomware win", () => {
    for (const name of ["zero","zeroInline","split","condition"]) {
      blocked(docs[name],docs.other,risk,"",name.startsWith("zero")?[1]:[1,2]);
      assert.equal(item(docs[name]).score.rows[0].points,null);
      assert.equal(docs[name].policy.ransomware.status,"review");
    }
  });
  test(mode + " — an endorsement with unclear precedence blocks an award", () => {
    blocked(docs.amendment,docs.other,ded,"1000",[1,2]);
    assert.equal(docs.amendment.policy.deductibles.status,"review");
    for (const [name,key] of [["revisedPrice",price],["revisedWait","shorter_waiting_periods"],
      ["revisedLimit","higher_coverage_limits"]]) {
      blocked(docs[name],docs.other,key,"1000",[1,2]);
      assert(item(docs[name],key).score.changes.length);
    }
  });
  test(mode + " — both original fallback conflicts withhold the score and winner", () => {
    blocked(docs.conflicting_terms,docs.other,price,"1500",[1,2]);
    blocked(docs.amended_cost,docs.other,ded,"900",[1,2]);
    assert.equal(docs.conflicting_terms.premium_comparison.equivalents,null);
  });
  if (mode !== "off") continue;
  test("limit, wait and cost conflicts include the pages needed to resolve them", () => {
    for (const name of ["globalText","bare","retention","timeClash"])
      blocked(docs[name],docs.other,risk,"",[1,2]);
    const old = item(docs.noLimit);
    old.doc = docs.split;
    assert.equal(decide([old,item(docs.other)]).state,"incomplete");
  });
  test("an amended value needs the original, scope and new quote, even for a price cut", () => {
    assert.equal(item(docs.lower,ded).score.percent,100);
    for (const n of [0,1,2]) {
      const doc = structuredClone(docs.replaced);
      doc.policy.deductibles.entries[0].sources.splice(n,1);
      assert.equal(item(doc,ded).score.percent,null);
    }
    const doc = structuredClone(docs.replaced);
    doc.policy.deductibles.entries[0].value = "$250 per incident";
    assert.equal(item(doc,ded).score.percent,null);
    for (const name of ["draft","temp"]) blocked(docs[name],docs.other,ded,"1000",[1,2]);
    assert.equal(item(docs.blanket,price).score.percent,null);
  });
  test("risk evidence respects scope, positive deductibles, exclusions and missing limits", () => {
    for (const name of ["inline","globalZero","ambiguousLimit","largeRetention","limitConflict","altZero"])
      assert.equal(item(docs[name]).score.percent,null,name);
    assert.equal(item(docs.excluded).score.percent,0);
    for (const name of ["positive","noLimit"]) assert.equal(item(docs[name]).score.percent,100,name);
    // Old or inconsistent extraction state must not bypass the browser check.
    const raw = structuredClone(docs.split);
    for (const field of Object.values(raw.policy)) {
      if (field.entries.length) field.status="confirmed";
      for (const e of field.entries) e.review_reason="";
    }
    assert.equal(item(raw).score.percent,null);
  });
  test("alternate financial and waiting-period wording conflicts without model help", () => {
    for (const [name,key] of [["plainChange",price],["altAnnual",price],["altDeductible",ded],
      ["altLimit","higher_coverage_limits"],["altWait","shorter_waiting_periods"]])
      blocked(docs[name],docs.other,key,"1500",[1,2]);
    for (const name of ["repeated","excludedDecoy"]) assert.equal(item(docs[name],price,"1200").score.percent,100,name);
  });
  test("unresolved, conditional, revoked, scoped or competing changes cannot win", () => {
    for (const [name,key] of [["uncertain",ded],["revoked",price],["ambiguous","higher_coverage_limits"],
      ["scoped",ded],["changedRisk",risk],["wrongOriginal",ded],["otherPolicy",ded],["conditionalChange",ded]])
      blocked(docs[name],docs.other,key,"1000",[1,2]);
    assert.equal(item(docs.uncertain,price,"2000").score.percent,null);
    assert.equal(item(docs.chained,price,"3000").score.percent,null);
  });
  test("a clear, applicable, exact replacement uses the new amount and retains both citations", () => {
    for (const [name,key,amount] of [["replaced",ded,"$10,000 per incident"],["effective",price,"$1,800"]]) {
      const result=item(docs[name],key,"1000").score;
      assert.equal(result.percent,0,name);
      const [e]=result.rows[0].evidence;
      assert.equal(e.value,amount);
      assert.deepEqual([...new Set(e.sources.map(s=>s.page_number))].sort(),[1,2]);
    }
    assert.equal(docs.effective.premium_comparison.equivalents.monthly,"$150.00");
  });
}
