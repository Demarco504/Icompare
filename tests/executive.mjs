// Checks the visible executive report against independently read policy values,
// before reaching the original full-report and source-dialog tests.
import assert from "node:assert/strict";

export async function testExecutive({js,send,layout,snap,until,original,i,expectedScores,expectedCosts}) {
  const monthly = original ? ["$100","$200","$400"] : ["$115.83","$245.83","$343.33"];
  const limits = original ? ["$250,000","$1,000,000","$2,000,000"] : ["$400,000","$1,250,000","$3,000,000"];
  const waits = original ? ["24 hours","12 hours","8 hours"] : ["36 hours","10 hours","6 hours"];
  const notice = original ? ["30 calendar days","15 calendar days","10 calendar days"] : ["72 hours","15 days","21 days"];
  const labels = ["Best Match","Second Best Match","Lowest Match"];
  const benefits = original ? [
    ["$50,000","$100,000","$25,000"],
    ["$250,000","$500,000","$250,000"],
    ["$1,000,000","$1,000,000","$500,000"]
  ] : [
    ["$125,000","$80,000"],
    ["$300,000","$600,000","$275,000","$65,000"],
    ["$800,000","$1,250,000","$600,000","$200,000"]
  ];
  const key = async (key,code) => {
    for (const type of ["keyDown","keyUp"]) await send("Input.dispatchKeyEvent",
      {type,key,windowsVirtualKeyCode:code,text:key==="Enter" && type==="keyDown"?"\r":""});
  };
  const clickKey = async selector => {
    await js("one('"+selector+"').focus()");
    await key("Enter",13);
  };
  assert.equal(await js("one('.executive-score b').innerText"), expectedScores[i]);
  assert.equal(await js("one('.executive-rank').innerText"), labels[i]);
  assert(await js("one('.executive-score').innerText.includes('Relative Match') && one('.exec-note').innerText.includes('cannot guarantee')"));
  assert.deepEqual(await js("all('.exec-costs bdi').map(v=>v.innerText)"),[monthly[i], ...expectedCosts[i], limits[i]]);
  assert((await js("one('[data-metric=deductible]').innerText")).includes(original?"per claim":"per incident"));
  assert.match(await js("one('.exec-money p').innerText"),/calculated.*pay monthly/i);
  const reporting = await js("one('.exec-claim').innerText");
  assert(reporting.includes(notice[i]));
  if (original) assert.match(reporting,/as soon as practicable.*no later than.*discovery.*during the policy period/s);
  assert(!/proof of loss/i.test(reporting));
  const flags = await js("all('.exec-covered').map(e=>e.innerText)");
  assert.equal(flags.length, benefits[i].length);
  benefits[i].forEach((cap,j)=>assert(flags[j].includes("up to "+cap),flags[j]));
  const risks = await js("one('.exec-conditions').innerText");
  assert(risks.includes(waits[i]));
  if (original && i>0) {
    assert.match(risks,/Social engineering fraud.*Conditional.*independent verification of payment instructions/s);
    assert(!flags.some(s=>s.includes("Social engineering")));
  }
  if (i===0) assert.match(risks,/Social engineering fraud.*Excluded/);
  if (!original && i===0) assert.match(risks,/Ransomware.*Excluded/);
  assert(await js(`all('.exec-costs > div, .exec-claim, .exec-flags li').every(
    r=>r.querySelector('.reference[aria-label][aria-haspopup=dialog]')) &&
    all('.report-questions li').filter(q=>q.getClientRects().length).length===3 &&
    !one('#more-questions').getClientRects().length &&
    one('.full-toggle').innerText==='View Full Policy Analysis' &&
    one('.full-toggle').getAttribute('aria-expanded')==='false'`));

  await clickKey(".more-questions");
  assert(await js(`one('.more-questions').getAttribute('aria-expanded')==='true' &&
    !!one('#more-questions').getClientRects().length && all('.report-questions li').length>=5`));
  await key("Enter",13);
  assert(await js("one('#more-questions').hidden"));
  await clickKey("[data-metric=monthly] .reference");
  await until("one('#source').open");
  assert.equal(await js("one('#source-title').innerText"),original?"PDF page 1":"PDF page 2");
  assert((await js("one('#source .quote').textContent")).includes(expectedCosts[i][0]));
  await key("Escape",27);
  await until("!one('#source').open && document.activeElement===one('[data-metric=monthly] .reference')");
  if (i===1) {
    await layout(1280,920);
    await clickKey(".exec-claim .reference");
    await until("one('#source').open");
    assert((await js("one('#source .quote').textContent")).includes(notice[i]));
    await snap("summary-source",1280,920);
    await key("Escape",27);
    await until("!one('#source').open");
    for (const [width,height,name] of [[820,1180,"summary-tablet"],[390,844,"summary-phone"]]) {
      await layout(width,height);
      await js("one('#policy-report').scrollTop=0");
      await snap(name,width,height);
      await js("one('.exec-flags').scrollIntoView({block:'start'})");
      await snap(name+"-flags",width,height);
    }
    await js("document.documentElement.style.fontSize='225%'");
    for(const width of [1440,820,390,320]) {
      await layout(width,850);
      const overflow = await js(`all('.exec-money, .exec-flags, .exec-costs dd, .report-questions, .report-head, .full-toggle')
        .filter(n=>n.scrollWidth > n.clientWidth+1).map(n=>[n.className,n.scrollWidth,n.clientWidth])`);
      assert.deepEqual(overflow,[],"Large text at "+width+": "+JSON.stringify(overflow));
    }
    await js("document.documentElement.style.fontSize=''");
    await layout(1440,1320);
    const ax = (await send("Accessibility.getFullAXTree")).nodes.filter(n=>!n.ignored);
    const toggle = ax.find(n=>n.role.value==="button" && n.name.value==="View Full Policy Analysis");
    assert(toggle?.properties.find(p=>p.name==="expanded")?.value.value===false);
    await clickKey(".full-toggle");
    assert(await js(`one('.full-toggle').getAttribute('aria-expanded')==='true' &&
      all('#full-analysis .policy-card').length===6 && one('.report-fields').getClientRects().length`));
    await key("Enter",13);
    assert(await js("one('#full-analysis').hidden && document.activeElement===one('.full-toggle')"));
  }
  await js("one('#policy-report').scrollTop=0");
}
