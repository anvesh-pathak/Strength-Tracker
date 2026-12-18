import { openAsBlob } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";
import { readStravaFile, serializeCsv } from "../src/imports.js";
import { validateDataset, unparsedSetCount } from "../src/model.js";

const archivePath = process.argv[2];
if (!archivePath) {
  console.error("Usage: npm run prepare-data -- /absolute/path/to/strava-archive.zip");
  process.exitCode = 1;
} else {
  const root = new URL("../", import.meta.url);
  const blob = await openAsBlob(archivePath);
  const result = await readStravaFile(new File([blob], basename(archivePath)));
  if (!result.workouts.length) throw new Error("No strength sessions from November 2026 onwards were found.");
  if (unparsedSetCount(result.workouts)) throw new Error("Some recorded sets couldn't be parsed. Review them before publishing the initial data.");
  const recent = result.workouts.slice(-2);
  const initial = validateDataset({ version: 1, workouts: result.workouts });
  const rows = [
    ["Activity ID", "Activity Date", "Activity Name", "Activity Type", "Activity Description", "Elapsed Time"],
    ...recent.map((workout) => [
      workout.id, workout.date, workout.name, workout.type,
      "Logged with hevyapp.com\n\n" + workout.exercises.map((exercise) =>
        exercise.name + "\n" + exercise.sets.map((set) => `Set ${set.number}: ${set.raw}`).join("\n"),
      ).join("\n\n"),
      workout.durationSeconds,
    ]),
  ];
  await mkdir(new URL("data/", root), { recursive: true });
  await mkdir(new URL("test-imports/", root), { recursive: true });
  await writeFile(new URL("data/workouts.json", root), JSON.stringify(initial, null, 2) + "\n");
  await writeFile(new URL("test-imports/last-two-strength-workouts.csv", root), serializeCsv(rows));
  console.log(`Prepared ${initial.workouts.length} published strength sessions (${initial.workouts.filter((workout) => workout.exercises.length).length} with recorded exercises).`);
  console.log(`Ignored ${result.skipped} non-strength activities. No private notes, GPS, media, or athlete measurements were copied.`);
  console.log(`Excluded ${result.beforeStart} strength sessions before November 2026.`);
  console.log("Included recent sessions:", recent.map((workout) => `${workout.id} (${workout.date})`).join(", "));
  console.log("Project:", fileURLToPath(root));
}
