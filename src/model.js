export const TRACKING_START_DATE = "2026-11-01T00:00:00.000Z";

export const METRICS = [
  { key: "weightKg", label: "Heaviest set", unit: "kg" },
  { key: "reps", label: "Most reps in a set", unit: "reps" },
  { key: "durationSeconds", label: "Longest set", unit: "s" },
  { key: "distanceMeters", label: "Farthest set", unit: "m" },
];

export function isStrengthType(type) {
  return typeof type === "string" && [
    "weighttraining", "strengthtraining", "weightlifting",
  ].includes(type.toLowerCase().replace(/[\s_-]/g, ""));
}

export function exerciseKey(name) {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

const excludedExercises = new Set([
  "Banded Ankle Mobility",
  "Boat to V Sit-ups",
  "Dead Bug",
  "Hip Mobility",
  "L2,4\"",
  "L2,4",
  "Russian Twist (Weighted)",
  "Shoulder Mobility",
  "Shoulder Taps",
  "Walking Lunge",
].map(exerciseKey));

const farmersWalkCombinedLoadIds = new Set(["21201379705", "21284401525", "21376555246"]);

export function workoutsSinceStart(workouts) {
  return workouts.filter((workout) => workout.date >= TRACKING_START_DATE);
}

export function sortWorkouts(workouts) {
  return [...workouts].sort((a, b) =>
    a.date.localeCompare(b.date) || a.id.localeCompare(b.id, "en", { numeric: true }));
}

export function mergeWorkouts(existing, incoming) {
  const byId = new Map(existing.map((workout) => [workout.id, workout]));
  let added = 0;
  let duplicates = 0;
  for (const workout of incoming) {
    if (byId.has(workout.id)) {
      duplicates += 1;
    } else {
      byId.set(workout.id, workout);
      added += 1;
    }
  }
  return { workouts: sortWorkouts([...byId.values()]), added, duplicates };
}

function record(value, label) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  return value;
}

function text(value, label, maximum = 300) {
  if (typeof value !== "string" || !value.trim() || value.length > maximum) {
    throw new Error(`${label} must be non-empty text, at most ${maximum} characters.`);
  }
  return value;
}

function measurement(value, label, integer = false) {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 ||
      (integer && !Number.isSafeInteger(value))) {
    throw new Error(`${label} must be a non-negative ${integer ? "integer" : "number"}, or null.`);
  }
  return value;
}

export function validateDataset(input) {
  const data = record(input, "Dataset");
  if (data.version !== 1 || !Array.isArray(data.workouts) || data.workouts.length > 10000) {
    throw new Error("Use a version 1 Strength Tracker JSON file with a workouts array (up to 10,000 sessions).");
  }
  const ids = new Set();
  const workouts = data.workouts.map((inputWorkout, index) => {
    const label = `Workout ${index + 1}`;
    const workout = record(inputWorkout, label);
    const id = text(workout.id, `${label} ID`, 30);
    if (!/^\d+$/.test(id) || ids.has(id)) {
      throw new Error(`${label} needs a unique numeric Strava activity ID.`);
    }
    ids.add(id);
    const date = text(workout.date, `${label} date`, 30);
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(date) ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString() !== date) {
      throw new Error(`${label} has an invalid UTC date.`);
    }
    if (!isStrengthType(workout.type)) {
      throw new Error(`${label} is not a strength session.`);
    }
    if (!Array.isArray(workout.exercises) || workout.exercises.length > 500) {
      throw new Error(`${label} needs an exercises array (up to 500 exercises).`);
    }
    const exercises = workout.exercises.map((inputExercise) => {
      const exercise = record(inputExercise, `${label} exercise`);
      const name = text(exercise.name, `${label} exercise name`);
      if (!Array.isArray(exercise.sets) || !exercise.sets.length || exercise.sets.length > 1000) {
        throw new Error(`${name} needs between 1 and 1,000 recorded sets.`);
      }
      const sets = exercise.sets.map((inputSet) => {
        const set = record(inputSet, `${name} set`);
        if (!Number.isSafeInteger(set.number) || set.number < 1) {
          throw new Error(`${name} has an invalid set number.`);
        }
        const raw = text(set.raw, `${name} recorded set`, 2000);
        const weightKg = measurement(set.weightKg, `${name} weight`);
        const correctCombinedLoad = farmersWalkCombinedLoadIds.has(id) &&
          exerciseKey(name) === "farmers walk" && weightKg === 40 && /^40\s*kg\b/i.test(raw);
        return {
          number: set.number,
          raw: correctCombinedLoad ? raw.replace(/^40\s*kg\b/i, "20 kg") : raw,
          weightKg: correctCombinedLoad ? 20 : weightKg,
          reps: measurement(set.reps, `${name} reps`, true),
          durationSeconds: measurement(set.durationSeconds, `${name} duration`),
          distanceMeters: measurement(set.distanceMeters, `${name} distance`),
        };
      });
      return { name, sets };
    });
    return {
      id,
      date,
      name: text(workout.name, `${label} name`),
      type: "Weight Training",
      durationSeconds: measurement(workout.durationSeconds, `${label} elapsed time`),
      exercises,
    };
  });
  return { version: 1, workouts: sortWorkouts(workouts) };
}

export function groupExercises(workouts) {
  const grouped = new Map();
  for (const workout of sortWorkouts(workouts)) {
    for (const exercise of workout.exercises) {
      const key = exerciseKey(exercise.name);
      if (excludedExercises.has(key)) continue;
      if (!grouped.has(key)) grouped.set(key, { name: exercise.name, sessions: [] });
      const group = grouped.get(key);
      const previous = group.sessions.at(-1);
      if (previous?.workoutId === workout.id) {
        previous.sets.push(...exercise.sets);
      } else {
        group.sessions.push({
          workoutId: workout.id,
          date: workout.date,
          workoutName: workout.name,
          sets: [...exercise.sets],
        });
      }
    }
  }
  return [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function availableMetrics(exercise) {
  const perHand = exerciseKey(exercise.name) === "farmers walk";
  return METRICS.filter((metric) =>
    exercise.sessions.some((session) => session.sets.some((set) => set[metric.key] !== null)))
    .map((metric) => perHand && metric.key === "weightKg" ? { ...metric, unit: "kg per hand" } : metric);
}

export function defaultMetric(exercise) {
  const metrics = availableMetrics(exercise);
  const loaded = exercise.sessions.some((session) =>
    session.sets.some((set) => set.weightKg !== null && set.weightKg > 0));
  return (loaded && metrics.find((metric) => metric.key === "weightKg")) ||
    metrics.find((metric) => metric.key === "reps") || metrics[0];
}

export function exerciseSeries(exercise, key) {
  return exercise.sessions.flatMap((session) => {
    const values = session.sets.map((set) => set[key]).filter((value) => value !== null);
    if (!values.length) return [];
    return [{ date: session.date, value: Math.max(...values), workoutName: session.workoutName }];
  });
}

export function unparsedSetCount(workouts) {
  return workouts.reduce((total, workout) => total + workout.exercises.reduce((count, exercise) =>
    count + exercise.sets.filter((set) => METRICS.every((metric) => set[metric.key] === null)).length, 0), 0);
}

const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

export function formatMeasure(value, metric) {
  return `${numberFormat.format(value)} ${metric.unit}`;
}

export function formatDate(date) {
  return dateFormat.format(new Date(date));
}

export function localDay(date) {
  const value = new Date(date);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}
