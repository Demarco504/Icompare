"use strict";

// Build columns from the same, ordered document objects as the source viewer.
// File names need not be unique. No second upload or comparison model is needed.
const renderComparison = (() => {
  const panel = document.querySelector("#comparison");
  const title = document.querySelector("#compare-title");
  const topics = document.querySelector("#compare-topics");
  const help = document.querySelector("#compare-help");
  const warning = document.querySelector("#compare-warning");
  const table = document.querySelector("#compare-table");
  const scroll = document.querySelector("#compare-scroll");
  const controls = document.querySelector("#compare-controls");
  const previous = document.querySelector("#previous-policy");
  const next = document.querySelector("#next-policy");
  const range = document.querySelector("#compare-range");
  let firstVisible = 0;
  const periods = {monthly: "Monthly", quarterly: "Quarterly", annual: "Annual"};
  const missing = () => element("span", "badge missing", "Not found");
  const review = () => element("span", "badge review", "Needs review");

  function entriesCell(entries, doc, label, reason = "") {
    const cell = element("td", "");
    if (!entries.length) {
      cell.append(missing());
      return cell;
    }
    const reasons = new Set(entries.map(e => e.review_reason).filter(Boolean));
    if (reason && !reasons.size) reasons.add(reason);
    if (reasons.size) cell.append(review());
    for (const entry of entries) {
      const line = element("div", "compare-value");
      if (entry.ai_assisted) line.append(element("span", "context", "Found with AI"));
      if (entry.deadlines?.length) {
        line.append(element("span", "context", "When to act — " + entry.deadlines.join(", ")));
      }
      if (entry.period) line.append(element("span", "context", periods[entry.period]));
      if (entry.replaces) line.append(element("span", "context", "Replaces " + entry.replaces));
      line.append(element("bdi", "", entry.value));
      for (const source of entry.sources) addReference(line, doc, source, label);
      cell.append(line);
    }
    for (const text of reasons) cell.append(element("div", "reason", text));
    return cell;
  }

  function priceCell(doc, key, label) {
    const cost = doc.premium_comparison;
    if (key === "premium") {
      const rates = cost?.rates.map(rate => ({...rate.entry, period: rate.period}));
      return entriesCell(rates ?? doc.policy.annual_premium.entries, doc, label, cost?.problem);
    }
    if (key === "terms") return entriesCell(cost?.terms ?? [], doc, label);
    const cell = element("td", "");
    if (cost?.equivalents) {
      cell.append(element("bdi", "price", cost.equivalents[key]));
      for (const rate of cost.rates) {
        for (const source of rate.entry.sources) addReference(cell, doc, source, label + " cost");
      }
    } else if (cost?.problem || !cost) {
      cell.append(element("span", "no-price", "Check the premium"));
    } else {
      cell.append(missing());
    }
    return cell;
  }

  const sections = {
    Costs: {
      help: "The premium is the price of the policy. We show the cost for 1, 3 and 12 months. Your bills may differ.",
      rows: [["premium", "Premium in PDF"], ["terms", "Payment terms in PDF"],
        ["monthly", "Monthly"], ["quarterly", "Quarterly"], ["annual", "Annual"]]
    },
    Deductibles: {
      help: "A deductible is the part of a loss you pay. Check which claims it applies to.",
      rows: [["deductibles", "Deductible", true]]
    },
    Limits: {
      help: "A limit is the most the insurer will pay. Check if it is for one claim or for the whole year.",
      rows: [["total_coverage_limit", "Total limit"], ["individual_coverage_limits", "Limits by coverage", true]]
    },
    Coverage: {
      help: "Check the rules for each type of loss. A dollar limit alone does not mean you have coverage.",
      rows: [["ransomware", "Ransomware"], ["data_breach", "Data breach"],
        ["business_interruption", "Business interruption"], ["social_engineering_fraud", "Social engineering fraud"]]
    },
    "Wait times": {
      help: "A waiting period is how long you must wait before coverage starts.",
      rows: [["waiting_periods", "Waiting period", true]]
    },
    Exclusions: {
      help: "An exclusion is a loss the policy leaves out. Security rules are things you may need to do.",
      rows: [["exclusions", "Policy exclusions"], ["security_conditions", "Security rules"]]
    },
    Claims: {
      help: "Check what you must do to make a claim and how soon you need to act.",
      rows: [["claim_requirements", "Claim steps", true]]
    }
  };

  function addRow(body, docs, key, label, render) {
    const row = element("tr", key in periods ? "calculated" : "");
    row.dataset.key = key;
    row.setAttribute("role", "row");
    const heading = element("th", "");
    heading.id = "compare-row-" + body.rows.length;
    heading.scope = "row";
    heading.setAttribute("role", "rowheader");
    const name = element("span", "row-name", label);
    if (key in periods) name.append(element("span", "context", "Calculated"));
    heading.append(name);
    row.append(heading);
    docs.forEach((doc, index) => {
      const cell = render(doc, index, label + ", policy " + (index + 1) + ", " + doc.filename);
      cell.setAttribute("role", "cell");
      cell.setAttribute("headers", heading.id + " compare-policy-" + index);
      row.append(cell);
    });
    body.append(row);
  }

  function showSection(name, docs) {
    for (const button of topics.children) button.setAttribute("aria-pressed", button.textContent === name);
    help.textContent = sections[name].help;
    table.caption.textContent = name + " by policy";
    const body = table.tBodies[0];
    body.replaceChildren();
    for (const [key, label, byContext] of sections[name].rows) {
      if (name === "Costs") {
        addRow(body, docs, key, label, (doc, i, ref) => priceCell(doc, key, ref));
        continue;
      }
      // Compare only like names. Leave qualifiers such as "per claim" with the amount.
      const groups = new Map();
      docs.forEach((doc, i) => {
        for (const entry of doc.policy[key]?.entries ?? []) {
          const context = byContext ? entry.context.trim() : "";
          const id = context.toLowerCase().replace(/\s+/g, " ");
          if (!groups.has(id)) groups.set(id, {name: context || label, columns: docs.map(() => [])});
          groups.get(id).columns[i].push(entry);
        }
      });
      if (!groups.size) groups.set("", {name: label, columns: docs.map(() => [])});
      for (const group of groups.values()) {
        addRow(body, docs, key, group.name, (doc, i, ref) => {
          const cell = entriesCell(group.columns[i], doc, ref);
          if (name === "Coverage" && group.columns[i].length) {
            const finding = matchScoring.risk(doc, key, matchScoring.evidenceCheck(doc));
            if (finding.state === "covered" || finding.state === "excluded") {
              cell.dataset.state = finding.state === "covered" ? "success" : "error";
            } else if (!cell.querySelector(".review")) cell.prepend(review());
          }
          return cell;
        });
      }
    }
    scroll.scrollTop = 0;
    fitColumns();
  }

  function fitColumns() {
    const count = table.querySelectorAll(".policy-column").length;
    if (!count || !scroll.clientWidth) return;
    // Use whole columns, keeping the first visible policy in view after a
    // rotation. Narrow screens put the row label above both policy values.
    const label = table.querySelector(".corner").getBoundingClientRect().width;
    const available = scroll.clientWidth - label;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const capacity = Math.max(1, Math.floor(available / (rem * (label ? 11.5 : 8))));
    const width = available / Math.min(count, capacity);
    table.style.width = (label + width * count) + "px";
    // At high zoom a pinned heading can cover the whole scroll area.
    const header = table.tHead.offsetHeight;
    table.tHead.classList.toggle("unpin", header > scroll.clientHeight / 2);
    scroll.style.scrollPaddingTop = (getComputedStyle(table.tHead).position === "sticky" ? header + 10 : 10) + "px";
    scroll.scrollLeft = firstVisible * width;
    updateRange();
  }

  function updateRange() {
    const columns = table.querySelectorAll(".policy-column");
    controls.hidden = !columns.length || scroll.scrollWidth <= scroll.clientWidth + 1;
    if (controls.hidden) {
      firstVisible = 0;
      return;
    }
    const width = columns[0].getBoundingClientRect().width;
    const start = Math.round(scroll.scrollLeft / width);
    firstVisible = start;
    const end = Math.min(columns.length, Math.round((scroll.scrollLeft + scroll.clientWidth -
      table.querySelector(".corner").getBoundingClientRect().width) / width));
    const text = (end <= start + 1 ? "Policy " + (start + 1) :
      "Policies " + (start + 1) + "–" + end) + " of " + columns.length;
    if (range.textContent !== text) range.textContent = text;
    previous.disabled = scroll.scrollLeft <= 1;
    next.disabled = scroll.scrollLeft + scroll.clientWidth >= scroll.scrollWidth - 1;
  }

  function move(direction) {
    const width = table.querySelector(".policy-column").getBoundingClientRect().width;
    scroll.scrollLeft = (firstVisible + direction) * width;
    updateRange();
    if (next.disabled && direction > 0) previous.focus({preventScroll:true});
    if (previous.disabled && direction < 0) next.focus({preventScroll:true});
  }
  previous.addEventListener("click", () => move(-1));
  next.addEventListener("click", () => move(1));
  scroll.addEventListener("scroll", updateRange);
  table.addEventListener("focusin", event => {
    const cell = event.target.closest("td, .policy-column");
    if (!cell) return;
    const box = cell.getBoundingClientRect();
    const frame = scroll.getBoundingClientRect();
    const left = frame.left + table.querySelector(".corner").getBoundingClientRect().width;
    if (box.left < left - 1) scroll.scrollLeft += box.left - left;
    if (box.right > frame.right + 1) scroll.scrollLeft += box.right - frame.right;
  });
  new ResizeObserver(fitColumns).observe(scroll);

  return (documents, docs) => {
    table.replaceChildren();
    firstVisible = 0;
    table.style.width = "";
    topics.replaceChildren();
    panel.hidden = !docs.length;
    if (panel.hidden) return;
    title.textContent = docs.length === 1 ? "Policy overview" : "Compare " + docs.length + " policies";
    warning.hidden = documents.length === docs.length;
    warning.textContent = warning.hidden ? "" : "Only files with results are shown. Check the file list below.";
    table.style.setProperty("--count", docs.length);
    table.createCaption().className = "sr-only";
    const head = table.createTHead();
    head.setAttribute("role", "rowgroup");
    const row = head.insertRow();
    row.setAttribute("role", "row");
    const corner = element("th", "corner", "Policy");
    corner.scope = "col";
    row.append(corner);
    docs.forEach((doc, index) => {
      const cell = element("th", "policy-column");
      cell.id = "compare-policy-" + index;
      cell.scope = "col";
      cell.setAttribute("role", "columnheader");
      const file = element("bdi", "", doc.filename);
      file.title = doc.filename;
      cell.append(element("span", "column-number", "Policy " + (index + 1)), file);
      if (doc.status === "partial") cell.append(element("span", "reason", "Some pages could not be read."));
      const open = element("button", "open-policy", "View details");
      open.setAttribute("aria-label", "View details for policy " + (index + 1) + ", " + doc.filename);
      open.addEventListener("click", () => {
        picker.selectedIndex = index;
        showPolicy(doc);
        picker.focus({preventScroll: true});
        document.querySelector("#policy-details").scrollIntoView();
      });
      cell.append(open);
      row.append(cell);
    });
    table.createTBody().setAttribute("role", "rowgroup");
    for (const name of Object.keys(sections)) {
      const button = element("button", "", name);
      button.setAttribute("aria-controls", "compare-table");
      button.addEventListener("click", () => showSection(name, docs));
      topics.append(button);
    }
    scroll.scrollLeft = 0;
    showSection("Costs", docs);
  };
})();
