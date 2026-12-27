// Browser-level checks of the information Chrome exposes to assistive technology.
// The caller provides a fresh profile, a local server and synthetic PDF fixtures.
import assert from "node:assert/strict";

function luminance(rgb) {
  const linear = rgb.match(/\d+/g).slice(0, 3).map(value => {
    const c = Number(value) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

async function checkContrast(evaluate, selectors, minimum, property = "color") {
  // Measure rendered colors, including both ends of the primary button gradient.
  const pairs = await evaluate(`(${JSON.stringify(selectors)}).flatMap(selector => {
    const style = getComputedStyle(el(selector));
    const backgrounds = style.backgroundImage.match(/rgb\\([^)]+\\)/g) || [style.backgroundColor];
    return backgrounds.map(bg => [selector, style.${property}, bg]);
  })`);
  const ratios = pairs.map(([selector, fg, bg]) => {
    assert(!bg.includes("rgba"), "Use an opaque background for " + selector);
    const [a,b] = [luminance(fg), luminance(bg)].sort((x,y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    assert(ratio >= minimum, selector + " has low contrast " + ratio);
    return ratio;
  });
  console.log("Passed:", property, "minimum contrast", Math.min(...ratios).toFixed(2), "to 1", selectors);
}

export async function testAccessibility({evaluate, checkPage, send, requests}) {
  const before = requests.length;
  const key = async (key, shift = false) => {
    const code = {Tab:9, Enter:13, Escape:27}[key];
    for (const type of ["keyDown", "keyUp"]) {
      await send("Input.dispatchKeyEvent", {type, key, windowsVirtualKeyCode:code,
        modifiers:shift ? 8 : 0, text:key === "Enter" && type === "keyDown" ? "\r" : ""});
    }
  };
  const focused = async selector => assert(await evaluate("document.activeElement === el('" + selector + "')"),
    "Expected focus on " + selector);
  const navigate = action => evaluate(`new Promise(resolve => {
    addEventListener("hashchange", () => resolve(), {once:true});
    ${action};
  })`);
  const ax = async (role, name = /.*/) => {
    const {nodes} = await send("Accessibility.getFullAXTree");
    const node = nodes.find(n => !n.ignored && n.role.value === role && name.test(n.name?.value ?? ""));
    assert(node, "Missing accessible " + role + " " + name);
    return node;
  };
  const property = (node, name) => String(node.properties.find(p => p.name === name)?.value.value);
  const media = features => send("Emulation.setEmulatedMedia", {features});
  const targets = async () => {
    const small = await evaluate(`Array.from(document.querySelectorAll("button, a, summary, select, input:not([type=checkbox]), .review-option"))
      .filter(item => {
        const {width, height} = item.getBoundingClientRect();
        return width && height && (width < 44 || height < 44);
      }).map(item => item.id || item.textContent.trim())`);
    assert.deepEqual(small, [], "Small targets " + small.join(", "));
  };
  const failScan = () => evaluate(`window.fetch = async () => { throw Error('test disconnection'); };
    el('#analyze').click()`);
  const deferScan = () => evaluate(`window.fetch = (...args) => new Promise(resolve => {
      window.continueScan = () => { window.fetch = savedFetch; resolve(savedFetch(...args)); };
    });
    el('#analyze').focus()`);
  await send("Accessibility.enable");
  await checkPage("keyboard-start", 1280, 800);
  await evaluate("el('.skip-link').focus()");
  await key("Enter");
  await focused("#scanner-title");
  await key("Tab");
  await focused(".choose");
  assert(await evaluate("getComputedStyle(el('.choose')).outlineStyle === 'solid'"));
  assert.match((await ax("button", /^Choose Files$/)).description.value, /1 to 5/);
  assert.equal(property(await ax("status"), "live"), "polite");
  await checkContrast(evaluate, [".choose", "#analyze", "#drop-zone"], 4.5);
  await targets();
  await key("Tab", true);
  await focused(".help");
  await key("Enter");
  await ax("dialog", /How it works/);
  await focused("dialog .icon-button");
  await key("Tab");
  await focused("dialog .primary");
  await key("Tab", true);
  await key("Escape");
  await focused(".help");

  await checkPage("keyboard-phone", 390, 844);
  await evaluate("selectFiles(false, 'Declarations.pdf', 'Schedule.pdf'); el('[value=lower_premiums]').focus()");
  await key("Enter");
  assert.equal(property(await ax("button", /Lower premiums/), "pressed"), "true");
  await ax("button", /Remove Schedule.pdf/);
  await evaluate("el('#goals-title').focus()");
  await key("Enter");
  assert(await evaluate("el('#match-goals').open"));
  await evaluate(`el('#goal-lower_premiums').value = 'oops';
    el('#goal-lower_premiums').dispatchEvent(new Event('change'));
    el('#goal-lower_premiums').focus()`);
  const amount = await ax("textbox", /Most I’ll pay per year/);
  assert.equal(property(amount, "invalid"), "true");
  assert.match(amount.description.value, /Type an amount/);
  await evaluate("el('#goal-lower_premiums').scrollIntoView({block:'center'})");
  await checkPage("goal-error", 390, 844);
  await targets();
  await checkContrast(evaluate, ["[value=lower_premiums]"], 3, "borderTopColor");
  await evaluate(`el('#goal-lower_premiums').value = '1800';
    el('#goal-lower_premiums').dispatchEvent(new Event('input'))`);
  assert.equal(await evaluate("el('#goal-lower_premiums').getAttribute('aria-invalid')"), "false");

  // Simulate a broken connection, then hold one real request while checking progress.
  await evaluate("window.savedFetch = window.fetch");
  await failScan();
  await checkPage("scan-error", 390, 844);
  await focused("#error");
  assert.equal(property(await ax("alert"), "live"), "assertive");
  assert(await evaluate("!el('#analyze').disabled && el('#error').innerText.includes('again')"));
  await checkContrast(evaluate, ["#error"], 4.5);
  await deferScan();
  await key("Enter");
  await focused("#scan-progress");
  assert.equal(property(await ax("progressbar", /Checking 2 files/), "valuenow"), "undefined");
  assert(await evaluate(`!el('progress').hasAttribute('value') && el('#analyze').disabled &&
    el('.selection').getAttribute('aria-busy') === 'true'`));
  await evaluate("new Promise(resolve => setTimeout(resolve, 1100))");
  assert.match(await evaluate("el('#elapsed').textContent"), /[1-9]\d* sec/);
  await checkContrast(evaluate, ["#scan-progress"], 4.5);
  await checkPage("scan-progress", 390, 844);
  await media([{name:"prefers-reduced-motion", value:"reduce"}, {name:"forced-colors", value:"active"}]);
  assert(await evaluate("getComputedStyle(el('progress')).clipPath !== 'none' && el('#progress-title').innerText.includes('2 files')"));
  await checkPage("reduced-motion", 390, 844);
  await media([]);
  await navigate("continueScan()");
  await focused("#results-title");
  assert.match((await ax("heading", /Policy results/)).description.value, /Scan complete/);
  assert(await evaluate("el('#scan-progress').hidden && !el('#elapsed').textContent && el('#check-files').hidden"));
  assert(await evaluate("!el('#source-help').hidden"));
  await checkPage("scan-success", 820, 1024);
  await targets();
  await checkContrast(evaluate, [".badge.confirmed", ".badge.excluded", ".badge.review", ".badge.missing",
    "#compare-topics [aria-pressed=true]"], 4.5);
  await checkContrast(evaluate, ["#compare-topics [aria-pressed=false]"], 3, "borderTopColor");

  await checkPage("reflow-results", 320, 640);
  await ax("table", /Costs by policy/);
  await ax("rowheader", /Monthly/);
  await ax("columnheader", /Schedule.pdf/);
  assert(await evaluate(`[...el('#compare-table').querySelectorAll('td')].every(cell => {
    const [row, column] = cell.headers.split(' ').map(id => document.getElementById(id));
    return row === cell.parentElement.cells[0] && column.cellIndex === cell.cellIndex;
  })`));
  assert.equal(await evaluate("el('[data-field=ransomware] .badge').textContent"), "Covered");
  assert.equal(await evaluate("el('[data-field=business_interruption] .badge').textContent"), "Not covered");
  await ax("StaticText", /Needs review/i);
  await ax("StaticText", /Not found/i);
  await ax("button", /Page 2, source for Policy exclusions/i);
  await evaluate("el('[data-field=exclusions] button').focus()");
  await key("Enter");
  const source = await ax("dialog", /PDF page 2/);
  assert.match(source.description.value, /Declarations.pdf.*War/s);
  await checkContrast(evaluate, ["#source mark.quote", "#source .page-text"], 4.5);
  await key("Tab");
  await focused("#source .page-text");
  await key("Escape");
  await focused("[data-field=exclusions] button");

  // Exercise text-only resizing separately from viewport reflow and text spacing.
  await evaluate(`window.stress = document.createElement("style");
    document.head.append(stress);
    stress.textContent = "html {font-size:225% !important}";
    el('[data-field=exclusions] button').blur();
    el("#compare-scroll").scrollIntoView({block:"start"})`);

  const visibleFocus = async () => assert(await evaluate(`(() => {
    const {left, top, width, height} = document.activeElement.getBoundingClientRect();
    return left >= 0 && left + width <= innerWidth &&
      document.activeElement.contains(document.elementFromPoint(left + width / 2, top + height / 2));
  })()`), "The focused control is hidden");
  for (const [name, width, height] of [["large-comparison", 1280, 800], ["large-results-phone", 390, 844]]) {
    await send("Emulation.setDeviceMetricsOverride", {width, height, mobile:width < 720, deviceScaleFactor:1});
    await evaluate("el('#compare-scroll').scrollIntoView({block:'start'})");
    await checkPage(name, width, height);
    await evaluate("el('#compare-table .open-policy').focus()");
    await key("Tab");
    await focused("#compare-policy-1 .open-policy");
    await visibleFocus();
    await key("Tab");
    await focused("#compare-table tbody .reference");
    await visibleFocus();
  }
  await evaluate(`stress.textContent = "* {line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important} p {margin-bottom:2em!important}"`);
  await checkPage("spacing-results", 320, 640);
  await navigate("el('.results-head a').click()");
  await checkPage("spacing-scanner", 320, 640);
  await evaluate(`stress.textContent = "html {font-size:225% !important}"`);
  await checkPage("large-scanner", 1280, 800);
  await checkPage("large-scanner-phone", 390, 844);
  assert(await evaluate(`[...document.querySelectorAll(".brand, nav a")].every(link =>
    link.clientHeight < 2 * parseFloat(getComputedStyle(link).lineHeight))`), "Navigation wraps inside words");
  // An interrupted retry must not label earlier results as a fresh scan.
  await evaluate("stress.remove()");
  await failScan();
  await navigate("el('nav a:last-child').click()");
  assert(await evaluate(`el('#scan-outcome').dataset.state === 'warning' &&
    el('#scan-outcome').textContent.includes("earlier scan")`));
  await navigate("el('.results-head a').click()");
  await evaluate("el('#files button').click(); el('#files button').click()");
  await focused(".choose");

  // A user may open Results before the scan ends. Keep progress and the
  // final message reachable even when every selected file is unreadable.
  await evaluate("selectFiles(false, 'damaged.pdf')");
  await deferScan();
  await key("Enter");
  await navigate("el('nav a:last-child').click()");
  await focused("#scan-progress");
  await ax("progressbar", /Checking 1 file/);
  await evaluate(`new Promise(resolve => {
    const observer = new MutationObserver(() => {
      if (!el('#scan-progress').hidden) return;
      observer.disconnect();
      resolve();
    });
    observer.observe(el('#scan-progress'), {attributes:true});
    continueScan();
  })`);
  await focused("#results-title");
  assert.match((await ax("heading", /Policy results/)).description.value, /couldn’t get policy details/);
  assert(await evaluate("el('#scan-outcome').dataset.state === 'error' && !el('#check-files').hidden"));
  assert(await evaluate("el('#source-help').hidden"));
  await navigate("el('.results-head a').click()");
  await evaluate("el('#files button').click()");
  await focused(".choose");
  assert.deepEqual(requests.slice(before), Array(2).fill("http://127.0.0.1:8000/api/extract"));

  // A 1280 x 812 browser at 200% has 640 x 406 CSS pixels available.
  // Include a long filename and a file that has no comparison column.
  await checkPage("zoom-layout", 640, 406);
  await evaluate(`const longName = 'Company-annual-cyber-insurance-contract-'.repeat(5) + '.pdf';
    documents[longName] = documents['Declarations.pdf'];
    selectFiles(false, 'damaged.pdf', longName, 'Schedule.pdf');
    el('[value=lower_premiums]').click();
    el('#goal-lower_premiums').value = '2000'`);
  await navigate("el('#analyze').click()");
  await checkPage("zoom-review", 640, 406);
  await evaluate("el('[data-field=exclusions] .reference').focus()");
  await key("Enter");
  await focused("#source .icon-button");
  await visibleFocus();
  assert(await evaluate(`el('#source-file').getBoundingClientRect().top >=
    el('#source .icon-button').getBoundingClientRect().bottom + 6`), "Focus ring overlaps filename");
  assert.match((await ax("dialog", /PDF page 2/)).description.value, /Company-.*War/s);
  await key("Tab");
  await focused("#source .page-text");
  await visibleFocus();
  await key("Tab");
  await focused("#source .primary");
  await visibleFocus();
  await key("Escape");
  await focused("[data-field=exclusions] button");
  await ax("button", /Page 2, source for Policy exclusions, Company-/);
  await ax("button", /^Check file, damaged\.pdf$/);
  await ax("button", /^Check policy 2, Schedule\.pdf$/);
  await ax("columnheader", /Policy 2.*Schedule\.pdf/);
  await evaluate("document.querySelectorAll('.rec-block button')[1].focus()");
  await key("Enter");
  await focused(".match-card:nth-child(3) summary");
  assert(await evaluate("el('.match-card:nth-child(3)').open"));
  await navigate("el('.results-head a').click()");
  await evaluate("while (el('#files button')) el('#files button').click()");
  await send("Accessibility.disable");
  assert.deepEqual(requests.slice(before), Array(3).fill("http://127.0.0.1:8000/api/extract"));
  console.log("Passed: keyboard, accessibility tree, focus, error recovery, progress, resizing and spacing");
}
