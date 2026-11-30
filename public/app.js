// WisprBook voice-first frontend. Every spoken turn uses the stateful Flask API.
const API_BASE = window.WISPRBOOK_API_BASE || `${window.location.protocol === 'https:' ? 'https:' : 'http:'}//${window.location.hostname || 'localhost'}:5000`;

let mediaRecorder = null;
let audioChunks = [];
let currentRecord = null;
let ledgerEntries = [];
let accounts = [];
let selectedAccountId = null;
let conversationSessionId = null;
let conversationActive = false;
let discardNextAudio = false;
let speechTurn = 0;
let pendingAccountConfirmation = false;
let conversationEpoch = 0;
const TERMINAL_CONVERSATION_ACTIONS = new Set([
  'saved', 'account_created', 'account_deleted', 'cancelled', 'unrelated',
]);

const idleState = document.getElementById('idle-state');
const recordingState = document.getElementById('recording-state');
const processingState = document.getElementById('processing-state');
const resultSection = document.getElementById('result-section');
const recordBtn = document.getElementById('record-btn');
const stopBtn = document.getElementById('stop-btn');
const confirmBtn = document.getElementById('confirm-btn');
const rejectBtn = document.getElementById('reject-btn');
const confirmationMsg = document.getElementById('confirmation-message');
const recordFields = document.getElementById('record-fields');
const jsonOutput = document.getElementById('json-output');
const languageDetected = document.getElementById('language-detected');
const ledgerList = document.getElementById('ledger-list');
const ledgerCount = document.getElementById('ledger-count');
const errorToast = document.getElementById('error-toast');
const errorText = document.getElementById('error-text');
const voiceConfirmationStatus = document.getElementById('voice-confirmation-status');
const resetAppBtn = document.getElementById('reset-app-btn');

recordBtn.addEventListener('click', () => startRecording({ automatic: false }));
stopBtn.addEventListener('click', stopRecording);
confirmBtn.addEventListener('click', () => sendTextTurn(
  pendingAccountConfirmation ? 'Yes, create the pending account.' : 'Yes, confirm the pending entry.',
));
rejectBtn.addEventListener('click', () => sendTextTurn(
  pendingAccountConfirmation ? 'No, cancel the pending account.' : 'No, cancel the pending entry.',
));
resetAppBtn.addEventListener('click', resetApplication);

async function resetApplication() {
  const confirmed = window.confirm('This will permanently delete all accounts, ledger entries, activity history, and active conversations. Continue?');
  if (!confirmed) return;

  resetAppBtn.disabled = true;
  conversationEpoch++;
  conversationActive = false;
  speechTurn++;
  discardNextAudio = true;
  if (mediaRecorder?.state === 'recording') mediaRecorder.stop();
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  setState('idle');
  voiceConfirmationStatus.textContent = 'Resetting saved data and conversations…';

  try {
    const response = await fetch(`${API_BASE}/api/reset`, { method: 'POST' });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || `HTTP ${response.status}`);

    conversationSessionId = null;
    currentRecord = null;
    pendingAccountConfirmation = false;
    ledgerEntries = [];
    accounts = [];
    selectedAccountId = null;
    confirmBtn.querySelector('span').textContent = 'Confirm';
    rejectBtn.querySelector('span').textContent = 'Cancel';
    resultSection.classList.add('hidden');
    renderLedger();
    renderAccounts();
    voiceConfirmationStatus.textContent = 'All data and conversations have been reset.';
    setState('idle');
  } catch (error) {
    showError(error.message || 'Could not reset the application.');
    voiceConfirmationStatus.textContent = 'Reset failed. Your saved data is unchanged.';
  } finally {
    resetAppBtn.disabled = false;
    discardNextAudio = false;
  }
}

async function startRecording({ automatic = false } = {}) {
  if (mediaRecorder?.state === 'recording') return;
  if (!conversationSessionId) conversationSessionId = createSessionId();
  conversationActive = true;

  let stream;
  let audioContext;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, sampleRate: 16000, echoCancellation: true, noiseSuppression: true },
    });
    const mimeType = [
      'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4',
    ].find(type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) throw new Error('This browser does not support audio recording.');

    audioChunks = [];
    const recorder = new MediaRecorder(stream, { mimeType });
    mediaRecorder = recorder;
    recorder.ondataavailable = event => {
      if (event.data.size) audioChunks.push(event.data);
    };
    recorder.onstop = () => {
      const audio = new Blob(audioChunks, { type: recorder.mimeType });
      const discarded = discardNextAudio;
      discardNextAudio = false;
      audioChunks = [];
      if (mediaRecorder === recorder) mediaRecorder = null;
      stream.getTracks().forEach(track => track.stop());
      if (audioContext && audioContext.state !== 'closed') audioContext.close().catch(() => {});
      if (discarded) return;
      if (audio.size) processAudio(audio, recorder.mimeType);
      else if (conversationActive) setTimeout(() => startRecording({ automatic: true }), 250);
    };

    recorder.start(100);
    setState('recording');
    voiceConfirmationStatus.textContent = automatic
      ? 'Listening. Pause when you have finished speaking.'
      : 'Listening. Tap stop when you have finished speaking.';
    if (automatic) audioContext = monitorSpeechPause(stream);
  } catch (error) {
    stream?.getTracks().forEach(track => track.stop());
    if (audioContext && audioContext.state !== 'closed') audioContext.close().catch(() => {});
    setState('idle');
    showError(error.name === 'NotAllowedError'
      ? 'Microphone access denied. Please allow microphone access and try again.'
      : error.message || 'Could not start recording.');
  }
}

function monitorSpeechPause(stream) {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  const context = new AudioContextClass();
  try {
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    let speechStartedAt = 0;
    let lastSpeechAt = 0;

    const detect = () => {
      if (!mediaRecorder || mediaRecorder.state !== 'recording') return;
      analyser.getFloatTimeDomainData(samples);
      const rms = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
      const now = Date.now();
      if (rms > 0.025) {
        if (!speechStartedAt) speechStartedAt = now;
        lastSpeechAt = now;
      } else if (speechStartedAt && now - lastSpeechAt > 1100) {
        stopRecording();
        return;
      }
      if (speechStartedAt && now - speechStartedAt > 25000) {
        stopRecording();
        return;
      }
      requestAnimationFrame(detect);
    };
    requestAnimationFrame(detect);
    return context;
  } catch (error) {
    context.close().catch(() => {});
    console.warn('Automatic pause detection unavailable; use the stop button.', error);
    return null;
  }
}

function stopRecording() {
  if (mediaRecorder?.state === 'recording') {
    voiceConfirmationStatus.textContent = 'Sending what I heard…';
    mediaRecorder.stop();
  }
}

function createSessionId() {
  return window.crypto?.randomUUID?.()
    || `session-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function processAudio(audio, mimeType) {
  setState('processing');
  try {
    const extension = mimeType.includes('webm') ? 'webm' : mimeType.includes('ogg') ? 'ogg' : 'mp4';
    const body = new FormData();
    body.append('audio', audio, `turn.${extension}`);
    body.append('session_id', conversationSessionId);
    await postConversation(body);
  } catch (error) {
    showError(error.message || 'Could not process that turn.');
    speakReply('I had trouble understanding that. Please say it again.', currentRecord?.detected_language);
  }
}

async function sendTextTurn(message) {
  if (!conversationSessionId) return;
  if (mediaRecorder?.state === 'recording') {
    discardNextAudio = true;
    mediaRecorder.stop();
  }
  speechTurn++;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  setState('processing');
  try {
    const body = { message, session_id: conversationSessionId };
    await postConversation(JSON.stringify(body), { 'Content-Type': 'application/json' });
  } catch (error) {
    showError(error.message || 'Could not process that response.');
    speakReply('I had trouble processing that. Please try again.', currentRecord?.detected_language);
  }
}

async function postConversation(body, headers) {
  const requestEpoch = conversationEpoch;
  const response = await fetch(`${API_BASE}/api/conversation`, {
    method: 'POST', body, headers,
  });
  const result = await response.json();
  if (requestEpoch !== conversationEpoch) return;
  if (!response.ok || !result.success) throw new Error(result.error || `HTTP ${response.status}`);
  await handleConversationResult(result);
}

async function handleConversationResult(result) {
  conversationSessionId = result.session_id || conversationSessionId;
  if (result.action === 'api_key_required') {
    const warning = result.warning || result.reply || 'Warning: API_KEY required for using this feature.';
    showError(warning);
    voiceConfirmationStatus.textContent = warning;
    conversationActive = false;
    speechTurn++;
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    setState('idle');
    return;
  }

  const transaction = result.transaction || result.draft;
  pendingAccountConfirmation = result.action === 'awaiting_account_confirmation'
    || result.pending_action?.type === 'create_account';
  confirmBtn.querySelector('span').textContent = pendingAccountConfirmation ? 'Create account' : 'Confirm';
  rejectBtn.querySelector('span').textContent = 'Cancel';

  if (pendingAccountConfirmation) {
    if (transaction) {
      currentRecord = transaction;
      renderConversationDraft(transaction, result.reply, result.action);
      document.querySelector('.data-card').classList.remove('hidden');
      document.querySelector('.json-card').classList.remove('hidden');
    } else {
      currentRecord = null;
      confirmationMsg.textContent = result.reply || 'Confirm account creation?';
      voiceConfirmationStatus.textContent = result.reply || 'Confirm account creation?';
      document.querySelector('.data-card').classList.add('hidden');
      document.querySelector('.json-card').classList.add('hidden');
    }
    resultSection.classList.remove('hidden');
  } else if (transaction) {
    currentRecord = transaction;
    renderConversationDraft(transaction, result.reply, result.action);
    document.querySelector('.data-card').classList.remove('hidden');
    document.querySelector('.json-card').classList.remove('hidden');
    resultSection.classList.remove('hidden');
  } else if (result.action !== 'saved') {
    currentRecord = null;
    pendingAccountConfirmation = false;
    document.querySelector('.data-card').classList.remove('hidden');
    document.querySelector('.json-card').classList.remove('hidden');
    resultSection.classList.add('hidden');
  }

  if (['saved', 'account_created', 'account_deleted'].includes(result.action)) {
    Promise.all([loadLedger(), loadAccounts()]).catch(error => console.warn('Could not refresh ledger views.', error));
  } else if (['accounts_listed', 'account_query', 'account_exists'].includes(result.action)) {
    loadAccounts();
  }

  const conversationComplete = typeof result.conversation_complete === 'boolean'
    ? result.conversation_complete
    : TERMINAL_CONVERSATION_ACTIONS.has(result.action);
  speakReply(result.reply || 'I am ready for your next request.', transaction?.detected_language,
    conversationComplete);
}

function speakReply(message, language = 'mixed', terminal = false) {
  voiceConfirmationStatus.textContent = message;
  const currentSpeechTurn = ++speechTurn;
  const resume = () => {
    if (currentSpeechTurn !== speechTurn || !conversationActive) return;
    if (terminal) return finishConversation();
    setTimeout(() => startRecording({ automatic: true }), 250);
  };
  if (!('speechSynthesis' in window)) return resume();

  const utterance = new SpeechSynthesisUtterance(message);
  utterance.lang = language?.includes('marathi')
    ? 'mr-IN'
    : language?.includes('hindi') || language?.includes('mixed') ? 'hi-IN' : 'en-IN';
  utterance.rate = 0.95;
  utterance.onend = resume;
  utterance.onerror = resume;
  speechSynthesis.cancel();
  speechSynthesis.speak(utterance);
}

function finishConversation() {
  const sessionId = conversationSessionId;
  conversationActive = false;
  conversationSessionId = null;
  currentRecord = null;
  pendingAccountConfirmation = false;
  confirmBtn.querySelector('span').textContent = 'Confirm';
  rejectBtn.querySelector('span').textContent = 'Cancel';
  resultSection.classList.add('hidden');
  setState('idle');
  if (sessionId) {
    fetch(`${API_BASE}/api/conversation/${encodeURIComponent(sessionId)}`, { method: 'DELETE' })
      .catch(error => console.warn('Could not clear conversation session.', error));
  }
}

function renderConversationDraft(data, reply, action) {
  confirmationMsg.textContent = reply || data.confirmation_message || '';
  voiceConfirmationStatus.textContent = reply || 'Say a correction, confirm, or cancel.';
  const language = data.detected_language || 'mixed';
  languageDetected.textContent = formatLanguage(language);
  languageDetected.className = `badge ${getLanguageClass(language)}`;
  recordFields.replaceChildren();
  addField('Account', data.customer_name || 'Not identified', 'name');
  addField('Amount', data.amount ? `₹${Number(data.amount).toLocaleString('en-IN')}` : 'Not provided', 'amount');
  if (data.items?.length) {
    const items = data.items.map(item => {
      const name = escapeHtml(item.name || '');
      const quantity = escapeHtml(item.quantity || '');
      return `<li>${quantity ? `${quantity} ` : ''}${name}</li>`;
    }).join('');
    addFieldHtml('Items', `<ul class="items-list">${items}</ul>`);
  }
  if (data.transaction_type) addField('Type', formatType(data.transaction_type));
  if (data.due_date) addField('Due Date', formatDate(data.due_date));
  if (data.reminder) addField('Reminder', data.reminder_method || 'Set');
  jsonOutput.textContent = JSON.stringify(data, null, 2);
  document.querySelector('.confirmation-card').classList.toggle('confirmed', action === 'saved');
  resultSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function addField(label, value, className = '') {
  const field = document.createElement('div');
  field.className = 'field';
  const title = document.createElement('span');
  title.className = 'field-label';
  title.textContent = label;
  const content = document.createElement('span');
  content.className = `field-value ${className}`;
  content.textContent = value;
  field.append(title, content);
  recordFields.appendChild(field);
}

function addFieldHtml(label, html) {
  const field = document.createElement('div');
  field.className = 'field';
  const title = document.createElement('span');
  title.className = 'field-label';
  title.textContent = label;
  const content = document.createElement('div');
  content.className = 'field-value';
  content.innerHTML = html;
  field.append(title, content);
  recordFields.appendChild(field);
}

function renderLedger() {
  renderSelectedAccount();
  if (!ledgerEntries.length) {
    ledgerList.innerHTML = '<div class="empty-ledger"><span class="empty-icon">📝</span><p>No entries yet. Start by speaking a transaction above!</p></div>';
    ledgerCount.textContent = '0 entries';
    return;
  }
  ledgerCount.textContent = `${ledgerEntries.length} entr${ledgerEntries.length === 1 ? 'y' : 'ies'}`;
  ledgerList.innerHTML = ledgerEntries.map(entry => {
    const itemText = (entry.items || []).map(item => `${item.quantity ? `${item.quantity} ` : ''}${item.name}`).join(', ');
    const dueText = entry.due_date ? `Due: ${formatDate(entry.due_date)}` : '';
    const savedDate = entry.confirmed_on || entry.created_on;
    const createdText = savedDate ? `Saved: ${formatDate(savedDate)}` : '';
    return `<div class="ledger-entry"><div class="ledger-entry-left"><span class="ledger-name">${escapeHtml(entry.customer_name || '')}</span><span class="ledger-items">${escapeHtml(itemText)}</span></div><div class="ledger-entry-right"><span class="ledger-amount">₹${Number(entry.amount || 0).toLocaleString('en-IN')}</span><div class="ledger-due">${dueText}</div><div class="ledger-created">${createdText}</div></div></div>`;
  }).join('');
}

function setState(state) {
  idleState.classList.toggle('active', state === 'idle');
  recordingState.classList.toggle('active', state === 'recording');
  processingState.classList.toggle('active', state === 'processing');
}

function formatLanguage(language) {
  return ({ hindi: 'Hindi', english: 'English', marathi: 'Marathi',
    'mixed-hindi-english': 'Hindi + English', 'mixed-marathi-english': 'Marathi + English',
    'mixed-hindi-marathi': 'Hindi + Marathi', mixed: 'Mixed' })[language] || language;
}

function getLanguageClass(language) {
  if (language.includes('mixed')) return 'mixed';
  if (language.includes('hindi')) return 'hindi';
  if (language.includes('marathi')) return 'marathi';
  if (language.includes('english')) return 'english';
  return '';
}

function formatType(type) {
  return ({ credit: '📤 Credit (Udhaar)', debit: '📥 Debit', payment_received: '💰 Payment Received' })[type] || type;
}

function formatDate(dateString) {
  if (!dateString) return '';
  const date = new Date(dateString);
  return Number.isNaN(date.getTime()) ? dateString : date.toLocaleDateString('en-IN', {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  });
}

function showError(message) {
  errorText.textContent = message;
  errorToast.classList.remove('hidden');
  setTimeout(() => errorToast.classList.add('hidden'), 5000);
}

async function loadLedger() {
  try {
    const response = await fetch(`${API_BASE}/api/ledger`);
    const result = await response.json();
    if (result.success && result.data) {
      ledgerEntries = result.data;
      renderLedger();
    }
  } catch (error) {
    console.warn('Could not load ledger.', error);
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
  } catch {
    showError('Could not load accounts.');
  }
}

function renderAccounts() {
  const list = document.getElementById('account-list');
  list.innerHTML = accounts.length ? accounts.map(account => `<button class="account-row ${account.id === selectedAccountId ? 'selected' : ''}" data-account-id="${escapeHtml(account.id)}"><span class="folder-icon">▰</span><span class="account-row-name">${escapeHtml(account.name)}</span><span class="account-row-count">${Number(account.entry_count || 0)}</span></button>`).join('') : '<p class="empty-ledger">No accounts yet. Add one to get started.</p>';
  list.querySelectorAll('[data-account-id]').forEach(button => button.addEventListener('click', () => {
    selectedAccountId = button.dataset.accountId;
    renderAccounts();
  }));
  const selected = accounts.find(account => account.id === selectedAccountId);
  document.getElementById('selected-account-name').textContent = selected?.name || 'Choose an account';
  document.getElementById('delete-account-btn').classList.toggle('hidden', !selected);
  renderSelectedAccount();
}

function renderSelectedAccount() {
  const selected = accounts.find(account => account.id === selectedAccountId);
  const container = document.getElementById('account-entries');
  if (!selected) {
    container.innerHTML = '<p class="empty-ledger">Select an account to view its entries.</p>';
    return;
  }
  const entries = ledgerEntries.filter(entry => entry.account_id === selected.id
    || (!entry.account_id && entry.customer_name?.toLocaleLowerCase() === selected.name.toLocaleLowerCase()));
  container.innerHTML = entries.length ? entries.slice().reverse().map(entry => {
    const kind = escapeHtml(entry.transaction_type || 'credit');
    const details = (entry.items || []).map(item => `${item.quantity || ''} ${item.name}`).join(', ')
      || entry.notes || entry.original_transcript || '';
    return `<article class="entry-file"><div class="entry-file-top"><strong>${kind.replaceAll('_', ' ')}</strong><span class="entry-kind ${kind}">${kind}</span></div><div class="entry-file-amount">₹${Number(entry.amount || 0).toLocaleString('en-IN')}</div><div class="entry-file-meta">${escapeHtml(details)}</div><div class="entry-file-date">${formatDate(entry.confirmed_on || entry.created_on || '')}</div></article>`;
  }).join('') : '<p class="empty-ledger">This account has no entries yet.</p>';
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

document.getElementById('add-account-btn').addEventListener('click', async () => {
  const name = window.prompt('Account name');
  if (!name?.trim()) return;
  try {
    const response = await fetch(`${API_BASE}/api/accounts`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    selectedAccountId = result.data.id;
    await loadAccounts();
  } catch (error) {
    showError(error.message || 'Could not create account.');
  }
});

document.getElementById('toggle-accounts-btn').addEventListener('click', event => {
  const button = event.currentTarget;
  const content = document.getElementById('account-content');
  const label = document.getElementById('accounts-toggle-label');
  const expanded = button.getAttribute('aria-expanded') === 'true';
  button.setAttribute('aria-expanded', String(!expanded));
  button.setAttribute('aria-label', `${expanded ? 'Expand' : 'Collapse'} accounts section`);
  label.textContent = expanded ? 'Show' : 'Hide';
  content.hidden = expanded;
});

document.getElementById('delete-account-btn').addEventListener('click', async () => {
  const selected = accounts.find(account => account.id === selectedAccountId);
  if (!selected || !window.confirm(`Delete “${selected.name}” and all of its ledger entries? This cannot be undone.`)) return;
  try {
    const response = await fetch(`${API_BASE}/api/accounts/${encodeURIComponent(selected.id)}`, { method: 'DELETE' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    ledgerEntries = ledgerEntries.filter(entry => entry.account_id !== selected.id
      && entry.customer_name?.toLocaleLowerCase() !== selected.name.toLocaleLowerCase());
    selectedAccountId = null;
    renderLedger();
    await loadAccounts();
  } catch (error) {
    showError(error.message || 'Could not delete account.');
  }
});

loadLedger();
loadAccounts();
