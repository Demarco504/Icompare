"use strict";

const policyRecommendations = (() => {
  const scoring = typeof module === "undefined" ? matchScoring : require("./scoring.js");

  function supported(doc, score, fresh) {
    if (!doc?.policy || doc.status !== "ok" || scoring.pendingChanges(doc).length ||
        !Number.isInteger(score?.percent) || !(score.possible > 0) || !Number.isFinite(score.points) ||
        score.points < 0 || score.points > score.possible || !score.rows.length) return false;
    if (score.mode || fresh) {
      if (!fresh || score.mode !== fresh.mode || score.percent !== fresh.percent ||
          score.possible !== fresh.possible || score.points !== fresh.points || score.rows.length !== fresh.rows.length ||
          score.rows.some((row,i) => row.key !== fresh.rows[i].key || row.state !== fresh.rows[i].state ||
            row.points !== fresh.rows[i].points || row.amount !== fresh.rows[i].amount)) return false;
    } else if (!Number.isInteger(score.points) ||
        score.percent !== Math.round(100 * score.points / score.possible)) return false;
    const verified = scoring.evidenceCheck(doc);
    return score.rows.every(row => scoring.supportedRow(doc, row, verified));
  }

  // Use the scores already shown on the page. Never drop an unscored file,
  // break a tie with a second criterion or change the original file order.
  function decide(items, fileCount = items.length) {
    if (!items.length || items.every(item => !item.score)) return {state: "none"};
    if (items.length !== fileCount) return {state: "pending"};
    // The other PDFs are part of the evidence for every relative score.
    const inputs = items.find(item => item.score?.mode)?.score.inputs;
    const fresh = inputs && scoring.compare(items.map(item => item.doc), inputs.choices, inputs.targets);
    const blocked = items.filter(({doc, score}, i) => !supported(doc, score, fresh?.[i]));
    if (blocked.length) return {state: "incomplete", blocked};
    if (items.length === 1) return {state: "single", leaders: items};

    const best = Math.max(...items.map(item => item.score.percent));
    if (!best) return {state: "zero"};
    const leaders = items.filter(item => item.score.percent === best);
    if (leaders.length > 1) return {state: "tie", leaders};
    const next = Math.max(...items.filter(item => item !== leaders[0]).map(item => item.score.percent));
    return {state: "best", leaders, next};
  }

  // Competition ranking. Ties share a place and leave the next place open.
  // The table and policy picker keep their original numbers and file order.
  function ranks(items, fileCount) {
    const {state} = decide(items, fileCount);
    if (state !== "best" && state !== "tie") return [];
    const labels = ["Best Match", "Second Best Match", "Third Best Match", "Fourth Best Match"];
    const lowest = Math.min(...items.map(item => item.score.percent));
    return items.map(({score}) => {
      const ahead = items.filter(i => i.score.percent > score.percent).length;
      const tied = items.filter(i => i.score.percent === score.percent).length > 1;
      // With two policies, keep second place yellow. Red is reserved for
      // the lowest distinct score in a comparison of three or more.
      const last = items.length >= 3 && ahead > 0 && score.percent === lowest;
      const label = last ? "Lowest Match" : labels[ahead];
      return {place: ahead + 1, last, label: (tied ? "Tied for " : "") + label};
    });
  }

  // These facts help the reader check the result. They add no hidden points.
  function details({doc, score}) {
    const verified = scoring.evidenceCheck(doc);
    const selected = new Set(score.rows.map(row => row.key));
    const strengths = score.rows.filter(row => row.points > 0);
    const gaps = score.rows.filter(row => row.points === 0);
    const exclusions = [];
    const limits = [];
    const unclear = [];
    const missing = [];

    const alreadyShown = new Set(score.rows.flatMap(row => row.evidence));
    function collect(key, label, group, priority) {
      if (selected.has(priority)) return;
      const field = doc.policy[key];
      if (!field?.entries.length) {
        missing.push(label);
        return;
      }
      const entries = field.entries.filter(verified);
      if (field.status !== "confirmed" || entries.some(e => e.review_reason) || entries.length !== field.entries.length) {
        unclear.push({label, evidence: entries});
      } else {
        const extra = entries.filter(entry => !alreadyShown.has(entry));
        if (extra.length) group.push({label, evidence: extra});
      }
    }

    collect("exclusions", "Exclusions", exclusions);
    for (const key of scoring.riskKeys) {
      if (selected.has(key)) continue;
      const finding = scoring.risk(doc, key, verified);
      if (finding.state === "excluded") exclusions.push({key, evidence: finding.evidence});
      if (finding.state === "review" || finding.state === "conflict") unclear.push({key, evidence: finding.evidence});
      if (finding.state === "missing") missing.push(key);
    }
    collect("total_coverage_limit", "Total limit", limits, "higher_coverage_limits");
    collect("individual_coverage_limits", "Limits by risk", limits);
    collect("deductibles", "Deductibles", limits, "lower_deductibles");
    collect("waiting_periods", "Wait times", limits, "shorter_waiting_periods");
    collect("security_conditions", "Safety rules", limits);
    collect("claim_requirements", "Claim steps", limits);
    const premium = scoring.premium(doc, verified);
    return {strengths, gaps, exclusions, limits, unclear, missing, premium};
  }

  return {decide, details, ranks};
})();

if (typeof module !== "undefined") module.exports = policyRecommendations;
