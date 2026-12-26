import test from "node:test";
import assert from "node:assert/strict";
import { openAsBlob } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { readStravaFile } from "../src/imports.js";
import { TRACKING_START_DATE, availableMetrics, exerciseSeries, groupExercises, mergeWorkouts, unparsedSetCount, validateDataset } from "../src/model.js";

const publishedFile = JSON.parse(await readFile(new URL("../data/workouts.json", import.meta.url), "utf8"));
const published = validateDataset(publishedFile).workouts;
const recent = await readStravaFile(new File([
  await readFile(new URL("../test-imports/last-two-strength-workouts.csv", import.meta.url)),
], "last-two-strength-workouts.csv"));
const recentIds = new Set(recent.workouts.map((workout) => workout.id));
const baseline = published.filter((workout) => !recentIds.has(workout.id));

test("published workouts include the latest two sample sessions with their recorded sets", () => {
  assert.deepEqual(recent.workouts.map((workout) => workout.id), ["21284401525", "21376555246"]);
  assert.deepEqual(recent.workouts.map((workout) => workout.date.slice(0, 10)), ["2026-12-09", "2026-12-17"]);
  assert.equal(recent.unparsed, 0);
  assert.deepEqual(published.filter((workout) => recentIds.has(workout.id)), recent.workouts);
});

test("published Farmers Walk sets store 20 kg per hand and preserve recorded carry distances", () => {
  const correctedIds = new Set(["21201379705", "21284401525", "21376555246"]);
  const carries = publishedFile.workouts.filter((workout) => correctedIds.has(workout.id)).flatMap((workout) =>
    workout.exercises.filter((exercise) => exercise.name === "Farmers Walk"));
  assert.equal(carries.length, 3);
  for (const carry of carries) {
    assert.deepEqual(carry.sets.map((set) => set.weightKg), [20, 20, 20]);
    assert.deepEqual(carry.sets.map((set) => set.raw), ["20 kg - 30m", "20 kg - 36m", "20 kg - 36m"]);
    assert.deepEqual(carry.sets.map((set) => set.distanceMeters), [30, 36, 36]);
  }
});

test("recent sessions add two entries when absent and never duplicate their exercise cards", () => {
  const imported = mergeWorkouts(baseline, recent.workouts);
  assert.equal(imported.added, 2);
  assert.equal(imported.workouts.length, baseline.length + 2);
  const repeated = mergeWorkouts(imported.workouts, recent.workouts);
  assert.equal(repeated.added, 0);
  assert.equal(repeated.duplicates, 2);
  const exercises = groupExercises(imported.workouts);
  assert.equal(exercises.length, groupExercises(published).length);
  const bench = exercises.find((exercise) => exercise.name === "Bench Press (Barbell)");
  assert.equal(exerciseSeries(bench, "weightKg").at(-1).value, 60);
  const carry = exercises.find((exercise) => exercise.name === "Farmers Walk");
  assert.deepEqual(availableMetrics(carry).map((metric) => metric.key), ["weightKg", "distanceMeters"]);
  const frontRaise = exercises.find((exercise) => exercise.name === "Front Raise (Dumbbell)");
  assert.deepEqual(availableMetrics(frontRaise).map((metric) => metric.key), ["weightKg", "reps"]);
});

test("sanitized published data contains no archive metadata or unrelated activity fields", () => {
  const fields = ["id", "date", "name", "type", "durationSeconds", "exercises"];
  for (const workout of published) {
    assert.deepEqual(Object.keys(workout), fields);
    assert.equal(workout.type, "Weight Training");
    assert.ok(workout.date >= TRACKING_START_DATE, "Published data must not contain pre-November workouts");
  }
});

test("all eligible strength sessions from the archive are already published", {
  skip: !process.env.STRAVA_ARCHIVE,
}, async () => {
  const archive = await openAsBlob(process.env.STRAVA_ARCHIVE);
  const result = await readStravaFile(new File([archive], basename(process.env.STRAVA_ARCHIVE)));
  assert.equal(result.workouts.length, 7);
  assert.equal(result.skipped, 267);
  assert.equal(result.beforeStart, 17);
  assert.equal(result.noDetails, 0);
  assert.equal(result.unparsed, 0);
  assert.equal(unparsedSetCount(published), 0);
  const merged = mergeWorkouts(published, result.workouts);
  assert.equal(merged.added, 0);
  assert.equal(merged.duplicates, 7);
  assert.deepEqual(published, result.workouts);
});

test("last-updated timestamp is a valid UTC time", async () => {
  const { updatedAt } = JSON.parse(await readFile(new URL("../data/last-updated.json", import.meta.url), "utf8"));
  assert.match(updatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(new Date(updatedAt).toISOString(), updatedAt);
});

test("December 23 Farmers Walk is stored per hand", () => {
  const workout = publishedFile.workouts.find((item) => item.id === "21442446357");
  const carry = workout.exercises.find((exercise) => exercise.name === "Farmers Walk");
  assert.deepEqual(carry.sets.map((set) => set.weightKg), [20, 22.5, 25]);
  assert.deepEqual(carry.sets.map((set) => set.raw), ["20 kg - 30m", "22.5 kg - 30m", "25 kg - 30m"]);
});
