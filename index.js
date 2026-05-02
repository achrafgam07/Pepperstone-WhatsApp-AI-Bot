/**
 * index.js — Pepperstone Bot — Express webhook server
 *
 * Anti-ban & reliability features:
 *  - Webhook HMAC-SHA256 signature verification
 *  - Immediate 200 ACK before any async work
 *  - Deduplication: ignores duplicate webhook deliveries
 *  - Graceful handling of all WaSender event types
 *  - Request logging for debugging
 */

import express from "express";
import crypto from "crypto";
import { handleIncomingMessage } from "./bot.js";

const app = express();

// Capture raw body for HMAC verification before JSON parsing
app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

// ─── Deduplication (prevent double-processing retried webhooks) ───────────────
const processedIds = new Set();
const DEDUP_TTL_MS = 60_000; // forget IDs after 60s

function isDuplicate(msgId) {
  if (!msgId) return false;
  if (processedIds.has(msgId)) return true;
  processedIds.add(msgId);
  setTimeout(() => processedIds.delete(msgId), DEDUP_TTL_MS);
  return false;
}

// ─── Webhook signature verification ──────────────────────────────────────────

function verifySignature(req) {
  const secret = process.env.WASENDER_WEBHOOK_SECRET;
  if (!secret) {
    console.warn("⚠️  WASENDER_WEBHOOK_SECRET not set — skipping verification");
    return true;
  }

  const signature = req.headers["x-hub-signature-256"];
  if (!signature) {
    console.warn("❌ Missing x-hub-signature-256 header");
    return false;
  }

  const expected =
    "sha256=" +
    crypto.createHmac("sha256", secret).update(req.rawBody).digest("hex");

  try {
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch {
    return false;
  }
}

// ─── Routes ───────────────────────────────────────────────────────────────────

app.get("/", (_req, res) => {
  res.json({
    status: "🚀 Pepperstone Bot is online",
    time: new Date().toISOString(),
  });
});

app.post("/webhook", async (req, res) => {
  // 1. Verify authenticity
  if (!verifySignature(req)) {
    console.warn("🚫 Rejected webhook — invalid signature");
    return res.status(401).json({ error: "Invalid signature" });
  }

  // 2. ACK immediately — WaSender will retry if we don't respond fast
  res.status(200).json({ received: true });

  const { event, data } = req.body;

  // 3. Only handle message events
  const isMessageEvent =
    event === "messages.received" ||
    event === "messages-personal.received" ||
    event === "messages.upsert";

  if (!isMessageEvent) return;

  const message = data?.messages;
  if (!message) return;

  // 4. Skip our own outgoing messages
  if (message.key?.fromMe) return;

  // 5. Deduplication
  const msgId = message.key?.id;
  if (isDuplicate(msgId)) {
    console.log(`⏭️  Duplicate message ${msgId} — skipped`);
    return;
  }

  // 6. Extract sender and text
  const senderJid = message.key?.remoteJid || message.key?.senderPn;
  const messageText =
    message.messageBody ||
    message.message?.conversation ||
    message.message?.extendedTextMessage?.text ||
    message.message?.imageMessage?.caption ||
    "";

  if (!senderJid || !messageText.trim()) return;

  // 7. Skip group messages (extra safety even if WaSender filters them)
  if (senderJid.includes("@g.us")) return;

  console.log(`📩 [${event}] ${senderJid}: ${messageText.slice(0, 80)}`);

  // 8. Handle asynchronously — never block the ACK response
  handleIncomingMessage(senderJid, messageText.trim()).catch((err) => {
    console.error(`❌ Unhandled error for ${senderJid}:`, err.message);
  });
});

// ─── Start server ─────────────────────────────────────────────────────────────

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n✅ Pepperstone Bot running on port ${PORT}`);
  console.log(`   Webhook URL: POST http://localhost:${PORT}/webhook\n`);
});

// Graceful shutdown
process.on("SIGTERM", () => {
  console.log("🛑 SIGTERM received — shutting down gracefully");
  process.exit(0);
});
