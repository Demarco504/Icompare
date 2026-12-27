// Run with "node tests/browser.mjs" while Uvicorn is serving port 8000.
// Add --live-ai to exercise local Qwen with three synthetic files.
// Uses Chrome's debugging pipe and a fresh profile. No browser packages needed.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { testComparison } from "./comparison.mjs";
import { testPriorities } from "./priorities.mjs";
import { testMatches } from "./matches.mjs";
import { testRecommendations } from "./recommendation-view.mjs";
import { testAccessibility } from "./accessibility.mjs";

const samples = execFileSync(".venv/bin/python", ["tests/pdf_samples.py"], {encoding:"utf8"}).trim();
const profile = await mkdtemp(join(tmpdir(), "i-compare-test-"));
const executable = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const chrome = spawn(executable, [
  "--headless", "--remote-debugging-pipe", "--no-first-run", "--disable-background-networking",
  "--disable-default-apps", "--disable-sync", "--user-data-dir=" + profile
], {stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"]});
const exit = once(chrome, "exit");
const pending = new Map();
const errors = [];
const requests = [];
let loaded = Promise.withResolvers();
let picker = Promise.withResolvers();
let id = 0;
let buffer = "";
let sessionId;
chrome.stdio[4].setEncoding("utf8");
chrome.stdio[4].on("data", data => {
  const messages = (buffer + data).split("\0");
  buffer = messages.pop();
  for (const message of messages) {
    const reply = JSON.parse(message);
    if (reply.method === "Page.loadEventFired") loaded.resolve();
    if (reply.method === "Page.fileChooserOpened") picker.resolve(reply.params.mode);
    if (reply.method === "Runtime.exceptionThrown") errors.push(reply.params.exceptionDetails);
    if (reply.method === "Network.requestWillBeSent") requests.push(reply.params.request.url);
    if (reply.method === "Network.responseReceived" && reply.params.response.status >= 400) {
      errors.push(reply.params.response.url);
    }
    if (pending.has(reply.id)) {
      pending.get(reply.id)(reply);
      pending.delete(reply.id);
    }
  }
});

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Timeout: " + method)), 10000);
    pending.set(++id, reply => {
      clearTimeout(timer);
      if (reply.error) reject(Error(reply.error.message));
      else resolve(reply.result);
    });
    chrome.stdio[3].write(JSON.stringify({id, sessionId, method, params}) + "\0");
  });
}

async function evaluate(expression) {
  const result = await send("Runtime.evaluate", {expression, returnByValue: true, awaitPromise: true});
  assert(!result.exceptionDetails, JSON.stringify(result.exceptionDetails));
  return result.result.value;
}

async function checkPage(name, width, height) {
  await send("Emulation.setDeviceMetricsOverride", {width, height, mobile: width < 720, deviceScaleFactor: 1});
  // Wait for layout and ResizeObserver before reading controls or taking a snapshot.
  await evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))");
  assert(await evaluate("document.documentElement.scrollWidth <= innerWidth"), name + " overflows");
  if (["desktop", "laptop", "tablet", "phone"].includes(name)) {
    assert(await evaluate("document.querySelector('#analyze').getBoundingClientRect().bottom <= innerHeight"),
      name + " hides the main action");
  }
  if (process.env.SCREENSHOTS) {
    const {data} = await send("Page.captureScreenshot");
    await writeFile(join(process.env.SCREENSHOTS, name + ".png"), Buffer.from(data, "base64"));
  }
  console.log("Passed:", name, width, height);
}

try {
  const {targetId} = await send("Target.createTarget", {url: "about:blank"});
  ({sessionId} = await send("Target.attachToTarget", {targetId, flatten: true}));
  await send("Runtime.enable");
  await send("Network.enable");
  await send("Page.enable");
  await send("Page.setInterceptFileChooserDialog", {enabled:true});
  await send("Page.navigate", {url: "http://127.0.0.1:8000/"});
  const timeout = () => new Promise((_, reject) => {
    setTimeout(() => reject(Error("Page or file picker did not open")), 15000).unref();
  });
  await Promise.race([loaded.promise, timeout()]);
  async function reload() {
    loaded = Promise.withResolvers();
    await send("Page.reload");
    await Promise.race([loaded.promise, timeout()]);
  }
  assert.equal(await evaluate("document.title"), "Policy scanner | CyberVibeCheck");
  assert.deepEqual(errors, [], "A startup error may have prevented the upload handlers from loading");
  await checkPage("desktop", 1440, 900);
  await checkPage("laptop", 1280, 720);
  await checkPage("tablet", 768, 1024);
  await checkPage("phone", 390, 844);
  await checkPage("small", 320, 640);
  await evaluate(`window.el = s => document.querySelector(s);
    const samples = ${samples}.map(data => Uint8Array.from(atob(data), char => char.charCodeAt(0)));
    const documents = {"Policy B.PDF": samples[0], "Declarations.pdf": samples[1], "Schedule.pdf": samples[2],
      "Wrapped.pdf": samples[3], "Manual.pdf": samples[4], "Narrative.pdf": samples[5],
      "North.pdf": samples[6]};
    window.selectFiles = (drop, ...names) => {
      const transfer = new DataTransfer();
      for (const name of names) transfer.items.add(new File([documents[name] ?? (name ? "%PDF-test" : "")], name || 'empty.pdf',
        {type: name.endsWith(".txt") ? "text/plain" : "application/pdf", lastModified: 1}));
      if (drop) el("#drop-zone").dispatchEvent(new DragEvent("drop", {dataTransfer:transfer, bubbles:true}));
      else {
        el("#policies").files = transfer.files;
        el("#policies").dispatchEvent(new Event("change"));
      }
    };`);
  const count = requests.length;
  assert(await evaluate("el('.help').click(); el('dialog').open"));
  await send("Input.dispatchKeyEvent", {type:"keyDown", key:"Escape", windowsVirtualKeyCode:27});
  assert(await evaluate("!el('dialog').open"));
  assert(await evaluate("el('#analyze').click(); document.activeElement === el('.choose') && !!el('#error').textContent"));
  await send("Input.dispatchKeyEvent", {type:"keyDown", key:"Enter", windowsVirtualKeyCode:13, text:"\r"});
  assert.equal(await Promise.race([picker.promise, timeout()]), "selectMultiple");
  assert(await evaluate("selectFiles(false,'wrong.txt',''); el('.selection').hidden && el('#error').textContent.includes('empty')"));
  assert(await evaluate("selectFiles(false,'Policy A.pdf','Policy B.PDF'); el('#files').children.length === 2"));
  assert(await evaluate("selectFiles(true,'Policy B.PDF','<test>.pdf'); el('#files').children.length === 3 && !el('test') && !!el('#error').textContent"));
  assert(await evaluate("el('#files button').click(); document.activeElement === el('#files button') && el('#files').children.length === 2"));
  await checkPage("selected", 1280, 900);
  assert.deepEqual(requests.slice(count), [], "Files sent before Analyze Policies");
  await evaluate(`new Promise(resolve => {
    window.addEventListener("hashchange", () => resolve(), {once:true});
    el("#analyze").click();
    if (!el("#analyze").disabled || !el("#files button").disabled) throw Error("List not locked");
    selectFiles(true, "late.pdf");
  })`);
  await checkPage("results", 1280, 800);
  assert(await evaluate("!el('#results').hidden && el('#result-files').children.length === 2 && document.activeElement === el('#results-title')"));
  assert(await evaluate("el('#scan-outcome').dataset.state === 'warning' && !el('#check-files').hidden"));
  await evaluate("el('#check-files').click()");
  assert(await evaluate("document.activeElement === el('#files-title')"));
  assert(await evaluate("el('#result-files li p').textContent.includes('2 of 3 pages') && el('#result-files li:last-child p').textContent.includes('damaged')"));
  assert(await evaluate("!el('#compare-warning').hidden && el('.policy-column .reason').textContent.includes('Some pages')"));
  assert(await evaluate("el('summary').click(); el('.page-text').textContent === 'First page'"));
  assert(await evaluate("el('select').selectedIndex = 1; el('select').dispatchEvent(new Event('change')); el('.page-text').textContent.includes('No text')"));
  assert(await evaluate("el('select').selectedIndex = 2; el('select').dispatchEvent(new Event('change')); el('.page-text').textContent === 'Last page <test>' && !el('test')"));
  await checkPage("mobile-results", 375, 812);
  await evaluate("el('.summary a').click()");
  await checkPage("mobile-selected", 375, 812);
  assert(await evaluate("!el('#scanner').hidden && el('#files').children.length === 2"));
  assert(await evaluate("el('#files button').click(); el('#files button').click(); el('.selection').hidden && document.activeElement === el('.choose')"));
  assert(await evaluate("el('#result-files').children.length === 0 && !el('#empty').hidden"));
  assert.deepEqual(requests.slice(count), ["http://127.0.0.1:8000/api/extract"], "Unexpected network activity");
  await evaluate(`new Promise(resolve => {
    window.addEventListener("hashchange", () => resolve(), {once:true});
    selectFiles(false, "Declarations.pdf", "Schedule.pdf");
    el("#analyze").click();
  })`);
  assert(await evaluate("!el('#policy-details').hidden && el('#policy-picker').options.length === 2"));
  assert.equal(await evaluate("document.querySelectorAll('.policy-field').length"), 15);
  assert.equal(await evaluate("document.querySelectorAll('#compare-table .policy-column').length"), 2);
  assert(await evaluate("el('[data-field=policy_number]').textContent.includes('TEST-100')"));
  assert(await evaluate("el('[data-field=social_engineering_fraud] .review') !== null"));
  await evaluate("el('#policy-details').scrollIntoView()");
  await checkPage("cards", 1280, 900);
  assert(await evaluate(`el('[data-field=exclusions] button').click();
    el('#source').open && el('#source-title').textContent.includes('2') &&
    el('#source .quote').textContent === '- War' && el('#source p').textContent === 'Declarations.pdf'`));
  await checkPage("source", 1280, 900);
  await send("Input.dispatchKeyEvent", {type:"keyDown", key:"Escape", windowsVirtualKeyCode:27});
  assert(await evaluate("!el('#source').open && document.activeElement === el('[data-field=exclusions] button')"));
  await evaluate(`el('#policy-picker').selectedIndex = 1;
    el('#policy-picker').dispatchEvent(new Event('change'));
    el('#policy-details').scrollIntoView()`);
  assert(await evaluate("el('#policy-cards').textContent.includes('X-111') && !el('#policy-cards').textContent.includes('TEST-100')"));
  assert(await evaluate("el('[data-field=annual_premium] .review') && el('[data-field=business_interruption] .missing') !== null"));
  await checkPage("card-tablet", 820, 1024);
  await checkPage("card-mobile", 375, 812);
  await checkPage("card-small", 320, 640);
  await evaluate("el('[data-field=social_engineering_fraud] .reference').click()");
  assert(await evaluate("el('#source .quote').textContent.includes('Social engineering') && el('#source p').textContent === 'Schedule.pdf'"));
  await checkPage("source-mobile", 375, 812);
  await evaluate("el('#source .primary').click(); el('.summary a').click()");
  assert(await evaluate("el('#files button').click(); el('#files button').click(); el('#policy-details').hidden && !el('.policy-card')"));
  assert.deepEqual(requests.slice(count), Array(2).fill("http://127.0.0.1:8000/api/extract"));
  await evaluate(`new Promise(resolve => {
    window.addEventListener("hashchange", () => resolve(), {once:true});
    selectFiles(false, "Wrapped.pdf");
    el("#analyze").click();
  })`);
  assert.equal(await evaluate("el('[data-field=expiration_date] bdi').textContent"), "July 1, 2026");
  assert(await evaluate("el('#compare-title').textContent === 'Policy overview' && !el('#compare-table .price')"));
  assert.equal(await evaluate("el('[data-field=deductibles] bdi').textContent"), "$5,000");
  assert.equal(await evaluate("el('[data-field=waiting_periods] bdi').textContent"), "12 hours");
  assert.equal(await evaluate("el('[data-field=security_conditions] bdi').textContent"), "Keep daily backups.");
  assert(await evaluate("!el('[data-field=exclusions]').textContent.includes('backups')"));
  assert(await evaluate("el('[data-field=claim_requirements]').textContent.includes('When to act — within 48 hours')"));
  await evaluate("el('[data-field=claim_requirements]').scrollIntoView({block:'center'})");
  await checkPage("claim-details", 1280, 850);
  await checkPage("claim-mobile", 375, 812);
  for (const [index, quote] of ["- You must notify the insurer", "within 48 hours of discovery."].entries()) {
    await evaluate(`document.querySelectorAll('[data-field=claim_requirements] button')[${index}].click()`);
    assert.equal(await evaluate("el('#source-title').textContent"), "PDF page " + (index + 1));
    assert.equal(await evaluate("el('#source .quote').textContent"), quote);
    await evaluate("el('#source .primary').click()");
  }
  assert.deepEqual(requests.slice(count), Array(3).fill("http://127.0.0.1:8000/api/extract"));
  await evaluate(`new Promise(resolve => {
    window.addEventListener("hashchange", () => {
      el("#files button").click();
      selectFiles(false, "Manual.pdf");
      window.addEventListener("hashchange", () => resolve(), {once:true});
      el("#analyze").click();
    }, {once:true});
    el(".summary a").click();
  })`);
  for (const key of ["expiration_date", "deductibles", "individual_coverage_limits", "business_interruption"]) {
    assert(await evaluate(`!!el('[data-field=${key}] .confirmed')`), key);
  }
  assert.equal(await evaluate("el('[data-field=expiration_date] bdi').textContent"), "July 1, 2027");
  assert.equal(await evaluate("el('[data-field=deductibles] bdi').textContent"), "$5,000 per covered incident");
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('[data-field=individual_coverage_limits] bdi'), e => e.textContent)"),
    ["$200,000", "$300,000", "$400,000", "$25,000"]);
  assert(await evaluate("!el('#policy-cards').textContent.includes('OF FICTIONAL SAMPLE')"));
  await evaluate("el('[data-field=business_interruption]').scrollIntoView({block:'center'})");
  await checkPage("manual-coverage", 1280, 850);
  await checkPage("manual-mobile", 390, 844);
  for (const [selector, page, quote] of [
    ["[data-field=individual_coverage_limits] .finding:nth-of-type(4) button", 1, "Business Interruption: $400,000"],
    ["[data-field=business_interruption] button", 2, "Business interruption coverage begins after a 12-hour waiting period."]
  ]) {
    await evaluate(`el('${selector}').click()`);
    assert.equal(await evaluate("el('#source-title').textContent"), "PDF page " + page);
    assert.equal(await evaluate("el('#source .quote').textContent"), quote);
    await evaluate("el('#source .primary').click()");
  }
  assert.deepEqual(requests.slice(count), Array(4).fill("http://127.0.0.1:8000/api/extract"));
  assert(await evaluate("el('#review-results').hidden && !el('#ai-review').checked"));
  if (process.argv.includes("--live-ai")) {
    await evaluate("el('.summary a').click()");
    await evaluate(`selectFiles(false, 'Wrapped.pdf', 'Narrative.pdf');
      el('#priority-options [value=claim_requirements]').click();
      el('[data-goal=claim_requirements]').value = '48';
      el('#ai-review').click();
      el('#analyze').click();`);
    assert(await evaluate("el('#ai-review').disabled && el('#priority-options button').disabled && el('[data-goal=claim_requirements]').disabled"));
    const deadline = Date.now() + 200000;
    while (await evaluate("el('#analyze').disabled")) {
      assert(Date.now() < deadline, "AI review timed out");
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert(await evaluate("!el('#review-results').hidden && !!el('#review-results .reference')"));
    assert.equal(await evaluate("el('#priority-summary li').textContent"), "Claim rules");
    assert.equal(await evaluate("el('#match-cards').children[1].querySelector('.match-value').textContent"), "100% match");
    assert.equal(await evaluate("document.querySelectorAll('#compare-table .policy-column').length"), 3);
    assert.equal(await evaluate("el('#compare-table [data-key=monthly] td:last-child .price').textContent"), "$144.63");
    assert(await evaluate("el('#review-results').textContent.includes('12-hour waiting period')"));
    await checkPage("local-ai-mobile", 375, 812);
    await evaluate(`el("#policy-picker").selectedIndex = 1;
      el("#policy-picker").dispatchEvent(new Event("change"))`);
    assert(await evaluate("!el('#review-results').textContent.includes('12-hour waiting period')"));
    assert(await evaluate(`window.claim = [...document.querySelectorAll('#review-results .finding')]
      .find(row => row.textContent.includes("within 48 hours"));
      claim?.querySelectorAll('button').length === 2`));
    await evaluate("claim.querySelectorAll('button')[1].click()");
    assert.equal(await evaluate("el('#source .quote').textContent"), "within 48 hours of discovery.");
    assert.equal(await evaluate("el('#source-title').textContent"), "PDF page 2");
    assert.equal(await evaluate("el('#source p').textContent"), "Wrapped.pdf");
    await evaluate(`el('#source .primary').click();
      el("#policy-picker").selectedIndex = 2;
      el("#policy-picker").dispatchEvent(new Event("change"))`);
    assert(await evaluate("el('[data-field=annual_premium]').textContent.includes('Found with AI')"));
    assert.equal(await evaluate("el('[data-field=annual_premium] bdi').textContent"), "$1,735.50");
    await checkPage("ai-policy", 320, 640);
    await evaluate("el('[data-field=deductibles] .reference').click()");
    assert.equal(await evaluate("el('#source .quote').textContent"), "You pay the first $2,500 per covered incident.");
    assert.equal(await evaluate("el('#source-title').textContent"), "PDF page 2");
    assert.equal(await evaluate("el('#source p').textContent"), "Narrative.pdf");
    await evaluate("el('#source .primary').click(); el('.summary a').click()");
    await evaluate(`new Promise(resolve => {
      el('#priority-action').click();
      el('[value=lower_premiums]').click();
      el('[data-goal=lower_premiums]').value = '1735.49';
      window.addEventListener('hashchange', () => resolve(), {once:true});
      el('#view-matches').click();
    })`);
    assert.equal(await evaluate("el('#match-cards .match-card:last-child .match-value').textContent"), "0% match");
    await evaluate(`el('#match-cards .match-card:last-child').open = true;
      el('#match-cards .match-card:last-child .reference').click()`);
    assert.equal(await evaluate("el('#source .quote').textContent"), "The premium for this policy year is $1,735.50.");
    assert.equal(await evaluate("el('#source p').textContent"), "Narrative.pdf");
    await evaluate("el('#source .primary').click(); el('.summary a').click()");
    await evaluate("for (let i = 0; i < 3; i++) el('#files button').click()");
    assert(await evaluate("el('#review-results').hidden && !el('#review-results').textContent"));
    assert.deepEqual(requests.slice(count), Array(5).fill("http://127.0.0.1:8000/api/extract"));
    console.log("Passed: opt-in AI, three files, structured findings, exact two-page evidence and cleanup");
  }
  console.log("Passed: manual regressions, benefit amounts and separate condition sources");
  console.log("Passed: dates, durations, separate conditions, claim deadlines and multi-page highlights");
  console.log("Passed: policy cards, review flags, missing fields, source links, file switching and cleanup");
  await testComparison({evaluate, checkPage, send, requests});
  await testMatches({evaluate, checkPage, send, requests});
  await testRecommendations({evaluate, checkPage, send, requests});
  await testAccessibility({evaluate, checkPage, send, requests});

  // Exercise an actual pointer click before supplying files through Chrome's
  // intercepted chooser. A synthetic input change alone bypasses broken buttons.
  const paths = [];
  for (const data of JSON.parse(samples).slice(1, 6)) {
    const path = join(profile, "sample-" + (paths.length + 1) + ".pdf");
    await writeFile(path, Buffer.from(data, "base64"));
    paths.push(path);
  }
  const {root} = await send("DOM.getDocument");
  const {nodeId} = await send("DOM.querySelector", {nodeId:root.nodeId, selector:"#policies"});
  const navigate = selector => evaluate(`new Promise(resolve => {
    addEventListener("hashchange", () => resolve(), {once:true});
    el("${selector}").click();
  })`);
  for (let n = 1; n <= 5; n++) {
    const before = requests.length;
    picker = Promise.withResolvers();
    const point = await evaluate(`(() => {
      const button = el(".choose");
      button.scrollIntoView({block:"center"});
      const rect = button.getBoundingClientRect();
      return {x:rect.x + rect.width / 2, y:rect.y + rect.height / 2};
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", {type, ...point, button:"left", clickCount:1});
    }
    assert.equal(await Promise.race([picker.promise, timeout()]), "selectMultiple");
    await send("DOM.setFileInputFiles", {nodeId, files:paths.slice(0,n)});
    assert.equal(await evaluate("el('#files').children.length"), n);
    assert.equal(requests.length, before, "Files must stay in the picker until Analyze");
    await navigate("#analyze");
    assert.deepEqual(requests.slice(before), ["http://127.0.0.1:8000/api/extract"]);
    assert.equal(await evaluate("el('#scan-outcome').dataset.state"), "success");
    assert.equal(await evaluate("el('#policy-picker').options.length"), n);
    assert.equal(await evaluate("el('#compare-table').querySelectorAll('.policy-column').length"), n);
    await navigate(".results-head a");
    await evaluate("while (el('#files button')) el('#files button').click()");
  }
  console.log("Passed: mouse picker, selection and local analysis for batches of 1 through 5 PDFs");
  await testPriorities({evaluate, checkPage, send, requests, reload});
  assert.deepEqual(errors, []);
  console.log("Passed: guide, validation, selection, drop, duplicates, removal, local upload, page text, errors, focus and network checks");
} finally {
  chrome.kill();
  await exit;
  await rm(profile, {recursive: true, force: true, maxRetries: 3});
}
