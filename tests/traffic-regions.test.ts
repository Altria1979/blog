import assert from "node:assert/strict";
import test from "node:test";
import { regionName } from "../lib/traffic-regions";

test("region labels use country, subdivision and display locale, preserving leading zeros", () => {
  assert.equal(regionName("CN", "GD", "zh"), "广东省");
  assert.equal(regionName("CN", "GD", "ja"), "広東省");
  assert.equal(regionName("US", "CA", "en"), "California");
  assert.equal(regionName("CA", "ON", "zh"), "安大略省");
  assert.equal(regionName("JP", "01", "ja"), "北海道");
  assert.equal(regionName("JP", "13", "zh"), "东京都");
  assert.equal(regionName("KR", "11", "en"), "Seoul");
  assert.equal(regionName("GB", "ENG", "en"), "England");
  assert.equal(regionName("JP", "CA", "zh"), "JP-CA");
});
