// With the local server on port 8000, run node tests/results.mjs [--live-ai].
// Only the project's fictional PDFs are used. No remote debugging port.
import assert from "node:assert/strict";
import {execFileSync, spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtemp, readFile, writeFile, mkdir, rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {setTimeout as wait} from "node:timers/promises";

const folder = process.env.SCREENSHOTS;
if (folder) await mkdir(folder, {recursive:true});
const live = process.argv.includes("--live-ai");
const samples = JSON.parse(execFileSync(".venv/bin/python", ["tests/pdf_samples.py"]));
const files = {};
for (const name of ["Cedar-Vale-Mutual.pdf", "Harbor-Finch-Insurance.pdf", "Summit-Grove-Assurance.pdf"]) {
  files[name] = await readFile(join("demo",name), "base64");
}
files["Schedule.pdf"] = samples[2];
files["Wrapped.pdf"] = samples[3];
const dir = await mkdtemp(join(tmpdir(), "results-check-"));
const browser = spawn(process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless", "--remote-debugging-pipe", "--disable-background-networking", "--disable-sync",
  "--no-first-run", "--user-data-dir=" + dir
], {stdio:["ignore","ignore","inherit","pipe","pipe"]});
const exit = once(browser, "exit");
const pending = new Map(), errors = [], requests = [];
let sessionId, sequence = 0, buffer = "";
browser.stdio[4].setEncoding("utf8");
browser.stdio[4].on("data", chunk => {
  const messages = (buffer + chunk).split("\0");
  buffer = messages.pop();
  for (const line of messages) {
    const {id, result, error, method, params} = JSON.parse(line);
    if (id && pending.has(id)) {
      pending.get(id)(error, result);
      pending.delete(id);
    }
    if (method === "Runtime.exceptionThrown") errors.push(params.exceptionDetails);
    if (method === "Network.requestWillBeSent") requests.push(params.request.url);
  }
});
function send(method, params = {}) {
  return new Promise((resolve,reject) => {
    const timer = setTimeout(() => reject(Error(method)), 15000);
    const id = ++sequence;
    pending.set(id, (error, result) => {
      clearTimeout(timer);
      error ? reject(Error(error.message)) : resolve(result);
    });
    browser.stdio[3].write(JSON.stringify({id, method, sessionId, params}) + "\0");
  });
}
async function js(expression) {
  const {result,exceptionDetails} = await send("Runtime.evaluate", {expression,awaitPromise:true,returnByValue:true});
  assert(!exceptionDetails, JSON.stringify(exceptionDetails));
  return result.value;
}
async function until(expression) {
  const end = Date.now() + (live ? 210000 : 5000);
  while (!await js(expression)) {
    assert(Date.now() < end, expression + JSON.stringify(errors));
    await wait(100);
  }
}
async function layout(width,height,screenshot) {
  await send("Emulation.setDeviceMetricsOverride", {width,height,mobile:width<720,deviceScaleFactor:1});
  await js("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r())))");
  assert(await js(`document.documentElement.scrollWidth <= innerWidth &&
    all('.receipt, #policy-report[open], .receipt-costs dd, .expand-report').every(node =>
      node.scrollWidth <= node.clientWidth + 1 && node.getBoundingClientRect().right <= innerWidth)`),
    "Overflow at " + width);
  if (folder && screenshot) {
    const {data} = await send("Page.captureScreenshot");
    await writeFile(join(folder, screenshot + ".png"), Buffer.from(data, "base64"));
  }
}
const key = async (key, code) => {
  for (const type of ["keyDown","keyUp"]) await send("Input.dispatchKeyEvent",
    {key,type,windowsVirtualKeyCode:code,text:key === "Enter" && type === "keyDown" ? "\r" : ""});
};
async function edit(action) {
  await js("one('.edit-goals').click()");
  await until("location.hash === '#priorities' && one('#results').hidden");
  await js(action + "; one('#view-matches').click()");
  await until("!one('#results').hidden && !!one('.receipt')");
}
const labels = () => js("all('.fit-badge').map(b=>b.textContent)");
const scores = () => js("all('.match-ring b').map(b=>b.textContent)");

try {
  const context = process.argv.includes("--incognito") ? await send("Target.createBrowserContext") : {};
  const {targetId} = await send("Target.createTarget", {url:"about:blank",...context});
  ({sessionId} = await send("Target.attachToTarget",{targetId,flatten:true}));
  for (const domain of ["Page","Runtime","Network","Accessibility"]) await send(domain+".enable");
  await send("Page.navigate",{url:"http://127.0.0.1:8000/"});
  await until('document.readyState === "complete" && !!document.querySelector("#policies")');
  if (process.argv.includes("--warm")) {
    const initial = await js("performance.timeOrigin");
    await send("Page.reload",{ignoreCache:false});
    await until('performance.timeOrigin !== '+initial+' && document.readyState === "complete" && !!document.querySelector("#policies")');
  }
  await js(`window.one = s => document.querySelector(s);
    window.all = s => [...document.querySelectorAll(s)];
    window.cases = ${JSON.stringify(files)};
    window.upload = n => {
      while (one('#files button')) one('#files button').click();
      const data = new DataTransfer();
      const selected = Object.entries(cases).slice(0,n);
      if (n === 3) selected.reverse();
      for (const [name, base64] of selected)
        data.items.add(new File([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))], name, {type:'application/pdf'}));
      one('#policies').files = data.files;
      one('#policies').dispatchEvent(new Event('change'));
    };
    window.prioritize = (name,value) => {
      one('[value='+name+']').click();
      if (value) one('[data-goal='+name+']').value = value;
    };`);
  const acceptance = process.argv.includes("--acceptance");
  if (acceptance) {
    const {testAcceptance} = await import("./acceptance.mjs");
    await testAcceptance({live, js, send, layout, until, requests});
  }
  for (const n of acceptance ? [] : live ? [3] : [1,2,3,4,5]) {
    await js("upload(" + n + ")");
    if (n === 1) await js("one('#priority-action').click()");
    if (n > 1) await js(`
      prioritize("lower_deductibles","1500");
      prioritize("higher_coverage_limits","1800000");
      prioritize("shorter_waiting_periods","12");
      prioritize("cyber_risks"); prioritize("ransomware"); prioritize("social_engineering_fraud");
      ${n > 3 ? 'prioritize("lower_premiums","2000");' : ''}
    `);
    if (live) await js("one('#ai-review').click()");
    await js("one('#analyze').click()");
    await until("!one('#results').hidden && all('.receipt').length === " + n);
    await layout(1440,960);
    assert.equal(await js("one('#results-count').textContent"), n+(n===1?" policy analyzed":" policies analyzed"));
    assert(await js(`all('.receipt-findings').every(list => list.children.length <= 5) &&
      all('.receipt').every((card,i) => {
        const percent = card.querySelector('.match-ring b')?.textContent;
        const score = all('.match-value')[all('.receipt').length === 3 ? 2 - i : i]?.textContent;
        return percent ? score === percent + ' match' : (!score || score === 'Insufficient information');
      })`));
    if (n === 1) {
      assert(await js("!!one('.match-ring.unscored') && !one('.receipt.pass')"));
      await edit("if (one('#priority-options').hidden) throw Error('Choices still hidden'); prioritize('cyber_risks'); prioritize('data_breach')");
      assert.deepEqual(await scores(),["100%"]);
      assert.deepEqual(await labels(),["Policy Match"]);
    }
    if (n === 2) {
      assert.deepEqual(await labels(),["Best Match","Second Best Match"]);
      assert(!await js("!!one('.receipt.fail')"));
    }
    if (n === 3) {
      assert(await js("new Set(all('.receipt').map(card=>card.offsetTop)).size === 1"));
      const order = ["Best Match", "Second Best Match", "Lowest Match"];
      assert.deepEqual(await labels(),order);
      assert.deepEqual(await scores(),["100%","50%","0%"]);
      assert.deepEqual(await js("all('.receipt h2').map(h=>h.textContent)"),
        ["Cedar Vale Mutual","Harbor Finch Insurance","Summit Grove Assurance"]);
      assert(await js("one('#policy-picker option').textContent.includes('Summit-Grove-Assurance.pdf')"));
      assert.deepEqual(await js("all('.receipt-costs bdi').map(b=>b.textContent)"),
        ["$1,920","$1,000","$1,620","$2,500","$1,080","$5,000"]);
      assert(await js("all('.receipt-costs dd span').every(n=>n.textContent==='per claim')"));
      assert(await js("one('.receipt.pass').innerText.includes('$250,000') && one('.receipt.fail').innerText.includes('Ransomware is excluded')"));
      // Reproduce both ways the previous UI showed three yellow cards.
      await edit("one('#priority-action').click()");
      assert.deepEqual(await scores(), []);
      assert.deepEqual(await labels(), Array(3).fill("Unranked"));
      assert(await js("one('.edit-goals').textContent.includes('Set priorities')"));
      await edit("prioritize('cyber_risks'); prioritize('ransomware'); prioritize('data_breach')");
      assert.deepEqual(await scores(), ["100%","100%","50%"]);
      assert.deepEqual(await labels(), ["Tied for Best Match","Tied for Best Match","Lowest Match"]);
      await js("one('.edit-goals').click()");
      await until("one('#results').hidden");
      await js("prioritize('lower_deductibles','oops'); one('#view-matches').click()");
      assert(await js("one('#results').hidden && document.activeElement.id==='goal-lower_deductibles'"));
      // Direct navigation still shows why there is no score.
      await js("one('nav a:last-child').click()");
      await until("!one('#results').hidden");
      assert.deepEqual(await scores(), []);
      assert.deepEqual(await labels(), Array(3).fill("Choices needed"));
      assert(await js("one('#results-subtitle').textContent.includes('Lower deductibles') && !one('.rec-policy')"));
      await edit("one('#goal-lower_deductibles').value=''");
      assert.deepEqual(await scores(), ["100%","81%","25%"]);
      assert.deepEqual(await labels(),order);
      await edit("one('#goal-lower_deductibles').value='1500'; prioritize('shorter_waiting_periods','12')");
      assert.deepEqual(await labels(),order);
      assert.deepEqual(await scores(),["100%","67%","17%"]);
      assert.deepEqual(await js("all('.match-value').map(n=>n.textContent)"),["17% match","67% match","100% match"]);
      for (const [index,amount] of ["$500,000","$350,000","$150,000"].entries()) {
        assert(await js("all('.receipt')[" + index + "].textContent.includes('Data breach up to " + amount + "')"));
      }
      // Capture the pointer view, then exercise visible keyboard focus below.
      await js("document.activeElement.blur(); scrollTo(0,0)");
      await layout(1440,960,"results-desktop");
      const ax = (await send("Accessibility.getFullAXTree")).nodes.filter(n => !n.ignored);
      assert.equal(ax.filter(n=>n.role.value==="button" && /^Expand AI Report for/.test(n.name.value)).length,3);
      await layout(820,1080,"results-tablet");
      await layout(390,1100,"results-mobile");
      assert(await js("new Set(all('.receipt').map(card=>card.offsetTop)).size === 3"));
      await layout(1280,960);
      await js("one('.expand-report').focus()");
      await key("Enter",13);
      await until("one('#policy-report').open");
      assert(await js(`document.activeElement.id === "report-title" &&
        one('#report-title').textContent === 'Cedar Vale Mutual' &&
        !!one('.report-questions li') && !!one('.report-fields [data-field=claim_requirements]') &&
        one('.report-fields [data-field=exclusions]').textContent.includes('War')`));
      assert.equal(await js("one('.report-review').hidden"), !live);
      if (live) assert(await js("one('.report-review').textContent.includes('AI picked')"));
      const contrast = await js(`(() => {
        function luminance(rgb) {
          return rgb.match(/[0-9]+/g).slice(0,3).reduce((sum, raw, i) => {
            const c = Number(raw)/255;
            return sum + [0.2126,0.7152,0.0722][i]*(c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);
          },0);
        }
        const labels = all('.report-head *, .executive *').filter(n=>n.getClientRects().length &&
          Array.from(n.childNodes).some(t=>t.nodeType===3 && t.textContent.trim()));
        return Math.min(...labels.map(label=>{
          let parent = label;
          while (getComputedStyle(parent).backgroundColor==='rgba(0, 0, 0, 0)') parent=parent.parentElement;
          const a = luminance(getComputedStyle(label).color), b = luminance(getComputedStyle(parent).backgroundColor);
          return (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
        }));
      })()`);
      assert(Number.isFinite(contrast) && contrast>=4.5);
      console.log("Passed: minimum executive summary contrast", contrast.toFixed(2));
      assert(await js(`all('.executive button, .close-report').filter(b=>b.getClientRects().length).every(b=>{
        const r=b.getBoundingClientRect();return r.width>=44 && r.height>=44;
      })`));
      assert(await js("one('#full-analysis').hidden && one('.full-toggle').getAttribute('aria-expanded')==='false'"));
      await js("one('.full-toggle').focus()");
      await key("Enter",13);
      assert(await js("!one('#full-analysis').hidden && one('.full-toggle').getAttribute('aria-expanded')==='true'"));
      await layout(1280,960,"expanded-report");
      await js("one('.report-fields [data-field=exclusions] button').click()");
      assert(await js("one('#source-title').textContent==='PDF page 2' && one('#source .quote').textContent.includes('War')"));
      await key("Escape",27);
      await layout(320,680);
      await key("Escape",27);
      await until("!one('#policy-report').open && !one('#report-content').children.length");
      assert(await js("document.activeElement === one('.expand-report')"));
      await js("all('.expand-report')[2].click()");
      assert(await js("one('#report-title').textContent === 'Summit Grove Assurance' && !one('#report-content').textContent.includes('$250,000')"));
      await js("one('#policy-report .primary').click()");
      await edit("one('#priority-action').click(); prioritize('lower_premiums','3000')");
      await until("one('#recommendation').dataset.state==='tie'");
      assert(await js("all('.receipt.pass').length===3 && all('.fit-badge').every(b=>b.textContent==='Tied for Best Match')"));
      await edit("one('#goal-lower_premiums').value='1'");
      assert.deepEqual(await scores(), ["0%","0%","0%"]);
      assert.deepEqual(await labels(), Array(3).fill("No goals met"));
    }
    if (n >= 4) assert(await js(`one('#recommendation').dataset.state==='incomplete' &&
      !one('.fit-badge[data-place]') && all('.receipt h2').every(t=>!t.textContent.toLowerCase().endsWith('.pdf')) &&
      all('.receipt')[3].querySelector('.match-ring.unscored') &&
      all('.receipt')[3].textContent.includes('Conflicting') && !one('.rec-policy')`));
    if (n === 5) assert(await js(`all('.receipt')[4].querySelector('.match-ring.unscored') &&
      all('.receipt')[4].textContent.includes('Ransomware not found') &&
      !all('.receipt')[4].textContent.includes('Ransomware is excluded')`));
    if (n === 4) {
      await js("all('.expand-report')[3].click()");
      assert(await js(`all('.exec-costs bdi').slice(0,2).every(b=>b.textContent==='Conflicting details') &&
        !one('.executive-score') && one('.exec-claim').innerText.includes('Not found') &&
        !!one('[data-metric=annual] .reference') && one('#full-analysis').hidden`));
      await key("Escape",27);
      await until("!one('#policy-report').open");
      await edit("one('#priority-action').click();prioritize('lower_premiums')");
      assert.deepEqual(await scores(),[]);
      assert(await js(`!one('[data-place]') && !one('.rec-policy') &&
        one('.receipt.check').innerText.includes('Conflicting') &&
        all('.receipt.neutral').length===3 && one('.receipt.neutral').innerText.includes('Another policy')`));
    }
    if (n === 5) {
      await js("all('.expand-report')[4].click()");
      assert(await js(`all('.exec-costs bdi').slice(0,2).every(b=>b.textContent==='Not found') &&
        one('[data-metric=limit] bdi').innerText==='Not found' &&
        one('.exec-conditions').innerText.includes('Ransomware · Not found') &&
        !one('.exec-covered') && !one('.exec-excluded') && all('.exec-claim .reference').length===2`));
      await key("Escape",27);
      await until("!one('#policy-report').open");
    }
    for (const width of [1280,768,640,390,320]) await layout(width,800);
    await js("document.documentElement.style.fontSize='225%'");
    for (const width of [1280,390,320]) await layout(width,800);
    await js("document.documentElement.style.fontSize=''; one('.results-head a').click()");
    await until("one('#results').hidden && !one('.receipt')");
    console.log("Passed: receipt cards, reflow and 200% text for", n, "policies");
  }
  assert.deepEqual(errors,[]);
  assert(requests.every(url => url.startsWith("http://127.0.0.1:8000/")));
  assert.equal(requests.filter(url => url.endsWith("/api/extract")).length,acceptance || live ? 1 : 5);
} finally {
  browser.kill();
  await exit;
  await rm(dir,{recursive:true,force:true,maxRetries:3});
}
