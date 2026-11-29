import crypto from "node:crypto";
import { getMessaging } from "firebase-admin/messaging";
import { getDB } from "../config/db.js";
import { ApiError } from "../utils/apiError.js";

const devices = () => getDB().collection("customerPushSubscriptions");
function deviceRef(token) {
  if (typeof token !== "string" || token.length < 40 || token.length > 4096)
    throw new ApiError(400, "Invalid notification token");
  return devices().doc(crypto.createHash("sha256").update(token).digest("hex"));
}
export async function saveDevice(uid, token, locale) {
  const ref = deviceRef(token);
  await getDB().runTransaction(async tx => {
    const snap = await tx.get(ref);
    const owned = await tx.get(devices().where("userId", "==", uid).limit(10));
    if ((!snap.exists || snap.data().userId !== uid) && owned.size >= 10)
      throw new ApiError(409, "Maximum of 10 notification devices reached");
    // One token belongs to exactly one signed-in account at a time.
    tx.set(ref, { userId: uid, token, locale: locale === "el" ? "el" : "en", updatedAt: new Date().toISOString() });
  });
}
export async function deviceStatus(uid, token) {
  const snap = await deviceRef(token).get();
  return snap.exists && snap.data().userId === uid;
}
export async function removeDevice(uid, token) {
  const ref = deviceRef(token);
  await getDB().runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (snap.exists && snap.data().userId === uid) tx.delete(ref);
  });
}
export async function setQrAlerts(uid, qrId, enabled) {
  if (typeof enabled !== "boolean") throw new ApiError(400, "Expected a boolean");
  const ref = getDB().collection("qrCodes").doc(qrId);
  await getDB().runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists || snap.data().userId !== uid) throw new ApiError(404, "QR not found");
    tx.update(ref, { notificationsEnabled: enabled });
  });
}
export async function testDevice(uid, token) {
  const snap = await deviceRef(token).get();
  if (!snap.exists || snap.data().userId !== uid) throw new ApiError(404, "Device not registered");
  const el = snap.data().locale === "el";
  try {
    await getMessaging().send({
      token,
      data: { kind: "skanare-live", title: el ? "SKANARE LIVE · Δοκιμή" : "SKANARE LIVE · Test",
        body: el ? "Οι ειδοποιήσεις σου λειτουργούν!" : "Your scan alerts are ready!",
        tag: "live-test-" + crypto.randomUUID(), url: el ? "/el/my-qr" : "/my-qr" },
      webpush: { headers: { Urgency: "high", TTL: "60" } },
    });
  } catch (err) {
    if (["messaging/registration-token-not-registered", "messaging/invalid-registration-token"].includes(err?.code)) {
      await removeDevice(uid, token);
      throw new ApiError(409, "Device expired. Enable notifications again.");
    }
    throw new ApiError(503, "Notification delivery unavailable. Try again.");
  }
}
