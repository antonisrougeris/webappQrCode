/** Meta Commerce Manager RSS 2.0 catalog for website sales.
 * Reuse the storefront's authoritative, demand-cached product projection and
 * the existing Merchant Center SKU, price, gallery and landing-page mapping.
 */
import { listProductsService } from "./product.service.js";
import { escapeXml, productToMerchantEntries } from "./merchant-feed.service.js";

const baseUrl = () => String(process.env.PUBLIC_BASE_URL || "https://skanare.com").replace(/\/+$/, "");
const cash = value => Number(value).toFixed(2) + " EUR";
// XML 1.0 does not permit these characters even when escaped.
const xmlText = value => escapeXml(String(value ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, ""));

export function renderMetaXml(products) {
  const entries = products.flatMap(productToMerchantEntries);
  const seen = new Set();
  const items = entries.map(entry => {
    if (seen.has(entry.id)) throw new Error("Duplicate Meta catalog content ID");
    seen.add(entry.id);
    const nodes = [
      ["id", entry.id], ["title", entry.title],
      ["description", entry.description || entry.title], ["link", entry.url],
      ["image_link", entry.image],
      ["availability", entry.availability === "in_stock" ? "in stock" : "out of stock"],
      ["condition", "new"], ["price", cash(entry.price)], ["brand", "Skanare"],
      ["google_product_category", entry.apparel ? "Apparel & Accessories > Clothing > Shirts & Tops" : "Apparel & Accessories"],
      ...(entry.salePrice < entry.price ? [["sale_price", cash(entry.salePrice)]] : []),
      ...(entry.grouped ? [["item_group_id", entry.group]] : []),
      ...(entry.apparel ? [["gender", "unisex"], ["age_group", "adult"]] : []),
      ...(entry.color ? [["color", entry.color]] : []),
      ...(entry.size ? [["size", entry.size]] : []),
      ...entry.additionalImages.map(img => ["additional_image_link", img])
    ];
    return "<item>\n" + nodes.map(([tag, value]) =>
      `<g:${tag}>${xmlText(value)}</g:${tag}>`).join("\n") + "\n</item>";
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel>\n<title>SKANARE Products</title>\n<link>${xmlText(baseUrl())}</link>\n<description>SKANARE website product catalog for Meta</description>\n${items}\n</channel></rss>`;
}

export async function getMetaFeed() {
  // No feed-specific Firestore queries, polling, writes, or extra cache.
  // listProductsService shares the normal catalog/availability cache and its
  // existing invalidation on reservations, paid orders and Admin updates.
  return renderMetaXml(await listProductsService({ locale: "en" }));
}
