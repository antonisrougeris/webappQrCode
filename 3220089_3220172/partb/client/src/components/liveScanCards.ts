import type { QrCode } from "../services/qr";
import { locale } from "../i18n/locale";
import { isInstalled, isAppleMobile, requiresInstalledAppForAlerts, observeAppDisplayMode, canEnableCustomerAlerts, prepareCustomerInstall, liveConfigured, enableCustomerPush, disableCustomerPush,
  customerPushEnabled, testCustomerPush, setScanAlerts } from "../services/customerPush";
import "./liveScanCards.css";

const tr = (en: string, el: string) => locale === "el" ? el : en;
type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> };
const INSTALL_KEY = "skanare-live-install-accepted";
let installPrompt: InstallEvent | undefined;
let installedThisVisit = false;
try { installedThisVisit = localStorage.getItem(INSTALL_KEY) === "1"; } catch { /* storage unavailable */ }
let refreshInstallPanel: (() => void) | undefined;
function rememberInstall() {
  installedThisVisit = true;
  installPrompt = undefined;
  try { localStorage.setItem(INSTALL_KEY, "1"); } catch { /* storage unavailable */ }
  refreshInstallPanel?.();
}
window.addEventListener("appinstalled", rememberInstall);
window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault();
  // The browser has offered a real new install (e.g. after uninstall).
  installPrompt = e as InstallEvent;
  installedThisVisit = false;
  try { localStorage.removeItem(INSTALL_KEY); } catch { /* storage unavailable */ }
  refreshInstallPanel?.();
});
if (isInstalled()) rememberInstall();
observeAppDisplayMode(() => {
  if (isInstalled() && !installedThisVisit) rememberInstall();
  else refreshInstallPanel?.();
});

export function enhanceLiveScanCards(grid: HTMLElement, qrs: QrCode[]) {
  refreshInstallPanel = undefined;
  grid.parentElement?.querySelector("[data-live-panel]")?.remove();
  if (!qrs.length) return;
  grid.classList.add("live-scan-grid");
  const panel = document.createElement("section");
  panel.dataset.livePanel = "";
  panel.className = "live-scan-panel";
  panel.setAttribute("data-no-i18n", "");
  panel.innerHTML = `
    <div class="live-scan-panel__top"><img src="/live-brand-icon-192.png?v=3" alt="" width="48" height="48">
    <div><span class="live-kicker">SKANARE LIVE</span><h3><span data-live-check hidden aria-hidden="true">✓</span> <span data-live-title></span></h3>
    <p data-live-description></p></div></div>
    <div class="live-scan-panel__actions">
      <button type="button" data-live-install hidden>${tr("Get the app", "Κατέβασε την εφαρμογή")}</button>
      <button type="button" data-live-enable hidden disabled>${tr("Enable notifications", "Ενεργοποίηση ειδοποιήσεων")}</button>
      <button type="button" data-live-test hidden>${tr("Send test", "Δοκιμή ειδοποίησης")}</button>
    </div>
    <section class="live-ios-install" data-live-ios-install hidden aria-label="${tr("Install SKANARE", "Εγκατάσταση SKANARE")}">
      <h4>${tr("Install SKANARE", "Εγκατάσταση SKANARE")}</h4>
      <p class="live-ios-intro">${tr("Get started in seconds.", "Ξεκίνα σε λίγα δευτερόλεπτα.")}</p>
      <ol class="live-ios-steps">
        <li>
          <span class="live-ios-icon live-ios-menu" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 5h18M3 12h16M3 19h11"/></svg></span>
          <div><strong>1. ${tr("Open the Safari menu", "Άνοιξε το μενού του Safari")}</strong><p>${tr("Tap", "Πάτησε")} <span class="live-ios-inline live-ios-menu"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M3 5h18M3 12h16M3 19h11"/></svg></span> ${tr("and then Share", "και μετά Κοινοποίηση")} <span class="live-ios-inline live-ios-share"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V3m-4 4 4-4 4 4M8 9H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V10a1 1 0 0 0-1-1h-3"/></svg></span>.</p></div>
        </li>
        <li>
          <span class="live-ios-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8m-4-4h8"/></svg></span>
          <div><strong>2. ${tr("Add to Home Screen", "Προσθήκη στην αρχική οθόνη")}</strong><p>${tr("Scroll down and select Add to Home Screen.", "Κάνε scroll προς τα κάτω και επίλεξε Προσθήκη στην αρχική οθόνη.")}</p></div>
        </li>
        <li>
          <span class="live-ios-icon live-ios-toggle" aria-hidden="true"><svg viewBox="0 0 52 32"><rect x="1" y="1" width="50" height="30" rx="15" fill="#34c759"/><circle cx="36" cy="16" r="12" fill="#fff"/></svg></span>
          <div><strong>3. ${tr("Open as Web App", "Άνοιγμα ως εφαρμογή ιστού")}</strong><p>${tr("Turn on Open as Web App, if available, and tap Add.", "Ενεργοποίησε την επιλογή, αν εμφανίζεται, και πάτησε Προσθήκη.")}</p></div>
        </li>
        <li>
          <span class="live-ios-icon live-ios-brand" aria-hidden="true"><img src="/live-brand-icon-192.png?v=3" alt="" width="38" height="38"></span>
          <div><strong>4. ${tr("Open SKANARE", "Άνοιξε το SKANARE")}</strong><p>${tr("Launch SKANARE from your home screen and enable notifications.", "Άνοιξε την εφαρμογή από την αρχική οθόνη και ενεργοποίησε τις ειδοποιήσεις.")}</p></div>
        </li>
      </ol>
    </section>
    <p data-live-continue hidden><span aria-hidden="true">↗</span> <strong>${tr("Continue in the SKANARE app", "Συνέχισε στην εφαρμογή SKANARE")}</strong></p>
    <p data-live-status role="status" aria-live="polite"></p>`;
  grid.before(panel);
  const install = panel.querySelector<HTMLButtonElement>("[data-live-install]")!;
  const enable = panel.querySelector<HTMLButtonElement>("[data-live-enable]")!;
  const test = panel.querySelector<HTMLButtonElement>("[data-live-test]")!;
  const status = panel.querySelector<HTMLElement>("[data-live-status]")!;
  const actions = panel.querySelector<HTMLElement>(".live-scan-panel__actions")!;
  const title = panel.querySelector<HTMLElement>("[data-live-title]")!;
  const description = panel.querySelector<HTMLElement>("[data-live-description]")!;
  const check = panel.querySelector<HTMLElement>("[data-live-check]")!;
  const continueInApp = panel.querySelector<HTMLElement>("[data-live-continue]")!;
  const iosInstall = panel.querySelector<HTMLElement>("[data-live-ios-install]")!;
  const appleMobile = isAppleMobile();
  const toggles: HTMLInputElement[] = [];
  const pending = new Set<HTMLInputElement>();
  let active = false;
  let busy = true;
  let installing = false;
  let appContext: boolean | undefined;
  let contextVersion = 0;
  function paintCopy(appRequired: boolean) {
    // iOS browser storage is not reliable proof of a Home Screen install.
    // Always show the manual guide there, but never inside the installed app.
    const installed = appRequired && installedThisVisit && !appleMobile;
    check.hidden = !installed && !(active && !appRequired);
    continueInApp.hidden = !installed;
    if (installed) {
      title.textContent = tr("You're one step away!", "Ένα βήμα ακόμα!");
      description.textContent = requiresInstalledAppForAlerts()
        ? tr("Open the SKANARE app from your home screen and activate your notifications. Your next connection could be just one scan away.", "Άνοιξε την εφαρμογή SKANARE από την αρχική οθόνη του κινητού σου και ενεργοποίησε τις ειδοποιήσεις. Η επόμενη γνωριμία σου μπορεί να απέχει μόλις ένα scan.")
        : tr("Open the SKANARE app and activate your notifications. Your next connection could be just one scan away.", "Άνοιξε την εφαρμογή SKANARE και ενεργοποίησε τις ειδοποιήσεις. Η επόμενη γνωριμία σου μπορεί να απέχει μόλις ένα scan.");
    } else if (appRequired) {
      title.textContent = tr("Caught someone's attention? 👀", "Τράβηξες την προσοχή κάποιου; 👀");
      description.textContent = tr("Don't miss your next connection. Get the SKANARE app and receive instant notifications when someone scans your QR.", "Μη χάσεις την επόμενη γνωριμία σου. Κατέβασε το SKANARE και λάβε ειδοποίηση μόλις κάποιος σκανάρει το QR σου.");
    } else if (active) {
      title.textContent = tr("You're ready to go!", "Όλα έτοιμα!");
      description.textContent = tr("Choose which QR codes you want to receive notifications for. Your next connection awaits.", "Επίλεξε για ποια QR θέλεις να λαμβάνεις ειδοποιήσεις. Η επόμενη γνωριμία σε περιμένει.");
    } else {
      title.textContent = tr("Ready to get noticed? 👀", "Έτοιμος να τραβήξεις τα βλέμματα; 👀");
      description.textContent = tr("Turn on notifications and know when someone scans your QR.", "Ενεργοποίησε τις ειδοποιήσεις και μάθε πότε κάποιος σκανάρει το QR σου.");
    }
  }
  // Non-iOS browsers without a native install prompt retain the short fallback.
  const manualInstall = () => tr("Choose Install app in your browser’s menu.", "Επίλεξε Εγκατάσταση εφαρμογής στο μενού του browser.");
  function paint() {
    const appRequired = !canEnableCustomerAlerts();
    const configured = liveConfigured();
    paintCopy(appRequired);
    iosInstall.hidden = !appRequired || !appleMobile || !configured;
    install.hidden = !appRequired || installedThisVisit || !configured || appleMobile;
    install.disabled = installing;
    enable.hidden = appRequired;
    enable.disabled = busy || !configured || appRequired;
    enable.textContent = active ? tr("Disable on this device", "Απενεργοποίηση στη συσκευή") : tr("Enable notifications", "Ενεργοποίηση ειδοποιήσεων");
    test.hidden = appRequired || !active; test.disabled = busy || appRequired;
    actions.hidden = install.hidden && enable.hidden && test.hidden;
    panel.classList.toggle("is-device-active", active && !appRequired);
    for (const toggle of toggles) {
      toggle.disabled = pending.has(toggle) || busy || appRequired || !active || !configured;
    }
  }
  function reconcileAppContext() {
    if (!panel.isConnected) return;
    const inApp = canEnableCustomerAlerts();
    // Focus, display-mode and appinstalled may arrive together. Only check
    // notification registration once per actual browser/app transition.
    if (appContext === inApp) {
      if (!inApp && installedThisVisit) status.textContent = "";
      paint();
      return;
    }
    appContext = inApp;
    const version = ++contextVersion;
    active = false;
    busy = inApp && liveConfigured();
    status.textContent = !liveConfigured()
      ? tr("Scan alerts are not available yet.", "Οι ειδοποιήσεις δεν είναι ακόμη διαθέσιμες.")
      : "";
    paint();
    if (!busy) return;
    void customerPushEnabled().then(value => {
      if (version !== contextVersion || !panel.isConnected) return;
      active = value;
    }).catch(() => {
      if (version !== contextVersion || !panel.isConnected) return;
      status.textContent = tr("Could not verify device. Enable notifications again.", "Δεν ήταν δυνατός ο έλεγχος συσκευής. Ενεργοποίησε ξανά.");
    }).finally(() => {
      if (version !== contextVersion || !panel.isConnected) return;
      busy = false; paint();
    });
  }
  refreshInstallPanel = reconcileAppContext;
  install.onclick = async () => {
    if (appleMobile || canEnableCustomerAlerts() || installedThisVisit || installing) return;
    if (!installPrompt) { status.textContent = manualInstall(); return; }
    const prompt = installPrompt;
    installing = true; paint();
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome === "accepted") rememberInstall();
      else {
        installPrompt = undefined;
        status.textContent = "";
      }
    } catch {
      installPrompt = undefined;
      status.textContent = manualInstall();
    } finally { installing = false; paint(); }
  };
  enable.onclick = async () => {
    if (!canEnableCustomerAlerts() || busy) return;
    busy = true; paint();
    try {
      if (active) { await disableCustomerPush(); active = false; }
      else { await enableCustomerPush(); active = true; }
      status.textContent = active ? "" : tr("Notifications are off on this device.", "Οι ειδοποιήσεις είναι ανενεργές σε αυτή τη συσκευή.");
    } catch (e) { status.textContent = e instanceof Error ? e.message : tr("Could not update alerts.", "Αποτυχία ενημέρωσης."); }
    finally { busy = false; paint(); }
  };
  test.onclick = async () => {
    if (!canEnableCustomerAlerts() || !active || busy) return;
    busy = true; paint();
    try { await testCustomerPush(); status.textContent = tr("Test sent. Check your notifications.", "Η δοκιμή στάλθηκε. Έλεγξε τις ειδοποιήσεις."); }
    catch (e) { status.textContent = e instanceof Error ? e.message : tr("Test failed.", "Η δοκιμή απέτυχε."); }
    finally { busy = false; paint(); }
  };
  for (const qr of qrs) {
    const card = Array.from(grid.querySelectorAll<HTMLElement>("[data-qr-editor]")).find(c => c.dataset.qrEditor === qr.id);
    if (!card) continue;
    const row = document.createElement("div");
    row.className = "live-scan-card";
    row.setAttribute("data-no-i18n", "");
    row.innerHTML = `<div class="live-scan-card__copy"><span class="live-kicker">SKANARE LIVE</span>
      <strong>${tr("Scan alerts", "Ειδοποιήσεις σάρωσης")}</strong>
      <small>${tr("Notify me when this QR is scanned.", "Ειδοποίησέ με όταν σκανάρουν αυτό το QR.")}</small></div>
      <label class="live-switch"><input type="checkbox" role="switch" aria-label="${tr("Scan alerts for this QR", "Ειδοποιήσεις για αυτό το QR")}"><span aria-hidden="true"></span></label>
      <p class="live-scan-card__status" role="status" aria-live="polite"></p>`;
    // Homepage has a header above the QR/editor; My QR uses a two-column grid.
    // Put the switch before both visual/editor sections, not after the Save button.
    const heading = card.querySelector(".qr-dashboard-card__head");
    if (heading) heading.after(row); else card.prepend(row);
    const toggle = row.querySelector("input")!;
    const feedback = row.querySelector<HTMLElement>("[role=status]")!;
    toggle.checked = qr.notificationsEnabled === true; toggles.push(toggle);
    const sync = () => { row.classList.toggle("is-live", toggle.checked); };
    sync();
    toggle.onchange = async () => {
      const next = toggle.checked;
      if (busy || !active || !canEnableCustomerAlerts() || pending.has(toggle)) {
        toggle.checked = qr.notificationsEnabled === true; sync(); return;
      }
      pending.add(toggle); paint();
      try { await setScanAlerts(qr.id, next); qr.notificationsEnabled = next; feedback.textContent = next ? tr("Alerts on for this QR", "Ενεργές ειδοποιήσεις για αυτό το QR") : tr("Alerts off for this QR", "Ανενεργές ειδοποιήσεις για αυτό το QR"); }
      catch { toggle.checked = !next; feedback.textContent = tr("Could not save. Try again.", "Δεν αποθηκεύτηκε. Δοκίμασε ξανά."); }
      finally { pending.delete(toggle); sync(); paint(); }
    };
  }
  reconcileAppContext();
  // Prepare the worker without requesting notification permission.
  void prepareCustomerInstall().catch(() => undefined);
}
