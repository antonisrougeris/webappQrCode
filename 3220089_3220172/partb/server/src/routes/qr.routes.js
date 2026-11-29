import { Router } from "express";
import rateLimit from "express-rate-limit";
import { saveDevice, removeDevice, deviceStatus, testDevice, setQrAlerts } from "../services/customer-push.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { requireAuth } from "../middleware/auth.js";
import { getMyQrCodes, updateQrCode } from "../controllers/qr.controller.js";

const router = Router();

router.use(requireAuth);

router.get("/", getMyQrCodes);
const pushLimiter = rateLimit({ windowMs: 60000, limit: 15, standardHeaders: true, legacyHeaders: false });
const testLimiter = rateLimit({ windowMs: 60000, limit: 3, standardHeaders: true, legacyHeaders: false });
router.post("/push/subscription", pushLimiter, asyncHandler(async (req, res) => {
  await saveDevice(req.user.uid, req.body?.token, req.body?.locale);
  res.json({ success: true });
}));
router.post("/push/status", pushLimiter, asyncHandler(async (req, res) => {
  res.json({ enabled: await deviceStatus(req.user.uid, req.body?.token) });
}));
router.delete("/push/subscription", pushLimiter, asyncHandler(async (req, res) => {
  await removeDevice(req.user.uid, req.body?.token);
  res.json({ success: true });
}));
router.post("/push/test", testLimiter, asyncHandler(async (req, res) => {
  await testDevice(req.user.uid, req.body?.token);
  res.json({ success: true });
}));
router.patch("/:qrId/notifications", pushLimiter, asyncHandler(async (req, res) => {
  await setQrAlerts(req.user.uid, req.params.qrId, req.body?.enabled);
  res.json({ success: true });
}));
router.patch("/:qrId", updateQrCode);

export default router;
