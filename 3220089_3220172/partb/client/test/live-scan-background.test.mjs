import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

test("background worker renders real scans and test pushes with identical new logo assets", async () => {
  let receive;
  const notifications = [];
  const worker = readFileSync(new URL("../public/customer-messaging-sw.js", import.meta.url), "utf8");
  vm.runInNewContext(worker, {
    URL, Object,
    self: { location: { href: "https://skanare.com/customer-messaging-sw.js?v=3", origin: "https://skanare.com" },
      registration: { showNotification: async (title, options) => notifications.push({ title, options }) },
      addEventListener() {} },
    importScripts() {},
    firebase: { initializeApp() {}, messaging: () => ({ onBackgroundMessage: fn => { receive = fn; } }) },
  });
  for (const [title, tag] of [["You've been scanned! 👀", "scan-qr-1"], ["SKANARE LIVE · Test", "live-test-1"]]) {
    await receive({ data: { kind: "skanare-live", title, tag, body: "Test body", url: "/my-qr" } });
  }
  await receive({ data: { kind: "admin-push", title: "Ignore" } });
  assert.equal(notifications.length, 2);
  for (const {options} of notifications) {
    assert.equal(options.icon, "/live-brand-icon-192.png?v=3");
    assert.equal(options.badge, "/live-brand-badge.png?v=3");
    assert.equal(options.image, "/live-brand-banner.png?v=3");
  }
  assert.notEqual(notifications[0].options.tag, notifications[1].options.tag);
});
