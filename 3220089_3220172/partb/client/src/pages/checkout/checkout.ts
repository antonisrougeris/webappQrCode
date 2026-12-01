import { trackEcommerceEvent, trackMetaEcommerceEvent } from "../../services/analytics";
import { hasMarketingConsent } from "../../services/cookiePreferences";
import "../cart/cart-enhancements.css";
import "./mobile-checkout-footer.css";
import "../../i18n/auto";


import { firebaseAuth } from "../../services/firebase";
import { getCart, type Cart, type CartItem } from "../../services/cart";
import {
  checkout,
  validateRecoveryOffer,
} from "../../services/checkout";
import { accountExists, saveCheckoutLead, getMe } from "../../services/api";
import {
  parsePhoneNumberFromString,
  type CountryCode,
} from "libphonenumber-js";
const CHECKOUT_DRAFT_KEY = "skanare_checkout_draft";
const TERMS_AUTH_HANDOFF_KEY = "skanare_checkout_terms_auth_handoff";
const RECOVERY_CODE_KEY = "skanare_recovery_code";
const PREMIUM_GIFT_PRICE = 1.5;
const TERMS_VERSION = "2026-09" as const;
import { setFlashToast, showToast } from "../../utils/toast.ts";
import { normalizeSameOriginPath } from "../../utils/redirect";
import {
  locale,
  t,
  localizedPath,
  productPath,
} from "../../i18n/locale";

function saveCheckoutDraft(formEl: HTMLFormElement): void {
  const form = new FormData(formEl)
  const draft: Record<string, string> = {};

  form.forEach((value, key) => {
    // The buyer must actively accept the terms again on each checkout visit.
    if (key !== "termsAccepted") draft[key] = String(value);
  });
  // Only restore tip selection if the shopper personally changed it.
  // Old drafts may contain a silently preselected 5% tip.
  if (formEl.dataset.tipChoiceExplicit === "true") {
    draft.tipChoiceExplicit = "true";
  } else {
    delete draft.tipChoice;
  }

  formEl.querySelectorAll<HTMLInputElement>('input[type="checkbox"][name]')
    .forEach((checkbox) => {
      if (checkbox.name !== "termsAccepted") {
        draft[checkbox.name] = String(checkbox.checked);
      }
    });

  localStorage.setItem(CHECKOUT_DRAFT_KEY, JSON.stringify(draft));
}

function restoreCheckoutDraft(): void {
  const raw = localStorage.getItem(CHECKOUT_DRAFT_KEY);
  if (!raw) return;

  try {
    const draft = JSON.parse(raw) as Record<string, string>;

    // Do not silently restore tips saved before explicit opt-in was tracked.
    const explicitTip = draft.tipChoiceExplicit === "true";
    const form = document.getElementById("checkoutForm") as HTMLFormElement | null;
    if (explicitTip && form) form.dataset.tipChoiceExplicit = "true";
    Object.entries(draft).forEach(([key, value]) => {
      if (key === "termsAccepted" || key === "tipChoiceExplicit") return;
      if (key === "tipChoice" && !explicitTip) return;
      const el = document.querySelector<HTMLInputElement>(
        `[name="${CSS.escape(key)}"]`
      );

      if (!el) return;

      if (el.type === "radio") {
        const radio = document.querySelector<HTMLInputElement>(
          `input[name="${CSS.escape(key)}"][value="${CSS.escape(value)}"]`
        );
        if (radio) radio.checked = true;
        return;
      }

      if (el.type === "checkbox") {
        el.checked = value === "true" || value === "on";
        if (key === "giftBox") {
          el.dataset.cartGiftInitialized = "true";
        }
        return;
      }

      el.value = value;

      if (key === "personalNote") {
        el.dataset.cartGiftInitialized = "true";
      }
    });
  } catch {
    localStorage.removeItem(CHECKOUT_DRAFT_KEY);
  }
}

function saveCheckoutDraftFromPage(): void {
  const form = document.getElementById("checkoutForm") as HTMLFormElement | null;
  if (form) saveCheckoutDraft(form);
}

let discount = 0;
let recoveryCode = "";
let checkoutSubmitting = false;
let checkoutHasItems = true;
let beginCheckoutTrackedGa4 = false;
let beginCheckoutTrackedMeta = false;

/**
 * Track checkout when its REAL cart is loaded, independent of login/registration.
 * Avoid repeat events from auth changes, summary refreshes and cart redraws.
 * If consent is not yet granted, retry on the consent-accepted event.
 */
function trackBeginCheckout(cart: Cart | null | undefined): void {
  if (beginCheckoutTrackedGa4 && beginCheckoutTrackedMeta) return;
  const items = (cart?.items || [])
    .filter(item => !item.isFreeReward && Boolean(item.productId) && Number(item.quantity) > 0)
    .map(item => ({
      item_id: String(item.productId),
      item_name: item.title,
      price: getCartItemUnitPrice(item),
      quantity: Number(item.quantity),
      ...(item.variant?.sku ? { item_sku: String(item.variant.sku) } : {}),
      ...(item.variant ? {
        item_variant: [item.variant.color, item.variant.size].filter(Boolean).join(" / ")
      } : {})
    }));
  if (!items.length) return;
  if (!beginCheckoutTrackedGa4) {
    beginCheckoutTrackedGa4 = trackEcommerceEvent("begin_checkout", items);
  }
  if (!beginCheckoutTrackedMeta) {
    beginCheckoutTrackedMeta = trackMetaEcommerceEvent("begin_checkout", items);
  }
}

type TipChoice = "none" | "percent:5" | "percent:10" | "custom";
function tipDetails(): { choice: TipChoice; customAmount?: number } {
  const choice = (document.querySelector<HTMLInputElement>('input[name="tipChoice"]:checked')?.value || "none") as TipChoice;
  if (choice !== "custom") return { choice };
  const field = document.getElementById("checkoutCustomTip") as HTMLInputElement | null;
  const value = Number(field?.value);
  if (!field?.value || !Number.isFinite(value) || value < 0.01 || value > 100 ||
    Math.round(value * 100) !== value * 100) {
    throw new Error("Enter a valid custom tip between €0.01 and €100.");
  }
  return { choice, customAmount: value };
}

function updateTip(subtotal: number): number {
  const checked = document.querySelector<HTMLInputElement>('input[name="tipChoice"]:checked')?.value || "none";
  const customGroup = document.getElementById("checkoutCustomTipGroup");
  const customField = document.getElementById("checkoutCustomTip") as HTMLInputElement | null;
  const isCustom = checked === "custom";
  if (customGroup) customGroup.hidden = !isCustom;
  if (customField) customField.disabled = !isCustom;
  const tip = checked === "percent:5" ? Math.round(subtotal * 5) / 100
    : checked === "percent:10" ? Math.round(subtotal * 10) / 100
    : checked === "custom" ? Number(customField?.value || 0) : 0;
  const validTip = Number.isFinite(tip) && tip >= 0 && tip <= 100000 ? tip : 0;
  const five = document.getElementById("checkoutTip5Amount");
  const ten = document.getElementById("checkoutTip10Amount");
  if (five) five.textContent = formatPrice(Math.round(subtotal * 5) / 100);
  if (ten) ten.textContent = formatPrice(Math.round(subtotal * 10) / 100);
  const preview = document.getElementById("checkoutTipPreview");
  if (preview) preview.textContent = checked === "none" ? "No tip added" : "Optional tip: " + formatPrice(validTip);
  const row = document.getElementById("checkoutTipRow");
  row?.classList.toggle("hidden", validTip <= 0);
  const totalEl = document.getElementById("checkoutTipTotal");
  if (totalEl) totalEl.textContent = "+" + formatPrice(validTip);
  return validTip;
}

function setDiscountStatus(message: string, success = false): void {
  const el = document.getElementById("discountStatus");
  if (!el) return;
  el.textContent = message;
  el.classList.toggle("is-success", success);
  el.classList.toggle("is-error", !success && Boolean(message));
  el.style.margin = message ? "8px 0 0" : "0";
  el.style.fontSize = "12px";
  el.style.fontWeight = "700";
  el.style.color = success ? "#0b7a36" : "#b42318";
}

function formatPrice(n: number): string {
  return new Intl.NumberFormat("el-GR", {
    style: "currency",
    currency: "EUR",
  }).format(n || 0);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function getCartItemTitle(item: CartItem): string {
  return (item.isFreeReward && locale === "el" ? item.titleEl : item.title) || item.title || "Product";
}

function getCartItemImage(item: CartItem): string {
  return item.image || "/assets/img/logo_Image.png";
}

function getCartItemUnitPrice(item: CartItem): number {
  return typeof item.price === "number" ? item.price : 0;
}

function discountedLinePrice(item: CartItem): number {
  const regularLine = getCartItemUnitPrice(item) * Number(item.quantity || 0);
  return Math.round(regularLine * (1 - discount / 100) * 100) / 100;
}
function originalLinePrice(item: CartItem): number | null {
  const unit = getCartItemUnitPrice(item);
  const original = Number(item.originalPrice);
  const regularLine = unit * Number(item.quantity || 0);
  const beforeDiscount = Number.isFinite(original) && original > unit + 0.001
    ? original * Number(item.quantity || 0) : regularLine;
  return beforeDiscount > discountedLinePrice(item) + 0.001 ? beforeDiscount : null;
}
function checkoutOriginalTotal(items: CartItem[], displayedTotal: number): number {
  const savings = items.reduce((sum, item) => {
    const original = originalLinePrice(item);
    const discounted = discountedLinePrice(item);
    return sum + (original === null ? 0 : Math.max(0, original - discounted));
  }, 0);
  return Math.round((displayedTotal + savings) * 100) / 100;
}
function updateCheckoutPreviewTotals(items: CartItem[], total: number): void {
  const original = checkoutOriginalTotal(items, total);
  for (const id of ["checkoutMobileTopOriginalTotal", "checkoutMobileSummaryOriginalTotal"]) {
    const node = document.getElementById(id);
    if (!node) continue;
    node.hidden = original <= total + 0.005;
    node.textContent = node.hidden ? "" : formatPrice(original);
  }
}
function includedVat(total: number): number {
  return Math.round(Math.max(0, total) * 24 / 124 * 100) / 100;
}
function updateCheckoutSavings(items: CartItem[], subtotal: number, discountedSubtotal: number, total: number): void {
  const productSavings = items.reduce((sum, item) => {
    const original = originalLinePrice(item);
    return sum + (original === null ? 0 : original - getCartItemUnitPrice(item) * Number(item.quantity || 0));
  }, 0);
  const couponSavings = Math.max(0, Math.round((subtotal - discountedSubtotal) * 100) / 100);
  const savings = Math.round((productSavings + couponSavings) * 100) / 100;
  for (const [row, label, amount] of [
    ["checkoutDiscountSavingsRow", "checkoutDiscountSavingsLabel", "checkoutDiscountSavingsAmount"],
    ["checkoutMobileTopDiscountRow", "checkoutMobileTopDiscountLabel", "checkoutMobileTopDiscountAmount"],
  ]) {
    const node = document.getElementById(row);
    if (node) node.hidden = savings <= 0;
    const labelNode = document.getElementById(label);
    if (labelNode) labelNode.textContent = t("checkout.totalSavings", "Total savings (included)");
    const amountNode = document.getElementById(amount);
    if (amountNode) amountNode.textContent = "−" + formatPrice(savings);
  }
  for (const id of ["checkoutTaxNote", "checkoutMobileTopTaxNote"]) {
    const node = document.getElementById(id);
    if (node) node.textContent = locale === "el" ? "Συμπεριλαμβάνεται ΦΠΑ 24%: " + formatPrice(includedVat(total)) : "Including " + formatPrice(includedVat(total)) + " in VAT (24%)";
  }
}

function getCartItemVariant(item: CartItem) {
  return item.variant || null;
}

function getCartItemQr(item: CartItem): string {
  return item.qrDestination || "";
}

function calculateShipping(
  subtotal: number
): number {
  if (subtotal >= 50) {
    return 0;
  }

  return 2.0;
}

function setPayButtonState(): void {
  const user = firebaseAuth.currentUser;
  document.querySelectorAll<HTMLButtonElement>("[data-checkout-pay-button]").forEach(button => {
    button.disabled = !checkoutHasItems || checkoutSubmitting;
    button.textContent = !checkoutHasItems
      ? "Add products to continue"
      : checkoutSubmitting
        ? "Preparing payment..."
        : !user
          ? "Sign in to pay with viva.com"
          : "Pay with viva.com";
  });
}

function updateMobileOrderSummary(items: CartItem[], total: number): void {
  const badge = document.getElementById("checkoutMobileSummaryBadge");
  const count = document.getElementById("checkoutMobileSummaryCount");
  const price = document.getElementById("checkoutMobileSummaryTotal");
  const image = document.getElementById("checkoutMobileSummaryImage") as HTMLImageElement | null;
  const quantity = items.reduce((sum, item) => sum + Math.max(0, Number(item.quantity) || 0), 0);
  if (badge) { badge.textContent = String(quantity); badge.hidden = quantity === 0; }
  if (count) count.textContent = quantity === 1 ? (locale === "el" ? "1 προϊόν" : "1 item") : `${quantity} ${locale === "el" ? "προϊόντα" : "items"}`;
  if (price) price.textContent = formatPrice(total);
  if (image) image.src = getCartItemImage(items[0] || {} as CartItem);
  updateCheckoutPreviewTotals(items, total);
}

/**
 * Build the compact mobile preview from the same cart item images and variant
 * details used by the full order summary. Use DOM nodes/textContent for product
 * metadata instead of injecting values as HTML.
 */
function appendMobileTopProduct(
  container: HTMLElement,
  item: CartItem,
  freeReward = false
): void {
  const row = document.createElement("div");
  row.className = "checkout-mobile-top__item";

  const imageLink = document.createElement("a");
  imageLink.className = "checkout-mobile-top__item-image";
  imageLink.href = productPath(item.slug || item.productId);
  imageLink.setAttribute("aria-label", getCartItemTitle(item));

  const image = document.createElement("img");
  image.src = getCartItemImage(item);
  image.alt = getCartItemTitle(item);
  image.loading = "lazy";
  image.decoding = "async";
  image.addEventListener("error", () => {
    if (!image.src.endsWith("/assets/img/logo_Image.png")) {
      image.src = "/assets/img/logo_Image.png";
    }
  }, { once: true });
  imageLink.append(image);

  const quantity = document.createElement("span");
  quantity.className = "checkout-mobile-top__item-quantity";
  quantity.textContent = String(freeReward ? 1 : Number(item.quantity || 0));
  imageLink.append(quantity);

  const info = document.createElement("div");
  info.className = "checkout-mobile-top__item-info";
  const title = document.createElement("span");
  title.className = "checkout-mobile-top__item-title";
  title.textContent = getCartItemTitle(item);
  info.append(title);

  const variant = getCartItemVariant(item);
  const details = [variant?.color, variant?.size].filter(Boolean).join(" / ");
  if (details) {
    const variantLine = document.createElement("small");
    variantLine.textContent = details;
    info.append(variantLine);
  }
  if (freeReward) {
    const freeLabel = document.createElement("small");
    freeLabel.textContent = t("checkout.freeGift", "Free gift with €80+ order");
    info.append(freeLabel);
  } else if (getCartItemQr(item)) {
    const qrLine = document.createElement("small");
    qrLine.className = "checkout-mobile-top__item-qr";
    qrLine.textContent = getCartItemQr(item);
    info.append(qrLine);
  }

  const cost = document.createElement("span");
  cost.className = "checkout-mobile-top__item-price";
  if (freeReward) {
    const original = Number(item.originalPrice || 0);
    if (original > 0) {
      const oldPrice = document.createElement("del");
      oldPrice.textContent = formatPrice(original);
      cost.append(oldPrice);
    }
    const free = document.createElement("strong");
    free.textContent = locale === "el" ? "ΔΩΡΕΑΝ" : "FREE";
    cost.append(free);
  } else {
    const original = originalLinePrice(item);
    if (original !== null) {
      const old = document.createElement("del");
      old.textContent = formatPrice(original);
      cost.append(old);
    }
    const current = document.createElement("strong");
    current.textContent = formatPrice(discountedLinePrice(item));
    cost.append(current);
  }

  row.append(imageLink, info, cost);
  container.append(row);
}

function updateMobileTopSummary(
  items: CartItem[],
  subtotal: number,
  shipping: number,
  gift: number,
  tip: number,
  total: number,
  freeReward: CartItem | null = null
): void {
  const put = (id: string, value: string) => { const node = document.getElementById(id); if (node) node.textContent = value; };
  put("checkoutMobileTopTotal", formatPrice(total));
  updateCheckoutPreviewTotals(items, total);
  put("checkoutMobileTopTotalExpanded", formatPrice(total));
  put("checkoutMobileTopSubtotal", formatPrice(subtotal));
  put("checkoutMobileTopShipping", shipping === 0 ? t("checkout.shippingFree", "Free") : formatPrice(shipping));
  const giftRow = document.getElementById("checkoutMobileTopGiftRow");
  const tipRow = document.getElementById("checkoutMobileTopTipRow");
  if (giftRow) giftRow.hidden = gift <= 0;
  if (tipRow) tipRow.hidden = tip <= 0;
  put("checkoutMobileTopGift", formatPrice(gift));
  put("checkoutMobileTopTip", formatPrice(tip));
  const itemsContainer = document.getElementById("checkoutMobileTopItems");
  if (itemsContainer) {
    itemsContainer.replaceChildren();
    for (const item of items) {
      appendMobileTopProduct(itemsContainer, item);
    }
    // Match the free tote bag shown by the existing full order summary.
    if (freeReward) {
      appendMobileTopProduct(itemsContainer, freeReward, true);
    }
  }
}

function openMobileFullOrder(focusDiscount = false): void {
  const summary = document.getElementById("checkoutOrderSummary");
  const toggle = document.getElementById("checkoutMobileSummaryToggle");
  if (!summary || !toggle) return;
  summary.classList.add("is-mobile-expanded");
  toggle.setAttribute("aria-expanded", "true");
  if (focusDiscount) {
    const input = document.getElementById("discountInput") as HTMLInputElement | null;
    input?.scrollIntoView({ behavior: "smooth", block: "center" });
    // Delayed focus avoids mobile keyboard obscuring the input while scrolling.
    window.setTimeout(() => input?.focus({ preventScroll: true }), 180);
  } else {
    summary.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function setupMobileTopSummary(): void {
  const toggle = document.getElementById("checkoutMobileTopToggle");
  const details = document.getElementById("checkoutMobileTopDetails");
  toggle?.addEventListener("click", () => {
    if (!details) return;
    const expanded = toggle.getAttribute("aria-expanded") !== "true";
    toggle.setAttribute("aria-expanded", String(expanded));
    details.hidden = !expanded;
  });
  document.getElementById("checkoutMobileTopViewFull")?.addEventListener("click", () => openMobileFullOrder());
  document.getElementById("checkoutMobileAddDiscount")?.addEventListener("click", () => openMobileFullOrder(true));
}

function setupMobileOrderSummary(): void {
  const toggle = document.getElementById("checkoutMobileSummaryToggle") as HTMLButtonElement | null;
  const details = document.getElementById("checkoutMobileSummaryDetails");
  const summary = document.getElementById("checkoutOrderSummary");
  if (!toggle || !details || !summary) return;
  toggle.addEventListener("click", () => {
    const expanded = toggle.getAttribute("aria-expanded") !== "true";
    toggle.setAttribute("aria-expanded", String(expanded));
    summary.classList.toggle("is-mobile-expanded", expanded);
  });
}



async function render(): Promise<void> {
  const cart = await getCart();
  const items: CartItem[] = cart?.items || [];
  trackBeginCheckout(cart);
  const earnedGift = cart?.rewardItem || null;

  const giftSection =
    document.getElementById("gift-options") as HTMLDetailsElement | null;

  const personalNoteInput = document.querySelector<HTMLTextAreaElement>(
    'textarea[name="personalNote"]'
  );

  if (
    giftSection &&
    giftSection.dataset.cartGiftInitialized !== "true"
  ) {
    const cartTier =
      cart?.giftOptions?.tier === "simple" ||
      cart?.giftOptions?.tier === "premium"
        ? cart.giftOptions.tier
        : cart?.giftOptions?.giftBox
          ? "premium"
          : "none";

    const tierInput =
      document.querySelector<HTMLInputElement>(
        `input[name="giftTier"][value="${cartTier}"]`
      );

    if (tierInput) {
      tierInput.checked = true;
    }

    if (personalNoteInput) {
      personalNoteInput.value =
        cart?.giftOptions?.personalNote || "";
    }

    giftSection.dataset.cartGiftInitialized = "true";
  }

  const giftTier =
    (
      document.querySelector<HTMLInputElement>(
        'input[name="giftTier"]:checked'
      )?.value || "none"
    ) as "none" | "simple" | "premium";

  const hasGiftOptions =
    giftTier !== "none";

  document
    .querySelector<HTMLElement>("[data-checkout-gift-note]")
    ?.classList.toggle(
      "hidden",
      giftTier !== "premium"
    );

  const giftSummaryAction =
    document.querySelector<HTMLElement>(
      ".checkout-gift-summary__action"
    );

  if (giftSummaryAction) {
    giftSummaryAction.textContent =
      hasGiftOptions ? "Added" : "Add";
  }

  const container = document.getElementById("checkoutItems");
  if (!container) return;

  let subtotal = 0;

  const summary =
    document.querySelector<HTMLElement>(".checkout-page__summary");

  if (items.length === 0) {
    checkoutHasItems = false;
    summary?.classList.add("is-empty");

    container.innerHTML = `
      <div class="checkout-empty-state">
        <strong>Your cart is empty</strong>
        <p>Add a product before continuing to payment.</p>
        <a href="/products">Shop products →</a>
      </div>
    `;

    document.getElementById("subtotal")!.textContent = formatPrice(0);
    document.getElementById("shipping")!.textContent = formatPrice(0);
    document.getElementById("total")!.textContent = formatPrice(0);
    updateTip(0);
    updateMobileOrderSummary([], 0);
    updateMobileTopSummary([], 0, 0, 0, 0, 0);
    updateCheckoutSavings([], 0, 0, 0);
    restoreMobilePaymentPosition();

    document
      .getElementById("giftFeeRow")
      ?.classList.add("hidden");

    const msg = document.getElementById("freeShippingMsg");
    if (msg) msg.textContent = "";

    setPayButtonState();
    return;
  }

  checkoutHasItems = true;
  summary?.classList.remove("is-empty");
  setPayButtonState();

  container.innerHTML = items
    .map((item) => {
      const unitPrice = getCartItemUnitPrice(item);
      const itemTotal = unitPrice * Number(item.quantity || 0);
      subtotal += itemTotal;

      const variant = getCartItemVariant(item);
      const title = escapeHtml(getCartItemTitle(item));
      const image = escapeHtml(getCartItemImage(item));
      const qr = escapeHtml(getCartItemQr(item));
      const quantity = Number(item.quantity || 0);
      const href = escapeHtml(productPath(item.slug || item.productId));

      const original = originalLinePrice(item);
      return `
        <div class="checkout-item">
          <div class="checkout-item__image-wrapper">
            <a class="checkout-product-link" href="${href}" aria-label="${title}"><img src="${image}" alt="${title}" /></a>
            <span class="checkout-item__badge">${quantity}</span>
          </div>

          <div class="checkout-item__info">
            <p>${title}</p>
            <small>Size: ${escapeHtml(variant?.size || "-")}</small>
            ${qr ? `<small>${qr}</small>` : ""}
          </div>

          <span class="checkout-item__price">${original !== null ? `<del>${formatPrice(original)}</del>` : ""}<strong>${formatPrice(discountedLinePrice(item))}</strong></span>
        </div>
      `;
    })
    .join("");

  const discountedSubtotal = Math.max(0, Math.round(subtotal * 100) / 100 - Math.round(subtotal * discount) / 100);
  const eligibleGift = discountedSubtotal >= 80 ? earnedGift : null;
  if (eligibleGift) {
    const title = escapeHtml((locale === "el" ? eligibleGift.titleEl : eligibleGift.title) || eligibleGift.title || "Scan to Discover Tote Bag");
    const image = escapeHtml(eligibleGift.image || "/assets/img/logo_Image.png");
    const rewardHref = escapeHtml(productPath(eligibleGift.slug || eligibleGift.productId || "scan-to-discover-tote-bag"));
    const originalPrice = Number(eligibleGift.originalPrice || 0);
    container.insertAdjacentHTML("beforeend", `
      <div class="checkout-item checkout-item--free-reward">
        <div class="checkout-item__image-wrapper">
          <a class="checkout-product-link" href="${rewardHref}" aria-label="${title}"><img src="${image}" alt="${title}" /></a><span class="checkout-item__badge">1</span>
        </div>
        <div class="checkout-item__info"><p><a class="checkout-product-link" href="${rewardHref}">${title}</a></p><small>${t("checkout.freeGift", "Free gift with €80+ order")}</small></div>
        <span class="checkout-reward-pricing"><del>${formatPrice(originalPrice)}</del><strong>${locale === "el" ? "ΔΩΡΕΑΝ" : "FREE"}</strong></span>
      </div>
    `);
  }
  const shipping =
    calculateShipping(
      discountedSubtotal
    );
  const giftFee =
    giftTier === "premium"
      ? PREMIUM_GIFT_PRICE
      : 0;
  const tipAmount = updateTip(discountedSubtotal);
  const total =
    discountedSubtotal +
    shipping +
    giftFee +
    tipAmount;

  document.getElementById("subtotal")!.textContent =
    formatPrice(discountedSubtotal);

  document.getElementById("shipping")!.textContent =
    shipping === 0 ? "Free" : formatPrice(shipping);

  const giftFeeRow =
    document.getElementById("giftFeeRow");

  giftFeeRow?.classList.toggle(
    "hidden",
    giftFee === 0
  );

  const giftFeeValue =
    document.getElementById("giftFee");

  if (giftFeeValue) {
    giftFeeValue.textContent =
      "+" + formatPrice(giftFee);
  }

  document.getElementById("total")!.textContent = formatPrice(total);
  updateMobileOrderSummary(items, total);
  updateMobileTopSummary(items, discountedSubtotal, shipping, giftFee, tipAmount, total, eligibleGift);
  updateCheckoutSavings(items, subtotal, discountedSubtotal, total);
  restoreMobilePaymentPosition();

  const msg =
  document.getElementById(
    "freeShippingMsg"
  );

if (msg) {

  msg.classList.remove(
    "is-unlocked"
  );

  if (discountedSubtotal < 50) {

    const amountLeft =
      50 - discountedSubtotal;

    msg.textContent = locale === "el"
      ? `Πρόσθεσε ${formatPrice(amountLeft)} για δωρεάν μεταφορικά`
      : `Add ${formatPrice(amountLeft)} for FREE shipping`;

  } else if (
    discountedSubtotal < 80
  ) {

    const amountLeft =
      80 - discountedSubtotal;

    msg.textContent = locale === "el"
      ? `Πρόσθεσε ακόμη ${formatPrice(amountLeft)} για δωρεάν Tote Bag`
      : `Add ${formatPrice(amountLeft)} more to get a FREE Tote Bag`;

  } else {

    msg.textContent = eligibleGift
      ? (locale === "el" ? "ΔΩΡΕΑΝ Tote Bag στην παραγγελία σου 🎁" : "FREE Tote Bag included 🎁")
      : (locale === "el" ? "Το δωρεάν Tote Bag δεν είναι προσωρινά διαθέσιμο" : "The free Tote Bag is currently unavailable");

    if (eligibleGift) msg.classList.add("is-unlocked");
  }
}
}

function getRequiredFormString(
  form: FormData,
  field: string,
  label: string
): string {
  const value = String(form.get(field) || "").trim();

  if (!value) {
    throw new Error(`${label} is required.`);
  }

  return value;
}




const PHONE_RULES: Record<string, { length: number; prefix?: RegExp }> = {
  GR: { length: 10, prefix: /^69/ },
  CY: { length: 8, prefix: /^9/ },
  GB: { length: 10, prefix: /^7/ },
  DE: { length: 10 },
  FR: { length: 9, prefix: /^[67]/ },
  IT: { length: 9, prefix: /^3/ },
  ES: { length: 9, prefix: /^[6789]/ },
  US: { length: 10 },
  CA: { length: 10 },
  AU: { length: 9, prefix: /^4/ },
  NL: { length: 9, prefix: /^6/ },
  BE: { length: 9, prefix: /^4/ },
  AT: { length: 10 },
  PT: { length: 9, prefix: /^9/ },
  IE: { length: 9, prefix: /^8/ },
};

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}



function keepDigitsOnly(input: HTMLInputElement): void {
  input.value = input.value.replace(/\D/g, "");
}

function getPhoneValidationMessage(
  phoneNumber: string,
  phoneCountryCode: string
): string {
  if (!phoneNumber) return "Phone number is required.";
  if (!/^\d+$/.test(phoneNumber)) return "Phone number must contain digits only.";

  const phoneRule = PHONE_RULES[phoneCountryCode];
  if (!phoneRule) return "Select a valid phone country.";

  const prefixMessage = phoneRule.prefix
    ? phoneCountryCode === "GR"
      ? "Greek phone numbers must start with 69."
      : "Phone number does not have the correct prefix for the selected country."
    : "";

  if (phoneNumber.length !== phoneRule.length) {
    return phoneCountryCode === "GR"
      ? "Greek phone numbers must start with 69 and contain exactly 10 digits."
      : `Phone number must contain exactly ${phoneRule.length} digits for the selected country.`;
  }

  if (phoneRule.prefix && !phoneRule.prefix.test(phoneNumber)) {
    return prefixMessage;
  }

  const parsedPhone = parsePhoneNumberFromString(
    phoneNumber,
    phoneCountryCode as CountryCode
  );
  if (!parsedPhone?.isValid()) {
    return "Enter a valid phone number for the selected country.";
  }

  return "";
}

function updatePhoneValidity(): void {
  const phoneInput = document.querySelector<HTMLInputElement>(
    "input[name='phoneNumber']"
  );
  const countrySelect = document.querySelector<HTMLSelectElement>(
    "select[name='phoneCountryCode']"
  );
  if (!phoneInput || !countrySelect) return;

  phoneInput.setCustomValidity(
    getPhoneValidationMessage(phoneInput.value.trim(), countrySelect.value)
  );

  const message = document.getElementById("phoneValidationMessage");
  const validationMessage = phoneInput.validationMessage;
  if (message) {
    message.textContent = validationMessage;
    message.hidden = !validationMessage;
  }
}

function updateBillingDocumentFields(): void {
  const selected = document.querySelector<HTMLInputElement>(
    'input[name="documentType"]:checked'
  );

  const invoiceFields = document.getElementById("invoiceFields");
  const wantsInvoice = selected?.value === "invoice";

  invoiceFields?.classList.toggle("hidden", !wantsInvoice);

  const invoiceNames = [
    "invoiceCompanyName",
    "invoiceVatNumber",
    "invoiceTaxOffice",
    "invoiceActivity",
    "invoiceAddress",
    "invoiceCity",
    "invoicePostalCode",
  ];

  for (const name of invoiceNames) {
    const input = document.querySelector<HTMLInputElement>(
      `[name="${name}"]`
    );

    if (input) {
      input.required = wantsInvoice;
    }
  }
}

function readInvoiceDetails(form: FormData) {
  const documentType =
    String(form.get("documentType") || "receipt") === "invoice"
      ? "invoice"
      : "receipt";

  if (documentType === "receipt") {
    return {
      documentType,
      invoiceDetails: null,
    } as const;
  }

  const required = (name: string, label: string) => {
    const value = String(form.get(name) || "").trim();

    if (!value) {
      throw new Error(`${label} is required for an invoice.`);
    }

    return value;
  };

  return {
    documentType,
    invoiceDetails: {
      companyName: required("invoiceCompanyName", "Company name"),
      vatNumber: required("invoiceVatNumber", "VAT number / AFM"),
      taxOffice: required("invoiceTaxOffice", "Tax office"),
      activity: required("invoiceActivity", "Business activity"),
      address: required("invoiceAddress", "Billing address"),
      city: required("invoiceCity", "Billing city"),
      postalCode: required("invoicePostalCode", "Billing postal code"),
    },
  } as const;
}


function updateLockerValidity(showError = false): boolean {
  const lockerInput = document.getElementById("lockerInput") as HTMLInputElement | null;
  const lockerMessage = document.getElementById("lockerValidationMessage");
  const lockerButton = document.getElementById("selectLockerBtn") as HTMLButtonElement | null;

  if (!lockerInput) return false;

  const user = firebaseAuth.currentUser;
  if (!user) {
    lockerInput.setCustomValidity("");
    lockerButton?.classList.remove("is-invalid");
    lockerButton?.removeAttribute("aria-invalid");

    if (lockerMessage) {
      lockerMessage.textContent = "";
      lockerMessage.hidden = true;
    }

    return true;
  }

  const lockerValue = String(lockerInput.value || "").trim();
  const hasLocker = Boolean(lockerValue);
  const errorMessage = "Please select a BOX NOW locker before continuing.";

  lockerInput.setCustomValidity(hasLocker ? "" : errorMessage);

  if (hasLocker) {
    lockerButton?.classList.remove("is-invalid");
    lockerButton?.removeAttribute("aria-invalid");

    if (lockerMessage) {
      lockerMessage.textContent = "";
      lockerMessage.hidden = true;
    }

    return true;
  }

  if (showError) {
    lockerButton?.classList.add("is-invalid");
    lockerButton?.setAttribute("aria-invalid", "true");

    if (lockerMessage) {
      lockerMessage.textContent = errorMessage;
      lockerMessage.hidden = false;
    }
  }

  return false;
}

function readAndValidateCheckoutForm(
  form: FormData,
  fallbackEmail = ""
) {
  const firstName =
    getRequiredFormString(
      form,
      "firstName",
      "First name"
    );

  const lastName =
    getRequiredFormString(
      form,
      "lastName",
      "Last name"
    );

  const email =
    String(
      form.get("email") || ""
    ).trim() ||
    fallbackEmail;

  const phoneCountryCode =
    getRequiredFormString(
      form,
      "phoneCountryCode",
      "Phone country"
    );

  const phoneNumber =
    getRequiredFormString(
      form,
      "phoneNumber",
      "Phone"
    );


  const phoneValidationMessage =
    getPhoneValidationMessage(
      phoneNumber,
      phoneCountryCode
    );

  if (phoneValidationMessage) {
    throw new Error(
      phoneValidationMessage
    );
  }


  if (!isValidEmail(email)) {
    throw new Error(
      "Enter a valid email address."
    );
  }


  const parsedPhone =
    parsePhoneNumberFromString(
      phoneNumber,
      phoneCountryCode as CountryCode
    );


  if (!parsedPhone) {
    throw new Error(
      "Enter a valid phone number."
    );
  }


  return {
    firstName,
    lastName,
    email,

    phone:
      parsedPhone.number,

    phoneCountryCode,
  };
}

function normalizeRoutePath(
  value: string | null | undefined,
  fallback = "/checkout"
): string {
  return (
    normalizeSameOriginPath(
      value,
      fallback
    ) ||
    fallback
  );
}

let mobileResumeFinished = false;
function restoreMobilePaymentPosition(): void {
  if (mobileResumeFinished || !window.matchMedia("(max-width: 760px)").matches) return;
  if (new URLSearchParams(window.location.search).get("resumePayment") !== "1") return;
  mobileResumeFinished = true;
  // Settle after the cart and any offer update. Use ONE centered positioning.
  window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
    const button = document.getElementById("checkoutMobilePay");
    if (button) {
      const position = button.getBoundingClientRect().top + window.scrollY
        - (window.innerHeight - button.getBoundingClientRect().height) * 0.57;
      window.scrollTo({ top: Math.max(0, position), behavior: "instant" });
    }
    document.documentElement.classList.remove("checkout-resume-pending");
    const url = new URL(window.location.href);
    url.searchParams.delete("resumePayment");
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  }));
}

function restoreAfterAuth(): void {
  const flag = localStorage.getItem("skanare_returning_from_auth");

  if (flag === "1") {
    restoreCheckoutDraft();
    localStorage.removeItem("skanare_returning_from_auth");
  }
}


document.addEventListener("DOMContentLoaded", () => {
  restoreAfterAuth();
  restoreCheckoutDraft();
  setupMobileOrderSummary();
  setupMobileTopSummary();
  const recoveryParam =
    new URLSearchParams(window.location.search).get("code")?.trim() ||
    localStorage.getItem(RECOVERY_CODE_KEY)?.trim();

  if (recoveryParam) {
    const input = document.getElementById("discountInput") as HTMLInputElement | null;
    if (input) input.value = recoveryParam;

    void validateRecoveryOffer(recoveryParam)
      .then(async (offer) => {
        const cart = await getCart();
        const cartSubtotal = (cart?.items || []).reduce(
          (sum: number, item: CartItem) =>
            sum +
            getCartItemUnitPrice(item) *
              Number(item.quantity || 0),
          0
        );
        const minimum = Number(offer.minOrderAmount || 0);

        if (minimum > 0 && cartSubtotal < minimum) {
          throw new Error(
            `This code requires a minimum order of ${formatPrice(minimum)}.`
          );
        }

        discount = Number(offer.discountPercent || 0);
        recoveryCode = offer.code;
        localStorage.setItem(RECOVERY_CODE_KEY, offer.code);
        if (input) input.value = offer.code;
        setDiscountStatus(`${discount}% discount applied`, true);
        setFlashToast(`${discount}% discount applied ✅`);
        void render();
      })
      .catch((error) => {
        recoveryCode = "";
        discount = 0;
        const message =
          error instanceof Error
            ? error.message
            : "This discount code is no longer valid.";
        setDiscountStatus(message);
        localStorage.removeItem(RECOVERY_CODE_KEY);
      });
  }

  const editCartButton =
  document.getElementById(
    "checkoutEditCart"
  ) as HTMLButtonElement | null;

editCartButton?.addEventListener(
  "click",
  () => {
    const cartButton =
      document.querySelector<HTMLElement>(
        "[data-cart-link], .cart-link"
      );

    cartButton?.click();
  }
);

  const checkoutForm = document.getElementById("checkoutForm") as HTMLFormElement | null;
  const termsCheckbox = document.getElementById("checkoutTermsAccepted") as HTMLInputElement | null;
  const termsError = document.getElementById("checkoutTermsError") as HTMLElement | null;

  function setTermsError(show: boolean): void {
    if (termsError) termsError.hidden = !show;
    termsCheckbox?.setAttribute("aria-invalid", String(show));
  }

  // Browser-native required validation fires "invalid" before "submit".
  termsCheckbox?.addEventListener("invalid", () => setTermsError(true));
  termsCheckbox?.addEventListener("change", () => setTermsError(false));
  // Terms are never part of the persistent draft. Restore a single explicit
  // acceptance only after the shopper leaves checkout for authentication.
  if (termsCheckbox) {
    termsCheckbox.checked = false;
    try {
      const raw = sessionStorage.getItem(TERMS_AUTH_HANDOFF_KEY);
      sessionStorage.removeItem(TERMS_AUTH_HANDOFF_KEY);
      if (raw) {
        const handoff = JSON.parse(raw) as { version?: string; checked?: boolean; savedAt?: number };
        if (handoff.version === TERMS_VERSION && handoff.checked === true &&
            Number.isFinite(handoff.savedAt) && Date.now() - Number(handoff.savedAt) >= 0 &&
            Date.now() - Number(handoff.savedAt) < 30 * 60 * 1000) {
          termsCheckbox.checked = true;
        }
      }
    } catch { /* Storage can be blocked: leave the box unchecked. */ }
  }

  checkoutForm?.querySelectorAll<HTMLInputElement>('input[name="tipChoice"]').forEach((input) => {
    input.addEventListener("change", () => {
      if (checkoutForm) checkoutForm.dataset.tipChoiceExplicit = "true";
      saveCheckoutDraftFromPage();
      void render();
    });
  });
  document.getElementById("checkoutCustomTip")?.addEventListener("input", () => {
    saveCheckoutDraftFromPage();
    void render();
  });

  updateBillingDocumentFields();

  checkoutForm
    ?.querySelectorAll<HTMLInputElement>('input[name="documentType"]')
    .forEach((radio) => {
      radio.addEventListener("change", () => {
        updateBillingDocumentFields();
        saveCheckoutDraftFromPage();
      });
    });
  checkoutForm?.addEventListener("input", (event) => {
    const target = event.target as HTMLInputElement | HTMLTextAreaElement | null;
    if (target?.name === "phoneNumber" || target?.name === "postalCode") {
      keepDigitsOnly(target as HTMLInputElement);
    }
    updatePhoneValidity();
    updateLockerValidity();
    saveCheckoutDraftFromPage();

    if (target?.name === "personalNote") {
      const action =
        document.querySelector<HTMLElement>(
          ".checkout-gift-summary__action"
        );

      const tier =
        document.querySelector<HTMLInputElement>(
          'input[name="giftTier"]:checked'
        )?.value || "none";

      if (action) {
        action.textContent =
          tier === "none" ? "Add" : "Added";
      }
    }
  });
  checkoutForm?.addEventListener("pointerdown", (event) => {
    const target = event.target as HTMLElement | null;
    const option =
      target?.closest<HTMLElement>("[data-checkout-gift-tier]");

    if (!option) return;

    const input =
      option.querySelector<HTMLInputElement>(
        'input[name="giftTier"]'
      );

    option.dataset.wasChecked =
      input?.checked ? "true" : "false";
  });

  checkoutForm?.addEventListener("click", (event) => {
    const target = event.target as HTMLElement | null;
    const option =
      target?.closest<HTMLElement>("[data-checkout-gift-tier]");

    if (!option) return;

    event.preventDefault();

    const input =
      option.querySelector<HTMLInputElement>(
        'input[name="giftTier"]'
      );

    if (!input) return;

    const wasChecked =
      option.dataset.wasChecked === "true";

    checkoutForm
      ?.querySelectorAll<HTMLInputElement>(
        'input[name="giftTier"]'
      )
      .forEach((radio) => {
        radio.checked = false;
      });

    if (!wasChecked) {
      input.checked = true;
    }

    saveCheckoutDraftFromPage();
    void render();
  });

  checkoutForm?.addEventListener("change", (event) => {
    const target =
      event.target as HTMLInputElement | HTMLTextAreaElement | null;

    updatePhoneValidity();
    updateLockerValidity();
    saveCheckoutDraftFromPage();

    if (
      target?.name === "giftTier" ||
      target?.name === "personalNote"
    ) {
      void render();
    }
  });
  updatePhoneValidity();
  updateLockerValidity();

  firebaseAuth.onAuthStateChanged(() => {
    setPayButtonState();
    void render();
  });

  window.addEventListener("skanare:cart-updated", () => {
    void render();
  });

  window.addEventListener("skanare:analytics-consent-accepted", () => {
    void render();
  });
  window.addEventListener("skanare:marketing-consent-accepted", () => {
    void render();
  });



  document.getElementById("applyDiscount")?.addEventListener("click", async (e) => {
    e.preventDefault();

    const input = document.getElementById("discountInput") as HTMLInputElement | null;
    const code = String(input?.value || "").trim();

    if (!code) {
      discount = 0;
      recoveryCode = "";
      localStorage.removeItem(RECOVERY_CODE_KEY);
      setDiscountStatus("Enter a discount code");
      setFlashToast("Enter a discount code");
      void render();
      return;
    }

    try {
      const offer = await validateRecoveryOffer(code);
      const cart = await getCart();
      const cartSubtotal = (cart?.items || []).reduce(
        (sum: number, item: CartItem) =>
          sum +
          getCartItemUnitPrice(item) *
            Number(item.quantity || 0),
        0
      );
      const minimum = Number(offer.minOrderAmount || 0);

      if (minimum > 0 && cartSubtotal < minimum) {
        throw new Error(
          `This code requires a minimum order of ${formatPrice(minimum)}.`
        );
      }

      discount = Number(offer.discountPercent || 0);
      recoveryCode = offer.code;
      localStorage.setItem(RECOVERY_CODE_KEY, offer.code);
      if (input) input.value = offer.code;
      setDiscountStatus(`${discount}% discount applied`, true);
      setFlashToast(`${discount}% discount applied ✅`);
    } catch (error) {
      discount = 0;
      recoveryCode = "";
      localStorage.removeItem(RECOVERY_CODE_KEY);
      const message = error instanceof Error ? error.message : "Invalid code";
      setDiscountStatus(message);
      setFlashToast(message);
    }

    void render();
  });

  document
    .getElementById("checkoutForm")
    ?.addEventListener("submit", async (e) => {
      e.preventDefault();

      const formEl = e.target as HTMLFormElement;
      const user = firebaseAuth.currentUser;

      if (!termsCheckbox?.checked) {
        setTermsError(true);
        termsCheckbox?.focus();
        return;
      }
      setTermsError(false);

      const lockerInput = document.getElementById("lockerInput") as HTMLInputElement | null;
      const lockerValue = String(lockerInput?.value || "").trim();

      if (user && !lockerValue) {
        updateLockerValidity(true);

        const lockerButton = document.getElementById(
          "selectLockerBtn"
        ) as HTMLButtonElement | null;

        lockerButton?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });

        window.setTimeout(() => {
          lockerButton?.focus({ preventScroll: true });
        }, 250);

        return;
      }

      if (lockerInput) {
        lockerInput.setCustomValidity("");
      }

      if (!formEl.reportValidity()) return;

      let formValues;
      try {
        formValues = readAndValidateCheckoutForm(new FormData(formEl));
      } catch (error) {
        setFlashToast(error instanceof Error ? error.message : "Invalid checkout details.");
        return;
      }

      
if (!user) {
  saveCheckoutDraft(e.target as HTMLFormElement);

  const email = formValues.email.trim().toLowerCase();
  const firstName = formValues.firstName;
  const lastName = formValues.lastName;

  if (!email) {
    setFlashToast("Email is required");
    return;
  }

  const redirectTarget =
    normalizeRoutePath(
      window.location.pathname + (window.matchMedia?.("(max-width: 760px)")?.matches ? "#checkoutMobilePay" : ""),
      "/checkout"
    );

  const payload =
    new URLSearchParams({
      redirect:
        redirectTarget,
      email,
      firstName,
      lastName,
    });

  if (checkoutSubmitting) return;
  checkoutSubmitting = true;
  const authButton = formEl.querySelector<HTMLButtonElement>("button[type='submit']");
  if (authButton) authButton.disabled = true;
  // Keep the external mobile submit button in sync with the guest hand-off.
  if (typeof document !== "undefined") document.querySelectorAll<HTMLButtonElement>("[data-checkout-pay-button]").forEach(button => { button.disabled = true; });

  let authPath: string;
  try {
    authPath = await accountExists(email) ? "/login" : "/register";
  } catch {
    showToast(locale === "el"
      ? "Δεν ήταν δυνατός ο έλεγχος του λογαριασμού. Δοκιμάστε ξανά σε λίγο. Τα στοιχεία σας έχουν αποθηκευτεί."
      : "We couldn't check your account. Please try again shortly. Your checkout details are saved.");
    checkoutSubmitting = false;
    if (authButton) authButton.disabled = false;
    if (typeof document !== "undefined") document.querySelectorAll<HTMLButtonElement>("[data-checkout-pay-button]").forEach(button => { button.disabled = false; });
    return;
  }

  // Lead capture remains separate from the read-only account lookup.
  try {
    await saveCheckoutLead({
      email,
      firstName,
      lastName,
      phone: formValues.phone,
    });
  } catch {
    // A lead-saving failure must never block sign-in or registration.
  }

  // Leave a usable form in the browser's back/forward cache.
  checkoutSubmitting = false;
  if (authButton) authButton.disabled = false;
  if (typeof document !== "undefined") document.querySelectorAll<HTMLButtonElement>("[data-checkout-pay-button]").forEach(button => { button.disabled = false; });
  // One-time, short-lived handoff: preserve the buyer's actual Terms choice
  // through login, registration and email verification, not future orders.
  try {
    sessionStorage.setItem(TERMS_AUTH_HANDOFF_KEY, JSON.stringify({
      version: TERMS_VERSION,
      checked: Boolean(termsCheckbox?.checked),
      savedAt: Date.now(),
    }));
  } catch { /* Auth must still work without session storage. */ }
  window.location.href =
    localizedPath(
      `${authPath}?${payload}`,
      locale
    );

  return;
}

if (checkoutSubmitting) {
  return;
}

checkoutSubmitting = true;

setPayButtonState();

      try {
        const me = await getMe();

        if (!me?.emailVerified) {
          saveCheckoutDraft(e.target as HTMLFormElement);

          setFlashToast("Please verify your email before checkout.");

          window.location.href =
            localizedPath(
              "/verify-email?redirect=" +
                encodeURIComponent(
                  normalizeRoutePath(
                    window.location.pathname,
                    "/checkout"
                  )
                ),
              locale
            );

          return;
        }

        const form = new FormData(formEl);
        const cart = await getCart();
        const items: CartItem[] = cart?.items || [];

        if (items.length === 0) {
          throw new Error("Your cart is empty.");
        }

        const {
  firstName,
  lastName,
  email,
  phone,
  phoneCountryCode,
} =
  readAndValidateCheckoutForm(
    form,
    user.email || ""
  );

const delivery = "boxnow" as const;

const {
  documentType,
  invoiceDetails,
} = readInvoiceDetails(form);

let locker =
  String(
    form.get("locker") || ""
  ).trim();

if (!locker) {
  updateLockerValidity(true);
  return;
}

updateLockerValidity(false);
        const result = await checkout({
  locale,
  customer: {
    firstName,
    lastName,
    email,
    phone,
  },

  shippingAddress: {
    firstName,
    lastName,
    email,
    phone,
    country: "Greece",
    city: "",
    postalCode: "",
    addressLine1: "",
    addressLine2: "",
  },

  delivery,
  locker,
  phoneCountryCode,
  notes: "",
  giftOptions: {
    tier:
      String(form.get("giftTier") || "none") as
        | "none"
        | "simple"
        | "premium",
    giftBox:
      String(form.get("giftTier") || "none") === "premium",
    personalNote:
      String(form.get("giftTier") || "none") === "premium"
        ? String(
            form.get("personalNote") || ""
          ).trim()
        : "",
  },
  documentType,
  invoiceDetails,
  recoveryCode,
  tip: tipDetails(),
  marketingConsent: hasMarketingConsent(),
  termsAcceptance: {
    accepted: true,
    version: TERMS_VERSION,
  },
});

        if (result.checkoutUrl) {
  saveCheckoutDraft(formEl);
  localStorage.removeItem(RECOVERY_CODE_KEY);

  window.location.href =
    result.checkoutUrl;

  return;
}

        setFlashToast("Order created, but payment URL was not returned.");
      } catch (error) {
        console.error("Checkout failed:", error);
        setFlashToast(error instanceof Error ? error.message : "Checkout failed.");
      } finally {
        checkoutSubmitting = false;
        setPayButtonState();
      }
    });
});
