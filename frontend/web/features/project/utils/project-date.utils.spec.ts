import assert from "node:assert/strict";
import { test } from "node:test";
import {
  detectTaskDatePreset,
  getTaskDatePresetRange,
} from "./project-date.utils";

test("getTaskDatePresetRange computes Monday-Sunday week bounds and full month bounds", () => {
  // 2026-12-19 is Saturday (dayOfWeek = 6)
  assert.deepEqual(getTaskDatePresetRange("TODAY", "2026-12-19"), {
    dateFrom: "2026-12-19",
    dateTo: "2026-12-19",
  });
  assert.deepEqual(getTaskDatePresetRange("THIS_WEEK", "2026-12-19"), {
    dateFrom: "2026-12-14",
    dateTo: "2026-12-20",
  });
  assert.deepEqual(getTaskDatePresetRange("NEXT_WEEK", "2026-12-19"), {
    dateFrom: "2026-12-21",
    dateTo: "2026-12-27",
  });
  assert.deepEqual(getTaskDatePresetRange("LAST_WEEK", "2026-12-19"), {
    dateFrom: "2026-12-07",
    dateTo: "2026-12-13",
  });
  assert.deepEqual(getTaskDatePresetRange("THIS_MONTH", "2026-12-19"), {
    dateFrom: "2026-12-01",
    dateTo: "2026-12-31",
  });
  assert.deepEqual(getTaskDatePresetRange("", "2026-12-19"), {
    dateFrom: "",
    dateTo: "",
  });
});

test("getTaskDatePresetRange handles Sunday and year-boundary weeks accurately", () => {
  // 2026-12-20 is Sunday (dayOfWeek = 7) -> still same week Mon 2026-12-14 .. Sun 2026-12-20
  assert.deepEqual(getTaskDatePresetRange("THIS_WEEK", "2026-12-20"), {
    dateFrom: "2026-12-14",
    dateTo: "2026-12-20",
  });
  // 2026-12-30 is Wednesday -> week spans into 2027
  assert.deepEqual(getTaskDatePresetRange("THIS_WEEK", "2026-12-30"), {
    dateFrom: "2026-12-28",
    dateTo: "2027-01-03",
  });
});

test("detectTaskDatePreset matches known presets and falls back to CUSTOM", () => {
  assert.equal(detectTaskDatePreset("", "", "2026-12-19"), "");
  assert.equal(
    detectTaskDatePreset("2026-12-14", "2026-12-20", "2026-12-19"),
    "THIS_WEEK",
  );
  assert.equal(
    detectTaskDatePreset("2026-12-01", "2026-12-31", "2026-12-19"),
    "THIS_MONTH",
  );
  assert.equal(
    detectTaskDatePreset("2026-12-15", "2026-12-18", "2026-12-19"),
    "CUSTOM",
  );
});
