"use strict";

// score checks a single PDF. compare also checks the range of verified values
// across this upload for priorities where the customer left the target blank.
const matchScoring = (() => {
  const criteria = {
    lower_premiums: {field: "annual_premium", label: "Yearly cost"},
    lower_deductibles: {field: "deductibles", label: "Each listed deductible"},
    higher_coverage_limits: {field: "total_coverage_limit", label: "Total limit", minimum: true},
    shorter_waiting_periods: {field: "waiting_periods", label: "Each listed wait"},
    claim_requirements: {field: "claim_requirements", label: "Stated claim notice limit", minimum: true}
  };
  const riskNames = {
    ransomware: /\bransomware\b/i, data_breach: /\bdata[ -]breach\b/i,
    business_interruption: /\bbusiness[ -]interruption\b/i,
    social_engineering_fraud: /\bsocial[ -]engineering\b/i
  };
  const periods = {monthly: 12n, quarterly: 4n, annual: 1n};
  const numbers = {
    one: 1, two: 2, three: 3, four: 4, six: 6, eight: 8, ten: 10, twelve: 12,
    "twenty-four": 24, "forty-eight": 48, "seventy-two": 72, thirty: 30, sixty: 60, ninety: 90
  };
  const clean = text => text.replace(/\s+/g, " ").trim();

  // Compare integer cents or hundredths of a minute. Do not round either
  // side of a threshold, even for large limits or a monthly premium.
  function hundredths(digits, shift = 0) {
    const [whole, fraction = ""] = digits.replaceAll(",", "").split(".");
    if (whole.length + fraction.length > 24 || fraction.length > shift + 2) return null;
    return BigInt(whole + fraction.padEnd(shift + 2, "0"));
  }

  function money(text, kind) {
    let value = text.trim().toLowerCase();
    if (kind !== "goal") value = value.replace(/\.$/, "");
    if (kind === "lower_deductibles") {
      value = value.replace(/ (?:per|each|for each) (?:(?:covered|insured) )?(claim|event|occurrence|incident|loss)$/, "");
      if (/^(none|nil)$/.test(value)) return {amount: 0n, unit: null};
    }
    if (kind === "higher_coverage_limits") value = value.replace(/ (?:in the |annual )?aggregate$| per policy (?:year|period)$/, "");
    if (kind === "lower_premiums") value = value.replace(/ annually$/, "");
    const parsed = /^(?:(usd|cad|aud|eur|gbp)\s*)?([$£€])?\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(million|m|thousand|k)?$/.exec(value);
    if (!parsed) return null;
    const [, code, sign, digits, scale] = parsed;
    if (code && sign && sign !== ({eur: "€", gbp: "£"}[code] || "$")) return null;
    if (kind !== "goal" && !code && !sign) return null;
    if (kind === "goal" && scale) return null;
    const amount = hundredths(digits, scale ? (scale.startsWith("m") ? 6 : 3) : 0);
    return amount === null ? null : {amount, unit: code?.toUpperCase() || sign || "$"};
  }

  function duration(value) {
    const text = value.toLowerCase().replace(/\.$/, "");
    if (/^(none|no waiting period)$/.test(text)) return 0n;
    const parsed = /^(\d+(?:\.\d+)?|[a-z]+(?:-[a-z]+)?)(?: \((\d+)\))?[ -]*(?:(?:calendar|consecutive) )?(hours?|hrs?|minutes?|days?|weeks?)$/.exec(text);
    if (!parsed) return null;
    const digits = /^\d/.test(parsed[1]) ? parsed[1] : String(numbers[parsed[1]]);
    if (!/^\d/.test(digits) || (parsed[2] && parsed[2] !== digits)) return null;
    const amount = hundredths(digits);
    const minutes = {m: 1n, h: 60n, d: 1440n, w: 10080n}[parsed[3][0]];
    return amount === null ? null : amount * minutes;
  }

  function goal(key, raw = "") {
    const text = raw.trim();
    if (key === "shorter_waiting_periods" || key === "claim_requirements") {
      if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
      const amount = duration(text + " hours");
      return amount === null ? null : {amount, label: text + " hours"};
    }
    const parsed = money(text, "goal");
    if (!parsed) return null;
    const whole = (parsed.amount / 100n).toLocaleString("en-US");
    const cents = parsed.amount % 100n;
    const unit = parsed.unit.length === 1 ? parsed.unit : parsed.unit + " ";
    return {...parsed, label: unit + whole + (cents ? "." + String(cents).padStart(2, "0") : "")};
  }

  // Offsets in the PDF reader count Unicode characters, not UTF-16 code units.
  function evidenceCheck(doc) {
    const pages = new Map(doc.pages.map(page => [page.page_number, page]));
    const unicode = new Map();
    function validSource(source) {
      const page = pages.get(source.page_number);
      const {offset, quote, heading} = source;
      if (!page || page.status !== "ok" || !quote?.trim() || !Number.isInteger(offset) || offset < 0) return false;
      let start = offset;
      if (/[\uD800-\uDBFF]/.test(page.text)) {
        if (!unicode.has(page)) unicode.set(page, Array.from(page.text));
        start = unicode.get(page).slice(0, offset).join("").length;
      }
      return page.text.startsWith(quote, start) && (!heading || page.text.slice(0, start).includes(heading));
    }
    function containsValue(text, value) {
      // A shorter number or an affirmative substring of "not covered" is not proof.
      for (let at = text.indexOf(value); at >= 0; at = text.indexOf(value, at + 1)) {
        if (!/(?:\d[.,]?|\bnot\s+)$/i.test(text.slice(0, at)) &&
            !/^(?:\d|[.,]\d|%)/.test(text.slice(at + value.length))) return true;
      }
      return false;
    }
    return entry => {
      if (!entry?.value?.trim() || !entry.sources?.length || !entry.sources.every(validSource)) return false;
      const quotes = entry.sources.map(s => clean(s.quote));
      const value = clean(entry.value);
      if (entry.replaces) {
        // A citation of the old amount alone cannot support the new one.
        const scope = quotes.findIndex(q => /^this (?:amendment|endorsement|rider) applies to this policy[.:]?$/i.test(q));
        if (scope < 1 || scope === quotes.length - 1 || !entry.replaces.trim()) return false;
        const replacement = quotes.slice(0, scope).join(" ").split(/ is (?:hereby )?replaced (?:by|with) /i);
        return replacement.length === 2 && replacement[1].replace(/\.$/, "") === value &&
          containsValue(quotes.slice(scope + 1).join(" "), clean(entry.replaces));
      }
      return containsValue(quotes.join(" "), value);
    };
  }

  function check(entries, confirmed, verified, problem = "") {
    const evidence = entries.filter(verified);
    const result = (state, detail) => ({state, detail, evidence});
    if (evidence.length !== entries.length) return result("review", "We could not check this detail against the PDF.");
    if (!entries.length) return result("missing", "We could not find this detail.");
    if (entries.some(e => e.amendment_pending)) {
      return result("review", "A policy change may affect this term. Check which words apply.");
    }
    const reasons = entries.map(e => e.review_reason).filter(Boolean);
    if (/different values|do not match|which deadline|which one applies/i.test([problem, ...reasons].join(" "))) {
      return result("conflict", "The PDF gives different answers. Check the pages below.");
    }
    if (problem || reasons.length || !confirmed) {
      return result("review", problem || reasons[0] || "Check this detail in the PDF.");
    }
    return null;
  }

  // Inspect only the selected risk and policy-wide terms. No listed limit is
  // different from a stated zero. Never subtract a deductible to guess a payout.
  function coverageTerms(doc, key, verified) {
    const related = name => (doc.policy[name]?.entries ?? [])
      .filter(e => !e.context || riskNames[key].test(e.context) ||
        (name === "deductibles" && /^per[- ](?:claim|incident|event|loss|occurrence)$/i.test(e.context)));
    const limits = [...related("individual_coverage_limits"), ...related("total_coverage_limit")];
    const costs = related("deductibles");
    const waits = related("waiting_periods");
    const terms = [...limits, ...costs, ...waits];
    if (!terms.every(verified)) {
      return {detail:"We could not check the terms against the PDF.", evidence:terms.filter(verified)};
    }
    for (const limit of limits) {
      const cap = money(limit.value, "higher_coverage_limits") || money(limit.value, "lower_deductibles");
      if (!cap || limit.review_reason || cap.amount === 0n) {
        return {detail:cap?.amount === 0n ? "The policy lists coverage with a zero limit. Check what it pays."
          : "Check which limit applies to this coverage.", evidence:terms};
      }
      for (const cost of costs) {
        const share = money(cost.value, "lower_deductibles");
        if (cost.review_reason || !share || (share.unit && share.unit !== cap.unit) || share.amount >= cap.amount) {
          return {detail:"Check how the deductible and limit apply to this coverage.", evidence:terms};
        }
      }
    }
    if (costs.some(e => e.review_reason) || waits.some(e => e.review_reason)) {
      return {detail:"Check which deductible or wait applies to this coverage.", evidence:terms};
    }
    return null;
  }

  function pendingChanges(doc) {
    return Object.values(doc.policy ?? {}).flatMap(field => field.entries.filter(e => e.amendment_pending));
  }

  // An extortion grant needs a cited schedule linking it to ransomware.
  // Verify the amount against the separate risk limit, not just the total.
  function proseCap(doc, key, entry, verified) {
    const grant = /^(ransomware(?: attacks?)?|cyber extortion|data[ -]breach(?: response)?|business[ -]interruption(?: loss)?|social[ -]engineering(?: fraud)?) covers (.+) up to ([^.;]+(?:\.\d+)?)\.?$/i.exec(entry.value);
    if (!grant || !verified(entry)) return null;
    const [, name, benefit, cap] = grant;
    const alias = key === "ransomware" && /^cyber extortion$/i.test(name);
    if (!alias && !riskNames[key].test(name)) return null;
    const subject = key === "business_interruption"
      ? benefit.replace(/, after an? \d+[ -](?:hour|day|minute)s? waiting period,?$/i, "") : benefit;
    if (/\b(?:not|no|never|except|excludes?|only|without|subject|unless|if|provided|excluding|optional|conditional|when|following|until|before|after)\b/i.test(subject)) return null;
    const amount = money(cap, "higher_coverage_limits");
    if (!amount || amount.amount === 0n) return null;
    if (alias && !entry.sources.some(s => /\bransomware(?: attacks?)?\s*\/\s*cyber extortion\b/i.test(s.quote))) return null;
    const matched = doc.policy.individual_coverage_limits?.entries.some(limit => {
      if (!verified(limit) || limit.review_reason || !riskNames[key].test(limit.context)) return false;
      const value = money(limit.value, "higher_coverage_limits");
      return value && value.amount === amount.amount && value.unit === amount.unit;
    });
    return matched ? cap : null;
  }

  function risk(doc, key, verified) {
    const field = doc.policy[key];
    const entries = field?.entries ?? [];
    const exclusions = doc.policy.exclusions?.entries.filter(e => riskNames[key].test(e.value)) ?? [];
    const evidence = [...entries, ...exclusions];
    const issue = check(evidence, field?.status === "confirmed", verified);
    const grants = new Set(entries.filter(e => proseCap(doc, key, e, verified)));
    if (grants.size || entries.some(e => /^(?:covered|included|provided|yes)\b/i.test(e.value))) {
      const terms = coverageTerms(doc, key, verified);
      if (terms) return {state:"review", detail:terms.detail, evidence:[...evidence.filter(verified), ...terms.evidence]};
    }
    if (issue) return issue;
    if (entries.some(e => !e.sources.some(s => riskNames[key].test(s.heading + " " + s.quote)))) {
      return {state: "review", detail: "The source does not name this risk.", evidence: []};
    }
    const negative = entries.filter(e => /^(?:not (?:included|covered|provided|purchased|insured)|excluded|no|declined)\.?$/i.test(e.value));
    const positive = entries.filter(e => grants.has(e) || /^(?:covered|included|provided|yes)\b/i.test(e.value) &&
      !/\b(?:if|unless|except|only|after|following|subject to|excluding)\b/i.test(e.value) &&
      (!/\d/.test(e.value) || /[1-9]/.test(e.value)));
    if (negative.length && positive.length) return {state: "conflict", detail: "The PDF says both covered and excluded.", evidence};
    if (exclusions.length || !entries.length || positive.length + negative.length !== entries.length) {
      return {state: "review", detail: "Check the terms. A limit or wait alone does not show that you are covered.", evidence};
    }
    return negative.length
      ? {state: "excluded", detail: "The PDF says this risk is not covered.", evidence}
      : {state: "covered", detail: "The PDF says this is covered. Check its limits and rules.", evidence};
  }

  function noticeTime(entry) {
    // Compare the time allowed to notify the insurer, never a proof-of-loss,
    // police report, payment or other deadline.
    if (entry.context !== "Notice" || !entry.deadlines?.length) return null;
    const deadline = entry.deadlines.at(-1);
    if (!/^(?:within|no later than|not later than) /i.test(deadline) || !entry.value.includes(deadline)) return null;
    let before = entry.value.split(deadline)[0].trim();
    if (entry.deadlines.length > 1) {
      const prompt = entry.deadlines[0];
      if (entry.deadlines.length !== 2 || !/^(?:as soon as (?:reasonably )?(?:possible|practicable)|promptly|without delay)$/i.test(prompt) ||
          !before.includes(prompt) || !/^(?:,? (?:and|but))?$/i.test(before.split(prompt)[1])) return null;
      before = before.split(prompt)[0].trim();
    }
    if (!/^(?:(?:you|the insured) (?:must|shall) )?(?:notify (?:the insurer|us)|report (?:a |the |any )?(?:claim|loss|incident)(?: to (?:the insurer|us))?|(?:give|send|provide) (?:written )?notice (?:of (?:a |the )?claim|to (?:the insurer|us)))$/i.test(before)) return null;
    const after = entry.value.slice(entry.value.indexOf(deadline) + deadline.length);
    if (entry.deadlines.length === 2 || !/^within /i.test(deadline)) {
      if (!/^(?: (?:after|from|following) discovery(?: of (?:an? |the )?(?:incident|loss|claim|breach))?)?\.?(?: Claims must be reported during the policy period\.)?$/i.test(after)) return null;
    } else if (/\b(?:unless|if|except|or|but|sooner)\b/i.test(entry.value)) return null;
    return duration(deadline.replace(/^(?:within|no later than|not later than) /i, ""));
  }

  // Both the budget check and the recommendation use the same quoted rates.
  function premium(doc, verified) {
    const field = doc.policy.annual_premium;
    const cost = doc.premium_comparison;
    const rates = cost?.rates ?? [];
    const evidence = rates.length ? rates.map(rate => rate.entry) : field?.entries ?? [];
    const periodic = field?.status === "missing" && rates.every(r => ["monthly", "quarterly"].includes(r.period));
    const issue = check(evidence, field?.status === "confirmed" || periodic, verified, cost?.problem);
    if (issue) return issue;
    const annual = cost?.equivalents?.annual;
    const yearly = annual && money(annual, "lower_premiums");
    if (!yearly || !rates.length || rates.some(rate => {
      const price = money(rate.entry.value, "lower_premiums");
      const times = periods[rate.period];
      return !price || !times || price.unit !== yearly.unit || price.amount * times !== yearly.amount;
    })) return {state: "review", detail: "We could not check the yearly cost.", evidence};
    // Check the displayed equivalents against the same yearly cents, rounded
    // half up just as in the Python comparison. A budget only uses the year.
    const valid = ["monthly", "quarterly"].every(period => {
      const value = cost.equivalents[period];
      const amount = value && money(value, "lower_premiums");
      const count = periods[period];
      return amount && amount.unit === yearly.unit && amount.amount === (yearly.amount + count / 2n) / count;
    });
    return {state: "confirmed", evidence, yearly, annual, equivalents: valid ? cost.equivalents : null};
  }

  function numeric(doc, key, target, verified, relative) {
    const {field: name, label, minimum} = criteria[key];
    const field = doc.policy[name];
    const price = key === "lower_premiums" ? premium(doc, verified) : null;
    if (price && price.state !== "confirmed") return price;
    let entries = price?.evidence ?? field?.entries ?? [];
    if (key === "claim_requirements") {
      entries = entries.filter(e => e.context === "Notice");
      if (!entries.length) return {state: "missing", detail: "We could not find a rule for reporting a claim.", evidence: []};
    }
    const issue = !price && check(entries, field?.status === "confirmed", verified);
    if (issue) return issue;
    const result = (state, detail) => ({state, detail, evidence: entries});
    if (!target && !relative) return result("goal", "Check the number you entered or clear it.");
    const direction = minimum ? "at least" : "at most";
    let values, unit;
    let explanation = target ? label + " must be " + direction + " " + target.label + "." : "";
    if (key === "shorter_waiting_periods" || key === "claim_requirements") {
      values = entries.map(e => key === "claim_requirements" ? noticeTime(e) : duration(e.value));
      if (values.includes(null)) return result("review", key === "claim_requirements" ?
        "We need a clear time limit for telling the insurer about a claim." : "We need a clear wait in minutes, hours, days or weeks.");
      if (minimum && new Set(values).size > 1) return result("conflict", "Check which time limit applies.");
      if (key === "claim_requirements" && entries.some(e => e.deadlines.length > 1)) {
        explanation += " Report promptly. The stated deadline is an outer limit. Other rules may require earlier notice.";
      }
      if (entries.some(e => /\b(?:days?|weeks?)\b/i.test(e.value))) explanation += " We count 24 hours per day and 7 days per week.";
      if (entries.some(e => /\bminutes?\b/i.test(e.value))) explanation += " We count 60 minutes per hour.";
    } else {
      const amounts = price ? [price.yearly] : entries.map(e => money(e.value, key));
      if (amounts.some(a => !a)) return result("review", "We need a clear cash amount for this goal.");
      const units = new Set(amounts.map(a => a.unit).filter(Boolean));
      unit = [...units][0];
      if (units.size > 1 || (target && unit && unit !== target.unit)) {
        return result("review", "Use the same money sign or code as the PDF. We do not change currencies.");
      }
      if (price) {
        const rates = doc.premium_comparison.rates;
        explanation += " Yearly cost is " + price.annual + ".";
        if (rates.some(r => r.period === "monthly")) explanation += " Monthly cost × 12.";
        if (rates.some(r => r.period === "quarterly")) explanation += " Quarterly cost × 4.";
      }
      values = amounts.map(a => a.amount);
      if (minimum && new Set(values).size > 1) return result("conflict", "Check which total limit applies.");
    }
    if (relative) {
      // The largest deductible / longest wait is the binding one in the
      // original "each listed" test. Never cherry-pick a cheaper benefit.
      const amount = values.reduce((high, n) => n > high ? n : high);
      const entry = entries[values.indexOf(amount)];
      const text = price ? price.annual.replace(/\.00$/, "") : key === "claim_requirements"
        ? entry.deadlines.at(-1).replace(/^(?:within|no later than|not later than) /i, "") : entry.value;
      return {...result("compare", explanation), amount, unit, text, basis:comparisonBasis(key, entries)};
    }
    const meets = values.every(n => minimum ? n >= target.amount : n <= target.amount);
    return result(meets ? "met" : "miss", explanation);
  }

  // Do not compare a deductible per incident with one per claim, waits
  // for different benefits, or notice periods with different start dates.
  function comparisonBasis(key, entries) {
    if (key === "claim_requirements") {
      return entries.map(e => e.value.split(e.deadlines.at(-1)).at(-1)
        .split(".")[0].toLowerCase().trim().replace(/^(after|from|following|of) /, ""))
        .filter(Boolean).sort().join("|");
    }
    if (key !== "lower_deductibles" && key !== "shorter_waiting_periods") return "";
    const contexts = entries.map(e => {
      const basis = /\b(?:per|each|for each) (?:(?:covered|insured) )?(claim|event|occurrence|incident|loss)\.?$/i.exec(e.value);
      return [e.context, basis && "per " + basis[1]].filter(Boolean).join(" ").toLowerCase().replace(/-/g," ");
    });
    return [...new Set(contexts)].sort().join("|");
  }

  function score(doc, choices, targets = {}, relativeKeys = []) {
    const keys = [...new Set(choices.priorities)];
    if (!keys.length) return null;
    const risks = keys.includes("cyber_risks") ? [...new Set(choices.cyber_risks)] : [];
    // Scale every choice by the risk count so split points stay exact.
    const weight = risks.length || 1;
    const possible = weight * keys.length;
    const rows = [];
    const result = {percent: null, points: null, possible, weight, rows};
    if (!doc?.policy || doc.status !== "ok" || !doc.pages?.length ||
        doc.pages.some(page => page.status !== "ok") || (doc.page_count && doc.pages.length !== doc.page_count)) {
      return {...result, reason: "We could not check the full PDF. " + (doc?.message || "Please check the file.")};
    }
    const verified = evidenceCheck(doc);
    function add(key, max, finding) {
      const points = {covered: max, met: max, excluded: 0, miss: 0}[finding.state] ?? null;
      rows.push({key, max, points, ...finding});
    }
    for (const key of keys) {
      if (key === "cyber_risks" && risks.length) {
        for (const id of risks) add(id, 1, risk(doc, id, verified));
      } else if (key === "cyber_risks") {
        add(key, weight, {state: "goal", detail: "Pick the risks you want covered.", evidence: []});
      } else {
        add(key, weight, numeric(doc, key, goal(key, targets[key]), verified, relativeKeys.includes(key)));
      }
    }
    const changes = pendingChanges(doc);
    if (changes.length) {
      return {...result, reason:"A policy change needs review. Check which terms apply before comparing scores.",
        changes:changes.filter(verified)};
    }
    if (rows.some(row => row.points === null)) {
      return {...result, reason: "We need a clear answer for each choice. See the details below."};
    }
    result.points = rows.reduce((sum, row) => sum + row.points, 0);
    result.percent = Math.round(100 * result.points / possible);
    return result;
  }

  // A relative score is only defined for one complete set of comparable
  // documents. Never silently drop a policy or a priority from the range.
  function compare(documents, choices, targets = {}, fileCount = documents.length) {
    const numericKeys = [...new Set(choices.priorities)].filter(key => criteria[key]);
    const keys = numericKeys.filter(key => !targets[key]?.trim());
    const scores = documents.map(doc => score(doc, choices, targets, keys));
    if (!keys.length) return scores;
    const mode = keys.length === numericKeys.length ? "relative" : "mixed";
    const incomplete = documents.length !== fileCount || scores.some(s => !s.rows.length || s.changes);
    for (const key of keys) {
      const rows = scores.map(s => s.rows.find(row => row.key === key));
      const ready = rows.filter(row => row?.state === "compare");
      if (!ready.length) continue;
      const units = new Set(ready.map(row => row.unit).filter(Boolean));
      let problem;
      if (incomplete) problem = "We need a complete scan with clear policy terms for every file.";
      else if (fileCount < 2) problem = "Add another policy or set a goal to check this choice.";
      else if (ready.length !== rows.length) problem = "Another policy lacks a clear value for this choice.";
      else if (units.size > 1) problem = "The currencies differ. We cannot compare these amounts.";
      else if (new Set(ready.map(row => row.basis)).size > 1) problem = {
        lower_deductibles:"The PDFs list deductibles for different situations. Check when each one applies.",
        shorter_waiting_periods:"The waits may cover different risks. Check which benefits they apply to.",
        claim_requirements:"Check when each time limit starts. The policies use different terms."
      }[key];
      if (problem) {
        for (const row of ready) {
          row.state = fileCount < 2 ? "goal" : "unavailable";
          row.detail = problem;
        }
        continue;
      }
      const low = ready.reduce((a,b) => a.amount <= b.amount ? a : b);
      const high = ready.reduce((a,b) => a.amount >= b.amount ? a : b);
      const span = high.amount - low.amount;
      const higher = criteria[key].minimum;
      const basis = {lower_deductibles:"Highest listed deductible", shorter_waiting_periods:"Longest listed wait"}[key] || criteria[key].label;
      for (const row of ready) {
        const distance = higher ? row.amount - low.amount : high.amount - row.amount;
        // Equal values share full credit. A zero limit or zero time to
        // report cannot earn credit for more coverage or time.
        const earned = span ? distance : higher && !high.amount ? 0n : 1n;
        row.divisor = span || 1n;
        row.numerator = BigInt(row.max) * earned;
        row.points = Number(row.numerator) / Number(row.divisor);
        row.state = !earned ? "last" : earned < row.divisor ? "between" : span ? "first" : "equal";
        row.detail = basis + " — " + row.text + ". " + (span
          ? "The range is " + low.text + " to " + high.text + ". " + (higher ? "Higher" : "Lower") + " gets more points."
          : "All policies have the same value.") + row.detail;
      }
    }
    for (const s of scores) {
      s.mode = mode;
      s.inputs = {choices, targets};
      if (s.changes || !s.rows.length || s.rows.some(row => row.points === null)) continue;
      // Sum exact fractions, including split risk points. Round only once.
      let sum = 0n, divisor = 1n;
      for (const row of s.rows) {
        const scale = row.divisor ?? 1n;
        sum = sum * scale + (row.numerator ?? BigInt(row.points)) * divisor;
        divisor *= scale;
      }
      s.points = Number(sum) / Number(divisor);
      const possible = divisor * BigInt(s.possible);
      s.percent = Number((200n * sum + possible) / (2n * possible));
      delete s.reason;
    }
    return scores;
  }

  // Recheck eligibility if the recommendation receives an older score. Keep
  // the same points and goals, and never let a new conflict go unnoticed.
  function supportedRow(doc, row, verified) {
    if (row.points === null || !row.evidence.length || !row.evidence.every(verified)) return false;
    if (riskNames[row.key]) return risk(doc, row.key, verified).state === row.state;
    if (row.key === "lower_premiums") return premium(doc, verified).state === "confirmed";
    const current = doc.policy[criteria[row.key]?.field];
    return current?.status === "confirmed" && current.entries.length > 0 &&
      current.entries.every(e => !e.review_reason && verified(e));
  }

  return {goal, score, compare, evidenceCheck, premium, risk, proseCap, pendingChanges, supportedRow, riskKeys: Object.keys(riskNames)};
})();

if (typeof module !== "undefined") module.exports = matchScoring;
