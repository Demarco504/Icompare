"use strict";

const find = selector => document.querySelector(selector);
const input = find("#policies");
const zone = find("#drop-zone");
const choose = find(".choose");
const error = find("#error");
const statusMessage = find("#announcer");
const progress = find("#scan-progress");
const outcome = find("#scan-outcome");
const policies = [];
const readings = new Map();
const analyze = find("#analyze");
const aiReview = find("#ai-review");
let reading = false;
let elapsedTimer;

function placeProgress() {
  const anchor = find("#results").hidden ? find(".actions") : find("#outcome");
  if (progress.nextElementSibling !== anchor) anchor.before(progress);
}

function updateMatches() {
  find("#view-matches").hidden = reading || !policies.length || !policies.every(file => readings.has(file));
  const documents = reading || find("#results").hidden ? [] : policies.map(file => readings.get(file)).filter(Boolean);
  renderMatches(documents, policies.length);
}

function showPage(moveFocus) {
  const results = location.hash === "#results";
  find("#scanner").hidden = results;
  find("#results").hidden = !results;
  placeProgress();
  updateMatches();
  for (const link of document.querySelectorAll("nav a")) {
    if (link.hash === (results ? "#results" : "#scanner")) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  }
  document.title = (results ? "Policy results" : "Policy scanner") + " | CyberVibeCheck";
  if (reading) {
    progress.focus();
    return;
  }
  if (location.hash === "#scanner" && error.dataset.request && moveFocus) {
    error.focus();
    return;
  }
  if (location.hash === "#priorities" && policies.length) {
    find("#priority-title").focus({preventScroll: true});
    find("#priorities").scrollIntoView({block: "start"});
    return;
  }
  if (moveFocus) {
    find(results ? "#results-title" : "#scanner-title").focus({preventScroll: true});
  }
  window.scrollTo(0, 0);
}

window.addEventListener("hashchange", () => showPage(true));
find(".skip-link").addEventListener("click", event => {
  event.preventDefault();
  find("#results").hidden ? find("#scanner-title").focus() : find("#results-title").focus();
});
find("#check-files").addEventListener("click", () => {
  find("#files-title").focus({preventScroll:true});
  find("#files-title").scrollIntoView({block:"start"});
});
document.querySelectorAll("header a").forEach(link => {
  link.addEventListener("click", event => {
    if (link.hash === location.hash) {
      event.preventDefault();
      showPage(true);
    }
  });
});
showPage(false);
find(".help").addEventListener("click", () => find("dialog").showModal());

function renderPages(row, pages) {
  const select = row.querySelector("select");
  const text = row.querySelector(".page-text");
  const name = row.querySelector("bdi").textContent;
  row.querySelector("summary").setAttribute("aria-label", "View text by page for " + name);
  select.setAttribute("aria-label", "PDF page for " + name);
  for (const page of pages) {
    const note = {ok: "", no_text: " — No text", error: " — Couldn’t read"}[page.status];
    select.add(new Option(page.page_number + note));
  }
  function showText() {
    const page = pages[select.selectedIndex];
    text.textContent = page.text || (page.status === "error"
      ? "We couldn’t read this page. Try another copy."
      : "No text found. This page may be blank or scanned.");
    text.scrollTop = 0;
    text.setAttribute("aria-label", name + ", page " + page.page_number);
  }
  select.addEventListener("change", showText);
  showText();
}

function fileState(doc) {
  if (!doc) return "pending";
  if (!doc.policy) return "error";
  if (doc.status !== "ok" || ["unavailable", "partial"].includes(doc.ai_review?.status)) return "warning";
  return "success";
}

function showOutcome() {
  const states = policies.map(file => fileState(readings.get(file)));
  const count = states.length;
  const ready = states.filter(s => s === "success").length;
  const failed = states.filter(s => s === "error").length;
  find("#outcome").hidden = reading || !states.some(s => s !== "pending");
  find("#source-help").hidden = reading || !states.some(s => s === "success" || s === "warning");
  find("#check-files").hidden = ready === count;
  if (find("#outcome").hidden) {
    outcome.textContent = "";
    return;
  }
  if (error.dataset.request) {
    outcome.dataset.state = "warning";
    outcome.textContent = "The last scan failed. These results are from an earlier scan. Go back to the scanner to try again.";
  } else if (failed === count) {
    outcome.dataset.state = "error";
    outcome.textContent = "We couldn’t get policy details. Check the files below and try another copy.";
  } else if (ready !== count) {
    outcome.dataset.state = "warning";
    const left = count - ready;
    outcome.textContent = (left === 1 ? "1 file needs" : left + " files need") +
      (states.includes("pending") ? " a check. Scan any new files." : " a check. Some results may be missing.");
  } else {
    outcome.dataset.state = "success";
    outcome.textContent = count === 1 ? "Scan complete. We read 1 file." : "Scan complete. We read all " + count + " files.";
  }
}

function renderResults() {
  const results = find("#result-files");
  results.replaceChildren();
  find("#empty").hidden = policies.length > 0;
  showOutcome();
  for (const file of policies) {
    const row = find("#reading").content.firstElementChild.cloneNode(true);
    const documentText = readings.get(file);
    row.querySelector("bdi").textContent = file.name;
    const note = row.querySelector(".file-status");
    note.dataset.state = reading ? "pending" : fileState(documentText);
    note.textContent = reading ? "Reading PDF…" :
      documentText?.message ?? "Select Analyze Policies on the scanner to read this PDF.";
    if (!reading && ["unavailable", "partial"].includes(documentText?.ai_review?.status)) {
      note.append(" AI could not finish its check. You can still read the results.");
    }
    if (!reading && documentText?.pages.length) {
      renderPages(row, documentText.pages);
    } else {
      row.querySelector("details").remove();
    }
    results.append(row);
  }
  renderPolicies(reading ? [] : policies.map(file => readings.get(file)));
  updateMatches();
}

function showError(message = "", warning = false) {
  delete error.dataset.request;
  error.dataset.state = warning ? "warning" : "error";
  error.textContent = message;
}

function renderFiles() {
  const files = find("#files");
  files.replaceChildren();
  if (!policies.length) {
    aiReview.checked = false;
    prioritySelection.reset();
  }
  find(".selection").hidden = !policies.length;
  zone.classList.toggle("compact", policies.length > 0);
  for (const button of [choose, analyze]) {
    const primary = button === (policies.length ? analyze : choose);
    button.classList.toggle("primary", primary);
    button.classList.toggle("outline", !primary);
  }
  find("#scan-note").textContent = policies.length
    ? "We’ll read the text in your PDFs. AI is optional."
    : "Choose your files first. Then select Analyze Policies.";
  find("#count").textContent = `(${policies.length})`;
  choose.querySelector("span").textContent = policies.length ? "Add More Files" : "Choose Files";

  policies.forEach(({name}, index) => {
    const row = find("#file-row").content.firstElementChild.cloneNode(true);
    row.querySelector("bdi").textContent = name;
    const remove = row.querySelector("button");
    remove.setAttribute("aria-label", "Remove " + name);
    remove.addEventListener("click", () => {
      readings.delete(policies[index]);
      policies.splice(index, 1);
      showError();
      renderFiles();
      statusMessage.textContent = `${name} removed. ${policies.length} files left.`;
      const buttons = files.querySelectorAll("button");
      (buttons[index] || buttons[index - 1] || choose).focus();
    });
    files.append(row);
  });
  renderResults();
}

function addFiles(files) {
  if (reading) return;
  const messages = new Set();
  const before = policies.length;
  for (const file of files) {
    const {name, size, lastModified, type} = file;
    if (!/\.pdf$/i.test(name) || (type && type !== "application/pdf")) {
      messages.add("Only PDF files can be added. Choose a file that ends in .pdf.");
    } else if (!size) {
      messages.add("An empty file was skipped. Choose a PDF with content.");
    } else if (policies.some(p => p.name === name && p.size === size && p.lastModified === lastModified)) {
      messages.add("A file already on your list was skipped.");
    } else if (policies.length >= 5) {
      messages.add("You can compare up to 5 files. Extra files were skipped. Remove a file to add another.");
    } else {
      policies.push(file);
    }
  }
  showError([...messages].join(" "), !!policies.length);
  if (before !== policies.length) {
    renderFiles();
    // Bring the new controls and Analyze button into view together when they fit.
    if (!before) find("#scanner .panel").scrollIntoView({block: "nearest"});
    statusMessage.textContent = (policies.length === 1 ? "1 file selected." : `${policies.length} files selected.`) +
      " Pick what matters or select Analyze Policies.";
  } else if (messages.size) {
    error.scrollIntoView({block: "nearest"});
  }
}

zone.addEventListener("click", event => {
  if (!reading && event.target !== input) input.click();
});
input.addEventListener("change", () => {
  addFiles(input.files);
  input.value = "";
});

// Stop the browser from opening a PDF if the user misses the drop area.
for (const event of ["dragover", "drop"]) {
  window.addEventListener(event, e => e.preventDefault());
}
zone.addEventListener("dragover", () => zone.classList.add("over"));
zone.addEventListener("dragleave", event => {
  if (!zone.contains(event.relatedTarget)) zone.classList.remove("over");
});
zone.addEventListener("drop", event => {
  zone.classList.remove("over");
  addFiles(event.dataTransfer.files);
});

function setReading(active) {
  const progressHadFocus = document.activeElement === progress;
  reading = active;
  clearInterval(elapsedTimer);
  progress.hidden = !active;
  find("#result-files").setAttribute("aria-busy", String(active));
  find(".selection").setAttribute("aria-busy", String(active));
  aiReview.disabled = active;
  for (const field of document.querySelectorAll("#match-goals input")) field.disabled = active;
  for (const button of document.querySelectorAll("#scanner button")) {
    button.disabled = active;
  }
  analyze.querySelector("span").textContent = active ? "Working…" : "Analyze Policies";
  renderResults();
  if (active) {
    const files = policies.length === 1 ? "1 file" : policies.length + " files";
    find("#progress-title").textContent = "Checking " + files + " on this device…";
    find("#progress-hint").textContent = aiReview.checked
      ? "Keep this tab open. The AI check may take a few minutes."
      : "Keep this tab open. Your results will appear here.";
    // One local request has no page counter. Show measured time, never a guessed percentage.
    const started = performance.now();
    function tick() {
      const seconds = Math.floor((performance.now() - started) / 1000);
      find("#elapsed").textContent = "Time so far — " + Math.floor(seconds / 60) + " min " + seconds % 60 + " sec";
    }
    tick();
    elapsedTimer = setInterval(tick, 1000);
    statusMessage.textContent = "";
    progress.focus();
    progress.scrollIntoView({block:"nearest"});
  } else {
    find("#elapsed").textContent = "";
    // Opening Results mid-scan means no new hashchange will move focus.
    if (!find("#results").hidden && !error.textContent) {
      if (progressHadFocus) find("#results-title").focus();
      else statusMessage.textContent = outcome.textContent;
    }
  }
}

analyze.addEventListener("click", async () => {
  if (!policies.length) {
    showError("Choose at least one PDF first.");
    choose.focus();
    return;
  }
  if (!["localhost", "127.0.0.1", "[::1]"].includes(location.hostname)) {
    showError("Open CyberVibeCheck on the computer that runs the app. This keeps your files on your device.");
    error.focus();
    return;
  }
  if (!prioritySelection.complete()) return;
  const body = new FormData();
  for (const file of policies) body.append("files", file);
  if (aiReview.checked) body.append("ai_review", "true");
  showError();
  setReading(true);
  try {
    const response = await fetch("/api/extract", {
      method: "POST", body, mode: "same-origin", redirect: "error", cache: "no-store"
    });
    if (!response.ok) throw new Error("PDF request failed");
    const {documents} = await response.json();
    if (documents.length !== policies.length) throw new Error("Incomplete response");
    policies.forEach((file, index) => readings.set(file, documents[index]));
    location.hash = "results";
  } catch {
    showError("The scan did not finish. Check that CyberVibeCheck is running. Then select Analyze Policies again.");
    error.dataset.request = "failed";
    location.hash = "scanner";
  } finally {
    setReading(false);
    if (error.textContent) error.focus();
  }
});
