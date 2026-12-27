"use strict";

const renderRecommendation = (() => {
  const panel = document.querySelector("#recommendation");
  const titles = {
    best: "Best Match for Your Priorities",
    tie: "Top scores are tied",
    zero: "None of these policies met your goals",
    single: "One policy to review",
    incomplete: "We need more details to pick a match",
    pending: "Some files still need a scan"
  };

  function references(line, item, entry, label) {
    for (const source of entry.sources) {
      addReference(line, item.doc, source, label + ", policy " + item.number + ", " + item.doc.filename);
    }
  }

  function facts(item, group, review = false) {
    const box = element("div", "rec-fact");
    const label = group.label || prioritySelection.label(group.key);
    box.append(element("b", "", label));
    if (group.detail) box.append(element("p", "", group.detail));
    let list = box;
    for (const [index, entry] of group.evidence.entries()) {
      if (index === 3 && group.evidence.length > 4) {
        list = element("details", "rec-more");
        list.append(element("summary", "", "More items (" + (group.evidence.length - index) + ")"));
        box.append(list);
      }
      const line = element("div", "rec-quote");
      if (!review) {
        if (entry.context) line.append(element("span", "context", entry.context + " — "));
        line.append(element("bdi", "", entry.value));
      }
      references(line, item, entry, label);
      list.append(line);
    }
    return box;
  }

  function price(item, premium) {
    const box = element("div", "rec-cost");
    box.append(element("h4", "", "Cost of the policy"));
    if (premium.equivalents) {
      const amounts = element("dl", "rec-amounts");
      for (const [key, name] of [["monthly", "Monthly"], ["quarterly", "Quarterly"], ["annual", "Annual"]]) {
        const pair = element("div", "");
        pair.append(element("dt", "", name), element("dd", "", premium.equivalents[key]));
        amounts.append(pair);
      }
      box.append(amounts);
    }
    const note = element("p", "", premium.equivalents
      ? "Calculated from the premium. Your bills may differ. Check fees and when to pay."
      : "We could not confirm the cost. Ask the insurer for the price and payment dates.");
    for (const entry of premium.evidence) references(note, item, entry, "premium");
    box.append(note);
    return box;
  }

  function profile(item, open) {
    const {score, doc, number} = item;
    const info = policyRecommendations.details(item);
    const box = element(open ? "article" : "details", "rec-policy");
    const head = element(open ? "h3" : "summary", "rec-head");
    const name = element("span", "");
    name.append("Policy " + number + " · ", element("bdi", "", doc.filename));
    head.append(name, element("span", "rec-score", score.percent + (score.mode === "relative" ? "% relative" :
      score.mode === "mixed" ? "% combined" : "% match")));
    box.append(head);
    const columns = element("div", "rec-columns");
    const good = element("div", "rec-good");
    good.append(element("h4", "", "Where it fits"));
    for (const row of info.strengths) good.append(facts(item, row));
    if (!info.strengths.length) good.append(element("p", "", "It did not meet any of your goals."));
    const bad = element("div", "rec-gaps");
    bad.append(element("h4", "", "Where it falls short"));
    for (const row of info.gaps) bad.append(facts(item, row));
    if (!info.gaps.length) bad.append(element("p", "", "Other gaps may still apply. Check the policy terms."));
    if (info.exclusions.length) {
      bad.append(element("h4", "", "What it leaves out"));
      for (const group of info.exclusions) bad.append(facts(item, group));
    }
    columns.append(good, bad);
    box.append(columns, price(item, info.premium));

    const terms = element("div", "rec-terms");
    terms.append(element("h4", "", "Limits and rules to check"));
    const grid = element("div", "rec-columns");
    for (const group of info.limits) grid.append(facts(item, group));
    if (grid.children.length) terms.append(grid);
    if (info.unclear.length) {
      terms.append(element("h4", "rec-caution", "Needs review"));
      const review = element("div", "rec-columns");
      for (const group of info.unclear) review.append(facts(item, group, true));
      terms.append(review);
    }
    if (info.missing.length) {
      const names = info.missing.map(key => prioritySelection.label(key) || key);
      terms.append(element("p", "", "We could not find these details — " + names.join(", ") +
        ". You may still have coverage."));
    }
    if (terms.children.length > 1) box.append(terms);
    return box;
  }

  function explainBlock(item) {
    const line = element("div", "rec-block");
    const label = item.number ? "Check policy " + item.number : "Check file";
    const button = element("button", "reference", label);
    button.setAttribute("aria-label", label + ", " + item.doc.filename);
    button.addEventListener("click", () => {
      item.view.open = true;
      item.view.querySelector("summary").focus({preventScroll: true});
      item.view.scrollIntoView({block: "start"});
    });
    const unknown = item.score.rows.filter(row => row.points === null);
    line.append(element("bdi", "", item.doc.filename));
    if (unknown.length) line.append(" — " + unknown.map(row => prioritySelection.label(row.key)).join(", "));
    else if (item.score.changes) line.append(" — Check the policy change.");
    else line.append(" — We could not check the full file.");
    line.append(button);
    panel.append(line);
  }

  return (items, fileCount) => {
    const decision = policyRecommendations.decide(items, fileCount);
    const {state, leaders} = decision;
    panel.replaceChildren();
    panel.hidden = state === "none";
    panel.dataset.state = state;
    if (panel.hidden) return;
    const title = element("h2", "", titles[state]);
    title.id = "recommendation-title";
    const heading = element("div", "field-title");
    heading.append(title);
    if (items.filter(item => item.doc.policy).length > 1) {
      const jump = element("button", "reference", "Go to comparison");
      jump.addEventListener("click", () => {
        const comparison = document.querySelector("#compare-title");
        comparison.focus({preventScroll: true});
        comparison.scrollIntoView({block: "start"});
      });
      heading.append(jump);
    }
    panel.append(heading);
    const note = text => panel.append(element("p", "rec-intro", text));
    if (state === "pending") {
      note("Go back to the scanner and select Analyze Policies to check all files together.");
    } else if (state === "incomplete") {
      note("We need a clear score for every file. Check the choices and pages below. A missing answer does not mean a risk is excluded.");
      for (const item of decision.blocked) explainBlock(item);
    } else if (state === "zero") {
      note("All policies scored 0%. We did not pick a winner. Open each score below to see why.");
    } else {
      if (state === "best") {
        const {points, possible} = leaders[0].score;
        note("This policy scored highest for your choices. It got " + points.toLocaleString("en-US",{maximumFractionDigits:2}) + " of " + possible +
          (possible === 1 ? " point." : " points.") + " The next score was " + decision.next + "%.");
      } else if (state === "tie") {
        note("These policies earned the same top score. We did not pick a winner. Open each one to compare the details.");
      } else {
        note("Add another policy to compare scores. Open this one to see how it fits.");
      }
      for (const item of leaders) panel.append(profile(item, state === "best"));
    }
    const check = element("div", "rec-check");
    check.append(element("h3", "", "Before you buy"),
      element("p", "", "Ask what the policy pays and what it leaves out. Check your cost and the most the insurer will pay. Ask how soon to report a claim and what safety rules you must follow."),
      element("b", "", "Even a high score can leave gaps. Ask the insurer what the policy covers."));
    panel.append(check);
  };
})();
