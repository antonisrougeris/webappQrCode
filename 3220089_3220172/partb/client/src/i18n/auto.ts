import {
  initLocalization,
} from "./locale";
import { initCookieConsent } from "../components/cookieConsent";

function start(): void {
  initLocalization();
  initCookieConsent();
  // FCM forwards messages to visible same-origin pages, even outside My QR.
  if (localStorage.getItem('skanare-live-device')) {
    void import('../services/customerPush').then(m => m.initCustomerForeground()).catch(() => undefined);
  }
}

if (
  document.readyState ===
  "loading"
) {
  document.addEventListener(
    "DOMContentLoaded",
    start,
    { once: true }
  );
} else {
  start();
}
