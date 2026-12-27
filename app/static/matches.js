"use strict";

const renderMatches = (() => {
  const panel = document.querySelector("#matches");
  const cards = document.querySelector("#match-cards");
  const method = document.querySelector("#match-method");
  const states = {
    met: "Meets goal", miss: "Misses goal", covered: "Confirmed coverage",
    excluded: "Excluded", missing: "Not found", conflict: "Conflicting details",
    review: "Needs review", goal: "Choice needed", unavailable: "No comparison",
    first: "Best value", last: "Least favorable value", between: "In between", equal: "Same in all policies"
  };
  const displayPoints = value => value.toLocaleString("en-US", {maximumFractionDigits: 2});

  function explanation(doc, row) {
    const section = element("section", "match-row");
    section.dataset.choice = row.key;
    const title = prioritySelection.label(row.key);
    const heading = element("div", "field-title");
    const points = row.points === null ? "" : " · " + displayPoints(row.points) + " of " + row.max +
      (row.max === 1 ? " point" : " points");
    heading.append(element("h3", "", title), element("span", "match-state " + row.state, states[row.state] + points));
    section.append(heading, element("p", "", row.detail));
    const terms = new Map();
    if (matchScoring.riskKeys.includes(row.key) && row.points === null) {
      for (const [field, label] of [["individual_coverage_limits", "Limit"], ["total_coverage_limit", "Total limit"],
        ["deductibles", "Deductible"], ["waiting_periods", "Wait"]]) {
        for (const entry of doc.policy[field].entries) terms.set(entry, label);
      }
    }
    for (const entry of row.evidence) {
      const line = element("div", "match-evidence");
      const context = [entry.context, terms.get(entry)].filter(Boolean).join(" · ");
      if (context) line.append(element("span", "context", context + " — "));
      line.append(element("bdi", "", entry.value));
      if (entry.replaces) line.append(element("span", "context", "Replaces " + entry.replaces));
      for (const source of entry.sources) addReference(line, doc, source, title + ", " + doc.filename);
      section.append(line);
    }
    return section;
  }

  function card(doc, score) {
    const details = element("details", "panel match-card");
    const summary = element("summary", "");
    const file = element("span", "match-file");
    const value = score.percent === null ? "Insufficient information" : score.percent + "% " +
      (score.mode === "relative" ? "relative" : score.mode === "mixed" ? "combined" : "match");
    const toggle = element("span", "match-toggle", score.percent === null ? "See why" : "Check the score");
    file.append(element("bdi", "", doc.filename), toggle);
    summary.append(file, element("span", "match-value", value));
    details.append(summary);
    if (score.percent === null) {
      const reason = element("p", "reason", score.reason);
      for (const change of score.changes ?? []) {
        for (const source of change.sources) addReference(reason, doc, source, "policy change, " + doc.filename);
      }
      details.append(reason);
    } else {
      const formula = displayPoints(score.points) + " ÷ " + score.possible + " × 100 = " + score.percent + "%";
      details.append(element("p", "match-math", formula + (100 * score.points % score.possible ? " (rounded)" : "")));
    }
    for (const row of score.rows) details.append(explanation(doc, row));
    return details;
  }

  return (documents, fileCount) => {
    const choices = prioritySelection.read();
    cards.replaceChildren();
    method.textContent = "";
    panel.hidden = !documents.length || !choices.priorities.length;
    const goals = prioritySelection.targets();
    const count = choices.cyber_risks.length;
    const missing = choices.priorities.filter(key => key === "cyber_risks" ? !count :
      goals[key] ? !matchScoring.goal(key, goals[key]) : fileCount < 2);
    const help = document.querySelector("#choices-help");
    help.textContent = missing.length
      ? "Use Edit choices to check " + missing.map(prioritySelection.label).join(", ") + "."
      : "Change your choices or goals to update your match.";
    if (panel.hidden) {
      renderRecommendation([], fileCount);
      renderResultsOverview(documents.map(doc => ({doc, score: null})), goals, fileCount, missing);
      return;
    }
    const scores = matchScoring.compare(documents, choices, goals, fileCount);
    const mode = scores[0].mode;
    const methodNote = mode ?
      "For each blank goal, the best value gets full points and the other end gets zero. Halfway earns half the points. " +
      "Equal values get equal points. " +
      (mode === "mixed" ? "For goals you set, you get all points if met and zero if missed. " : "") : "";
    method.textContent = methodNote + (count > 1
      ? "Each choice is worth " + count + " points. Each risk is worth 1 of those points."
      : "Each choice is worth 1 point.") +
      " We divide your points by the total, then multiply by 100." +
      (mode ? " We use exact values. The points shown here are rounded." : "");
    // Keep every file in the decision, but number only the policies that
    // have a comparison column and a place in the policy picker.
    let policyNumber = 0;
    const items = documents.map((doc, i) => {
      const score = scores[i];
      const view = card(doc, score);
      cards.append(view);
      return {doc, score, number: doc.policy ? ++policyNumber : null, view};
    });
    renderRecommendation(items, fileCount);
    renderResultsOverview(items, goals, fileCount, missing);
  };
})();
