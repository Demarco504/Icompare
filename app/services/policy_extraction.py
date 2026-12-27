"""Conservative, source-backed rules for English declarations and coverage schedules."""

from collections.abc import Iterable
from datetime import date, datetime
from decimal import Decimal
import re
from typing import Literal

from pydantic import BaseModel, Field, PrivateAttr, computed_field

from app.services.policy_text import DATE, EVENT_BASIS, ITEM, Passage, Source, passages


class Finding(BaseModel):
    value: str
    context: str = ""
    review_reason: str = ""
    sources: list[Source]
    deadlines: list[str] = Field(default_factory=list)
    ai_assisted: bool = Field(default=False, exclude_if=lambda value: not value)
    amendment_pending: bool = Field(default=False, exclude_if=lambda value: not value)
    replaces: str = Field(default="", exclude_if=lambda value: not value)
    # Recheck secondary readings independently when a model is requested.
    _secondary: bool = PrivateAttr(default=False)


class PolicyField(BaseModel):
    entries: list[Finding] = Field(default_factory=list)

    @computed_field
    @property
    def status(self) -> Literal["confirmed", "review", "missing"]:
        if not self.entries:
            return "missing"
        if any(item.review_reason for item in self.entries):
            return "review"
        return "confirmed"


COVERAGES = {
    "ransomware": r"ransomware(?: attacks?)?(?:\s*/\s*cyber extortion)?",
    "data_breach": r"data[ -]breach(?: response)?",
    "business_interruption": r"business[ -]interruption(?: loss)?",
    "social_engineering_fraud": r"social[ -]engineering(?: fraud)?(?:\s*/\s*funds transfer fraud)?",
}
LABELS = {
    "insurance_provider": r"insurance (?:provider|company|carrier)|insurer|carrier|issuing company|underwritten by|issued by",
    "policy_number": r"policy\s*(?:number|no\.?|#|id)",
    "start_date": r"(?:policy )?(?:effective from|(?:effective|start|inception)(?: date)?)",
    "expiration_date": (
        r"(?:policy )?(?:(?:expiration|expiry)(?: date)?|end date|expires(?: on)?)|"
        r"policy end(?! of\b)|end of (?:the )?(?:policy (?:term|period)|coverage period)|"
        rf"end(?=$|\s*[:=]|\s+{DATE.pattern})"
    ),
    "period": r"policy (?:period|term|dates)|period of insurance|coverage period",
    "annual_premium": r"(?:total )?(?:annual|annualized|yearly) (?:policy )?premium|premium \((?:annual|yearly)\)",
    "premium": r"(?:total )?(?:policy )?premium",
    "total_coverage_limit": (
        r"(?:total|overall|policy|annual|maximum)(?: policy)?(?: coverage| liability)?"
        r"(?: aggregate)? limits?(?: of (?:liability|insurance))?|"
        r"(?:policy |annual |total )?aggregate(?:(?: policy)? limit(?: of (?:liability|insurance))?)?|"
        r"limit of (?:liability|insurance) \(aggregate\)|total coverage|policy maximum"
    ),
    "limit": r"limit of (?:liability|insurance)|coverage limit",
    "deductibles": r"(?:policy )?(?:deductibles?|self[ -]insured retention|retention|sir)",
    "waiting_periods": r"(?:time )?waiting periods?|time deductible",
    "individual_coverage_limits": (
        r"(?:individual )?coverage limits(?: and sub[ -]?limits)?|sub[ -]?limits|limits by coverage|"
        r"limits of (?:liability|insurance)|(?:schedule of (?:coverages?|limits)|policy benefits|"
        r"coverage (?:schedule|breakdown|summary)|coverages? and (?:sub)?limits)(?=:|$)"
    ),
    "security_conditions": r"(?:(?:minimum|required|cyber|network) )?security (?:conditions|requirements|controls|obligations|safeguards)|protective safeguards",
    "exclusions": r"(?:(?:general|policy|coverage) )?exclusions?|what (?:is not|we do not) cover(?:ed)?",
    "claim_requirements": (
        r"claims? (?:reporting(?: requirements?| procedures?| deadlines?)?|requirements?(?: and deadlines)?|"
        r"deadlines?|notification|notice|conditions|procedures?)|"
        r"notice of (?:a )?claims?|reporting (?:a )?claims?|how to (?:file|report) a claim|"
        r"duties in the event of (?:a )?loss|claims(?=:|$)"
    ),
}
FIELDS = tuple(k for k in LABELS if k not in ("period", "premium", "limit", "security_conditions")) + tuple(COVERAGES)
PROVISIONS = {"exclusions", "claim_requirements", "security_conditions"}
LABEL = re.compile(
    r"^(?:" + "|".join(f"(?P<{k}>{v})" for k, v in LABELS.items()) + r")(?=$|[\s:=|.\-–—]|(?<=#))", re.I
)
TOPIC = re.compile(r"\b(?:" + "|".join(f"(?P<{k}>{v})" for k, v in COVERAGES.items()) + r")\b", re.I)
INLINE = re.compile(
    r"(?<=\S)(?:\s*[|;]\s*|\s{2,}|\t|(?<=\d) )(?=(?:" + "|".join([*LABELS.values(), *COVERAGES.values()])
    + r")(?: coverage)?\s*[:=])", re.I
)
SEPARATOR = re.compile(r"^\s*(?:(?:[:=|–—-]|\.{2,}|is\b)\s*)?", re.I)
UNCERTAIN = re.compile(
    r"\b(?:if|may|might|unless|except|excluding|subject to|optional|conditional|proposed|estimate[ds]?|"
    r"illustration|for example|sample|pending|tbd|to be determined|see|refer to|varies|available|"
    r"endorsement|only when|provided that|not (?:stated|listed|provided here|specified)|"
    r"unknown|up to and including)\b|\?", re.I
)
MONEY = r"(?:(?:USD|CAD|AUD|EUR|GBP)\s*)?[$€£]?\s*\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:million|thousand|[mk])\b)?"
# These phrases also start with "premium". Keep them out of annual premium
# conflicts and let the comparison show their own period or billing terms.
PERIODIC_PREMIUM = re.compile(
    rf"(?:(?:(monthly|quarterly) (?:policy )?premium|(?:policy )?premium \((monthly|quarterly)\))"
    rf"\s*(?::|=|is)?\s*({MONEY})|(?:policy )?premium\s*(?::|=|is)?\s*({MONEY})"
    r"(?:\s+(?:per |a )?|\s*/\s*)(month|quarter|year|monthly|quarterly|annually))\.?", re.I
)
PAYMENT_TERM = re.compile(
    r"^(?:(?:premium )?(?:billing|payment|install?ments?) "
    r"(?:terms|frequency|plan|schedule|options?|method|due|mode|amounts?)\b|"
    r"(?:annual |quarterly |monthly )?(?:premium )?(?:billing|payments?|install?ments?)\s*[:=]|"
    r"(?:the |your )?(?:policy )?premium (?:is )?(?:due|payable|paid|billed)\b|"
    r"(?:payable|billed) (?:monthly|quarterly|annually|in )|"
    r"\d+ (?:equal )?(?:monthly |quarterly )?install?ments?\b)", re.I
)
DURATION = (r"(?:\d+(?:\.\d+)?|(?:one|two|three|four|six|eight|ten|twelve|twenty-four|forty-eight|"
            r"seventy-two|thirty|sixty|ninety)(?: \(\d+\))?)[ -]*(?:(?:business|calendar|consecutive) )?"
            r"(?:hours?|hrs?|days?|minutes?|weeks?|months?)\b")
LIMIT_BASIS = rf"(?:{EVENT_BASIS}|(?:in the |annual )?aggregate|per policy (?:year|period))"
LIMIT_AMOUNT = rf"{MONEY}(?: {LIMIT_BASIS})?"
DEDUCTIBLE_AMOUNT = rf"(?:{MONEY}%?|none|nil)(?: {EVENT_BASIS})?"
NEGATIVE_STATE = r"(?:not (?:included|covered|provided|purchased|insured)|excluded|no|declined)"
POSITIVE_STATE = r"(?:included|covered|provided|yes)"
STATE = rf"(?:{NEGATIVE_STATE}|{POSITIVE_STATE})"
NEGATIVE = re.compile(rf"^{NEGATIVE_STATE}\b", re.I)
GRANT_NAME = rf"(?:{TOPIC.pattern}|cyber extortion)"
POSITIVE = re.compile(rf"^(?:{POSITIVE_STATE}\b|{GRANT_NAME} covers )", re.I)
# A statement of cover needs a named subject, a benefit and a specific cap.
# A cap by itself, a condition, or an extortion reference without a link to
# ransomware is not a grant. Keep the complete sentence as the finding.
GRANT = re.compile(
    rf"^(?P<name>{GRANT_NAME}) covers (?P<benefit>[\w ,'-]{{2,240}}) up to "
    rf"(?P<cap>{MONEY})\.?$", re.I
)
QUALIFIED_GRANT = re.compile(
    r"\b(?:not|no|never|except|excludes?|only|without|subject|unless|if|provided|"
    r"excluding|uncovered|optional|conditional|when|following|until|before|after)\b", re.I
)
WAIT_TERM = rf"(?:{DURATION} (?:waiting period|of downtime)|waiting period of {DURATION})"
TIMING = re.compile(
    rf"^(?:begins|starts|applies|takes effect|covered|provided) (?:after|following) "
    rf"(?:a |an |the )?{WAIT_TERM}\.?$", re.I
)
TOPIC_LABEL = re.compile(rf"(?:{TOPIC.pattern})(?: coverage| protection)?\s*[:=-]?", re.I)
BENEFIT_LABEL = re.compile(
    rf"^(?P<name>(?:{TOPIC.pattern})(?:\s*(?:/|&|and )\s*[\w -]{{2,50}}?(?=\s*[:|–—-]))?|"
    r"(?:network security|media|privacy)(?: liability)?|cyber extortion|funds transfer fraud|"
    r"data (?:recovery|restoration)|[\w&/(),.' -]{2,65}?(?= (?:coverage|protection)\b))"
    r"(?: coverage| protection)?\b", re.I
)
LIMIT_TERM = re.compile(
    rf"(?:(?P<grant>included|covered|yes)\s*(?:[,(:–—-]\s*)?)?"
    rf"(?:(?:with (?:a )?)?(?:coverage )?(?:sub[ -]?)?limit(?: of (?:insurance|liability))?"
    rf"(?: of| is)?\s*[:=–—-]?\s*|limited to )?(?:up to )?"
    rf"(?P<amount>{LIMIT_AMOUNT})(?: (?:sub[ -]?)?limit)?\)?\.?", re.I
)
CURRENCY = re.compile(r"[$€£]|USD|CAD|AUD|EUR|GBP", re.I)
LIMIT_CONDITION = re.compile(
    rf"[,;]?\s+(?=(?:subject to|only if|provided that|unless|if|"
    rf"(?:after|following) (?:a |an |the )?{WAIT_TERM})\b)", re.I
)
SCOPED_LISTS = {
    "individual_coverage_limits": LIMIT_AMOUNT,
    "deductibles": DEDUCTIBLE_AMOUNT,
    "waiting_periods": rf"(?:{DURATION}|none)",
}
SCOPE = re.compile(
    r"^(?P<name>[\w&/(),.' -]{2,70}?)\s+(?P<kind>sub[ -]?limit|limit(?: of liability)?|"
    r"deductible|retention|waiting period|time deductible)\b", re.I
)
REVIEW = "Check the wording in the PDF."
INCOMPLETE_EXCLUSIONS = "Some exclusions may be missing. Check the full list in the PDF."
CONTINUED = re.compile(r"[-–—:( ]*(?:continued|cont['’]?d)(?: on (?:the )?next page)?[).: ]*", re.I)
CONFLICT = "The PDF gives different values. Check which one applies."
# Keep partial dates and explicit placeholders for review. Arbitrary text following
# a date label is not evidence for a competing policy date.
UNRESOLVED_DATE = re.compile(
    r"\b(?:tbd|tba|unknown|pending|to be (?:determined|confirmed)|see (?:schedule|declarations)|"
    r"not (?:specified|stated|listed)|\d{1,4}[-./]\d{1,2}(?:[-./]\d{1,4})?|"
    r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,4})\b", re.I
)
CLAIM_STEPS = {
    "Proof of loss": r"proof of loss|sworn (?:statement|proof)",
    "Cooperation": r"cooperat(?:ion|e)|assist (?:us|the insurer)",
    "Consent": r"consent|prior approval",
    "Documents": r"(?:provide|keep|submit|preserve|retain) (?:all )?(?:records|documents|evidence|receipts)",
    "Notice": r"notify|notice|notif(?:y|ication|ied)|report(?:ing|ed)?",
    "Filing": r"file|filing|submit",
}
DEADLINE = re.compile(
    rf"\b(?:(?:no later than|within|not later than|in|at least) (?:{DURATION}|{DATE.pattern})|"
    rf"(?:by|before|on or before) {DATE.pattern}|immediately|promptly|without delay|"
    rf"as soon as (?:reasonably )?(?:possible|practicable)|{DURATION} (?=after|from|following|before))\b", re.I
)
PROMPT_LIMIT = re.compile(
    rf"\b(?:as soon as (?:reasonably )?(?:possible|practicable)|promptly|without delay)"
    rf"(?:,? (?:and|but))? (?:no later than|not later than|within) {DURATION}\b", re.I
)


def _distinct_deadlines(entry):
    # Prompt notice plus a hard cap is one duty. Retain both instructions
    # in the evidence and compare the actual time limits across all notices.
    if len(entry.deadlines) == 2 and PROMPT_LIMIT.search(entry.value):
        return entry.deadlines[1:]
    return entry.deadlines


def _date(value: str) -> date | None:
    """Only interpret a numeric date if its order is unambiguous."""
    value = re.sub(r"(?<=\d)(?:st|nd|rd|th)\b", "", value.strip(" ."), flags=re.I)
    value = re.sub(r"(?<=[a-z])\.", "", value, flags=re.I)
    value = re.sub(r"\bSept\b", "Sep", value, flags=re.I)
    value = value.replace(",", "").replace("/", "-").replace(".", "-")
    formats = ["%Y-%m-%d", "%B %d %Y", "%b %d %Y", "%d %B %Y", "%d %b %Y"]
    match = re.fullmatch(r"(\d{1,2})-(\d{1,2})-\d{4}", value)
    if match:
        a, b = map(int, match.groups())
        if a <= 12 and b <= 12 and a != b:
            return None
        formats.append("%d-%m-%Y" if a > 12 else "%m-%d-%Y")
    for fmt in formats:
        try:
            return datetime.strptime(value, fmt).date()
        except ValueError:
            pass
    return None


def _reason(key: str, value: str) -> str:
    if key in ("start_date", "expiration_date"):
        return "" if _date(value) else "Check the date and its format."
    if UNCERTAIN.search(value) or value.lower() in {"n/a", "unknown", "-", "none stated"}:
        return REVIEW
    if key == "policy_number":
        valid = re.fullmatch(r"(?=[^\n]*\d)[\w./-]{2,80}", value)
    elif key == "insurance_provider":
        valid = (len(value) <= 100 and any(c.isalpha() for c in value)
                 and not re.search(r"[:;|$?]|\b(?:and/or|or|insured|broker|agent|none|must|shall|will|"
                                   r"agrees|has|does|can|means|unknown|address|phone)\b", value, re.I))
    elif key in PROVISIONS:
        valid = len(value) > 2
    elif key in COVERAGES:
        valid = (re.fullmatch(rf"{STATE}\.?", value, re.I) or _coverage_timing(value) or GRANT.fullmatch(value)
                 or (POSITIVE.match(value) and LIMIT_TERM.fullmatch(value)))
    elif key == "waiting_periods":
        valid = re.fullmatch(rf"(?:{DURATION}|none|no waiting period)\.?", value, re.I)
    elif key == "deductibles":
        valid = re.fullmatch(rf"{DEDUCTIBLE_AMOUNT}\.?", value, re.I)
    elif key == "individual_coverage_limits":
        valid = re.fullmatch(rf"{LIMIT_AMOUNT}\.?", value, re.I)
    else:
        valid = re.fullmatch(
            rf"{MONEY}(?: (?:per |each |in the )?(?:claim|event|occurrence|incident|loss|aggregate|annually))?\.?",
            value, re.I,
        )
    return "" if valid else REVIEW


# A schedule is read only when both the header and the row account for all columns.
COLUMNS = {
    "individual_coverage_limits": r"(?:coverage )?(?:amount|(?:sub[ -]?)?limits?(?: of (?:liability|insurance))?)",
    "deductibles": r"deductible|retention",
    "waiting_periods": r"waiting period",
    "state": r"status|included|covered",
}
COLUMN = re.compile("|".join(f"(?P<{k}>{v})" for k, v in COLUMNS.items()), re.I)
CELL = re.compile(rf"\s+(?P<value>{DURATION}|{STATE}|{LIMIT_AMOUNT}%?|none|n/a|[-—])$", re.I)


def _columns(line: str) -> list[str]:
    match = re.match(r"(?:coverage(?: type| part| name| category)?|insuring agreement|benefit|protection)\b", line, re.I)
    if not match:
        return []
    rest = line[match.end():].strip(" |\t")
    keys = []
    while rest:
        column = COLUMN.match(rest)
        if not column or column.lastgroup in keys:
            return []
        keys.append(column.lastgroup)
        rest = rest[column.end():].strip(" |\t")
    return keys


def _cells(line: str, columns: list[str]) -> list[str]:
    cells = [v.strip() for v in line.strip("|").split("|")]
    if len(cells) > 1:
        return cells if len(cells) == len(columns) + 1 else []
    values = []
    for _ in columns:
        match = CELL.search(line)
        if not match:
            return []
        values.insert(0, match["value"].strip())
        line = line[:match.start()].rstrip()
    if not line or re.search(r"[$€£\d]|[:=]", line):
        return []
    return [line, *values]


def _waiting(value: str, context: str) -> tuple[str, str] | None:
    """A duration must follow the waiting label directly or an explicit scope."""
    if re.fullmatch(r"none|no waiting period|n/a", value, re.I):
        return value, context
    scoped = re.match(r"^(?:for |applicable to )?([\w&/(). -]{2,65}?)\s*[:|–—]\s*", value, re.I)
    if scoped:
        context, value = scoped[1].strip(" ()"), value[scoped.end():]
    match = re.match(rf"(?:(?:of|is|means|the first|shall be) )*({DURATION})", value, re.I)
    if not match:
        return None
    scope = re.match(r" (?:for|applies to) ([^.;:]+)", value[match.end():], re.I)
    if scope and not context:
        context = scope[1]
    return match[1], context


def _claim_type(value: str) -> str:
    for name, pattern in CLAIM_STEPS.items():
        if re.search(rf"\b(?:{pattern})\b", value, re.I):
            return name
    return "Other requirements"


def _coverage_tail(line: str, topic: re.Match) -> str:
    tail = re.sub(r"^\s*(?:coverage|protection)\b", "", line[topic.end():], flags=re.I)
    return SEPARATOR.sub("", tail)


def _coverage_timing(line: str) -> str | None:
    topic = TOPIC.match(line)
    tail = _coverage_tail(line, topic) if topic else line
    if TIMING.fullmatch(tail):
        return re.search(DURATION, tail, re.I)[0]
    return None


def _coverage_conflicts(entries: list[Finding]):
    """Compare inclusion with exclusion and timing with timing."""
    positive, negative, timings = [], [], {}
    for entry in entries:
        duration = _coverage_timing(entry.value)
        if duration:
            timings.setdefault(duration.casefold().replace("-", " "), []).append(entry)
        if NEGATIVE.match(entry.value):
            negative.append(entry)
        elif POSITIVE.match(entry.value) or duration:
            positive.append(entry)
    if len(timings) > 1:
        for group in timings.values():
            for entry in group:
                entry.review_reason = "Check when this coverage starts."
    if positive and negative:
        for entry in positive + negative:
            entry.review_reason = CONFLICT


FINANCIAL = {"annual_premium", "total_coverage_limit", "individual_coverage_limits", "deductibles"}


def amount_identity(key: str, value: str):
    """Independently check currency, grouping, precision and basis. Never round a PDF value."""
    basis = {
        "annual_premium": "annually",
        "total_coverage_limit": LIMIT_BASIS,
        "individual_coverage_limits": LIMIT_BASIS,
        "deductibles": EVENT_BASIS,
    }[key]
    match = re.fullmatch(
        r"(?:(USD|CAD|AUD|GBP|EUR)\s*)?([$£€])?\s*"
        r"(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*(million|thousand|m|k|%)?"
        rf"(?: ({basis}))?", value.casefold().removesuffix("."), re.I,
    )
    if not match:
        return None
    code, sign, whole, fraction, unit, scope = match.groups()
    if code and sign and sign != {"eur": "€", "gbp": "£"}.get(code, "$"):
        return None
    if unit == "%" and (code or sign or key != "deductibles"):
        return None
    digits = whole.replace(",", "") + (fraction or "").lstrip(".")
    shift = {"million": 6, "m": 6, "thousand": 3, "k": 3}.get(unit, 0)
    places = len((fraction or "").lstrip(".")) - shift
    if places > 2 or len(digits) > 24:
        return None
    number = Decimal(digits).scaleb(-places)
    if unit == "%" and number > 100:
        return None
    currency = code or sign or ("%" if unit == "%" else "")
    scope = re.sub(r"^(?:for )?each ", "per ", scope or "")
    return currency, number, scope.removeprefix("in the ")


def _identity_value(key: str, value: str):
    """Match equivalent formats while retaining the original value and every source."""
    if key in ("start_date", "expiration_date"):
        return _date(value) or value.casefold()
    if key in FINANCIAL:
        return amount_identity(key, value) or value.casefold()
    if key == "waiting_periods":
        return re.sub(r"(?<=\d)[ -](hour|minute|day|week|month)s?$", r" \1", value.casefold())
    return value.casefold()


class _Policy:
    def __init__(self, existing=None):
        self.fields = ({k: v.model_copy(deep=True) for k, v in existing.items()} if existing
                       else {key: PolicyField() for key in FIELDS})
        self.seen = {(key, e.context.casefold(), _identity_value(key, e.value)): e
                     for key, field in self.fields.items() for e in field.entries}
        self.limit_mentions = {}
        self.exclusions_open = False
        self.exclusions_unclear = False
        self.exclusion_number = None
        self.more_exclusions = False

    def add(self, key: str, value: str, source: Passage, context: str = "", reason: str = "",
            *, assisted: bool = False):
        value = value.strip()
        if not value or value in {"-", "—", "–"}:
            return
        if key == "deductibles":
            if re.search(r"\b(?:means|defined|definition|refers to)\b|^period\b", value, re.I):
                return
            basis = re.fullmatch(rf"\(([^()]+)\)\s*[:–—-]?\s*({MONEY}%?)", value, re.I)
            if basis and not context:
                context, value = basis.groups()
            value = re.sub(r"^of\s+", "", value, flags=re.I)
            if not re.match(rf"^(?:{MONEY}\b|none\b|nil\b|n/a\b)", value, re.I):
                return
        if key == "individual_coverage_limits":
            if not re.match(rf"^(?:{MONEY}\b|none\b|nil\b|zero\b|n/a\b|{STATE}\b)", value, re.I):
                return
        if key == "waiting_periods":
            waiting = _waiting(value, context)
            if not waiting:
                return
            if UNCERTAIN.search(value) or len(re.findall(DURATION, value, re.I)) > 1:
                reason = REVIEW
            else:
                value, context = waiting
        if key == "claim_requirements":
            context = _claim_type(value)
            if context == "Other requirements":
                context = _claim_type(source.sources[0].heading or source.quote)
        identity = key, context.casefold(), _identity_value(key, value)
        reason = reason or _reason(key, value)
        if identity in self.seen:
            previous = self.seen[identity]
            for part in source.sources:
                if part not in previous.sources:
                    previous.sources.append(part)
            if assisted and previous._secondary:
                previous.ai_assisted = True
            previous.review_reason = previous.review_reason or reason
            return
        entry = Finding(value=value, context=context, sources=source.sources, review_reason=reason,
                        ai_assisted=assisted)
        if key == "claim_requirements":
            entry.deadlines = [match[0].strip() for match in DEADLINE.finditer(value)]
            if not entry.deadlines and re.fullmatch(DURATION, value, re.I):
                entry.deadlines.append(value)
        self.seen[identity] = entry
        if key == "security_conditions" and key not in self.fields:
            self.fields[key] = PolicyField()
        self.fields[key].entries.append(entry)

    def finish(self, pages: dict[int, str], blocks) -> dict[str, PolicyField]:
        # The document checks reuse this module's field readers and the strict
        # narrative reader. Import after both sets of rules have been defined.
        from app.services.policy_safeguards import check_document, check_risks
        check_document(self, blocks)
        # When the declarations link these terms, qualifications and
        # exclusions using just the alias must also follow the grant.
        paired = any(re.search(r"\bransomware(?: attacks?)?\s*/\s*cyber extortion\b", e.context, re.I)
                     for e in self.fields["individual_coverage_limits"].entries)
        if paired:
            known = [s for e in self.fields["ransomware"].entries for s in e.sources]
            for group in blocks:
                for block in group:
                    text = _clean(block.quote)
                    if (re.search(r"\bcyber extortion\b", text, re.I)
                            and not re.search(r"\bransomware\b", text, re.I)
                            and block.sources[0] not in known):
                        self.add("ransomware", text, block, reason="Check the cyber extortion terms.")
        for key, sources in self.limit_mentions.items():
            entries = self.fields[key].entries
            if not entries or any(NEGATIVE.match(e.value) for e in entries):
                for source in sources:
                    self.add(key, source.quote, source, reason="This detail alone does not confirm coverage.")
        for key, field in self.fields.items():
            field.entries = [entry for entry in field.entries if _supported(key, entry, pages)]
        if self.exclusions_unclear or self.more_exclusions:
            for entry in self.fields["exclusions"].entries:
                entry.review_reason = entry.review_reason or INCOMPLETE_EXCLUSIONS
        claims = self.fields["claim_requirements"].entries
        steps = ["Notice", "Filing", "Proof of loss", "Documents", "Cooperation", "Consent", "Other requirements"]
        claims.sort(key=lambda e: steps.index(e.context))
        for step in steps:
            entries = [e for e in claims if e.context == step and e.deadlines]
            if len({d.casefold() for e in entries for d in _distinct_deadlines(e)}) > 1:
                for entry in entries:
                    entry.review_reason = "Check which deadline applies to this step."
        for key, field in self.fields.items():
            if key in PROVISIONS:
                continue
            if key in COVERAGES:
                _coverage_conflicts(field.entries)
                continue
            if key == "individual_coverage_limits":
                order = {}
                for entry in field.entries:
                    order.setdefault(entry.context.casefold(), len(order))
                    topic = TOPIC.fullmatch(entry.context)
                    amount = amount_identity(key, entry.value)
                    if topic and amount and amount[1] > 0:
                        for item in self.fields[topic.lastgroup].entries:
                            if NEGATIVE.match(item.value):
                                item.review_reason = entry.review_reason = CONFLICT
                field.entries.sort(key=lambda e: order[e.context.casefold()])
            groups = {}
            for entry in field.entries:
                amount = amount_identity(key, entry.value) if key == "individual_coverage_limits" else None
                groups.setdefault((entry.context.casefold(), amount[2] if amount else ""), []).append(entry)
            for group in groups.values():
                if len(group) > 1:
                    for entry in group:
                        if not entry.amendment_pending:
                            entry.review_reason = CONFLICT
        starts, ends = self.fields["start_date"].entries, self.fields["expiration_date"].entries
        if len(starts) == len(ends) == 1:
            start, end = _date(starts[0].value), _date(ends[0].value)
            if start and end and start >= end:
                starts[0].review_reason = ends[0].review_reason = "Check the order of these dates."
        check_risks(self.fields)
        return self.fields

    def labeled(self, key: str, value: str, source: Passage):
        if key in ("period", "start_date", "expiration_date"):
            # An issue, print or retroactive date is not a policy boundary.
            value = re.split(r"\b(?:issued|printed|issue date|retroactive date|date of issue)\b", value,
                             maxsplit=1, flags=re.I)[0].strip()
            dates = list(DATE.finditer(value))
            if not dates:
                if not UNRESOLVED_DATE.search(value):
                    return
                if key == "period":
                    for field in ("start_date", "expiration_date"):
                        self.add(field, value, source, reason="Check the start and end dates.")
                elif not re.search(r"\b(?:defined|means|definition)\b", value, re.I):
                    self.add(key, value, source, reason="Check the date and its format.")
                return
            if len(dates) == 1:
                if key == "period":
                    if re.match(r"^(?:to|until|through|ends?|expires?)\b", value, re.I):
                        key = "expiration_date"
                    elif re.match(r"^(?:from|starts?|effective)\b", value, re.I) or re.search(
                            r"(?:\bto|through|until|[-–—])$", value, re.I):
                        key = "start_date"
                    else:
                        self.add("start_date", value, source, reason="Only one date was found. Check the policy period.")
                        return
                surrounding = value[:dates[0].start()] + value[dates[0].end():]
                self.add(key, dates[0][0], source, reason=REVIEW if UNCERTAIN.search(surrounding) else "")
                return
            between = value[dates[0].end():dates[1].start()]
            if len(dates) == 2 and key != "expiration_date" and (
                key == "period" or re.search(r"\b(?:to|until|through|expires|expiration)\b|[-–—]", between, re.I)
            ):
                reason = REVIEW if UNCERTAIN.search(value) else ""
                self.add("start_date", dates[0][0], source, reason=reason)
                self.add("expiration_date", dates[1][0], source, reason=reason)
            else:
                for field in (("start_date", "expiration_date") if key == "period" else (key,)):
                    self.add(field, value, source, reason="Check which date applies.")
        elif key == "premium":
            self.add("annual_premium", value, source, reason="Check whether this is the yearly cost.")
        elif key == "limit":
            self.add("total_coverage_limit", value, source, reason="Check whether this limit applies to the whole policy.")
        else:
            self.add(key, value, source)

    def named_limit(self, line: str, source: Passage) -> bool:
        """Read a named benefit outside a table only when its whole value is a limit."""
        label = BENEFIT_LABEL.match(line)
        if not label:
            return False
        name, tail = label["name"], _value(line, label)
        if re.search(r"\b(?:cost of|price of|premium|deductible|retention|fee|paid|payment)\b", name, re.I):
            return False
        terms = LIMIT_CONDITION.split(tail, maxsplit=1)
        match = LIMIT_TERM.fullmatch(terms[0])
        if not match or not CURRENCY.match(match["amount"]):
            return False
        condition = terms[1] if len(terms) > 1 else ""
        reason = REVIEW if UNCERTAIN.search(condition) else ""
        self.add("individual_coverage_limits", match["amount"], source, name, reason)
        topic = TOPIC.fullmatch(name)
        if condition:
            if topic:
                self.add(topic.lastgroup, line, source, "Coverage conditions", REVIEW)
            wait = re.search(WAIT_TERM, condition, re.I)
            if wait:
                duration = re.search(DURATION, wait[0], re.I)[0]
                self.add("waiting_periods", duration, source, name, reason)
            return True
        if topic:
            if match["grant"]:
                self.add(topic.lastgroup, tail, source)
            else:
                self.limit_mentions.setdefault(topic.lastgroup, []).append(source)
        return True

    def grant(self, line: str, source: Passage) -> bool:
        grant = GRANT.fullmatch(line)
        if not grant or not CURRENCY.match(grant["cap"]):
            return False
        name, value, benefit = grant["name"], grant["cap"], grant["benefit"]
        topic = TOPIC.fullmatch(name)
        key = topic.lastgroup if topic else "ransomware"
        if not topic:
            # Link an alias only when the schedule itself pairs the risks.
            links = [e for e in self.fields["individual_coverage_limits"].entries
                     if re.fullmatch(COVERAGES["ransomware"], e.context, re.I)
                     and "cyber extortion" in e.context.casefold()]
            if not links:
                return False
            name = links[0].context
            source = Passage(source.sources + [s for entry in links for s in entry.sources])
        timing = re.search(rf", after (?:an? )?({DURATION}) waiting period,?$", benefit, re.I)
        if timing and key == "business_interruption":
            self.add("waiting_periods", timing[1], source, name)
            benefit = benefit[:timing.start()]
        reason = REVIEW if QUALIFIED_GRANT.search(benefit) or TOPIC.search(benefit) else ""
        self.add("individual_coverage_limits", value, source, name, reason)
        self.add(key, line, source, reason=reason)
        return True

    def coverage(self, line: str, source: Passage, *, mention_only: bool = False):
        if not mention_only and re.match(rf"{GRANT_NAME} covers ", line, re.I):
            # Split only between independent grants. A trailing condition
            # belongs to the grant and prevents unconditional confirmation.
            statements = re.split(r"(?<=[.!?])\s+(?=(?:ransomware|cyber extortion|data[ -]breach|"
                                  r"business[ -]interruption|social[ -]engineering)\b)", line, flags=re.I)
            for statement in statements:
                if not self.grant(statement, source):
                    self.coverage(statement, source, mention_only=True)
            return
        for topic in TOPIC.finditer(line):
            tail = _coverage_tail(line, topic)
            if mention_only:
                self.add(topic.lastgroup, line, source, reason="Check how this wording affects coverage.")
            elif (not topic.start() and not UNCERTAIN.search(line)
                  and re.fullmatch(r"(?:, [\w ,'-]+)?\s*(?:is|are) (?:expressly )?excluded\.?", line[topic.end():], re.I)
                  and not re.search(r"\b(?:not|unless|only|and not|except)\b", line, re.I)):
                self.add(topic.lastgroup, re.search(r"excluded\.?$", line, re.I)[0].rstrip("."), source)
            elif not topic.start() and TIMING.fullmatch(tail):
                self.add(topic.lastgroup, line, source, "Coverage conditions")
            elif not topic.start() and re.match(r"(?:applies|begins|starts|takes effect|covered (?:if|when))\b", tail, re.I):
                self.add(topic.lastgroup, line, source, "Coverage conditions", REVIEW)
            elif not topic.start() and re.fullmatch(r"excluded\s*[-–—]\s*no coverage\.?", tail, re.I):
                self.add(topic.lastgroup, tail.split()[0], source)
            elif not topic.start() and re.match(STATE + r"\b", tail, re.I):
                self.add(topic.lastgroup, tail, source)
            elif not topic.start() and not tail:
                self.add(topic.lastgroup, line, source, reason="A heading alone does not confirm coverage.")
            elif not topic.start() and re.match(r"(?:sub[ -]?limit|limit|waiting period|deductible|retention)\b", tail, re.I):
                self.limit_mentions.setdefault(topic.lastgroup, []).append(source)
            else:
                self.add(topic.lastgroup, line, source, reason="A mention alone does not confirm coverage.")

    def schedule_row(self, cells: list[str], columns: list[str], source: Passage):
        name = cells[0]
        topic = TOPIC.search(name)
        values = dict(zip(columns, cells[1:]))
        if re.fullmatch(LABELS["total_coverage_limit"], name, re.I):
            self.add("total_coverage_limit", values.get("individual_coverage_limits", ""), source)
            return
        excluded_with_limit = (
            re.match(r"not |no\b|excluded|declined", values.get("state", ""), re.I)
            and re.search(r"[1-9]", values.get("individual_coverage_limits", ""))
        )
        for key, value in zip(columns, cells[1:]):
            if key == "state":
                if topic:
                    if TOPIC_LABEL.fullmatch(name):
                        self.add(topic.lastgroup, value, source, reason=REVIEW if excluded_with_limit else "")
                    else:
                        self.coverage(name, source, mention_only=True)
            else:
                self.add(key, value, source, name, REVIEW if excluded_with_limit else "")
        if topic and "state" not in columns:
            self.limit_mentions.setdefault(topic.lastgroup, []).append(source)


def _clean(line: str) -> str:
    line = re.sub(r"(?<=\w)-\r?\n[ \t]*(?=[a-z])", "", line)
    line = ITEM.sub("", " ".join(line.split()))
    return re.sub(r"^section\s+(?:\d+|[ivxl]+|[a-z])\s*[:.–—-]?\s+", "", line, flags=re.I)


def _value(line: str, match: re.Match) -> str:
    return SEPARATOR.sub("", line[match.end():]).strip()


def _list_item(policy: _Policy, key: str, line: str, source: Passage) -> bool:
    """Read an amount or duration under an explicit heading, retaining its scope."""
    pattern = SCOPED_LISTS[key]
    if re.fullmatch(pattern, line, re.I):
        policy.add(key, line, source)
        return True
    pair = re.fullmatch(rf"([\w&/(),.' -]{{2,80}}?)[ :|–—-]+({pattern})", line, re.I)
    if not pair:
        return False
    if re.fullmatch(LABELS["total_coverage_limit"], pair[1], re.I):
        policy.add("total_coverage_limit", pair[2], source)
        return True
    policy.add(key, pair[2], source, pair[1])
    topic = TOPIC.search(pair[1])
    if topic:
        policy.limit_mentions.setdefault(topic.lastgroup, []).append(source)
    return True


SECURITY_DUTY = re.compile(
    r"\b(?:must|shall|required to|maintain|enable|implement|use|keep)\b.*"
    r"\b(?:multi[- ]?factor authentication|mfa|backups?|encryption|firewalls?|security patches|antivirus|endpoint protection)\b", re.I
)
EXPLICIT_EXCLUSION = re.compile(
    r"\b(?:we do not cover|this policy (?:excludes|does not cover)|(?:is|are) excluded|not covered under)\b", re.I
)
CLAIM_DUTY = re.compile(
    r"\b(?:notify|report|submit|give notice|provide notice|file a claim|proof of loss|"
    r"claims? (?:must|shall) be (?:reported|filed)|notice (?:must|shall) be given)\b", re.I
)
NEXT_DUTY = re.compile(
    r"(?<=[.;!?])\s+(?=(?:(?:you|the insured) (?:must|shall) |(?:notify|report|give|"
    r"keep|cooperate|provide|submit|file|obtain|preserve|send) |proof of loss\b))", re.I
)


def _provision(policy: _Policy, key: str, line: str, source: Passage, *, listed: bool):
    if not EXPLICIT_EXCLUSION.search(line) and not re.search(r"\b(?:failure to|lack of|without)\b", line, re.I):
        if SECURITY_DUTY.search(line) and (key != "exclusions" or re.match(
                r"(?:you |the insured )?(?:must|shall|maintain|keep|use|enable|implement)\b", line, re.I)):
            key = "security_conditions"
        elif key != "claim_requirements" and CLAIM_DUTY.search(line) and re.search(r"\b(?:must|shall)\b", line, re.I):
            key = "claim_requirements"
    items = NEXT_DUTY.split(line) if key == "claim_requirements" else [line]
    for item in items:
        explicit = listed or re.search(r"\b(?:must|shall|required to)\b", item, re.I)
        if source.sources[0].heading:
            if key == "claim_requirements" and re.match(r"^(?:notify|report|obtain|submit|provide|send) ", item, re.I):
                explicit = True
            if key == "exclusions" and re.match(r"^no coverage for ", item, re.I):
                explicit = True
        policy.add(key, item, source, reason="" if explicit else REVIEW)
    policy.coverage(line, source, mention_only=True)


def _page(policy: _Policy, blocks: list[Passage]):
    lines = [block.quote for block in blocks]
    columns = []
    # Carry only the list context. A heading must be on the same physical
    # page as its quote, so never reuse the preceding page's heading.
    section = "exclusions" if policy.exclusions_open else ""
    heading = ""
    i = 0
    while i < len(lines):
        raw = lines[i].strip()
        i += 1
        line = _clean(raw)
        if not line:
            continue
        source = blocks[i - 1]
        if section == "exclusions" and CONTINUED.fullmatch(line):
            policy.more_exclusions = True
            continue
        if policy.more_exclusions and not ITEM.match(raw) and not re.match(LABELS["exclusions"], line, re.I):
            policy.exclusions_unclear = True
        policy.more_exclusions = False
        if re.match(r"^section\s+", raw, re.I):
            section = ""
        if (i < len(lines) and re.fullmatch(
                rf"(?:{LABELS['start_date']})[ |/]+(?:{LABELS['expiration_date']})", line, re.I)
                and len(DATE.findall(lines[i])) == 2):
            source = blocks[i]
            source.under(raw)
            policy.labeled("period", _clean(lines[i]), source)
            i += 1
            continue
        header = _columns(line)
        if header and line.lower() != "coverage limits" and not (line.lower() == "coverage limit" and i < len(lines)
                           and re.fullmatch(MONEY, _clean(lines[i]), re.I)):
            columns, heading, section = header, raw, ""
            continue
        if columns:
            cells = _cells(line, columns)
            if cells and not (LABEL.match(line) and not re.fullmatch(LABELS["total_coverage_limit"], cells[0], re.I)):
                source.under(heading)
                policy.schedule_row(cells, columns, source)
                continue
            columns = []

        embedded_wait = re.search(
            rf"\s*\((?:(?:waiting period|time deductible)\s*[:=]?\s*([^()]+)|({DURATION}) waiting period)\)\.?$",
            line, re.I,
        )
        if embedded_wait:
            topic = TOPIC.match(line)
            policy.add("waiting_periods", embedded_wait[1] or embedded_wait[2], source, topic[0] if topic else "")
            line = line[:embedded_wait.start()]
        # A possessive or article does not name a separate insured benefit.
        # Keep the complete original source for all of these label variants.
        plain = re.sub(r"^(?:(?:the |this )?policy['’]s|the|your) ", "", line, flags=re.I)
        if plain != line and (basic := LABEL.match(plain)) and basic.lastgroup in (
                "total_coverage_limit", "deductibles", "waiting_periods", "limit"):
            line = plain
        label = LABEL.match(line)
        if label:
            key = label.lastgroup
            value = _value(line, label)
            if key == "exclusions":
                if CONTINUED.fullmatch(value):
                    if section != "exclusions":
                        policy.exclusions_unclear = True
                    policy.more_exclusions = True
                    value = ""
                elif section != "exclusions":
                    policy.exclusion_number = None
            section = ""
            if key == "premium":
                if PAYMENT_TERM.match(line):
                    continue
                period = PERIODIC_PREMIUM.fullmatch(line)
                if period:
                    if period[5] and period[5].lower() in ("year", "annually"):
                        policy.add("annual_premium", period[4], source)
                    continue
            if not value and (key in SCOPED_LISTS or key in PROVISIONS):
                section, heading = key, raw
                continue
            if not value and i < len(lines):
                # A standalone label can refer to the next line, never the next page.
                next_line = _clean(lines[i])
                if next_line and not LABEL.match(next_line) and not TOPIC.search(next_line) and not _columns(next_line):
                    source = blocks[i]
                    source.under(raw)
                    value = next_line
                    i += 1
            if key in PROVISIONS:
                _provision(policy, key, value, source, listed=True)
            else:
                policy.labeled(key, value, source)
            continue

        if not section or section == "individual_coverage_limits":
            if section:
                source.under(heading)
            if policy.named_limit(line, source):
                continue
            if TOPIC_LABEL.fullmatch(line) and i < len(lines):
                following = blocks[i]
                if policy.named_limit(line + " " + _clean(lines[i]), following):
                    following.under(raw)
                    i += 1
                    continue
            if section:
                source.under("")

        if section in SCOPED_LISTS and i < len(lines) and re.fullmatch(
                SCOPED_LISTS[section], _clean(lines[i]), re.I):
            name = line.rstrip(": ")
            if name and not re.search(r"[;$€£\d]|means|defined", name, re.I):
                source = blocks[i]
                source.under(raw)
                policy.add(section, _clean(lines[i]), source, name)
                i += 1
                continue

        if section and (line.endswith(":") or re.fullmatch(
            r"(?:section [\w.]+.*|definitions|conditions|endorsements?|declarations|coverages?|general provisions|"
            r"signatures?|billing|payments?|(?:legal|specimen|privacy|important) notices?|disclaimers?)", line, re.I
        ) or (section not in SCOPED_LISTS and not ITEM.match(raw)
              and (SCOPE.match(line) or (TOPIC.match(line) and ":" in line)))):
            section = ""
        if section == "exclusions":
            number = re.match(r"^\(?(\d{1,3})[.)]\s+", raw)
            if number:
                if int(number[1]) != (policy.exclusion_number or 0) + 1:
                    policy.exclusions_unclear = True
                policy.exclusion_number = int(number[1])
            if not heading and not ITEM.match(raw) and not EXPLICIT_EXCLUSION.search(line):
                # Unmarked text on a new page may belong to a different section.
                policy.exclusions_unclear = True
                section = ""
        if section:
            source.under(heading)
            if section in SCOPED_LISTS:
                if _list_item(policy, section, line, source):
                    continue
                source.under("")
            else:
                _provision(policy, section, line, source, listed=bool(ITEM.match(raw)))
                continue
            section = ""

        if TOPIC_LABEL.fullmatch(line) and i < len(lines):
            next_line = _clean(lines[i])
            if re.match(STATE + r"\b", next_line, re.I):
                source = blocks[i]
                source.under(raw)
                policy.coverage(line + " " + next_line, source)
                i += 1
                continue

        timing = _coverage_timing(line)
        before = re.search(rf"\b({DURATION}) waiting period\b(?: applies to ([^.;]+))?", line, re.I)
        scoped_wait = re.match(r"^([\w&/() .-]{2,65}?)\s*[:–—-]\s*(?:waiting period|time deductible)\s*[:=]?\s*(.+)", line, re.I)
        scoped = SCOPE.match(line)
        if timing and (topic := TOPIC.match(line)):
            policy.add("waiting_periods", timing, source, topic[0])
        elif before:
            topic = TOPIC.match(line)
            context = before[2] or (topic[0] if topic else "")
            policy.add("waiting_periods", before[1], source, context, REVIEW if UNCERTAIN.search(line) else "")
        elif scoped_wait:
            policy.add("waiting_periods", scoped_wait[2], source, scoped_wait[1])
        elif scoped:
            kind = scoped["kind"].lower()
            key = {"deductible": "deductibles", "retention": "deductibles",
                   "waiting period": "waiting_periods", "time deductible": "waiting_periods"}.get(
                       kind, "individual_coverage_limits")
            name = scoped["name"]
            if name.lower() in ("the", "a", "an", "a mandatory"):
                name = ""
            value = _value(line, scoped)
            if not value and i < len(lines) and re.fullmatch(SCOPED_LISTS[key], _clean(lines[i]), re.I):
                source = blocks[i]
                source.under(raw)
                value = _clean(lines[i])
                i += 1
            policy.add(key, value, source, name)
        if EXPLICIT_EXCLUSION.search(line):
            policy.add("exclusions", line, source)
        elif SECURITY_DUTY.search(line):
            policy.add("security_conditions", line, source)
        elif CLAIM_DUTY.search(line):
            if re.search(r"\b(?:claims?|insurer|us|loss|incident|proof of loss)\b", line, re.I):
                _provision(policy, "claim_requirements", line, source, listed=False)
                continue
        policy.coverage(line, source)
    policy.exclusions_open = section == "exclusions"


def _supported(key: str, entry: Finding, pages: dict[int, str]) -> bool:
    evidence = Passage(entry.sources)
    if not evidence.matches(pages):
        return False
    # The only permitted text changes are the same whitespace and line joins used
    # by the reader. Compare the original spellings before combining equivalent values.
    text = " ".join(evidence.quote.split())
    value = " ".join(entry.value.split())
    if not value or (value not in text and value not in _clean(evidence.quote)):
        return False
    if any(deadline not in value for deadline in entry.deadlines):
        return False
    if entry.context and key in SCOPED_LISTS:
        headings = " ".join(" ".join(part.heading.split()) for part in entry.sources)
        if entry.context not in text and entry.context not in headings:
            return False
    if key in FINANCIAL and not entry.review_reason:
        # A substring test would accept $50 in $500 or $50,000.
        if not re.search(rf"(?<![\d.,]){re.escape(value)}(?!\d|[.,]\d)", text):
            return False
        amount = amount_identity(key, value)
        if not amount and not re.fullmatch(r"none|nil", value, re.I):
            entry.review_reason = "Check the amount and what it applies to."
        elif amount and not amount[0]:
            entry.review_reason = "Check the currency for this amount."
    if key in ("start_date", "expiration_date") and not _date(value):
        entry.review_reason = entry.review_reason or "Check the date and its format."
    return True


def supplement_policy(fields, pages, additions, *, partial=False):
    """Merge on a copy and apply the same conflict and date-order checks as the first pass."""
    policy = _Policy(fields)
    for key, entry in additions:
        reason = "Only part of the policy was checked." if partial else entry.review_reason
        policy.add(key, entry.value, Passage(entry.sources), entry.context, reason, assisted=True)
    return policy.finish(pages, passages(pages.items(), INLINE))


def extract_policy(pages: Iterable[tuple[int, str]], *, partial=False) -> dict[str, PolicyField]:
    original = dict(pages)
    policy = _Policy()
    blocks = passages(original.items(), INLINE)
    policy.exclusions_unclear = partial
    previous = None
    for number, group in zip(original, blocks):
        if previous is not None and number != previous + 1:
            policy.exclusions_unclear = True
            policy.exclusions_open = False
        _page(policy, group)
        previous = number
    return policy.finish(original, blocks)
