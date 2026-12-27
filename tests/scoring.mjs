// node --test tests/scoring.mjs. Use the real local extraction route with in-memory PDFs.
import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import scoring from "../app/static/scoring.js";

const samples = {
  annual: ["Annual premium: $1,800\nDeductible: $1,200 per claim\nTotal limit: $1.5 million",
    "Waiting period: 12 hours\nRansomware: Included\nBusiness interruption: Excluded\nClaims:\n- You must notify the insurer within 2 days."],
  monthly: ["Monthly premium: $150.01\nPayment plan: 12 monthly payments of $200"],
  quarter: ["Quarterly premium: CAD 400.00"],
  bills: ["Payment plan: 12 monthly payments of $175."],
  costClash: ["Annual premium: $1,800", "Annual premium: $2,000"],
  timeClash: ["Claims:\n- You must notify the insurer within 12 hours.\n- You must notify the insurer within 24 hours."],
  coverClash: ["Data breach: Covered", "Data breach: Excluded"],
  split: ["Claims:\n- You must notify the insurer", "within 48 hours of discovery."],
  schedule: ["Data breach deductible: $500\nRansomware deductible: $4,000\nData breach waiting period: 90 minutes\nBusiness interruption waiting period: 1 day"],
  partial: ["Ransomware: Covered", ":image"],
  limits: ["Ransomware: $10,000\nData breach: Covered up to $50,000\nSocial engineering fraud: Optional"],
  waitOnly: ["Business interruption coverage begins after a 12-hour waiting period."],
  percentage: ["Deductible: 10%"],
  unclearTime: ["Waiting period: 2 business days\nClaims:\n- You must notify the insurer promptly."],
  writtenTime: ["Waiting period: twelve (12) hours\nClaims:\n- You must notify the insurer within forty-eight hours."],
  mixedTime: ["Waiting period: twelve (18) hours"],
  zeroCover: ["Data breach: Covered up to $0"],
  exclusion: ["Ransomware: Included\nExclusions:\n- Ransomware"],
  none: ["Deductible: None\nWaiting period: None"],
  wrongStep: ["Claims:\n- You must submit a proof of loss within 30 days."],
  large: ["Annual premium: $900719925474099.91"],
  conditional: ["Ransomware: Covered only if approved"],
  explicitNo: ["Ransomware: Not covered"],
  differentScope: ["Total limit: $1,500,000 per claim"]
};
const docs = JSON.parse(execFileSync(".venv/bin/python", ["-c", [
  "import asyncio, json, sys",
  "from tests.pdf_samples import make_pdf",
  "from tests.test_extraction import post_files",
  "files = [(k + '.pdf', make_pdf(*pages)) for k, pages in json.load(sys.stdin).items()]",
  "status, _, data = asyncio.run(post_files(files))",
  "assert status == 200",
  "print(json.dumps({d['filename'][:-4]: d for d in data['documents']}))"
].join("\n")], {input: JSON.stringify(samples), encoding:"utf8"}));

const cost = "lower_premiums", deductible = "lower_deductibles", limit = "higher_coverage_limits";
const wait = "shorter_waiting_periods", claims = "claim_requirements", cyber = "cyber_risks";
const goals = {[cost]:"1800", [deductible]:"1200", [limit]:"1,500,000", [wait]:"12", [claims]:"48"};
const check = (doc, targets, risks = []) => scoring.score(doc, {
  priorities: [...Object.keys(targets), ...(risks.length ? [cyber] : [])], cyber_risks: risks
}, targets);
const risk = (doc, key = "ransomware") => check(doc, {}, [key]);

test("skipping produces no personalized score and empty goals never imply a cutoff", () => {
  assert.equal(check(docs.annual, {}), null);
  assert.equal(check(docs.annual, {[cost]:""}).percent, null);
  assert.equal(scoring.score(docs.annual, {priorities:[cyber], cyber_risks:[]}).percent, null);
  for (const raw of ["-10", "1e3", "$10.001", "1,00", "£", "USD £12", "NaN"]) {
    assert.equal(scoring.goal(cost, raw), null, raw);
  }
  assert.equal(scoring.goal(wait, "-5"), null);
});

test("inclusive boundaries give 100% and all verified misses give a true 0%", () => {
  const pass = check(docs.annual, goals, ["ransomware"]);
  assert.equal(pass.percent, 100);
  assert.equal(pass.points, 6);
  const misses = {[cost]:"1799.99", [deductible]:"1199.99", [limit]:"1500000.01", [wait]:"11.99", [claims]:"48.01"};
  const fail = check(docs.annual, misses, ["business_interruption"]);
  assert.equal(fail.percent, 0);
  assert.equal(fail.rows.at(-1).state, "excluded");
});

test("equal weights, split risk points, no duplicate votes and only final rounding", () => {
  const choices = {priorities:[cost, cost, wait, cyber], cyber_risks:["ransomware", "business_interruption", "ransomware"]};
  const result = scoring.score(docs.annual, choices, goals);
  assert.deepEqual([result.points, result.possible, result.percent], [5,6,83]);
  assert.deepEqual(result.rows.map(row => row.points), [2,2,1,0]);
  assert.equal(check(docs.annual, {[cost]:"1800"}, choices.cyber_risks).percent, 75);
});

test("a missing answer is never scored or silently omitted from the denominator", () => {
  const result = check(docs.annual, goals, ["ransomware", "data_breach"]);
  assert.equal(result.percent, null);
  assert.equal(result.points, null);
  assert.equal(result.rows.at(-1).state, "missing");
  assert.equal(result.rows.at(-1).points, null);
  assert.equal(result.rows.at(-2).state, "covered");
});

test("annualize rates exactly, ignore bills and never convert currencies", () => {
  assert.equal(check(docs.monthly, {[cost]:"1800.12"}).percent, 100);
  assert.equal(check(docs.monthly, {[cost]:"1800.11"}).percent, 0);
  assert.equal(check(docs.quarter, {[cost]:"CAD 1,600"}).percent, 100);
  assert.equal(check(docs.quarter, {[cost]:"$2000"}).percent, null);
  assert.equal(check(docs.bills, {[cost]:"9999"}).percent, null);
  assert.equal(check(docs.large, {[cost]:"900719925474099.90"}).percent, 0);
});

test("every listed wait and deductible must fit, zero is distinct from missing", () => {
  assert.equal(check(docs.schedule, {[wait]:"23", [deductible]:"3999"}).percent, 0);
  assert.equal(check(docs.schedule, {[wait]:"24", [deductible]:"4000"}).percent, 100);
  assert.equal(check(docs.none, {[wait]:"0", [deductible]:"0"}).percent, 100);
  assert.equal(check(docs.percentage, {[deductible]:"1000"}).percent, null);
  assert.equal(check(docs.differentScope, {[limit]:"1000"}).percent, null);
});

test("a deadline must be for reporting the claim, with both pages available", () => {
  const result = check(docs.split, {[claims]:"48"});
  assert.equal(result.percent, 100);
  assert.deepEqual(result.rows[0].evidence[0].sources.map(s => s.page_number), [1,2]);
  assert.equal(check(docs.split, {[claims]:"49"}).percent, 0);
  assert.equal(check(docs.wrongStep, {[claims]:"24"}).percent, null);
  for (const key of [claims, wait]) assert.equal(check(docs.unclearTime, {[key]:"48"}).percent, null);
});

test("spelled times must agree with any figures in the same phrase", () => {
  assert.equal(check(docs.writtenTime, {[wait]:"12", [claims]:"48"}).percent, 100);
  assert.equal(check(docs.mixedTime, {[wait]:"24"}).percent, null);
});

test("conflicting evidence remains available for review without a score", () => {
  for (const result of [check(docs.costClash, {[cost]:"3000"}), check(docs.timeClash, {[claims]:"1"}),
    risk(docs.coverClash, "data_breach")]) {
    assert.equal(result.percent, null);
    assert.equal(result.rows[0].state, "conflict");
    assert.equal(result.rows[0].evidence.length, 2);
  }
});

test("a cap, option, timing or conditional statement cannot confirm a risk", () => {
  assert.equal(risk(docs.limits).percent, null);
  assert.equal(risk(docs.limits, "social_engineering_fraud").percent, null);
  assert.equal(risk(docs.limits, "data_breach").percent, 100);
  assert.equal(risk(docs.waitOnly, "business_interruption").percent, null);
  assert.equal(check(docs.waitOnly, {[wait]:"12"}).percent, 100);
  assert.equal(risk(docs.conditional).percent, null);
  assert.equal(risk(docs.zeroCover, "data_breach").percent, null);
  assert.equal(risk(docs.exclusion).percent, null);
  assert.equal(risk(docs.explicitNo).percent, 0);
});

test("a quoted value for one risk cannot support a different risk", () => {
  const doc = structuredClone(docs.annual);
  doc.policy.data_breach = doc.policy.ransomware;
  assert.equal(risk(doc, "data_breach").percent, null);
  assert.equal(risk(doc).percent, 100);
});

test("the annual equivalent must agree with its source, including across Unicode offsets", () => {
  const doc = structuredClone(docs.monthly);
  doc.pages[0].text = "🗂 " + doc.pages[0].text;
  doc.premium_comparison.rates[0].entry.sources[0].offset += 2;
  assert.equal(check(doc, {[cost]:"1800.12"}).percent, 100);
  doc.premium_comparison.equivalents.annual = "$1,000.00";
  assert.equal(check(doc, {[cost]:"1800.12"}).percent, null);
});

test("fail closed on partial documents, unverified values and bad page references", () => {
  assert.equal(risk(docs.partial).percent, null);
  for (const edit of [e => e.sources = [], e => e.sources[0].offset++,
    e => e.sources[0].page_number = 2, e => e.sources[0].quote = "changed",
    e => e.value = "$1", e => e.review_reason = "Check the PDF."]) {
    const doc = structuredClone(docs.annual);
    edit(doc.policy.deductibles.entries[0]);
    assert.equal(check(doc, {[deductible]:"2000"}).percent, null);
  }
  const doc = structuredClone(docs.explicitNo);
  doc.policy.ransomware.entries[0].value = "covered";
  assert.equal(risk(doc).percent, null);
});

test("scoring is independent of AI metadata, other policies and prior runs", () => {
  const doc = structuredClone(docs.annual);
  // Freeze the expected evidence before adding test metadata to the document.
  const baseline = structuredClone(check(doc, goals));
  assert.deepEqual(doc, docs.annual);
  check(docs.costClash, goals);
  doc.ai_review = {status:"unavailable", highlights:[]};
  doc.policy.deductibles.entries[0].ai_assisted = true;
  assert.equal(check(doc, goals).percent, baseline.percent);
  assert.equal(check(docs.annual, {[cost]:"1"}).percent, 0);
  assert.deepEqual(check(docs.annual, goals), baseline);
});
