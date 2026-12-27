// Run with node --test tests/ranking.mjs. All documents go through local FastAPI.
import test from "node:test";
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import scoring from "../app/static/scoring.js";
import recommendations from "../app/static/recommendations.js";

const {ranks} = recommendations;
const documents = JSON.parse(execFileSync(".venv/bin/python", ["-B","-c",`
from pathlib import Path
import asyncio,json
from tests.pdf_samples import make_pdf
from tests.test_extraction import post_files
files=[(p.name,p.read_bytes()) for p in sorted(Path("demo").glob("*.pdf"))]
for n in range(5):
    lines=["Annual premium: "+("$900" if n>=1 else "$1,100"),
           "Deductible: "+("$500 per claim" if n>=2 else "$1,500 per claim"),
           "Total coverage limit: "+("$2,000,000" if n>=3 else "$500,000"),
           "Business interruption waiting period: "+("8 hours" if n>=4 else "24 hours")]
    files.append((str(n)+".pdf",make_pdf(chr(10).join(lines))))
status,_,data=asyncio.run(post_files(files))
assert status==200
print(json.dumps(data["documents"]))
`]));
const demos = documents.slice(0,3);
function score(doc, goals, cyber_risks=[]) {
  const priorities = Object.keys(goals);
  if (cyber_risks.length) priorities.push("cyber_risks");
  return {doc, score:scoring.score(doc,{priorities, cyber_risks},goals)};
}
const risks = ["ransomware","data_breach"];
const goals = {lower_deductibles:"1500",shorter_waiting_periods:"12"};
const items = demos.map(doc => score(doc,goals,risks));

test("each demo score is supported by its own two PDF pages", () => {
  const facts = [
    ["$1,000 per claim","8 hours","Covered up to $250,000","Covered up to $500,000"],
    ["$2,500 per claim","12 hours","Covered up to $125,000","Covered up to $350,000"],
    ["$5,000 per claim","24 hours","Not covered","Covered up to $150,000"]
  ];
  for (const [i,{doc,score}] of items.entries()) {
    assert.deepEqual(score.rows.map(row=>row.key),[...Object.keys(goals),...risks]);
    assert.deepEqual(score.rows.map(row=>row.evidence[0].value),facts[i]);
    assert.deepEqual(score.rows.map(row=>row.evidence[0].sources[0].page_number),[1,1,2,2]);
    for (const row of score.rows) assert(row.evidence.every(scoring.evidenceCheck(doc)));
    assert.deepEqual([score.points,score.possible,score.percent],[[6,6,100],[4,6,67],[1,6,17]][i]);
  }
  assert.deepEqual(ranks([...items].reverse()).map(r=>r.label),["Lowest Match","Second Best Match","Best Match"]);
});

test("skipping, unfinished choices, absent pages and unsupported evidence never default to an award", () => {
  for (const group of [demos.map(doc=>score(doc,{})), demos.map(doc=>score(doc, {lower_deductibles:""}, risks)),
    demos.map(doc=>score(doc,{cyber_risks:""}))]) {
    assert(group.every(item=>item.score?.percent == null));
    assert.deepEqual(ranks(group),[]);
  }
  assert.deepEqual(ranks(items,4),[]);
  const bad = structuredClone(items);
  bad[0].doc.pages[1].text = "";
  assert.deepEqual(ranks(bad),[]);
});

test("shared places are stable, including a tied last place and all scores equal", () => {
  const [a,b,c] = demos.map(doc=>score(doc,{},risks));
  assert.deepEqual([a,b,c].map(item=>item.score.percent),[100,100,50]);
  assert.deepEqual(ranks([a,c,b]).map(r=>r.place),[1,3,1]);
  assert.deepEqual(ranks([a,b,c]).map(r=>r.label),["Tied for Best Match","Tied for Best Match","Lowest Match"]);
  assert.deepEqual(ranks([a,c,c]).map(r=>r.label),["Best Match","Tied for Lowest Match","Tied for Lowest Match"]);
  assert(ranks([a,b,a]).every(r=>!r.last && r.label==="Tied for Best Match"));
  assert.deepEqual(ranks(demos.map(doc=>score(doc,{lower_premiums:"1"}))),[]);
});

test("one to five different verified scores, including middle ranks and an actual zero", () => {
  const group = documents.slice(3).reverse().map(doc=>score(doc,{
    lower_premiums:"1000", lower_deductibles:"1000", higher_coverage_limits:"1000000", shorter_waiting_periods:"12"}));
  assert.deepEqual(group.map(item=>item.score.percent),[100,75,50,25,0]);
  assert.deepEqual(ranks(group.slice(0,1)),[]);
  for (let n=2; n<=5; n++) {
    const badges = ranks(group.slice(0,n));
    assert.deepEqual(badges.map(r=>r.place), [1,2,3,4,5].slice(0,n));
    assert.equal(badges[0].label,"Best Match");
    assert.equal(badges[1].label,"Second Best Match");
    assert.equal(badges.filter(r=>r.last).length,n>2 ? 1 : 0);
    if (n>2) assert.equal(badges.at(-1).label,"Lowest Match");
    if (n>3) assert.equal(badges[2].label,"Third Best Match");
    if (n>4) assert.equal(badges[3].label,"Fourth Best Match");
  }
});
