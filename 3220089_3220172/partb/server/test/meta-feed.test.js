import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { once } from "node:events";
import { renderMetaXml } from "../src/services/meta-feed.service.js";
import { renderMerchantXml } from "../src/services/merchant-feed.service.js";
import { buildMetaPurchase } from "../src/services/meta-conversions.service.js";
import { createMetaFeedRouter } from "../src/routes/meta-feed.routes.js";

const product = {
  id: "shirt", slug: "scan-me", title: "Scan & Meet", description: "QR < tee",
  category: "tshirt", active: true, price: 20, originalPrice: 20,
  discountType: "amount", discountAmount: 2,
  colorOptions: [
    { name: "Black", images: ["/assets/black.webp", "/assets/black.webp", "/assets/black-detail.webp"] },
    { name: "White", images: ["/assets/white.webp"] }
  ],
  variants: [
    { sku: "BLACK-M", size: "M", color: "Black", stock: 2, price: 20 },
    { sku: "WHITE-L", size: "L", color: "White", stock: 0, price: 21 }
  ]
};
const items = xml => [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(match => match[1]);

test("Meta RSS uses correct fields, stock, sale prices, SKU URLs and color galleries", () => {
  const xml = renderMetaXml([product]);
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
  const [black, white] = items(xml);
  assert.equal(items(xml).length, 2);
  assert.match(black, /<g:id>shirt::BLACK-M<\/g:id>/);
  assert.match(black, /<g:item_group_id>shirt<\/g:item_group_id>/);
  assert.match(black, /<g:title>Scan &amp; Meet - Black - M<\/g:title>/);
  assert.match(black, /<g:description>QR &lt; tee<\/g:description>/);
  assert.match(black, /<g:availability>in stock<\/g:availability>/);
  assert.match(white, /<g:availability>out of stock<\/g:availability>/);
  assert.match(black, /<g:price>20.00 EUR<\/g:price>/);
  assert.match(black, /<g:sale_price>18.00 EUR<\/g:sale_price>/);
  assert.match(white, /<g:sale_price>19.00 EUR<\/g:sale_price>/);
  assert.match(black, /\/product\/scan-me\?variant=BLACK-M<\/g:link>/);
  assert.match(black, /\/assets\/black.webp<\/g:image_link>/);
  assert.match(white, /\/assets\/white.webp<\/g:image_link>/);
  assert.doesNotMatch(black, /white.webp/);
  assert.equal((black.match(/<g:additional_image_link>/g) || []).length, 1);
  assert.doesNotMatch(xml, /access_token|in_stock|out_of_stock/);
});

test("Google RSS remains unchanged and purchase IDs match Meta catalog", () => {
  const google = renderMerchantXml([product]);
  assert.match(google, /<g:availability>in_stock<\/g:availability>/);
  const event = buildMetaPurchase({
    id: "order", paymentStatus: "paid", marketingConsent: { granted: true },
    payment: { transactionId: "txn" }, subtotal: 18,
    items: [{ productId: "shirt", quantity: 1, unitPrice: 18, variant: { sku: "BLACK-M" } }]
  });
  assert.deepEqual(event.custom_data.content_ids, ["shirt::BLACK-M"]);
  assert.ok(renderMetaXml([product]).includes("<g:id>" + event.custom_data.content_ids[0] + "</g:id>"));
});

test("standalone and single-SKU items retain exact IDs, archived/invalid products excluded", () => {
  const accessory = { id: "keychain", title: "NFC Keychain", category: "accessory",
    price: 9.9, image: "/assets/keychain.webp", stock: 1 };
  const xml = renderMetaXml([
    accessory, { ...accessory, id: "single", variants: [{sku: "ONLY", stock: 1}] },
    { ...accessory, id: "archived", active: false },
    { ...accessory, id: "no-image", image: "" }
  ]);
  assert.equal(items(xml).length, 2);
  assert.match(xml, /<g:id>keychain<\/g:id>/);
  assert.match(xml, /<g:id>single::ONLY<\/g:id>/);
  assert.doesNotMatch(xml, /<g:item_group_id>|<g:size>|archived|no-image/);
  assert.throws(() => renderMetaXml([accessory, accessory]), /Duplicate/);
});

test("public route serves XML for GET and HEAD and errors on failed reads", async () => {
  const app = express();
  let fail = false;
  app.use("/api/feeds", createMetaFeedRouter(async () => {
    if (fail) throw new Error("Firestore unavailable");
    return renderMetaXml([product]);
  }));
  app.use((_err, _req, res, _next) => res.status(500).end());
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const url = "http://127.0.0.1:" + server.address().port + "/api/feeds/meta.xml";
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /application\/xml/);
    assert.equal(response.headers.get("cache-control"), "public, max-age=60");
    assert.equal(response.headers.get("set-cookie"), null);
    assert.equal(items(await response.text()).length, 2);
    const head = await fetch(url, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    const post = await fetch(url, { method: "POST" });
    assert.equal(post.status, 404);
    await post.text();
    fail = true;
    const failure = await fetch(url);
    assert.equal(failure.status, 500);
    assert.equal(failure.headers.get("cache-control"), null);
    await failure.text();
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
