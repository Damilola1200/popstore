const crypto = require("node:crypto");
const express = require("express");
const mongoose = require("mongoose");
const { connectDb } = require("./db");
const { requireAdmin } = require("./auth");
const { Order, Product, Media, ORDER_STATUSES } = require("./models");
const {
  MAX_IMAGE_BYTES,
  IMAGE_TYPES,
  sniffImageType,
  storeOrderImage,
  isAllowedOrderImageUrl,
} = require("./uploads");
const { sendOrderNotification } = require("./mailer");

const router = express.Router();
const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const REFERENCE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const PHONE_PATTERN = /^[+]?[0-9\s().-]{7,20}$/;
const WINDOW_MS = 10 * 60 * 1000;
const MAX_ORDER_ATTEMPTS = 20;
const MAX_UPLOAD_ATTEMPTS = 10;
const orderAttempts = new Map();
const uploadAttempts = new Map();

function isLimited(store, req, limit) {
  const key = req.ip || req.socket?.remoteAddress || "unknown";
  const now = Date.now();
  let entry = store.get(key);
  if (!entry || entry.resetAt < now) {
    entry = { count: 0, resetAt: now + WINDOW_MS };
    store.set(key, entry);
  }
  entry.count += 1;
  if (store.size > 5000) {
    for (const [existingKey, value] of store) {
      if (value.resetAt < now) store.delete(existingKey);
    }
  }
  return entry.count > limit;
}

function generateReference() {
  let code = "";
  for (let index = 0; index < 6; index += 1) {
    code += REFERENCE_ALPHABET[crypto.randomInt(REFERENCE_ALPHABET.length)];
  }
  return `PS-${code}`;
}

function cleanText(value) {
  return typeof value === "string" ? value.trim() : "";
}

function validateOrderInput(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { error: "Send the order details as a JSON object." };
  }
  const type = cleanText(body.type);
  if (type !== "product" && type !== "custom") {
    return { error: "Choose a product to order or send a custom enquiry." };
  }

  const customerName = cleanText(body.customerName);
  if (customerName.length < 2 || customerName.length > 100) {
    return { error: "Enter your full name." };
  }

  const phone = cleanText(body.phone);
  const phoneDigits = phone.replace(/\D/g, "");
  if (!PHONE_PATTERN.test(phone) || phoneDigits.length < 7 || phoneDigits.length > 15) {
    return { error: "Enter a valid phone number." };
  }

  const address = cleanText(body.address);
  if (address.length < 5 || address.length > 400) {
    return { error: "Enter your full delivery address." };
  }

  const quantity = Number(body.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
    return { error: "Quantity must be a whole number between 1 and 99." };
  }

  const notes = cleanText(body.notes);
  if (notes.length > 1000) {
    return { error: "Additional information must be 1000 characters or fewer." };
  }

  const size = cleanText(body.size);
  if (size.length > 30) return { error: "Choose a valid size." };

  const colour = cleanText(body.colour);
  if (colour.length > 30) return { error: "Choose a valid colour." };

  return {
    value: {
      type,
      customerName,
      phone,
      address,
      quantity,
      notes,
      size,
      colour,
      productId: cleanText(body.productId),
      customImageUrl: cleanText(body.customImageUrl),
    },
  };
}

async function verifyCustomImageUrl(url) {
  if (!url) return { value: "" };
  if (!isAllowedOrderImageUrl(url)) {
    return { error: "Upload a valid reference image before submitting." };
  }
  if (url.startsWith("/api/media/")) {
    const mediaId = url.slice("/api/media/".length);
    const exists = await Media.exists({ _id: mediaId });
    if (!exists) {
      return { error: "That reference image could not be found. Please upload it again." };
    }
  }
  return { value: url };
}

function serializeOrder(order) {
  if (!order) return null;
  return {
    id: String(order._id),
    reference: order.reference,
    type: order.type,
    customerName: order.customerName,
    phone: order.phone,
    address: order.address,
    productId: order.productId ? String(order.productId) : null,
    productName: order.productName,
    productDescription: order.productDescription ?? "",
    productImage: order.productImage ?? "",
    size: order.size ?? "",
    colour: order.colour ?? "",
    quantity: order.quantity,
    unitPrice: Number.isFinite(order.unitPrice) ? order.unitPrice : null,
    total: Number.isFinite(order.total) ? order.total : null,
    notes: order.notes ?? "",
    customImageUrl: order.customImageUrl ?? "",
    status: order.status,
    stockDeducted: Boolean(order.stockDeducted),
    emailStatus: order.emailStatus ?? "pending",
    emailError: order.emailError ?? "",
    emailSentAt: order.emailSentAt ?? null,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

function serializeConfirmation(order) {
  return {
    reference: order.reference,
    status: order.status,
    type: order.type,
    productName: order.productName,
    quantity: order.quantity,
    total: Number.isFinite(order.total) ? order.total : null,
    createdAt: order.createdAt,
  };
}

router.post(
  "/uploads/order-image",
  express.raw({ type: IMAGE_TYPES, limit: MAX_IMAGE_BYTES }),
  handle(async (req, res) => {
    await connectDb();
    if (isLimited(uploadAttempts, req, MAX_UPLOAD_ATTEMPTS)) {
      return res.status(429).json({ error: "Too many uploads. Please wait a few minutes and try again." });
    }
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
      return res.status(415).json({ error: "Upload a JPEG, PNG, or WebP image." });
    }
    const contentType = sniffImageType(req.body);
    if (!contentType) {
      return res.status(415).json({ error: "Upload a JPEG, PNG, or WebP image." });
    }
    const url = await storeOrderImage(req.body, contentType);
    return res.status(201).json({ url });
  }),
);

router.post(
  "/orders",
  handle(async (req, res) => {
    await connectDb();
    if (isLimited(orderAttempts, req, MAX_ORDER_ATTEMPTS)) {
      return res.status(429).json({ error: "Too many order attempts. Please wait a few minutes and try again." });
    }

    const { value, error } = validateOrderInput(req.body);
    if (error) return res.status(400).json({ error });

    let snapshot;
    let stockDeducted = false;
    let deductedProductId = null;
    let customImageUrl = "";

    if (value.type === "product") {
      if (!mongoose.isValidObjectId(value.productId)) {
        return res.status(400).json({ error: "Choose a product to order." });
      }
      const product = await Product.findById(value.productId).lean();
      if (!product || product.status !== "active") {
        return res.status(404).json({ error: "That product is no longer available." });
      }

      const sizes = Array.isArray(product.sizes) ? product.sizes : [];
      const colours = Array.isArray(product.colours) ? product.colours : [];
      let size = "";
      if (sizes.length > 0) {
        if (!value.size || !sizes.includes(value.size)) {
          return res.status(400).json({ error: "Choose a valid size for this product." });
        }
        size = value.size;
      }
      let colour = "";
      if (colours.length > 0) {
        if (!value.colour || !colours.includes(value.colour)) {
          return res.status(400).json({ error: "Choose a valid colour for this product." });
        }
        colour = value.colour;
      }

      const unitPrice = Number.isFinite(product.price) ? product.price : null;
      const total = unitPrice === null ? null : Math.round(unitPrice * value.quantity * 100) / 100;

      if (Number.isInteger(product.quantity)) {
        if (product.quantity <= 0) {
          return res.status(409).json({ error: "Sorry, that product is out of stock." });
        }
        if (product.quantity < value.quantity) {
          return res.status(409).json({
            error: `Only ${product.quantity} left in stock. Choose a lower quantity.`,
          });
        }
        const updated = await Product.findOneAndUpdate(
          { _id: product._id, status: "active", quantity: { $gte: value.quantity } },
          { $inc: { quantity: -value.quantity } },
          { new: true },
        );
        if (!updated) {
          return res.status(409).json({ error: "Sorry, there isn't enough stock left for that quantity." });
        }
        stockDeducted = true;
        deductedProductId = product._id;
      }

      snapshot = {
        productId: product._id,
        productName: product.name,
        productDescription: product.description ?? "",
        productImage: product.image ?? "",
        size,
        colour,
        unitPrice,
        total,
      };
    } else {
      const imageCheck = await verifyCustomImageUrl(value.customImageUrl);
      if (imageCheck.error) return res.status(400).json({ error: imageCheck.error });
      customImageUrl = imageCheck.value;

      snapshot = {
        productId: null,
        productName: "Custom Product Enquiry",
        productDescription: "",
        productImage: "",
        size: "",
        colour: "",
        unitPrice: null,
        total: null,
      };
    }

    let order = null;
    let lastCreateError = null;
    for (let attempt = 0; attempt < 5 && !order; attempt += 1) {
      try {
        order = await Order.create({
          reference: generateReference(),
          type: value.type,
          customerName: value.customerName,
          phone: value.phone,
          address: value.address,
          quantity: value.quantity,
          notes: value.notes,
          customImageUrl: value.type === "custom" ? customImageUrl : "",
          status: "pending",
          stockDeducted,
          ...snapshot,
        });
      } catch (createError) {
        lastCreateError = createError;
        if (createError?.code !== 11000) break;
      }
    }

    if (!order) {
      if (stockDeducted && deductedProductId) {
        await Product.updateOne(
          { _id: deductedProductId },
          { $inc: { quantity: value.quantity } },
        ).catch(() => {});
      }
      throw lastCreateError || new Error("Could not save the order.");
    }

    console.log(`[popstore] order saved: ${order.reference} (${order.type})`);

    let email = { status: "skipped", error: "Order notification was not attempted." };
    try {
      email = await sendOrderNotification(order);
    } catch (notifyError) {
      email = { status: "failed", error: notifyError?.message || "Notification failed." };
    }
    if (email.status === "failed" || email.status === "skipped") {
      console.error(`[popstore] order notification ${email.status} for ${order.reference}: ${email.error}`);
    }
    await Order.updateOne(
      { _id: order._id },
      {
        $set: {
          emailStatus: email.status,
          emailError: email.error || "",
          emailSentAt: email.status === "sent" ? new Date() : null,
        },
      },
    ).catch(() => {});

    return res.status(201).json({ order: serializeConfirmation(order) });
  }),
);

router.get(
  "/admin/orders",
  requireAdmin,
  handle(async (req, res) => {
    await connectDb();
    const [orders, statusTotals] = await Promise.all([
      Order.find({}).sort({ createdAt: -1 }).limit(500).lean(),
      Order.aggregate([{ $group: { _id: "$status", count: { $sum: 1 } } }]),
    ]);
    const byStatus = Object.fromEntries(ORDER_STATUSES.map((status) => [status, 0]));
    let total = 0;
    for (const row of statusTotals) {
      if (Object.hasOwn(byStatus, row._id)) byStatus[row._id] = row.count;
      total += row.count;
    }
    res.json({
      orders: orders.map(serializeOrder),
      summary: { total, byStatus },
    });
  }),
);

router.get(
  "/admin/orders/:id",
  requireAdmin,
  handle(async (req, res) => {
    await connectDb();
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: "Order not found." });
    }
    const order = await Order.findById(req.params.id).lean();
    if (!order) return res.status(404).json({ error: "Order not found." });
    return res.json({ order: serializeOrder(order) });
  }),
);

router.patch(
  "/admin/orders/:id/status",
  requireAdmin,
  handle(async (req, res) => {
    await connectDb();
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: "Order not found." });
    }
    const status = cleanText(req.body?.status);
    if (!ORDER_STATUSES.includes(status)) {
      return res.status(400).json({ error: "Choose a valid order status." });
    }

    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ error: "Order not found." });
    if (order.status === status) return res.json({ order: serializeOrder(order) });

    const wasCancelled = order.status === "cancelled";
    const willCancel = status === "cancelled";

    if (!wasCancelled && willCancel) {
      const claimed = await Order.findOneAndUpdate(
        { _id: order._id, status: order.status },
        { $set: { status } },
        { new: true },
      );
      if (!claimed) {
        return res.status(409).json({ error: "This order changed elsewhere. Refresh and try again." });
      }
      if (claimed.stockDeducted && claimed.productId) {
        try {
          await Product.updateOne(
            { _id: claimed.productId },
            { $inc: { quantity: claimed.quantity } },
          );
          await Order.updateOne({ _id: claimed._id }, { $set: { stockDeducted: false } });
        } catch (restoreError) {
          await Order.updateOne(
            { _id: claimed._id },
            { $set: { status: order.status } },
          ).catch(() => {});
          throw restoreError;
        }
      }
      const fresh = await Order.findById(claimed._id).lean();
      return res.json({ order: serializeOrder(fresh) });
    }

    if (wasCancelled && !willCancel) {
      let reDeducted = false;
      if (order.productId) {
        const product = await Product.findById(order.productId).select("quantity").lean();
        if (product && Number.isInteger(product.quantity)) {
          const updated = await Product.findOneAndUpdate(
            { _id: order.productId, quantity: { $gte: order.quantity } },
            { $inc: { quantity: -order.quantity } },
            { new: true },
          );
          if (!updated) {
            return res.status(409).json({
              error: `Not enough stock to reopen this order (${product.quantity} left, ${order.quantity} needed).`,
            });
          }
          reDeducted = true;
        }
      }
      const claimed = await Order.findOneAndUpdate(
        { _id: order._id, status: "cancelled" },
        { $set: { status, stockDeducted: reDeducted } },
        { new: true },
      ).lean();
      if (!claimed) {
        if (reDeducted) {
          await Product.updateOne(
            { _id: order.productId },
            { $inc: { quantity: order.quantity } },
          ).catch(() => {});
        }
        return res.status(409).json({ error: "This order changed elsewhere. Refresh and try again." });
      }
      return res.json({ order: serializeOrder(claimed) });
    }

    const updated = await Order.findOneAndUpdate(
      { _id: order._id, status: order.status },
      { $set: { status } },
      { new: true },
    ).lean();
    if (!updated) {
      return res.status(409).json({ error: "This order changed elsewhere. Refresh and try again." });
    }
    return res.json({ order: serializeOrder(updated) });
  }),
);

module.exports = router;
