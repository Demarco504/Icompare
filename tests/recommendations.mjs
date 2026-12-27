// Use the real FastAPI extraction results and the same scores as the browser.
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
import test from "node:test";
import scoring from "../app/static/scoring.js";
import recommendations from "../app/static/recommendations.js";

const docs = JSON.parse(execFileSync(".venv/bin/python", ["-c", [
  "import asyncio, json",
  "from tests.pdf_samples import declarations, comparison_sample, schedule, wrapped_policy, make_pdf",
  "from tests.test_extraction import post_files",
  "samples = dict(a=declarations(), b=comparison_sample(), c=schedule(), d=wrapped_policy(),",
  "    partial=make_pdf('Ransomware: Included', ':image'),",
  "    waiting=make_pdf('Ransomware: Covered', 'Ransomware: Excluded'),",
  "    monthly=make_pdf('Monthly premium: $175.50', 'Ransomware: Covered'),",
  "    terms=make_pdf('Ransomware: Covered', 'Payment plan: 12 monthly payments of $100.'),",
  "    missing=make_pdf('Policy number: Z-001'))",
  "status, _, data = asyncio.run(post_files([(k+'.pdf', pdf) for k,pdf in samples.items()]))",
  "assert status == 200",
  "print(json.dumps({d['filename'][:-4]: d for d in data['documents']}))"
].join("\n")], {encoding:"utf8"}));

function item(doc, targets = {}, risks = ["ransomware"]) {
  const priorities = [...Object.keys(targets), ...(risks.length ? ["cyber_risks"] : [])];
  return {doc, score: scoring.score(doc, {priorities, cyber_risks:risks}, targets)};
}
const {decide, details} = recommendations;

test("the highest verified score wins in either order, even with duplicate names", () => {
  const goals = {lower_premiums:"1849", higher_coverage_limits:"1800000"};
  const a = item(docs.a, goals);
  const b = item({...docs.b, filename:docs.a.filename}, goals);
  for (const list of [[a,b], [b,a]]) {
    const before = structuredClone(list);
    const result = decide(list);
    assert.equal(result.state, "best");
    assert.equal(result.leaders[0], a);
    assert.equal(result.next, 33);
    assert.equal(a.score.percent, 67);
    assert.deepEqual(list, before);
  }
  const info = details(a);
  assert.deepEqual(info.strengths.map(r => r.key), ["higher_coverage_limits","ransomware"]);
  assert.deepEqual(info.gaps.map(r => r.key), ["lower_premiums"]);
  assert.equal(info.gaps[0].evidence[0].sources[0].page_number, 1);
});

test("every top tie stays tied without breaking it on price or file order", () => {
  const high = item(docs.a), other = item(docs.monthly), low = item(docs.b);
  for (const list of [[other,low,high], [high,other,low]]) {
    const result = decide(list);
    assert.equal(result.state, "tie");
    assert.deepEqual(result.leaders, list.filter(candidate => candidate !== low));
  }
});

test("unscanned, missing, conflicting or partial files prevent a winner", () => {
  const a = item(docs.a), b = item(docs.b);
  assert.equal(decide([a,b], 3).state, "pending");
  for (const doc of [docs.missing, docs.partial, docs.waiting, {status:"encrypted"}]) {
    const unscored = item(doc);
    const result = decide([a,b,unscored]);
    assert.equal(result.state, "incomplete");
    assert.deepEqual(result.blocked, [unscored]);
    assert(!result.leaders);
  }
  assert.equal(decide([docs.a,docs.c].map(d => item(d,{lower_premiums:"2000"}))).state, "incomplete");
});

test("no winner for one policy, no priorities, no goals or all zero scores", () => {
  assert.equal(decide([]).state, "none");
  assert.equal(decide([item(docs.a,{},[])]).state, "none");
  assert.equal(decide([item(docs.a)]).state, "single");
  assert.equal(decide([docs.a,docs.b].map(d => item(d,{lower_premiums:""},[]))).state, "incomplete");
  assert.equal(decide([docs.a,docs.b].map(d => item(d,{lower_premiums:"1"},[]))).state, "zero");
});

test("unselected coverage gaps, exclusions and limits keep their own page references", () => {
  const info = details(item(docs.a));
  assert.deepEqual(info.exclusions[0].evidence.map(e => e.value), ["War", "Intentional acts"]);
  assert.equal(info.exclusions[1].key, "business_interruption");
  assert.equal(info.exclusions[1].evidence[0].sources[0].page_number, 2);
  assert.equal(info.unclear.find(g => g.key === "social_engineering_fraud").evidence.length, 1);
  assert.equal(info.limits.find(g => g.label === "Limits by risk").evidence[0].value, "$80,000");
  assert.equal(info.limits.find(g => g.label === "Total limit").evidence[0].sources[0].page_number, 1);
  const other = details(item(docs.d, {lower_deductibles:"5000"}, []));
  assert(other.missing.includes("ransomware"));
  assert(!other.exclusions.some(g => g.key === "ransomware"));
  assert.equal(other.limits.find(g => g.label === "Safety rules").evidence[0].value, "Keep daily backups.");
  assert.deepEqual(other.limits.find(g => g.label === "Claim steps").evidence[0].sources.map(s => s.page_number), [1,2]);
});

test("quotes support all three calculated costs and payment plans do not set a rate", () => {
  const normal = details(item(docs.a)).premium;
  assert.deepEqual(normal.equivalents, {monthly:"$154.17", quarterly:"$462.50", annual:"$1,850.00"});
  assert.equal(normal.evidence[0].sources[0].quote, "Annual Premium: $1,850");
  assert.deepEqual(details(item(docs.monthly)).premium.equivalents,
    {monthly:"$175.50", quarterly:"$526.50", annual:"$2,106.00"});
  for (const doc of [docs.c, docs.terms]) assert(!details(item(doc)).premium.equivalents);
});

test("bad source locations and incorrect calculated costs cannot be presented as facts", () => {
  const doc = structuredClone(docs.a);
  doc.policy.exclusions.entries[0].sources[0].offset++;
  doc.premium_comparison.equivalents.monthly = "$1.00";
  const info = details(item(doc));
  assert(!info.exclusions.some(g => g.label === "Exclusions"));
  assert(!info.premium.equivalents);
  doc.policy.ransomware.entries[0].sources[0].page_number = 1;
  assert.equal(decide([item(docs.b),item(doc)]).state, "incomplete");
});
