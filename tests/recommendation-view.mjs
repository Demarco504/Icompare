// Run via tests/browser.mjs after testMatches in a local Chrome profile.
import assert from "node:assert/strict";

export async function testRecommendations({evaluate, checkPage, send, requests}) {
  const before = requests.length;
  const go = selector => evaluate(`new Promise(resolve => {
    window.addEventListener("hashchange", () => resolve(), {once:true});
    el("${selector}").click();
  })`);
  const state = () => evaluate("el('#recommendation').dataset.state");
  const edit = () => go("#priority-summary a");
  const update = () => go("#view-matches");
  const local = "http://127.0.0.1:8000/api/extract";
  assert(await evaluate("el('#recommendation').hidden"));
  await evaluate(`selectFiles(false, 'North.pdf', 'Declarations.pdf');
    el('[value=lower_premiums]').click(); setGoal('lower_premiums', '1849');
    el('[value=higher_coverage_limits]').click(); setGoal('higher_coverage_limits', '1800000');
    el('[value=cyber_risks]').click(); el('[value=ransomware]').click();`);
  await go("#analyze");
  assert.equal(await state(), "best");
  assert.equal(await evaluate("el('#recommendation-title').textContent"), "Best Match for Your Priorities");
  assert.equal(await evaluate("el('.rec-head bdi').textContent"), "Declarations.pdf");
  assert.equal(await evaluate("el('.rec-score').textContent"), "67% match");
  assert(await evaluate(`el('.rec-good').innerText.includes('Higher limits') &&
    el('.rec-good').innerText.includes('Ransomware') && el('.rec-gaps').innerText.includes('$1,849') &&
    el('.rec-gaps').innerText.includes('War') && el('.rec-gaps').innerText.includes('Not covered') &&
    el('.rec-terms').innerText.includes('$80,000') && el('.rec-check').innerText.includes('Before you buy')`));
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.rec-amounts dd'), e => e.innerText)"),
    ["$154.17", "$462.50", "$1,850.00"]);
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.policy-column bdi'), e => e.innerText)"),
    ["North.pdf", "Declarations.pdf"]);
  assert(await evaluate(`el('#recommendation .field-title button').click();
    document.activeElement === el('#compare-title') && !el('#results').hidden`));
  await send("Emulation.setDeviceMetricsOverride", {width:1280, height:1000, mobile:false, deviceScaleFactor:1});
  await evaluate("el('#recommendation').scrollIntoView()");
  await checkPage("recommendation", 1280, 1000);
  await checkPage("recommendation-tablet", 768, 1024);
  await checkPage("recommendation-phone", 390, 844);
  await checkPage("recommendation-small", 320, 640);
  for (const [selector, page, quote] of [
    [".rec-cost button", 1, "Annual Premium: $1,850"],
    [".rec-good .rec-fact:last-child button", 2, "Ransomware Coverage: Included"],
    [".rec-gaps .rec-fact:nth-of-type(2) button", 2, "- War"],
    [".rec-terms .rec-fact button", 2, "Data Breach Coverage: Covered up to $80,000"]
  ]) {
    await evaluate(`el('${selector}').click()`);
    assert.equal(await evaluate("el('#source-title').textContent"), "PDF page " + page);
    assert.equal(await evaluate("el('#source p').textContent"), "Declarations.pdf");
    assert.equal(await evaluate("el('#source .quote').textContent"), quote);
    await send("Input.dispatchKeyEvent", {type:"keyDown", key:"Escape", windowsVirtualKeyCode:27});
    assert(await evaluate(`document.activeElement === el('${selector}')`));
  }

  await edit();
  await evaluate(`el('#priority-action').click(); el('[value=lower_premiums]').click(); setGoal('lower_premiums','2000')`);
  await update();
  assert.equal(await state(), "tie");
  assert(await evaluate(`!el('#recommendation').innerText.includes('Best Match') &&
    document.querySelectorAll('details.rec-policy').length === 2 && !el('.rec-policy[open]')`));
  await evaluate("el('#recommendation').scrollIntoView(); el('summary.rec-head').focus()");
  await send("Input.dispatchKeyEvent", {type:"keyDown", key:"Enter", windowsVirtualKeyCode:13, text:"\r"});
  assert(await evaluate("el('details.rec-policy').open && el('.rec-cost').innerText.includes('$153.76')"));
  await checkPage("tied-match", 375, 812);
  await edit();
  await evaluate("setGoal('lower_premiums','1000')");
  await update();
  assert.equal(await state(), "zero");
  assert(await evaluate("!el('.rec-policy')"));
  assert.deepEqual(requests.slice(before), [local]);

  await edit();
  await evaluate("setGoal('lower_premiums','1849'); selectFiles(true,'Schedule.pdf')");
  await go("nav a:last-child");
  assert.equal(await state(), "pending");
  assert(await evaluate("!el('.rec-policy')"));
  await go(".results-head a");
  await go("#analyze");
  assert.equal(await state(), "incomplete");
  assert(await evaluate(`el('.rec-block').innerText.includes("Schedule.pdf") && !el('.rec-policy')`));
  assert(await evaluate(`el('.rec-block button').click(); cardAt(2).open &&
    document.activeElement === cardAt(2).querySelector('summary') && !!cardAt(2).querySelector('.conflict')`));
  await edit();
  await evaluate("el('#files li:last-child button').click()");
  await update();
  assert.equal(await evaluate("el('.rec-head bdi').textContent"), "North.pdf");
  await edit();
  await evaluate("el('#files button').click()");
  await update();
  assert.equal(await state(), "single");
  assert(await evaluate("!el('#recommendation').textContent.includes('Best Match')"));
  await edit();
  await evaluate("el('#files button').click()");
  assert(await evaluate("el('#recommendation').hidden && !el('#recommendation').textContent && !localStorage.length && !sessionStorage.length"));
  assert.deepEqual(requests.slice(before), [local, local]);
  console.log("Passed: recommendations, ties, no winner, all cost periods, evidence, goal edits and cleanup");
}
