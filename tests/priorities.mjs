// Run in the same fresh Chrome profile as the scanner and comparison checks.
import assert from "node:assert/strict";

export async function testPriorities({evaluate, checkPage, send, requests, reload}) {
  const before = requests.length;
  const empty = {priorities: [], cyber_risks: []};
  const snapshot = () => evaluate("prioritySelection.read()");
  const choices = ["lower_premiums", "lower_deductibles", "higher_coverage_limits",
    "shorter_waiting_periods", "claim_requirements", "cyber_risks"];
  const risks = ["ransomware", "data_breach", "business_interruption", "social_engineering_fraud"];
  const enter = () => send("Input.dispatchKeyEvent", {type:"keyDown", key:"Enter", windowsVirtualKeyCode:13, text:"\r"});
  const navigate = selector => evaluate(`new Promise(resolve => {
    window.addEventListener("hashchange", () => resolve(), {once:true});
    el("${selector}").click();
  })`);

  assert(await evaluate("!el('#priorities').getClientRects().length && el('#priority-summary').hidden"));
  await send("Emulation.setDeviceMetricsOverride", {width:1280, height:900, mobile:false, deviceScaleFactor:1});
  await evaluate(`window.pick = id => el('#priorities button[value="' + id + '"]');
    window.sentFields = [];
    window.originalFetch = window.fetch;
    window.fetch = (url, init) => {
      sentFields.push([...init.body.keys()]);
      return originalFetch(url, init);
    };
    selectFiles(false, 'North.pdf');`);
  await checkPage("choices-start", 1280, 900);
  assert(await evaluate(`el('.choose').getBoundingClientRect().top >= 0 &&
    el('#analyze').getBoundingClientRect().bottom <= innerHeight`));
  assert.deepEqual(await snapshot(), empty);
  assert(await evaluate("el('#risk-options').hidden && !el('#ai-review').checked"));
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#priority-options button'), b => b.value)"), choices);
  assert(await evaluate(`el('#priority-action').click(); el('#priority-options').hidden &&
    document.activeElement === el('#analyze') && !el('#analyze').disabled`));
  await navigate("#analyze");
  assert(await evaluate("el('#priority-summary').hidden && el('#compare-title').textContent === 'Policy overview'"));
  await navigate(".results-head a");
  await evaluate("el('#priority-action').click(); pick('lower_premiums').focus()");
  await enter();
  assert(await evaluate("pick('lower_premiums').getAttribute('aria-pressed') === 'true'"));
  await evaluate(`pick('cyber_risks').focus()`);
  await enter();
  assert(await evaluate("!el('#risk-options').hidden && pick('cyber_risks').getAttribute('aria-expanded') === 'true'"));
  assert.deepEqual(await snapshot(), {priorities: ["lower_premiums", "cyber_risks"], cyber_risks: []});
  await send("Input.dispatchKeyEvent", {type:"keyDown", key:"Tab", windowsVirtualKeyCode:9});
  assert(await evaluate("document.activeElement === pick('ransomware')"));
  await enter();
  await evaluate(`pick('data_breach').click(); pick('lower_deductibles').click();
    el('#priorities').scrollIntoView({block:'center'})`);
  const partial = {priorities: ["lower_premiums", "lower_deductibles", "cyber_risks"],
    cyber_risks: ["ransomware", "data_breach"]};
  assert.deepEqual(await snapshot(), partial);

  for (const [view, width, height] of [["desktop", 1280, 900], ["tablet", 768, 1024],
    ["phone", 390, 844], ["small", 320, 640]]) {
    await checkPage("choices-" + view, width, height);
    assert(await evaluate(`[...document.querySelectorAll('#priorities button')].every(button => {
      const box = button.getBoundingClientRect();
      return button.innerText.trim() && box.height >= 44 && box.width >= 44 &&
        box.left >= 0 && box.right <= innerWidth;
    })`), "Accessible button sizes on " + view);
  }
  await evaluate(`selectFiles(true, 'Schedule.pdf', 'Manual.pdf');
    el('#files li:last-child button').click()`);
  assert.deepEqual(await snapshot(), partial);
  assert.deepEqual(requests.slice(before), ["http://127.0.0.1:8000/api/extract"]);
  assert(await evaluate(`!el('#match-goals').open && prioritySelection.complete()`));
  assert(await evaluate(`el('#goals-title').click();
    el('#goal-lower_premiums').value='oops';
    el('#goal-lower_deductibles').value='-1';
    el('#goals-title').click();
    el('#analyze').click();
    el('#match-goals').open &&
    document.activeElement === el('#goal-lower_premiums') &&
    el('#goal-lower_deductibles').getAttribute('aria-invalid') === 'true'`));
  assert.deepEqual(requests.slice(before), ["http://127.0.0.1:8000/api/extract"]);
  await evaluate(`el('#goal-lower_premiums').value='2000';
    el('#goal-lower_deductibles').value='5000'`);
  assert(await evaluate(`el('#analyze').click();
    [...document.querySelectorAll('#priorities button')].every(b => b.disabled)`));
  await evaluate(`location.hash === "#results" || new Promise(resolve =>
    window.addEventListener("hashchange", () => resolve(), {once:true}))`);
  await checkPage("choices-results", 390, 844);
  assert(await evaluate(`!el('#priority-summary').hidden && el('#priority-summary li:last-child').textContent.includes('Ransomware, Data breach') &&
    el('#priority-summary li').textContent === 'Lower premiums' && !el('#priority-summary').textContent.includes('Lost income')`));
  const table = await evaluate("el('#compare-table').innerText");
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.policy-column bdi'), b => b.textContent)"),
    ["North.pdf", "Schedule.pdf"]);
  await navigate("#priority-summary a");
  assert(await evaluate(`document.activeElement === el('#priority-title') &&
    el('#priority-title').getBoundingClientRect().top >= 0 &&
    el('#priority-title').getBoundingClientRect().bottom <= innerHeight`));
  assert.deepEqual(await snapshot(), partial);
  await evaluate("pick('cyber_risks').click()");
  assert(await evaluate("el('#risk-options').hidden && !el('#risk-options [aria-pressed=true]')"));
  assert.deepEqual(await snapshot(), {priorities: ["lower_premiums", "lower_deductibles"], cyber_risks: []});
  await evaluate(`for (const button of document.querySelectorAll('#priorities [aria-pressed=false]')) button.click()`);
  assert.deepEqual(await snapshot(), {priorities: choices, cyber_risks: risks});
  await evaluate("el('#priority-action').click()");
  assert.deepEqual(await snapshot(), empty);
  assert(await evaluate("el('#priority-summary').hidden && !el('#priority-summary ul').textContent && el('#risk-options').hidden"));
  await navigate("nav a:last-child");
  assert.equal(await evaluate("el('#compare-table').innerText"), table, "Choices changed comparison or order");
  await navigate(".results-head a");
  await evaluate(`pick('cyber_risks').click(); pick('business_interruption').click();
    while (el('#files button')) el('#files button').click();
    selectFiles(false, 'Declarations.pdf')`);
  assert.deepEqual(await snapshot(), empty);
  assert(await evaluate(`!el('#priority-options').hidden && el('#risk-options').hidden &&
    !el('#priority-summary ul').textContent && !localStorage.length && !sessionStorage.length`));
  assert.deepEqual(await evaluate("sentFields"), [["files"], ["files", "files"]]);
  assert.deepEqual(requests.slice(before), Array(2).fill("http://127.0.0.1:8000/api/extract"));
  assert(await evaluate(`window.fetch = originalFetch;
    pick('cyber_risks').click(); pick('social_engineering_fraud').click();
    !localStorage.length && !sessionStorage.length && !el('#priority-summary').hidden`));
  const beforeReload = requests.length;
  await reload();
  assert.deepEqual(await snapshot(), empty);
  assert(await evaluate(`document.querySelector('.selection').hidden &&
    !document.querySelector('#priority-summary ul').textContent &&
    !document.querySelector('#priorities [aria-pressed=true]')`));
  assert(requests.slice(beforeReload).every(url => url.startsWith("http://127.0.0.1:8000/static/") ||
    url === "http://127.0.0.1:8000/"));
  console.log("Passed: optional priorities, cyber risks, keyboard, sizing, edit, reset, reload, unchanged comparison and local privacy");
}
