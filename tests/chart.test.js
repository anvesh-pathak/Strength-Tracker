import test from "node:test";
import assert from "node:assert/strict";
import { chartTicks } from "../src/chart.js";

test("rep axes use distinct whole-number ticks, including zero and small rep counts", () => {
  for (const maximum of [0, 1, 2, 7, 10, 20, 101]) {
    const ticks = chartTicks(maximum, "reps");
    assert.ok(ticks.every(Number.isInteger), `Fractional tick for ${maximum} reps`);
    assert.equal(new Set(ticks).size, ticks.length, `Repeated tick for ${maximum} reps`);
    assert.equal(ticks[0], 0);
    assert.ok(ticks.at(-1) > maximum);
    assert.ok(ticks.every((value, index) => index === 0 || value - ticks[index - 1] === ticks[1]));
  }
});

test("weight axes use multiples of 5 kg and end above the heaviest set", () => {
  assert.deepEqual(chartTicks(60, "weightKg"), [0, 20, 40, 60, 80]);
  assert.deepEqual(chartTicks(22.5, "weightKg"), [0, 5, 10, 15, 20, 25]);
  assert.deepEqual(chartTicks(10, "weightKg"), [0, 5, 10, 15]);
  assert.deepEqual(chartTicks(0, "weightKg"), [0, 5]);
  for (const maximum of [0, 2.5, 7.5, 17.5, 30, 45, 70, 140, 300]) {
    const ticks = chartTicks(maximum, "weightKg");
    assert.ok(ticks.every((value) => value % 5 === 0), `Tick not a multiple of 5 for ${maximum} kg`);
    assert.ok(ticks.at(-1) > maximum);
    assert.ok(ticks.length <= 7);
  }
});
