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

test("weight axes keep their fractional scale", () => {
  assert.deepEqual(chartTicks(10, "weightKg"), [0, 2.875, 5.75, 8.625, 11.5]);
});
