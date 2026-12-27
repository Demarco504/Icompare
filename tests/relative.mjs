// node --test tests/relative.mjs. These inputs go through FastAPI, not mocked scores.
import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import scoring from "../app/static/scoring.js";
import recommendations from "../app/static/recommendations.js";

const cases = {
  first: ["Annual premium: $1,000\nDeductible: $500 per claim\nTotal limit: $100,000\nRansomware: Included"],
  second: ["Annual premium: $1,500\nDeductible: $900 per claim\nTotal limit: $400,000\nRansomware: Excluded"],
  third: ["Annual premium: $3,000\nDeductible: $1,500 per claim\nTotal limit: $500,000\nRansomware: Included"],
  fourth: ["Annual premium: $2,000"], fifth: ["Annual premium: $1,250"],
  monthly: ["Monthly premium: $125"], otherCurrency: ["Annual premium: CAD 1,500"],
  otherBasis: ["Deductible: $600 per incident"],
  conflict: ["Annual premium: $700","Annual premium: $2,600"],
  partial: ["Annual premium: $700",":image"], missing: ["Policy number: T-123"],
  ambiguous: ["Annual premium: $900","Endorsement\nThe annual premium is now $300."],
  same: ["Annual premium: $1,000"], zeros: ["Total limit: $0\nWaiting period: None"],
  wait: ["Waiting period: 120 minutes"], wait2: ["Waiting period: 8 hours"],
  notice: ["Claims:\n- Notify us within 3 days."], notice2: ["Claims:\n- Notify us within 36 hours."],
  notice3: ["Claims:\n- Notify us within 2 days after discovery."],
  large: ["Annual premium: $900719925474099.91"], large2: ["Annual premium: $900719925474099.92"],
  large3: ["Annual premium: $900719925474099.99"]
};
const docs = JSON.parse(execFileSync(".venv/bin/python", ["-B","-c",`
import asyncio, json, sys
from tests.pdf_samples import make_pdf
from tests.test_extraction import post_files
docs = [(k + ".pdf",make_pdf(*v)) for k,v in json.load(sys.stdin).items()]
status,_,result=asyncio.run(post_files(docs))
assert status == 200
print(json.dumps({doc["filename"][:-4]:doc for doc in result["documents"]}))
`], {input:JSON.stringify(cases)}));
const price="lower_premiums", share="lower_deductibles", cap="higher_coverage_limits";
const original=[docs.first,docs.second,docs.third];
function compare(files, priorities=[price], targets={}, cyber_risks=[]) {
  const scores=scoring.compare(files,{priorities,cyber_risks},targets);
  return files.map((doc,i)=>({doc,score:scores[i]}));
}
const values=items=>items.map(i=>i.score?.percent);
test("blank, mixed and personal goals use the same terms but different scoring",()=>{
  const keys=[price,share,cap];
  const relative=compare(original,keys,{[share]:" "});
  // Middle file earns 3/4 + 3/5 + 3/4 = 2.1 out of 3.
  assert.deepEqual(values(relative),[67,70,33]);
  assert.equal(recommendations.decide(relative).leaders[0].doc,docs.second);
  assert.deepEqual(values(compare(original,keys,{[price]:"1000"})),[67,45,33]);
  const targets={[price]:"1500",[share]:"800",[cap]:"350000"};
  assert.deepEqual(values(compare(original,keys,targets)),[67,67,33]);
  assert.deepEqual(values(compare(original,[])),[undefined,undefined,undefined]);
});
test("two to five files, no ranking with just one, ties and zero",()=>{
  const group=[...original,docs.fourth,docs.fifth];
  assert.deepEqual(values(compare([docs.first])),[null]);
  assert.deepEqual(values(compare([docs.first],[price],{[price]:"1100"})),[100]);
  assert.deepEqual(values(compare(group.slice(0,2))),[100,0]);
  for (const n of [3,4,5]) assert.deepEqual(values(compare(group.slice(0,n))),[100,75,0,50,88].slice(0,n));
  const tied=compare([docs.first,docs.same]);
  assert.deepEqual(values(tied),[100,100]);
  assert.equal(recommendations.decide(tied).state,"tie");
  assert.deepEqual(values(compare([docs.zeros,docs.zeros],[cap])),[0,0]);
});
test("no implicit exchange rates, invented evidence, subset ranges or mismatched bases",()=>{
  for (const bad of ["otherCurrency","conflict","partial","missing","ambiguous"]) {
    const items=compare([...original,docs[bad]]);
    assert(values(items).every(n=>n===null),bad);
    assert.equal(recommendations.decide(items).state,"incomplete");
  }
  assert.deepEqual(values(compare([docs.first,docs.otherBasis],[share])),[null,null]);
  assert.deepEqual(values(compare([docs.notice,docs.notice3],["claim_requirements"])),[null,null]);
  assert(scoring.compare(original,{priorities:[price]}, {},4).every(s=>s.percent===null));
});
test("annual equivalents, normalized durations, zero waits, precise cents and final rounding",()=>{
  assert.deepEqual(values(compare([docs.first,docs.monthly,docs.third])),[100,75,0]);
  assert.deepEqual(values(compare([docs.zeros,docs.wait,docs.wait2],["shorter_waiting_periods"])),[100,75,0]);
  assert.deepEqual(values(compare([docs.notice,docs.notice2],["claim_requirements"])),[100,0]);
  assert.deepEqual(values(compare([docs.large,docs.large2,docs.large3])),[100,88,0]);
});
test("verified coverage shares one vote, missing risk withholds ranking",()=>{
  const keys=[price,"cyber_risks"];
  assert.deepEqual(values(compare(original,keys,{},["ransomware"])),[100,38,50]);
  const missing=compare(original,keys,{},["ransomware","data_breach"]);
  assert(values(missing).every(n=>n===null));
  assert.deepEqual(recommendations.ranks(missing),[]);
});
test("relative recommendations recheck the full set including sources and changes to inputs",()=>{
  const items=compare(structuredClone(original));
  assert.equal(recommendations.decide(items).state,"best");
  assert.deepEqual(recommendations.ranks(items.slice(0,2)),[]);
  items[1].doc.pages[0].text="";
  assert.deepEqual(recommendations.ranks(items),[]);
  assert.deepEqual(values(compare(items.map(i=>i.doc))),[null,null,null]);
});
