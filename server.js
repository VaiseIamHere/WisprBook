// WisprBook - Voice-First Udhaar (Credit) & Bill Assistant
// Backend Server

import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { GoogleGenAI } from '@google/genai';
import { v4 as uuidv4 } from 'uuid';
import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

// Initialize Gemini client
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Configure multer for audio uploads
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => cb(null, `${Date.now()}-${file.originalname}`),
});
const upload = multer({ storage });

// In-memory ledger store (prototype)
const dataDir = path.join(__dirname, 'data');
const ledgerFile = path.join(dataDir, 'ledger.json');
const activityLogFile = path.join(dataDir, 'activity.log');

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

function loadLedger() {
  try {
    if (fs.existsSync(ledgerFile)) {
      const stored = JSON.parse(fs.readFileSync(ledgerFile, 'utf8'));
      return Array.isArray(stored) ? stored : [];
    }
  } catch (error) {
    console.error('Failed to load ledger:', error);
  }
  return [];
}

const ledger = loadLedger();
const accountsFile = path.join(dataDir, 'accounts.json');
let accounts = [];
try {
  accounts = fs.existsSync(accountsFile) ? JSON.parse(fs.readFileSync(accountsFile, 'utf8')) : [];
  if (!Array.isArray(accounts)) accounts = [];
} catch { accounts = []; }
for (const entry of ledger) {
  const name = String(entry.customer_name || '').trim();
  if (name && !['unknown', ''].includes(name.toLocaleLowerCase()) && !accounts.some(account => account.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
    accounts.push({ id: uuidv4(), name, created_at: entry.created_at || new Date().toISOString() });
  }
}
fs.writeFileSync(accountsFile, JSON.stringify(accounts, null, 2), 'utf8');

function getIndianDateInfo(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'long',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return {
    iso: `${values.year}-${values.month}-${values.day}`,
    weekday: values.weekday,
  };
}

function parseISODate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return null;
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return Number.isNaN(date.getTime()) ? null : date;
}

function toISODate(date) {
  return date.toISOString().split('T')[0];
}

function normalizeFutureReminder(record) {
  if (!record.reminder) return record;

  const today = getIndianDateInfo().iso;
  let reminderDate = parseISODate(record.due_date);

  if (!reminderDate) {
    const tomorrow = parseISODate(today);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    reminderDate = tomorrow;
  }

  const todayDate = parseISODate(today);
  while (reminderDate < todayDate) {
    reminderDate.setUTCDate(reminderDate.getUTCDate() + 7);
  }

  record.due_date = toISODate(reminderDate);
  record.reminder_at = `${record.due_date}T09:00:00+05:30`;
  return record;
}

function appendActivityLog(event) {
  const indian = getIndianDateInfo();
  const entry = {
    logged_at: new Date().toISOString(),
    log_date: indian.iso,
    log_time_zone: 'Asia/Kolkata',
    ...event,
  };
  fs.appendFileSync(activityLogFile, `${JSON.stringify(entry)}\n`, 'utf8');
}

// ─── JSON Schema for Udhaar Records ─────────────────────────────────────────
const udhaarSchema = {
  type: "object",
  properties: {
    is_ledger_related: { type: "boolean", description: "True for coherent Voice Ledger transaction or account-management requests" },
    is_gibberish: { type: "boolean", description: "True when speech is unintelligible or not a meaningful ledger request" },
    request_type: { type: "string", enum: ["transaction", "create_account", "delete_account", "other"], description: "Classify whether the user wants a ledger transaction, account creation, account deletion, or another request" },
    account_name: { type: "string", description: "Account name spoken for account creation or deletion" },
    customer_name: {
      type: "string",
      description: "Full name of the customer (as spoken, preserve original language script if possible)"
    },
    amount: {
      type: "number",
      description: "The credit/udhaar amount in INR (₹)"
    },
    items: {
      type: "array",
      description: "List of items purchased on credit",
      items: {
        type: "object",
        properties: {
          name: { type: "string", description: "Item name" },
          quantity: { type: "string", description: "Quantity with unit (e.g., '2 kg', '1 litre', '3 pieces')" },
          price: { type: "number", description: "Price of this item in INR if mentioned, otherwise 0" }
        },
        required: ["name"]
      }
    },
    due_date: {
      type: "string",
      description: "When the payment is due (ISO 8601 date string, or relative like 'Friday', 'next week'). Convert relative dates to ISO format based on today's date."
    },
    reminder: {
      type: "boolean",
      description: "Whether a reminder was requested"
    },
    reminder_method: {
      type: "string",
      enum: ["whatsapp", "sms", "call", "none"],
      description: "How the reminder should be sent"
    },
    transaction_type: {
      type: "string",
      enum: ["credit", "debit", "payment_received"],
      description: "Type of transaction: credit (udhaar given), debit (udhaar taken), payment_received (partial/full payment)"
    },
    notes: {
      type: "string",
      description: "Any additional notes or context from the voice input"
    },
    detected_language: {
      type: "string",
      enum: ["hindi", "english", "marathi", "mixed-hindi-english", "mixed-marathi-english", "mixed-hindi-marathi", "mixed"],
      description: "The primary language(s) detected in the voice input"
    },
    original_transcript: {
      type: "string",
      description: "The original transcribed text exactly as spoken"
    },
    confirmation_message: {
      type: "string",
      description: "A natural spoken confirmation message in the SAME language mix the user used. Keep it conversational and brief."
    }
  },
  required: ["is_ledger_related", "is_gibberish", "request_type", "account_name", "customer_name", "amount", "transaction_type", "original_transcript", "confirmation_message", "detected_language"]
};

// ─── API Routes ──────────────────────────────────────────────────────────────

// POST /api/process-voice - Process voice audio and extract udhaar data
app.post('/api/process-voice', upload.single('audio'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No audio file provided' });
    }

    console.log(`📎 Received audio: ${req.file.originalname} (${req.file.size} bytes, ${req.file.mimetype})`);

    // Read the audio file as base64
    const audioBuffer = fs.readFileSync(req.file.path);
    const audioBase64 = audioBuffer.toString('base64');

    // Determine MIME type
    let mimeType = req.file.mimetype;
    if (mimeType === 'audio/webm;codecs=opus' || mimeType === 'audio/webm') {
      mimeType = 'audio/webm';
    }

    const indianDate = getIndianDateInfo();
    const today = indianDate.iso;
    const dayOfWeek = indianDate.weekday;

    // Step 1: Send audio to Gemini for transcription + entity extraction
    console.log('🧠 Sending to Gemini for processing...');

    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash',
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: mimeType,
                data: audioBase64
              }
            },
            {
              text: `You are a voice assistant for Indian small business owners (kirana shops, plumbers, tailors, etc.) who track udhaar (credit) transactions.

Today's date is ${today} (${dayOfWeek}).

Listen to this audio carefully. The speaker may use Hindi, English, Marathi, or a MIX of these languages (code-switching is very common).

Your job:
0. Transcribe exactly what was said (preserve the original language mix).
1. Classify request_type as transaction, create_account, delete_account, or other. Phrases like "create an account for Mithai wala", "add Ganesh as a customer", or "naya khata banao" mean create_account. Phrases like "add 150 rupees to Ganesh's account" mean transaction. "Delete/remove the account for Mithai wala" means delete_account. Creating/deleting an account is a valid Voice Ledger request. Put the target account name in account_name.
2. Set is_ledger_related true for transaction and account requests; false for unrelated requests. Set is_gibberish true for unintelligible/no meaningful speech. Do not invent transaction details for unrelated or gibberish audio.
3. Extract transaction details only when request_type is transaction.
4. Generate a natural brief response in the SAME language style for transaction previews or account actions.

For relative dates like "Friday", "kal" (tomorrow), "parso" (day after), convert to actual ISO dates based on today (${today}, ${dayOfWeek}).

If the speaker says "udhaar" or "khata" or "credit", transaction_type is "credit".
If the speaker mentions payment received ("paisa aaya", "payment mila"), transaction_type is "payment_received".
Default transaction_type to "credit" if unclear.

IMPORTANT: The confirmation_message must feel natural and be in the same language mix the user spoke. For example:
- If user spoke Hinglish: "Ramesh Sharma ka ₹450 ka udhaar entry kar diya hai - 2 kilo atta aur tel. Friday ko reminder lagega. Confirm karein?"
- If user spoke Marathi-English: "Ramesh Sharma chya khatyat ₹450 udhaar add kela - 2 kilo atta aani tel. Friday la reminder. Confirm karaycha?"
- If user spoke English: "Added ₹450 credit for Ramesh Sharma - 2kg atta and oil. Reminder set for Friday. Confirm?"

Date rules are strict:
- Convert relative dates to the NEXT occurrence that is strictly in the future.
- On Sunday, "Saturday" means the following Saturday, never the previous Saturday.
- On the matching weekday, "today" or "aaj" means today, but named weekdays mean the next occurrence unless the speaker clearly asks for today.
- A reminder or due date must never be in the past.
- Always return due_date and reminder_at in ISO format.`
            }
          ]
        }
      ],
      config: {
        responseMimeType: 'application/json',
        responseSchema: udhaarSchema,
        thinkingConfig: {
          thinkingLevel: 'LOW'
        }
      }
    });

    const resultText = response.text;
    console.log('✅ Gemini response received');

    let parsed;
    try {
      parsed = JSON.parse(resultText);
    } catch (parseErr) {
      console.error('Failed to parse Gemini response:', resultText);
      return res.status(500).json({ error: 'Failed to parse AI response', raw: resultText });
    }

    if (!parsed.is_ledger_related || parsed.is_gibberish) {
      fs.unlinkSync(req.file.path);
      return res.json({ success: true, valid: false, is_gibberish: Boolean(parsed.is_gibberish), transcript: parsed.original_transcript || '', detected_language: parsed.detected_language || 'mixed' });
    }

    const spokenAccountName = String(parsed.account_name || parsed.customer_name || '').trim();
    if (parsed.request_type === 'create_account') {
      if (!spokenAccountName) {
        fs.unlinkSync(req.file.path);
        return res.json({ success: true, account_action: 'create_missing_name', detected_language: parsed.detected_language });
      }
      const existing = accounts.find(account => account.name.toLocaleLowerCase() === spokenAccountName.toLocaleLowerCase());
      if (existing) {
        fs.unlinkSync(req.file.path);
        return res.json({ success: true, account_action: 'already_exists', account_name: existing.name, detected_language: parsed.detected_language });
      }
      const account = { id: uuidv4(), name: spokenAccountName, created_at: new Date().toISOString() };
      accounts.push(account);
      fs.writeFileSync(accountsFile, JSON.stringify(accounts, null, 2), 'utf8');
      appendActivityLog({ event: 'account_created', account_id: account.id, account_name: account.name, source: 'voice' });
      fs.unlinkSync(req.file.path);
      return res.json({ success: true, account_action: 'created', account, detected_language: parsed.detected_language });
    }

    if (parsed.request_type === 'delete_account') {
      const account = accounts.find(item => item.name.toLocaleLowerCase() === spokenAccountName.toLocaleLowerCase());
      if (!account) {
        fs.unlinkSync(req.file.path);
        return res.json({ success: true, account_action: 'not_found', account_name: spokenAccountName, detected_language: parsed.detected_language });
      }
      let removedCount = 0;
      for (let index = ledger.length - 1; index >= 0; index--) {
        if (ledger[index].account_id === account.id || (!ledger[index].account_id && ledger[index].customer_name?.toLocaleLowerCase() === account.name.toLocaleLowerCase())) {
          ledger.splice(index, 1);
          removedCount++;
        }
      }
      accounts = accounts.filter(item => item.id !== account.id);
      fs.writeFileSync(accountsFile, JSON.stringify(accounts, null, 2), 'utf8');
      fs.writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2), 'utf8');
      appendActivityLog({ event: 'account_deleted', account_id: account.id, account_name: account.name, removed_entry_count: removedCount, source: 'voice' });
      fs.unlinkSync(req.file.path);
      return res.json({ success: true, account_action: 'deleted', account_name: account.name, removed_entry_count: removedCount, detected_language: parsed.detected_language });
    }

    if (parsed.request_type !== 'transaction') {
      fs.unlinkSync(req.file.path);
      return res.json({ success: true, valid: false, is_gibberish: false, detected_language: parsed.detected_language });
    }

    const matchingAccount = accounts.find(account => account.name.toLocaleLowerCase() === String(parsed.customer_name || '').trim().toLocaleLowerCase());
    if (!matchingAccount) {
      fs.unlinkSync(req.file.path);
      return res.json({ success: true, account_missing: true, account_name: String(parsed.customer_name || '').trim(), detected_language: parsed.detected_language });
    }

    // Add metadata
    parsed.id = uuidv4();
    parsed.created_at = new Date().toISOString();
    parsed.created_on = getIndianDateInfo().iso;
    parsed.time_zone = 'Asia/Kolkata';
    parsed.status = 'pending_confirmation';
    normalizeFutureReminder(parsed);

    appendActivityLog({
      event: 'voice_processed',
      record_id: parsed.id,
      customer_name: parsed.customer_name,
      amount: parsed.amount,
      original_transcript: parsed.original_transcript,
    });

    // Clean up uploaded file
    fs.unlinkSync(req.file.path);

    console.log(`📋 Extracted: ${parsed.customer_name}, ₹${parsed.amount}, ${parsed.transaction_type}`);

    res.json({
      success: true,
      data: parsed
    });

  } catch (error) {
    console.error('Error processing voice:', error);
    // Clean up file on error
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    res.status(500).json({ error: error.message || 'Failed to process voice input' });
  }
});

// Interpret a spoken response to the pending draft: accept, cancel, edit, or invalid.
app.post('/api/interpret-response', async (req, res) => {
  try {
    const { transcript, record } = req.body || {};
    if (!transcript || !record) return res.status(400).json({ error: 'Transcript and pending record are required' });
    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash',
      contents: `You are the voice interaction controller for a ledger app. Classify the user's reply to this pending ledger entry.\nPending entry: ${JSON.stringify(record)}\nUser reply: ${transcript}\nReturn JSON with action exactly one of accept, cancel, edit, invalid; language one of english, hindi, marathi, mixed; and for edit provide edit_instruction. Treat unrelated or unintelligible replies as invalid. Accept means approval, cancel means reject, edit means a clear correction or change request.`,
      config: { responseMimeType: 'application/json', responseSchema: { type: 'object', properties: { action: { type: 'string', enum: ['accept', 'cancel', 'edit', 'invalid'] }, language: { type: 'string', enum: ['english', 'hindi', 'marathi', 'mixed'] }, edit_instruction: { type: 'string' } }, required: ['action', 'language'] } }
    });
    const decision = JSON.parse(response.text);
    if (decision.action === 'edit') {
      const updated = await ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents: `Apply this spoken correction to the pending ledger entry. Preserve all unchanged fields. Update original_transcript by appending the correction and create a concise confirmation_message in ${decision.language}.\nCurrent entry: ${JSON.stringify(record)}\nCorrection: ${decision.edit_instruction || transcript}`,
        config: { responseMimeType: 'application/json', responseSchema: udhaarSchema }
      });
      decision.record = { ...record, ...JSON.parse(updated.text), id: record.id, created_at: record.created_at, created_on: record.created_on, status: 'pending_confirmation' };
      normalizeFutureReminder(decision.record);
    }
    res.json({ success: true, ...decision });
  } catch (error) {
    console.error('Error interpreting response:', error);
    res.status(500).json({ error: error.message || 'Failed to interpret response' });
  }
});

// POST /api/confirm - Confirm and save a transaction
app.post('/api/confirm', express.json(), (req, res) => {
  try {
    const record = req.body;
    if (!record || !record.id) {
      return res.status(400).json({ error: 'No record provided' });
    }

    const account = accounts.find(item => item.name.toLocaleLowerCase() === String(record.customer_name || '').trim().toLocaleLowerCase());
    if (!account) return res.status(409).json({ error: `Create an account for ${record.customer_name} before saving this entry.` });

    record.status = 'confirmed';
    record.account_id = account.id;
    record.confirmed_at = new Date().toISOString();
    record.confirmed_on = getIndianDateInfo().iso;
    record.time_zone = 'Asia/Kolkata';
    normalizeFutureReminder(record);
    ledger.push(record);
    fs.writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2), 'utf8');
    appendActivityLog({
      event: 'transaction_confirmed',
      record_id: record.id,
      customer_name: record.customer_name,
      amount: record.amount,
      due_date: record.due_date || null,
      reminder_at: record.reminder_at || null,
    });

    console.log(`✅ Confirmed: ${record.customer_name} - ₹${record.amount}`);

    res.json({
      success: true,
      message: 'Transaction confirmed and saved to ledger',
      data: record,
      ledger_size: ledger.length
    });
  } catch (error) {
    console.error('Error confirming:', error);
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/accounts', (req, res) => {
  res.json({ success: true, data: accounts.map(account => ({ ...account, entry_count: ledger.filter(entry => entry.account_id === account.id || (!entry.account_id && entry.customer_name?.toLocaleLowerCase() === account.name.toLocaleLowerCase())).length })) });
});

app.post('/api/accounts', express.json(), (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Account name is required' });
  const existing = accounts.find(account => account.name.toLocaleLowerCase() === name.toLocaleLowerCase());
  if (existing) return res.status(409).json({ error: 'An account with that name already exists.' });
  const account = { id: uuidv4(), name, created_at: new Date().toISOString() };
  accounts.push(account);
  fs.writeFileSync(accountsFile, JSON.stringify(accounts, null, 2), 'utf8');
  appendActivityLog({ event: 'account_created', account_id: account.id, account_name: account.name });
  res.status(201).json({ success: true, data: account });
});

app.delete('/api/accounts/:id', (req, res) => {
  const account = accounts.find(item => item.id === req.params.id);
  if (!account) return res.status(404).json({ error: 'Account not found' });
  const removedEntries = ledger.filter(entry => entry.account_id === account.id || (!entry.account_id && entry.customer_name?.toLocaleLowerCase() === account.name.toLocaleLowerCase()));
  for (let index = ledger.length - 1; index >= 0; index--) {
    if (ledger[index].account_id === account.id || (!ledger[index].account_id && ledger[index].customer_name?.toLocaleLowerCase() === account.name.toLocaleLowerCase())) ledger.splice(index, 1);
  }
  accounts = accounts.filter(item => item.id !== account.id);
  fs.writeFileSync(accountsFile, JSON.stringify(accounts, null, 2), 'utf8');
  fs.writeFileSync(ledgerFile, JSON.stringify(ledger, null, 2), 'utf8');
  appendActivityLog({ event: 'account_deleted', account_id: account.id, account_name: account.name, removed_entry_count: removedEntries.length });
  res.json({ success: true, removed_entry_count: removedEntries.length });
});

// GET /api/ledger - Get all confirmed transactions
app.get('/api/ledger', (req, res) => {
  res.json({ success: true, data: ledger, total: ledger.length });
});

// POST /api/generate-tts - Generate spoken confirmation using Gemini TTS
// For this prototype, TTS is handled client-side via Web Speech API.
// This endpoint is a placeholder for future server-side TTS with Gemini 3.8 TTS.
app.post('/api/generate-tts', express.json(), async (req, res) => {
  const { text } = req.body;
  if (!text) {
    return res.status(400).json({ error: 'No text provided' });
  }
  // Fallback to browser speech synthesis
  res.json({
    success: true,
    audio: null,
    fallback_text: text,
    message: 'Using browser speech synthesis for prototype'
  });
});

// Start server
app.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════════════╗
║          🎙️  WisprBook - Voice Udhaar           ║
║          Server running on port ${PORT}            ║
║          http://localhost:${PORT}                  ║
╚══════════════════════════════════════════════════╝
  `);
});
