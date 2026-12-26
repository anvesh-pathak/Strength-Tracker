import { readStravaFile } from "./imports.js";
import {
  availableMetrics, defaultMetric, exerciseSeries, formatDate, formatMeasure,
  groupExercises, localDay, mergeWorkouts, sortWorkouts, validateDataset, workoutsSinceStart,
} from "./model.js";
import { drawChart } from "./chart.js";

const storageKey = "strength-tracker:local-workouts:v1";
const byId = (id) => document.getElementById(id);
const chartViews = new Map();
const metricChoices = new Map();
let published = [];
let local = [];
let workouts = [];
let storageAvailable = true;
let importing = false;
let ready = false;
const chartObserver = new ResizeObserver((entries) => {
  for (const entry of entries) {
    const view = chartViews.get(entry.target);
    if (view) drawChart(entry.target, view.points, view.metric, view.name);
  }
});

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function message(id, text, error = false) {
  const node = byId(id);
  node.textContent = text;
  node.hidden = !text;
  node.classList.toggle("error", error);
}

function setControls() {
  byId("import-file").disabled = !ready || !storageAvailable || importing;
  byId("upload-files").disabled = !ready || !storageAvailable || importing;
  byId("reset-local").disabled = !ready || !storageAvailable || importing || !local.length;
  byId("download-data").disabled = !ready || importing;
}

function renderState() {
  message("local-notice", local.length
    ? `${local.length} imported session${local.length === 1 ? " is" : "s are"} saved in this browser. Use Download data to back them up.`
    : "");
  setControls();
}

function recordedTable(exercise) {
  const details = element("details", "sets-details");
  details.append(element("summary", "", "View recorded sets"));
  const scroll = element("div", "table-scroll");
  const table = element("table");
  const head = element("thead");
  const headRow = element("tr");
  for (const title of ["Date", "Set", "Recorded entry"]) {
    const cell = element("th", "", title);
    cell.scope = "col";
    headRow.append(cell);
  }
  head.append(headRow);
  const body = element("tbody");
  for (const session of [...exercise.sessions].reverse()) {
    for (const set of session.sets) {
      const row = element("tr");
      row.append(
        element("td", "", formatDate(session.date)),
        element("td", "", String(set.number)),
        element("td", "", set.raw),
      );
      body.append(row);
    }
  }
  table.append(head, body);
  scroll.append(table);
  details.append(scroll);
  return details;
}

function renderExercise(exercise, index) {
  const card = element("article", "exercise-card");
  const header = element("header");
  const title = element("h3", "", exercise.name);
  title.id = `exercise-${index}`;
  card.setAttribute("aria-labelledby", title.id);
  header.append(title, element("span", "", `${exercise.sessions.length} session${exercise.sessions.length === 1 ? "" : "s"}`));
  card.append(header);
  const metrics = availableMetrics(exercise);
  if (!metrics.length) {
    card.append(element("p", "small muted", "These sets have no readable measurements. The original entries are below."));
  } else {
    const label = element("label", "metric-label", "Recorded measurement");
    const select = element("select", "metric-select");
    select.id = `metric-${index}`;
    select.setAttribute("aria-label", `${exercise.name} measurement`);
    label.htmlFor = select.id;
    for (const metric of metrics) {
      const option = element("option", "", `${metric.label} (${metric.unit})`);
      option.value = metric.key;
      select.append(option);
    }
    const remembered = metricChoices.get(exercise.name);
    select.value = metrics.some((metric) => metric.key === remembered) ? remembered : defaultMetric(exercise).key;
    const summary = element("div", "metric-summary");
    const chart = element("div", "chart-shell");
    const note = element("p", "single-point-note");
    card.append(label, select, summary, chart, note);
    const update = () => {
      const metric = metrics.find((entry) => entry.key === select.value);
      const points = exerciseSeries(exercise, metric.key);
      metricChoices.set(exercise.name, metric.key);
      summary.replaceChildren(
        element("strong", "", formatMeasure(points.at(-1).value, metric)),
        element("span", "", `latest recorded · ${formatDate(points.at(-1).date)}`),
      );
      note.textContent = points.length === 1 ? "One recorded session. Import more sessions to compare progress." : "";
      note.hidden = points.length !== 1;
      chartViews.set(chart, { points, metric, name: exercise.name });
      drawChart(chart, points, metric, exercise.name);
    };
    select.addEventListener("change", update);
    update();
    chartObserver.observe(chart);
  }
  card.append(recordedTable(exercise));
  return card;
}

function renderProgress() {
  const from = byId("date-from").value;
  const to = byId("date-to").value;
  if (from && to && from > to) {
    message("filter-error", "The From date must be on or before the To date. The previous view is unchanged.", true);
    return;
  }
  message("filter-error", "");
  const filtered = workouts.filter((workout) =>
    (!from || localDay(workout.date) >= from) && (!to || localDay(workout.date) <= to));
  const query = byId("exercise-search").value.trim().toLowerCase();
  const exercises = groupExercises(filtered).filter((exercise) => exercise.name.toLowerCase().includes(query));
  chartObserver.disconnect();
  chartViews.clear();
  const grid = byId("exercise-grid");
  grid.replaceChildren(...exercises.map(renderExercise));
  byId("no-exercises").hidden = exercises.length > 0;
  byId("result-count").textContent = `${exercises.length} exercise${exercises.length === 1 ? "" : "s"} shown`;
}

async function importFiles(files) {
  if (!ready || importing) return;
  if (!storageAvailable) {
    message("import-status", "Browser storage isn't available. Allow storage for this site and reload before importing.", true);
    return;
  }
  if (!files.length) return;
  importing = true;
  setControls();
  byId("import-panel").setAttribute("aria-busy", "true");
  message("import-status", `Reading ${files.length} file${files.length === 1 ? "" : "s"} on your device...`);
  let combined = [...workouts];
  let added = 0;
  let duplicates = 0;
  let skipped = 0;
  let beforeStart = 0;
  let noDetails = 0;
  let unparsed = 0;
  let processed = 0;
  const errors = [];
  try {
    for (const file of files) {
      try {
        const result = await readStravaFile(file);
        const merged = mergeWorkouts(combined, result.workouts);
        combined = merged.workouts;
        added += merged.added;
        duplicates += merged.duplicates + result.duplicates;
        skipped += result.skipped;
        beforeStart += result.beforeStart;
        noDetails += result.noDetails;
        unparsed += result.unparsed;
        processed += 1;
      } catch (error) {
        errors.push(`${file.name}: ${error.message}`);
      }
    }
    if (added) {
      const publishedIds = new Set(published.map((workout) => workout.id));
      const nextLocal = combined.filter((workout) => !publishedIds.has(workout.id));
      try {
        localStorage.setItem(storageKey, JSON.stringify({ version: 1, workouts: nextLocal }));
      } catch (error) {
        throw new Error(`Could not save the import in this browser (${error.message}). Your view hasn't changed. Allow site storage or free space, then try again.`, { cause: error });
      }
      local = nextLocal;
      workouts = combined;
      renderState();
      renderProgress();
    }
    const report = processed
      ? `${added} strength session${added === 1 ? "" : "s"} added. ${duplicates} duplicate${duplicates === 1 ? "" : "s"} skipped. ${skipped} non-strength activit${skipped === 1 ? "y" : "ies"} ignored.`
      : "No files could be imported.";
    message("import-status", [
      report,
      beforeStart ? `${beforeStart} strength session${beforeStart === 1 ? "" : "s"} before November 2026 ignored.` : "",
      noDetails ? `${noDetails} strength session${noDetails === 1 ? "" : "s"} had no exercise details; only named exercises can create cards.` : "",
      unparsed ? `${unparsed} set measurements couldn't be read. Their original text is preserved; no values were guessed.` : "",
      ...errors,
    ].filter(Boolean).join("\n"), errors.length > 0);
  } catch (error) {
    message("import-status", [error.message, ...errors].join("\n"), true);
  } finally {
    importing = false;
    byId("import-panel").setAttribute("aria-busy", "false");
    byId("import-file").value = "";
    setControls();
  }
}

byId("upload-files").addEventListener("click", () => byId("import-file").click());
byId("import-file").addEventListener("change", (event) => importFiles([...event.target.files]));
const importPanel = byId("import-panel");
importPanel.addEventListener("dragover", (event) => {
  event.preventDefault();
  if (!importing) importPanel.classList.add("drag-over");
});
importPanel.addEventListener("dragleave", () => importPanel.classList.remove("drag-over"));
importPanel.addEventListener("drop", (event) => {
  event.preventDefault();
  importPanel.classList.remove("drag-over");
  importFiles([...event.dataTransfer.files]);
});

for (const id of ["exercise-search", "date-from", "date-to"]) {
  byId(id).addEventListener("input", renderProgress);
}
byId("clear-filters").addEventListener("click", () => {
  for (const id of ["exercise-search", "date-from", "date-to"]) byId(id).value = "";
  renderProgress();
});

byId("download-data").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify({ version: 1, workouts: sortWorkouts(workouts) }, null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = element("a");
  link.href = url;
  link.download = "workouts.json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

byId("reset-local").addEventListener("click", () => {
  if (!confirm("Remove uploads saved in this browser? Published workouts will stay. Download your data first if you need a backup.")) return;
  try {
    localStorage.removeItem(storageKey);
    local = [];
    workouts = [...published];
    message("app-error", "");
    message("import-status", "Local uploads removed. You're viewing the published workouts.");
    renderState();
    renderProgress();
  } catch (error) {
    message("app-error", `Could not remove local uploads: ${error.message}. Your data hasn't changed.`, true);
  }
});

const updatedFormat = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric",
  hour: "numeric", minute: "2-digit", hour12: true,
});

async function showLastUpdated() {
  try {
    const response = await fetch(new URL("../data/last-updated.json", import.meta.url), { cache: "no-cache" });
    if (!response.ok) return;
    const { updatedAt } = await response.json();
    const date = new Date(updatedAt);
    if (typeof updatedAt !== "string" || !Number.isFinite(date.getTime())) return;
    const bubble = byId("last-updated");
    bubble.textContent = `Last updated: ${updatedFormat.format(date)} IST`;
    bubble.title = updatedAt;
    bubble.hidden = false;
  } catch {
    // The timestamp is optional; the tracker works without it.
  }
}

async function start() {
  showLastUpdated();
  try {
    const response = await fetch(new URL("../data/workouts.json", import.meta.url), { cache: "no-cache" });
    if (!response.ok) throw new Error(`Published workouts could not be loaded (HTTP ${response.status}). Check data/workouts.json in the repo.`);
    published = workoutsSinceStart(validateDataset(await response.json()).workouts);
    try {
      const saved = localStorage.getItem(storageKey);
      const restored = saved ? validateDataset(JSON.parse(saved)).workouts : [];
      const publishedIds = new Set(published.map((workout) => workout.id));
      const nextLocal = workoutsSinceStart(restored).filter((workout) => !publishedIds.has(workout.id));
      if (saved && nextLocal.length !== restored.length) {
        localStorage.setItem(storageKey, JSON.stringify({ version: 1, workouts: nextLocal }));
      }
      local = nextLocal;
    } catch (error) {
      storageAvailable = false;
      message("app-error", `Saved uploads couldn't be loaded or cleaned up: ${error.message}. Published exercises are shown, but importing is disabled to protect your saved data. Back up or clear this site's storage, then reload.`, true);
    }
    workouts = mergeWorkouts(published, local).workouts;
    ready = true;
    byId("tracker").hidden = false;
    renderState();
    renderProgress();
  } catch (error) {
    message("app-error", `The tracker couldn't start: ${error.message}. Serve this folder over HTTP or use GitHub Pages; don't open index.html directly.`, true);
  } finally {
    byId("loading").hidden = true;
    byId("main").setAttribute("aria-busy", "false");
    setControls();
  }
}

start();
