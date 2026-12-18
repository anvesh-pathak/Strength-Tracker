import {
  TRACKING_START_DATE, isStrengthType, exerciseKey, mergeWorkouts,
  validateDataset, unparsedSetCount, workoutsSinceStart,
} from "./model.js";
import { MAX_TEXT_BYTES, readArchiveCsv } from "./zip.js";

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let closedQuote = false;
  const input = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
          closedQuote = true;
        }
      } else {
        field += character;
      }
    } else if (character === "," || character === "\n" || character === "\r") {
      row.push(field);
      field = "";
      closedQuote = false;
      if (character !== ",") {
        if (character === "\r" && input[index + 1] === "\n") index += 1;
        if (row.some((value) => value.trim())) rows.push(row);
        row = [];
      }
    } else if (character === '"') {
      if (field.length || closedQuote) throw new Error("Invalid CSV quoting. Use the original Strava activities.csv.");
      quoted = true;
    } else if (closedQuote) {
      if (!/\s/.test(character)) throw new Error("Unexpected text after a quoted CSV field.");
    } else {
      field += character;
    }
  }
  if (quoted) throw new Error("The CSV ends inside a quoted field. The file may be incomplete.");
  row.push(field);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

export function serializeCsv(rows) {
  return rows.map((row) => row.map((value) => {
    const field = String(value ?? "");
    return /[",\r\n]/.test(field) ? `"${field.replaceAll('"', '""')}"` : field;
  }).join(",")).join("\r\n") + "\r\n";
}

const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function validDay(year, month, day) {
  const date = new Date(Date.UTC(year, month, day));
  return year >= 1900 && date.getUTCFullYear() === year &&
    date.getUTCMonth() === month && date.getUTCDate() === day;
}

export function parseActivityDate(input) {
  const value = input.trim();
  const match = value.match(/^([a-z]{3}) (\d{1,2}), (\d{4}), (\d{1,2}):(\d{2}):(\d{2}) (AM|PM)$/i);
  if (match) {
    const month = months.indexOf(match[1].toLowerCase());
    const day = Number(match[2]);
    const year = Number(match[3]);
    const hour = Number(match[4]);
    const minute = Number(match[5]);
    const second = Number(match[6]);
    if (month < 0 || !validDay(year, month, day) || hour < 1 || hour > 12 || minute > 59 || second > 59) {
      throw new Error(`Invalid Strava activity date: ${value}`);
    }
    const hour24 = hour % 12 + (match[7].toUpperCase() === "PM" ? 12 : 0);
    return new Date(Date.UTC(year, month, day, hour24, minute, second)).toISOString();
  }
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})?)?$/i);
  if (iso && validDay(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])) &&
      (!iso[4] || (Number(iso[4]) < 24 && Number(iso[5]) < 60 && Number(iso[6]) < 60))) {
    const normalized = value.replace(" ", "T");
    const zoned = /(?:Z|[+-]\d{2}:\d{2})$/i.test(normalized) ? normalized :
      normalized + (iso[4] ? "Z" : "T00:00:00Z");
    if (Number.isFinite(Date.parse(zoned))) return new Date(zoned).toISOString();
  }
  throw new Error(`Unrecognized activity date: ${value || "(empty)"}. Use the original Strava export.`);
}

function parseDuration(value) {
  const match = value.match(/^(?:(\d+(?:\.\d+)?)\s*(?:h|hr|hours?)\s*)?(?:(\d+(?:\.\d+)?)\s*(?:min|mins|minutes?)\s*)?(?:(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)\s*)?$/i);
  if (match && match.slice(1).some((part) => part !== undefined)) {
    return Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
  }
  return null;
}

function weightKg(value, unit) {
  return Number(value) * (unit.toLowerCase().startsWith("lb") ? 0.45359237 : 1);
}

export function parseSet(raw, number) {
  const set = { number, raw, weightKg: null, reps: null, durationSeconds: null, distanceMeters: null };
  const value = raw.replace(/\s*\[[^\]]*\]/g, "").trim();
  const loadedReps = value.match(/^(\d+(?:\.\d+)?)\s*(kg|lbs?)\s*[x×]\s*(\d+)\s*(?:reps?)?$/i);
  if (loadedReps) {
    set.weightKg = weightKg(loadedReps[1], loadedReps[2]);
    set.reps = Number(loadedReps[3]);
    return set;
  }
  const reps = value.match(/^(\d+)\s*reps?$/i);
  if (reps) {
    set.reps = Number(reps[1]);
    return set;
  }
  const load = value.match(/^(\d+(?:\.\d+)?)\s*(kg|lbs?)(?:\s*-\s*(.+))?$/i);
  const remainder = load ? load[3] : value;
  if (load && remainder === undefined) {
    set.weightKg = weightKg(load[1], load[2]);
    return set;
  }
  const distance = remainder.match(/^(\d+(?:\.\d+)?)\s*(km|m|ft|mi)$/i);
  const duration = parseDuration(remainder);
  if (distance) {
    const factors = { km: 1000, m: 1, ft: 0.3048, mi: 1609.344 };
    set.distanceMeters = Number(distance[1]) * factors[distance[2].toLowerCase()];
  } else if (duration !== null) {
    set.durationSeconds = duration;
  }
  if (load && (distance || duration !== null)) set.weightKg = weightKg(load[1], load[2]);
  return set;
}

export function parseExercises(description) {
  const exercises = new Map();
  let heading = null;
  let current = null;
  for (const sourceLine of description.split(/\r?\n/)) {
    const line = sourceLine.trim();
    if (!line) continue;
    const match = line.match(/^Set\s+(\d+)\s*:\s*(.*)$/i);
    if (match) {
      if (!heading || !match[2].trim()) {
        throw new Error("A workout description contains a set without an exercise name or recorded entry.");
      }
      if (!current) {
        const key = exerciseKey(heading);
        if (!exercises.has(key)) exercises.set(key, { name: heading, sets: [] });
        current = exercises.get(key);
      }
      current.sets.push(parseSet(match[2].trim(), Number(match[1])));
    } else if (!/^Logged with\b/i.test(line)) {
      heading = line;
      current = null;
    }
  }
  return [...exercises.values()];
}

function importResult(workouts, skipped = 0, duplicates = 0, beforeStart = 0) {
  const retained = workoutsSinceStart(workouts);
  return {
    workouts: retained,
    skipped,
    duplicates,
    beforeStart: beforeStart + workouts.length - retained.length,
    noDetails: retained.filter((workout) => !workout.exercises.length).length,
    unparsed: unparsedSetCount(retained),
  };
}

export function parseStravaCsv(text) {
  const rows = parseCsv(text);
  if (!rows.length) throw new Error("The CSV is empty.");
  const headers = rows[0].map((header) => header.trim().toLowerCase());
  const required = ["activity id", "activity date", "activity name", "activity type", "activity description"];
  const missing = required.filter((header) => !headers.includes(header));
  if (missing.length) {
    throw new Error(`This isn't Strava activities.csv. Missing columns: ${missing.join(", ")}.`);
  }
  const get = (row, header) => {
    const positions = headers.flatMap((value, index) => value === header ? [index] : []);
    return positions.map((index) => row[index]?.trim() ?? "").find((value) => value !== "") ?? "";
  };
  const workouts = [];
  let skipped = 0;
  let beforeStart = 0;
  for (let index = 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (row.length !== headers.length) throw new Error(`CSV record ${index + 1} has the wrong number of columns.`);
    const type = get(row, "activity type");
    if (!isStrengthType(type)) {
      skipped += 1;
      continue;
    }
    try {
      const date = parseActivityDate(get(row, "activity date"));
      if (date < TRACKING_START_DATE) {
        beforeStart += 1;
        continue;
      }
      const elapsed = get(row, "elapsed time");
      let durationSeconds = null;
      if (elapsed) {
        if (!/^\d+(?:\.\d+)?$/.test(elapsed) || !Number.isFinite(Number(elapsed))) {
          throw new Error("Invalid elapsed time.");
        }
        durationSeconds = Number(elapsed);
      }
      workouts.push({
        id: get(row, "activity id"),
        date,
        name: get(row, "activity name"),
        type: "Weight Training",
        durationSeconds,
        exercises: parseExercises(get(row, "activity description")),
      });
    } catch (error) {
      throw new Error(`CSV record ${index + 1}: ${error.message}`, { cause: error });
    }
  }
  const merged = mergeWorkouts([], workouts);
  const data = validateDataset({ version: 1, workouts: merged.workouts });
  return importResult(data.workouts, skipped, merged.duplicates, beforeStart);
}

export async function readStravaFile(file) {
  const extension = file.name.split(".").at(-1).toLowerCase();
  if (extension === "zip") return parseStravaCsv(await readArchiveCsv(file));
  if (!["csv", "json"].includes(extension)) {
    throw new Error("Choose a Strava ZIP, activities.csv, or a tracker JSON backup. This tracker doesn't read standalone FIT, GPX, or TCX files.");
  }
  if (file.size > MAX_TEXT_BYTES) throw new Error("CSV and JSON files must be at most 20 MB.");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  if (extension === "csv") return parseStravaCsv(text);
  const data = validateDataset(JSON.parse(text.replace(/^\uFEFF/, "")));
  return importResult(data.workouts);
}
