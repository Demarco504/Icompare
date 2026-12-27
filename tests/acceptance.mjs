// node tests/results.mjs --acceptance [--live-ai] [--originals=/local/folder]
// Use the exact files on disk, the live Chrome UI, and the real local extraction request.
import assert from "node:assert/strict";
import {access} from "node:fs/promises";
import {resolve} from "node:path";
import {testExecutive} from "./executive.mjs";

export async function testAcceptance({live,js,send,layout,until,requests}) {
  const original = process.argv.find(arg=>arg.startsWith("--originals="))?.slice(12);
  const paths = (original
    ? ["Policy_A_Essential.pdf","Policy_B_Business_Plus.pdf","Policy_C_Enterprise.pdf"]
    : ["01-Birch-Lane.pdf","02-Quartz-Point.pdf","03-Larkspur.pdf"])
    .map(name => resolve(original || "demo/step23b", name));
  for (const path of paths) await access(path);
  const prefix = (original ? "original" : "independent") + (live ? "-ai-" : "-rules-") +
    (process.argv.includes("--incognito") ? "private-" : "");
  const snap = async (name,w=1440,h=1050) => layout(w,h,prefix+name);
  await layout(1440,1120);
  const mouse = async selector => {
    const point = await js(`(() => {
      const button=one('${selector}');
      button.scrollIntoView({block:'nearest'});
      const r=button.getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2}
    })()`);
    for (const type of ["mousePressed","mouseReleased"]) {
      await send("Input.dispatchMouseEvent",{type,button:"left",clickCount:1,...point});
    }
  };
  await send("Page.setInterceptFileChooserDialog",{enabled:true});
  await mouse(".choose");
  const {root}=await send("DOM.getDocument");
  const {nodeId}=await send("DOM.querySelector",{nodeId:root.nodeId,selector:"#policies"});
  await send("DOM.setFileInputFiles",{nodeId, files:paths});
  await until("all('#files li').length===3");
  await js("scrollTo(0,0)");
  await snap("uploaded",1440,1180);
  assert(await js(`typeof matchScoring.compare === 'function' && !localStorage.length &&
    !sessionStorage.length && !navigator.serviceWorker.controller &&
    all('script[src],link[rel=stylesheet]').every(e=>new URL(e.src||e.href).searchParams.has('v'))`));
  console.log("Loaded",await js(`({compare:typeof matchScoring.compare, storage:[localStorage.length,sessionStorage.length],
    controlled:!!navigator.serviceWorker.controller,
    assets:performance.getEntriesByType("resource").filter(r=>r.name.includes("/static/")).map(r=>[r.name.split("/").at(-1),r.decodedBodySize,r.transferSize])})`));
  for(const goal of ["lower_premiums","lower_deductibles","higher_coverage_limits"])
    await mouse("[value="+goal+"]");
  if(live) await mouse("#ai-review");
  assert(!requests.some(url=>url.endsWith("/api/extract")));
  assert(await js("!one('#match-goals').open && all('[data-goal]').every(i=>!i.value)"));
  await layout(1440,1030);
  await js("scrollTo(0,document.documentElement.scrollHeight)");
  await snap("no-targets",1440,1030);
  if (process.argv.includes("--show-blanks")) {
    await mouse("#goals-title");
    await js("scrollTo(0,document.documentElement.scrollHeight)");
    await snap("blank-fields",1440,1150);
  }
  assert.deepEqual(await js("prioritySelection.targets()"),{lower_premiums:"",lower_deductibles:"",higher_coverage_limits:""});
  await mouse("#analyze");
  if (live) {
    await until("!one('#scan-progress').hidden");
    await layout(1360,900);
    await js("one('#scan-progress').scrollIntoView({block:'center'})");
    assert(await js(`!one('#scan-progress').hidden && one('#scan-progress').getBoundingClientRect().top >= 0 &&
      one('#scan-progress').getBoundingClientRect().bottom <= innerHeight && one('#analyze').disabled`));
    await snap("progress",1360,900);
  }
  await until("!one('#results').hidden && all('.receipt').length===3");
  const results = () => js("all('.match-ring b').map(b=>b.textContent)");
  const colors = ["rgb(237, 251, 243)","rgb(255, 249, 231)","rgb(255, 241, 241)"];
  const choices = async () => {
    await mouse(".edit-goals");
    await until("one('#results').hidden && !one('#view-matches').hidden");
  };
  const rescore = async (selector="#view-matches") => {
    await mouse(selector);
    await until("!one('#results').hidden && all('.receipt').length===3");
  };
  const names = original ? ["Policy A Essential","Policy B Business Plus","Policy C Enterprise"] :
    ["Birch Lane Mutual","Larkspur Indemnity","Quartz Point Assurance"];
  const expectedScores = original ? ["67%","59%","33%"] : ["67%","47%","33%"];
  const expectedCosts = original ? [["$1,200","$2,500"],["$2,400","$5,000"],["$4,800","$10,000"]] :
    [["$1,390","$2,000"],["$2,950","$4,000"],["$4,120","$8,000"]];
  console.log("Founder path",await js(`({choices:prioritySelection.read(),goals:prioritySelection.targets(),
    ai:policies.map(f=>readings.get(f).ai_review?.status||'off'),
    cards:all('.receipt').map(r=>r.innerText),points:all('.match-state').map(e=>e.textContent)})`));
  await js("scrollTo(0,0)");
  await snap("founder",1440,1000);
  assert.deepEqual(await results(),expectedScores);
  assert.deepEqual(await js("policies.map(f=>readings.get(f).ai_review?.status||'off')"),Array(3).fill(live?"complete":"off"));
  assert.deepEqual(await js("all('.receipt h2').map(h=>h.textContent)"), names);
  assert.deepEqual(await js("all('.receipt').map(c=>Array.from(c.querySelectorAll('dd bdi'),e=>e.textContent))"),expectedCosts);
  assert.deepEqual(await js("all('.fit-badge').map(b=>b.textContent)"),["Best Match","Second Best Match","Lowest Match"]);
  assert.deepEqual(await js("all('.receipt').map(c=>getComputedStyle(c).backgroundColor)"),colors);
  assert(await js("one('#results-subtitle').textContent.includes('Relative') && all('.match-row').length===9 && all('.match-row').every(row=>row.querySelector('.reference'))"));
  assert.deepEqual(await js("all('.match-value').map(v=>v.textContent.split(' ')[0])"),original?expectedScores:["67%","33%","47%"]);
  await snap("founder-tablet",820,1100);
  await snap("founder-phone",390,1100);
  await js("document.documentElement.style.fontSize='225%'");
  for(const width of [1440,640,320]) await layout(width,850);
  await js("document.documentElement.style.fontSize=''");
  await layout(1440,1060);
  for (const [i,name] of names.entries()) {
    const button=".receipt:nth-child("+(i+1)+") .expand-report";
    await js("one('"+button+"').focus()");
    for (const type of ["keyDown","keyUp"]) await send("Input.dispatchKeyEvent",{type,key:"Enter",windowsVirtualKeyCode:13,text:type==="keyDown"?"\r":""});
    await until("one('#policy-report').open");
    assert.equal(await js("one('#report-title').textContent"),name);
    assert(await js("one('.report-summary').textContent.includes('"+expectedScores[i]+" relative') && !!one('.report-questions li')"));
    assert.equal(await js("!one('.report-review').hidden"),live);
    await layout(1440,1320);
    await js("one('#policy-report').scrollTop=0");
    await snap("founder-report-"+(i+1),1440,1320);
    await testExecutive({js,send,layout,snap,mouse,until,original,i,expectedScores,expectedCosts});
    assert(await js("one('#full-analysis').hidden && !one('.report-fields').getClientRects().length"));
    await mouse(".full-toggle");
    await until("!one('#full-analysis').hidden");
    if (i===1) await snap("expanded-analysis",1440,1320);
    for (const field of ["annual_premium","deductibles","total_coverage_limit"]) {
      await mouse(".report-fields [data-field="+field+"] .reference");
      await until("one('#source').open");
      assert.equal(await js("one('#source-title').textContent"),!original && field==="annual_premium"?"PDF page 2":"PDF page 1");
      const limit = (original?["$250,000","$1,000,000","$2,000,000"]:["$400,000","$1,250,000","$3,000,000"])[i];
      const amount=field==="total_coverage_limit"?limit:expectedCosts[i][field==="deductibles"?1:0];
      assert((await js("one('#source .quote').textContent")).includes(amount));
      if(i===0 && field==="annual_premium") await snap("founder-source");
      await mouse("#source .primary");
    }
    await mouse("#policy-report .close-report");
    await until("!one('#policy-report').open");
  }
  await choices();
  if (await js("one('#match-goals').open")) await mouse("#goals-title");
  await mouse("[value=shorter_waiting_periods]");
  await mouse("[value=claim_requirements]");
  await rescore();
  // Independent expectations from the declarations, endorsements and reporting
  // clauses. Inspect the rendered cards, not a call to the score function.
  assert.deepEqual(await results(), original?["60%","55%","40%"]:["60%","59%","40%"]);
  assert.deepEqual(await js("all('.receipt h2').map(h=>h.textContent)"), original?
    ["Policy A Essential","Policy B Business Plus","Policy C Enterprise"]:["Quartz Point Assurance","Larkspur Indemnity","Birch Lane Mutual"]);
  assert.deepEqual(await js("all('.fit-badge').map(b=>b.textContent)"),["Best Match","Second Best Match","Lowest Match"]);
  assert.deepEqual(await js("all('.receipt').map(c=>getComputedStyle(c).backgroundColor)"),colors);
  assert(await js("one('#results-subtitle').textContent.includes('Relative') && all('.match-row').every(row=>row.querySelector('.reference'))"));
  await js("scrollTo(0,0)");
  await snap("relative",1440,1000);
  await snap("relative-tablet",820,1100);
  await snap("relative-mobile",390,1100);
  await layout(1440,1000);
  await mouse(".receipt:first-child .expand-report");
  await until("one('#policy-report').open");
  assert(await js("one('.report-summary').textContent.includes('60% relative') && !!one('.report-questions li')"));
  await snap("relative-report");
  await mouse("#policy-report .close-report");
  await choices();
  await mouse("[value=cyber_risks]");
  await mouse("#view-matches");
  assert(await js("document.activeElement.value==='ransomware' && one('#risk-options p').classList.contains('goal-error')"));
  await mouse("[value=ransomware]");
  await mouse("[value=data_breach]");
  await rescore();
  assert.deepEqual(await results(),original?["67%","63%","50%"]:["67%","66%","42%"]);
  await snap("relative-risks");
  await choices();
  await mouse("[value=business_interruption]");
  await mouse("[value=social_engineering_fraud]");
  await rescore("nav a:last-child");
  if (original) {
    assert(await js("!one('[data-place]') && !one('.rec-policy') && all('.receipt.check').length===2 && one('.receipt.check').innerText.includes('verify payments')"));
    await snap("conditional");
  } else assert.deepEqual(await results(),["67%","66%","42%"]);
  await choices();
  await mouse("#priority-action");
  await rescore();
  assert.deepEqual(await results(),[]);
  assert(await js("one('#recommendation').hidden && all('.receipt.neutral').length===3"));
  await choices();
  await mouse("[value=lower_premiums]");
  await rescore();
  assert.deepEqual(await results(),original?["100%","67%","0%"]:["100%","43%","0%"]);
  await snap("premium-only");
  await choices();
  for (const key of ["lower_deductibles","higher_coverage_limits","shorter_waiting_periods","claim_requirements"]) await mouse("[value="+key+"]");
  await mouse("#goals-title");
  await mouse("#goal-lower_premiums");
  await send("Input.insertText",{text:"3000"});
  await rescore();
  assert.deepEqual(await results(),original?["62%","60%","40%"]:["71%","60%","40%"]);
  assert(await js("one('#results-subtitle').textContent.includes('Combined')"));
  await choices();
  for(const key of ["cyber_risks","ransomware","data_breach"]) await mouse("[value="+key+"]");
  const goals = {lower_premiums:"3000", lower_deductibles:"5000", higher_coverage_limits:"1000000",
    shorter_waiting_periods:"12",claim_requirements:"336"};
  for(const [key,text] of Object.entries(goals).slice(1)) {
    await mouse("#goal-"+key);
    await send("Input.insertText",{text});
  }
  assert.deepEqual(await js("prioritySelection.targets()"),goals);
  await rescore();
  await js("scrollTo(0,0)");
  await snap("results");
  const details=await js(`policies.map(file=>{
    const doc=readings.get(file);
    const fields=doc.policy;
    const score=matchScoring.score(doc,prioritySelection.read(),prioritySelection.targets());
    return {file:doc.filename,ai:doc.ai_review?.status||"off",score:score.percent,
      raw:score.points,possible:score.possible,
      rows:score.rows.map(r=>r.state),
      supported:score.rows.every(r=>matchScoring.supportedRow(doc,r,matchScoring.evidenceCheck(doc))),
      values:Object.fromEntries(Object.entries(fields).map(([k,f])=>[k,f.entries.map(e=>e.value)])),
      review:Object.keys(fields).filter(k=>fields[k].status==='review'),
      citations:score.rows.map(r=>[r.key,...r.evidence.flatMap(e=>e.sources.map(s=>s.page_number))])};
  })`);
  console.log("Evidence",JSON.stringify(details.map(({values,...rest})=>rest)));
  const expected = original ? [
    ["$1,200","$2,500","$250,000","24 hours","30 calendar days","$50,000","$100,000","$25,000"],
    ["$2,400","$5,000","$1,000,000","12 hours","15 calendar days","$250,000","$500,000","$250,000","$50,000"],
    ["$4,800","$10,000","$2,000,000","8 hours","10 calendar days","$1,000,000","$1,000,000","$500,000","$100,000"]
  ] : [
    ["$1,390","$2,000 per incident","$400,000","36 hours","72 hours","$125,000","$80,000"],
    ["$4,120","$8,000 per incident","$3,000,000","6 hours","21 days","$800,000","$1,250,000","$600,000","$200,000"],
    ["$2,950","$4,000 per incident","$1,250,000","10 hours","15 days","$300,000","$600,000","$275,000","$65,000"]
  ];
  for (const [i,d] of details.entries()) {
    assert.equal(d.ai,live?"complete":"off");
    assert(d.supported,d.file+" "+d.rows);
    assert.equal(d.possible,12);
    assert.equal(d.raw,(original?[8,12,6]:[5,8,12])[i]);
    assert.equal(d.score,(original?[67,100,50]:[42,67,100])[i]);
    const v=d.values;
    const [price,share,cap,wait,notice,...limits]=expected[i];
    assert.deepEqual([v.annual_premium,v.deductibles,v.total_coverage_limit,v.waiting_periods],
      [[price],[share],[cap],[wait]]);
    assert(v.claim_requirements[0].includes(notice));
    assert(!v.claim_requirements.join(" ").includes("Specimen"));
    assert.deepEqual(v.individual_coverage_limits,limits);
    if (original) {
      assert(d.citations.find(c=>c[0]==="ransomware").includes(1));
      assert(d.citations.find(c=>c[0]==="ransomware").includes(2));
      assert(v.claim_requirements[0].includes('as soon as practicable'));
      assert(!v.claim_requirements.some(t=>t.includes("synthetic policy")));
    } else {
      assert.deepEqual(d.review,[]);
      assert.deepEqual(v.policy_number,[[ "BL-4815" ],["QP-9682"],["LI-6317"]][i]);
      assert.deepEqual(v.exclusions,[["Prior incidents","Unlicensed software"],["War","Deliberate acts"],
        ["Physical property damage","Contractual fines"]][i]);
      assert.equal(v.security_conditions.length,1);
      assert.equal(v.claim_requirements.length,2);
      assert.equal(v.business_interruption[0],"Covered up to "+limits[i?2:1]);
      assert.equal(v.social_engineering_fraud[0],i?"Covered up to "+limits[3]:"Not covered");
      const annual=d.citations.find(c=>c[0]==="lower_premiums");
      assert(annual.includes(1)&&annual.includes(2));
    }
  }
  const order=original?[1,0,2]:[2,1,0];
  assert.deepEqual(await js("all('.receipt h2').map(h=>h.textContent)"),original?
    ["Policy B Business Plus","Policy A Essential","Policy C Enterprise"]:["Larkspur Indemnity","Quartz Point Assurance","Birch Lane Mutual"]);
  assert.deepEqual(await js("all('.match-ring b').map(b=>b.textContent)"),order.map(i=>details[i].score+"%"));
  assert.deepEqual(await js("all('.fit-badge').map(b=>b.textContent)"),["Best Match","Second Best Match","Lowest Match"]);
  assert.deepEqual(await js("all('.receipt').map(c=>getComputedStyle(c).backgroundColor)"),
    ["rgb(237, 251, 243)","rgb(255, 249, 231)","rgb(255, 241, 241)"]);
  await snap("tablet",820,1100);
  await snap("mobile",390,1200);
  await layout(1440,1060);
  for (const [place,i] of order.entries()) {
    await mouse(".receipt:nth-child("+(place+1)+") .expand-report");
    await until("one('#policy-report').open");
    assert.equal(await js("one('#report-file').textContent"),details[i].file);
    assert(await js("all('.report-questions li').length>=3 && !!one('.report-fields [data-field=claim_requirements] .reference')"));
    assert.equal(await js("!one('.report-review').hidden"),live);
    await snap("report-"+(i+1));
    assert.equal(await js("one('.executive-score b').innerText"),details[i].score+"%");
    assert.match(await js("one('.executive-score').textContent"),/Goal Match/);
    await mouse(".full-toggle");
    await until("!one('#full-analysis').hidden");
    const selector=".report-fields [data-field=data_breach] .reference";
    await mouse(selector);
    await until("one('#source').open");
    assert.equal(await js("one('#source-title').textContent"),original?"PDF page 2":"PDF page 1");
    assert.equal(await js("one('#source-file').textContent"),details[i].file);
    assert.match(await js("one('#source .quote').textContent"),/data breach/i);
    if (place===0) await snap("evidence");
    await mouse("#source .primary");
    await mouse("#policy-report .close-report");
    await until("!one('#policy-report').open");
  }
  console.log("Passed: "+prefix+"three blank goals, all ranked cards and report citations, one and five choices, mixed and personalized goals, risks and skip");
}
