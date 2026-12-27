"use strict";

// Use the existing decision for placement and the existing score rows for
// individual findings. Do not treat an unknown policy term as an exclusion.
const renderResultsOverview = (() => {
  const grid = document.querySelector("#policy-options");
  const report = document.querySelector("#policy-report");
  const contents = document.querySelector("#report-content");
  const heading = document.querySelector("#report-title");
  const symbols = {
    middle: '<path d="M4 12h16"/>',
    pass: '<circle cx="12" cy="12" r="11"/><path d="m7 12 3.5 3.5L17 9"/>',
    fail: '<circle cx="12" cy="12" r="11"/><path d="m9 9 6 6m-6 0 6-6"/>',
    check: '<path d="M10 3.5a2.3 2.3 0 0 1 4 0l9 16A1.8 1.8 0 0 1 21 22H3a1.8 1.8 0 0 1-2-2.5Z"/><path d="M12 9v5m0 4v.1"/>',
    pdf: '<path d="M4 7V4a2 2 0 0 1 2-2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-1M14 2v6h6"/><path d="M2 16v-5h1.5a1.5 1.5 0 1 1 0 3H2m5.5 2v-5h1a2.5 2.5 0 0 1 0 5Zm7 0v-5H18m-3.5 2.5H17"/>',
    spark: '<use href="#spark"/>'
  };
  function icon(kind) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "result-icon " + kind);
    svg.innerHTML = symbols[kind]; // Only the fixed paths above. All PDF text uses textContent.
    return svg;
  }

  function assess(score) {
    if (!score) return "Choose your priorities to see a score.";
    if (score.percent === null) {
      if (score.changes) return "Check which policy changes apply.";
      if (!score.rows.length) return "We could not read the full PDF.";
      const unknown = score.rows.find(row => row.points === null && row.state !== "unavailable") ||
        score.rows.find(row => row.points === null);
      if (unknown?.state === "goal" || unknown?.state === "unavailable") return unknown.detail;
      if (unknown?.state === "missing") return "Ask your broker for the missing details.";
      if (unknown?.state === "conflict") return "Ask which terms apply.";
      return "Check the unclear details in the report.";
    }
    if (score.mode) {
      const top = score.rows.filter(r => r.state === "first").length;
      if (top) return "Best value for " + top + (top === 1 ? " priority." : " priorities.");
      if (score.rows.every(r => r.state === "equal")) return "The selected values are the same.";
      return "Compare the trade-offs in the report.";
    }
    if (score.rows.every(row => row.points === row.max)) return "Meets all your chosen goals.";
    if (score.rows.every(row => row.points === 0)) return "Meets none of your chosen goals.";
    return "Meets some of your goals.";
  }

  function placement(rank, score, state) {
    if (rank) return [rank.place === 1 ? "pass" : rank.last ? "fail" : "check", rank.label];
    if (!score) return ["neutral", "Unranked"];
    if (score.percent === null) {
      const unresolved = score.rows.filter(row => row.points === null);
      if (!score.changes && unresolved.length && unresolved.every(row => row.state === "unavailable")) {
        return ["neutral", "Comparison on hold"];
      }
      if (!score.changes && unresolved.length && unresolved.every(row => row.state === "goal")) {
        return ["neutral", "Choices needed"];
      }
      return ["check", "Needs Review"];
    }
    if (state === "single") return ["neutral", "Policy Match"];
    if (state === "zero") return ["neutral", "No goals met"];
    return ["neutral", "Unranked"];
  }

  function verifiedEntries(field, verified) {
    return field?.status === "confirmed" && field.entries.every(entry =>
      !entry.review_reason && !entry.amendment_pending && verified(entry)) ? field.entries : [];
  }

  function amounts(doc, verified) {
    const costs = element("dl", "receipt-costs");
    function amount(label, value, basis = "") {
      const group = element("div", "");
      const data = element("dd", "");
      data.append(element("bdi", "", value));
      if (basis) data.append(element("span", "", basis));
      group.append(element("dt", "", label), data);
      costs.append(group);
    }
    const premium = matchScoring.premium(doc, verified);
    if (premium.state === "confirmed") {
      const annual = doc.premium_comparison.rates.some(rate => rate.period === "annual");
      amount("Annual Premium", premium.annual.replace(/\.00$/, ""), annual ? "" : "Calculated");
    } else {
      amount("Annual Premium", {missing:"Not found", conflict:"Conflicting"}[premium.state] || "Needs review");
    }
    const field = doc.policy.deductibles;
    const entries = verifiedEntries(field, verified);
    if (!entries.length) {
      amount("Deductible", field?.entries.length ? "Needs review" : "Not found");
    } else if (entries.length > 1) {
      amount("Deductible", "Varies", "See report");
    } else {
      const {value, context} = entries[0];
      const [, price, basis] = /^(.+?)\s+((?:per|for each|each)\s+.*)$/i.exec(value) || [null, value];
      amount("Deductible", price, [basis, context].filter(Boolean).join(" · "));
    }
    return costs;
  }

  const labels = {
    lower_premiums:"Premium", lower_deductibles:"Deductible", higher_coverage_limits:"Total limit",
    shorter_waiting_periods:"Wait time", claim_requirements:"Claim deadline",
    business_interruption:"Lost income", social_engineering_fraud:"Money scams"
  };
  function finding(row, doc, verified) {
    const name = labels[row.key] || prioritySelection.label(row.key);
    if (row.points === null) {
      const issue = {conflict:"has conflicting details", missing:"not found"};
      if (row.state === "goal") return ["check", row.key === "cyber_risks" ? "Choose the risks to check" : "Check your choice for " + name.toLowerCase()];
      if (row.state === "unavailable") return ["check", name + " cannot be compared"];
      if (row.state === "review" && row.key === "social_engineering_fraud" &&
          row.evidence.some(e => /\b(?:verify|verification)\b[^.]*\bpayments?\b/i.test(e.value))) {
        return ["check", name + " — check how to verify payments"];
      }
      if (row.state === "review" && row.key === "claim_requirements") return ["check", "Claim deadline is unclear"];
      return ["check", name + " " + (issue[row.state] || "needs review")];
    }
    if (row.divisor) {
      const phrases = {
        lower_premiums:["Lowest premium", "Highest premium"],
        lower_deductibles:["Lowest deductible", "Highest deductible"],
        higher_coverage_limits:["Highest total limit", "Lowest total limit"],
        shorter_waiting_periods:["Shortest wait", "Longest wait"],
        claim_requirements:["Longest notice limit", "Shortest notice limit"]
      };
      const label = row.state === "first" ? phrases[row.key][0] : row.state === "last" ? phrases[row.key][1] :
        name + (row.state === "equal" ? " is the same" : " is in between");
      const term = row.key === "lower_premiums" || row.key === "lower_deductibles" && row.evidence.length === 1
        ? "" : " · " + row.text;
      const prompt = row.key === "claim_requirements" && row.evidence.some(e=>e.deadlines.length > 1) ? ". Report promptly." : "";
      return [row.state === "first" ? "pass" : row.state === "last" ? "fail" : "middle", label + term + prompt, true];
    }
    if (row.state === "excluded") return ["fail", name + (row.key === "social_engineering_fraud" ? " are excluded" : " is excluded")];
    if (row.state === "covered") {
      const cap = row.evidence.length === 1 && matchScoring.proseCap(doc, row.key, row.evidence[0], verified);
      if (cap) return ["pass", name + " up to " + cap];
      const quoted = row.evidence.length === 1 && /^covered (up to .+)$/i.exec(row.evidence[0].value);
      return ["pass", name + (quoted ? " " + quoted[1] : row.key === "social_engineering_fraud" ? " are covered" : " is covered")];
    }
    const met = row.state === "met";
    const value = row.evidence.length === 1 ? row.evidence[0].value : "";
    if (row.key === "claim_requirements" && row.evidence.some(e => e.deadlines.length > 1)) {
      const instruction = /during the policy period/i.test(value) ? "Report promptly during the policy term" : "Report promptly";
      return [met ? "pass" : "fail", (met ? "Notice limit met. " : "Notice limit too short. ") + instruction + "."];
    }
    const phrases = {
      lower_premiums: ["Within your budget", "Over your budget"],
      lower_deductibles: ["Deductible within your limit", "Deductible above your limit"],
      higher_coverage_limits: ["Limit meets goal", "Total limit too low"],
      shorter_waiting_periods: ["Wait within your limit", "Wait too long"],
      claim_requirements: ["Notice limit meets goal", "Notice limit too short"]
    };
    const term = ["higher_coverage_limits", "shorter_waiting_periods"].includes(row.key) ? value : "";
    const detail = term ? " · " + term : "";
    return [met ? "pass" : "fail", phrases[row.key][met ? 0 : 1] + detail];
  }

  function findings(doc, score, verified) {
    const list = element("ul", "receipt-findings");
    list.setAttribute("aria-label", "Your priorities");
    function line(kind, text, relative = false) {
      const li = element("li", "");
      const label = {pass:"Meets your goal. ", fail:"Misses your goal. ", check:"Check this. "}[kind];
      const words = element("span", "", text);
      if (!relative) words.prepend(element("span", "sr-only", label));
      li.append(icon(kind), words);
      list.append(li);
    }
    if (matchScoring.pendingChanges(doc).length) {
      line("check", "A change may affect these terms.");
    } else if (doc.status !== "ok") {
      line("check", "Some pages could not be read.");
    } else if (score) {
      // Keep uncertain terms and missed goals visible when there are more than five.
      const rows = [...score.rows];
      if (rows.length > 5) {
        const order = row => row.state === "unavailable" ? 4 : row.points === null ? 0 : row.points === 0 ? 1 :
          row.state === "first" ? 1 :
          row.key === "claim_requirements" && row.evidence.some(e => e.deadlines.length > 1) ? 1 :
          matchScoring.riskKeys.includes(row.key) ? 2 : 3;
        rows.sort((a, b) => order(a) - order(b));
      }
      for (const row of rows.slice(0, 5)) line(...finding(row, doc, verified));
    }
    return list;
  }

  function dial(score) {
    const ring = element("div", "match-ring");
    const percent = score?.percent;
    if (!Number.isInteger(percent)) {
      ring.classList.add("unscored");
      ring.append(element("span", "", "No score"));
      return ring;
    }
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 100 100");
    svg.setAttribute("aria-hidden", "true");
    for (const part of [100, percent]) {
      const circle = document.createElementNS(svg.namespaceURI, "circle");
      for (const [key,value] of Object.entries({cx:50, cy:50, r:45, pathLength:100, "stroke-dasharray":part + " 100"})) {
        circle.setAttribute(key, value);
      }
      svg.append(circle);
    }
    ring.append(svg, element("b", "", percent + "%"), element("span", "", score.mode === "relative" ? "relative" :
      score.mode === "mixed" ? "mixed" : "match"));
    return ring;
  }

  function renderCard(item, name, goals, state) {
    const {doc, score, rank} = item;
    const verified = matchScoring.evidenceCheck(doc);
    const note = assess(score);
    const [kind, label] = placement(rank, score, state);
    const card = element("article", "receipt " + kind);
    const title = element("h2", "");
    title.id = "receipt-" + grid.children.length;
    title.append(icon("pdf"), element("bdi", "", name));
    card.setAttribute("aria-labelledby", title.id);
    const badge = element("span", "fit-badge", label);
    if (rank) badge.dataset.place = rank.place;
    else if (kind === "check") badge.prepend(icon("check"));
    const button = element("button", "primary expand-report", "Expand AI Report");
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-label", "Expand AI Report for " + name + ", " + doc.filename);
    button.prepend(icon("spark"));
    button.addEventListener("click", () => openReport(item, name, note, goals, button));
    const bottom = element("div", "receipt-bottom");
    bottom.append(dial(score), element("p", "", note), button);
    card.append(title, badge, amounts(doc, verified), findings(doc, score, verified), bottom);
    grid.append(card);
  }

  function openReport(item, name, note, goals, button) {
    const {doc, score} = item;
    heading.textContent = name;
    const filename = element("p", "", doc.filename);
    filename.id = "report-file";
    filename.dir = "auto";
    const points = policyBrief.build(doc, score, goals);
    const brief = policyBrief.compose(points);
    const summary = element("section", "report-summary panel");
    const review = element("section", "panel report-review");
    const fields = element("div", "report-fields");
    const percent = Number.isInteger(score?.percent) ? score.percent + (score.mode === "relative" ? "% relative score. " :
      score.mode === "mixed" ? "% combined score. " : "% goal match. ") : "";
    summary.append(element("h3", "", "How it fits"), element("p", "", percent + note));
    const notices = doc.policy.claim_requirements.entries.filter(entry =>
      entry.context === "Notice" && entry.deadlines.length > 1 && matchScoring.evidenceCheck(doc)(entry));
    for (const entry of notices) {
      const line = element("p", "reason", entry.value);
      for (const source of entry.sources) addReference(line, doc, source, "claim reporting, " + doc.filename);
      summary.append(line);
    }
    if (!doc.ai_review) summary.append(element("p", "", "AI was off. This report uses the text in your PDF."));
    function lines(section, entries) {
      const list = element("ul", "");
      for (const point of entries) {
        const separator = /[.!?]$/.test(point.text) ? " " : ". ";
        const text = [point.text, point.note].filter(Boolean).join(separator);
        const li = element("li", "", text);
        // Link each full page once in the summary. The detailed fields
        // below retain the separate highlights for every quoted passage.
        const pages = new Set();
        for (const source of policyBrief.sources(point)) {
          if (pages.has(source.page_number)) continue;
          pages.add(source.page_number);
          addReference(li, doc, source, text + ", " + doc.filename);
        }
        list.append(li);
      }
      section.append(list);
    }
    lines(summary, brief.highlights);
    showReview(doc, review);
    renderPolicyCards(doc, fields);
    const full = element("div", "full-analysis");
    full.id = "full-analysis";
    full.append(filename, summary, review,
      element("p", "report-hint", "A match does not guarantee coverage. Select a page to check the words in your PDF."), fields);
    contents.replaceChildren(executiveReport(item, points, brief.questions, full), full);
    button.focus({preventScroll:true});
    report.showModal();
    report.scrollTop = 0;
    heading.focus({preventScroll:true});
  }
  report.querySelectorAll("button").forEach(button => button.addEventListener("click", () => report.close()));
  report.addEventListener("close", () => {
    if (!report.open) {
      contents.replaceChildren();
      document.querySelector("#report-match").replaceChildren();
      heading.textContent = "";
    }
  });
  document.querySelector(".edit-goals").addEventListener("click", () => {
    // A reader who skipped the step should land on the actual choices.
    if (document.querySelector("#priority-options").hidden) document.querySelector("#priority-action").click();
  });
  document.querySelector("#see-comparison").addEventListener("click", () => {
    const title = document.querySelector("#compare-title");
    title.focus({preventScroll:true});
    title.scrollIntoView({block:"start"});
  });

  return (items, goals, fileCount, missing) => {
    if (report.open) report.close();
    // Rank the full upload set before filtering unreadable files. Sort a copy
    // so page links, policy numbers, the picker and the table stay in sync.
    const ranks = policyRecommendations.ranks(items, fileCount);
    const available = items.map((item, i) => ({...item, rank:ranks[i]})).filter(item => item.doc.policy);
    if (ranks.length) available.sort((a, b) => a.rank.place - b.rank.place);
    const count = available.length;
    const countLabel = document.querySelector("#results-count");
    const edit = document.querySelector(".edit-goals");
    grid.replaceChildren();
    grid.hidden = countLabel.hidden = edit.hidden = document.querySelector("#results-subtitle").hidden =
      document.querySelector(".results-foot").hidden = !count;
    countLabel.textContent = count ? count + (count === 1 ? " policy analyzed" : " policies analyzed") : "";
    if (!count) return;
    const selected = !!available[0].score;
    edit.querySelector("span").textContent = !selected ? "Set priorities" : missing.length ? "Finish goals" : "Edit choices";
    const subtitle = document.querySelector("#results-subtitle");
    const mode = available[0].score?.mode;
    if (!selected) {
      subtitle.textContent = "Set your priorities to see how each policy fits.";
    } else if (missing.length) {
      const names = missing.map(key => prioritySelection.label(key)).join(", ");
      subtitle.textContent = fileCount === 1 && mode ? "Add another policy to compare, or set your own goals." :
        "Check your choices for " + names + ".";
    } else if (mode) {
      subtitle.textContent = mode === "mixed" ? "Combined scores use your goals and compare the choices you left blank." :
        "Relative scores compare only these policies on what matters to you.";
    } else {
      subtitle.textContent = "Goal match scores show how well each policy meets your choices.";
    }
    const state = document.querySelector("#recommendation").dataset.state;
    if (state === "incomplete" && !missing.length) {
      const unclear = new Set(available.flatMap(({score}) => score.rows
        .filter(row => row.points === null && row.state !== "unavailable")
        .map(row => prioritySelection.label(row.key))));
      if (unclear.size) subtitle.textContent = "Ranking on hold. Check " + [...unclear].join(", ") + " in the flagged policies.";
      else if (available.some(({score})=>score.changes)) subtitle.textContent = "Ranking on hold. Check which policy changes apply.";
    }
    const note = {incomplete:"Check the missing or unclear details before ranking policies.",
      pending:"Scan all files before comparing scores.", tie:"The highest scores are tied.",
      zero:"None of these policies met your goals."}[state];
    const relative = ranks.some(rank => rank.last) ? " Red marks the lowest match here. The policy may still be a good fit." : "";
    document.querySelector("#fit-note").textContent = (!selected || missing.length
      ? "After you edit your choices, select “See results without a new scan”."
      : note || "Even a 100% match can leave gaps.") + relative;
    const cleanName = name => name.replace(/\.pdf$/i, "").replace(/_+/g," ").trim();
    const names = available.map(({doc}) => {
      const providers = verifiedEntries(doc.policy.insurance_provider, matchScoring.evidenceCheck(doc));
      return cleanName(providers.length === 1 ? providers[0].value : doc.filename);
    });
    available.forEach((item, index) => {
      const name = names[index];
      const unique = name && names.indexOf(name) === names.lastIndexOf(name);
      const file = cleanName(item.doc.filename);
      const sameFile = available.filter(i => cleanName(i.doc.filename) === file).length > 1;
      const fallback = sameFile || !file ? "Policy " + (item.number ?? index + 1) + (file ? " · " + file : "") : file;
      renderCard(item, unique ? name : fallback, goals, state);
    });
  };
})();
