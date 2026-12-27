"use strict";

// The report reads the same item as its card. It never rescans, reranks or
// asks the model for a number. The original findings stay in the full view.
function executiveReport({doc, score, rank}, points, questions, full) {
  const summary = element("div", "executive");
  const match = document.querySelector("#report-match");
  const verified = matchScoring.evidenceCheck(doc);
  const incomplete = doc.status !== "ok" || doc.pages.some(page => page.status !== "ok") ||
    (doc.page_count && doc.page_count !== doc.pages.length);
  const changes = matchScoring.pendingChanges(doc);
  const hold = incomplete || changes.length > 0;
  const mode = score?.mode;
  const scoreText = mode === "relative" ? "Relative Match" : mode === "mixed" ? "Combined Match" : "Goal Match";
  match.replaceChildren();
  if (Number.isInteger(score?.percent)) {
    const value = element("span", "executive-score");
    value.append(element("b", "", score.percent + "%"), " " + scoreText);
    match.append(value);
    if (rank) match.append(element("span", "executive-rank", rank.label));
  } else {
    match.append(element("span", "executive-rank", score ? "No score · Needs review" : "No priorities selected"));
  }

  // One link per source page here. The full report retains each separate quote.
  function cite(target, entries, label) {
    const pages = new Set();
    for (const source of policyBrief.sources({evidence:entries.filter(verified)})) {
      if (pages.has(source.page_number)) continue;
      pages.add(source.page_number);
      addReference(target, doc, source, label + ", " + doc.filename);
      target.lastElementChild.textContent = "p. " + source.page_number;
    }
  }

  function field(key, filter = () => true) {
    const group = doc.policy[key];
    const entries = (group?.entries ?? []).filter(filter);
    const valid = entries.filter(verified);
    if (hold || valid.length !== entries.length) return {status:"Needs review", entries:valid};
    if (!entries.length) return {status:group?.status === "review" ? "Needs review" : "Not found", entries};
    if (group.status !== "confirmed" || entries.some(e => e.review_reason || e.amendment_pending)) {
      const conflict = entries.some(e => /different values|do not match|which deadline|which one applies/i.test(e.review_reason));
      return {status:conflict ? "Conflicting details" : "Needs review", entries};
    }
    return {entries};
  }

  if (hold) {
    const warning = element("p", "exec-warning", incomplete ? "Some pages could not be read. Check the full PDF." :
      "A policy change needs review. Check which terms apply.");
    cite(warning, changes, "policy changes");
    summary.append(warning);
  }

  const costs = element("dl", "exec-costs");
  function measure(key, label, value, entries, basis = "", uncertain = false) {
    const group = element("div", "");
    group.dataset.metric = key;
    const title = element("dt", "", label);
    const data = element("dd", uncertain ? "uncertain" : "");
    data.append(element("bdi", "", value));
    const source = element("span", "exec-source", basis);
    cite(source, entries, label);
    if (source.childNodes.length) data.append(source);
    group.append(title, data);
    costs.append(group);
  }

  const price = matchScoring.premium(doc, verified);
  const priceOK = !hold && price.state === "confirmed";
  const priceIssue = hold ? "Needs review" : {missing:"Not found", conflict:"Conflicting details"}[price.state] || "Needs review";
  const monthly = priceOK && price.equivalents?.monthly;
  const annual = priceOK && doc.premium_comparison.rates.some(rate => rate.period === "annual");
  measure("monthly", "Monthly equivalent", monthly ? monthly.replace(/\.00$/, "") : priceIssue, price.evidence, "", !monthly);
  measure("annual", priceOK && !annual ? "Annual equivalent" : "Annual premium",
    priceOK ? price.annual.replace(/\.00$/, "") : priceIssue, price.evidence, "", !priceOK);

  const cost = field("deductibles");
  const single = !cost.status && cost.entries.length === 1 && cost.entries[0];
  const parts = single && /^(.+?)\s+((?:per|for each|each)\s+.*)$/i.exec(single.value);
  const basis = single ? [parts?.[2], single.context?.replace(/^per[- ]/i, "per ")].filter(Boolean).join(" · ") : "";
  const deductible = parts?.[1] || single?.value;
  measure("deductible", "Deductible", cost.status || deductible || "Varies", cost.entries, basis, !!cost.status);
  const limit = field("total_coverage_limit");
  const limits = [...new Set(limit.entries.map(e => e.value))];
  measure("limit", "Total coverage limit", limit.status || (limits.length === 1 ? limits[0] : "Needs review"),
    limit.entries, "", !!limit.status || limits.length !== 1);
  const money = element("section", "exec-money");
  money.setAttribute("aria-label", "Key information");
  money.append(costs);
  if (monthly) money.append(element("p", "", "Monthly cost is calculated from the yearly cost. Ask if you can pay monthly."));
  summary.append(money);

  const notice = field("claim_requirements", e => e.context === "Notice");
  const claim = element("section", "exec-claim");
  const terms = element("p", "", notice.status || notice.entries.map(e=>e.value).join(" "));
  cite(terms, notice.entries, "claims reporting");
  claim.append(element("h3", "", "Reporting a claim"), terms);
  summary.append(claim);

  const flags = element("div", "exec-flags");
  function column(title, style) {
    const group = element("section", style);
    const list = element("ul", "");
    group.append(element("h3", "", title), list);
    flags.append(group);
    return list;
  }
  const good = column("Coverage benefits", "exec-benefits");
  const check = column("Costs and conditions", "exec-conditions");
  function flag(kind, text, entries) {
    const li = element("li", "exec-" + kind);
    const symbol = element("span", "flag-icon", {covered:"✓", excluded:"×", caution:"!", unknown:"?"}[kind]);
    symbol.setAttribute("aria-hidden", "true");
    const words = element("span", "", text);
    cite(words, entries, text);
    li.append(symbol, words);
    (kind === "covered" ? good : check).append(li);
  }
  if (single) {
    const text = [deductible, "deductible", basis].filter(Boolean).join(" ");
    flag("caution", text, cost.entries);
  } else if (!cost.status) flag("caution", "Deductibles vary. Check which one applies.", cost.entries);
  const wait = field("waiting_periods");
  if (wait.status) {
    if (!hold) flag("unknown", "Waiting period · " + wait.status, wait.entries);
  } else if (wait.entries.length === 1) {
    const entry = wait.entries[0];
    flag("caution", (entry.context ? entry.context + " wait" : "Waiting period") + " · " + entry.value, wait.entries);
  } else flag("caution", "Waits vary by coverage. Check each time.", wait.entries);

  const names = {ransomware:"Ransomware", data_breach:"Data breach",
    business_interruption:"Business interruption", social_engineering_fraud:"Social engineering fraud"};
  if (!hold) for (const key of matchScoring.riskKeys) {
    const result = matchScoring.risk(doc, key, verified);
    const name = names[key];
    const evidence = result.evidence;
    const entry = evidence.length === 1 && evidence[0];
    if (result.state === "covered") {
      const cap = entry && (matchScoring.proseCap(doc, key, entry, verified) ||
        /^covered up to (.+)$/i.exec(entry.value)?.[1]);
      flag("covered", name + (cap ? " up to " + cap : " · Covered"), evidence);
    } else if (result.state === "excluded") {
      flag("excluded", name + " · Excluded", evidence);
    } else {
      // A quoted condition is a warning, never evidence of unconditional cover.
      const condition = result.state === "review" && entry && verified(entry) &&
        !/\b(?:not|no|excluded|optional)\b/i.test(entry.value) &&
        /\bcovered\b.*?\b(subject to .+|only if .+|provided that .+)$/i.exec(entry.value);
      if (condition) {
        flag("caution", name + " · Conditional, " + condition[1], evidence);
      } else {
        const state = {missing:"Not found", conflict:"Conflicting details"}[result.state] || "Needs review";
        flag("unknown", name + " · " + state, evidence);
      }
    }
  }
  if (!good.children.length) good.parentElement.hidden = true;
  if (!check.children.length) check.parentElement.hidden = true;
  if (good.children.length || check.children.length) summary.append(flags);

  function toggle(id, panel, closed, opened, style) {
    const button = element("button", style, closed);
    button.type = "button";
    panel.id = id;
    panel.hidden = true;
    button.setAttribute("aria-controls", id);
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", () => {
      panel.hidden = !panel.hidden;
      button.setAttribute("aria-expanded", String(!panel.hidden));
      button.textContent = panel.hidden ? closed : opened;
      if (panel === full && !panel.hidden) button.scrollIntoView({block:"start"});
    });
    return button;
  }

  const broker = element("section", "report-questions");
  broker.append(element("h3", "", "Questions for your broker"));
  // Preserve every original question. Bring selected gaps, uncertainties
  // and selected terms forward before less relevant background questions.
  const priority = p => {
    if (p.goal && ["missing","review","gap","exclusion"].includes(p.kind)) return 0;
    if (p.kind === "review" || p.kind === "exclusion" && p.text.includes("is not covered")) return 1;
    return p.goal ? 2 : 3;
  };
  const ordered = [...new Set([...questions, ...points.filter(p=>p.goal)])].sort((a,b)=>priority(a)-priority(b));
  const followUps = [];
  function ask(entries, start) {
    const list = element("ol", "");
    list.start = start;
    for (const point of entries) {
      const [first, rest] = start === 1 ? point.question.split(/(?<=\?) (.+)/) : [point.question];
      const li = element("li", "", first);
      if (rest) {
        const followUp = element("span", "", " " + rest);
        followUp.hidden = true;
        followUps.push(followUp);
        li.append(followUp);
      }
      cite(li, point.evidence, point.question);
      list.append(li);
    }
    return list;
  }
  broker.append(ask(ordered.slice(0,3), 1));
  if (ordered.length > 3 || followUps.length) {
    const more = ask(ordered.slice(3), 4);
    const show = toggle("more-questions", more, "More questions", "Fewer questions", "more-questions");
    show.addEventListener("click", () => {
      for (const line of followUps) line.hidden = more.hidden;
    });
    broker.append(show, more);
  }
  const message = (mode === "relative" ? "Relative scores compare only these policies. " :
    mode === "mixed" ? "This score combines your goals with a comparison of these policies. " : "") +
    "A score cannot guarantee coverage or enough protection.";
  summary.append(broker, element("p", "exec-note", message),
    toggle("full-analysis", full, "View Full Policy Analysis", "Hide Full Policy Analysis", "full-toggle"));
  return summary;
}
