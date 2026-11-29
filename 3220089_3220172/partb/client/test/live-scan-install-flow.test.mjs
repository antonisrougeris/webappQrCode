import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = p => readFileSync(new URL("../" + p, import.meta.url), "utf8");
test("mobile browser cannot create or test customer push subscriptions", () => {
  const service = read("src/services/customerPush.ts");
  assert.match(service, /requiresInstalledAppForAlerts.*Android/);
  assert.match(service, /enableCustomerPush\(\)[\s\S]*?if \(!canEnableCustomerAlerts\(\)\) throw installedAppRequired\(\);[\s\S]*?Notification.requestPermission/);
  assert.match(service, /testCustomerPush\(\)[\s\S]*?if \(!canEnableCustomerAlerts\(\)\)/);
  assert.match(service, /device\?\.standalone !== true/);
  const ui = read("src/components/liveScanCards.ts");
  assert.match(ui, /enable.hidden = appRequired/);
  assert.match(ui, /test.hidden = appRequired \|\| !active/);
  assert.match(ui, /choice.outcome === "accepted"/);
});
test("branded manifest points to actual PNGs of declared sizes", () => {
  const manifest = JSON.parse(read("public/manifest.webmanifest"));
  assert.equal(manifest.id, "/my-qr");
  for (const icon of manifest.icons) {
    assert.match(icon.src, /^\/live-brand-/);
    const png = readFileSync(new URL("../public" + icon.src, import.meta.url));
    const size = Number(icon.sizes.split("x")[0]);
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
});
test("full width QR grid override is desktop scoped", () => {
  assert.match(read("src/components/liveScanCards.css"), /@media \(min-width: 1024px\) \{\s*\.customer-qr-grid\.live-scan-grid/);
});
