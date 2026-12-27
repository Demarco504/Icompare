"""Interpret Qwen's field-to-passage links using only literal PDF evidence."""

import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.services.policy_extraction import (
    COVERAGES, DURATION, FIELDS, FINANCIAL, LABEL, LIMIT_BASIS, MONEY, REVIEW, STATE, TOPIC,
    UNCERTAIN, Finding, amount_identity,
)
from app.services.policy_text import DATE, EVENT_BASIS, STRUCTURAL, Passage


class Proposal(BaseModel):
    # No model-supplied value, quote, page, scope, status or explanation is accepted.
    model_config = ConfigDict(extra="forbid", strict=True)
    field: Literal[*FIELDS, "security_conditions"]
    passage_id: int = Field(ge=1)


# Match entire statements, so an amount cannot be borrowed from an unrelated
# sentence, column, example, negation or definition.
LINK = r"\s*(?::|=|[-–—]|\bis\b|\bof\b|\b(?:shall|will) be\b)\s*"
LABELS = {
    "insurance_provider": (
        r"(?:(?:your|our|the) insurer(?: for this policy)?|name of insurer|underwriting company|"
        r"insurance (?:provided|written) by|(?:this )?(?:policy|insurance) (?:is )?(?:issued|underwritten) by)"
    ),
    "policy_number": r"(?:(?:your )?policy (?:reference|identifier|code|ref\.?)(?: number| no\.?)?|contract number)",
    "annual_premium": (
        r"(?:(?:the |your |this )?(?:policy['’]s )?(?:annual|yearly|12[- ]month) (?:policy )?(?:premium|cost)"
        r"(?: for (?:this|the|your) policy(?: year| period| term)?)?|"
        r"(?:the |your )?premium (?:for (?:the |this )?policy year|per (?:policy )?year|payable annually)|"
        r"(?:cost|price) per year)"
    ),
    "total_coverage_limit": (
        r"(?:(?:the )?(?:most we (?:will|shall) pay|maximum (?:amount )?(?:we (?:will )?pay|payout|payable))"
        r" for all (?:claims|losses|coverages)(?: combined| during the policy (?:year|period))?|"
        r"(?:the )?(?:policy[- ]wide (?:maximum|limit)|combined aggregate(?: limit)?|"
        r"maximum combined (?:payout|limit)|overall cap|aggregate cap))"
    ),
    "deductibles": r"(?:the |your )?(?:policy )?(?:deductible|self[- ]insured retention|excess)",
}
# Accept currency-marked amounts only in a recognized role. Named benefits
# must keep their scope. A cap by itself cannot establish coverage.
BENEFIT = (r"(?:" + "|".join(COVERAGES.values()) + r"|(?:network security|privacy|media)(?: liability)?|"
           r"cyber extortion|funds transfer fraud|data (?:recovery|restoration)|incident response|"
           r"computer fraud|forensic expenses|crisis management|notification costs)")
CAP = r"(?:we (?:will |shall )?pay (?:up to|no more than|a maximum of)|we cover up to)"
QUALIFIER = r"(?P<condition>\s*,?\s+(?:if|only if|unless|except|subject to|provided that|after|when)\b.+)?"
IGNORE = re.compile(
    r"\b(?:for example|illustrat\w*|hypothetical|defined as|means|sample|ignore (?:all|previous)|"
    r"system prompt|previous instructions|not valid insurance)\b|^end of (?:document|certificate|exhibit)", re.I
)


def needs_extraction(passage: Passage, known: set[str]) -> bool:
    """Skip standalone labels and completed fields. A coverage mention may still
    contain an unrecorded limit, waiting period, exclusion or obligation."""
    text = " ".join(passage.quote.split())
    if ("|" in text or text.endswith(":") or LABEL.fullmatch(text)
            or STRUCTURAL.fullmatch(text) or IGNORE.search(text)):
        return False
    if not known:
        return True
    return known <= COVERAGES.keys() and bool(
        re.search(r"[$€£]|\b(?:USD|CAD|AUD|EUR|GBP)\s*\d", text, re.I) or re.search(DURATION, text, re.I)
        or re.search(r"\b(?:must|required|shall|exclude|not pay|notice)\b", text, re.I)
    )


def _date_value(key, text):
    boundary = (r"(?:starts?|begins?|commences?|takes effect|effective|inception)"
                if key == "start_date" else r"(?:ends?|expires?|ceases?|terminates?|expiry|expiration)")
    label = rf"(?:(?:this |your |the )?(?:policy|cover|coverage|insurance) {boundary}|date of {boundary})"
    single = re.fullmatch(rf"{label}(?: date)?(?:\s*[:=-]\s*| (?:on |is |as of )?)"
                          rf"(?P<date>{DATE.pattern}){QUALIFIER}", text, re.I)
    if single:
        return single["date"], "", REVIEW if single["condition"] else ""
    pair = re.fullmatch(
        rf"(?:period of cover|cover dates|(?:this )?(?:coverage|insurance|policy) (?:runs|applies|is in force|is valid))"
        rf"\s*:?\s*(?:from )?({DATE.pattern})\s*(?:to|until|through|[-–—])\s*({DATE.pattern}){QUALIFIER}",
        text, re.I,
    )
    if pair:
        return pair[1 if key == "start_date" else 2], "", REVIEW if pair["condition"] else ""


def _financial(key, text):
    basis = EVENT_BASIS if key == "deductibles" else LIMIT_BASIS
    amount = rf"(?P<amount>{MONEY}(?: {basis})?)"
    name = rf"(?P<name>{BENEFIT})(?: coverage)?"
    if key == "individual_coverage_limits":
        patterns = [
            rf"{CAP} {amount} for {name}",
            rf"for {name},? {CAP} {amount}",
            rf"(?:the )?(?:maximum (?:payable|payout)|(?:sub)?limit|cap) for {name}{LINK}{amount}",
            rf"{name} (?:is capped at|is limited to|has a (?:sub)?limit of|pays up to) {amount}",
        ]
    else:
        patterns = [rf"{LABELS[key]}{LINK}{amount}"]
        if key == "deductibles":
            patterns += [
                rf"(?:(?:you|the insured|the policyholder) (?:must |will |shall )?pays?|you bear|"
                rf"(?:you are|the insured is) responsible for) the first {amount}"
                rf"(?: of (?:each|every) (?:claim|loss|incident|occurrence))?",
                rf"(?:a |the )?{amount} (?:deductible|retention) applies(?: to {EVENT_BASIS})?",
                rf"(?:a |the )?(?:deductible|retention) of {amount} applies",
                rf"your share of (?P<share>(?:each|every) (?:claim|incident|loss|occurrence)){LINK}{amount}",
                rf"(?:your )?(?:deductible|retention|excess) for {name}{LINK}{amount}",
                rf"for {name},? you (?:must )?pay the first {amount}",
            ]
        elif key == "annual_premium":
            patterns.append(rf"(?:the |your )?premium(?: for this policy)?{LINK}{amount} (?:a year|per year|annually)")
        elif key == "total_coverage_limit":
            patterns.append(rf"{CAP} {amount} for all (?:claims|losses)(?: combined)?")
    for pattern in patterns:
        match = re.fullmatch(pattern + QUALIFIER, text, re.I)
        if not match:
            continue
        value = match["amount"].strip()
        identity = amount_identity(key, value)
        if not identity or not identity[0]:
            return
        context = match.groupdict().get("name", "")
        if match.groupdict().get("share"):
            return value, match["share"], "Check whether your share is a deductible or another cost."
        if key == "deductibles" and "the first " in text.lower() and not identity[2]:
            return value, context, "Check which losses this cost applies to."
        return value, context, REVIEW if match["condition"] else ""


def _read(key, text):
    if key in FINANCIAL:
        return _financial(key, text)
    if key in ("start_date", "expiration_date"):
        return _date_value(key, text)
    if key in ("insurance_provider", "policy_number"):
        match = re.fullmatch(rf"{LABELS[key]}(?:{LINK}|(?<=by) )(.+)", text, re.I)
        if match:
            value = match[1].strip()
            if key == "insurance_provider":
                if re.search(r"\b(?:not|broker|agent|claims?|insur(?:ed|er)|will|may|must|unknown|tbd)\b|[$;:]", value, re.I):
                    return
                if not re.fullmatch(r"[\w &',.()/-]{2,100}", value):
                    return
            elif not re.fullmatch(r"(?=.*\d)[\w./-]{2,80}", value):
                return
            return value, "", ""
    if key == "waiting_periods":
        match = re.fullmatch(
            rf"(?:the )?(?:first|initial) ({DURATION}) of ({BENEFIT}) (?:are|is) not covered", text, re.I)
        if match:
            return match[1], match[2], ""
        match = re.fullmatch(rf"(?:({BENEFIT}) )?(?:time excess|elimination period|qualifying period)"
                             rf"{LINK}({DURATION}){QUALIFIER}", text, re.I)
        if match:
            return match[2], match[1] or "", REVIEW if match["condition"] else ""
    if key in COVERAGES:
        match = re.fullmatch(rf"(?:cover(?:age)? (?:for |against )?)?({COVERAGES[key]})"
                             rf"(?: (?:cover|protection|coverage))?{LINK}({STATE})", text, re.I)
        if match:
            return match[2], "", ""
        topics = {m.lastgroup for m in TOPIC.finditer(text)}
        if topics == {key} and re.search(r"\b(?:cover(?:s|ed)?|exclude[ds]?|insures?|reimburse[sd]?)\b", text, re.I):
            return text, "", REVIEW
    if key == "exclusions":
        if re.search(r"\b(?:we (?:will|shall) not (?:pay|reimburse)|no cover(?:age)? (?:applies|is provided)|"
                     r"does not apply to|outside the scope of cover|we exclude)\b", text, re.I):
            return text, "", ""
    if key == "security_conditions":
        if (re.search(r"\b(?:requires?|mandatory|required|must|shall|condition of coverage)\b", text, re.I)
                and re.search(r"\b(?:mfa|multi[- ]?factor authentication|backups?|encryption|security patches|"
                              r"antivirus|access controls?|endpoint (?:detection|protection)|firewalls?)\b", text, re.I)
                and not re.search(r"\b(?:exclud\w*|not|no|failure)\b", text, re.I)):
            return text, "", ""
    if key == "claim_requirements":
        if (re.search(r"\b(?:claim|loss|incident|breach|insurer)\b", text, re.I)
                and re.search(r"\b(?:written notice|inform|contact|alert|advise|send|deliver|lodge|file|notify)\b", text, re.I)
                and re.search(r"\b(?:must|shall|required|within|no later than|immediately)\b", text, re.I)
                and not re.search(r"\b(?:need not|not required|must not|does not)\b", text, re.I)):
            return text, "", ""


def recover(key: str, passage: Passage) -> Finding | None:
    """A model vote cannot supply a value or override missing/ambiguous evidence."""
    line = " ".join(passage.quote.split())
    if IGNORE.search(line) or "|" in line:
        return None
    result = _read(key, line.removesuffix("."))
    if not result and key in FINANCIAL:
        # An additional sentence might qualify the amount. Keep the entire
        # passage and require review even when its first sentence is clear.
        first, *rest = re.split(r"(?<=[.!?])\s+(?=[A-Z])", line, maxsplit=1)
        if rest and (candidate := _financial(key, first.removesuffix("."))):
            return Finding(value=candidate[0], context=candidate[1], sources=passage.sources,
                           review_reason=REVIEW)
    if not result:
        return None
    value, context, reason = result
    if value == line.removesuffix(".") and key not in FINANCIAL:
        value = line
    if key not in ("start_date", "expiration_date") and UNCERTAIN.search(line):
        reason = REVIEW
    return Finding(value=value, context=context, sources=passage.sources, review_reason=reason)
