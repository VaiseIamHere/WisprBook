// WisprBook - Frontend Application Logic

const API_BASE = '';  // Same origin

// ─── State ──────────────────────────────────────────────────────────────────
let mediaRecorder = null;
let audioChunks = [];
let currentRecord = null;
let ledgerEntries = [];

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

// ─── Voice Recording ───────────────────────────────────────────────────────
recordBtn.addEventListener('click', startRecording);
stopBtn.addEventListener('click', stopRecording);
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

      // Add to local ledger display
      ledgerEntries.unshift(currentRecord);
      renderLedger();

      // Clear current record after delay
      setTimeout(() => {
        resultSection.classList.add('hidden');
        currentRecord = null;
      }, 1500);
    } else {
      showError('Failed to save: ' + (result.error || 'Unknown error'));
    }
  } catch (err) {
    showError('Network error: ' + err.message);
  }
}

function rejectTransaction() {
  resultSection.classList.add('hidden');
  currentRecord = null;
}

function retryRecording() {
  resultSection.classList.add('hidden');
  currentRecord = null;
  startRecording();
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
  speechSynthesis.speak(utterance);
}

// ─── Ledger Rendering ───────────────────────────────────────────────────────
function renderLedger() {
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

    return `
      <div class="ledger-entry">
        <div class="ledger-entry-left">
          <span class="ledger-name">${entry.customer_name}</span>
          <span class="ledger-items">${itemText}</span>
        </div>
        <div class="ledger-entry-right">
          <span class="ledger-amount">₹${entry.amount?.toLocaleString('en-IN')}</span>
          <div class="ledger-due">${dueText}</div>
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

loadLedger();
