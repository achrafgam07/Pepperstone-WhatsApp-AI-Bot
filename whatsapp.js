/**
 * whatsapp.js — Anti-ban rate-limited WhatsApp sender for WaSender API
 *
 * Anti-ban protections built in:
 *  1. Hard 5.2s gap between every send (WaSender account protection limit)
 *  2. Human-like random jitter (+0–2s) on top of the base delay
 *  3. "Typing simulation" delay proportional to message length before sending
 *  4. Long messages are split at sentence/paragraph boundaries into separate bubbles
 *  5. Automatic retry with exponential back-off on transient API errors
 */

const BASE_INTERVAL_MS   = 5200;  // min gap between any two sends
const MAX_JITTER_MS      = 2000;  // up to +2s extra random delay
const TYPING_MS_PER_CHAR = 28;    // simulate ~28ms typing per character
const MAX_TYPING_MS      = 6000;  // cap typing simulation at 6s
const MIN_TYPING_MS      = 900;   // always "type" at least 0.9s
const MAX_CHUNK_LENGTH   = 900;   // split messages longer than this
const MAX_RETRIES        = 3;     // retry failed sends up to 3 times

const queue = [];
let isProcessing = false;
let lastSendTime = 0;

// ─── Public API ───────────────────────────────────────────────────────────────

export function sendWhatsAppMessage(to, text) {
  const chunks = splitIntoChunks(text.trim());
  const promises = chunks.map(
    (chunk) =>
      new Promise((resolve, reject) => {
        queue.push({ to, text: chunk, resolve, reject });
      })
  );
  console.log(`📬 Queued ${chunks.length} bubble(s) to ${to} | depth: ${queue.length}`);
  processQueue();
  return Promise.all(promises);
}

// ─── Queue drainer ────────────────────────────────────────────────────────────

async function processQueue() {
  if (isProcessing) return;
  isProcessing = true;

  while (queue.length > 0) {
    const { to, text, resolve, reject } = queue.shift();

    // 1. Enforce minimum gap since last send
    const elapsed = Date.now() - lastSendTime;
    const baseWait = Math.max(0, BASE_INTERVAL_MS - elapsed);
    const jitter = Math.floor(Math.random() * MAX_JITTER_MS);
    if (baseWait + jitter > 0) await sleep(baseWait + jitter);

    // 2. Simulate typing — proportional to message length
    const typingDelay = Math.min(MAX_TYPING_MS, Math.max(MIN_TYPING_MS, text.length * TYPING_MS_PER_CHAR));
    await sleep(typingDelay);

    // 3. Send with retry
    try {
      const result = await sendWithRetry(to, text);
      lastSendTime = Date.now();
      resolve(result);
    } catch (err) {
      lastSendTime = Date.now();
      reject(err);
    }
  }

  isProcessing = false;
}

// ─── Retry logic ──────────────────────────────────────────────────────────────

async function sendWithRetry(to, text, attempt = 1) {
  try {
    return await _callApi(to, text);
  } catch (err) {
    const isRetryable =
      err.message.includes("429") ||
      err.message.includes("500") ||
      err.message.includes("503") ||
      err.message.includes("ECONNRESET") ||
      err.message.includes("fetch");

    if (isRetryable && attempt < MAX_RETRIES) {
      const backoff = attempt * 7000;
      console.warn(`⚠️  Attempt ${attempt}/${MAX_RETRIES} failed, retry in ${backoff / 1000}s`);
      await sleep(backoff);
      return sendWithRetry(to, text, attempt + 1);
    }
    throw err;
  }
}

// ─── WaSender REST call ───────────────────────────────────────────────────────

async function _callApi(to, text) {
  const apiKey = process.env.WASENDER_API_KEY;
  if (!apiKey) throw new Error("WASENDER_API_KEY is not set");

  const response = await fetch("https://www.wasenderapi.com/api/send-message", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ to, text }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`WaSender ${response.status}: ${body}`);
  }

  const result = await response.json();
  if (!result.success) throw new Error(`WaSender failure: ${JSON.stringify(result)}`);

  console.log(`✅ Sent to ${to}: "${text.slice(0, 60)}${text.length > 60 ? "…" : ""}"`);
  return result;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function splitIntoChunks(text) {
  if (text.length <= MAX_CHUNK_LENGTH) return [text];

  const chunks = [];
  const paragraphs = text.split(/\n{2,}/);
  let current = "";

  for (const para of paragraphs) {
    if ((current + "\n\n" + para).trim().length <= MAX_CHUNK_LENGTH) {
      current = current ? current + "\n\n" + para : para;
    } else {
      if (current) chunks.push(current.trim());
      if (para.length > MAX_CHUNK_LENGTH) {
        const sentences = para.match(/[^.!?؟]+[.!?؟]+/g) || [para];
        current = "";
        for (const s of sentences) {
          if ((current + " " + s).trim().length <= MAX_CHUNK_LENGTH) {
            current = current ? current + " " + s : s;
          } else {
            if (current) chunks.push(current.trim());
            current = s;
          }
        }
      } else {
        current = para;
      }
    }
  }

  if (current.trim()) chunks.push(current.trim());
  return chunks.filter(Boolean);
}

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
