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
  assert.match(service, /canEnableCustomerAlerts = \(\) => isInstalled\(\)/);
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


test("onboarding never pretends to launch the installed app and places switches before editors", () => {
  const ui = read("src/components/liveScanCards.ts");
  assert.match(ui, /install.hidden = !appRequired \|\| installedThisVisit \|\| !configured/);
  assert.match(ui, /enable.hidden = appRequired/);
  assert.doesNotMatch(ui, /Install \/ open SKANARE|Open SKANARE app/);
  assert.match(ui, /heading.after\(row\); else card.prepend\(row\)/);
  assert.match(ui, /toggle.disabled = pending.has\(toggle\) \|\| busy \|\| appRequired \|\| !active/);
});
test("foreground and background use the same cache-busted branding and wait for new worker", () => {
  const service = read("src/services/customerPush.ts");
  const worker = read("public/customer-messaging-sw.js");
  for (const asset of ["icon-192", "badge", "banner"]) {
    const url = "/live-brand-" + asset + ".png?v=3";
    assert.ok(service.includes(url));
    assert.ok(worker.includes(url));
  }
  assert.match(service, /updateViaCache: "none"/);
  assert.match(service, /return waitForWorker\(reg, url\)/);
});


test("both manifests keep one installed identity and launch the selected language", () => {
  const en = JSON.parse(read("public/manifest.webmanifest"));
  const el = JSON.parse(read("public/manifest-el.webmanifest"));
  assert.equal(en.id, el.id);
  assert.equal(en.scope, el.scope);
  assert.equal(en.start_url, "/my-qr");
  assert.equal(el.start_url, "/el/my-qr");
  assert.equal(en.lang, "en");
  assert.equal(el.lang, "el");
  assert.deepEqual(en.icons, el.icons);
  const localization = read("src/i18n/locale.ts");
  assert.ok(localization.includes('locale === "el" ? "/manifest-el.webmanifest" : "/manifest.webmanifest"'));
  assert.ok(read("scripts/build-localized-pages.mjs").includes('href="/manifest-el.webmanifest"'));
});
test("four bilingual onboarding stages and test action remain available", () => {
  const ui = read("src/components/liveScanCards.ts");
  for (const phrase of ["Caught someone's attention? 👀", "Τράβηξες την προσοχή κάποιου; 👀", "You're one step away!", "Ένα βήμα ακόμα!", "Ready to get noticed? 👀", "Έτοιμος να τραβήξεις τα βλέμματα; 👀", "You're ready to go!", "Όλα έτοιμα!", "Get the app", "Κατέβασε την εφαρμογή"]) assert.ok(ui.includes(phrase), phrase);
  assert.match(ui, /test.hidden = appRequired \|\| !active/);
  assert.match(ui, /await testCustomerPush\(\)/);
  assert.match(ui, /continueInApp.hidden = !installed/);
  assert.match(read("src/services/customerPush.ts"), /enabled && token === device.token && device.locale !== locale/);
});


test("desktop installation handoff rechecks app context without a reload", () => {
  const ui = read("src/components/liveScanCards.ts");
  const service = read("src/services/customerPush.ts");
  assert.match(service, /query.addEventListener\("change", onChange\)/);
  assert.match(service, /window.addEventListener\("focus", onChange\)/);
  assert.match(service, /window-controls-overlay/);
  assert.match(ui, /observeAppDisplayMode\(\(\) =>/);
  assert.match(ui, /refreshInstallPanel = reconcileAppContext/);
  assert.match(ui, /if \(appContext === inApp\)/);
  assert.match(ui, /void customerPushEnabled\(\)/);
  assert.match(ui, /version !== contextVersion/);
  assert.match(ui, /if \(!installPrompt\) \{ status.textContent = manualInstall\(\); return; \}/);
  for (const phrase of ["Already installed?", "Το έχεις ήδη εγκαταστήσει;", "How to install", "Πώς να κάνω εγκατάσταση", "even when your phone is locked", "ακόμα και με κλειδωμένο κινητό", "data-live-install-help"]) assert.ok(!ui.includes(phrase), phrase);
});


test("iPhone and iPad display four inline install steps without install or dismissal buttons", () => {
  const ui = read("src/components/liveScanCards.ts");
  const guide = ui.split('data-live-ios-install hidden')[1].split('</section>')[0];
  assert.equal((guide.match(/<li>/g) || []).length, 4);
  assert.doesNotMatch(guide, /<button|Got it|If you see|Αν βλέπεις/);
  assert.match(guide, /live-ios-inline live-ios-menu/);
  assert.match(guide, /live-ios-inline live-ios-share/);
  assert.match(guide, /fill="#34c759"/);
  assert.match(guide, /src="\/live-brand-icon-192\.png\?v=3"/);
  for (const phrase of ["Open the Safari menu", "and then Share", "Add to Home Screen", "Open as Web App", "Open SKANARE", "Άνοιξε το μενού του Safari", "και μετά Κοινοποίηση", "Προσθήκη στην αρχική οθόνη", "Άνοιγμα ως εφαρμογή ιστού", "Άνοιξε το SKANARE"]) assert.ok(guide.includes(phrase), phrase);
  assert.match(ui, /iosInstall.hidden = !appRequired \|\| !appleMobile \|\| !configured/);
  assert.match(ui, /install.hidden = !appRequired \|\| installedThisVisit \|\| !configured \|\| appleMobile/);
  assert.match(ui, /const installed = appRequired && installedThisVisit && !appleMobile/);
  assert.match(ui, /if \(appleMobile \|\| canEnableCustomerAlerts\(\) \|\| installedThisVisit \|\| installing\) return/);
});
