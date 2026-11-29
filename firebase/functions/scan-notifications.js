"use strict";
const COOLDOWN_MS = 30000;
const MAX_AGE_MS = 60000;
function scanCandidate(before, after, now = Date.now()) {
  const time = after?.lastScannedAt?.toMillis?.();
  if (!after?.userId || after.notificationsEnabled !== true || !(Number(after.scans) > Number(before?.scans || 0)) ||
      !Number.isFinite(time) || now - time > MAX_AGE_MS || time > now + 5000) return null;
  return { userId: after.userId, count: Number(after.scans), time };
}
function mayClaim(current, scan) {
  return current?.userId === scan.userId && current.notificationsEnabled === true &&
    Number(current.scans) >= scan.count &&
    Number(current.lastScanAlertCount || 0) < scan.count &&
    (!current.lastScanAlertTime || scan.time - current.lastScanAlertTime >= COOLDOWN_MS);
}
async function notifyScan(event, db, messaging) {
  const after = event.data?.after;
  const scan = scanCandidate(event.data?.before?.data(), after?.data());
  if (!scan) return;
  // At-most-once attempt: claim before FCM, never block the public redirect.
  // Duplicate, stale and out-of-order Firestore events are suppressed.
  const claimed = await db.runTransaction(async tx => {
    const snap = await tx.get(after.ref);
    if (!snap.exists || !mayClaim(snap.data(), scan)) return false;
    tx.update(after.ref, { lastScanAlertCount: scan.count, lastScanAlertTime: scan.time });
    return true;
  });
  if (!claimed) return;
  const devices = await db.collection("customerPushSubscriptions").where("userId", "==", scan.userId).limit(10).get();
  for (const lang of ["en", "el"]) {
    const docs = devices.docs.filter(d => typeof d.data().token === "string" &&
      (d.data().locale === "el" ? "el" : "en") === lang);
    if (!docs.length || Date.now() - scan.time > MAX_AGE_MS) continue;
    try {
      const result = await messaging.sendEachForMulticast({
        tokens: docs.map(d => d.data().token),
        data: {
          kind: "skanare-live",
          title: lang === "el" ? "Κάποιος σε σκάναρε! 👀" : "You've been scanned! 👀",
          body: lang === "el" ? "Κοίτα γύρω σου. Το QR σου τράβηξε την προσοχή!" : "Look around. Your QR just caught someone's attention.",
          url: lang === "el" ? "/el/my-qr" : "/my-qr",
          tag: "scan-" + event.params.qrId + "-" + scan.count,
        },
        webpush: { headers: { Urgency: "high", TTL: String(Math.max(1, Math.floor((MAX_AGE_MS - (Date.now()-scan.time))/1000))) } },
      });
      await Promise.all(result.responses.map(async (response, i) => {
        if (response.success || !["messaging/registration-token-not-registered", "messaging/invalid-registration-token"].includes(response.error?.code)) return;
        const doc = docs[i];
        await db.runTransaction(async tx => {
          const snap = await tx.get(doc.ref);
          if (snap.exists && snap.data().userId === scan.userId && snap.data().token === doc.data().token) tx.delete(doc.ref);
        });
      }));
      if (result.failureCount) console.warn("scan_alert_partial_failure", { failures: result.failureCount });
    } catch (err) { console.warn("scan_alert_failed", { code: err?.code || "unknown" }); }
  }
}
module.exports = { scanCandidate, mayClaim, notifyScan };
