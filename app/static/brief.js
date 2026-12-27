"use strict";

// Build both the screen and clipboard from the same source-checked sentences.
// The model selects sentences by index. It cannot write amounts, labels or citations.
const policyBrief = (() => {
  const scoring = typeof module === "undefined" ? matchScoring : require("./scoring.js");
  const risks = {ransomware:"Ransomware", data_breach:"Data breach",
    business_interruption:"Business interruption", social_engineering_fraud:"Social engineering fraud"};
  const headings = {
    review:"Needs review", gap:"Where it falls short", exclusion:"What it leaves out",
    missing:"What we could not find", benefit:"Where it helps", term:"Costs, limits and rules"
  };
  const goalFields = {
    annual_premium:"lower_premiums", deductibles:"lower_deductibles",
    total_coverage_limit:"higher_coverage_limits", waiting_periods:"shorter_waiting_periods",
    claim_requirements:"claim_requirements"
  };
  const terms = {
    deductibles:["Deductible", "When do I pay the deductible? Can I pay less per claim?"],
    total_coverage_limit:["Total limit", "Which claims share the total limit?"],
    individual_coverage_limits:["Limits by risk", "Do these limits count toward the total limit?"],
    waiting_periods:["Wait time", "When does the wait start? Can it be shorter?"],
    claim_requirements:["Claim steps", "Who do I call, how soon and what proof will I need?"],
    security_conditions:["Safety rules", "What proof do you need that I follow these safety rules?"],
    exclusions:["Exclusions", "When do these exclusions apply? Can I add cover for any of them?"],
    policy_changes:["Policy changes", "Which policy changes apply to me?"]
  };
  function describe(entries) {
    return entries.map(e => (e.context ? e.context + " — " : "") + e.value).join(" · ");
  }

  function build(doc, score, targets = {}) {
    const verified = scoring.evidenceCheck(doc);
    const rows = new Map((score?.rows ?? []).map(r => [r.key,r]));
    const points = [];
    function add(kind, text, evidence, question, key) {
      const row = rows.get(key);
      const target = goalFields[key] ? null : (row && !risks[key] ? scoring.goal(key, targets[key]) : null);
      let note = "";
      if (row?.state === "miss" || row?.state === "met") {
        const minimum = key === "higher_coverage_limits" || key === "claim_requirements";
        note = (row.state === "met" ? "Meets" : "Misses") + " your goal" +
          (target ? " of " + (minimum ? "at least " : "at most ") + target.label : "") + ".";
        kind = row.state === "miss" ? "gap" : "benefit";
      } else if (row?.divisor) {
        note = {first:"Best value in this group.", last:"Least favorable value in this group.",
          between:"Between the highest and lowest values.", equal:"Same in each policy."}[row.state];
        if (row.state === "first") kind = "benefit";
        if (row.state === "last") kind = "gap";
      } else if (row?.state === "goal" || row?.state === "unavailable") note = row.detail;
      else if (row && risks[key] && ["covered","excluded"].includes(row.state)) {
        note = row.state === "covered" ? "Matches your choice." : "You asked for this cover.";
      }
      points.push({kind, text, note, evidence, question, goal:!!row});
    }
    function unknown(label, state, entries, key) {
      const missing = state === "missing";
      const text = missing ? label + " — we could not find this in the PDF." :
        label + (state === "conflict" ? " — the PDF gives different answers." : " — check the wording in the PDF.");
      const question = missing ? "Can you show me the " + label.toLowerCase() + " in writing?" :
        "Which terms apply for " + label.toLowerCase() + "? Please point me to the right page.";
      add(missing ? "missing" : "review", text, entries.filter(verified), question, key);
    }
    if (doc.status !== "ok" || doc.pages.some(p => p.status !== "ok")) {
      add("review", "We could not read every page. These details may be incomplete.", [],
        "Can you send a full copy with text I can read?");
    }
    const price = scoring.premium(doc, verified);
    if (price.state === "confirmed") {
      const target = scoring.goal("lower_premiums", targets.lower_premiums);
      const annual = doc.premium_comparison.rates.every(rate => rate.period === "annual");
      add("term", (annual ? "Yearly price — " : "Yearly cost based on the listed rates — ") + price.annual,
        price.evidence, rows.get("lower_premiums")?.state === "miss" && target
          ? "Can I bring the yearly price down to " + target.label + "? What cover would change?"
          : "Does the price include all fees? When do I pay?", "lower_premiums");
    } else unknown("Yearly price",price.state,price.evidence,"lower_premiums");
    for (const bill of doc.premium_comparison?.terms ?? []) {
      if (bill.review_reason || !verified(bill)) unknown("Payment plan","review",[bill]);
      else add("term", "How to pay — " + bill.value, [bill], "Do I pay extra if I pay in parts?");
    }
    for (const [key,label] of Object.entries(risks)) {
      const risk = scoring.risk(doc, key, verified);
      const name = label.toLowerCase();
      if (risk.state === "covered") {
        add("benefit", label + " — " + describe(risk.evidence), risk.evidence,
          "What costs would you pay for " + name + "? What limits apply?", key);
      } else if (risk.state === "excluded") {
        add("exclusion", label + " is not covered.", risk.evidence,
          "Can I add cover for " + name + "? How much would it cost?", key);
      } else {
        unknown(label,risk.state,risk.evidence,key);
        points.at(-1).question = "Is " + name + " covered? What limits and rules apply?";
      }
    }
    for (const [field,[label,question]] of Object.entries(terms)) {
      const key = goalFields[field];
      const row = rows.get(key);
      const group = doc.policy[field];
      const entries = group?.entries ?? [];
      if (!entries.length && field === "policy_changes") continue;
      if (!entries.length || group.status !== "confirmed" || entries.some(e => e.review_reason || !verified(e))) {
        unknown(label, !entries.length ? "missing" : row?.state ?? "review", entries, key);
        continue;
      }
      if (row?.state === "missing" || row?.state === "review" || row?.state === "conflict") {
        unknown(field === "claim_requirements" ? "Time to report a claim" : label, row.state, entries, key);
        if (field !== "claim_requirements") continue;
      }
      // A separate proof-of-loss deadline must never be presented as the notice deadline.
      const exclusion = field === "exclusions";
      add(exclusion ? "exclusion" : "term", label + " — " + describe(entries), entries,
        exclusion ? "How would these exclusions affect me (" + describe(entries.slice(0,2)) + ")? Can I add cover?" : question, key);
    }
    return points;
  }

  // Keep the most important warnings even if the model skips them.
  function priority(p) {
    return ({review:0, gap:2, exclusion:3, missing:4, benefit:7, term:8})[p.kind] -
      (p.goal ? (p.kind === "missing" ? 3 : 1) : 0);
  }
  function compose(points, outline) {
    const read = ids => Array.isArray(ids) && ids.every(i => Number.isInteger(i) && points[i])
      ? ids.map(i=>points[i]) : [];
    const highlights = read(outline?.highlights);
    const questions = read(outline?.questions);
    const assisted = outline?.status === "complete" && highlights.length && questions.length;
    const ordered = [...points].sort((a,b)=>priority(a)-priority(b));
    const first = ordered.find(p => p.kind === "review" || p.kind === "gap" ||
      (p.goal && ["missing","exclusion"].includes(p.kind)));
    const choices = [...new Set([first, ...(assisted ? highlights : []),
      points.find(p=>p.goal && p.kind === "benefit"), ...ordered].filter(Boolean))].slice(0,4);
    const ask = [...new Set([first,...(assisted ? questions : []),...ordered].filter(Boolean))];
    // Prefer risks and open questions to ordinary terms, respecting AI order within a tier.
    const tier = p => p.kind === "review" || (p.goal && priority(p) < 5) ? 0 : priority(p) < 5 ? 1 : 2;
    ask.sort((a,b)=>tier(a)-tier(b));
    return {assisted:!!assisted, highlights:choices, questions:ask.slice(0,5)};
  }

  function sources(point) {
    const unique = new Map();
    for (const entry of point.evidence) for (const source of entry.sources)
      unique.set(source.page_number + "/" + source.offset, source);
    return [...unique.values()];
  }

  function copyText(title, points, questions) {
    const lines = points.map((point,i) => {
      const pages = [...new Set(sources(point).map(s => s.page_number))];
      const text = questions ? (i+1) + ". " + point.question :
        "- " + headings[point.kind] + " — " + point.text + (point.note ? " " + point.note : "");
      return text + (pages.length ? " (PDF " + (pages.length===1 ? "page " : "pages ") + pages.join(", ") + ")" : "");
    });
    return [title, ...lines, ...(questions ? [] : ["Check the full PDF. A match does not guarantee cover."])].join("\n");
  }
  return {build, compose, headings, sources, copyText};
})();
if (typeof module !== "undefined") module.exports = policyBrief;
