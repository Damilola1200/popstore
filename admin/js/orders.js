// Admin pages live under /admin/, so stored site paths like assets/images/x.jpg need a root prefix.
function adminImageSrc(image) {
  const value = String(image || "").trim();
  if (!value) return "";
  if (/^(https?:|blob:|data:|\/)/i.test(value)) return value;
  return `/${value}`;
}

function escapeHtml(value = "") {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

const STATUS_OPTIONS = [
  ["pending", "Pending"],
  ["confirmed", "Confirmed"],
  ["processing", "Processing"],
  ["shipped", "Shipped"],
  ["delivered", "Delivered"],
  ["cancelled", "Cancelled"],
];
const STATUS_LABELS = Object.fromEntries(STATUS_OPTIONS);

const rows = document.getElementById("order-rows");
const emptyState = document.getElementById("orders-empty");
const emptyTitle = document.getElementById("orders-empty-title");
const emptyText = document.getElementById("orders-empty-text");
const searchInput = document.getElementById("order-search");
const statusFilter = document.getElementById("order-status-filter");
const ordersCount = document.getElementById("orders-count");
const refreshButton = document.getElementById("orders-refresh");
const toast = document.getElementById("toast");

const orderDialog = document.getElementById("order-dialog");
const orderDialogTitle = document.getElementById("order-dialog-title");
const orderDetail = document.getElementById("order-detail");
const orderFeedback = document.getElementById("order-feedback");
const orderWhatsapp = document.getElementById("order-whatsapp");
const orderDialogStatus = document.getElementById("order-dialog-status");
const orderSaveStatus = document.getElementById("order-save-status");

let orders = [];
let loading = true;
let loadError = "";
let activeOrderId = null;
let toastTimer = null;
let deepLinkHandled = false;

function showToast(message) {
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("is-visible");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("is-visible"), 3200);
}

function setFeedback(node, message, tone = "") {
  if (!node) return;
  node.textContent = message || "";
  node.classList.toggle("is-error", tone === "error");
  node.classList.toggle("is-success", tone === "success");
}

function formatPrice(value) {
  return Number.isFinite(value)
    ? `₦${new Intl.NumberFormat("en-NG").format(value)}`
    : "Price on request";
}

function formatDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-NG", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Africa/Lagos",
  });
}

function whatsappNumber(phone) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("234")) return digits;
  if (digits.startsWith("0")) return `234${digits.slice(1)}`;
  if (digits.length === 10) return `234${digits}`;
  return digits;
}

function whatsappUrl(order) {
  const number = whatsappNumber(order.phone);
  if (!number) return "";
  const message = `Hello ${order.customerName}, this is PopStore about your order ${order.reference} (${order.productName} × ${order.quantity}).`;
  return `https://wa.me/${number}?text=${encodeURIComponent(message)}`;
}

async function apiRequest(url, { method = "GET", body } = {}) {
  const response = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: body !== undefined
      ? { "Content-Type": "application/json", Accept: "application/json" }
      : { Accept: "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (response.status === 401) {
    window.location.replace("/admin/login");
    throw new Error("Sign in to continue.");
  }

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw new Error(payload?.error || "Something went wrong. Please try again.");
  }
  return payload;
}

function statusSelectOptions(current) {
  return STATUS_OPTIONS.map(
    ([value, label]) =>
      `<option value="${value}"${value === current ? " selected" : ""}>${label}</option>`,
  ).join("");
}

function statusSelectCell(order) {
  return `<select class="status-select" data-status-select data-id="${escapeHtml(order.id)}" data-status="${escapeHtml(order.status)}" aria-label="Order status for ${escapeHtml(order.reference)}">${statusSelectOptions(order.status)}</select>`;
}

function productCell(order) {
  const image = adminImageSrc(order.productImage);
  const thumb = image
    ? `<img class="order-thumb" src="${escapeHtml(image)}" alt="">`
    : `<span class="order-thumb order-thumb-empty" aria-hidden="true">${order.type === "custom" ? "CU" : "PS"}</span>`;
  const meta = [
    order.size ? `Size: ${order.size}` : "",
    order.colour ? `Colour: ${order.colour}` : "",
    `Qty ${order.quantity}`,
  ]
    .filter(Boolean)
    .join(" · ");
  return `<div class="order-product">${thumb}<div class="order-product-copy"><strong>${escapeHtml(order.productName)}</strong><small>${escapeHtml(meta)}</small></div></div>`;
}

function rowTemplate(order) {
  const wa = whatsappUrl(order);
  const waLink = wa
    ? `<a class="row-action" href="${escapeHtml(wa)}" target="_blank" rel="noopener">WhatsApp</a>`
    : "";
  return `<tr data-order-row="${escapeHtml(order.id)}">
    <td><div class="order-ref"><strong>${escapeHtml(order.reference)}</strong>${order.type === "custom" ? `<span class="data-tag">Custom</span>` : ""}</div></td>
    <td><div class="order-customer"><strong>${escapeHtml(order.customerName)}</strong><small>${escapeHtml(order.phone)}</small></div></td>
    <td>${productCell(order)}</td>
    <td class="order-total">${escapeHtml(formatPrice(order.total))}</td>
    <td class="order-date">${escapeHtml(formatDateTime(order.createdAt))}</td>
    <td>${statusSelectCell(order)}</td>
    <td><div class="row-actions"><button class="row-action" type="button" data-action="view" data-id="${escapeHtml(order.id)}">View</button>${waLink}</div></td>
  </tr>`;
}

function visibleOrders() {
  const term = (searchInput?.value || "").trim().toLowerCase();
  const status = statusFilter?.value || "";
  return orders.filter((order) => {
    if (status && order.status !== status) return false;
    if (!term) return true;
    return [order.reference, order.customerName, order.phone, order.productName, order.address, order.notes]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .includes(term);
  });
}

function render() {
  if (!rows) return;

  if (loading) {
    rows.innerHTML = `<tr><td colspan="7" class="orders-cell-note">Loading orders from MongoDB…</td></tr>`;
    emptyState.hidden = true;
    ordersCount.textContent = "Loading orders…";
    return;
  }

  if (loadError) {
    rows.innerHTML = "";
    emptyState.hidden = false;
    emptyTitle.textContent = "Couldn't load orders";
    emptyText.textContent = loadError;
    ordersCount.textContent = "Couldn't load orders";
    return;
  }

  const list = visibleOrders();
  rows.innerHTML = list.map(rowTemplate).join("");

  ordersCount.textContent =
    orders.length === 0
      ? "No orders yet"
      : `${list.length} of ${orders.length} ${orders.length === 1 ? "order" : "orders"}`;

  const isEmpty = list.length === 0;
  emptyState.hidden = !isEmpty;
  if (isEmpty) {
    if (orders.length === 0) {
      emptyTitle.textContent = "No orders yet";
      emptyText.textContent = "Orders placed from the marketplace will appear here as soon as a customer submits the form.";
    } else {
      emptyTitle.textContent = "No matching orders";
      emptyText.textContent = "Try a different search or status filter.";
    }
  }
}

function detailCard(label, inner, wide = false) {
  return `<section class="order-detail-card${wide ? " order-detail-wide" : ""}"><p class="eyebrow">${label}</p>${inner}</section>`;
}

function detailRow(label, value) {
  return `<div><dt>${label}</dt><dd>${value}</dd></div>`;
}

function detailTemplate(order) {
  const image = adminImageSrc(order.productImage);
  const media = image
    ? `<img class="order-detail-media" src="${escapeHtml(image)}" alt="${escapeHtml(order.productName)}">`
    : `<span class="order-detail-media order-thumb-empty" aria-hidden="true">${order.type === "custom" ? "CU" : "PS"}</span>`;

  const itemFacts = [
    order.size ? detailRow("Size", escapeHtml(order.size)) : "",
    order.colour ? detailRow("Colour", escapeHtml(order.colour)) : "",
    detailRow("Quantity", escapeHtml(String(order.quantity))),
    detailRow("Unit price", escapeHtml(formatPrice(order.unitPrice))),
    detailRow("Order total", `<strong>${escapeHtml(formatPrice(order.total))}</strong>`),
  ]
    .filter(Boolean)
    .join("");

  const customerCard = detailCard(
    "CUSTOMER",
    `<dl class="order-facts">
      ${detailRow("Name", escapeHtml(order.customerName))}
      ${detailRow("Phone", `<a class="text-link" href="tel:${escapeHtml(order.phone)}">${escapeHtml(order.phone)}</a>`)}
      ${detailRow("Delivery address", escapeHtml(order.address).replace(/\n/g, "<br>"))}
    </dl>`,
  );

  const itemCard = detailCard(
    "ITEM",
    `<div class="order-detail-item">
      ${media}
      <div class="order-detail-item-copy">
        <strong>${escapeHtml(order.productName)}</strong>
        ${order.productDescription ? `<p>${escapeHtml(order.productDescription)}</p>` : ""}
        <dl class="order-facts order-facts-compact">${itemFacts}</dl>
      </div>
    </div>`,
  );

  const notesCard = order.notes
    ? detailCard("CUSTOMER NOTES", `<p class="order-notes">${escapeHtml(order.notes).replace(/\n/g, "<br>")}</p>`, true)
    : "";

  const customImage = adminImageSrc(order.customImageUrl);
  const referenceCard = customImage
    ? detailCard(
        "UPLOADED REFERENCE IMAGE",
        `<a class="order-custom-link" href="${escapeHtml(customImage)}" target="_blank" rel="noopener"><img class="order-custom-image" src="${escapeHtml(customImage)}" alt="Customer reference image for ${escapeHtml(order.reference)}"></a>`,
        true,
      )
    : "";

  const emailLabel = order.emailStatus === "sent"
    ? `Sent ${order.emailSentAt ? formatDateTime(order.emailSentAt) : ""}`.trim()
    : order.emailStatus === "failed"
      ? `Failed${order.emailError ? ` — ${order.emailError}` : ""}`
      : order.emailStatus === "skipped"
        ? "Skipped"
        : "Pending";

  const metaCard = detailCard(
    "ORDER RECORD",
    `<dl class="order-facts">
      ${detailRow("Reference", `<strong>${escapeHtml(order.reference)}</strong>`)}
      ${detailRow("Submitted", escapeHtml(formatDateTime(order.createdAt)))}
      ${detailRow("Type", order.type === "custom" ? "Custom enquiry" : "Product order")}
      ${detailRow("Notification email", escapeHtml(emailLabel))}
    </dl>`,
    true,
  );

  return `<div class="order-detail-grid">
    ${customerCard}
    ${itemCard}
    ${notesCard}
    ${referenceCard}
    ${metaCard}
  </div>`;
}

function openOrderDetail(orderId) {
  const order = orders.find((item) => item.id === orderId);
  if (!order || !orderDialog) return;

  activeOrderId = order.id;
  orderDialogTitle.textContent = `Order ${order.reference}`;
  orderDetail.innerHTML = detailTemplate(order);
  orderDialogStatus.innerHTML = statusSelectOptions(order.status);
  orderDialogStatus.dataset.status = order.status;
  setFeedback(orderFeedback, "");

  const wa = whatsappUrl(order);
  if (wa) {
    orderWhatsapp.href = wa;
    orderWhatsapp.hidden = false;
  } else {
    orderWhatsapp.hidden = true;
  }

  if (typeof orderDialog.showModal === "function") {
    orderDialog.showModal();
  } else {
    orderDialog.setAttribute("open", "");
  }
}

function closeOrderDetail() {
  if (!orderDialog?.open) return;
  if (typeof orderDialog.close === "function") orderDialog.close();
  else orderDialog.removeAttribute("open");
}

function openDeepLinkedOrder() {
  if (deepLinkHandled) return;
  deepLinkHandled = true;
  const params = new URLSearchParams(window.location.search);
  const reference = (params.get("order") || "").trim().toLowerCase();
  if (!reference) return;
  const match = orders.find((order) => order.reference.toLowerCase() === reference);
  if (match) openOrderDetail(match.id);
}

async function updateOrderStatus(orderId, status, source = "row") {
  const order = orders.find((item) => item.id === orderId);
  if (!order || order.status === status) return;

  if (source === "dialog") {
    orderSaveStatus.disabled = true;
    orderSaveStatus.textContent = "Updating…";
    setFeedback(orderFeedback, "");
  }

  try {
    const payload = await apiRequest(`/api/admin/orders/${orderId}/status`, {
      method: "PATCH",
      body: { status },
    });
    if (payload?.order) Object.assign(order, payload.order);
    render();

    if (activeOrderId === orderId && orderDialog?.open) {
      orderDialogStatus.innerHTML = statusSelectOptions(order.status);
      orderDialogStatus.dataset.status = order.status;
      setFeedback(orderFeedback, `Status updated to ${STATUS_LABELS[order.status]}.`, "success");
    }
    showToast(`${order.reference} marked as ${STATUS_LABELS[order.status]}.`);
  } catch (error) {
    render();
    if (activeOrderId === orderId && orderDialog?.open) {
      orderDialogStatus.innerHTML = statusSelectOptions(order.status);
      orderDialogStatus.dataset.status = order.status;
      setFeedback(orderFeedback, error.message, "error");
    }
    showToast(error.message);
  } finally {
    orderSaveStatus.disabled = false;
    orderSaveStatus.textContent = "Update status";
  }
}

async function loadOrders({ silent = false } = {}) {
  if (!silent) {
    loading = true;
    loadError = "";
    render();
  }

  try {
    const payload = await apiRequest("/api/admin/orders");
    orders = Array.isArray(payload?.orders) ? payload.orders : [];
    loading = false;
    loadError = "";
    render();
    openDeepLinkedOrder();
  } catch (error) {
    loading = false;
    loadError = error.message || "Couldn't load orders. Please refresh the page.";
    render();
    if (!silent) showToast(loadError);
  }
}

rows?.addEventListener("change", (event) => {
  const select = event.target.closest("[data-status-select]");
  if (!select) return;
  updateOrderStatus(select.dataset.id, select.value, "row");
});

rows?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-action='view']");
  if (!button) return;
  openOrderDetail(button.dataset.id);
});

searchInput?.addEventListener("input", render);
statusFilter?.addEventListener("change", render);
refreshButton?.addEventListener("click", () => loadOrders());

document.querySelector("[data-close-order-dialog]")?.addEventListener("click", closeOrderDetail);

orderDialog?.addEventListener("click", (event) => {
  if (event.target === orderDialog) closeOrderDetail();
});

orderDialog?.addEventListener("close", () => {
  activeOrderId = null;
});

orderDialogStatus?.addEventListener("change", () => {
  orderDialogStatus.dataset.status = orderDialogStatus.value;
  setFeedback(orderFeedback, "");
});

orderSaveStatus?.addEventListener("click", () => {
  if (!activeOrderId) return;
  updateOrderStatus(activeOrderId, orderDialogStatus.value, "dialog");
});

loadOrders({ silent: true });
