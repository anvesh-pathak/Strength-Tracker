import test from "node:test";
import assert from "node:assert/strict";
import { availableMetrics, defaultMetric, exerciseSeries, groupExercises, mergeWorkouts } from "../src/model.js";
import { parseStravaCsv, serializeCsv } from "../src/imports.js";

const headers = ["Activity ID", "Activity Date", "Activity Name", "Activity Type", "Activity Description"];
const session = (id, date, description) => [id, date, "Test strength session", "Weight Training", description];

test("re-importing activity IDs doesn't duplicate or overwrite existing sessions", () => {
  const data = parseStravaCsv(serializeCsv([
    headers,
    session("2", "2026-12-17T11:00:22Z", "Bench Press\nSet 1: 60 kg x 5"),
    session("1", "2026-12-09T11:00:22Z", "Bench Press\nSet 1: 40 kg x 10"),
  ])).workouts;
  const initial = mergeWorkouts([], data);
  assert.deepEqual(initial.workouts.map((workout) => workout.id), ["1", "2"]);
  assert.equal(initial.added, 2);
  const repeated = mergeWorkouts(initial.workouts, [data[0], { ...data[1], name: "changed" }]);
  assert.equal(repeated.added, 0);
  assert.equal(repeated.duplicates, 2);
  assert.equal(repeated.workouts[1].name, "Test strength session");
});

test("exercise graphs use actual maximum set values per session, with missing metrics omitted", () => {
  const data = parseStravaCsv(serializeCsv([
    headers,
    session("1", "2026-12-02T11:00:22Z", "Bench Press\nSet 1: 35 kg x 7\nSet 2: 40 kg x 5"),
    session("2", "2026-12-09T11:00:22Z", "bench  press\nSet 1: 10 reps"),
    session("3", "2026-12-17T11:00:22Z", "Bench Press\nSet 1: 50 kg x 5\nSet 2: 60 kg x 5"),
  ])).workouts;
  const exercises = groupExercises(data);
  assert.equal(exercises.length, 1);
  assert.equal(exercises[0].sessions.length, 3);
  assert.deepEqual(exerciseSeries(exercises[0], "weightKg").map((point) => point.value), [40, 60]);
  assert.deepEqual(exerciseSeries(exercises[0], "reps").map((point) => point.value), [7, 10, 5]);
  assert.equal(defaultMetric(exercises[0]).key, "weightKg");
  assert.deepEqual(availableMetrics(exercises[0]).map((metric) => metric.key), ["weightKg", "reps"]);
});

test("bodyweight and timed exercises default to their recorded measurement, not a zero weight", () => {
  const data = parseStravaCsv(serializeCsv([
    headers,
    session("1", "2026-12-17T11:00:22Z", "Push Up\nSet 1: 0 kg x 10\n\nPlank\nSet 1: 1min 16s"),
  ])).workouts;
  const exercises = groupExercises(data);
  assert.equal(defaultMetric(exercises.find((exercise) => exercise.name === "Push Up")).key, "reps");
  assert.equal(defaultMetric(exercises.find((exercise) => exercise.name === "Plank")).key, "durationSeconds");
});

test("a first-time imported exercise creates its own group with one recorded point", () => {
  const existing = parseStravaCsv(serializeCsv([
    headers, session("1", "2026-12-02T11:00:22Z", "Bench Press\nSet 1: 35 kg x 7"),
  ])).workouts;
  const incoming = parseStravaCsv(serializeCsv([
    headers, session("2", "2026-12-18T11:00:22Z", "First-time test exercise\nSet 1: 12.5 kg x 8"),
  ])).workouts;
  const merged = mergeWorkouts(existing, incoming);
  const repeated = mergeWorkouts(merged.workouts, incoming);
  const exercises = groupExercises(repeated.workouts);
  assert.equal(exercises.length, 2);
  const firstTime = exercises.find((exercise) => exercise.name === "First-time test exercise");
  assert.equal(firstTime.sessions.length, 1);
  assert.deepEqual(exerciseSeries(firstTime, "weightKg").map((point) => point.value), [12.5]);
  assert.deepEqual(exerciseSeries(exercises.find((exercise) => exercise.name === "Bench Press"), "weightKg").map((point) => point.value), [35]);
});

test("removed exercise cards stay excluded after imports without changing other recorded sets", () => {
  const removed = [
    "Banded Ankle Mobility", "Boat to V Sit-ups", "Dead Bug", "Hip Mobility",
    "L2,4\"", "Russian Twist (Weighted)", "Shoulder Mobility", "Shoulder Taps", "Walking Lunge",
  ];
  const existing = parseStravaCsv(serializeCsv([
    headers,
    session("1", "2026-12-02T11:00:22Z", [
      ...removed.map((name) => `${name}\nSet 1: 10 reps`),
      "Bench Press\nSet 1: 35 kg x 7",
    ].join("\n\n")),
  ])).workouts;
  const incoming = parseStravaCsv(serializeCsv([
    headers,
    session("2", "2026-12-18T11:00:22Z", [
      ...removed.map((name) => `${name.toUpperCase().replaceAll(" ", "   ")}\nSet 1: 12 reps`),
      "L2,4\nSet 1: 12 reps",
      "Bench Press\nSet 1: 40 kg x 5",
      "First-time test exercise\nSet 1: 12.5 kg x 8",
    ].join("\n\n")),
  ])).workouts;
  const exercises = groupExercises(mergeWorkouts(existing, incoming).workouts);
  assert.deepEqual(exercises.map((exercise) => exercise.name), ["Bench Press", "First-time test exercise"]);
  const bench = exercises[0];
  assert.deepEqual(exerciseSeries(bench, "weightKg").map((point) => point.value), [35, 40]);
  assert.equal(bench.sessions[0].sets[0].raw, "35 kg x 7");
  assert.equal(exercises[1].sessions.length, 1);
  assert.equal(existing[0].exercises.length, 10, "The original workout data must remain intact");
});
