import "../../i18n/auto";
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from "firebase/auth";

import { firebaseAuth } from "../../services/firebase";
import { enableAdminPush, disableAdminPush } from "../../services/adminPush";
import { initPasswordVisibility } from "../../utils/password-visibility";

/* =========================================================
   DOM
   ========================================================= */

const loginSection = document.getElementById("adminLogin");
const app = document.getElementById("adminApp");
const loginForm = document.getElementById("adminLoginForm") as HTMLFormElement | null;
const loginStatus = document.getElementById("adminLoginStatus");
const logoutButton = document.getElementById("adminLogout");
const userEmail = document.getElementById("adminUserEmail");
const refreshButton = document.getElementById("adminRefresh");

const productModal = document.getElementById("productModal");
const productForm = document.getElementById("productForm") as HTMLFormElement | null;
const stockModal = document.getElementById("stockModal");
const stockForm = document.getElementById("stockForm") as HTMLFormElement | null;

initPasswordVisibility();

/* =========================================================
   STATE
   ========================================================= */

let currentOrders: any[] = [];
let currentFulfillmentOrders: any[] = [];
let currentReturns: any[] = [];
let currentContactMessages: any[] = [];
let currentProducts: any[] = [];
let currentQrCodes: any[] = [];

let existingProductImages: string[] = [];
let pendingProductImageFiles: File[] = [];
interface ColorDraft { uid: number; name: string; hex: string; images: string[]; pending: File[]; existing: boolean; }
let colorDrafts: ColorDraft[] = [];
let nextColorUid = 0;
let defaultProductColor = "";
// Switch on only AFTER backend supports colorOptions/defaultColor and the SKU migration is complete.
const ENABLE_MULTI_COLOR_SAVE = true;
const colorPreviewUrls: string[] = [];
const KNOWN_COLOR_HEX: Record<string, string> = {
  white: "#FFFFFF", black: "#111111", natural: "#E7DECB", blue: "#264C87",
  red: "#B52732", green: "#32704B", grey: "#888888", gray: "#888888"
};

/* =========================================================
   API
   ========================================================= */

function readAdminCookie(name: string): string | null {
  const prefix = `${encodeURIComponent(name)}=`;

  for (const part of document.cookie.split(";")) {
    const cookie = part.trim();
    if (cookie.startsWith(prefix)) {
      return decodeURIComponent(cookie.slice(prefix.length));
    }
  }

  return null;
}

async function adminApi(
  path: string,
  options: RequestInit = {}
) {
  const user = firebaseAuth.currentUser;

  if (!user) {
    throw new Error("Administrator not signed in");
  }

  const token = await user.getIdToken();
  const headers = new Headers(options.headers || {});

  headers.set("Authorization", `Bearer ${token}`);

  const csrfToken = readAdminCookie("csrf_token");
  if (csrfToken && !headers.has("X-CSRF-Token")) {
    headers.set("X-CSRF-Token", csrfToken);
  }

  const isFormData = options.body instanceof FormData;

  if (!isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(`/api/admin${path}`, {
    ...options,
    headers,
  });

  const text = await response.text();
  let payload: any = null;

  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new Error(
        response.ok
          ? "Admin API returned an invalid response"
          : `Admin request failed (${response.status})`
      );
    }
  }

  if (response.status === 403) {
    throw new Error("This account does not have administrator access.");
  }

  if (!response.ok) {
    throw new Error(
      payload?.message ||
      payload?.error ||
      `Admin request failed (${response.status})`
    );
  }

  return payload;
}

/* =========================================================
   LOGIN / AUTH
   ========================================================= */

loginForm?.addEventListener("submit", async (event) => {
  event.preventDefault();

  if (loginStatus) {
    loginStatus.textContent = "Signing in...";
  }

  const formData = new FormData(loginForm);
  const email = String(formData.get("email") || "").trim();
  const password = String(formData.get("password") || "");

  try {
    await signInWithEmailAndPassword(firebaseAuth, email, password);
  } catch (error) {
    console.error(error);

    if (loginStatus) {
      loginStatus.textContent = "Invalid credentials or access denied.";
    }
  }
});

onAuthStateChanged(firebaseAuth, async (user) => {
  if (!user) {
    loginSection?.classList.remove("hidden");
    app?.classList.add("hidden");
    return;
  }

  try {
    await adminApi("/me");

    if (userEmail) {
      userEmail.textContent = user.email || "Admin";
    }

    loginSection?.classList.add("hidden");
    app?.classList.remove("hidden");

    const initialView = new URLSearchParams(location.search).get("view");
    if (initialView && ["orders", "messages"].includes(initialView)) openView(initialView);
    else await loadDashboard();
  } catch (error: any) {
    console.error(error);
    await signOut(firebaseAuth);

    if (loginStatus) {
      loginStatus.textContent = error?.message || "Administrator access denied.";
    }
  }
});

document.getElementById("enableAdminPush")?.addEventListener("click", async () => {
  const status = document.getElementById("adminPushStatus");
  if (status) status.textContent = "Enabling…";
  try { const message = await enableAdminPush(adminApi); if (status) status.textContent = message; }
  catch (error) { if (status) status.textContent = error instanceof Error ? error.message : "Could not enable push"; }
});
document.getElementById("disableAdminPush")?.addEventListener("click", async () => {
  const status = document.getElementById("adminPushStatus");
  try { const message = await disableAdminPush(adminApi); if (status) status.textContent = message; }
  catch (error) { if (status) status.textContent = error instanceof Error ? error.message : "Could not disable push"; }
});

logoutButton?.addEventListener("click", async () => {
  try { await disableAdminPush(adminApi); } catch (error) { console.warn("Push unregistration failed", error); }
  await signOut(firebaseAuth);
});

/* =========================================================
   NAVIGATION
   ========================================================= */

const navButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>(".admin-nav__item")
);

function openView(view: string) {
  document.querySelectorAll(".admin-view").forEach((element) => {
    element.classList.add("hidden");
  });

  document.getElementById(`view-${view}`)?.classList.remove("hidden");

  navButtons.forEach((button) => {
    button.classList.toggle("is-active", button.dataset.view === view);
  });

  const titles: Record<string, string> = {
    dashboard: "Dashboard",
    operations: "Commerce Operations",
    fulfillment: "Fulfillment",
    orders: "Orders",
    returns: "Returns",
    messages: "Messages",
    products: "Products",
    inventory: "Inventory & Production",
    discounts: "Discount Codes",
    customers: "Customers",
    qr: "QR Codes",
    payments: "Payments",
  };

  setText("adminPageTitle", titles[view] || view);
  void loadView(view);
}

navButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const view = button.dataset.view;
    if (view) openView(view);
  });
});

document.querySelectorAll<HTMLElement>("[data-open-view]").forEach((element) => {
  element.addEventListener("click", () => {
    const view = element.dataset.openView;
    if (view) openView(view);
  });
});

async function loadView(view: string) {
  switch (view) {
    case "dashboard":
      await loadDashboard();
      break;
    case "operations":
      await loadOperations();
      break;
    case "fulfillment":
      await loadFulfillment();
      break;
    case "orders":
      await loadOrders();
      break;
    case "returns":
      await loadReturns();
      break;
    case "messages":
      await loadContactMessages();
      break;
    case "products":
      await loadProducts();
      break;
    case "inventory":
      await loadSharedInventory();
      break;
    case "discounts":
      await loadDiscountCodes();
      break;
    case "customers":
      await loadCustomers();
      break;
    case "qr":
      await loadQr();
      break;
    case "payments":
      await loadPayments();
      break;
  }
}

/* =========================================================
   DASHBOARD
   ========================================================= */

async function loadDashboard() {
  const [data] = await Promise.all([
    adminApi("/dashboard"),
    loadContactMessages().catch((error) => {
      console.warn("Could not load contact inbox badge", error);
    }),
  ]);

  setText("statRevenue", formatMoney(data.revenue || 0));
  setText("statOrders", String(data.orders || 0));
  setText("statCustomers", String(data.customers || 0));
  setText("statQr", String(data.qrCodes || 0));

  renderOrders(data.recentOrders || [], "recentOrdersBody");
}

/* =========================================================
   COMMERCE OPERATIONS
   ========================================================= */

let operationsLoading = false;

function remainingLabel(expiresAt: unknown): string {
  const expires = Date.parse(String(expiresAt || ""));
  if (!Number.isFinite(expires)) return "No active hold";

  const diff = expires - Date.now();
  if (diff <= 0) return "Expired";

  const minutes = Math.ceil(diff / 60000);
  if (minutes < 60) return `${minutes}m left`;

  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m left` : `${hours}h left`;
}

function recoveryLabel(recovery: any): string {
  if (!recovery?.lastSentAt) return "Never";
  return `${Number(recovery.count || 1)} sent · ${formatDate(recovery.lastSentAt)}`;
}

async function loadOperations() {
  if (operationsLoading) return;
  operationsLoading = true;

  try {
    const data = await adminApi("/commerce-operations");
    const summary = data.summary || {};

    setText("opsAvailableUnits", String(summary.availableUnits || 0));
    setText("opsReservedUnits", String(summary.reservedUnits || 0));
    setText("opsOpenCarts", String(summary.openCarts || 0));
    setText("opsPendingPayments", String(summary.pendingPayments || 0));
    setText(
      "opsPendingValue",
      `${formatMoney(Number(summary.pendingPaymentValue || 0))} waiting`
    );
    setText(
      "operationsUpdatedAt",
      data.generatedAt ? `Updated ${formatDate(data.generatedAt)}` : ""
    );

    const badge = document.getElementById("operationsBadge");
    const actionCount =
      Number(summary.pendingPayments || 0) +
      Number(summary.activeCartReservations || 0);
    if (badge) {
      badge.textContent = String(actionCount);
      badge.hidden = actionCount === 0;
    }

    renderOperationsInventory(data.inventory || []);
    renderOperationsCarts(data.carts || []);
    renderOperationsPayments(data.pendingPayments || []);
  } catch (error) {
    console.error("Commerce operations load failed", error);
  } finally {
    operationsLoading = false;
  }
}

function renderOperationsInventory(rows: any[]) {
  const body = document.getElementById("operationsInventoryBody");
  if (!body) return;

  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="6">No inventory rows found.</td></tr>`;
    return;
  }

  body.innerHTML = rows
    .map((row) => {
      const variant = [
        row.sku ? `SKU ${row.sku}` : "",
        row.color || "",
        row.size ? `Size ${row.size}` : "",
      ]
        .filter(Boolean)
        .join(" · ");

      const available = Number(row.available || 0);

      return `
        <tr>
          <td><strong>${escapeHtml(row.title || row.productId || "")}</strong><br /><span class="admin-muted">${escapeHtml(row.productId || "")}</span></td>
          <td>${escapeHtml(variant || "Base stock")}</td>
          <td>${Number(row.physicalStock || 0)}</td>
          <td>${Number(row.cartReserved || 0)}</td>
          <td>${Number(row.paymentReserved || 0)}</td>
          <td><span class="stock-number ${available <= 0 ? "is-empty" : available <= 2 ? "is-low" : ""}">${available}</span></td>
        </tr>
      `;
    })
    .join("");
}

function renderOperationsCarts(carts: any[]) {
  const body = document.getElementById("operationsCartsBody");
  if (!body) return;

  if (!carts.length) {
    body.innerHTML = `<tr><td colspan="6">No open carts.</td></tr>`;
    return;
  }

  body.innerHTML = carts
    .map((cart) => {
      const customer = cart.customer || {};
      const name = customerName(customer);
      const holdClass =
        cart.reservationState === "active" ? "paid" : "failed";

      return `
        <tr>
          <td class="admin-table__customer">
            <strong>${escapeHtml(name || (cart.ownerType === "guest" ? "Guest" : "Customer"))}</strong>
            <span>${escapeHtml(customer.email || "No email captured yet")}</span>
            <span>${escapeHtml(customer.phone || "")}</span>
          </td>
          <td><strong>${Number(cart.itemCount || 0)} item(s)</strong><br /><span class="admin-muted">${formatMoney(Number(cart.total || 0))} · ${escapeHtml(cart.ownerType || "")}</span></td>
          <td><span class="admin-badge admin-badge--${holdClass}">${escapeHtml(remainingLabel(cart.reservationExpiresAt))}</span></td>
          <td>${formatDate(cart.updatedAt)}</td>
          <td>${escapeHtml(recoveryLabel(cart.recovery))}</td>
          <td>
            <button
              class="admin-primary-button"
              type="button"
              data-cart-recovery="${escapeHtml(cart.id)}"
              ${cart.canEmail ? "" : "disabled"}
            >Email customer</button>
          </td>
        </tr>
      `;
    })
    .join("");
}

function renderOperationsPayments(payments: any[]) {
  const body = document.getElementById("operationsPaymentsBody");
  if (!body) return;

  if (!payments.length) {
    body.innerHTML = `<tr><td colspan="7">No pending Viva payments.</td></tr>`;
    return;
  }

  body.innerHTML = payments
    .map((payment) => {
      const holdClass =
        payment.reservationState === "active" ? "paid" : "failed";

      return `
        <tr>
          <td><strong>${escapeHtml(payment.orderNumber || payment.id || "")}</strong><br /><span class="admin-muted">${escapeHtml(payment.vivaOrderCode || "")}</span></td>
          <td class="admin-table__customer"><strong>${escapeHtml(customerName(payment.customer))}</strong><span>${escapeHtml(payment.customer?.email || "")}</span></td>
          <td>${formatMoney(Number(payment.total || 0))}</td>
          <td><span class="admin-badge admin-badge--${holdClass}">${escapeHtml(remainingLabel(payment.reservationExpiresAt))}</span></td>
          <td>${formatDate(payment.createdAt)}</td>
          <td>${escapeHtml(recoveryLabel(payment.recovery))}</td>
          <td>
            <div class="admin-actions">
              ${payment.checkoutUrl ? `<a class="admin-secondary-button admin-button-link" href="${escapeHtml(payment.checkoutUrl)}" target="_blank" rel="noopener">Open Viva</a>` : ""}
              <button
                class="admin-primary-button"
                type="button"
                data-payment-recovery="${escapeHtml(payment.id)}"
                ${payment.canEmail && payment.checkoutUrl ? "" : "disabled"}
              >Send reminder</button>
            </div>
          </td>
        </tr>
      `;
    })
    .join("");
}

document.getElementById("refreshOperations")?.addEventListener("click", () => {
  void loadOperations();
});

document.getElementById("operationsCartsBody")?.addEventListener("click", async (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-cart-recovery]");
  if (!button?.dataset.cartRecovery) return;

  const raw = window.prompt(
    "Private discount for this recovery email (0-30%). Enter 0 for no discount.",
    "10"
  );

  if (raw === null) return;

  const discountPercent = Number(raw);
  if (
    !Number.isFinite(discountPercent) ||
    discountPercent < 0 ||
    discountPercent > 30
  ) {
    alert("Discount must be between 0% and 30%.");
    return;
  }

  if (!window.confirm(
    discountPercent > 0
      ? `Send cart recovery email with a private ${Math.round(discountPercent)}% discount valid for 24 hours?`
      : "Send cart recovery email without a discount?"
  )) {
    return;
  }

  button.disabled = true;
  try {
    await adminApi(
      `/carts/${encodeURIComponent(button.dataset.cartRecovery)}/recovery-email`,
      {
        method: "POST",
        body: JSON.stringify({
          discountPercent: Math.round(discountPercent),
        }),
      }
    );

    await loadOperations();
  } catch (error) {
    alert(errorMessage(error));
  } finally {
    button.disabled = false;
  }
});

document.getElementById("operationsPaymentsBody")?.addEventListener("click", async (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-payment-recovery]");
  if (!button?.dataset.paymentRecovery) return;

  if (!window.confirm("Send a reminder with the existing Viva payment link?")) {
    return;
  }

  button.disabled = true;
  try {
    await adminApi(
      `/orders/${encodeURIComponent(button.dataset.paymentRecovery)}/payment-reminder`,
      {
        method: "POST",
        body: JSON.stringify({}),
      }
    );

    await loadOperations();
  } catch (error) {
    alert(errorMessage(error));
  } finally {
    button.disabled = false;
  }
});

// Commerce Operations loads on visit and via Refresh, not every 15 seconds.
// Each refresh may scan hundreds of carts/users/orders/QRs.


/* =========================================================
   ORDERS
   ========================================================= */

async function loadOrders() {
  const data = await adminApi("/orders");
  currentOrders = data.orders || [];
  applyOrderFilters();
}

function applyOrderFilters() {
  const search = (
    document.getElementById("orderSearch") as HTMLInputElement | null
  )?.value.trim().toLowerCase() || "";

  const status = (
    document.getElementById("orderStatusFilter") as HTMLSelectElement | null
  )?.value || "all";

  const filtered = currentOrders.filter((order) => {
    const paymentStatus = String(
      order.paymentStatus || order.status || "pending"
    ).toLowerCase();

    const haystack = [
      order.id,
      order.orderNumber,
      order.customer?.firstName,
      order.customer?.lastName,
      order.customer?.email,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    const matchesSearch = !search || haystack.includes(search);
    const matchesStatus = status === "all" || paymentStatus === status;

    return matchesSearch && matchesStatus;
  });

  renderOrders(filtered, "ordersBody");
}

document.getElementById("orderSearch")?.addEventListener("input", applyOrderFilters);
document.getElementById("orderStatusFilter")?.addEventListener("change", applyOrderFilters);

function renderOrders(orders: any[], targetId: string) {
  const body = document.getElementById(targetId);
  if (!body) return;

  if (!orders.length) {
    body.innerHTML = `<tr><td colspan="8">No orders found.</td></tr>`;
    return;
  }

  body.innerHTML = orders
    .map((order) => {
      const paymentStatus = order.paymentStatus || order.status || "pending";
      const isFullOrdersTable = targetId === "ordersBody";

      return `
        <tr>
          <td><span class="admin-order-id">${escapeHtml(order.orderNumber || order.id || "")}</span></td>
          <td class="admin-table__customer">
            <strong>${escapeHtml(customerName(order.customer))}</strong>
            <span>${escapeHtml(order.customer?.email || "")}</span>
          </td>
          ${isFullOrdersTable ? `<td>${Number(order.items?.length || 0)}</td>` : ""}
          <td><span class="admin-badge admin-badge--${escapeHtml(paymentStatus)}">${escapeHtml(paymentStatus)}</span></td>
          ${isFullOrdersTable ? `<td>${escapeHtml(order.delivery || "—")}</td>` : ""}
          <td>${formatMoney(Number(order.total || 0))}</td>
          <td>${formatDate(order.createdAt)}</td>
          <td><button class="admin-text-button" data-order-id="${escapeHtml(order.id)}">View</button></td>
        </tr>
      `;
    })
    .join("");

  body.querySelectorAll<HTMLButtonElement>("[data-order-id]").forEach((button) => {
    button.addEventListener("click", () => {
      const id = button.dataset.orderId;
      if (id) void openOrder(id);
    });
  });
}

/* =========================================================
   FULFILLMENT
   ========================================================= */

async function loadFulfillment() {
  const data = await adminApi("/fulfillment");
  currentFulfillmentOrders = data.orders || [];

  const summary = data.summary || {};

  setText("fulfillmentToPrepare", String(summary.toPrepare ?? countFulfillment("to_prepare")));
  setText("fulfillmentPreparing", String(summary.preparing ?? countFulfillment("preparing")));
  setText("fulfillmentReady", String(summary.ready ?? countFulfillment("ready")));
  setText("fulfillmentShipped", String(summary.shipped ?? countFulfillment("shipped")));
  setText("fulfillmentCompleted", String(summary.completed ?? countFulfillment("completed")));

  const actionCount =
    Number(summary.toPrepare ?? countFulfillment("to_prepare")) +
    Number(summary.preparing ?? countFulfillment("preparing")) +
    Number(summary.ready ?? countFulfillment("ready"));

  const badge = document.getElementById("fulfillmentBadge");
  if (badge) {
    badge.textContent = String(actionCount);
    badge.hidden = actionCount === 0;
  }

  renderFulfillment();
}

function productionRequirementsHtml(order: any, compact = false): string {
  const allocations = Array.isArray(order.productionAllocations) ? order.productionAllocations : [];
  const plan = order.dtfProductionPlan || null;
  const qrTransfers = Array.isArray(plan?.qrTransfers) ? plan.qrTransfers : [];
  const missing = Array.isArray(plan?.missing) ? plan.missing : [];
  if (!allocations.length && !qrTransfers.length && !missing.length) {
    return compact ? "" : '<p class="admin-muted">No separate production requirements recorded.</p>';
  }
  const rows = [
    ...allocations.map((a: any) => {
      const parts = [
        a.finished ? `${a.finished} finished shirt(s) ready` : "",
        a.physical ? `${a.physical} physical blank(s) allocated` : "",
        a.virtual ? `${a.virtual} VIRTUAL — RECEIVE ${a.virtual} BLANK(S)` : "",
      ].filter(Boolean).join(" / ");
      return `<li>${escapeHtml(a.shirtColor || "")} ${escapeHtml(a.size || "")}: ${escapeHtml(parts)}</li>`;
    }),
    ...qrTransfers.map((q: any) =>
      `<li>${escapeHtml(q.shirtColor || "")} shirt → ${escapeHtml(q.inkColor || "")} ink QR ${escapeHtml(q.shortId || "")}: <strong>${q.source === "print_required" ? "PRINT QR" : "PICK EXISTING QR"}</strong></li>`
    ),
    ...missing.map((m: any) =>
      `<li><strong>PRINT ${escapeHtml(m.type || "")}</strong> · ${escapeHtml(m.color || "")} ink ${escapeHtml(m.size || m.text || "")}</li>`
    ),
  ];
  return `<div class="admin-detail-group" style="margin-top:12px">
    <h3 style="margin:0 0 8px">Production requirements</h3>
    <ul style="margin:0;padding-left:18px;line-height:1.7">${rows.join("")}</ul>
  </div>`;
}

function countFulfillment(status: string) {
  return currentFulfillmentOrders.filter(
    (order) => String(order.fulfillmentStatus || "to_prepare") === status
  ).length;
}

function renderFulfillment() {
  const container = document.getElementById("fulfillmentList");
  if (!container) return;

  if (!currentFulfillmentOrders.length) {
    container.innerHTML = `<div class="admin-list-item"><strong>No paid orders waiting for fulfillment.</strong></div>`;
    return;
  }

  container.innerHTML = currentFulfillmentOrders
    .map((order) => {
      const status = String(order.fulfillmentStatus || "to_prepare");
      const items = Array.isArray(order.items) ? order.items : [];

      return `
        <article class="fulfillment-card">
          <div class="fulfillment-card__top">
            <div>
              <span class="admin-eyebrow">Order</span>
              <div class="fulfillment-card__id">${escapeHtml(order.orderNumber || order.id)}</div>
              <div class="fulfillment-card__meta">
                <span>${escapeHtml(customerName(order.customer))}</span>
                <span>${escapeHtml(order.customer?.email || "")}</span>
                <span>${formatDate(order.paidAt || order.createdAt)}</span>
              </div>
            </div>
            <span class="workflow-pill workflow-pill--${escapeHtml(status)}">${escapeHtml(formatStatus(status))}</span>
          </div>

          <div class="fulfillment-card__items">
            ${items.slice(0, 4).map((item: any) => fulfillmentItemHtml(item)).join("")}
            ${items.length > 4 ? `<div class="admin-muted">+ ${items.length - 4} more item(s)</div>` : ""}
            ${productionRequirementsHtml(order, true)}
          </div>

          <div class="fulfillment-card__footer">
            <div><strong>${formatMoney(Number(order.total || 0))}</strong><div class="admin-muted">${escapeHtml(order.delivery || "Delivery")}</div></div>
            <div class="admin-actions">
              ${status === "to_prepare" ? `<button class="admin-secondary-button" data-quick-status="preparing" data-order-id="${escapeHtml(order.id)}">Start preparing</button>` : ""}
              ${status === "preparing" ? `<button class="admin-secondary-button" data-quick-status="ready" data-order-id="${escapeHtml(order.id)}">Mark ready</button>` : ""}
              <button class="admin-primary-button" data-process-order="${escapeHtml(order.id)}">Process order</button>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

function fulfillmentItemHtml(item: any) {
  const variant = item.variant || {};
  const sku = item.sku || variant.sku || "";
  const size = variant.size || item.size || "";
  const color = variant.color || item.color || "";

  return `
    <div class="fulfillment-card__item">
      ${item.image ? `<img src="${escapeHtml(item.image)}" alt="" />` : ""}
      <div>
        <strong>${escapeHtml(item.title || item.name || "Product")}</strong>
        <span>${[
          sku ? `SKU ${sku}` : "",
          size ? `Size ${size}` : "",
          color ? color : "",
          `Qty ${Number(item.quantity || 1)}`,
        ].filter(Boolean).map(escapeHtml).join(" · ")}</span>
      </div>
    </div>
  `;
}

document.getElementById("refreshFulfillment")?.addEventListener("click", () => {
  void loadFulfillment();
});

document.getElementById("fulfillmentList")?.addEventListener("click", async (event) => {
  const target = event.target as HTMLElement;

  const processButton = target.closest<HTMLElement>("[data-process-order]");
  if (processButton?.dataset.processOrder) {
    await openOrder(processButton.dataset.processOrder);
    return;
  }

  const statusButton = target.closest<HTMLButtonElement>("[data-quick-status]");
  if (statusButton) {
    const orderId = statusButton.dataset.orderId;
    const status = statusButton.dataset.quickStatus;
    if (!orderId || !status) return;

    statusButton.disabled = true;
    try {
      await setFulfillmentStatus(orderId, status);
      await loadFulfillment();
      await loadDashboard();
    } catch (error) {
      alert(errorMessage(error));
    } finally {
      statusButton.disabled = false;
    }
  }
});

async function setFulfillmentStatus(orderId: string, status: string) {
  return adminApi(`/orders/${encodeURIComponent(orderId)}/fulfillment`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}

/* =========================================================
   ORDER / FULFILLMENT DRAWER
   ========================================================= */

async function ensureQrCodes(force = false) {
  if (!force && currentQrCodes.length) return currentQrCodes;
  const data = await adminApi("/qr-codes");
  currentQrCodes = data.qrCodes || [];
  return currentQrCodes;
}

async function openOrder(orderId: string) {
  const [data, qrCodes] = await Promise.all([
    adminApi(`/orders/${encodeURIComponent(orderId)}`),
    ensureQrCodes(true).catch(() => []),
  ]);

  const order = data.order;
  const assignedQrs = (qrCodes || []).filter((qr: any) => qr.orderId === order.id);
  const status = String(order.fulfillmentStatus || (order.paymentStatus === "paid" ? "to_prepare" : "not_paid"));
  const checklist = order.warehouse?.checklist || {};
  const receipt = order.receipt || {};
  const shipping = order.shipping || {};

  const receiptReady = Boolean(receipt.uploaded && receipt.storagePath);
  const packedReady = Boolean(checklist.packed);
  const shippingReference =
    String(shipping.trackingNumber || shipping.parcelId || "").trim();
  const shippingReady =
    Boolean(shippingReference) &&
    shippingReference !== "0" &&
    shippingReference !== "—";
  const customerAlreadyNotified = Boolean(order.emails?.shippedOrderSentAt);

  const canShipAndEmail =
    order.paymentStatus === "paid" &&
    receiptReady &&
    packedReady &&
    shippingReady &&
    !customerAlreadyNotified;

  setText("drawerOrderId", order.orderNumber || order.id);

  const content = document.getElementById("adminOrderDrawerContent");
  if (!content) return;

  content.innerHTML = `
    <div class="admin-detail-group">
      <div class="admin-actions" style="justify-content:space-between">
        <div><h3 style="margin:0 0 6px">Workflow</h3><span class="workflow-pill workflow-pill--${escapeHtml(status)}">${escapeHtml(formatStatus(status))}</span></div>
        <strong>${formatMoney(Number(order.total || 0))}</strong>
      </div>
      <div class="drawer-status-actions">
        ${order.paymentStatus === "paid" ? `
          ${status === "to_prepare" ? `<button class="admin-secondary-button" data-drawer-status="preparing">Start preparing</button>` : ""}
          ${status === "preparing" ? `<button class="admin-secondary-button" data-drawer-status="ready">Mark ready</button>` : ""}
          ${status === "ready" ? `<span class="admin-muted">Ready to ship. Use “Ship order & notify customer” below.</span>` : ""}
          ${status === "shipped" ? `<span class="admin-muted">Shipped. Waiting for BOX NOW delivery confirmation.</span>` : ""}
          ${status === "completed" ? `<span class="admin-muted">Completed automatically from BOX NOW delivery confirmation.</span>` : ""}
        ` : `<span class="admin-muted">Fulfillment becomes available after payment.</span>`}
      </div>
    </div>

    <div class="admin-detail-group">
      <h3>Customer</h3>
      <p><strong>${escapeHtml(customerName(order.customer))}</strong></p>
      <p>${escapeHtml(order.customer?.email || "")}</p>
      <p>${escapeHtml(order.customer?.phone || "")}</p>
    </div>

    <div class="admin-detail-group">
      <h3>Payment</h3>
      <p>Status: <strong>${escapeHtml(order.paymentStatus || order.status || "")}</strong></p>
      <p>Viva order: ${escapeHtml(order.payment?.vivaOrderCode || "—")}</p>
      <p>Transaction: ${escapeHtml(order.payment?.transactionId || order.payment?.vivaTransactionId || "—")}</p>
    </div>

    <div class="admin-detail-group">
      <h3>Delivery</h3>
      <p><strong>${escapeHtml(order.delivery || "—")}</strong></p>
      <pre>${escapeHtml(JSON.stringify(order.locker || order.shippingAddress || {}, null, 2))}</pre>
    </div>

    ${order.giftOptions?.tier && order.giftOptions.tier !== "none" ? `
    <div class="admin-detail-group">
      <h3>Gift fulfillment</h3>
      <p><strong>${escapeHtml(
        order.giftOptions.tier === "premium"
          ? "Premium gift"
          : "Gift-ready"
      )}</strong>${Number(order.giftFee || 0) > 0 ? ` · ${formatMoney(Number(order.giftFee || 0))}` : " · Free"}</p>
      <p>Hide prices in parcel: <strong>Yes</strong></p>
      <p>Include gift / returns receipt card: <strong>Yes</strong></p>
      ${order.giftOptions.tier === "premium" ? `<p>Premium gift box: <strong>Yes</strong></p>` : ""}
      ${order.giftOptions.personalNote ? `<p>Personal note:</p><pre>${escapeHtml(order.giftOptions.personalNote)}</pre>` : ""}
    </div>
    ` : ""}

    <div class="admin-detail-group">
      <h3>Items to prepare</h3>
      <div class="drawer-process-summary">
        ${(order.items || []).map((item: any) => drawerItemHtml(item)).join("") || `<span class="admin-muted">No items.</span>`}
      </div>
    </div>

    ${productionRequirementsHtml(order)}
    <div class="admin-detail-group">
      <h3>QR / DTF production artwork</h3>
      ${(Array.isArray(order.qrFiles) ? order.qrFiles : [])
        .filter((url: unknown) => typeof url === "string" && /^https:\/\//.test(url))
        .map((url: string, index: number) =>
          `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="admin-secondary-button admin-button-link">Download production artwork ${index + 1}</a>`
        ).join(" ") || '<p class="admin-muted">Artwork will be available here after the paid-order production email is prepared.</p>'}
    </div>

    <div class="admin-detail-group">
      <h3>Assigned QR codes</h3>
      ${assignedQrs.length ? assignedQrs.map((qr: any) => `
        <div class="drawer-qr">
          <strong>${escapeHtml(qr.shortId || qr.id)}</strong><br />
          ${escapeHtml(qr.productTitle || qr.productId || "")}
          ${qr.targetUrl ? `<br /><span>${escapeHtml(qr.targetUrl)}</span>` : ""}
        </div>
      `).join("") : `<p class="admin-muted">No assigned QR returned by the admin QR endpoint yet. The payment service can still assign / generate QR stock during successful payment.</p>`}
    </div>

    <div class="admin-detail-group">
      <h3>Warehouse checklist</h3>
      <div class="warehouse-checklist">
        ${checklistInput("checkProductPicked", "Product picked", checklist.productPicked)}
        ${checklistInput("checkSizeVerified", "Size / variant verified", checklist.sizeVerified)}
        ${checklistInput("checkQrAttached", "Correct QR attached", checklist.qrAttached)}
        ${checklistInput("checkQrTested", "QR tested", checklist.qrTested)}
        ${checklistInput("checkPacked", "Packed", checklist.packed)}
      </div>
      <div class="admin-actions" style="margin-top:12px"><button id="saveChecklistButton" class="admin-secondary-button" type="button">Save checklist</button></div>
      <p id="checklistStatus" class="admin-inline-status"></p>
    </div>

    <div class="admin-detail-group">
      <h3>Receipt / timologio</h3>
      <div class="admin-form-grid">
        <label class="admin-field"><span>Receipt number</span><input id="receiptNumber" type="text" value="${escapeHtml(receipt.number || "")}" /></label>
        <label class="admin-field"><span>myDATA MARK</span><input id="receiptMark" type="text" value="${escapeHtml(receipt.mark || "")}" /></label>
      </div>
      <label class="admin-field"><span>Receipt PDF</span><input id="receiptPdf" type="file" accept="application/pdf,.pdf" /></label>
      <div class="receipt-file-name">${receipt.uploaded ? `Uploaded: ${escapeHtml(receipt.fileName || "receipt.pdf")}` : "No receipt PDF uploaded yet."}</div>
      <div class="admin-actions" style="margin-top:12px">
        <button id="saveReceiptButton" class="admin-secondary-button" type="button">Save receipt details</button>
        <button id="uploadReceiptButton" class="admin-primary-button" type="button">Upload PDF & save</button>
      </div>
      <p id="receiptStatus" class="admin-inline-status"></p>
    </div>

    <div class="admin-detail-group">
      <h3>BOX NOW / shipping</h3>
      <label class="admin-field">
        <span>Parcel ID</span>
        <input
          id="shippingParcelId"
          type="text"
          inputmode="numeric"
          autocomplete="off"
          maxlength="10"
          placeholder="e.g. 6548139925"
          value="${escapeHtml(
            shipping.parcelId ||
            shipping.boxnow?.parcelIds?.[0] ||
            ""
          )}"
        />
      </label>
      <p class="admin-muted" style="margin:8px 0 12px">
        Enter only the 10-digit BOX NOW Parcel ID from the voucher.
        Tracking number and tracking link are generated automatically.
      </p>
      ${shipping.parcelId
        ? `<p class="admin-muted">Tracking: <a href="https://boxnow.gr/?track=${encodeURIComponent(String(shipping.parcelId))}" target="_blank" rel="noopener noreferrer">https://boxnow.gr/?track=${escapeHtml(String(shipping.parcelId))}</a></p>`
        : ""}
      <div class="admin-actions">
        <button id="saveShippingButton" class="admin-secondary-button" type="button">Save parcel ID</button>
        <button id="checkBoxNowButton" class="admin-secondary-button" type="button">Check BOX NOW status</button>
      </div>
      <p id="shippingStatus" class="admin-inline-status"></p>
    </div>

    <div class="admin-detail-group">
      <h3>Dispatch</h3>
      <p class="admin-muted">
        This is the only action that should set the order to Shipped. It sends the customer email and attaches the stored receipt PDF.
      </p>

      <div class="warehouse-checklist" style="margin:12px 0">
        <label><input type="checkbox" disabled ${packedReady ? "checked" : ""} /> <span>Order packed</span></label>
        <label><input type="checkbox" disabled ${receiptReady ? "checked" : ""} /> <span>Receipt PDF uploaded</span></label>
        <label><input type="checkbox" disabled ${shippingReady ? "checked" : ""} /> <span>BOX NOW parcel / tracking saved</span></label>
      </div>

      ${
        customerAlreadyNotified
          ? `<p class="admin-inline-status is-success">Customer shipping email already sent ${order.emails?.shippedOrderSentAt ? `on ${escapeHtml(formatDate(order.emails.shippedOrderSentAt))}` : ""}.</p>`
          : ""
      }

      <button
        id="shipAndEmailButton"
        class="admin-primary-button"
        type="button"
        ${canShipAndEmail ? "" : "disabled"}
      >
        ${customerAlreadyNotified ? "Customer already notified" : "Mark shipped & send customer email"}
      </button>

      ${
        !customerAlreadyNotified && !canShipAndEmail
          ? `<p class="admin-muted" style="margin-top:8px">Complete the three requirements above before dispatch.</p>`
          : ""
      }

      <p id="shipStatus" class="admin-inline-status"></p>
    </div>
  `;

  bindOrderDrawerActions(order);

  document.getElementById("adminDrawerOverlay")?.classList.remove("hidden");
  document.getElementById("adminOrderDrawer")?.classList.remove("hidden");
}

function drawerItemHtml(item: any) {
  const variant = item.variant || {};
  const sku = item.sku || variant.sku || "";
  const size = variant.size || item.size || "";
  const color = variant.color || item.color || "";

  return `
    <div class="drawer-item">
      ${item.image ? `<img src="${escapeHtml(item.image)}" alt="" />` : `<div></div>`}
      <div>
        <strong>${escapeHtml(item.title || item.name || "Product")}</strong>
        <div class="drawer-item__meta">${[
          sku ? `SKU: ${sku}` : "",
          size ? `Size: ${size}` : "",
          color ? `Color: ${color}` : "",
          `Quantity: ${Number(item.quantity || 1)}`,
        ].filter(Boolean).map(escapeHtml).join(" · ")}</div>
        ${item.qrDestination ? `<div class="drawer-item__meta">Destination: ${escapeHtml(item.qrDestination)}</div>` : ""}
      </div>
    </div>
  `;
}

function checklistInput(id: string, label: string, checked: boolean) {
  return `<label><input id="${id}" type="checkbox" ${checked ? "checked" : ""} /> <span>${escapeHtml(label)}</span></label>`;
}

function bindOrderDrawerActions(order: any) {
  document.querySelectorAll<HTMLButtonElement>("[data-drawer-status]").forEach((button) => {
    button.addEventListener("click", async () => {
      const status = button.dataset.drawerStatus;
      if (!status) return;

      button.disabled = true;
      try {
        await setFulfillmentStatus(order.id, status);
        await Promise.all([loadFulfillment(), loadDashboard()]);
        await openOrder(order.id);
      } catch (error) {
        alert(errorMessage(error));
      } finally {
        button.disabled = false;
      }
    });
  });

  document.getElementById("saveChecklistButton")?.addEventListener("click", async () => {
    const statusEl = document.getElementById("checklistStatus");
    setInlineStatus(statusEl, "Saving...");

    try {
      await adminApi(`/orders/${encodeURIComponent(order.id)}/checklist`, {
        method: "PATCH",
        body: JSON.stringify({
          productPicked: checked("checkProductPicked"),
          sizeVerified: checked("checkSizeVerified"),
          qrAttached: checked("checkQrAttached"),
          qrTested: checked("checkQrTested"),
          packed: checked("checkPacked"),
        }),
      });
      setInlineStatus(statusEl, "Checklist saved.", "success");
      await openOrder(order.id);
    } catch (error) {
      setInlineStatus(statusEl, errorMessage(error), "error");
    }
  });

  document.getElementById("saveReceiptButton")?.addEventListener("click", async () => {
    await saveReceiptMetadata(order.id);
  });

  document.getElementById("uploadReceiptButton")?.addEventListener("click", async () => {
    const statusEl = document.getElementById("receiptStatus");
    const fileInput = document.getElementById("receiptPdf") as HTMLInputElement | null;
    const file = fileInput?.files?.[0];

    if (!file) {
      setInlineStatus(statusEl, "Choose a PDF first.", "error");
      return;
    }

    if (file.type && file.type !== "application/pdf") {
      setInlineStatus(statusEl, "Receipt must be a PDF.", "error");
      return;
    }

    setInlineStatus(statusEl, "Uploading receipt PDF...");

    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("number", inputValue("receiptNumber"));
      formData.append("mark", inputValue("receiptMark"));

      await adminApi(`/orders/${encodeURIComponent(order.id)}/receipt-file`, {
        method: "POST",
        body: formData,
      });

      setInlineStatus(statusEl, "Receipt PDF uploaded.", "success");
      await openOrder(order.id);
    } catch (error) {
      setInlineStatus(statusEl, errorMessage(error), "error");
    }
  });

  document.getElementById("saveShippingButton")?.addEventListener("click", async () => {
    const statusEl = document.getElementById("shippingStatus");
    const parcelId = inputValue("shippingParcelId").replace(/\s+/g, "");

    if (!/^\d{10}$/.test(parcelId)) {
      setInlineStatus(
        statusEl,
        "Parcel ID must be exactly 10 digits.",
        "error"
      );
      return;
    }

    setInlineStatus(statusEl, "Saving BOX NOW parcel ID...");

    try {
      await adminApi(`/orders/${encodeURIComponent(order.id)}/shipping`, {
        method: "PATCH",
        body: JSON.stringify({
          parcelId,
        }),
      });

      setInlineStatus(
        statusEl,
        "Parcel ID saved. Tracking link generated automatically.",
        "success"
      );
      await openOrder(order.id);
    } catch (error) {
      setInlineStatus(statusEl, errorMessage(error), "error");
    }
  });

  document.getElementById("checkBoxNowButton")?.addEventListener("click", async () => {
    const statusEl = document.getElementById("shippingStatus");
    setInlineStatus(statusEl, "Checking this order with BOX NOW...");
    try {
      const result = await adminApi(`/orders/${encodeURIComponent(order.id)}/boxnow/check`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      if (result.skipped) {
        setInlineStatus(statusEl, `BOX NOW check skipped: ${result.reason || "not eligible"}.`, "error");
      } else if (result.error) {
        setInlineStatus(statusEl, `BOX NOW status could not be verified: ${result.error}`, "error");
      } else {
        setInlineStatus(statusEl, "BOX NOW check completed.", "success");
        await openOrder(order.id);
      }
    } catch (error) {
      setInlineStatus(statusEl, errorMessage(error), "error");
    }
  });

  document.getElementById("shipAndEmailButton")?.addEventListener("click", async () => {
    const statusEl = document.getElementById("shipStatus");

    if (!window.confirm("Send the shipping email now? The saved receipt PDF will be attached and the order will be marked as shipped.")) {
      return;
    }

    setInlineStatus(statusEl, "Shipping order and sending email...");

    try {
      await adminApi(`/orders/${encodeURIComponent(order.id)}/ship`, {
        method: "POST",
        body: JSON.stringify({}),
      });

      setInlineStatus(statusEl, "Order shipped and customer notified.", "success");
      await Promise.all([loadFulfillment(), loadDashboard(), loadOrders()]);
      await openOrder(order.id);
    } catch (error) {
      setInlineStatus(statusEl, errorMessage(error), "error");
    }
  });
}

async function saveReceiptMetadata(orderId: string) {
  const statusEl = document.getElementById("receiptStatus");
  setInlineStatus(statusEl, "Saving receipt details...");

  try {
    await adminApi(`/orders/${encodeURIComponent(orderId)}/receipt`, {
      method: "PATCH",
      body: JSON.stringify({
        number: inputValue("receiptNumber"),
        mark: inputValue("receiptMark"),
      }),
    });

    setInlineStatus(statusEl, "Receipt details saved.", "success");
  } catch (error) {
    setInlineStatus(statusEl, errorMessage(error), "error");
  }
}

function closeDrawer() {
  document.getElementById("adminDrawerOverlay")?.classList.add("hidden");
  document.getElementById("adminOrderDrawer")?.classList.add("hidden");
}

document.getElementById("closeAdminDrawer")?.addEventListener("click", closeDrawer);
document.getElementById("adminDrawerOverlay")?.addEventListener("click", closeDrawer);


/* =========================================================
   RETURNS
   ========================================================= */

async function loadReturns() {
  const data = await adminApi("/returns");
  currentReturns = data.returns || [];
  renderReturns();
}

function returnStatusLabel(status: unknown) {
  return String(status || "requested")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function renderReturns() {
  const target = document.getElementById("adminReturnsList");
  if (!target) return;

  if (!currentReturns.length) {
    target.innerHTML = `<div class="admin-section"><p class="admin-muted">No return requests yet.</p></div>`;
    return;
  }

  target.innerHTML = currentReturns
    .map((request: any) => {
      const status = String(request.status || "requested");
      const canReview = ["requested", "provider_failed"].includes(status);
      const canReceive = ["approved", "label_ready", "dropped_off", "in_transit", "provider_issue"].includes(status);
      const canRefund = status === "refund_pending";
      const canLabel = Boolean(request.boxnow?.parcelId) && !["rejected", "cancelled"].includes(status);

      const items = Array.isArray(request.items)
        ? request.items
            .map(
              (item: any) => `
                <div class="admin-list__item">
                  <strong>${escapeHtml(item.title || "Product")}</strong>
                  <span>
                    Qty ${Number(item.quantity || 0)}
                    ${item.variant?.size ? ` · ${escapeHtml(item.variant.size)}` : ""}
                    · ${escapeHtml(item.reasonLabel || item.reason || "")}
                  </span>
                </div>
              `
            )
            .join("")
        : "";

      return `
        <article class="fulfillment-card">
          <div class="fulfillment-card__top">
            <div>
              <span class="admin-eyebrow">RETURN ${escapeHtml(request.returnNumber || request.id)}</span>
              <h3>Order ${escapeHtml(request.orderNumber || request.orderId || "")}</h3>
              <div class="admin-muted">
                ${escapeHtml(
                  [request.customer?.firstName, request.customer?.lastName]
                    .filter(Boolean)
                    .join(" ")
                )}
                · ${escapeHtml(request.customer?.email || "")}
              </div>
            </div>
            <span class="admin-badge admin-badge--${escapeHtml(status)}">
              ${escapeHtml(returnStatusLabel(status))}
            </span>
          </div>

          <div style="margin:16px 0;">
            ${items}
          </div>

          ${request.customerNote
            ? `<p class="admin-muted"><strong>Customer note:</strong> ${escapeHtml(request.customerNote)}</p>`
            : ""}

          ${
            Array.isArray(request.evidence) && request.evidence.length
              ? `
                <div style="display:flex;gap:10px;flex-wrap:wrap;margin:12px 0;">
                  ${request.evidence
                    .map(
                      (item: any, index: number) => `
                        <a
                          href="${escapeHtml(item.url || "")}"
                          target="_blank"
                          rel="noopener noreferrer"
                          style="display:block;"
                        >
                          <img
                            src="${escapeHtml(item.url || "")}"
                            alt="Return evidence ${index + 1}"
                            style="width:110px;height:110px;object-fit:cover;border:1px solid #ddd;border-radius:8px;"
                          />
                        </a>
                      `
                    )
                    .join("")}
                </div>
              `
              : ""
          }

          ${
            request.returnShipping
              ? `
                <p class="admin-muted">
                  <strong>Return shipping:</strong>
                  ${request.returnShipping.customerPays
                    ? `Customer-paid €${Number(request.returnShipping.fee || 0).toFixed(2)} via Viva · ${escapeHtml(request.payment?.status || "pending")}`
                    : "Free — merchant/product issue"}
                </p>
              `
              : ""
          }

          ${request.providerError?.message
            ? `<p class="admin-status" style="color:#9b1c1c;">BOX NOW: ${escapeHtml(request.providerError.message)}</p>`
            : ""}

          <div class="fulfillment-card__footer">
            <div>
              <strong>${formatMoney(Number(request.refundEstimate || 0))}</strong>
              <div class="admin-muted">Estimated item refund</div>
            </div>
            <div class="admin-actions">
              ${canLabel
                ? `<button class="admin-secondary-button" data-return-label="${escapeHtml(request.id)}">Voucher PDF</button>`
                : ""}
              ${canReview
                ? `<button class="admin-secondary-button" data-return-reject="${escapeHtml(request.id)}">Reject</button>
                   <button class="admin-primary-button" data-return-approve="${escapeHtml(request.id)}">Approve + BOX NOW</button>`
                : ""}
              ${canReceive
                ? `<button class="admin-secondary-button" data-return-received="${escapeHtml(request.id)}">Mark received</button>`
                : ""}
              ${canRefund
                ? `<button class="admin-primary-button" data-return-refunded="${escapeHtml(request.id)}">Record refund</button>`
                : ""}
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

async function returnAction(
  returnId: string,
  action: "approve" | "reject" | "received" | "refunded"
) {
  let body: Record<string, unknown> | undefined;

  if (action === "reject") {
    const note = window.prompt(
      "Reason shown to the customer:",
      "This return request could not be approved."
    );
    if (note === null) return;
    body = { note };
  }

  if (action === "refunded") {
    const request = currentReturns.find((item) => item.id === returnId);
    const amountInput = window.prompt(
      "Refund amount:",
      String(request?.refundEstimate ?? "")
    );
    if (amountInput === null) return;

    const amount = Number(amountInput);
    if (!Number.isFinite(amount) || amount < 0) {
      window.alert("Enter a valid refund amount.");
      return;
    }

    const reference = window.prompt(
      "Refund/payment reference (optional):",
      ""
    );

    body = {
      amount,
      reference: reference || "",
    };
  }

  await adminApi(
    `/returns/${encodeURIComponent(returnId)}/${action}`,
    {
      method: "POST",
      ...(body ? { body: JSON.stringify(body) } : {}),
    }
  );

  await loadReturns();
}

document.getElementById("refreshReturns")?.addEventListener("click", () => {
  void loadReturns();
});

document.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;

  const approve = target.closest<HTMLElement>("[data-return-approve]");
  if (approve?.dataset.returnApprove) {
    void returnAction(approve.dataset.returnApprove, "approve").catch((error) => {
      window.alert(error instanceof Error ? error.message : "Return approval failed.");
    });
    return;
  }

  const reject = target.closest<HTMLElement>("[data-return-reject]");
  if (reject?.dataset.returnReject) {
    void returnAction(reject.dataset.returnReject, "reject").catch((error) => {
      window.alert(error instanceof Error ? error.message : "Return rejection failed.");
    });
    return;
  }

  const received = target.closest<HTMLElement>("[data-return-received]");
  if (received?.dataset.returnReceived) {
    void returnAction(received.dataset.returnReceived, "received").catch((error) => {
      window.alert(error instanceof Error ? error.message : "Could not update return.");
    });
    return;
  }

  const refunded = target.closest<HTMLElement>("[data-return-refunded]");
  if (refunded?.dataset.returnRefunded) {
    void returnAction(refunded.dataset.returnRefunded, "refunded").catch((error) => {
      window.alert(error instanceof Error ? error.message : "Could not record refund.");
    });
    return;
  }

  const label = target.closest<HTMLElement>("[data-return-label]");
  if (label?.dataset.returnLabel) {
    void downloadAdminReturnLabel(label.dataset.returnLabel);
  }
});

async function downloadAdminReturnLabel(returnId: string) {
  const user = firebaseAuth.currentUser;
  if (!user) throw new Error("Administrator not signed in");

  const token = await user.getIdToken();
  const response = await fetch(
    `/api/admin/returns/${encodeURIComponent(returnId)}/label`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );

  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.message || "Return voucher is not available.");
  }

  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `SKANARE-return-${returnId}.pdf`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/* =========================================================
   CONTACT MESSAGES
   ========================================================= */

async function loadContactMessages() {
  const data = await adminApi("/contact-messages");
  currentContactMessages = data.messages || [];

  const badge = document.getElementById("messagesBadge");
  const unread = Number(data.unread || 0);

  if (badge) {
    badge.textContent = String(unread);
    badge.hidden = unread === 0;
  }

  renderContactMessages();
}

function renderContactMessages() {
  const target = document.getElementById("adminMessagesList");
  if (!target) return;

  if (!currentContactMessages.length) {
    target.innerHTML =
      `<div class="admin-section"><p class="admin-muted">No contact messages yet.</p></div>`;
    return;
  }

  target.innerHTML = currentContactMessages
    .map((message: any) => {
      const status = String(message.status || "new");
      const replies = Array.isArray(message.replies) ? message.replies : [];

      return `
        <article class="admin-message-card ${status === "new" ? "is-unread" : ""}" data-contact-message="${escapeHtml(message.id)}">
          <div class="admin-message-card__top">
            <div>
              <span class="admin-eyebrow">${status === "new" ? "NEW MESSAGE" : "CONTACT"}</span>
              <h3>${escapeHtml(message.name || "Customer")}</h3>
              <a href="mailto:${escapeHtml(message.email || "")}">${escapeHtml(message.email || "")}</a>
            </div>
            <div class="admin-message-card__meta">
              <span class="admin-badge admin-badge--${escapeHtml(status)}">${escapeHtml(status)}</span>
              <span>${formatDate(message.createdAt)}</span>
            </div>
          </div>

          <div class="admin-message-card__body">${escapeHtml(message.message || "")}</div>

          ${replies.length ? `
            <div class="admin-message-thread">
              ${replies.map((reply: any) => `
                <div class="admin-message-reply">
                  <strong>Admin reply · ${formatDate(reply.sentAt)}</strong>
                  <p>${escapeHtml(reply.message || "")}</p>
                </div>
              `).join("")}
            </div>
          ` : ""}

          <div class="admin-message-reply-box">
            <textarea
              rows="4"
              maxlength="5000"
              placeholder="Write a reply..."
              data-contact-reply-text="${escapeHtml(message.id)}"
            ></textarea>
            <div class="admin-actions">
              ${status === "new" ? `<button class="admin-secondary-button" data-contact-read="${escapeHtml(message.id)}">Mark as read</button>` : ""}
              <button class="admin-primary-button" data-contact-reply="${escapeHtml(message.id)}">Send reply</button>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

document.getElementById("refreshMessages")?.addEventListener("click", () => {
  void loadContactMessages();
});

document.getElementById("adminMessagesList")?.addEventListener("click", async (event) => {
  const target = event.target as HTMLElement;

  const readButton =
    target.closest<HTMLButtonElement>("[data-contact-read]");

  if (readButton?.dataset.contactRead) {
    readButton.disabled = true;
    try {
      await adminApi(
        `/contact-messages/${encodeURIComponent(readButton.dataset.contactRead)}/read`,
        { method: "PATCH" }
      );
      await loadContactMessages();
    } catch (error) {
      window.alert(errorMessage(error));
      readButton.disabled = false;
    }
    return;
  }

  const replyButton =
    target.closest<HTMLButtonElement>("[data-contact-reply]");

  if (replyButton?.dataset.contactReply) {
    const id = replyButton.dataset.contactReply;
    const textarea =
      document.querySelector<HTMLTextAreaElement>(
        `[data-contact-reply-text="${CSS.escape(id)}"]`
      );

    const message = textarea?.value.trim() || "";

    if (!message) {
      window.alert("Write a reply first.");
      return;
    }

    replyButton.disabled = true;
    replyButton.textContent = "Sending...";

    try {
      await adminApi(
        `/contact-messages/${encodeURIComponent(id)}/reply`,
        {
          method: "POST",
          body: JSON.stringify({ message }),
        }
      );
      await loadContactMessages();
    } catch (error) {
      window.alert(errorMessage(error));
      replyButton.disabled = false;
      replyButton.textContent = "Send reply";
    }
  }
});


/* =========================================================
   DISCOUNT CODES
   ========================================================= */

async function loadDiscountCodes() {
  const data = await adminApi("/discount-codes");
  renderDiscountCodes(data.codes || []);
}

function renderDiscountCodes(codes: any[]) {
  const body = document.getElementById("discountCodesBody");
  if (!body) return;

  if (!codes.length) {
    body.innerHTML = `<tr><td colspan="7">No manual discount codes yet.</td></tr>`;
    return;
  }

  body.innerHTML = codes
    .map((code) => {
      const active = code.status === "active";
      return `
        <tr>
          <td><strong>${escapeHtml(code.code || "")}</strong></td>
          <td>${Number(code.discountPercent || 0)}%</td>
          <td>${formatMoney(Number(code.minOrderAmount || 0))}</td>
          <td>${code.expiresAt ? formatDate(code.expiresAt) : "No expiry"}</td>
          <td>${Number(code.usedCount || 0)}</td>
          <td><span class="admin-badge admin-badge--${active ? "paid" : "failed"}">${active ? "Active" : "Inactive"}</span></td>
          <td>
            <button
              class="${active ? "admin-secondary-button" : "admin-primary-button"}"
              type="button"
              data-discount-status="${escapeHtml(code.code || "")}"
              data-active="${active ? "false" : "true"}"
            >${active ? "Deactivate" : "Activate"}</button>
          </td>
        </tr>
      `;
    })
    .join("");
}

document.getElementById("discountCodeForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();

  const form = event.currentTarget as HTMLFormElement;
  const data = new FormData(form);
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');

  const expiresValue = String(data.get("expiresAt") || "").trim();
  const expiresAt = expiresValue
    ? new Date(expiresValue).toISOString()
    : null;

  submit && (submit.disabled = true);

  try {
    await adminApi("/discount-codes", {
      method: "POST",
      body: JSON.stringify({
        code: String(data.get("code") || "").trim(),
        discountPercent: Number(data.get("discountPercent") || 0),
        minOrderAmount: Number(data.get("minOrderAmount") || 0),
        expiresAt,
      }),
    });

    form.reset();
    const percent = form.elements.namedItem("discountPercent") as HTMLInputElement | null;
    const minimum = form.elements.namedItem("minOrderAmount") as HTMLInputElement | null;
    if (percent) percent.value = "10";
    if (minimum) minimum.value = "0";
    await loadDiscountCodes();
  } catch (error) {
    window.alert(errorMessage(error));
  } finally {
    submit && (submit.disabled = false);
  }
});

document.getElementById("discountCodesBody")?.addEventListener("click", async (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-discount-status]");
  if (!button?.dataset.discountStatus) return;

  button.disabled = true;

  try {
    await adminApi(
      `/discount-codes/${encodeURIComponent(button.dataset.discountStatus)}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({
          active: button.dataset.active === "true",
        }),
      }
    );

    await loadDiscountCodes();
  } catch (error) {
    window.alert(errorMessage(error));
  } finally {
    button.disabled = false;
  }
});


/* =========================================================
   PRODUCTS
   ========================================================= */

async function loadProducts() {
  const [productData, qrData] = await Promise.all([
    adminApi("/products"),
    adminApi("/qr-codes").catch(() => ({ qrCodes: [] })),
  ]);

  currentProducts = productData.products || [];
  currentQrCodes = qrData.qrCodes || [];
  renderProducts();
}

function refreshProductDiscountPreview() {
 const type=inputValue("productDiscountType")==="amount"?"amount":"percent";
 const price=Number(inputValue("productPrice")||0);
 const value=Number(inputValue("productDiscountPercent")||0);
 const field=document.getElementById("productDiscountPercent") as HTMLInputElement|null;
 const label=document.getElementById("productDiscountValueLabel");
 if(field){field.max=type==="percent"?"90":String(Math.max(0,price));field.step="0.01";}
 if(label)label.textContent=type==="amount"?"Discount (€)":"Discount (%)";
 const reduced=type==="amount"?Math.max(0,price-value):price*(1-value/100);
 setText("productDiscountPreview",Number.isFinite(reduced)&&reduced>=0?"New price: "+formatMoney(Math.round(reduced*100)/100):"");
}
["productDiscountType","productDiscountPercent","productPrice"].forEach(id=>document.getElementById(id)?.addEventListener("input",refreshProductDiscountPreview));

function renderAdminProductPrice(product: any): string {
  const regular = Number(product?.price || 0);
  const amountMode=product?.discountType==="amount";
  const discount=amountMode?Number(product?.discountAmount||0):Math.min(90,Math.max(0,Number(product?.discountPercent||0)));
  if (!discount) {
    return `<div class="admin-product__pricing"><strong>${formatMoney(regular)}</strong></div>`;
  }
  const sale=Math.max(0,Math.round((amountMode?regular-discount:regular*(1-discount/100))*100)/100);
  return `<div class="admin-product__pricing"><span class="admin-product__old-price">${formatMoney(regular)}</span><strong>${formatMoney(sale)}</strong><span class="admin-product__sale">-${amountMode?formatMoney(discount):discount+"%"}</span></div>`;
}

function adminMerchandisingLabel(value: unknown): string {
  const labels: Record<string, string> = {
    new: "New",
    featured: "Featured",
    best_seller: "Best seller",
    limited: "Limited",
  };
  return labels[String(value || "").toLowerCase()] || "";
}

function renderProducts() {
  const grid = document.getElementById("adminProductsGrid");
  if (!grid) return;

  if (!currentProducts.length) {
    grid.innerHTML = `<div class="admin-list-item"><strong>No products yet.</strong></div>`;
    return;
  }

  grid.innerHTML = currentProducts
    .map((product: any) => {
      const active = product.active !== false;

      return `
        <article class="admin-product ${active ? "" : "is-inactive"}">
          ${(product.colorOptions?.find((c: any) => c.name === product.defaultColor)?.images?.[0] || product.colorOptions?.[0]?.images?.[0] || product.image || product.images?.[0])
            ? `<img src="${escapeHtml(product.colorOptions?.find((c: any) => c.name === product.defaultColor)?.images?.[0] || product.colorOptions?.[0]?.images?.[0] || product.image || product.images?.[0])}" alt="${escapeHtml(product.title || "")}">`
            : ""}
          <div class="admin-product__body">
            <h3>
              ${escapeHtml(product.title || "")}
              <span class="admin-product__status ${active ? "" : "admin-product__status--inactive"}">
                ${active ? "Active" : "Archived"}
              </span>
            </h3>

            ${renderAdminProductPrice(product)}
            <div class="admin-muted">
              ${escapeHtml(product.id || "")} · ${escapeHtml(product.category || "General")}
              ${product.featured ? " · Homepage" : ""}
              ${adminMerchandisingLabel(product.merchandisingTag) ? ` · ${escapeHtml(adminMerchandisingLabel(product.merchandisingTag))}` : ""}
            </div>

            <div class="admin-product__actions">
                            <button class="admin-secondary-button" type="button" data-edit-product="${escapeHtml(product.id)}">Edit</button>
              ${
                active
                  ? `<button class="admin-danger-button" type="button" data-archive-product="${escapeHtml(product.id)}">Archive</button>`
                  : `<button class="admin-secondary-button" type="button" disabled>Archived</button>`
              }
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

/* =========================================================
   PRODUCT ADD / EDIT
   ========================================================= */

document.getElementById("addProductButton")?.addEventListener("click", () => {
  openProductModal();
});

document.querySelectorAll<HTMLElement>("[data-close-product-modal]").forEach((element) => {
  element.addEventListener("click", closeProductModal);
});

document.getElementById("addVariantRowButton")?.addEventListener("click", () => {
  addVariantRow();
});

document.getElementById("variantRows")?.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  target.closest<HTMLElement>("[data-remove-variant]")?.closest(".dynamic-row")?.remove();
});

function openProductModal(product: any = null) {
  resetProductForm();

  const editing = Boolean(product);

  setInputValue("productEditingId", product?.id || "");
  setInputValue("productId", product?.id || "");
  setInputValue("productSlug", product?.slug || "");
  setInputValue("productTitle", product?.title || "");
  setInputValue("productShortDescription", product?.shortDescription || "");
  setInputValue("productDescription", product?.description || "");

  setInputValue(
    "productTitleEl",
    product?.translations?.el?.title || ""
  );
  setInputValue(
    "productShortDescriptionEl",
    product?.translations?.el?.shortDescription || ""
  );
  setInputValue(
    "productDescriptionEl",
    product?.translations?.el?.description || ""
  );

  populateProductCategories(product?.category || "");

  setInputValue("productPrice", product?.price ?? "");
  setInputValue("productCurrency", product?.currency || "EUR");
  setInputValue("productDisplayOrder", product?.displayOrder ?? "");
  setInputValue("productDiscountType", product?.discountType === "amount" ? "amount" : "percent");
  setInputValue("productDiscountPercent", product?.discountType === "amount" ? (product?.discountAmount ?? 0) : (product?.discountPercent ?? 0));
  refreshProductDiscountPreview();
  setInputValue("productMerchandisingTag", product?.merchandisingTag || "none");
  setChecked("productFeatured", Boolean(product?.featured));
  setChecked("productActive", product?.active !== false);
  setChecked("productCustomQr", product?.customQr !== false);

  setInputValue("qrTextPrint", product?.qrConfig?.textPrint ?? "");
  setInputValue("qrTextPosition", product?.qrConfig?.textPosition || "bottom");
  setInputValue("qrColor", product?.qrConfig?.qrColor || product?.qrConfig?.color || "#000000");
  setInputValue("qrTextColor", product?.qrConfig?.textColor || product?.qrConfig?.qrColor || "#000000");
  setInputValue("qrPrintSize", product?.qrConfig?.size || 3540);

  existingProductImages = Array.isArray(product?.images) ? [...product.images] : [];
  pendingProductImageFiles = [];
  colorDrafts = [];
  nextColorUid = 0;
  defaultProductColor = String(product?.defaultColor || "");
  const declared = Array.isArray(product?.colorOptions) ? product.colorOptions : [];
  if (declared.length) {
    declared.forEach((color: any) => addColorDraft(String(color.name || ""), String(color.hex || ""), color.images || [], true, false));
  } else {
    // Existing single-color products: preserve their image set and existing SKUs.
    const existingVariants = Array.isArray(product?.variants) ? product.variants : [];
    const names = Array.from(new Set(existingVariants.map((v: any) => String(v.color || "").trim()).filter(Boolean))) as string[];
    const fallback = names.length ? names : product ? [inferLegacyColor(product.title || "")].filter(Boolean) : [];
    fallback.forEach((name, index) => addColorDraft(name, "", index === 0 ? existingProductImages : [], Boolean(product), false));
  }
  if (!product && !colorDrafts.length) addColorDraft(isTshirtCategory(inputValue("productCategory")) ? "White" : "Black", "", [], false, false);
  renderColorEditor();
  renderProductImagePreview();

  const variantRows = document.getElementById("variantRows");
  if (variantRows) variantRows.innerHTML = "";

  const variants = Array.isArray(product?.variants) ? product.variants : [];
  if (variants.length) {
    variants.forEach((variant: any) => addVariantRow(variant));
  } else {
    addDefaultVariantRowsForCategory(inputValue("productCategory"));
  }

  const idInput = document.getElementById("productId") as HTMLInputElement | null;
  if (idInput) idInput.disabled = editing;

  setText("productModalTitle", editing ? "Edit product" : "Add product");
  setText("saveProductButton", editing ? "Save changes" : "Create product");
  setInlineStatus(document.getElementById("productFormStatus"), "");

  productModal?.classList.remove("hidden");
  productModal?.setAttribute("aria-hidden", "false");
}

function closeProductModal() {
  productModal?.classList.add("hidden");
  productModal?.setAttribute("aria-hidden", "true");
  pendingProductImageFiles = [];
  clearColorPreviewUrls();
}

function resetProductForm() {
  productForm?.reset();

  setChecked("productFeatured", false);
  setChecked("productActive", true);
  setChecked("productCustomQr", true);
  setInputValue("productDiscountType", "percent");
  setInputValue("productDiscountPercent", 0);
  refreshProductDiscountPreview();
  setInputValue("productMerchandisingTag", "none");

  setInputValue("productCurrency", "EUR");
  setInputValue("productDisplayOrder", "");
  setInputValue("productTitleEl", "");
  setInputValue("productShortDescriptionEl", "");
  setInputValue("productDescriptionEl", "");

  setInputValue("qrTextPrint", "");
  setInputValue("qrTextPosition", "bottom");
  setInputValue("qrColor", "#000000");
  setInputValue("qrTextColor", "#000000");
  setInputValue("qrPrintSize", 3540);

  document.getElementById("variantRows")?.replaceChildren();

  existingProductImages = [];
  pendingProductImageFiles = [];
  colorDrafts = [];
  nextColorUid = 0;
  defaultProductColor = "";
  clearColorPreviewUrls();
  renderColorEditor();
  renderProductImagePreview();
}

function populateProductCategories(selectedCategory = "") {
  const select = document.getElementById("productCategory") as HTMLSelectElement | null;
  if (!select) return;

  const categories = Array.from(
    new Set(
      currentProducts
        .map((product) => String(product.category || "").trim())
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b));

  if (selectedCategory && !categories.includes(selectedCategory)) {
    categories.push(selectedCategory);
  }

  if (!categories.length) {
    categories.push("General");
  }

  select.innerHTML = categories
    .map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(formatCategoryLabel(category))}</option>`)
    .join("");

  const preferredDefault = categories.find((category) =>
    ["tshirt", "t-shirt", "t_shirt"].includes(category.toLowerCase())
  );

  select.value = selectedCategory && categories.includes(selectedCategory)
    ? selectedCategory
    : preferredDefault || categories[0];
}

function formatCategoryLabel(category: string) {
  return String(category || "")
    .replaceAll("-", " ")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function isTshirtCategory(category: string) {
  const value = String(category || "").trim().toLowerCase();
  return ["tshirt", "t-shirt", "t_shirt", "shirt"].includes(value);
}

function addDefaultVariantRowsForCategory(category: string) {
  const container = document.getElementById("variantRows");
  if (!container) return;
  container.innerHTML = "";
  if (isTshirtCategory(category)) {
    if (!colorDrafts.length) addColorDraft("White", "", [], false, false);
    colorDrafts.forEach(c => addDefaultSizesForColor(c.name));
  } else {
    const name = colorDrafts[0]?.name || "";
    addVariantRow({ size:"", color:name, stock:0 });
  }
}
function addDefaultSizesForColor(color: string) {
  const rows = Array.from(document.querySelectorAll<HTMLElement>("#variantRows .dynamic-row"));
  const tshirt = isTshirtCategory(inputValue("productCategory"));
  const sizes = tshirt ? ["S", "M", "L", "XL", "2XL"] : [""];
  sizes.forEach(size => {
    if (!rows.some(row => childInputValue(row, "[data-variant-color]").toLowerCase() === color.toLowerCase()
      && childInputValue(row, "[data-variant-size]") === size)) addVariantRow({color, size, stock:0});
  });
}

function normalizeSkuPart(value: string) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function generateVariantSku(productId: string, size: string, color: string) {
  const tokens = [
    ...normalizeSkuPart(productId).split("-"),
    ...normalizeSkuPart(color).split("-"),
    ...normalizeSkuPart(size).split("-"),
  ].filter(Boolean);

  const uniqueTokens: string[] = [];
  for (const token of tokens) {
    if (!uniqueTokens.includes(token)) uniqueTokens.push(token);
  }

  return uniqueTokens.join("-");
}

function updateAutoSkuForRow(row: HTMLElement) {
  if (row.dataset.autoSku !== "true") return;

  const skuInput = row.querySelector<HTMLInputElement>("[data-variant-sku]");
  const preview = row.querySelector<HTMLElement>("[data-variant-sku-preview]");
  if (!skuInput) return;

  const sku = generateVariantSku(
    inputValue("productId"),
    childInputValue(row, "[data-variant-size]"),
    childInputValue(row, "[data-variant-color]")
  );

  skuInput.value = sku;
  if (preview) preview.textContent = sku || "Generated after size / color is selected";
}

function updateAllAutoSkus() {
  document
    .querySelectorAll<HTMLElement>("#variantRows .dynamic-row")
    .forEach(updateAutoSkuForRow);
}

function addVariantRow(variant: any = {}) {
  const container = document.getElementById("variantRows");
  if (!container) return;
  const tshirt = isTshirtCategory(inputValue("productCategory"));
  const hasExistingSku = Boolean(String(variant.sku || "").trim());
  const size = String(variant.size || "");
  const color = String(variant.color || colorDrafts[0]?.name || "");
  const knownSizes = ["", "XS", "S", "M", "L", "XL", "2XL"];
  if (size && !knownSizes.includes(size)) knownSizes.push(size);
  const row = document.createElement("div");
  row.className = `dynamic-row dynamic-row--color ${tshirt ? "dynamic-row--tshirt" : ""}`.trim();
  row.dataset.autoSku = hasExistingSku ? "false" : "true";
  row.dataset.legacySku = hasExistingSku ? "true" : "false";
  const colors = [...colorDrafts.map(c => c.name)];
  if (color && !colors.some(c => c.toLowerCase() === color.toLowerCase())) colors.push(color);
  row.innerHTML = `
    <label class="admin-field"><span>Color</span>
      <select data-variant-color ${hasExistingSku ? "disabled" : ""}>
        ${colors.map(c => `<option value="${escapeHtml(c)}" ${c.toLowerCase() === color.toLowerCase() ? "selected" : ""}>${escapeHtml(c)}</option>`).join("")}
      </select>
    </label>
    <label class="admin-field"><span>Size</span>
      <select data-variant-size ${hasExistingSku ? "disabled" : ""}>
        ${knownSizes.map(value => `<option value="${escapeHtml(value)}" ${value === size ? "selected" : ""}>${escapeHtml(value || "One size")}</option>`).join("")}
      </select>
    </label>
${tshirt
      ? `<input data-variant-stock type="hidden" value="${Math.max(0, Number(variant.stock || 0))}" />`
      : `<label class="admin-field"><span>Stock</span><input data-variant-stock type="number" min="0" step="1" value="${Math.max(0, Number(variant.stock || 0))}" /></label>`}
    <div class="admin-variant-sku"><span>Internal SKU</span><span data-variant-sku-preview class="variant-sku-preview"></span></div>
    <input data-variant-sku type="hidden" value="${escapeHtml(variant.sku || "")}" />
    <button class="admin-danger-button" data-remove-variant type="button" ${hasExistingSku ? "disabled" : ""}>Remove</button>
  `;
  container.appendChild(row);
  row.querySelector("[data-variant-size]")?.addEventListener("change", () => updateAutoSkuForRow(row));
  row.querySelector("[data-variant-color]")?.addEventListener("change", () => updateAutoSkuForRow(row));
  updateAutoSkuForRow(row);
  const preview = row.querySelector<HTMLElement>("[data-variant-sku-preview]");
  if (preview && hasExistingSku) preview.textContent = `${variant.sku} · locked`;
}
function inferLegacyColor(title: string): string {
  return ["Black", "White", "Natural", "Blue", "Red", "Green", "Grey", "Gray"].find(c =>
    new RegExp(`\\b${c}\\b`, "i").test(title)) || "";
}

/* =========================================================
   COLOR GALLERIES — local UI state; uploads reuse /product-images.
   Existing variant SKUs are never regenerated.
   ========================================================= */
function clearColorPreviewUrls() {
  colorPreviewUrls.forEach(url => URL.revokeObjectURL(url));
  colorPreviewUrls.length = 0;
}
function addColorDraft(name: string, hex = "", images: string[] = [], existing = false, render = true): void {
  const clean = name.trim();
  if (!clean || colorDrafts.some(c => c.name.toLowerCase() === clean.toLowerCase())) return;
  if (!defaultProductColor) defaultProductColor = clean;
  colorDrafts.push({ uid: ++nextColorUid, name: clean,
    hex: /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : (KNOWN_COLOR_HEX[clean.toLowerCase()] || "#CCCCCC"),
    images: Array.isArray(images) ? [...images] : [], pending: [], existing });
  if (render) renderColorEditor();
}
function renderColorEditor() {
  const editor = document.getElementById("productColorEditor");
  if (!editor) return;
  clearColorPreviewUrls();
  const defaultSelect = document.getElementById("productDefaultColor") as HTMLSelectElement | null;
  if (defaultSelect) {
    if (!colorDrafts.some(c => c.name === defaultProductColor)) defaultProductColor = colorDrafts[0]?.name || "";
    defaultSelect.innerHTML = colorDrafts.map(c => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join("");
    defaultSelect.value = defaultProductColor;
  }
  editor.innerHTML = colorDrafts.map(c => `
    <section class="admin-color-card" data-color-uid="${c.uid}">
      <header class="admin-color-card__header">
        <div class="admin-color-card__title"><span class="admin-color-card__dot" style="background:${c.hex}"></span>
          <strong>${escapeHtml(c.name)}</strong>
          <label class="admin-color-card__hex">Swatch <input type="color" data-color-hex="${c.uid}" value="${c.hex}" /></label>
        </div>
        <button type="button" class="admin-danger-button" data-remove-color="${c.uid}" ${c.existing ? "disabled" : ""}>Remove color</button>
      </header>
      <div class="admin-color-card__dropzone" data-color-drop="${c.uid}" role="button" tabindex="0" aria-label="Upload ${escapeHtml(c.name)} photos">
        <input type="file" data-color-files="${c.uid}" accept="image/jpeg,image/png,image/webp" multiple hidden />
        <strong>Drop ${escapeHtml(c.name)} photos here</strong><small>or click to choose images</small>
      </div>
      <div class="product-image-preview admin-color-card__preview">${[
        ...c.images.map((url, i) => `<div class="product-image-preview__item"><img src="${escapeHtml(url)}" alt="${escapeHtml(c.name)} photo"/><button type="button" data-remove-color-image="${c.uid}:${i}" aria-label="Remove photo">×</button></div>`),
        ...c.pending.map((file, i) => {
          const url = URL.createObjectURL(file);
          colorPreviewUrls.push(url);
          return `<div class="product-image-preview__item"><img src="${escapeHtml(url)}" alt="${escapeHtml(file.name)}"/><button type="button" data-remove-color-pending="${c.uid}:${i}" aria-label="Remove pending photo">×</button></div>`;
        })
      ].join("")}</div>
    </section>`).join("") || `<p class="admin-muted">No colors yet. Add at least one color above.</p>`;
}
document.getElementById("productDefaultColor")?.addEventListener("change", () => {
  defaultProductColor = inputValue("productDefaultColor");
});
const colorEditor = document.getElementById("productColorEditor");
function colorByUid(uid: number) {return colorDrafts.find(c => c.uid === uid);}
colorEditor?.addEventListener("click", event => {
  const el = event.target as HTMLElement;
  const remove = el.closest<HTMLButtonElement>("[data-remove-color]");
  if (remove) {
    const draft = colorByUid(Number(remove.dataset.removeColor));
    if (!draft || draft.existing) return;
    colorDrafts = colorDrafts.filter(c => c.uid !== draft.uid);
    if (defaultProductColor === draft.name) defaultProductColor = colorDrafts[0]?.name || "";
    document.querySelectorAll<HTMLElement>("#variantRows .dynamic-row").forEach(row => {
      if (childInputValue(row, "[data-variant-color]").toLowerCase() === draft.name.toLowerCase()
          && row.dataset.legacySku !== "true") row.remove();
    });
    renderColorEditor(); return;
  }
  for (const selector of ["[data-remove-color-image]", "[data-remove-color-pending]"]) {
    const btn = el.closest<HTMLButtonElement>(selector);
    if (!btn) continue;
    const val = selector.includes("pending") ? btn.dataset.removeColorPending : btn.dataset.removeColorImage;
    const [uid,index] = String(val || "").split(":").map(Number);
    const draft = colorByUid(uid);
    if (draft && Number.isInteger(index)) {
      if (selector.includes("pending")) draft.pending.splice(index,1); else draft.images.splice(index,1);
      renderColorEditor();
    }
    return;
  }
  const zone = el.closest<HTMLElement>("[data-color-drop]");
  if (zone && !el.closest("input")) zone.querySelector<HTMLInputElement>("input[type=file]")?.click();
});
colorEditor?.addEventListener("change", event => {
  const input = event.target as HTMLInputElement;
  if (input.matches("[data-color-hex]")) {
    const draft = colorByUid(Number(input.dataset.colorHex));
    if (draft) {draft.hex = input.value;renderColorEditor();}
  }
  if (input.matches("[data-color-files]")) {
    const draft = colorByUid(Number(input.dataset.colorFiles));
    if (draft) addFilesToColor(draft, Array.from(input.files || []));
  }
});
colorEditor?.addEventListener("keydown", event => {
  const el = event.target as HTMLElement;
  if ((event.key === "Enter" || event.key === " ") && el.matches("[data-color-drop]")) {
    event.preventDefault();el.querySelector<HTMLInputElement>("input[type=file]")?.click();
  }
});
colorEditor?.addEventListener("dragover", event => {
  const zone = (event.target as HTMLElement).closest<HTMLElement>("[data-color-drop]");
  if (zone) {event.preventDefault();zone.classList.add("is-dragging");}
});
colorEditor?.addEventListener("dragleave", event => {
  const zone = (event.target as HTMLElement).closest<HTMLElement>("[data-color-drop]");
  zone?.classList.remove("is-dragging");
});
colorEditor?.addEventListener("drop", event => {
  const zone = (event.target as HTMLElement).closest<HTMLElement>("[data-color-drop]");
  if (!zone) return;
  event.preventDefault(); zone.classList.remove("is-dragging");
  const draft = colorByUid(Number(zone.dataset.colorDrop));
  if (draft) addFilesToColor(draft, Array.from(event.dataTransfer?.files || []));
});
function addFilesToColor(draft: ColorDraft, files: File[]) {
  const allowed = files.filter(isAllowedProductImage);
  if (allowed.length !== files.length) setInlineStatus(document.getElementById("colorEditorStatus"),"Only PNG/JPG/WEBP photos are supported.","error");
  draft.pending.push(...allowed);
  renderColorEditor();
}
document.getElementById("addColorOptionButton")?.addEventListener("click", () => {
  let name = inputValue("addColorSelect");
  if (name === "Custom") name = window.prompt("Color name (e.g. Navy)")?.trim() || "";
  if (!name) return;
  if (colorDrafts.some(c => c.name.toLowerCase() === name.toLowerCase())) {
    setInlineStatus(document.getElementById("colorEditorStatus"),"This color already exists.","error"); return;
  }
  addColorDraft(name);
  addDefaultSizesForColor(name);
  setInlineStatus(document.getElementById("colorEditorStatus"),`${name} added. Set stock and upload its photos.`,"success");
});

function isAllowedProductImage(file: File) {
  return ["image/png", "image/jpeg", "image/webp"].includes(file.type);
}

function addProductImageFiles(files: File[]) {
  const valid = files.filter(isAllowedProductImage);

  if (valid.length !== files.length) {
    setInlineStatus(
      document.getElementById("productFormStatus"),
      "Only PNG, JPG and WEBP images are allowed.",
      "error"
    );
  }

  pendingProductImageFiles.push(...valid);
  renderProductImagePreview();
}

function renderProductImagePreview() {
  const preview = document.getElementById("productImagePreview");
  if (!preview) return;

  const existingHtml = existingProductImages.map((url, index) => `
    <div class="product-image-preview__item">
      <img src="${escapeHtml(url)}" alt="Product image" />
      <button type="button" data-remove-existing-image="${index}" aria-label="Remove image">×</button>
    </div>
  `);

  const pendingHtml = pendingProductImageFiles.map((file, index) => {
    const localUrl = URL.createObjectURL(file);

    return `
      <div class="product-image-preview__item">
        <img src="${escapeHtml(localUrl)}" alt="${escapeHtml(file.name)}" />
        <button type="button" data-remove-pending-image="${index}" aria-label="Remove image">×</button>
      </div>
    `;
  });

  preview.innerHTML = [...existingHtml, ...pendingHtml].join("");
}

async function uploadPendingProductImages(files: File[] = pendingProductImageFiles): Promise<string[]> {
  if (!files.length) return [];

  const formData = new FormData();

  files.forEach((file) => {
    formData.append("images", file);
  });

  const response = await adminApi("/product-images", {
    method: "POST",
    body: formData,
  });

  return Array.isArray(response?.urls) ? response.urls : [];
}

const productImageDropzone = document.getElementById("productImageDropzone");
const productImageFiles = document.getElementById("productImageFiles") as HTMLInputElement | null;

productImageDropzone?.addEventListener("click", () => {
  productImageFiles?.click();
});

productImageDropzone?.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    productImageFiles?.click();
  }
});

productImageDropzone?.addEventListener("dragover", (event) => {
  event.preventDefault();
  productImageDropzone.classList.add("is-dragging");
});

productImageDropzone?.addEventListener("dragleave", () => {
  productImageDropzone.classList.remove("is-dragging");
});

productImageDropzone?.addEventListener("drop", (event) => {
  event.preventDefault();
  productImageDropzone.classList.remove("is-dragging");

  addProductImageFiles(Array.from(event.dataTransfer?.files || []));
});

productImageFiles?.addEventListener("change", () => {
  addProductImageFiles(Array.from(productImageFiles.files || []));
  productImageFiles.value = "";
});

document.getElementById("productImagePreview")?.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;

  const existingButton = target.closest<HTMLElement>("[data-remove-existing-image]");
  if (existingButton) {
    const index = Number(existingButton.dataset.removeExistingImage);
    if (Number.isInteger(index)) {
      existingProductImages.splice(index, 1);
      renderProductImagePreview();
    }
    return;
  }

  const pendingButton = target.closest<HTMLElement>("[data-remove-pending-image]");
  if (pendingButton) {
    const index = Number(pendingButton.dataset.removePendingImage);
    if (Number.isInteger(index)) {
      pendingProductImageFiles.splice(index, 1);
      renderProductImagePreview();
    }
  }
});

document.getElementById("productId")?.addEventListener("input", updateAllAutoSkus);

document.getElementById("productCategory")?.addEventListener("change", () => {
  const editing = Boolean(inputValue("productEditingId"));
  if (!editing) {
    if (isTshirtCategory(inputValue("productCategory")) && !colorDrafts.length) addColorDraft("White", "", [], false, false);
    renderColorEditor();
    addDefaultVariantRowsForCategory(inputValue("productCategory"));
  }
});

productForm?.addEventListener("submit", async (event) => {
  event.preventDefault();

  const statusEl = document.getElementById("productFormStatus");
  const editingId = inputValue("productEditingId");

  if (!inputValue("productId") || !inputValue("productSlug") || !inputValue("productTitle")) {
    setInlineStatus(statusEl, "Product ID, slug and title are required.", "error");
    return;
  }

  if (!ENABLE_MULTI_COLOR_SAVE && (colorDrafts.length > 1 || colorDrafts.some(c => c.pending.length))) {
    setInlineStatus(statusEl,
      "Color selection / galleries are ready in the UI, but saving them requires the next backend + inventory migration step. No product changes were sent.",
      "error");
    return;
  }
  const draftPayload = collectProductPayload();
  const keys = draftPayload.variants.map((v: any) => `${v.color.toLowerCase()}::${v.size.toLowerCase()}`);
  if (new Set(keys).size !== keys.length) {
    setInlineStatus(statusEl,"Duplicate color + size combination. Each option must be unique.","error");return;
  }
  if (draftPayload.variants.some((v: any) => v.color && !colorDrafts.some(c => c.name.toLowerCase() === v.color.toLowerCase()))) {
    setInlineStatus(statusEl,"Each variant must belong to an available color.","error");return;
  }
  setInlineStatus(
    statusEl,
    pendingProductImageFiles.length
      ? "Uploading product images..."
      : editingId
      ? "Saving product..."
      : "Creating product..."
  );

  const submitButton = document.getElementById("saveProductButton") as HTMLButtonElement | null;
  if (submitButton) submitButton.disabled = true;

  try {
    const uploadedImages = await uploadPendingProductImages();
    const uploadedByColor = await Promise.all(colorDrafts.map(async c => ({
      uid:c.uid, urls:await uploadPendingProductImages(c.pending)
    })));
    const payload = collectProductPayload();
    const rawPosition = inputValue("productDisplayOrder").trim();
    const displayOrder = rawPosition === "" ? null : Number(rawPosition);
    if (displayOrder !== null &&
      (!Number.isSafeInteger(displayOrder) || displayOrder < 1 || displayOrder > 10000))
      throw new Error("Storefront position must be a whole number between 1 and 10000");
    payload.displayOrder = displayOrder;
    payload.colorOptions = colorDrafts.map(c => ({
      name:c.name, hex:c.hex,
      images:[...c.images,...(uploadedByColor.find(item => item.uid === c.uid)?.urls || [])]
    }));
    payload.defaultColor = defaultProductColor || payload.colorOptions[0]?.name || "";
    if (payload.colorOptions.some((c: any) => !c.images.length) && !existingProductImages.length && !uploadedImages.length) {
      throw new Error("Upload product photos for each color or add shared fallback photos.");
    }

    payload.images = [
      ...existingProductImages,
      ...uploadedImages,
    ];

    if (editingId) {
      await adminApi(`/products/${encodeURIComponent(editingId)}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
    } else {
      await adminApi("/products", {
        method: "POST",
        body: JSON.stringify(payload),
      });
    }

    setInlineStatus(statusEl, "Product saved.", "success");

    pendingProductImageFiles = [];
    existingProductImages = payload.images;
    colorDrafts.forEach(c => {
      c.images = payload.colorOptions.find((x: any) => x.name === c.name)?.images || [];
      c.pending = [];
    });

    await loadProducts();
    setTimeout(closeProductModal, 350);
  } catch (error) {
    setInlineStatus(statusEl, errorMessage(error), "error");
  } finally {
    if (submitButton) submitButton.disabled = false;
  }
});

function collectProductPayload() {
  const variants = Array.from(
    document.querySelectorAll<HTMLElement>("#variantRows .dynamic-row")
  )
    .map((row) => {
      updateAutoSkuForRow(row);

      return {
        sku: childInputValue(row, "[data-variant-sku]"),
        size: childInputValue(row, "[data-variant-size]"),
        color: childInputValue(row, "[data-variant-color]"),
        stock: Math.max(0, Number(childInputValue(row, "[data-variant-stock]") || 0)),
      };
    })
    .filter((variant) => variant.sku);

  return {
    id: inputValue("productId"),
    slug: inputValue("productSlug"),
    title: inputValue("productTitle"),
    shortDescription: inputValue("productShortDescription"),
    description: inputValue("productDescription"),
    translations: {
      el: {
        title: inputValue("productTitleEl"),
        shortDescription: inputValue("productShortDescriptionEl"),
        description: inputValue("productDescriptionEl"),
      },
    },
    category: inputValue("productCategory") || "General",
    displayOrder: null as number | null,
    price: Number(inputValue("productPrice") || 0),
    currency: inputValue("productCurrency") || "EUR",
    discountType: inputValue("productDiscountType") === "amount" ? "amount" : "percent",
    discountPercent: inputValue("productDiscountType") === "amount" ? 0 : Math.round(Number(inputValue("productDiscountPercent") || 0)*100)/100,
    discountAmount: inputValue("productDiscountType") === "amount" ? Math.round(Number(inputValue("productDiscountPercent") || 0)*100)/100 : 0,
    merchandisingTag: inputValue("productMerchandisingTag") || "none",
    featured: checked("productFeatured"),
    active: checked("productActive"),
    customQr: checked("productCustomQr"),
    qrConfig: {
      textPrint: inputValue("qrTextPrint") ?? "",
      textPosition: inputValue("qrTextPosition") === "top" ? "top" : "bottom",
      qrColor: inputValue("qrColor") || "#000000",
      textColor: inputValue("qrTextColor") || "#000000",
      size: Number(inputValue("qrPrintSize") || 3540),
    },
    images: [...existingProductImages],
    colorOptions: colorDrafts.map(c => ({name:c.name, hex:c.hex, images:[...c.images]})),
    defaultColor: defaultProductColor || colorDrafts[0]?.name || "",
    variants,
    reviews: [],
  };
}

document.getElementById("adminProductsGrid")?.addEventListener("click", async (event) => {
  const target = event.target as HTMLElement;

  const edit = target.closest<HTMLElement>("[data-edit-product]");
  if (edit?.dataset.editProduct) {
    const product = currentProducts.find((item) => item.id === edit.dataset.editProduct);
    if (product) openProductModal(product);
    return;
  }

  const addQr = target.closest<HTMLElement>("[data-add-qr-stock]");
  if (addQr?.dataset.addQrStock) {
    openStockModal(addQr.dataset.addQrStock);
    return;
  }

  const archive = target.closest<HTMLButtonElement>("[data-archive-product]");
  if (archive?.dataset.archiveProduct) {
    const productId = archive.dataset.archiveProduct;
    if (!window.confirm(`Archive product ${productId}?`)) return;

    archive.disabled = true;
    try {
      await adminApi(`/products/${encodeURIComponent(productId)}/archive`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      await loadProducts();
    } catch (error) {
      alert(errorMessage(error));
    } finally {
      archive.disabled = false;
    }
  }
});

/* =========================================================
   QR STOCK GENERATION
   ========================================================= */

document.getElementById("openAddStockButton")?.addEventListener("click", async () => {
  if (!currentProducts.length) await loadProducts();
  openStockModal();
});

document.querySelectorAll<HTMLElement>("[data-close-stock-modal]").forEach((element) => {
  element.addEventListener("click", closeStockModal);
});

document.getElementById("stockCategory")?.addEventListener("change", () => {
  populateStockProducts();
  populateStockVariants();
});
document.getElementById("stockProductId")?.addEventListener("change", () => {
  populateStockVariants();
});

document.getElementById("stockColorSelect")?.addEventListener("change", () => populateStockSizes());
document.getElementById("stockSizeSelect")?.addEventListener("change", () => applySelectedStockVariant());

function openStockModal(preselectedProductId = "") {
  const preselected = currentProducts.find(p => p.id === preselectedProductId);
  setInputValue("stockCategory", preselected && !isStockTshirt(preselected) ? "accessory" : "tshirt");
  populateStockProducts(preselectedProductId);
  populateStockVariants();
  setInputValue("stockQuantity", 1);
  setInlineStatus(document.getElementById("stockFormStatus"), "");

  stockModal?.classList.remove("hidden");
  stockModal?.setAttribute("aria-hidden", "false");
}

function closeStockModal() {
  stockModal?.classList.add("hidden");
  stockModal?.setAttribute("aria-hidden", "true");
}

function isStockTshirt(product: any) {
  const category = String(product?.category || "").toLowerCase().replace(/[^a-z]/g, "");
  return ["tshirt", "tshirts", "teeshirt", "teeshirts", "shirt", "shirts"].includes(category);
}
function populateStockProducts(preselectedProductId = "") {
  const select = document.getElementById("stockProductId") as HTMLSelectElement | null;
  if (!select) return;

  select.innerHTML = currentProducts
    .filter((product) => product.active !== false && product.customQr && isStockTshirt(product) === (inputValue("stockCategory") === "tshirt"))
    .map((product) => `<option value="${escapeHtml(product.id)}">${escapeHtml(product.title || product.id)}</option>`)
    .join("");

  if (preselectedProductId) {
    select.value = preselectedProductId;
  }
}

function populateStockVariants() {
  const product = currentProducts.find(item => item.id === inputValue("stockProductId"));
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  const colorSelect = document.getElementById("stockColorSelect") as HTMLSelectElement | null;
  const oldSelect = document.getElementById("stockVariantSelect") as HTMLSelectElement | null;
  if (oldSelect) oldSelect.innerHTML = variants.map((_: any,i: number) => `<option value="${i}">${i}</option>`).join("");
  if (!colorSelect) return;
  const colors = Array.from(new Set(variants.map((v: any) => String(v.color || "")))) as string[];
  colorSelect.innerHTML = colors.map(color => `<option value="${escapeHtml(color)}">${escapeHtml(color || "Default")}</option>`).join("");
  populateStockSizes();
}
function populateStockSizes() {
  const product = currentProducts.find(item => item.id === inputValue("stockProductId"));
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  const sizeSelect = document.getElementById("stockSizeSelect") as HTMLSelectElement | null;
  if (!sizeSelect) return;
  const color = inputValue("stockColorSelect");
  const options = variants.filter((v: any) => String(v.color || "") === color);
  sizeSelect.innerHTML = options.map((v: any) => `<option value="${escapeHtml(v.size || "")}">${escapeHtml(v.size || "One size")}</option>`).join("");
  applySelectedStockVariant();
}
function applySelectedStockVariant() {
  const product = currentProducts.find(item => item.id === inputValue("stockProductId"));
  const variants = Array.isArray(product?.variants) ? product.variants : [];
  const index = variants.findIndex((v: any) => String(v.color || "") === inputValue("stockColorSelect")
    && String(v.size || "") === inputValue("stockSizeSelect"));
  const variant = variants[index];
  setInputValue("stockVariantSelect", index >= 0 ? index : "");
  setInputValue("stockSku", variant?.sku || "");
  setInputValue("stockSize", variant?.size || "");
  setInputValue("stockColor", variant?.color || "");
  const submit = document.getElementById("generateStockButton") as HTMLButtonElement | null;
  const info = document.getElementById("stockArtworkInfo");
  const shirt = isStockTshirt(product);
  const override = product?.colorOptions?.find((c: any) => String(c.name || "").toLowerCase() === String(variant?.color || "").toLowerCase())?.qrConfig;
  const printSize = Number(override?.size ?? product?.qrConfig?.size);
  const validSize = Number.isSafeInteger(printSize) && printSize >= 128 && printSize <= 3508;
  if (info) info.textContent = !product ? "No active QR products in this category." : shirt
    ? "A3: QR + slogan, SKANARE logo and size-specific neck label."
    : validSize ? `A3: QR + slogan only · ${printSize} px (${(printSize / 300 * 2.54).toFixed(2)} cm) at 300 DPI. No logo or neck label.`
    : "Set a valid product Print size (128–3508 px) before generating accessory artwork.";
  if (submit) submit.disabled = !variant?.sku || (!shirt && !validSize);
}

stockForm?.addEventListener("submit", async (event) => {
  event.preventDefault();

  const statusEl = document.getElementById("stockFormStatus");
  const productId = inputValue("stockProductId");
  const sku = inputValue("stockSku");
  const size = inputValue("stockSize");
  const color = inputValue("stockColor");
  const quantity = Number(inputValue("stockQuantity"));

  if (!productId || !sku) {
    setInlineStatus(statusEl, "Product and sellable size / option are required.", "error");
    return;
  }

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
    setInlineStatus(statusEl, "Quantity must be between 1 and 100.", "error");
    return;
  }

  setInlineStatus(
    statusEl,
    `Generating ${quantity} QR stock item${quantity === 1 ? "" : "s"}. This can take a little while because print files are generated and uploaded...`
  );

  const submitButton = document.getElementById("generateStockButton") as HTMLButtonElement | null;
  if (submitButton) submitButton.disabled = true;

  try {
    const result = await adminApi("/inventory/generate", {
      method: "POST",
      body: JSON.stringify({ productId, quantity, sku, size, color }),
    });

    setInlineStatus(
      statusEl,
      `Created ${Number(result?.count ?? result?.created?.length ?? quantity)} QR stock item(s).${result?.emailWarning ? " " + result.emailWarning : ""}`,
      result?.emailWarning ? "error" : "success"
    );

    await Promise.all([loadProducts(), loadQr().catch(() => undefined)]);
    await loadSharedInventory();
  } catch (error) {
    setInlineStatus(statusEl, errorMessage(error), "error");
  } finally {
    applySelectedStockVariant();
  }
});

/* =========================================================
   CUSTOMERS / QR / PAYMENTS
   ========================================================= */

async function loadCustomers() {
  const data = await adminApi("/customers");
  renderSimpleList(
    "customersList",
    data.customers || [],
    (customer: any) => `${customer.email || customer.id}`
  );
}

async function loadQr() {
  const data = await adminApi("/qr-codes");
  currentQrCodes = data.qrCodes || [];

  renderSimpleList(
    "qrAdminList",
    currentQrCodes,
    (qr: any) => {
      const status = qr.status ? ` [${qr.status}]` : "";
      const sku = qr.sku ? ` · ${qr.sku}` : "";
      return `${qr.shortId || qr.id}${status}${sku} → ${qr.targetUrl || "No destination"}`;
    }
  );
}

async function loadPayments() {
  const data = await adminApi("/payments");
  renderSimpleList(
    "paymentsList",
    data.payments || [],
    (payment: any) => `${payment.vivaOrderCode || payment.orderId} — ${payment.status || ""} — ${formatMoney(Number(payment.amount || 0))}`
  );
}

function renderSimpleList(
  targetId: string,
  items: any[],
  label: (item: any) => string
) {
  const target = document.getElementById(targetId);
  if (!target) return;

  if (!items.length) {
    target.innerHTML = `<div class="admin-list-item"><strong>No data.</strong></div>`;
    return;
  }

  target.innerHTML = items
    .map(
      (item) => `<div class="admin-list-item"><strong>${escapeHtml(label(item))}</strong></div>`
    )
    .join("");
}

/* =========================================================
   REFRESH
   ========================================================= */

refreshButton?.addEventListener("click", () => {
  const active = document.querySelector<HTMLElement>(".admin-nav__item.is-active");
  void loadView(active?.dataset.view || "dashboard");
});

/* =========================================================
   HELPERS
   ========================================================= */

function setText(id: string, text: string) {
  const element = document.getElementById(id);
  if (element) element.textContent = text;
}

function formatMoney(value: number): string {
  return new Intl.NumberFormat("el-GR", {
    style: "currency",
    currency: "EUR",
  }).format(value);
}

function formatDate(value: any): string {
  if (!value) return "—";

  const date = value?.seconds
    ? new Date(value.seconds * 1000)
    : new Date(value);

  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("el-GR");
}

function customerName(customer: any): string {
  return [customer?.firstName, customer?.lastName]
    .filter(Boolean)
    .join(" ")
    .trim() || customer?.name || customer?.email || "Customer";
}

function formatStatus(value: string) {
  return String(value || "")
    .replaceAll("_", " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function inputValue(id: string): string {
  const element = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
  return String(element?.value || "").trim();
}

function setInputValue(id: string, value: any) {
  const element = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
  if (element) element.value = String(value ?? "");
}

function checked(id: string): boolean {
  return Boolean((document.getElementById(id) as HTMLInputElement | null)?.checked);
}

function setChecked(id: string, value: boolean) {
  const element = document.getElementById(id) as HTMLInputElement | null;
  if (element) element.checked = value;
}

function childInputValue(parent: HTMLElement, selector: string): string {
  const input = parent.querySelector<HTMLInputElement>(selector);
  return String(input?.value || "").trim();
}

function setInlineStatus(
  element: HTMLElement | null,
  message: string,
  type: "success" | "error" | "" = ""
) {
  if (!element) return;
  element.textContent = message;
  element.classList.toggle("is-success", type === "success");
  element.classList.toggle("is-error", type === "error");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong";
}

function escapeHtml(value: any): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}


/* =========================================================
   MODULAR DTF ARTWORK + PHYSICAL STOCK
   ========================================================= */
const dtfModal=document.getElementById("dtfModal");
const dtfType=document.getElementById("dtfType") as HTMLSelectElement | null;
const dtfColor=document.getElementById("dtfColor") as HTMLSelectElement | null;
const dtfSize=document.getElementById("dtfSize") as HTMLSelectElement | null;
const dtfText=document.getElementById("dtfText") as HTMLInputElement | null;
const dtfQuantity=document.getElementById("dtfQuantity") as HTMLInputElement | null;
const dtfPrintForm=document.getElementById("dtfPrintForm") as HTMLFormElement | null;

function selectedDtfSpec() {
  return {
    type:dtfType?.value||"qr",color:dtfColor?.value||"white",
    size:dtfSize?.value||"M",text:(dtfText?.value||"").trim(),
    qrWidthCm:28,
  };
}
function refreshDtfInputs(){
  const type=dtfType?.value;
  const size=document.getElementById("dtfSizeField");
  const text=document.getElementById("dtfTextField");
  if(size)size.hidden=type!=="neck";
  if(text)text.hidden=type!=="text";
}
function closeDtfModal(){
  dtfModal?.classList.add("hidden");
  dtfModal?.setAttribute("aria-hidden","true");
}
async function refreshDtfInventory(){
  const list=document.getElementById("dtfInventoryList");
  const pending=document.getElementById("dtfPendingList");
  if(!list||!pending)return;
  try{
    const data=await adminApi("/inventory/dtf");
    const components=Array.isArray(data.components)?data.components:[];
    list.innerHTML=components.length
      ? components.map((x:any)=>`<div class="dtf-stock-row">
          <span><strong>${escapeHtml(x.type)}</strong> · ${escapeHtml(x.color)} · ${escapeHtml(x.size||x.text||"")}</span>
          <span><strong>${Number(x.physicalQuantity||0)}</strong> physical</span>
        </div>`).join("")
      : "<p>Zero physical transfers registered.</p>";
    const rows=Array.isArray(data.pendingQr)?data.pendingQr:[];
    pending.innerHTML=rows.length
      ? rows.map((x:any)=>`<div class="dtf-stock-row">
          <span><strong>${escapeHtml(x.shortId)}</strong> · ${escapeHtml(x.printColor)} ink</span>
          <span><a href="${escapeHtml(x.printFileUrl||"#")}" target="_blank" rel="noopener">Artwork</a>
          <button type="button" data-confirm-dtf-qr="${escapeHtml(x.id)}" class="admin-secondary-button">Mark physically printed</button></span>
        </div>`).join("")
      : "<p>No QR transfers awaiting physical print confirmation.</p>";
  }catch(error){
    setInlineStatus(document.getElementById("dtfStatus"),errorMessage(error),"error");
  }
}
document.querySelectorAll<HTMLButtonElement>("[data-open-dtf]").forEach(button=>{
  button.addEventListener("click",()=>{
    const mode=button.dataset.openDtf||"qr";
    if(dtfType)dtfType.value=mode==="qr"?"qr":mode==="component"?"neck":"logo";
    refreshDtfInputs();
    dtfModal?.classList.remove("hidden");
    dtfModal?.setAttribute("aria-hidden","false");
    setInlineStatus(document.getElementById("dtfStatus"),"");
    void refreshDtfInventory();
  });
});
document.querySelectorAll("[data-close-dtf]").forEach(button=>button.addEventListener("click",closeDtfModal));
dtfType?.addEventListener("change",refreshDtfInputs);
refreshDtfInputs();
dtfPrintForm?.addEventListener("submit",async event=>{
  event.preventDefault();
  const spec=selectedDtfSpec();
  const quantity=Number(dtfQuantity?.value);
  const status=document.getElementById("dtfStatus");
  if(!Number.isSafeInteger(quantity)||quantity<1||quantity>(spec.type==="qr"?12:100)){setInlineStatus(status,spec.type==="qr"?"For QR-only transfers, create up to 12 per batch; repeat for more.":"Quantity must be 1–100.","error");return;}
  if(spec.type==="text"&&!spec.text){setInlineStatus(status,"Enter the fixed slogan to print.","error");return;}
  const submit=document.getElementById("dtfPrintSubmit") as HTMLButtonElement|null;
  if(submit)submit.disabled=true;
  try {
    const result=await adminApi(spec.type==="qr"?"/inventory/dtf/qr":"/inventory/dtf/print",{
      method:"POST",body:JSON.stringify({...spec,quantity}),
    });
    setInlineStatus(status,`Created ${result.count||result.quantity} artwork transfer(s); print links emailed to admin. Physical stock is not counted until confirmed.`,"success");
    await refreshDtfInventory();
  }catch(error){setInlineStatus(status,errorMessage(error),"error");}
  finally{if(submit)submit.disabled=false;}
});
document.getElementById("dtfPendingList")?.addEventListener("click",async event=>{
  const target=event.target as HTMLElement;
  const button=target.closest<HTMLButtonElement>("[data-confirm-dtf-qr]");
  const qrId=button?.dataset.confirmDtfQr;
  if(!qrId)return;
  if(!window.confirm("Confirm the physical DTF QR transfer is printed, received and ready to use?"))return;
  if(button)button.disabled=true;
  try {
    await adminApi("/inventory/dtf/qr/confirm",{method:"POST",body:JSON.stringify({qrId})});
    setInlineStatus(document.getElementById("dtfStatus"),"Unique QR is now available physical stock.","success");
    await refreshDtfInventory();
  }catch(error){setInlineStatus(document.getElementById("dtfStatus"),errorMessage(error),"error");if(button)button.disabled=false;}
});
document.getElementById("dtfPhysicalSave")?.addEventListener("click",async ()=>{
  const spec=selectedDtfSpec();
  if(spec.type==="qr"){setInlineStatus(document.getElementById("dtfStatus"),"QRs must be confirmed individually above.","error");return;}
  const physicalQuantity=Number((document.getElementById("dtfPhysicalQuantity") as HTMLInputElement|null)?.value);
  if(!Number.isSafeInteger(physicalQuantity)||physicalQuantity<0){setInlineStatus(document.getElementById("dtfStatus"),"Invalid physical quantity.","error");return;}
  if(!window.confirm("Save the actual physically counted DTF quantity?"))return;
  try{
    await adminApi("/inventory/dtf/physical",{method:"POST",body:JSON.stringify({...spec,physicalQuantity})});
    setInlineStatus(document.getElementById("dtfStatus"),"Physical DTF quantity saved.","success");
    await refreshDtfInventory();
  }catch(error){setInlineStatus(document.getElementById("dtfStatus"),errorMessage(error),"error");}
});



let inventoryTab="blanks";
function showInventoryTab(tab:string){
 inventoryTab=tab;
 document.querySelectorAll<HTMLElement>("[data-inv-tab]").forEach(el=>el.classList.toggle("is-active",el.dataset.invTab===tab));
 document.querySelectorAll<HTMLElement>("[data-inv-panel]").forEach(el=>el.classList.toggle("hidden",el.dataset.invPanel!==tab));
}
document.querySelectorAll<HTMLElement>("[data-inv-tab]").forEach(el=>el.addEventListener("click",()=>showInventoryTab(el.dataset.invTab||"blanks")));
function inventoryBadge(value:string,kind="normal"){
 return `<span class="inv-tag ${kind==="ok"?"inv-tag--ok":kind==="warn"?"inv-tag--warn":""}">${escapeHtml(value.replaceAll("_"," "))}</span>`;
}
async function loadSharedInventory() {
 const status=document.getElementById("sharedInventoryStatus");
 try{
  const data=await adminApi("/inventory/shared"),summary=data.summary||{};
  const panel=document.getElementById("sharedActivationPanel");
  if(panel)panel.innerHTML=data.enabled?'<div class="inv-status"><strong>● Shared inventory active</strong><span>All T-shirt designs share the same physical blanks by color and size.</span></div>':
   data.initialized?'<div class="inv-status"><strong>Shared inventory inactive</strong><button id="sharedActivate">Activate shared stock</button></div>':
   '<div class="inv-status"><strong>Inventory not initialized</strong><button id="sharedInitialize">Initialize 30 counted blank shirts</button></div>';
  const metrics=document.getElementById("invSummary");
  if(metrics)metrics.innerHTML=[["Physical blanks",summary.onHand||0,"On hand"],["Reserved",summary.committed||0,"Paid orders"],
   ["Backorders",summary.backorders||0,"Awaiting blanks"],["Blank sellable",summary.blankSellable||0,"Before live holds"],
   ["Finished shirts",summary.finishedReady||0,"Physically completed"],["QR transfers",summary.qrReady||0,"QR-only available"]]
   .map(([title,note,subtitle])=>`<div class="inv-card"><span>${escapeHtml(title)}</span><strong>${note}</strong><small>${escapeHtml(subtitle)}</small></div>`).join("");
  const rows=document.getElementById("sharedBlanksBody");
  if(rows)rows.innerHTML=(data.rows||[]).sort((a:any,b:any)=>a.color.localeCompare(b.color)||
   ["S","M","L","XL","2XL"].indexOf(a.size)-["S","M","L","XL","2XL"].indexOf(b.size)).map((x:any)=>`<tr>
   <td><span class="inv-swatch inv-swatch--${escapeHtml(x.color.toLowerCase())}"></span><strong>${escapeHtml(x.color)} · ${escapeHtml(x.size)}</strong></td>
   <td>${x.onHand}</td><td>${x.committedPhysical}</td><td>${x.physicalAvailable}</td><td>${x.virtualLimit}</td><td>${x.backorderOpen}</td><td><strong>${x.saleable}</strong></td>
   <td><button data-virtual="${escapeHtml(x.id)}">Edit limit</button> <button data-receive="${escapeHtml(x.id)}">+ Receive</button></td></tr>`).join("")||'<tr><td colspan="8">Not initialized</td></tr>';
  const jobs=document.getElementById("sharedJobsBody");
  if(jobs)jobs.innerHTML=(data.production||[]).map((j:any)=>`<tr><td><strong>${escapeHtml(j.orderNumber||j.orderId||"")}</strong></td>
   <td>${escapeHtml(j.productTitle||"")}</td><td>${escapeHtml(j.blankId||"")}</td><td>${Number(j.physicalAllocated||0)} / ${Number(j.virtualAllocated||0)} / ${Number(j.finishedAllocated||0)}</td>
   <td>${inventoryBadge(j.status||"",j.status==="completed"?"ok":j.status==="awaiting_blank"?"warn":"normal")}</td>
   <td>${j.status==="awaiting_blank"?`<button data-job="allocate" data-id="${escapeHtml(j.id)}">Assign received blank</button>`:j.status==="to_prepare"?`<button data-job="start" data-id="${escapeHtml(j.id)}">Start production</button>`:j.status==="preparing"?`<button data-job="complete" data-id="${escapeHtml(j.id)}">Complete + QR check</button>`:"—"}</td></tr>`).join("")||'<tr><td colspan="6" class="inv-empty">No production jobs yet.</td></tr>';
  const finished=document.getElementById("sharedFinishedBody");
  if(finished)finished.innerHTML=(data.a3Items||[]).filter((q:any)=>q.isTshirt).map((q:any)=>`<tr><td>${escapeHtml(q.shortId||q.id)}</td>
   <td>${escapeHtml(q.productTitle||q.productId||"")}</td><td>${escapeHtml([q.variant?.color,q.variant?.size].filter(Boolean).join(" · "))}</td>
   <td>${inventoryBadge(q.finishedGoodStatus==="available"?"Finished and available":q.status||"",q.finishedGoodStatus==="available"?"ok":"normal")}</td>
   <td>${escapeHtml(q.finishedSource==="consume_blank"?"Tracked blank":q.finishedSource==="existing_finished"?"Previously finished":"—")}</td>
   <td>${q.eligibleForFinish?`<button data-finish-qr="${escapeHtml(q.id)}">Mark physically finished</button>`:"—"}</td></tr>`).join("")||'<tr><td colspan="6" class="inv-empty">No A3 artwork found.</td></tr>';
  const qr=document.getElementById("sharedQrList");
  if(qr)qr.innerHTML=(data.qrItems||[]).map((q:any)=>`<div class="inv-transfer"><strong>${escapeHtml(q.shortId||q.id)}</strong><span>${escapeHtml(q.printColor||"")} ink</span>${inventoryBadge(q.status||"",q.status==="available"?"ok":"normal")}</div>`).join("")||'<p class="inv-empty">No QR transfers yet.</p>';
  const renderA3=(isShirt:boolean)=>(data.a3Items||[]).filter((q:any)=>Boolean(q.isTshirt)===isShirt && q.finishedGoodStatus!=="available").map((q:any)=>`<div class="inv-transfer"><strong>${escapeHtml(q.shortId||q.id)}</strong><span>${escapeHtml(q.productTitle||"")} · ${escapeHtml([q.variant?.color,q.variant?.size||"One size"].filter(Boolean).join(" "))}${!isShirt && q.printSize ? " · "+escapeHtml(String(q.printSize))+" px" : ""}</span>${q.printFileUrl && /^https:\/\//i.test(q.printFileUrl)?`<a href="${escapeHtml(q.printFileUrl)}" target="_blank" rel="noopener noreferrer">Download print</a>`:""}${inventoryBadge(q.status||"")}</div>`).join("")||'<p class="inv-empty">No loose print assets.</p>';
  const a3=document.getElementById("sharedA3List");
  if(a3)a3.innerHTML=renderA3(true);
  const accessories=document.getElementById("sharedAccessoryA3List");
  if(accessories)accessories.innerHTML=renderA3(false);
  showInventoryTab(inventoryTab);
  if(status)status.textContent="";
 }catch(e){setInlineStatus(status,errorMessage(e),"error");}
}
document.getElementById("sharedFinishedBody")?.addEventListener("click",async event=>{
 const button=(event.target as HTMLElement).closest<HTMLElement>("[data-finish-qr]");
 if(!button?.dataset.finishQr)return;
 const choice=prompt("Enter 1 if you USED A BLANK ALREADY IN INVENTORY, or 2 if this is a FINISHED SHIRT that was never counted as a blank.","1");
 if(choice===null)return;
 if(choice!=="1"&&choice!=="2"){alert("Choose 1 or 2");return;}
 if(!confirm("Confirm the shirt is physically printed and you tested the unique QR by scanning it?"))return;
 try{await adminApi("/inventory/shared/finished/confirm",{method:"POST",body:JSON.stringify({qrId:button.dataset.finishQr,source:choice==="1"?"consume_blank":"existing_finished",confirm:"PHYSICALLY_FINISHED"})});await loadSharedInventory();}
 catch(e){setInlineStatus(document.getElementById("sharedInventoryStatus"),errorMessage(e),"error");}
});
document.getElementById("refreshSharedInventory")?.addEventListener("click",()=>void loadSharedInventory());
document.getElementById("sharedActivationPanel")?.addEventListener("click",async event=>{
 const target=event.target as HTMLElement;
 try{
  if(target.closest("#sharedInitialize")){
   if(!confirm("I have verified exactly 30 physical blanks in the stated sizes and colors."))return;
   const stock=["BLACK","WHITE"].flatMap(color=>[["S",2],["M",4],["L",6],["XL",3],["2XL",0]].map(([size,quantity])=>({color,size,quantity})));
   await adminApi("/inventory/shared/initialize",{method:"POST",body:JSON.stringify({stock})});
  }else if(target.closest("#sharedActivate")){
   if(!confirm("Confirm all old pending checkouts are resolved and activate shared T-shirt stock?"))return;
   await adminApi("/inventory/shared/activate",{method:"POST",body:JSON.stringify({confirm:"ACTIVATE_SHARED_STOCK"})});
  }else return;
  await loadSharedInventory();
 }catch(e){setInlineStatus(document.getElementById("sharedInventoryStatus"),errorMessage(e),"error");}
});
document.getElementById("sharedBlanksBody")?.addEventListener("click",async event=>{
 const target=event.target as HTMLElement;
 const virtual=target.closest<HTMLElement>("[data-virtual]"),receive=target.closest<HTMLElement>("[data-receive]");
 const id=virtual?.dataset.virtual||receive?.dataset.receive;
 if(!id)return;
 const raw=prompt(virtual?"New maximum outstanding backorders":"How many physical blanks did you receive?",virtual?"0":"1");
 if(raw===null)return;
 const number=Number(raw);
 if(!Number.isSafeInteger(number)||number<(virtual?0:1)||number>10000){alert("Invalid quantity");return;}
 const [color,size]=id.split("__");
 try{await adminApi(virtual?"/inventory/shared/virtual":"/inventory/shared/receive",{method:"POST",body:JSON.stringify({color,size,...(virtual?{virtualLimit:number}:{quantity:number})})});await loadSharedInventory();}
 catch(e){setInlineStatus(document.getElementById("sharedInventoryStatus"),errorMessage(e),"error");}
});
document.getElementById("sharedJobsBody")?.addEventListener("click",async event=>{
 const target=(event.target as HTMLElement).closest<HTMLElement>("[data-job]");
 if(!target)return;
 const action=target.dataset.job,id=target.dataset.id;
 if(!action||!id||!confirm("Confirm this production transition?"))return;
 try{await adminApi(`/inventory/shared/jobs/${encodeURIComponent(id)}/${action}`,{method:"POST",body:JSON.stringify(action==="complete"?{qrChecked:true,printChecked:true}:{})});await loadSharedInventory();}
 catch(e){setInlineStatus(document.getElementById("sharedInventoryStatus"),errorMessage(e),"error");}
});
