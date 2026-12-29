const crypto = require("node:crypto");
const { Media } = require("./models");

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

function cloudinaryConfig() {
  const url = (process.env.CLOUDINARY_URL || "").trim();
  if (url) {
    try {
      const parsed = new URL(url);
      const cloudName = parsed.hostname;
      const apiKey = decodeURIComponent(parsed.username || "");
      const apiSecret = decodeURIComponent(parsed.password || "");
      if (cloudName && apiKey && apiSecret) return { cloudName, apiKey, apiSecret };
    } catch {
      // Fall through to explicit variables below.
    }
  }
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || "").trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || "").trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || "").trim();
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

function sniffImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (
    buffer
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return "image/png";
  }
  if (buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") {
    return "image/webp";
  }
  return null;
}

function signCloudinaryParams(params, apiSecret) {
  const toSign = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
  return crypto.createHash("sha1").update(`${toSign}${apiSecret}`).digest("hex");
}

async function uploadToCloudinary(buffer, contentType, config) {
  const timestamp = Math.floor(Date.now() / 1000);
  const params = { folder: "popstore/orders", timestamp };
  const form = new FormData();
  form.append("file", new Blob([buffer], { type: contentType }), "reference-image");
  form.append("api_key", config.apiKey);
  form.append("timestamp", String(timestamp));
  form.append("folder", params.folder);
  form.append("signature", signCloudinaryParams(params, config.apiSecret));

  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/upload`,
    { method: "POST", body: form },
  );
  if (!response.ok) {
    throw new Error(`Cloudinary upload failed (${response.status})`);
  }
  const data = await response.json();
  if (typeof data?.secure_url !== "string" || !data.secure_url.startsWith("https://")) {
    throw new Error("Cloudinary upload returned no image URL");
  }
  return data.secure_url;
}

// Uses Cloudinary when credentials are configured; otherwise keeps the app's existing
// MongoDB Media pattern so reference images still work before Cloudinary is connected.
async function storeOrderImage(buffer, contentType) {
  const config = cloudinaryConfig();
  if (config) return uploadToCloudinary(buffer, contentType, config);
  const media = await Media.create({ contentType, size: buffer.length, data: buffer });
  return `/api/media/${media._id}`;
}

function isAllowedOrderImageUrl(value) {
  if (typeof value !== "string") return false;
  if (/^\/api\/media\/[a-f0-9]{24}$/i.test(value)) return true;
  const config = cloudinaryConfig();
  if (config && value.startsWith(`https://res.cloudinary.com/${config.cloudName}/`)) return true;
  return false;
}

module.exports = {
  MAX_IMAGE_BYTES,
  IMAGE_TYPES,
  cloudinaryConfig,
  sniffImageType,
  storeOrderImage,
  isAllowedOrderImageUrl,
};
