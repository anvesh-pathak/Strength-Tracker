// Merge new Hevy-logged strength sessions into data/workouts.json.
// Usage: npm run add-activities -- /absolute/path/to/new-activities.csv
// The CSV uses Strava's activities.csv columns (Activity ID, Activity Date,
// Activity Name, Activity Type, Activity Description, Elapsed Time).
// Only sessions whose description starts with "Logged with hevyapp.com" are kept,
// so runs, rides, swims, untyped workouts and non-Hevy uploads are ignored.
// Farmers Walk is logged in Hevy as both hands combined; new sessions are stored per hand.
import { readFile, writeFile } from "node:fs/promises";
import { parseCsv, parseStravaCsv, serializeCsv } from "../src/imports.js";
import { mergeWorkouts, unparsedSetCount, validateDataset } from "../src/model.js";

const csvPath = process.argv[2];
if (!csvPath) {
  console.error("Usage: npm run add-activities -- /absolute/path/to/new-activities.csv");
  process.exit(1);
}
const dataUrl = new URL("../data/workouts.json", import.meta.url);
const published = validateDataset(JSON.parse(await readFile(dataUrl, "utf8")));

const [header, ...rows] = parseCsv(await readFile(csvPath, "utf8"));
const description = header.findIndex((name) => name.trim().toLowerCase() === "activity description");
if (description < 0) throw new Error("The CSV needs an Activity Description column.");
const hevyRows = rows.filter((row) => /^\s*Logged with hevyapp\.com/i.test(row[description] ?? ""));

const result = parseStravaCsv(serializeCsv([header, ...hevyRows]));
const unparsed = unparsedSetCount(result.workouts);
if (unparsed) throw new Error(`${unparsed} recorded sets couldn't be parsed. Review them before publishing.`);

const publishedIds = new Set(published.workouts.map((workout) => workout.id));
const incoming = result.workouts
  .filter((workout) => !publishedIds.has(workout.id))
  .map((workout) => ({ ...workout, exercises: workout.exercises.map(perHandCarry) }));
const merged = mergeWorkouts(published.workouts, incoming);
merged.duplicates = result.workouts.length - incoming.length;
const data = validateDataset({ version: 1, workouts: merged.workouts });
await writeFile(dataUrl, JSON.stringify(data, null, 2) + "\n");
const updatedAt = new Date().toISOString();
await writeFile(new URL("../data/last-updated.json", import.meta.url), JSON.stringify({ updatedAt }, null, 2) + "\n");
console.log(`Added ${merged.added} sessions; ${merged.duplicates} were already published; ` +
  `${rows.length - hevyRows.length} not logged with Hevy; ${result.skipped} Hevy sessions not typed as weight training.`);
console.log(`Published sessions now: ${data.workouts.length}. Last updated: ${updatedAt}`);

function perHandCarry(exercise) {
  if (exercise.name.trim().toLowerCase() !== "farmers walk") return exercise;
  return {
    ...exercise,
    sets: exercise.sets.map((set) => {
      if (set.weightKg === null) return set;
      const perHand = set.weightKg / 2;
      return { ...set, weightKg: perHand, raw: set.raw.replace(/^\s*\d+(?:\.\d+)?\s*kg\b/i, `${perHand} kg`) };
    }),
  };
}
