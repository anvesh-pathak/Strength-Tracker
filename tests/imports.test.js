import test from "node:test";
import assert from "node:assert/strict";
import { parseActivityDate, parseCsv, parseExercises, parseSet, parseStravaCsv, readStravaFile, serializeCsv } from "../src/imports.js";
import { availableMetrics, groupExercises, validateDataset } from "../src/model.js";

const headers = ["Activity ID", "Activity Date", "Activity Name", "Activity Type", "Activity Description", "Elapsed Time"];
const row = (id, type, description, date = "Dec 17, 2026, 11:00:22 AM") =>
  [id, date, "Test strength session", type, description, "1200"];

test("CSV preserves quoted exercise descriptions, newlines, commas, and escaped quotes", () => {
  const input = [headers, row("1", "Weight Training", 'Logged with hevyapp.com\r\n\r\nPress, "strict"\r\nSet 1: 20 kg x 10')];
  const csv = "\uFEFF" + serializeCsv(input);
  assert.deepEqual(parseCsv(csv), input);
  const result = parseStravaCsv(csv);
  assert.equal(result.workouts[0].exercises[0].name, 'Press, "strict"');
  assert.equal(result.workouts[0].exercises[0].sets[0].weightKg, 20);
});

test("only explicit strength activity types are imported, regardless of activity title", () => {
  const csv = serializeCsv([
    headers,
    row("1", "Weight Training", "Squat\nSet 1: 20 kg x 5"),
    row("2", "Workout", "Squat\nSet 1: 20 kg x 5"),
    row("3", "Run", ""),
    row("4", "Strength Training", ""),
  ]);
  const result = parseStravaCsv(csv);
  assert.deepEqual(result.workouts.map((workout) => workout.id), ["1", "4"]);
  assert.equal(result.skipped, 2);
  assert.equal(result.noDetails, 1);
  assert.deepEqual(result.workouts[1].exercises, []);
});

test("CSV and JSON imports ignore pre-November workouts and include November 1", async () => {
  const old = row("1", "Weight Training", "Set 1: no exercise heading", "2026-10-31T23:59:59Z");
  old[5] = "unneeded old duration";
  const result = parseStravaCsv(serializeCsv([
    headers,
    old,
    row("2", "Weight Training", "Squat\nSet 1: 20 kg x 5", "2026-11-01T00:00:00Z"),
    row("3", "Weight Training", "Squat\nSet 1: 30 kg x 5"),
  ]));
  assert.deepEqual(result.workouts.map((workout) => workout.id), ["2", "3"]);
  assert.equal(result.beforeStart, 1);
  const backup = {
    version: 1,
    workouts: [
      { ...result.workouts[0], id: "1", date: "2026-10-31T23:59:59.000Z" },
      result.workouts[0],
    ],
  };
  const restored = await readStravaFile(new File([JSON.stringify(backup)], "workouts.json"));
  assert.deepEqual(restored.workouts.map((workout) => workout.id), ["2"]);
  assert.equal(restored.beforeStart, 1);
});

test("set parsing keeps all recorded measurement types and warm-up annotations", () => {
  const exercises = parseExercises(
    "Logged with hevyapp.com\n\nBench Press\nSet 1: 20 kg x 10 [Warm-up]\nSet 2: 60 kg x 5\n\nDead Bug\nSet 1: 12 reps\n\nMobility\nSet 1: 1min 16s\n\nFarmers Walk\nSet 1: 40 kg - 36m",
  );
  assert.equal(exercises.length, 4);
  assert.deepEqual(exercises[0].sets[0], {
    number: 1, raw: "20 kg x 10 [Warm-up]", weightKg: 20, reps: 10, durationSeconds: null, distanceMeters: null,
  });
  assert.equal(exercises[1].sets[0].reps, 12);
  assert.equal(exercises[2].sets[0].durationSeconds, 76);
  assert.equal(exercises[3].sets[0].weightKg, 40);
  assert.equal(exercises[3].sets[0].distanceMeters, 36);
  assert.equal(exercises[3].sets[0].reps, null);
});

test("confirmed Farmers Walk corrections survive CSV and JSON imports without changing future loads", async () => {
  const result = parseStravaCsv(serializeCsv([
    headers,
    row("21201379705", "Weight Training", "Farmers Walk\nSet 1: 40 kg - 30m\nSet 2: 40 kg - 36m\n\nBench Press\nSet 1: 40 kg x 5"),
    row("999999999003", "Weight Training", "Farmers Walk\nSet 1: 40 kg - 36m", "2026-12-18T11:00:22Z"),
  ]));
  const corrected = result.workouts[0].exercises[0];
  assert.deepEqual(corrected.sets.map((set) => set.weightKg), [20, 20]);
  assert.deepEqual(corrected.sets.map((set) => set.raw), ["20 kg - 30m", "20 kg - 36m"]);
  assert.deepEqual(corrected.sets.map((set) => set.distanceMeters), [30, 36]);
  assert.equal(result.workouts[0].exercises[1].sets[0].weightKg, 40);
  assert.equal(result.workouts[1].exercises[0].sets[0].weightKg, 40);
  const legacyBackup = {
    version: 1,
    workouts: [{
      ...result.workouts[0],
      exercises: [{
        name: "Farmers Walk",
        sets: [{ ...corrected.sets[0], raw: "40 kg - 30m", weightKg: 40 }],
      }],
    }],
  };
  const restored = await readStravaFile(new File([JSON.stringify(legacyBackup)], "workouts.json"));
  assert.equal(restored.workouts[0].exercises[0].sets[0].weightKg, 20);
  assert.equal(restored.workouts[0].exercises[0].sets[0].raw, "20 kg - 30m");
  assert.deepEqual(validateDataset({ version: 1, workouts: restored.workouts }).workouts, restored.workouts);
});

test("zero is retained only when recorded, and absent metrics aren't offered", () => {
  const result = parseStravaCsv(serializeCsv([
    headers,
    row("1", "Weight Training", "Push Up\nSet 1: 0 reps\n\nSquat\nSet 1: 0 kg x 10"),
  ]));
  const exercises = groupExercises(result.workouts);
  const pushUp = exercises.find((exercise) => exercise.name === "Push Up");
  const squat = exercises.find((exercise) => exercise.name === "Squat");
  assert.deepEqual(availableMetrics(pushUp).map((metric) => metric.key), ["reps"]);
  assert.equal(pushUp.sessions[0].sets[0].reps, 0);
  assert.equal(pushUp.sessions[0].sets[0].weightKg, null);
  assert.deepEqual(availableMetrics(squat).map((metric) => metric.key), ["weightKg", "reps"]);
  assert.equal(squat.sessions[0].sets[0].weightKg, 0);
});

test("unrecognized set formats are preserved and reported without guessed measurements", () => {
  const result = parseStravaCsv(serializeCsv([
    headers, row("1", "Weight Training", "Cable Press\nSet 1: resistance level medium"),
  ]));
  assert.equal(result.unparsed, 1);
  assert.equal(result.workouts[0].exercises[0].sets[0].raw, "resistance level medium");
  assert.deepEqual(availableMetrics(groupExercises(result.workouts)[0]), []);
});

test("pound weights, timed holds, and distance units are converted without inventing reps", () => {
  assert.equal(parseSet("20 lbs x 5", 1).weightKg, 9.071847400000001);
  const hold = parseSet("10 kg - 2min 0s", 1);
  assert.equal(hold.durationSeconds, 120);
  assert.equal(hold.weightKg, 10);
  assert.equal(hold.reps, null);
  assert.equal(parseSet("20 kg - 0.5km", 1).distanceMeters, 500);
  assert.equal(parseSet("31s", 1).durationSeconds, 31);
});

test("Strava dates use UTC, handle noon and midnight, and reject invalid calendar dates", () => {
  assert.equal(parseActivityDate("Dec 17, 2026, 11:00:22 AM"), "2026-12-17T11:00:22.000Z");
  assert.equal(parseActivityDate("Jan 21, 2026, 12:20:02 PM"), "2026-01-21T12:20:02.000Z");
  assert.equal(parseActivityDate("Jan 5, 2026, 12:04:39 AM"), "2026-01-05T00:04:39.000Z");
  assert.equal(parseActivityDate("2026-12-17T16:30:22+05:30"), "2026-12-17T11:00:22.000Z");
  assert.throws(() => parseActivityDate("Feb 30, 2026, 11:00:22 AM"), /Invalid/);
  assert.throws(() => parseActivityDate("2026-02-30T11:00:22Z"), /Unrecognized/);
});

test("invalid CSV, malformed strength records, and corrupt backups fail explicitly", async () => {
  assert.throws(() => parseCsv('a,b\n"unfinished'), /quoted field/);
  assert.throws(() => parseStravaCsv("name,weight\nSquat,20"), /Missing columns/);
  assert.throws(() => parseStravaCsv(serializeCsv([headers, row("1", "Weight Training", "Set 1: 10 reps")])), /without an exercise/);
  assert.throws(() => parseStravaCsv(serializeCsv([headers, row("1", "Weight Training", "", "invalid")])), /CSV record 2/);
  const good = parseStravaCsv(serializeCsv([headers, row("1", "Weight Training", "Squat\nSet 1: 10 kg x 5")])).workouts;
  assert.throws(() => validateDataset({ version: 1, workouts: [{ ...good[0], type: "Run" }] }), /not a strength/);
  assert.throws(() => validateDataset({ version: 1, workouts: [good[0], good[0]] }), /unique numeric/);
  await assert.rejects(readStravaFile(new File(["{}"], "backup.json")), /version 1/);
  await assert.rejects(readStravaFile(new File(["data"], "workout.fit")), /standalone FIT/);
});
