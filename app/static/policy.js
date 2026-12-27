"use strict";

const groups = [
  ["Policy basics", "document", {
    insurance_provider: "Insurance provider", policy_number: "Policy number",
    start_date: "Start date", expiration_date: "Expiration date", policy_changes: "Policy changes"
  }],
  ["Cost and limits", "chart", {
    annual_premium: "Annual premium", total_coverage_limit: "Total coverage limit",
    deductibles: "Deductibles", waiting_periods: "Waiting periods"
  }],
  ["Cyber coverage", "scan", {
    ransomware: "Ransomware", data_breach: "Data breach",
    business_interruption: "Business interruption", social_engineering_fraud: "Social engineering fraud"
  }],
  ["Limits by coverage", "chart", {individual_coverage_limits: "Individual coverage limits"}],
  ["Exclusions", "document", {exclusions: "Policy exclusions", security_conditions: "Security conditions"}],
  ["Claims", "document", {claim_requirements: "Claim requirements"}]
];

const picker = document.querySelector("#policy-picker");
const cards = document.querySelector("#policy-cards");
const sourceDialog = document.querySelector("#source");

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function showSource(doc, source) {
  const page = doc.pages.find(p => p.page_number === source.page_number);
  sourceDialog.querySelector("h2").textContent = "PDF page " + source.page_number;
  sourceDialog.querySelector("p").textContent = doc.filename;
  const viewer = sourceDialog.querySelector(".page-text");
  // Python counts Unicode characters. JavaScript string offsets count UTF-16 units.
  const start = Array.from(page.text).slice(0, source.offset).join("").length;
  viewer.replaceChildren();
  if (!page.text.startsWith(source.quote, start)) {
    viewer.textContent = page.text;
  } else {
    const before = page.text.slice(0, start);
    const header = source.heading ? before.lastIndexOf(source.heading) : -1;
    if (header !== -1) {
      viewer.append(before.slice(0, header), element("mark", "", source.heading),
        before.slice(header + source.heading.length));
    } else {
      viewer.append(before);
    }
    const quote = element("mark", "quote", source.quote);
    quote.id = "source-quote";
    viewer.append(quote, page.text.slice(start + source.quote.length));
  }
  const highlight = viewer.querySelector(".quote");
  sourceDialog.setAttribute("aria-describedby", highlight ? "source-file source-quote" : "source-file");
  sourceDialog.showModal();
  // Only scroll the PDF text. Moving the dialog can hide the focused Close
  // button when the filename wraps or the reader has zoomed in.
  sourceDialog.scrollTop = 0;
  viewer.scrollTop = 0;
  if (highlight) {
    const rect = highlight.getBoundingClientRect();
    const space = Math.max(0, (viewer.clientHeight - rect.height) / 2);
    viewer.scrollTop = rect.top - viewer.getBoundingClientRect().top - space;
  }
}

sourceDialog.addEventListener("close", () => {
  // The previous close event can arrive after the next page has opened.
  if (sourceDialog.open) return;
  sourceDialog.setAttribute("aria-describedby", "source-file");
  sourceDialog.querySelector(".page-text").replaceChildren();
  sourceDialog.querySelector("p").textContent = "";
});

function addReference(parent, doc, source, label) {
  const button = element("button", "reference", "Page " + source.page_number);
  button.setAttribute("aria-haspopup", "dialog");
  button.setAttribute("aria-label", "Page " + source.page_number + ", source for " + label);
  button.addEventListener("click", () => {
    button.focus({preventScroll: true});
    showSource(doc, source);
  });
  parent.append(button);
}

function showReview(doc, panel = document.querySelector("#review-results")) {
  const review = doc?.ai_review;
  panel.replaceChildren();
  panel.hidden = !review;
  if (!review) return;
  panel.append(element("h3", "", "Local AI review"));
  if (review.status === "unavailable" || review.status === "skipped") {
    panel.append(element("p", "", "AI review was not available. You can still check the policy details below."));
    return;
  }
  if (review.status === "partial") {
    panel.append(element("p", "reason", "AI could only check part of this file. Check the full PDF."));
  }
  const count = Object.values(doc.policy).flatMap(field => field.entries).filter(e => e.ai_assisted).length;
  if (count) {
    panel.append(element("p", "", "AI helped find " + count + (count === 1 ? " more detail." : " more details.") +
      " Look for “Found with AI” below."));
  }
  panel.append(element("p", "", review.highlights.length
    ? "AI picked these lines from your PDF. Open each page to check the full text."
    : "AI did not flag any lines. It may have missed details. Check the PDF."));
  for (const passage of review.highlights) {
    const item = element("div", "finding");
    item.append(element("bdi", "", passage.sources.map(source => source.quote).join(" ")));
    for (const source of passage.sources) addReference(item, doc, source, "AI review, " + doc.filename);
    panel.append(item);
  }
}

function renderField(doc, key, label) {
  const field = doc.policy[key];
  const section = element("section", "policy-field");
  section.dataset.field = key;
  const top = element("div", "field-title");
  const status = {confirmed: "Confirmed", missing: "Not found", review: "Needs review"};
  const badge = element("span", "badge " + field.status, status[field.status]);
  // A confirmed finding can be a confirmed exclusion. Never mark it as a benefit.
  if (field.status === "confirmed" && matchScoring.riskKeys.includes(key)) {
    const result = matchScoring.risk(doc, key, matchScoring.evidenceCheck(doc));
    if (result.state === "excluded") {
      badge.className = "badge excluded";
      badge.textContent = "Not covered";
    } else if (result.state === "covered") {
      badge.textContent = "Covered";
    } else {
      badge.className = "badge confirmed terms";
      badge.textContent = "Check terms";
    }
  } else if (key === "exclusions" && field.status === "confirmed") {
    badge.className = "badge excluded";
    badge.textContent = "Excluded";
  }
  top.append(element("h4", "", label), badge);
  section.append(top);
  let previousContext = "";
  for (const entry of field.entries) {
    const value = element("div", "finding");
    if (entry.ai_assisted) value.append(element("div", "context", "Found with AI"));
    if (entry.context && previousContext !== entry.context) {
      value.append(element("div", "context", entry.context));
    }
    previousContext = entry.context;
    if (entry.deadlines.length) {
      value.append(element("div", "context", "When to act — " + entry.deadlines.join(", ")));
    }
    if (entry.replaces) value.append(element("div", "context", "Replaces " + entry.replaces));
    value.append(element("bdi", "", entry.value));
    for (const source of entry.sources) addReference(value, doc, source, label + ", " + doc.filename);
    if (entry.review_reason) value.append(element("div", "reason", entry.review_reason));
    section.append(value);
  }
  return section;
}

function showPolicy(doc) {
  showReview(doc);
  document.querySelector("#partial-note").hidden = doc.status !== "partial";
  renderPolicyCards(doc, cards);
}

function renderPolicyCards(doc, target) {
  target.replaceChildren();
  for (const [title, icon, fields] of groups) {
    const card = element("article", "panel policy-card");
    const withConditions = fields.security_conditions && doc.policy.security_conditions;
    const heading = element("h3", "", withConditions ? "Exclusions and conditions" : title);
    const symbol = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const use = document.createElementNS(symbol.namespaceURI, "use");
    use.setAttribute("href", "#" + icon);
    symbol.setAttribute("aria-hidden", "true");
    symbol.append(use);
    heading.prepend(symbol);
    card.append(heading);
    for (const [key, label] of Object.entries(fields)) {
      if (doc.policy[key]) card.append(renderField(doc, key, label));
    }
    target.append(card);
  }
}

function renderPolicies(documents) {
  const available = documents.filter(doc => doc?.policy);
  picker.replaceChildren();
  cards.replaceChildren();
  picker.onchange = null;
  renderComparison(documents, available);
  document.querySelector("#policy-details").hidden = !available.length;
  if (!available.length) {
    showReview(null);
    return;
  }

  available.forEach((doc, index) => {
    const prefix = available.length > 1 ? (index + 1) + ". " : "";
    picker.add(new Option(prefix + doc.filename, index));
  });
  picker.onchange = () => {
    const doc = available[picker.selectedIndex];
    showPolicy(doc);
    document.querySelector("#announcer").textContent = "Showing details for " + doc.filename;
  };
  showPolicy(available[0]);
}
