"""Document-wide evidence checks shared by plain and model-assisted extraction."""

from collections import defaultdict
import re

from app.services.assisted_extraction import IGNORE, recover
from app.services.policy_extraction import (
    COVERAGES, DEDUCTIBLE_AMOUNT, LIMIT_AMOUNT, MONEY,
    PERIODIC_PREMIUM, POSITIVE, REVIEW, TOPIC, Finding, PolicyField,
    _claim_type, amount_identity,
)
from app.services.policy_text import Passage


# The model's field reader is deterministic. Use it independently to look for
# competing statements, including when the first value was found by the model.
ALTERNATIVES = {
    "policy_number": r"policy|contract",
    "annual_premium": r"premium|cost|price",
    "deductibles": r"deductible|retention|excess|first|share",
    "total_coverage_limit": r"pay|maximum|cap|limit|aggregate|payout",
    "individual_coverage_limits": r"pay|cover|limit|cap|maximum",
    "waiting_periods": r"excess|period|initial|first",
    "start_date": r"policy|cover|insurance|inception",
    "expiration_date": r"policy|cover|insurance|expiry",
    "claim_requirements": r"notice|notify|contact|report|inform|advise|alert",
}
CUES = {key: re.compile(pattern, re.I) for key, pattern in ALTERNATIVES.items()}


def _competing_values(policy, lines):
    candidates = defaultdict(list)
    existing = {(key, s.page_number, s.offset) for key, field in policy.fields.items()
                for e in field.entries for s in e.sources}
    periodic = False
    for text, passage in lines:
        if PERIODIC_PREMIUM.fullmatch(text):
            periodic = True
            continue
        if "|" in text or IGNORE.search(text):
            continue
        # An unscoped limit may apply to the selected benefit. Do not guess
        # which one or promote this to a confirmed policy-wide limit.
        bare = re.fullmatch(rf"(?:sub[ -]?)?limit\s*[:=]\s*({LIMIT_AMOUNT}|n/a|nil|none)\.?", text, re.I)
        first = passage.sources[0]
        if bare and ("individual_coverage_limits", first.page_number, first.offset) not in existing:
            policy.add("individual_coverage_limits", bare[1], passage,
                       reason="Check which coverage this limit applies to.")
            continue
        if not re.search(r"\d|hours?|days?|weeks?|immediately|promptly", text, re.I):
            continue
        for key, cue in CUES.items():
            if (key, first.page_number, first.offset) not in existing and cue.search(text):
                entry = recover(key, passage)
                if entry:
                    candidates[key].append(entry)

    for key, entries in candidates.items():
        # Avoid promoting an isolated narrative mention. Check it against
        # another statement of the same kind or a related coverage grant.
        related = (key == "annual_premium" and periodic) or (
            key in ("individual_coverage_limits", "total_coverage_limit", "deductibles") and any(
                POSITIVE.match(e.value) for k in COVERAGES for e in policy.fields[k].entries
            )
        )
        if not policy.fields[key].entries and len(entries) < 2 and not related:
            continue
        field = policy.fields[key]
        for entry in entries:
            count = len(field.entries)
            policy.add(key, entry.value, Passage(entry.sources), entry.context, entry.review_reason)
            if len(field.entries) > count:
                field.entries[-1]._secondary = True


CHANGE = re.compile(
    r"\b(?:amend(?:ed|s|ing|ments?)?|endorsements?|rider|replac(?:e[ds]?|ing|ement(?! cost))|"
    r"supersed(?:e[ds]?|ing)|overrid(?:e[ds]?|ing)|substitut(?:ed?|ion)|"
    r"revis(?:ed|ion)|changed|(?:reduced|increased) (?:from|to)|"
    r"deleted|rescinded|withdrawn|no longer (?:applies|covered)|in lieu of|modified|"
    r"(?:is|are) now|shall instead be|change (?:of|to)|"
    r"new (?=(?:(?:annual|yearly|policy|total|coverage) )?(?:premium|deductible|limit|waiting period)))\b", re.I
)
HEADING = re.compile(
    r"^(?:(?:proposed|draft|optional|policy|this) )?(?:amendment|endorsement|rider|policy changes?)\b|"
    r"^(?:this |the )?policy (?:is |has been )?(?:hereby )?amended\b", re.I
)
SECTION_END = re.compile(r"^(?:declarations|definitions|end of (?:endorsement|amendment|rider))[:.]?$", re.I)
UNCHANGED = re.compile(
    r"(?:[\w ]{1,70} (?:unchanged|not amended)|(?:no changes? to |(?:this \w+ )?does not (?:amend|change) )"
    r"(?!.*\b(?:but|except|unless|changed|replaced)\b)[\w ]{1,70})\.?", re.I
)
APPLIES = re.compile(r"this (?:amendment|endorsement|rider) applies to this policy[.:]?", re.I)
CHANGE_FIELDS = {
    "deductibles": r"deductibles?|retention|excess|insured pays the first",
    "annual_premium": r"premiums?|annual cost|yearly cost|cost per year",
    "total_coverage_limit": r"(?:sub[ -]?)?limits?|aggregate|policy maximum|overall cap",
    "waiting_periods": r"waiting periods?|time excess|elimination period",
    "claim_requirements": r"claims? (?:requirements?|notice|deadlines?|reporting)|notice|reporting deadline",
    "exclusions": r"exclusions?",
    "security_conditions": r"security (?:requirements|conditions|controls)",
    "start_date": r"(?:policy )?(?:start|inception) date|policy period|policy term",
    "expiration_date": r"expir(?:ation|y|es)|end date|policy period|policy term",
}
CHANGE_CUES = {k: re.compile(rf"\b(?:{v})\b", re.I) for k, v in CHANGE_FIELDS.items()}
PENDING = "A policy change may affect this term. Check which wording applies."
CONDITION = re.compile(
    r"^(?:only if|only when|unless|subject to|provided that|"
    r"(?:(?:prior|written) ){0,2}(?:approval|consent) (?:is )?(?:required|needed)|"
    r".{0,60}\b(?:limit|maximum|cap)\b.{0,100}\b(?:this|such) coverage|"
    r"(?:(?:this|such) (?:coverage|cover|benefit|protection)|coverage|cover|it)\b.*"
    r"\b(?:only|unless|except|subject to|if|provided that|requires?|conditional|when|"
    r"excluded|not covered|not provided|limited to))\b", re.I
)
QUALIFIED = re.compile(r"\b(?:draft|proposed|optional|conditional|pending|subject to approval)\b", re.I)
GENERAL_CHANGE = re.compile(
    r"\b(?:provisions?|prior terms|previous terms|original policy|policy wording|section [\divxl]+|"
    r"declarations|schedule|insuring agreements?|claims?|superseded by|overridden by)\b", re.I
)
BLANKET = re.compile(r"\ball (?:(?:prior|previous|earlier|policy) )?(?:terms|provisions)\b", re.I)


def _affected(text):
    fields = {key for key, cue in CHANGE_CUES.items() if cue.search(text)}
    topics = {m.lastgroup for m in TOPIC.finditer(text)}
    if topics and "total_coverage_limit" in fields:
        fields.remove("total_coverage_limit")
        fields.add("individual_coverage_limits")
    if "waiting_periods" in fields and "time excess" in text.lower():
        fields.discard("deductibles")
    return fields | topics


def _replacement(key, original, heading, text, passage):
    """Only an unqualified, explicitly applicable substitution of a unique
    prior value with the same role, currency and basis can displace it."""
    forms = {
        "annual_premium": (r"(?:annual|yearly) (?:policy )?premium", MONEY),
        "deductibles": (r"(?:policy )?(?:deductible|retention)", DEDUCTIBLE_AMOUNT),
        "total_coverage_limit": (r"(?:total|policy|aggregate) (?:coverage )?limit", LIMIT_AMOUNT),
    }
    if key not in forms or original.context or original.review_reason or not heading:
        return None
    if not APPLIES.fullmatch(heading.quote.strip()):
        return None
    label, amount = forms[key]
    match = re.fullmatch(
        rf"(?:the )?{label} of ({amount}) is (?:hereby )?replaced (?:by|with) ({amount})\.?",
        text, re.I,
    )
    if not match:
        return None
    old, new = match.groups()
    prior, current = amount_identity(key, old), amount_identity(key, new)
    if (not prior or not current or not prior[0] or prior != amount_identity(key, original.value)
            or prior[0] != current[0] or prior[2] != current[2]):
        return None
    return Finding(value=new, replaces=original.value,
                   sources=passage.sources + heading.sources + original.sources)


def _collect_changes(policy, lines):
    changes = defaultdict(list)
    heading = None
    previous_topics = set()
    for text, passage in lines:
        if IGNORE.search(text):
            previous_topics = set()
            continue
        topics = {m.lastgroup for m in TOPIC.finditer(text)}
        if re.fullmatch(r"(?:coverage )?(?:conditions|requirements)[:.]?", text, re.I):
            continue
        condition = CONDITION.search(text)
        if condition:
            for key in topics or previous_topics:
                policy.add(key, text, passage, "Coverage conditions", REVIEW)
        if topics or not condition:
            previous_topics = topics
        if SECTION_END.fullmatch(text):
            heading = None
            continue
        marker = CHANGE.search(text)
        if UNCHANGED.fullmatch(text):
            continue
        if HEADING.match(text) or (marker and text.endswith(":")):
            heading = passage
            if APPLIES.fullmatch(text):
                continue
        if not (heading or marker):
            continue
        affected = _affected(text)
        if not affected and marker and GENERAL_CHANGE.search(text):
            affected.add("policy_changes")
            if BLANKET.search(text):
                for key, field in policy.fields.items():
                    if key not in ("insurance_provider", "policy_number"):
                        for entry in field.entries:
                            entry.review_reason = PENDING
        for key in affected:
            changes[key].append((heading, text, passage))
    return changes


def _single_substitution(policy, lines):
    """Only resolve an isolated, unqualified change. A later page alone
    establishes neither applicability nor precedence."""
    identifiers = policy.fields["policy_number"]
    if len(identifiers.entries) > 1 or identifiers.status == "review":
        return False
    markers = [i for i, (t, _) in enumerate(lines) if CHANGE.search(t) and not SECTION_END.fullmatch(t)]
    if len(markers) != 2 or markers[1] != markers[0] + 1 or not APPLIES.fullmatch(lines[markers[0]][0]):
        return False
    if any(QUALIFIED.search(t) for t, _ in lines):
        return False
    # Do not accept a clause with a qualification on the following line.
    end = markers[1] + 1
    return end == len(lines) or bool(SECTION_END.fullmatch(lines[end][0]))


def _changes_and_conditions(policy, lines):
    changes = _collect_changes(policy, lines)
    if not changes:
        return
    simple = _single_substitution(policy, lines)
    for key, clauses in changes.items():
        field = policy.fields.setdefault(key, PolicyField())
        if any(e.amendment_pending for e in field.entries):
            continue
        if simple and len(clauses) == 1:
            if len(field.entries) == 1 and field.entries[0].replaces:
                continue  # The second validation pass must not reapply the change.
            change = clauses[0][2].sources[0]
            # A generic label reader can also have picked up the change itself.
            prior = [e for e in field.entries if change not in e.sources]
            if len(prior) == 1:
                replacement = _replacement(key, prior[0], *clauses[0])
                if replacement:
                    field.entries = [replacement]
                    continue
        for original in field.entries:
            original.review_reason = PENDING
        for heading, text, passage in clauses:
            sources = list(passage.sources)
            if heading and heading is not passage:
                sources.extend(heading.sources)
            # Keep the complete wording when a number cannot be assigned safely.
            entry = next((e for e in field.entries if passage.sources[0] in e.sources), None)
            if entry is None:
                context = _claim_type(text) if key == "claim_requirements" else ""
                entry = Finding(value=text, sources=sources, context=context)
                field.entries.append(entry)
            else:
                entry.sources.extend(s for s in sources if s not in entry.sources)
            entry.amendment_pending = True
            entry.review_reason = PENDING


def check_document(policy, blocks):
    lines = [(" ".join(p.quote.split()), p) for group in blocks for p in group]
    _competing_values(policy, lines)
    _changes_and_conditions(policy, lines)


def check_risks(fields):
    """Keep a stated benefit separate from the financial terms that qualify it."""
    def scoped(field, key, general=False):
        return [e for e in fields[field].entries if (general and not e.context)
                or (field == "deductibles" and re.fullmatch(r"per[- ](?:claim|incident|event|loss|occurrence)", e.context, re.I))
                or any(m.lastgroup == key for m in TOPIC.finditer(e.context))]

    for key in COVERAGES:
        grants = [e for e in fields[key].entries if POSITIVE.match(e.value)]
        if not grants:
            continue
        limits = scoped("individual_coverage_limits", key, general=True) + fields["total_coverage_limit"].entries
        costs = scoped("deductibles", key, general=True)
        waits = scoped("waiting_periods", key, general=True)
        reason = ("Check which deductible or wait applies to this coverage."
                  if any(e.review_reason for e in costs + waits) else "")
        for limit in limits:
            cap = amount_identity("individual_coverage_limits", limit.value)
            if cap and not cap[1]:
                reason = "The policy lists coverage with a zero limit. Check what it pays."
                break
            if limit.review_reason or not cap or not cap[0]:
                reason = "Check which limit applies to this coverage."
                continue
            for cost in costs:
                if cost.value.lower() in ("none", "nil"):
                    continue
                amount = amount_identity("deductibles", cost.value)
                if cost.review_reason or not amount or amount[0] != cap[0] or amount[1] >= cap[1]:
                    reason = "Check how the deductible and limit apply to this coverage."
        if reason:
            for grant in grants:
                grant.review_reason = grant.review_reason or reason
