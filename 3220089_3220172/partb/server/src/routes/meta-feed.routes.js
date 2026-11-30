import { Router } from "express";
import { getMetaFeed } from "../services/meta-feed.service.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export function createMetaFeedRouter(getFeed = getMetaFeed) {
  const router = Router();
  router.get("/meta.xml", asyncHandler(async (_req, res) => {
    const xml = await getFeed();
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=60");
    res.status(200).send(xml);
  }));
  return router;
}

export default createMetaFeedRouter();
