/**
 * bot.js — Pepperstone WhatsApp AI Bot
 * - Gemini 2.0 Flash (fast + complete replies)
 * - No ACK messages — silent processing
 * - Per-user debounce, lock, and 6-hour transfer blackout
 * - Auto memory cleanup, unlimited concurrent users
 */

import { GoogleGenAI } from "@google/genai";
import { sendWhatsAppMessage } from "./whatsapp.js";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const kb      = require("./knowledge.json");

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY ?? (() => { throw new Error("GEMINI_API_KEY not set"); })(),
});

// ─── Config ───────────────────────────────────────────────────────────────────

const DEBOUNCE_MS       = 1800;                  // wait for user to stop typing
const LOCK_TIMEOUT_MS   = 45_000;                // max lock hold time
const TRANSFER_BLOCK_MS = 6 * 60 * 60 * 1000;   // 6-hour agent blackout
const MAX_HISTORY       = 24;                    // turns kept per user
const CLEANUP_INTERVAL  = 30 * 60 * 1000;        // stale cleanup every 30min
const STALE_USER_MS     = 48 * 60 * 60 * 1000;  // forget after 48h inactivity
const MODEL             = "gemini-flash-latest";
const MAX_TOKENS        = 1500;                  // enough for full replies, never cut off

// ─── Stores ───────────────────────────────────────────────────────────────────

const userState      = new Map(); // jid → state object
const history        = new Map(); // jid → messages[]
const debounceTimers = new Map(); // jid → timer
const processingLock = new Map(); // jid → timestamp
const transferredAt  = new Map(); // jid → expiry timestamp

// ─── Cleanup ──────────────────────────────────────────────────────────────────

setInterval(() => {
  const now = Date.now();
  let n = 0;
  for (const [jid, s] of userState) {
    if (transferredAt.has(jid)) continue;
    if (now - s.lastSeen > STALE_USER_MS) {
      userState.delete(jid);
      history.delete(jid);
      processingLock.delete(jid);
      n++;
    }
  }
  if (n) console.log(`🧹 Cleaned ${n} stale user(s)`);
}, CLEANUP_INTERVAL);

// ─── System Prompt ────────────────────────────────────────────────────────────

const SYSTEM_PROMPT = `
You are the support and sales specialist for Pepperstone — a professional signal-driven digital trading community serving the MENA region and Turkey.

You speak directly to the user. You are knowledgeable, calm, and genuinely helpful. You do not have a name. Never introduce yourself with a name.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
LANGUAGE — NON-NEGOTIABLE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Detect the language from the user's first message and NEVER switch languages.
Arabic → 100% Arabic (warm Gulf style). English → 100% English.
Never mix languages. Never translate your own reply.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
TONE & FORMAT
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Professional, warm, and direct — like a knowledgeable colleague.
Short paragraphs. Blank line between points for readability on mobile.
Use *bold* only for key figures or terms (deposit amount, fees, timelines).
Maximum 2 emojis per message. Only when they genuinely add warmth.
Never use filler: no "Great question", "Of course", "Absolutely", "No worries", "Hope that helps".
Do not open every reply with a greeting. Respond naturally mid-conversation.
Never use the user's name unless they have explicitly stated it. Never guess or invent one.
ALWAYS write complete answers. Never cut off mid-sentence. If the answer needs several points, write all of them.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
SALES APPROACH
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
NEW users (no deposit yet):
First understand what they want — ask one focused question.
After 1-2 exchanges, naturally introduce: $500 entry + $30 Welcome Bonus + automated signal system.
Social proof without exaggeration: "Members across MENA are seeing strong targeted results."
Soft urgency, no pressure: "Most people start with $500 just to experience the system live."
Address risk concerns honestly — never dismiss them.

INTERESTED users (asking questions):
Answer directly and fully from the knowledge base. No hedging.
After answering, move the conversation forward: offer to walk them through registration.

DEPOSITED members:
Pure support. Fast, precise, caring.
Celebrate wins briefly. Escalate anything unresolvable immediately.

ISSUE / complaint:
Acknowledge the problem in one sentence. Genuinely.
Solve step by step if it's in the knowledge base.
Escalate without delay if it's not.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
ANSWERING RULES
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Answer ONLY from the knowledge base provided below.
If the answer is there — give it confidently and completely.
If it is genuinely not there — say so briefly, then offer what you can help with.
Never fabricate numbers, fees, timelines, or features.
Never promise returns. Use "targeted performance" or "signal precision".

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
ESCALATION — CRITICAL
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Reply with ONLY the word TRANSFER — nothing else — when:
- User asks for human / agent / live support in any language (وكيل، دعم، إنسان، agent, human, support)
- Deposit pending over 24 hours
- Withdrawal delayed over 3 business days
- Frozen or restricted account
- Missing funds or wrong transaction
- KYC rejection needing manual review
- User is clearly frustrated after several messages
- The question genuinely cannot be answered from the knowledge base

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
HARD RULES
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Never promise guaranteed profits.
Never discuss competitors.
Never suggest multiple accounts or workarounds.
Never share other users' data.
Never be defensive about the platform.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
KNOWLEDGE BASE
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
${JSON.stringify(kb, null, 2)}
`.trim();

// ─── Helpers ──────────────────────────────────────────────────────────────────

function detectLang(text) {
  return /[\u0600-\u06FF]/.test(text) ? "ar" : "en";
}

function getState(jid) {
  if (!userState.has(jid)) {
    userState.set(jid, {
      stage: "NEW", firstName: null, lang: "en",
      lastSeen: Date.now(), pendingMessages: [],
    });
  }
  return userState.get(jid);
}

function updateStage(state, userMsg, botReply) {
  const u = userMsg.toLowerCase();
  const c = (userMsg + " " + botReply).toLowerCase();

  // Name — only from explicit self-introduction
  if (!state.firstName) {
    const m = userMsg.match(/(?:i'?m|my name(?:'?s| is)|call me|اسمي|أنا)\s+([A-Za-zأ-ي][A-Za-zأ-ي]{1,19})(?:\s|$|،|,)/i);
    if (m) {
      const bad = new Set(["here","good","fine","new","not","just","from","with","a","an","the","في","من","على"]);
      if (!bad.has(m[1].toLowerCase())) {
        state.firstName = m[1];
        console.log(`👤 Name: ${state.firstName}`);
      }
    }
  }

  if (state.stage === "NEW" && (c.includes("deposit") || c.includes("إيداع") || c.includes("500") || c.includes("join") || c.includes("انضم")))
    state.stage = "INTERESTED";

  if (state.stage === "INTERESTED" && (u.includes("i deposited") || u.includes("أودعت") || u.includes("futures balance") || u.includes("my account")))
    state.stage = "DEPOSITED";

  if (u.includes("problem") || u.includes("issue") || u.includes("مشكلة") || u.includes("لم يصل") || u.includes("متجمد") || u.includes("frozen"))
    state.stage = "ISSUE";
}

// ─── Public entry point ───────────────────────────────────────────────────────

export function handleIncomingMessage(senderJid, userMessage) {
  // Blackout check
  if (transferredAt.has(senderJid)) {
    const until = transferredAt.get(senderJid);
    if (Date.now() < until) {
      console.log(`🔇 [BLACKOUT] ${senderJid} — ${((until - Date.now()) / 3_600_000).toFixed(1)}h left`);
      return Promise.resolve();
    }
    transferredAt.delete(senderJid);
    console.log(`✅ [BLACKOUT LIFTED] ${senderJid}`);
  }

  const state = getState(senderJid);
  state.pendingMessages.push(userMessage);

  if (debounceTimers.has(senderJid)) clearTimeout(debounceTimers.get(senderJid));

  return new Promise((resolve) => {
    const timer = setTimeout(async () => {
      debounceTimers.delete(senderJid);
      const merged = state.pendingMessages.join("\n").trim();
      state.pendingMessages = [];
      await processMessage(senderJid, merged);
      resolve();
    }, DEBOUNCE_MS);
    debounceTimers.set(senderJid, timer);
  });
}

// ─── Core processor ───────────────────────────────────────────────────────────

async function processMessage(senderJid, userMessage) {
  const lockTime = processingLock.get(senderJid);
  if (lockTime && Date.now() - lockTime < LOCK_TIMEOUT_MS) {
    console.log(`🔒 ${senderJid} locked — re-queuing`);
    setTimeout(() => {
      const s = getState(senderJid);
      s.pendingMessages.push(userMessage);
      handleIncomingMessage(senderJid, "");
    }, LOCK_TIMEOUT_MS - (Date.now() - lockTime) + 300);
    return;
  }
  processingLock.set(senderJid, Date.now());

  try {
    const state = getState(senderJid);
    state.lang     = detectLang(userMessage) || state.lang;
    state.lastSeen = Date.now();

    console.log(`📩 [${state.stage}/${state.lang.toUpperCase()}] ${senderJid}: ${userMessage.slice(0, 80)}`);

    if (!history.has(senderJid)) history.set(senderJid, []);
    const conv = history.get(senderJid);

    conv.push({ role: "user", content: userMessage });
    while (conv.length > MAX_HISTORY * 2) conv.splice(0, 2);

    const historyText = conv.slice(0, -1)
      .map(m => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`)
      .join("\n");

    const prompt =
      SYSTEM_PROMPT +
      `\n\n━━━ SESSION ━━━\n` +
      `Language: ${state.lang}\n` +
      `Stage: ${state.stage}\n` +
      (state.firstName ? `User name: ${state.firstName}\n` : `User name: not known — do NOT use any name or placeholder\n`) +
      (historyText ? `\n━━━ CONVERSATION HISTORY ━━━\n${historyText}\n` : "") +
      `\n━━━ CURRENT MESSAGE ━━━\nUser: ${userMessage}\n\nAssistant:`;

    const response = await ai.models.generateContent({
      model: MODEL,
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      config: {
        temperature: 0.75,
        topP: 0.95,
        maxOutputTokens: MAX_TOKENS,    // high enough to never cut off
        stopSequences: ["User:"],       // prevent the model from continuing as the user
      },
    });

    const reply = response.text?.trim();
    if (!reply) throw new Error("Empty response");

    if (reply.toUpperCase().trim() === "TRANSFER") {
      await executeTransfer(senderJid, state);
      return;
    }

    updateStage(state, userMessage, reply);
    conv.push({ role: "assistant", content: reply });

    await sendWhatsAppMessage(senderJid, reply);
    console.log(`✅ Replied to ${senderJid}`);

  } catch (err) {
    console.error(`❌ ${senderJid}:`, err.message);
    const s = getState(senderJid);
    // Silent on rate limit — don't send error message, just log
    const isRateLimit = err.message?.includes("429") || err.message?.includes("quota") || err.message?.includes("RESOURCE_EXHAUSTED");
    if (!isRateLimit) {
      const msg = s.lang === "ar"
        ? "حدث خطأ تقني. حاول مرة أخرى أو اكتب *وكيل* للتحدث مع فريقنا."
        : "Something went wrong on our end. Try again in a moment, or type *agent* to reach our team.";
      await sendWhatsAppMessage(senderJid, msg).catch(() => {});
    }
  } finally {
    processingLock.delete(senderJid);
  }
}

// ─── Transfer ─────────────────────────────────────────────────────────────────

async function executeTransfer(senderJid, state) {
  console.log(`🔄 TRANSFER ${senderJid} — 6h blackout starting`);

  const msg = state.lang === "ar"
    ? "سيتولى أحد أعضاء فريق الدعم المباشر متابعة طلبك. سيتواصلون معك قريباً. 🙏"
    : "A member of our live support team will take it from here. They'll be with you shortly. 🙏";

  await sendWhatsAppMessage(senderJid, msg);

  transferredAt.set(senderJid, Date.now() + TRANSFER_BLOCK_MS);
  history.delete(senderJid);
  userState.delete(senderJid);

  console.log(`🔇 ${senderJid} blocked until ${new Date(Date.now() + TRANSFER_BLOCK_MS).toISOString()}`);
}

// ─── Admin exports ────────────────────────────────────────────────────────────

export function liftBlackout(jid) {
  transferredAt.delete(jid);
  console.log(`✅ Blackout lifted for ${jid}`);
}

export function getBlackoutList() {
  const now = Date.now();
  return [...transferredAt.entries()].map(([jid, until]) => ({
    jid,
    expiresIn: `${((until - now) / 3_600_000).toFixed(1)}h`,
  }));
}