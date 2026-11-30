// WisprBook - Frontend Application Logic

// Flask is the primary API server. This also keeps the UI connected to Flask
// when it is opened from the optional legacy Node frontend server.
const API_BASE = window.WISPRBOOK_API_BASE || `${window.location.protocol === 'https:' ? 'https:' : 'http:'}//${window.location.hostname || 'localhost'}:5000`;

// ─── State ──────────────────────────────────────────────────────────────────
let mediaRecorder = null;
let audioChunks = [];
let currentRecord = null;
let ledgerEntries = [];
let accounts = [];
let selectedAccountId = null;
let confirmationRecognition = null;
let confirmationListening = false;

// ─── DOM Elements ───────────────────────────────────────────────────────────
const idleState = document.getElementById('idle-state');
const recordingState = document.getElementById('recording-state');
const processingState = document.getElementById('processing-state');
const resultSection = document.getElementById('result-section');
const recordBtn = document.getElementById('record-btn');
const stopBtn = document.getElementById('stop-btn');
const confirmBtn = document.getElementById('confirm-btn');
const rejectBtn = document.getElementById('reject-btn');
const retryBtn = document.getElementById('retry-btn');
const speakBtn = document.getElementById('speak-confirm-btn');
const confirmationMsg = document.getElementById('confirmation-message');
const recordFields = document.getElementById('record-fields');
const jsonOutput = document.getElementById('json-output');
const languageDetected = document.getElementById('language-detected');
const ledgerList = document.getElementById('ledger-list');
const ledgerCount = document.getElementById('ledger-count');
const errorToast = document.getElementById('error-toast');
const errorText = document.getElementById('error-text');
const voiceConfirmationStatus = document.getElementById('voice-confirmation-status');

// ─── Voice Recording ───────────────────────────────────────────────────────
recordBtn.addEventListener('click', startRecording);
stopBtn.addEventListener('click', () => {
  if (confirmationListening && confirmationRecognition) {
    stopVoiceConfirmation();
    return sayAndFinish('Stopped listening. This entry was not saved.');
  }
  stopRecording();
});
confirmBtn.addEventListener('click', confirmTransaction);
rejectBtn.addEventListener('click', rejectTransaction);
retryBtn.addEventListener('click', retryRecording);
speakBtn.addEventListener('click', speakConfirmation);

async function startRecording() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        sampleRate: 16000,
        echoCancellation: true,
        noiseSuppression: true,
      }
    });

    // Determine best supported mime type
    const mimeTypes = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/mp4',
    ];

    let selectedType = '';
    for (const type of mimeTypes) {
      if (MediaRecorder.isTypeSupported(type)) {
        selectedType = type;
        break;
      }
    }

    if (!selectedType) {
      showError('Your browser does not support audio recording.');
      return;
    }

    audioChunks = [];
    mediaRecorder = new MediaRecorder(stream, { mimeType: selectedType });

    mediaRecorder.ondataavailable = (event) => {
      if (event.data.size > 0) {
        audioChunks.push(event.data);
      }
    };

    mediaRecorder.onstop = () => {
      // Stop all tracks
      stream.getTracks().forEach(track => track.stop());
      processAudio();
    };

    mediaRecorder.start(100); // Collect data every 100ms
    setState('recording');

  } catch (err) {
    if (err.name === 'NotAllowedError') {
      showError('Microphone access denied. Please allow microphone access and try again.');
    } else {
      showError('Could not start recording: ' + err.message);
    }
    console.error('Recording error:', err);
  }
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    mediaRecorder.stop();
  }
}

async function processAudio() {
  setState('processing');

  try {
    const audioBlob = new Blob(audioChunks, { type: mediaRecorder.mimeType });

    // Create FormData with audio
    const formData = new FormData();
    const extension = mediaRecorder.mimeType.includes('webm') ? 'webm' :
                      mediaRecorder.mimeType.includes('ogg') ? 'ogg' : 'mp4';
    formData.append('audio', audioBlob, `recording.${extension}`);

    // Send to backend
    const response = await fetch(`${API_BASE}/api/process-voice`, {
      method: 'POST',
      body: formData,
    });

    if (!response.ok) {
      const err = await response.json().catch(() => ({ error: 'Server error' }));
      throw new Error(err.error || `HTTP ${response.status}`);
    }

    const result = await response.json();

    if (result.success && result.valid === false) {
      const message = result.is_gibberish
        ? 'Sorry, I could not understand that. Please start again and tell me a ledger entry.'
        : 'This app can help with ledger entries. Please tell me a customer, amount, or payment to record.';
      sayAndFinish(message, result.detected_language);
      return;
    }

    if (result.success && result.account_missing) {
      const name = result.account_name || 'that customer';
      const message = result.detected_language?.includes('hindi')
        ? `${name} ka account maujood nahi hai. Entry jodne se pehle pehle account banaiye.`
        : result.detected_language?.includes('marathi')
          ? `${name} che account nahi. Entry jodnyapurvi account tayar kara.`
          : `There is no account for ${name}. Please create that account first, then try adding the entry again.`;
      sayAndFinish(message, result.detected_language);
      return;
    }

    if (result.success && result.account_action) {
      const name = result.account?.name || result.account_name || '';
      const lang = result.detected_language;
      const localized = lang?.includes('hindi')
        ? { created: `${name} ka account bana diya.`, already_exists: `${name} ka account pehle se hai.`, deleted: `${name} ka account aur uski entries delete kar di.`, not_found: `${name} ka account nahi mila.`, create_missing_name: 'Account ka naam samajh nahi aaya. Dobara boliye.' }
        : lang?.includes('marathi')
          ? { created: `${name} che account tayar kele.`, already_exists: `${name} che account aadhich aahe.`, deleted: `${name} che account ani tyatil entries delete kelya.`, not_found: `${name} che account sapadle nahi.`, create_missing_name: 'Account che naav samajle nahi. Punha bola.' }
          : { created: `Created the ${name} account.`, already_exists: `An account for ${name} already exists.`, deleted: `Deleted the ${name} account and its ledger entries.`, not_found: `There is no account for ${name}.`, create_missing_name: 'I did not catch the account name. Please say it again.' };
      loadAccounts();
      if (result.account_action === 'deleted') loadLedger();
      sayAndFinish(localized[result.account_action] || 'Account request completed.', lang);
      return;
    }

    if (!result.success) {
      throw new Error(result.error || 'Processing failed');
    }

    currentRecord = result.data;
    displayResult(currentRecord);

  } catch (err) {
    console.error('Processing error:', err);
    showError(err.message || 'Failed to process audio');
    setState('idle');
  }
}

// ─── Display Results ────────────────────────────────────────────────────────
function displayResult(data) {
  // Show result section
  resultSection.classList.remove('hidden');

  // Confirmation message
  confirmationMsg.textContent = data.confirmation_message;

  // Language badge
  const lang = data.detected_language || 'unknown';
  languageDetected.textContent = formatLanguage(lang);
  languageDetected.className = 'badge ' + getLanguageClass(lang);

  // Build record fields
  recordFields.innerHTML = '';

  addField('Customer', data.customer_name, 'name');
  addField('Amount', `₹${data.amount?.toLocaleString('en-IN')}`, 'amount');

  if (data.items && data.items.length > 0) {
    const itemsHtml = data.items.map(item => {
      let text = item.name;
      if (item.quantity) text = `${item.quantity} ${text}`;
      if (item.price) text += ` (₹${item.price})`;
      return `<li>${text}</li>`;
    }).join('');
    addFieldHtml('Items', `<ul class="items-list">${itemsHtml}</ul>`);
  }

  addField('Type', formatType(data.transaction_type));

  if (data.due_date) {
    addField('Due Date', formatDate(data.due_date));
  }

  if (data.reminder) {
    addField('Reminder', `✅ ${data.reminder_method || 'Set'}`);
  }

  if (data.original_transcript) {
    addField('Transcript', `"${data.original_transcript}"`);
  }

  if (data.notes) {
    addField('Notes', data.notes);
  }

  // JSON output
  const cleanJson = { ...data };
  delete cleanJson.id;
  delete cleanJson.created_at;
  delete cleanJson.status;
  jsonOutput.textContent = JSON.stringify(cleanJson, null, 2);

  // Reset confirmation card state
  document.querySelector('.confirmation-card').classList.remove('confirmed');
  voiceConfirmationStatus.textContent = 'Voice confirmation starts after the message is spoken.';

  setState('idle');

  // Scroll to result
  resultSection.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // Auto-speak confirmation
  setTimeout(() => speakConfirmation(), 500);
}

function addField(label, value, className = '') {
  const div = document.createElement('div');
  div.className = 'field';
  div.innerHTML = `
    <span class="field-label">${label}</span>
    <span class="field-value ${className}">${value}</span>
  `;
  recordFields.appendChild(div);
}

function addFieldHtml(label, html) {
  const div = document.createElement('div');
  div.className = 'field';
  div.innerHTML = `
    <span class="field-label">${label}</span>
    <div class="field-value">${html}</div>
  `;
  recordFields.appendChild(div);
}

// ─── Actions ────────────────────────────────────────────────────────────────
async function confirmTransaction() {
  if (!currentRecord) return;
  stopVoiceConfirmation();

  try {
    const response = await fetch(`${API_BASE}/api/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(currentRecord),
    });

    const result = await response.json();

    if (result.success) {
      // Visual feedback
      document.querySelector('.confirmation-card').classList.add('confirmed');
      currentRecord = result.data;

      // Add to local ledger display
      ledgerEntries.unshift(result.data);
      renderLedger();
      loadAccounts();

      sayAndFinish('Entry saved to your ledger.', result.data.detected_language);

    } else {
      sayAndFinish(result.error || 'The entry could not be saved.', currentRecord?.detected_language);
    }
  } catch (err) {
    showError('Network error: ' + err.message);
  }
}

function rejectTransaction() {
  stopVoiceConfirmation();
  sayAndFinish('Entry cancelled. Nothing was saved.', currentRecord?.detected_language);
}

function retryRecording() {
  stopVoiceConfirmation();
  resultSection.classList.add('hidden');
  currentRecord = null;
  startRecording();
}

function stopVoiceConfirmation() {
  if (confirmationRecognition) {
    confirmationRecognition.abort();
    confirmationRecognition = null;
  }
  confirmationListening = false;
}

function speakConfirmation() {
  if (!currentRecord?.confirmation_message) return;

  // Use browser TTS as primary (works offline and is instant)
  const utterance = new SpeechSynthesisUtterance(currentRecord.confirmation_message);

  // Detect language and set voice
  const lang = currentRecord.detected_language || '';
  if (lang.includes('hindi') || lang.includes('mixed')) {
    utterance.lang = 'hi-IN';
  } else if (lang.includes('marathi')) {
    utterance.lang = 'mr-IN';
  } else {
    utterance.lang = 'en-IN';
  }

  utterance.rate = 0.95;
  utterance.pitch = 1;

  speechSynthesis.cancel(); // Stop any ongoing speech
  utterance.onend = () => startVoiceConfirmation();
  utterance.onerror = () => startVoiceConfirmation();
  speechSynthesis.speak(utterance);
}

function startVoiceConfirmation() {
  if (!currentRecord || confirmationListening) return;

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    voiceConfirmationStatus.textContent = 'Voice confirmation is unavailable in this browser. Use the buttons below.';
    return;
  }

  confirmationRecognition = new SpeechRecognition();
  confirmationRecognition.continuous = false;
  confirmationRecognition.interimResults = false;
  confirmationRecognition.lang = getRecognitionLanguage();

  confirmationRecognition.onstart = () => {
    confirmationListening = true;
    setState('recording');
    voiceConfirmationStatus.textContent = 'Listening: say "confirm", "haan", "yes", or "cancel".';
  };

  confirmationRecognition.onresult = (event) => {
    const transcript = event.results[0][0].transcript.trim();
    voiceConfirmationStatus.textContent = `Heard: "${transcript}"`;
    handleVoiceConfirmation(transcript);
  };

  confirmationRecognition.onerror = (event) => {
    confirmationListening = false;
    if (event.error === 'no-speech') {
      voiceConfirmationStatus.textContent = 'No voice heard. Listening again…';
      setTimeout(startVoiceConfirmation, 500);
    } else if (event.error !== 'aborted') {
      voiceConfirmationStatus.textContent = 'Could not hear the confirmation. Use the buttons below.';
    }
  };

  confirmationRecognition.onend = () => {
    confirmationListening = false;
    if (currentRecord) setState('idle');
  };

  try {
    confirmationRecognition.start();
  } catch (error) {
    confirmationListening = false;
    voiceConfirmationStatus.textContent = 'Could not start voice confirmation. Use the buttons below.';
  }
}

async function handleAgentResponse(transcript) {
  if (!currentRecord) return;
  try {
    const response = await fetch(`${API_BASE}/api/interpret-response`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript, record: currentRecord }),
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || 'Could not understand reply');
    if (result.action === 'accept') return confirmTransaction();
    if (result.action === 'cancel') return sayAndFinish(exitMessage('cancel', result.language), result.language);
    if (result.action === 'edit' && result.record) {
      currentRecord = result.record;
      return displayResult(currentRecord);
    }
    sayAndFinish(exitMessage('invalid', result.language), result.language);
  } catch (error) {
    sayAndFinish('I could not understand that reply, so I am closing without saving.');
  }
}

function exitMessage(action, language) {
  if (language === 'hindi') return action === 'cancel' ? 'Entry radd kar di. Kuch save nahi hua.' : 'Yeh ledger entry nahi lagi. Bina save kiye band kar raha hoon.';
  if (language === 'marathi') return action === 'cancel' ? 'Entry radd keli. Kahi save kele nahi.' : 'He ledger entry vatat nahi. Save na karta thambat aahe.';
  return action === 'cancel' ? 'Entry cancelled. Nothing was saved.' : 'That did not sound like a ledger response, so I am closing without saving.';
}

function sayAndFinish(message, language = currentRecord?.detected_language) {
  stopVoiceConfirmation();
  const finish = () => { resultSection.classList.add('hidden'); currentRecord = null; setState('idle'); };
  if (!('speechSynthesis' in window)) return finish();
  const utterance = new SpeechSynthesisUtterance(message);
  utterance.lang = language?.includes('hindi') || language === 'mixed' ? 'hi-IN' : language?.includes('marathi') ? 'mr-IN' : 'en-IN';
  utterance.onend = finish;
  utterance.onerror = finish;
  speechSynthesis.cancel();
  speechSynthesis.speak(utterance);
}

function getRecognitionLanguage() {
  const lang = currentRecord?.detected_language || '';
  if (lang.includes('marathi')) return 'mr-IN';
  if (lang.includes('hindi') || lang.includes('mixed')) return 'hi-IN';
  return 'en-IN';
}

function handleVoiceConfirmation(transcript) {
  handleAgentResponse(transcript);
  return;
  const text = transcript.toLowerCase();
  const confirmWords = [
    'confirm', 'yes', 'haan', 'han', 'हां', 'हाँ', 'ठीक', 'ठीक आहे', 'हो', 'save',
  ];
  const rejectWords = [
    'cancel', 'no', 'nahi', 'nahin', 'नहीं', 'नको', 'रद्द',
  ];
  const retryWords = ['retry', 'again', 'dobara', 'फिर', 'पुन्हा'];

  if (retryWords.some(word => text.includes(word))) {
    retryRecording();
  } else if (confirmWords.some(word => text.includes(word))) {
    confirmTransaction();
  } else if (rejectWords.some(word => text.includes(word))) {
    rejectTransaction();
  } else {
    voiceConfirmationStatus.textContent = `Heard "${transcript}", but no action matched. Say confirm or cancel.`;
  }
}

// ─── Ledger Rendering ───────────────────────────────────────────────────────
function renderLedger() {
  renderSelectedAccount();
  if (ledgerEntries.length === 0) {
    ledgerList.innerHTML = `
      <div class="empty-ledger">
        <span class="empty-icon">📝</span>
        <p>No entries yet. Start by speaking a transaction above!</p>
      </div>
    `;
    ledgerCount.textContent = '0 entries';
    return;
  }

  ledgerCount.textContent = `${ledgerEntries.length} entr${ledgerEntries.length === 1 ? 'y' : 'ies'}`;

  ledgerList.innerHTML = ledgerEntries.map(entry => {
    const itemText = entry.items?.map(i => {
      let t = i.name;
      if (i.quantity) t = `${i.quantity} ${t}`;
      return t;
    }).join(', ') || '';

    const dueText = entry.due_date ? `Due: ${formatDate(entry.due_date)}` : '';
    const createdText = entry.confirmed_on || entry.created_on
      ? `Saved: ${formatDate(entry.confirmed_on || entry.created_on)}`
      : '';

    return `
      <div class="ledger-entry">
        <div class="ledger-entry-left">
          <span class="ledger-name">${entry.customer_name}</span>
          <span class="ledger-items">${itemText}</span>
        </div>
        <div class="ledger-entry-right">
          <span class="ledger-amount">₹${entry.amount?.toLocaleString('en-IN')}</span>
          <div class="ledger-due">${dueText}</div>
          <div class="ledger-created">${createdText}</div>
        </div>
      </div>
    `;
  }).join('');
}

// ─── UI State Machine ───────────────────────────────────────────────────────
function setState(state) {
  idleState.classList.remove('active');
  recordingState.classList.remove('active');
  processingState.classList.remove('active');

  switch (state) {
    case 'idle':
      idleState.classList.add('active');
      break;
    case 'recording':
      recordingState.classList.add('active');
      break;
    case 'processing':
      processingState.classList.add('active');
      break;
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────
function formatLanguage(lang) {
  const map = {
    'hindi': 'Hindi',
    'english': 'English',
    'marathi': 'Marathi',
    'mixed-hindi-english': 'Hindi + English',
    'mixed-marathi-english': 'Marathi + English',
    'mixed-hindi-marathi': 'Hindi + Marathi',
    'mixed': 'Mixed',
  };
  return map[lang] || lang;
}

function getLanguageClass(lang) {
  if (lang.includes('mixed')) return 'mixed';
  if (lang.includes('hindi')) return 'hindi';
  if (lang.includes('marathi')) return 'marathi';
  if (lang.includes('english')) return 'english';
  return '';
}

function formatType(type) {
  const map = {
    'credit': '📤 Credit (Udhaar)',
    'debit': '📥 Debit',
    'payment_received': '💰 Payment Received',
  };
  return map[type] || type;
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  try {
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return dateStr;
    return date.toLocaleDateString('en-IN', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return dateStr;
  }
}

function showError(msg) {
  errorText.textContent = msg;
  errorToast.classList.remove('hidden');
  setTimeout(() => {
    errorToast.classList.add('hidden');
  }, 5000);
}

// ─── Load existing ledger on startup ────────────────────────────────────────
async function loadLedger() {
  try {
    const response = await fetch(`${API_BASE}/api/ledger`);
    const result = await response.json();
    if (result.success && result.data) {
      ledgerEntries = result.data;
      renderLedger();
    }
  } catch {
    // Silent fail on initial load
  }
}

async function loadAccounts() {
  try {
    const response = await fetch(`${API_BASE}/api/accounts`);
    const result = await response.json();
    if (!result.success) return;
    accounts = result.data;
    if (!accounts.some(account => account.id === selectedAccountId)) selectedAccountId = accounts[0]?.id || null;
    renderAccounts();
  } catch { showError('Could not load accounts.'); }
}

function renderAccounts() {
  const list = document.getElementById('account-list');
  list.innerHTML = accounts.length ? accounts.map(account => `
    <button class="account-row ${account.id === selectedAccountId ? 'selected' : ''}" data-account-id="${account.id}">
      <span class="folder-icon">▰</span><span class="account-row-name">${escapeHtml(account.name)}</span><span class="account-row-count">${account.entry_count}</span>
    </button>`).join('') : '<p class="empty-ledger">No accounts yet. Add one to get started.</p>';
  list.querySelectorAll('[data-account-id]').forEach(button => button.addEventListener('click', () => {
    selectedAccountId = button.dataset.accountId;
    renderAccounts();
  }));
  const selected = accounts.find(account => account.id === selectedAccountId);
  document.getElementById('selected-account-name').textContent = selected?.name || 'Choose an account';
  const deleteButton = document.getElementById('delete-account-btn');
  deleteButton.classList.toggle('hidden', !selected);
  renderSelectedAccount();
}

function renderSelectedAccount() {
  const selected = accounts.find(account => account.id === selectedAccountId);
  const container = document.getElementById('account-entries');
  if (!selected) { container.innerHTML = '<p class="empty-ledger">Select an account to view its entries.</p>'; return; }
  const entries = ledgerEntries.filter(entry => entry.account_id === selected.id || (!entry.account_id && entry.customer_name?.toLocaleLowerCase() === selected.name.toLocaleLowerCase()));
  container.innerHTML = entries.length ? entries.slice().reverse().map(entry => `
    <article class="entry-file">
      <div class="entry-file-top"><strong>${escapeHtml(entry.transaction_type || 'entry').replaceAll('_', ' ')}</strong><span class="entry-kind ${escapeHtml(entry.transaction_type || 'credit')}">${escapeHtml(entry.transaction_type || 'credit')}</span></div>
      <div class="entry-file-amount">₹${Number(entry.amount || 0).toLocaleString('en-IN')}</div>
      <div class="entry-file-meta">${escapeHtml((entry.items || []).map(item => `${item.quantity || ''} ${item.name}`).join(', ') || entry.notes || entry.original_transcript || '')}</div>
      <div class="entry-file-date">${formatDate(entry.confirmed_on || entry.created_on || '')}</div>
    </article>`).join('') : '<p class="empty-ledger">This account has no entries yet.</p>';
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

document.getElementById('add-account-btn').addEventListener('click', async () => {
  const name = window.prompt('Account name');
  if (!name?.trim()) return;
  try {
    const response = await fetch(`${API_BASE}/api/accounts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    selectedAccountId = result.data.id;
    await loadAccounts();
  } catch (error) { showError(error.message || 'Could not create account.'); }
});

document.getElementById('delete-account-btn').addEventListener('click', async () => {
  const selected = accounts.find(account => account.id === selectedAccountId);
  if (!selected || !window.confirm(`Delete “${selected.name}” and all of its ledger entries? This cannot be undone.`)) return;
  try {
    const response = await fetch(`${API_BASE}/api/accounts/${encodeURIComponent(selected.id)}`, { method: 'DELETE' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    ledgerEntries = ledgerEntries.filter(entry => entry.account_id !== selected.id && entry.customer_name?.toLocaleLowerCase() !== selected.name.toLocaleLowerCase());
    renderLedger();
    selectedAccountId = null;
    await loadAccounts();
  } catch (error) { showError(error.message || 'Could not delete account.'); }
});

loadLedger();
loadAccounts();
