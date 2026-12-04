// Category is authoritative for new products/QRs. Old QR documents and
// orders have no category snapshot; retain the historic shirt-size fallback.
export function isTshirtPrintProduct(category, size) {
  const value = String(category || "").toLowerCase().replace(/[^a-z]/g, "");
  if (value) return ["tshirt","tshirts","teeshirt","teeshirts","shirt","shirts"].includes(value);
  return ["S","M","L","XL","2XL","XXL"].includes(String(size || "").trim().toUpperCase());
}
export function accessoryPrintWidthPx(config = {}) {
  const width = Number(config.size);
  if (!Number.isSafeInteger(width) || width < 128 || width > 3508) {
    throw new Error("Accessory print size must be 128–3508 pixels to fit A3 at 300 DPI");
  }
  return width;
}
