const mongoose = require("mongoose");

// Fail fast instead of buffering queries for 10s when the connection is down.
mongoose.set("bufferCommands", false);

const cached = (global.__popstoreMongo ??= { conn: null, promise: null });

async function connectDb() {
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is not configured");
  }
  // Reuse only a live connection; a dropped/idle socket must not be handed back.
  if (cached.conn && cached.conn.connection.readyState === 1) return cached.conn;
  if (cached.promise) return cached.promise;

  cached.promise = mongoose
    .connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 })
    .then((conn) => {
      cached.conn = conn;
      return conn;
    })
    .catch((error) => {
      cached.conn = null;
      throw error;
    })
    .finally(() => {
      cached.promise = null;
    });
  return cached.promise;
}

module.exports = { connectDb };
