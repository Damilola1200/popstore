const productMetric = document.getElementById("metric-products");
const orderMetric = document.getElementById("metric-orders");
const orderMetricNote = document.getElementById("metric-orders-note");
const lowStockMetric = document.getElementById("metric-low-stock");
const outOfStockMetric = document.getElementById("metric-out-of-stock");
const statusBody = document.getElementById("order-status-body");
const recentBody = document.getElementById("recent-orders-body");
const lowStockThreshold = 5;
const recentOrderLimit = 5;
const numberFormat = new Intl.NumberFormat();

const statusOptions = [
  ["pending", "Pending"],
  ["confirmed", "Confirmed"],
  ["processing", "Processing"],
  ["shipped", "Shipped"],
  ["delivered", "Delivered"],
  ["cancelled", "Cancelled"],
];
const statusLabels = Object.fromEntries(statusOptions);

async function loadCatalogMetrics() {
  if (!productMetric && !lowStockMetric && !outOfStockMetric) return;
  try {
    const response = await fetch("/api/admin/products", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (response.status === 401) {
      window.location.replace("/admin/login");
      return;
    }
    if (!response.ok) throw new Error("Catalog request failed");
    const data = await response.json();
    const products = Array.isArray(data?.products) ? data.products : [];
    const tracked = products.filter((product) => Number.isInteger(product.quantity));
    const lowStock = tracked.filter((product) => product.quantity > 0 && product.quantity <= lowStockThreshold).length;
    const outOfStock = tracked.filter((product) => product.quantity === 0).length;

    if (productMetric) productMetric.textContent = numberFormat.format(products.length);
    if (lowStockMetric) lowStockMetric.textContent = numberFormat.format(lowStock);
    if (outOfStockMetric) outOfStockMetric.textContent = numberFormat.format(outOfStock);
  } catch {
    if (productMetric) productMetric.textContent = "—";
    if (lowStockMetric) lowStockMetric.textContent = "—";
    if (outOfStockMetric) outOfStockMetric.textContent = "—";
  }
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

function loadingTemplate(title, text) {
  return `<div class="empty-state compact-empty">
    <span class="empty-mark">…</span>
    <h3>${escapeHtml(title)}</h3>
    <p>${escapeHtml(text)}</p>
  </div>`;
}

function emptyTemplate(title, text) {
  return `<div class="empty-state compact-empty">
    <span class="empty-mark">OR</span>
    <h3>${escapeHtml(title)}</h3>
    <p>${escapeHtml(text)}</p>
  </div>`;
}

function errorTemplate(message) {
  return `<div class="empty-state compact-empty" role="alert">
    <span class="empty-mark">!</span>
    <h3>Couldn&apos;t load orders</h3>
    <p>${escapeHtml(message || "Something went wrong. Please try again.")}</p>
    <button class="button button-quiet button-compact dashboard-retry" type="button" data-orders-retry>Try again</button>
  </div>`;
}

function statusBreakdownTemplate(byStatus, total) {
  const rows = statusOptions
    .map(([value, label]) => {
      const count = Number.isFinite(byStatus[value]) ? byStatus[value] : 0;
      const share = total > 0 ? Math.round((count / total) * 100) : 0;
      return `<li class="status-row" data-status="${value}">
        <div class="status-row-head">
          <span class="status-name">${escapeHtml(label)}</span>
          <strong class="status-count">${escapeHtml(numberFormat.format(count))}</strong>
        </div>
        <div class="status-track" aria-hidden="true"><span style="width:${share}%"></span></div>
      </li>`;
    })
    .join("");
  return `<ul class="status-breakdown" aria-label="Orders by status">${rows}</ul>`;
}

function recentOrderTemplate(order) {
  const status = Object.hasOwn(statusLabels, order.status) ? order.status : "pending";
  return `<li class="recent-order">
    <a class="recent-order-link" href="/admin/orders?order=${encodeURIComponent(order.reference)}">
      <span class="recent-order-top">
        <strong class="recent-order-ref">${escapeHtml(order.reference)}</strong>
        <span class="status-pill" data-status="${escapeHtml(status)}">${escapeHtml(statusLabels[status])}</span>
      </span>
      <span class="recent-order-customer">${escapeHtml(order.customerName)} · ${escapeHtml(order.productName)} × ${escapeHtml(order.quantity)}</span>
      <span class="recent-order-meta">${escapeHtml(formatPrice(order.total))} · ${escapeHtml(formatDateTime(order.createdAt))}</span>
    </a>
  </li>`;
}

function summarizeOrders(payload) {
  const orders = Array.isArray(payload?.orders) ? payload.orders : [];
  const summary = payload?.summary;
  const byStatus = Object.fromEntries(statusOptions.map(([value]) => [value, 0]));

  if (summary && summary.byStatus && typeof summary.byStatus === "object") {
    for (const [value] of statusOptions) {
      const count = Number(summary.byStatus[value]);
      byStatus[value] = Number.isFinite(count) ? count : 0;
    }
  } else {
    for (const order of orders) {
      if (Object.hasOwn(byStatus, order.status)) byStatus[order.status] += 1;
    }
  }

  const total = Number.isFinite(summary?.total) ? summary.total : orders.length;
  return { orders, byStatus, total };
}

function renderOrders(payload) {
  const { orders, byStatus, total } = summarizeOrders(payload);

  if (orderMetric) orderMetric.textContent = numberFormat.format(total);
  if (orderMetricNote) {
    orderMetricNote.textContent = total === 0
      ? "No orders stored yet"
      : `${numberFormat.format(total)} ${total === 1 ? "order" : "orders"} in MongoDB`;
  }

  if (statusBody) {
    statusBody.innerHTML = total === 0
      ? emptyTemplate("No orders yet", "Order status counts will appear here as soon as a customer submits an order.")
      : statusBreakdownTemplate(byStatus, total);
  }

  if (recentBody) {
    const recent = orders.slice(0, recentOrderLimit);
    recentBody.innerHTML = recent.length === 0
      ? emptyTemplate("No orders yet", "Orders placed from the storefront will appear here as soon as they are submitted.")
      : `<ul class="recent-orders" aria-label="Recent orders">${recent.map(recentOrderTemplate).join("")}</ul>`;
  }
}

function renderOrdersError(message) {
  if (orderMetric) orderMetric.textContent = "—";
  if (orderMetricNote) orderMetricNote.textContent = "Couldn't load orders";
  if (statusBody) statusBody.innerHTML = errorTemplate(message);
  if (recentBody) recentBody.innerHTML = errorTemplate(message);
}

function showOrdersLoading() {
  if (statusBody) statusBody.innerHTML = loadingTemplate("Loading order status…", "Fetching order counts from MongoDB.");
  if (recentBody) recentBody.innerHTML = loadingTemplate("Loading recent orders…", "Fetching the latest orders from MongoDB.");
}

let latestOrdersRequest = 0;

async function loadOrdersData() {
  if (!orderMetric && !statusBody && !recentBody) return;
  const requestId = ++latestOrdersRequest;

  try {
    const response = await fetch("/api/admin/orders", {
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" },
    });

    if (requestId !== latestOrdersRequest) return;
    if (response.status === 401) {
      window.location.replace("/admin/login");
      return;
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    if (requestId !== latestOrdersRequest) return;
    if (!response.ok) {
      throw new Error(payload?.error || "Couldn't load orders. Please try again.");
    }
    renderOrders(payload);
  } catch (error) {
    if (requestId !== latestOrdersRequest) return;
    renderOrdersError(error?.message);
  }
}

document.addEventListener("click", (event) => {
  const retryButton = event.target.closest?.("[data-orders-retry]");
  if (!retryButton) return;
  showOrdersLoading();
  loadOrdersData();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") loadOrdersData();
});

window.addEventListener("pageshow", (event) => {
  if (event.persisted) loadOrdersData();
});

loadCatalogMetrics();
loadOrdersData();
