"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { scanCandidate, mayClaim } = require("../scan-notifications");
const now = 100000;
const qr = { scans: 2, userId: "u", notificationsEnabled: true, lastScannedAt: { toMillis: () => now } };
test("only opted-in new scans trigger alerts", () => {
  assert.deepEqual(scanCandidate({ scans: 1 }, qr, now), { userId: "u", count: 2, time: now });
  for (const after of [{ ...qr, notificationsEnabled: false }, { ...qr, userId: null }, { ...qr, scans: 1 }, { ...qr, lastScannedAt: { toMillis: () => now - 61000 } }]) {
    assert.equal(scanCandidate({ scans: 1 }, after, now), null);
  }
});
test("claim checks owner, opt-in, duplicates, cooldown and ordering", () => {
  const s = scanCandidate({ scans: 1 }, qr, now);
  assert.equal(mayClaim(qr,s),true);
  for (const current of [{...qr,userId:"other"},{...qr,notificationsEnabled:false},{...qr,lastScanAlertCount:2},{...qr,lastScanAlertTime:now-1000},{...qr,lastScanAlertTime:now+1000}]) assert.equal(mayClaim(current,s),false);
  assert.equal(mayClaim({...qr,lastScanAlertTime:now-30000,lastScanAlertCount:1},s),true);
});
