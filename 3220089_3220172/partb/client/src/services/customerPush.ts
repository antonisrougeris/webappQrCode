import { getApp, getApps, initializeApp } from "firebase/app";
import { deleteToken, getMessaging, getToken, isSupported, onMessage } from "firebase/messaging";
import { firebaseAuth } from "./firebase";
import { apiRequest } from "./api";
import { locale, type Locale } from "../i18n/locale";

const KEY = "skanare-live-device";
const vapid = String(import.meta.env.VITE_FIREBASE_VAPID_KEY || "").trim();
// FCM stores tokens per Firebase appId. Separate app ID prevents the admin
// worker and customer worker from replacing one another's subscriptions.
const appId = String(import.meta.env.VITE_FIREBASE_CUSTOMER_APP_ID || "").trim();
type Device = { uid: string; token: string; standalone?: boolean; locale?: Locale };
let listening = false;
// Keep live MediaQueryList instances: desktop Chromium can move the same
// document from a browser tab into the installed app window without a reload.
const appDisplayModes = ["standalone", "window-controls-overlay", "minimal-ui"]
  .map(mode => window.matchMedia("(display-mode: " + mode + ")"));
export const isInstalled = () => appDisplayModes.some(query => query.matches) ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
export function observeAppDisplayMode(onChange: () => void): void {
  for (const query of appDisplayModes) query.addEventListener("change", onChange);
  // Recheck on return from the OS install dialog and restored pages.
  window.addEventListener("focus", onChange);
  window.addEventListener("pageshow", onChange);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") onChange();
  });
}
export const isAppleMobile = () => /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const requiresInstalledAppForAlerts = () => isAppleMobile() || /Android/i.test(navigator.userAgent);
// Keep onboarding identical on desktop and mobile: install, open, then opt in.
export const canEnableCustomerAlerts = () => isInstalled();
function installedAppRequired(): Error {
  return new Error(document.documentElement.lang === "el"
    ? "Άνοιξε το SKANARE από την αρχική οθόνη για να ενεργοποιήσεις ειδοποιήσεις."
    : "Open SKANARE from your home screen to enable alerts.");
}
export const liveConfigured = () => Boolean(vapid && appId && appId !== getApp().options.appId);
function app() {
  if (!liveConfigured()) throw new Error("SKANARE LIVE is not configured yet.");
  return getApps().find(a => a.name === "skanare-live") ||
    initializeApp({ ...getApp().options, appId }, "skanare-live");
}
function saved(): Device | null {
  try { return JSON.parse(localStorage.getItem(KEY) || "null"); } catch { return null; }
}
function path(action: string) { return "/qr-codes/push/" + action; }
function request<T>(action: string, method: string, token: string, extra = {}) {
  return apiRequest<T>(path(action), { method, body: JSON.stringify({ token, ...extra }) });
}
// Changing the script URL forces the browser to check the new worker even when
// an old Android WebAPK cached the original background notification handler.
// Keep the root scope unchanged so existing FCM subscriptions remain valid.
let registrationPromise: Promise<ServiceWorkerRegistration> | undefined;
function waitForWorker(reg: ServiceWorkerRegistration, expected: string): Promise<ServiceWorkerRegistration> {
  return new Promise((resolve, reject) => {
    const watched = new Set<ServiceWorker>();
    const clean = () => {
      clearTimeout(timer);
      reg.removeEventListener("updatefound", check);
      navigator.serviceWorker.removeEventListener("controllerchange", check);
      for (const worker of watched) worker.removeEventListener("statechange", check);
    };
    const check = () => {
      if (reg.active?.scriptURL === expected && reg.active.state === "activated") {
        clean(); resolve(reg); return;
      }
      for (const worker of [reg.installing, reg.waiting, reg.active]) {
        if (worker && !watched.has(worker)) {
          watched.add(worker); worker.addEventListener("statechange", check);
        }
      }
    };
    const timer = window.setTimeout(() => {
      clean(); reject(new Error("Notification update is not ready. Reopen SKANARE and try again."));
    }, 15000);
    reg.addEventListener("updatefound", check);
    navigator.serviceWorker.addEventListener("controllerchange", check);
    check();
  });
}
function registration(): Promise<ServiceWorkerRegistration> {
  if (!registrationPromise) {
    registrationPromise = (async () => {
      const c = app().options;
      const query = new URLSearchParams({
        apiKey: c.apiKey || "",
        // FCM does not use the OAuth handler. Preserve the existing worker
        // script URL and subscription when storefront authDomain changes.
        authDomain: c.projectId ? c.projectId + ".firebaseapp.com" : c.authDomain || "",
        projectId: c.projectId || "",
        messagingSenderId: c.messagingSenderId || "", appId: c.appId || "", v: "3",
      });
      const url = new URL("/customer-messaging-sw.js?" + query, location.origin).href;
      const reg = await navigator.serviceWorker.register(url, { scope: "/", updateViaCache: "none" });
      return waitForWorker(reg, url);
    })().catch(error => { registrationPromise = undefined; throw error; });
  }
  return registrationPromise;
}
// Prepare the worker for the install prompt, without asking permission or creating a token.
export async function prepareCustomerInstall() {
  if (!liveConfigured() || !("serviceWorker" in navigator)) return;
  await registration();
}
export async function initCustomerForeground() {
  if (listening || !saved() || !liveConfigured() || !(await isSupported())) return;
  await registration();
  if (listening) return;
  listening = true;
  onMessage(getMessaging(app()), async ({ data }) => {
    const device = saved();
    if (!device || device.uid !== firebaseAuth.currentUser?.uid ||
        data?.kind !== "skanare-live" || Notification.permission !== "granted") return;
    const reg = await navigator.serviceWorker.getRegistration("/");
    if (!reg) return;
    await reg.showNotification(data.title || "SKANARE LIVE", {
      body: data.body, icon: "/live-brand-icon-192.png?v=3", badge: "/live-brand-badge.png?v=3",
      tag: data.tag, data: { url: data.url },
      ...({ image: "/live-brand-banner.png?v=3" } as NotificationOptions),
    }).catch(() => undefined);
  });
}
export async function enableCustomerPush() {
  const uid = firebaseAuth.currentUser?.uid;
  if (!uid) throw new Error("Sign in first.");
  if (!liveConfigured()) throw new Error("SKANARE LIVE is not configured yet.");
  if (!canEnableCustomerAlerts()) throw installedAppRequired();
  if (!("Notification" in window) || !("serviceWorker" in navigator)) throw new Error("Push is unavailable on this device.");
  // Permission must be requested directly from the click, before asynchronous work.
  const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Notification permission was not granted.");
  if (!(await isSupported())) throw new Error("Push is unavailable on this device.");
  const reg = await registration();
  const messaging = getMessaging(app());
  const token = await getToken(messaging, { vapidKey: vapid, serviceWorkerRegistration: reg });
  if (!token || firebaseAuth.currentUser?.uid !== uid) throw new Error("Please sign in again.");
  const previous = saved();
  try {
    await request("subscription", "POST", token, { locale });
    localStorage.setItem(KEY, JSON.stringify({ uid, token, standalone: isInstalled(), locale }));
    if (previous?.uid === uid && previous.token !== token) {
      await request("subscription", "DELETE", previous.token).catch(() => undefined);
    }
  } catch (err) {
    await deleteToken(messaging).catch(() => undefined);
    throw err;
  }
  await initCustomerForeground();
}
export async function customerPushEnabled() {
  if (!canEnableCustomerAlerts()) return false;
  const device = saved();
  // Require explicit app activation for legacy mobile browser registrations.
  if (device?.standalone !== true) return false;
  if (!device || device.uid !== firebaseAuth.currentUser?.uid || !liveConfigured() ||
      !("Notification" in window) || Notification.permission !== "granted") return false;
  if (!(await isSupported())) return false;
  const reg = await registration();
  const token = await getToken(getMessaging(app()), { vapidKey: vapid, serviceWorkerRegistration: reg });
  if (!token) return false;
  if (token !== device.token) {
    await request("subscription", "DELETE", device.token);
    await request("subscription", "POST", token, { locale });
    localStorage.setItem(KEY, JSON.stringify({ uid: device.uid, token, standalone: isInstalled(), locale }));
  }
  const { enabled } = await request<{ enabled: boolean }>("status", "POST", token);
  // Only update a registered device when its language changed, never on every load.
  if (enabled && token === device.token && device.locale !== locale) {
    await request("subscription", "POST", token, { locale });
    localStorage.setItem(KEY, JSON.stringify({ ...device, locale }));
  }
  return enabled;
}
// Do not call Firebase deleteToken() on a fresh Messaging instance:
 // it can try to install the default worker instead of the customer worker.
async function unsubscribeExistingCustomerPush() {
  if (!("serviceWorker" in navigator)) return false;
  const reg = await navigator.serviceWorker.getRegistration("/");
  const worker = reg?.active;
  if (!reg || !worker || new URL(worker.scriptURL).pathname !== "/customer-messaging-sw.js") return false;
  const subscription = await reg.pushManager.getSubscription();
  if (!subscription) return true;
  return await subscription.unsubscribe() || !(await reg.pushManager.getSubscription());
}
export async function disableCustomerPush() {
  const device = saved();
  if (!device) return;
  let revoked = false;
  let unsubscribed = false;
  // Revoke the saved server token while the user is still authenticated.
  try {
    if (device.uid === firebaseAuth.currentUser?.uid) {
      await request("subscription", "DELETE", device.token);
      revoked = true;
    }
  } catch (error) {
    console.warn("Could not revoke SKANARE LIVE subscription on server:", error);
  }
  // Only unsubscribe the existing customer worker. Never register another
  // worker or ask for notification permission during logout.
  try {
    if (saved()?.token === device.token && saved()?.uid === device.uid) {
      unsubscribed = await unsubscribeExistingCustomerPush();
    }
  } catch (error) {
    console.warn("Could not unsubscribe SKANARE LIVE on this device:", error);
  }
  if (!revoked && !unsubscribed) throw new Error("Could not disable scan alerts on this device.");
  if (saved()?.token === device.token && saved()?.uid === device.uid) localStorage.removeItem(KEY);
}
export async function testCustomerPush() {
  if (!canEnableCustomerAlerts()) throw installedAppRequired();
  const device = saved();
  if (!device || device.uid !== firebaseAuth.currentUser?.uid) throw new Error("Enable alerts first.");
  await request("test", "POST", device.token);
}
export async function setScanAlerts(id: string, enabled: boolean) {
  await apiRequest("/qr-codes/" + encodeURIComponent(id) + "/notifications", {
    method: "PATCH", body: JSON.stringify({ enabled }),
  });
}
