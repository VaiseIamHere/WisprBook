# 📒 WisprBook — Voice-First Udhaar (Credit) & Bill Assistant

A prototype voice-first assistant for Indian small business owners (kirana shops, plumbers, tailors) to log udhaar (credit) transactions by speaking naturally in Hindi, English, Marathi, or any mix.

## 🎯 What It Does

**Speak → Extract → Confirm → Record**

1. **Speak naturally** (code-switched): *"Ramesh Sharma ke khate mein 450 rupaye likh do — 2 kilo atta aur tel — aur Friday ka reminder laga do."*
2. **AI extracts** entities: Customer, Amount, Items, Due Date, Reminder
3. **Confirms in your language**: *"Ramesh Sharma, 450 rupees udhaar, due Friday. Confirm?"*
4. **Shows structured JSON** and saves to ledger

## 🛠️ Tech Stack

| Layer | Technology |
|-------|-----------|
| Frontend | Vanilla HTML/CSS/JS, MediaRecorder API |
| Backend | Node.js + Express |
| AI Engine | Gemini 3.8 Flash (audio understanding + structured output) |
| Voice Input | Browser MediaRecorder (WebM/Opus) |
| Voice Output | Browser Web Speech API (TTS) |
| Confirmation | Browser Speech Recognition with button fallback |
| Persistence | JSON ledger and dated activity log |

## 🚀 Setup

### 1. Get a Gemini API Key
Get your API key from [Google AI Studio](https://aistudio.google.com/apikey).

### 2. Configure Environment
```bash
cp .env.example .env
# Edit .env and add your GEMINI_API_KEY
```

### 3. Install & Run
```bash
pnpm install
pnpm start
```

### 4. Open in Browser
Navigate to [http://localhost:3000](http://localhost:3000)

> ⚠️ Microphone access requires HTTPS or `localhost`. Use `localhost` for development.

## 📋 JSON Schema

Each voice transaction is extracted into this structure:

```json
{
  "customer_name": "Ramesh Sharma",
  "amount": 450,
  "items": [
    { "name": "atta", "quantity": "2 kg" },
    { "name": "tel (oil)", "quantity": "" }
  ],
  "due_date": "2026-12-05",
  "reminder": true,
  "reminder_method": "whatsapp",
  "transaction_type": "credit",
  "notes": "",
  "detected_language": "mixed-hindi-english",
  "original_transcript": "Ramesh Sharma ke khate mein 450 rupaye likh do, 2 kilo atta aur tel, aur Friday ka reminder laga do",
  "confirmation_message": "Ramesh Sharma ka ₹450 udhaar add kiya — 2 kilo atta aur tel. Friday ko reminder lagega. Confirm karein?"
}
```

## 🗂️ Project Structure

```
WisprBook/
├── server.js          # Express backend + Gemini API integration
├── package.json
├── .env.example       # Environment template
├── .env               # Your API key (not committed)
├── public/
│   ├── index.html     # Main UI
│   ├── style.css      # Dark theme styles
│   └── app.js         # Frontend voice + UI logic
├── data/
│   ├── ledger.json    # Confirmed ledger persistence
│   └── activity.log   # Dated voice and confirmation events
└── README.md
```

## 🌐 API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/process-voice` | Upload audio → returns structured JSON |
| `POST` | `/api/confirm` | Confirm & save transaction to ledger |
| `GET`  | `/api/ledger` | Get all confirmed transactions |
| `POST` | `/api/generate-tts` | (Placeholder) Server-side TTS |

## 🎤 Supported Languages

- **Hindi** (हिंदी)
- **English**
- **Marathi** (मराठी)
- **Code-switched** mixes (Hinglish, Marathlish, Hindi-Marathi, etc.)

## 📝 License

See [LICENSE](LICENSE) file.
