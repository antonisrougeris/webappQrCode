import type { QrCode } from "../services/qr";
import { locale } from "../i18n/locale";
import { isInstalled, isAppleMobile, canEnableCustomerAlerts, prepareCustomerInstall, liveConfigured, enableCustomerPush, disableCustomerPush,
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
    <p data-live-continue hidden><span aria-hidden="true">↗</span> <strong>${tr("Continue in the SKANARE app", "Συνέχισε στην εφαρμογή SKANARE")}</strong></p>
    <p data-live-status role="status" aria-live="polite"></p>
    <details data-live-install-help hidden><summary>${tr("How to install", "Πώς να κάνω εγκατάσταση")}</summary><p data-live-help-text></p></details>`;
  grid.before(panel);
  const install = panel.querySelector<HTMLButtonElement>("[data-live-install]")!;
  const enable = panel.querySelector<HTMLButtonElement>("[data-live-enable]")!;
  const test = panel.querySelector<HTMLButtonElement>("[data-live-test]")!;
  const status = panel.querySelector<HTMLElement>("[data-live-status]")!;
  const help = panel.querySelector<HTMLDetailsElement>("[data-live-install-help]")!;
  const helpText = panel.querySelector<HTMLElement>("[data-live-help-text]")!;
  const actions = panel.querySelector<HTMLElement>(".live-scan-panel__actions")!;
  const title = panel.querySelector<HTMLElement>("[data-live-title]")!;
  const description = panel.querySelector<HTMLElement>("[data-live-description]")!;
  const check = panel.querySelector<HTMLElement>("[data-live-check]")!;
  const continueInApp = panel.querySelector<HTMLElement>("[data-live-continue]")!;
  const helpSummary = help.querySelector("summary")!;
  const toggles: HTMLInputElement[] = [];
  const pending = new Set<HTMLInputElement>();
  let active = false;
  let busy = true;
  let installing = false;
  function paintCopy(appRequired: boolean) {
    const installed = appRequired && installedThisVisit;
    check.hidden = !installed && !(active && !appRequired);
    continueInApp.hidden = !installed;
    if (installed) {
      title.textContent = tr("You're one step away!", "Ένα βήμα ακόμα!");
      description.textContent = tr("Open the SKANARE app from your home screen and activate your notifications. Your next connection could be just one scan away.", "Άνοιξε την εφαρμογή SKANARE από την αρχική οθόνη του κινητού σου και ενεργοποίησε τις ειδοποιήσεις. Η επόμενη γνωριμία σου μπορεί να απέχει μόλις ένα scan.");
    } else if (appRequired) {
      title.textContent = tr("Caught someone's attention? 👀", "Τράβηξες την προσοχή κάποιου; 👀");
      description.textContent = tr("Don't miss your next connection. Get the SKANARE app and receive instant notifications when someone scans your QR.", "Μη χάσεις την επόμενη γνωριμία σου. Κατέβασε το SKANARE και λάβε ειδοποίηση μόλις κάποιος σκανάρει το QR σου.");
    } else if (active) {
      title.textContent = tr("You're ready to go!", "Όλα έτοιμα!");
      description.textContent = tr("Choose which QR codes you want to receive notifications for. Your next connection awaits.", "Επίλεξε για ποια QR θέλεις να λαμβάνεις ειδοποιήσεις. Η επόμενη γνωριμία σε περιμένει.");
    } else {
      title.textContent = tr("Ready to get noticed? 👀", "Έτοιμος να τραβήξεις τα βλέμματα; 👀");
      description.textContent = tr("Turn on notifications and know when someone scans your QR, even when your phone is locked.", "Ενεργοποίησε τις ειδοποιήσεις και μάθε πότε κάποιος σκανάρει το QR σου, ακόμα και με κλειδωμένο κινητό.");
    }
  }
  const manualInstall = () => isAppleMobile()
    ? tr("Safari: Share → Add to Home Screen. Then open SKANARE from your home screen.", "Safari: Κοινοποίηση → Προσθήκη στην αρχική οθόνη. Μετά άνοιξε το SKANARE από εκεί.")
    : tr("Browser menu: Install app / Add to Home screen. Then open SKANARE from your home screen or apps menu.", "Μενού browser: Εγκατάσταση εφαρμογής / Προσθήκη στην αρχική οθόνη. Μετά άνοιξε το SKANARE από την αρχική οθόνη ή τις εφαρμογές.");
  function paint() {
    const appRequired = !canEnableCustomerAlerts();
    const configured = liveConfigured();
    paintCopy(appRequired);
    install.hidden = !appRequired || installedThisVisit || !installPrompt || !configured;
    install.disabled = installing;
    enable.hidden = appRequired;
    enable.disabled = busy || !configured || appRequired;
    enable.textContent = active ? tr("Disable on this device", "Απενεργοποίηση στη συσκευή") : tr("Enable notifications", "Ενεργοποίηση ειδοποιήσεων");
    test.hidden = appRequired || !active; test.disabled = busy || appRequired;
    actions.hidden = install.hidden && enable.hidden && test.hidden;
    help.hidden = !appRequired || !configured;
    helpSummary.textContent = !installedThisVisit && !installPrompt
      ? tr("Get the app", "Κατέβασε την εφαρμογή")
      : tr("How to install", "Πώς να κάνω εγκατάσταση");
    help.classList.toggle("live-install-manual", !installedThisVisit && !installPrompt);
    helpText.textContent = manualInstall();
    panel.classList.toggle("is-device-active", active && !appRequired);
    for (const toggle of toggles) {
      toggle.disabled = pending.has(toggle) || busy || appRequired || !active || !configured;
    }
  }
  function paintInstallState() {
    if (!panel.isConnected) return;
    if (!liveConfigured()) status.textContent = tr("Scan alerts are not available yet.", "Οι ειδοποιήσεις δεν είναι ακόμη διαθέσιμες.");
    else if (!canEnableCustomerAlerts()) {
      status.textContent = installedThisVisit ? "" : tr("Already installed? Open SKANARE from your home screen.", "Το έχεις ήδη εγκαταστήσει; Άνοιξε το SKANARE από την αρχική οθόνη.");
    }
    paint();
  }
  refreshInstallPanel = paintInstallState;
  install.onclick = async () => {
    if (!installPrompt || installedThisVisit || installing) return;
    const prompt = installPrompt;
    installing = true; paint();
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome === "accepted") rememberInstall();
      else {
        installPrompt = undefined;
        status.textContent = tr("Installation cancelled. You can install from your browser menu.", "Η εγκατάσταση ακυρώθηκε. Μπορείς να την κάνεις από το μενού του browser.");
        help.open = true;
      }
    } catch {
      installPrompt = undefined;
      status.textContent = manualInstall();
      help.open = true;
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
  paintInstallState();
  // No permissions or FCM token registration during browser onboarding.
  // This only updates the service worker and prepares installation.
  void prepareCustomerInstall().catch(() => undefined);
  if (canEnableCustomerAlerts() && liveConfigured()) {
    status.textContent = tr("Checking notification settings…", "Έλεγχος ρυθμίσεων ειδοποιήσεων…");
    void customerPushEnabled().then(value => {
      active = value;
      status.textContent = "";
    }).catch(() => { status.textContent = tr("Could not verify device. Enable notifications again.", "Δεν ήταν δυνατός ο έλεγχος συσκευής. Ενεργοποίησε ξανά."); }).finally(() => { busy = false; paint(); });
  } else { busy = false; paint(); }
}
