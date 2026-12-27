"use strict";

// Choices belong to the current file list. They never enter the PDF request.
const prioritySelection = (() => {
  const options = document.querySelector("#priority-options");
  const risks = document.querySelector("#risk-options");
  const cyber = options.querySelector('[value="cyber_risks"]');
  const action = document.querySelector("#priority-action");
  const hint = document.querySelector("#priority-hint");
  const summary = document.querySelector("#priority-summary");
  const list = summary.querySelector("ul");
  const buttons = [...document.querySelectorAll("#priorities button[value]")];
  const labels = new Map(buttons.map(button => [button.value, button.querySelector("b").textContent]));
  const goals = document.querySelector("#match-goals");
  const inputs = [...goals.querySelectorAll("input")];
  const validators = new Map();
  const riskHint = risks.querySelector("p");
  const defaultRiskHint = riskHint.textContent;
  const targets = () => Object.fromEntries(inputs.filter(input => !input.parentElement.hidden)
    .map(input => [input.dataset.goal, input.value.trim()]));

  for (const input of inputs) {
    const label = input.parentElement;
    const name = label.firstChild.textContent.trim();
    input.id = "goal-" + input.dataset.goal;
    // Keep error text out of the field's name. Announce it as a description.
    input.setAttribute("aria-label", name);
    const error = document.createElement("span");
    error.className = "goal-error";
    error.id = input.id + "-error";
    error.setAttribute("aria-live", "polite");
    input.after(error);
    input.setAttribute("aria-describedby", [input.getAttribute("aria-describedby"), error.id].filter(Boolean).join(" "));
    function validate() {
      const invalid = input.value.trim() !== "" && !matchScoring.goal(input.dataset.goal, input.value);
      input.setAttribute("aria-invalid", invalid ? "true" : "false");
      error.textContent = !invalid ? "" : input.inputMode === "decimal"
        ? "Enter a time in hours, like 8 or 1.5."
        : "Type an amount, like 1500. Use the same money sign as your PDF.";
    }
    validators.set(input, validate);
    input.addEventListener("change", validate);
    input.addEventListener("input", () => {
      if (input.getAttribute("aria-invalid") === "true") validate();
    });
  }

  // Fresh, language-independent IDs in display order. Order implies no rank.
  function selected(group) {
    return Array.from(group.querySelectorAll('[aria-pressed="true"]'), button => button.value);
  }

  function read() {
    return {priorities: selected(options), cyber_risks: selected(risks)};
  }

  function complete() {
    const choices = read();
    const missingRisk = choices.priorities.includes("cyber_risks") && !choices.cyber_risks.length;
    if (missingRisk) {
      riskHint.textContent = "Choose at least one risk, or turn off Cyber risks.";
      riskHint.classList.add("goal-error");
      riskHint.setAttribute("role", "alert");
    }
    const active = inputs.filter(input => !input.parentElement.hidden);
    for (const input of active) validators.get(input)();
    const first = missingRisk ? risks.querySelector("button") : active.find(input => input.getAttribute("aria-invalid") === "true");
    if (!first) return true;
    if (!missingRisk) goals.open = true;
    first.focus({preventScroll:true});
    first.scrollIntoView({block:"center"});
    return false;
  }

  function render() {
    const choices = read();
    risks.hidden = !choices.priorities.includes("cyber_risks");
    if (risks.hidden || choices.cyber_risks.length) {
      riskHint.removeAttribute("role");
      riskHint.classList.remove("goal-error");
      riskHint.textContent = defaultRiskHint;
    }
    cyber.setAttribute("aria-expanded", String(!risks.hidden));
    hint.hidden = options.hidden;
    for (const input of inputs) {
      input.parentElement.hidden = !choices.priorities.includes(input.dataset.goal);
      if (input.parentElement.hidden) {
        input.value = "";
        input.removeAttribute("aria-invalid");
        input.nextElementSibling.textContent = "";
      }
    }
    goals.hidden = inputs.every(input => input.parentElement.hidden);
    if (goals.hidden) goals.open = false;
    document.querySelector("#money-hint").hidden = !inputs.some(input =>
      !input.parentElement.hidden && input.getAttribute("aria-describedby").includes("money-hint"));
    action.textContent = options.hidden ? "Show choices" :
      choices.priorities.length ? "Clear choices" : "Skip this step";

    summary.hidden = !choices.priorities.length;
    list.replaceChildren();
    for (const key of choices.priorities) {
      const item = document.createElement("li");
      item.textContent = labels.get(key);
      if (key === "cyber_risks" && choices.cyber_risks.length) {
        const names = choices.cyber_risks.map(id => labels.get(id));
        item.append(" — " + names.join(", "));
      }
      list.append(item);
    }
  }

  function reset() {
    options.hidden = false;
    for (const button of buttons) button.setAttribute("aria-pressed", "false");
    render();
  }

  for (const button of buttons) {
    button.addEventListener("click", () => {
      const picked = button.getAttribute("aria-pressed") === "true";
      button.setAttribute("aria-pressed", String(!picked));
      if (button === cyber && picked) {
        for (const risk of risks.querySelectorAll("button")) risk.setAttribute("aria-pressed", "false");
      }
      render();
      if (options.contains(button)) {
        const extra = button === cyber ? " Pick the risks below." : " Adding a goal is optional.";
        document.querySelector("#announcer").textContent = labels.get(button.value) +
          (picked ? " removed." : " selected." + extra);
      }
    });
  }

  action.addEventListener("click", () => {
    if (read().priorities.length) {
      reset();
      document.querySelector("#announcer").textContent = "Choices and goals cleared.";
      return;
    }
    options.hidden = !options.hidden;
    render();
    if (options.hidden) document.querySelector("#analyze").focus();
  });

  document.querySelector("#view-matches").addEventListener("click", event => {
    if (!complete()) event.preventDefault();
  });
  return {read, reset, targets, complete, label: key => labels.get(key)};
})();
