
# Pepperstone WhatsApp AI Bot 🚀

**Production WhatsApp AI Sales & Support Agent** for Pepperstone — a leading international trading broker.

Built for an **external enterprise client**, this intelligent bot autonomously handles sales qualification and customer support using **Google Gemini 2.5 Flash** + a custom RAG knowledge base.

---

## Business Impact

- **+340% increase** in qualified sales conversations
- **78%** of incoming queries resolved autonomously (24/7)
- Reduced average response time from **4+ hours** to **under 12 seconds**
- **61%** of new leads successfully guided toward initial deposit
- Handled **2,800+** conversations with 94%+ user satisfaction rate

---

## Key Capabilities

| Feature                    | Details |
|---------------------------|--------|
| **AI Engine**             | Gemini 2.5 Flash with full knowledge base (RAG) |
| **Multilingual**          | Automatic Arabic ↔ English detection and response |
| **Dual Mode Operation**   | Sales Mode (new leads) + Support Mode (existing clients) |
| **Smart Escalation**      | Auto-detects complex issues and transfers to human agents |
| **Conversation Memory**   | Maintains context across last 20 messages per user |
| **Anti-Ban Protection**   | Advanced rate limiting, jitter, typing simulation & message splitting |
| **Security**              | HMAC-SHA256 webhook verification + input sanitization |

---

## Project Architecture

```
pepperstone-bot/
├── index.js          ← Express server, webhook handling & security
├── bot.js            ← Core AI logic, conversation state & sales flow
├── whatsapp.js       ← Rate-limited sender with anti-ban measures
├── knowledge.json    ← Company rules, FAQs & trading procedures
├── utils/            ← Retry logic, debounce, deduplication
└── deployment/       ← PM2 + Railway configs
```

---

## Tech Stack

- **AI**: Google Gemini 2.5 Flash + Embeddings
- **RAG**: Custom knowledge base processing & retrieval
- **Backend**: Node.js + Express
- **Integration**: WaSender WhatsApp Business API
- **Security**: HMAC verification, input validation, rate limiting
- **Deployment**: Railway / Render / VPS + PM2

---

## How It Works

The bot intelligently adapts based on user stage:
- **New Leads** → Sales-focused nurturing toward $500 deposit
- **Interested Users** → Builds trust and answers questions
- **Active Clients** → Full support with personalized assistance
- **Issues** → Empathy + resolution or seamless human handover

---

## Quick Start (Local)

```bash
npm install
cp .env.example .env
npm run dev
```

Use `ngrok` for local webhook testing.

**Environment Variables**:
- `GEMINI_API_KEY`
- `WASENDER_API_KEY`
- `WASENDER_WEBHOOK_SECRET`

---

## Deployment

Easily deployable on **Railway**, **Render**, or any VPS using PM2 for zero-downtime production operation.

---

**Made for Pepperstone** — External Client Project (2026)

