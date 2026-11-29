import type { QrCode } from "../services/qr";
import { isInstalled, isAppleMobile, canEnableCustomerAlerts, prepareCustomerInstall, liveConfigured, enableCustomerPush, disableCustomerPush,
  customerPushEnabled, testCustomerPush, setScanAlerts } from "../services/customerPush";
import "./liveScanCards.css";

const tr = (en: string, el: string) => document.documentElement.lang === "el" ? el : en;
type InstallEvent = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> };
let installPrompt: InstallEvent | undefined;
let installedThisVisit = false;
window.addEventListener("appinstalled", () => { installedThisVisit = true; installPrompt = undefined; });
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt = e as InstallEvent; });
export function enhanceLiveScanCards(grid: HTMLElement, qrs: QrCode[]) {
  grid.parentElement?.querySelector("[data-live-panel]")?.remove();
  if (!qrs.length) return;
  grid.classList.add("live-scan-grid");
  const panel = document.createElement("section");
  panel.dataset.livePanel = "";
  panel.className = "live-scan-panel";
  panel.setAttribute("data-no-i18n", "");
  panel.innerHTML = `
    <div class="live-scan-panel__top"><img src="/live-brand-icon-192.png" alt="" width="48" height="48">
    <div><span class="live-kicker">SKANARE LIVE</span><h3>${tr("Get scanned. Get notified.", "Σε σκανάρουν. Το μαθαίνεις.")}</h3>
    <p>${tr("Instant scan alerts on your phone, even when your screen is locked.", "Ειδοποιήσεις στο κινητό, ακόμη και με κλειδωμένη οθόνη.")}</p></div></div>
    <div class="live-scan-panel__actions"><button type="button" data-live-install>${tr("Install SKANARE", "Εγκατάσταση SKANARE")}</button>
    <button type="button" data-live-enable disabled>${tr("Enable alerts", "Ενεργοποίηση ειδοποιήσεων")}</button>
    <button type="button" data-live-test hidden>${tr("Send test", "Δοκιμή ειδοποίησης")}</button></div>
    <p data-live-status role="status" aria-live="polite"></p>`;
  grid.before(panel);
  const install = panel.querySelector<HTMLButtonElement>("[data-live-install]")!;
  const enable = panel.querySelector<HTMLButtonElement>("[data-live-enable]")!;
  const test = panel.querySelector<HTMLButtonElement>("[data-live-test]")!;
  const status = panel.querySelector<HTMLElement>("[data-live-status]")!;
  const toggles: HTMLInputElement[] = [];
  let active = false;
  let busy = true;
  const openApp = () => tr("Open SKANARE from your home screen, then enable alerts inside the app.", "Άνοιξε το SKANARE από την αρχική οθόνη και ενεργοποίησε τις ειδοποιήσεις μέσα στην εφαρμογή.");
  function paint() {
    const appRequired = !canEnableCustomerAlerts();
    install.hidden = isInstalled();
    install.textContent = installedThisVisit ? tr("Open SKANARE app", "Άνοιξε το SKANARE app") : appRequired ? tr("Install / open SKANARE", "Εγκατάσταση / άνοιγμα SKANARE") : tr("Install SKANARE", "Εγκατάσταση SKANARE");
    enable.hidden = appRequired;
    enable.disabled = busy || !liveConfigured() || appRequired;
    enable.textContent = active ? tr("Disable on this device", "Απενεργοποίηση στη συσκευή") : tr("Enable alerts", "Ενεργοποίηση ειδοποιήσεων");
    test.hidden = appRequired || !active; test.disabled = busy || appRequired;
    for (const toggle of toggles) toggle.disabled = busy || !active && !toggle.checked;
  }
  install.onclick = async () => {
    if (installedThisVisit) { status.textContent = openApp(); paint(); return; }
    if (installPrompt) {
      const prompt = installPrompt; installPrompt = undefined;
      try {
        await prompt.prompt();
        const choice = await prompt.userChoice;
        if (choice.outcome === "accepted") {
          installedThisVisit = true;
          status.textContent = openApp();
        } else status.textContent = tr("Installation cancelled. You can install whenever you are ready.", "Η εγκατάσταση ακυρώθηκε. Μπορείς να εγκαταστήσεις το SKANARE όποτε θέλεις.");
      } catch { status.textContent = openApp(); }
      paint(); return;
    }
    status.textContent = isAppleMobile()
      ? tr("In Safari, tap Share → Add to Home Screen. Already installed? Open SKANARE from your home screen.", "Στο Safari πάτησε Κοινοποίηση → Προσθήκη στην αρχική οθόνη. Αν το έχεις ήδη, άνοιξέ το από εκεί.")
      : tr("Use the browser menu → Install app / Add to Home screen. Already installed? Open SKANARE from your home screen.", "Μενού browser → Εγκατάσταση εφαρμογής / Προσθήκη στην αρχική οθόνη. Αν το έχεις ήδη, άνοιξέ το από εκεί.");
    paint();
  };
  enable.onclick = async () => {
    if (!canEnableCustomerAlerts()) { status.textContent = openApp(); return; }
    busy = true; paint();
    try {
      if (active) { await disableCustomerPush(); active = false; }
      else { await enableCustomerPush(); active = true; }
      status.textContent = active ? tr("Device ready. Turn on alerts for your QR below.", "Η συσκευή είναι έτοιμη. Ενεργοποίησε τις ειδοποιήσεις του QR παρακάτω.") : tr("Alerts disabled on this device.", "Οι ειδοποιήσεις στη συσκευή απενεργοποιήθηκαν.");
    } catch (e) { status.textContent = e instanceof Error ? e.message : tr("Could not update alerts.", "Αποτυχία ενημέρωσης."); }
    finally { busy = false; paint(); }
  };
  test.onclick = async () => {
    if (!canEnableCustomerAlerts()) { status.textContent = openApp(); return; }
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
    row.innerHTML = `<div class="live-scan-card__copy"><span class="live-kicker">LIVE SCAN ALERTS</span>
      <strong>${tr("Someone scanned you?", "Κάποιος σε σκάναρε;")}</strong>
      <small>${tr("Get a notification for this QR.", "Λάβε ειδοποίηση για αυτό το QR.")}</small></div>
      <label class="live-switch"><input type="checkbox" aria-label="${tr("Scan alerts for this QR", "Ειδοποιήσεις για αυτό το QR")}"><span aria-hidden="true"></span></label>
      <p class="live-scan-card__status" role="status" aria-live="polite"></p>`;
    card.append(row);
    const toggle = row.querySelector("input")!;
    const feedback = row.querySelector<HTMLElement>("[role=status]")!;
    toggle.checked = qr.notificationsEnabled === true; toggles.push(toggle);
    const sync = () => { row.classList.toggle("is-live", toggle.checked); };
    sync();
    toggle.onchange = async () => {
      const next = toggle.checked; toggle.disabled = true;
      try { await setScanAlerts(qr.id, next); qr.notificationsEnabled = next; feedback.textContent = next ? tr("Alerts on", "Ειδοποιήσεις ενεργές") : tr("Alerts off", "Ειδοποιήσεις ανενεργές"); }
      catch { toggle.checked = !next; feedback.textContent = tr("Could not save. Try again.", "Δεν αποθηκεύτηκε. Δοκίμασε ξανά."); }
      finally { sync(); paint(); }
    };
  }
  paint();
  if (!liveConfigured()) status.textContent = tr("Scan alerts are not available yet.", "Οι ειδοποιήσεις δεν είναι ακόμη διαθέσιμες.");
  else if (!canEnableCustomerAlerts()) status.textContent = tr("1. Install SKANARE. 2. Open the app from your home screen. 3. Enable alerts there.", "1. Εγκατάστησε το SKANARE. 2. Άνοιξέ το από την αρχική οθόνη. 3. Ενεργοποίησε εκεί τις ειδοποιήσεις.");
  if (!isInstalled()) void prepareCustomerInstall().catch(() => undefined);
  void customerPushEnabled().then(value => { active = value; }).catch(() => { status.textContent = tr("Could not verify device. Enable alerts again.", "Δεν ήταν δυνατός ο έλεγχος συσκευής. Ενεργοποίησε ξανά."); }).finally(() => { busy = false; paint(); });
}
