import assert from "node:assert/strict";
import test from "node:test";
import { themePreference } from "../lib/theme.ts";

test("a missing or invalid saved preference defaults to dark", () => {
  for (const value of [null, undefined, "", "auto", "invalid"]) {
    assert.equal(themePreference(value), "dark");
  }
});

test("an explicit theme choice takes precedence over the default", () => {
  for (const value of ["light", "system", "dark"]) {
    assert.equal(themePreference(value), value);
  }
});
