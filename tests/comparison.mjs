// Shared headless Chrome session, synthetic documents only. Run via tests/browser.mjs.
import assert from "node:assert/strict";

export async function testComparison({evaluate, checkPage, send, requests}) {
  const before = requests.length;
  await evaluate(`if (location.hash === "#results") el('.summary a').click();
    while (el("#files button")) el("#files button").click();
    selectFiles(false, "North.pdf", "Declarations.pdf", "Schedule.pdf", "Wrapped.pdf");
    window.topic = name => [...el("#compare-topics").children].find(b => b.textContent === name);
    window.cell = (key, column, row=0) => document.querySelectorAll('#compare-table tr[data-key="' + key + '"]')[row]
      .querySelectorAll("td")[column];
    window.scan = () => new Promise(resolve => {
      window.addEventListener("hashchange", () => resolve(), {once: true});
      el("#analyze").click();
    });`);
  await evaluate("scan()");
  assert.equal(await evaluate("document.querySelectorAll('.policy-column').length"), 4);
  await evaluate("el('.summary a').click()");
  await evaluate("selectFiles(true, 'Manual.pdf', 'Narrative.pdf')");
  assert(await evaluate("el('#files').children.length === 5 && el('#error').textContent.includes('5')"));
  await evaluate("scan()");
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.policy-column bdi'), item => item.textContent)"),
    ["North.pdf", "Declarations.pdf", "Schedule.pdf", "Wrapped.pdf", "Manual.pdf"]);
  assert(await evaluate("el('#compare-table caption').textContent.includes('Costs') && !!el('#compare-table th[scope=row]')"));
  assert(await evaluate("el('#compare-help').textContent.includes('bills may differ')"));
  assert(await evaluate("el('#compare-key').textContent.includes('may still have cover')"));
  assert.equal(await evaluate("cell('monthly', 0).querySelector('.price').textContent"), "$153.76");
  assert.equal(await evaluate("cell('quarterly', 0).querySelector('.price').textContent"), "$461.27");
  assert.equal(await evaluate("cell('annual', 0).querySelector('.price').textContent"), "$1,845.06");
  assert(await evaluate("cell('terms', 0).textContent.includes('$175') && !cell('terms', 0).querySelector('.price')"));
  assert(await evaluate("cell('terms', 1).querySelector('.missing') !== null"));
  assert(await evaluate("cell('premium', 2).querySelector('.review') && cell('premium', 2).textContent.includes('$1,200') && cell('premium', 2).textContent.includes('$1,600')"));
  assert(await evaluate("!cell('monthly', 2).querySelector('.price') && !!cell('monthly', 3).querySelector('.missing')"));
  await evaluate("el('#comparison').scrollIntoView()");
  await checkPage("compare-costs", 1440, 1000);
  assert(await evaluate("el('#compare-controls').hidden"));
  await evaluate("cell('monthly', 0).querySelector('button').click()");
  assert.equal(await evaluate("el('#source .quote').textContent"), "Annual premium: $1,845.06");
  assert.equal(await evaluate("el('#source p').textContent"), "North.pdf");
  await send("Input.dispatchKeyEvent", {type:"keyDown", key:"Escape", windowsVirtualKeyCode:27});
  assert(await evaluate("document.activeElement === cell('monthly', 0).querySelector('button')"));
  await evaluate("topic('Deductibles').focus()");
  await send("Input.dispatchKeyEvent", {type:"keyDown", key:"Enter", windowsVirtualKeyCode:13, text:"\r"});
  assert(await evaluate("topic('Deductibles').getAttribute('aria-pressed') === 'true'"));
  assert(await evaluate("cell('deductibles', 4).textContent.includes('$5,000 per covered incident')"));
  await evaluate("topic('Limits').click(); el('#comparison').scrollIntoView()");
  assert(await evaluate("cell('total_coverage_limit', 0).textContent.includes('$1,500,000')"));
  assert(await evaluate(`window.breach = [...el('#compare-table tbody').rows].find(row => row.cells[0].textContent.toLowerCase() === 'data breach');
    breach.cells[1].textContent.includes('$121,000 per claim') &&
    breach.cells[2].textContent.includes('$80,000') &&
    breach.cells[3].textContent.includes('$200,000') && !!breach.cells[5].querySelector('.missing')`));
  await checkPage("compare-limits", 1280, 900);
  await evaluate("topic('Coverage').click()");
  assert(await evaluate("cell('ransomware', 0).textContent.includes('Not covered') && cell('ransomware', 3).textContent === 'Not found'"));
  await evaluate("topic('Wait times').click()");
  assert(await evaluate("cell('waiting_periods', 0).textContent.includes('6 hours') && cell('waiting_periods', 4).textContent.includes('12-hour')"));
  await evaluate("topic('Exclusions').click()");
  assert(await evaluate("cell('exclusions', 3).textContent.includes('War') && !cell('exclusions', 3).textContent.includes('backups') && cell('security_conditions', 3).textContent.includes('backups')"));
  await evaluate("topic('Claims').click()");
  assert(await evaluate("cell('claim_requirements', 3).textContent.includes('within 48 hours')"));
  await evaluate("cell('claim_requirements', 3).querySelectorAll('button')[1].click()");
  assert.equal(await evaluate("el('#source-title').textContent"), "PDF page 2");
  assert.equal(await evaluate("el('#source p').textContent"), "Wrapped.pdf");
  assert.equal(await evaluate("el('#source .quote').textContent"), "within 48 hours of discovery.");
  await evaluate("el('#source .primary').click(); topic('Costs').click(); el('#comparison').scrollIntoView()");
  await checkPage("compare-tablet", 820, 1024);
  await checkPage("compare-small", 320, 680);
  await evaluate(`window.frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    el('#compare-scroll').scrollLeft = 0; frame()`);
  assert(await evaluate("!el('#compare-controls').hidden && el('#previous-policy').disabled"));
  assert(await evaluate("cell('monthly',1).getBoundingClientRect().right <= innerWidth"));
  await evaluate("el('#next-policy').click(); frame()");
  assert(await evaluate("el('#compare-scroll').scrollLeft > 0 && !el('#previous-policy').disabled"));
  await evaluate("el('#next-policy').click(); el('#next-policy').click(); el('#next-policy').click(); frame()");
  assert(await evaluate("el('#next-policy').disabled && el('#compare-range').textContent.includes('5')"));
  await evaluate("el('#previous-policy').click(); frame()");
  await checkPage("compare-mobile", 390, 844);
  await evaluate("frame()");
  assert(await evaluate(`Math.abs(cell('premium', 2).getBoundingClientRect().left -
    el('#compare-scroll').getBoundingClientRect().left) < 2 && cell('premium', 3).getBoundingClientRect().right <= innerWidth`),
    "Whole columns stay in view after a phone resize");
  await evaluate("document.querySelectorAll('.open-policy')[2].click()");
  assert(await evaluate("document.activeElement === el('#policy-picker') && el('#policy-picker').selectedIndex === 2 && el('#policy-cards').textContent.includes('X-111')"));
  await evaluate("el('.summary a').click()");
  await evaluate("el('#files button').click()");
  assert(await evaluate("!el('#compare-table').textContent.includes('North.pdf') && document.querySelectorAll('.policy-column').length === 4"));
  await evaluate("while (el('#files button')) el('#files button').click()");
  assert(await evaluate("el('#comparison').hidden && !el('#compare-table').textContent"));
  assert.deepEqual(requests.slice(before), Array(2).fill("http://127.0.0.1:8000/api/extract"));
  console.log("Passed: comparison, costs vs bills, policy scope, evidence, missing and conflicting values, 1–5 files, keyboard and mobile navigation");
}
