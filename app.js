const languageConfig = {
  English: { code: 'en-IN', voice: 'Ready when you are' },
  Kannada: { code: 'kn-IN', voice: 'ನೀವು ಸಿದ್ಧರಾದಾಗ ಹೇಳಿ' },
  Hindi: { code: 'hi-IN', voice: 'जब आप तैयार हों, बोलें' },
  Tamil: { code: 'ta-IN', voice: 'நீங்கள் தயாரானதும் சொல்லுங்கள்' },
  Bengali: { code: 'bn-IN', voice: 'আপনি প্রস্তুত হলে বলুন' },
  Telugu: { code: 'te-IN', voice: 'మీరు సిద్ధమైనప్పుడు చెప్పండి' },
};

const elements = {
  description: document.querySelector('#description'),
  area: document.querySelector('#area'),
  landmark: document.querySelector('#landmark'),
  locationButton: document.querySelector('#use-location'),
  clearLocationButton: document.querySelector('#clear-location'),
  locationStatus: document.querySelector('#location-status'),
  language: document.querySelector('#language-select'),
  list: document.querySelector('#report-list'),
  formMessage: document.querySelector('#form-message'),
  formSuccess: document.querySelector('#form-success'),
  review: document.querySelector('#review-panel'),
  submit: document.querySelector('#submit-report'),
  voiceState: document.querySelector('#voice-state'),
  voiceField: document.querySelector('#voice-field'),
  dialog: document.querySelector('#details-dialog'),
  authScreen: document.querySelector('#auth-screen'),
  authMessage: document.querySelector('#auth-message'),
  authServerNote: document.querySelector('#auth-server-note'),
  loginForm: document.querySelector('#login-form'),
  registerForm: document.querySelector('#register-form'),
  appShell: document.querySelector('.app-shell'),
};

let activeCategory = 'Pothole';
let reports = [];
let recognition = null;
let recognitionPreparing = false;
let toastTimer;
let currentUser = null;
let attachedLocation = null;
let gpsAreaValue = '';

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return 'Just now';
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(date);
}

function categoryClass(value) {
  return String(value || 'other').toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
}

function updateMetrics() {
  const ownReports = reports.filter((report) => !report.sample);
  document.querySelector('#metric-total').textContent = String(ownReports.length).padStart(2, '0');
  document.querySelector('#metric-ready').textContent = String(ownReports.filter((report) => report.status === 'Ready to send').length).padStart(2, '0');
  document.querySelector('#metric-submitted').textContent = String(ownReports.filter((report) => ['Submitted by me', 'Resolved by me'].includes(report.status)).length).padStart(2, '0');
  document.querySelector('#nav-count').textContent = String(ownReports.length);
}

function renderReports() {
  updateMetrics();
  const ownReports = reports.filter((report) => !report.sample);
  if (!ownReports.length) {
    elements.list.innerHTML = '<div class="empty-state"><strong>No reports yet.</strong>Your cases will appear here with options to share them and track your follow-up.</div>';
    return;
  }

  elements.list.innerHTML = ownReports.slice(0, 6).map((report) => {
    const title = report.description.length > 82 ? `${report.description.slice(0, 79)}…` : report.description;
    const statusClass = categoryClass(report.status);
    return `<article class="report-row" tabindex="0" role="button" data-report-id="${escapeHtml(report.id)}" aria-label="View ${escapeHtml(report.category)} report ${escapeHtml(report.id)}">
      <div class="report-row-top"><span class="report-category"><i class="category-dot ${categoryClass(report.category)}"></i>${escapeHtml(report.category)}</span><span class="status-pill ${statusClass}"><i></i>${escapeHtml(report.status)}</span></div>
      <h3>${escapeHtml(title)}</h3>
      <div class="report-meta"><span>⌖ ${escapeHtml(report.area)}${report.landmark ? ` · ${escapeHtml(report.landmark)}` : ''}</span><span>${formatDate(report.createdAt)}</span></div>
      <div class="sample-note">Case ${escapeHtml(report.id)} · private to your account</div>
    </article>`;
  }).join('');
}

async function loadReports() {
  try {
    const response = await fetch('/api/reports');
    if (response.status === 401) {
      showAuth();
      return;
    }
    if (!response.ok) throw new Error('Could not load reports.');
    const data = await response.json();
    reports = data.reports || [];
    renderReports();
  } catch (error) {
    showAuth(error.message.includes('Failed to fetch')
      ? 'The local server is not connected. Start it with node server.js and reload.'
      : 'Could not load your reports. Please sign in again.');
  }
}

function setCategory(category) {
  activeCategory = category;
  document.querySelectorAll('.category-chip').forEach((button) => {
    const selected = button.dataset.category === category;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
}

function setListening(isListening) {
  elements.voiceField.classList.toggle('listening', isListening);
  const micButton = document.querySelector('#mic-button');
  recognitionPreparing = false;
  micButton.disabled = false;
  micButton.classList.toggle('recording', isListening);
  micButton.setAttribute('aria-label', isListening ? 'Stop voice recording' : 'Start voice recording');
  setVoiceStatus(
    isListening ? `Listening in ${elements.language.value}. Speak now.` : languageConfig[elements.language.value]?.voice || 'Ready when you are',
    isListening ? 'listening' : 'ready',
  );
}

function setVoiceStatus(message, status = 'ready') {
  elements.voiceState.dataset.status = status;
  elements.voiceState.innerHTML = `<span class="voice-state-dot" aria-hidden="true"></span> ${escapeHtml(message)}`;
}

function setVoicePreparing(message) {
  recognitionPreparing = true;
  const micButton = document.querySelector('#mic-button');
  micButton.disabled = true;
  micButton.setAttribute('aria-label', 'Preparing voice recognition');
  setVoiceStatus(message, 'preparing');
}

function showVoiceError(message) {
  recognitionPreparing = false;
  document.querySelector('#mic-button').disabled = false;
  setListening(false);
  setVoiceStatus(message, 'error');
  showToast(message);
}

async function beginVoiceCapture() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    showVoiceError('This browser does not provide speech recognition. Open NammaSetu in desktop Chrome, or use Wispr Flow or type.');
    return;
  }
  if (recognition) {
    if (recognitionPreparing) return;
    recognition.stop();
    return;
  }

  recognition = new SpeechRecognition();
  const activeRecognition = recognition;
  const selectedLanguage = elements.language.value;
  activeRecognition.lang = languageConfig[selectedLanguage]?.code || 'en-IN';
  activeRecognition.continuous = false;
  activeRecognition.interimResults = true;
  const baseText = elements.description.value.trim();
  let finalTranscript = '';
  let heardSpeech = false;
  let reportedError = false;
  let errorMessage = '';
  let localSetupError = '';
  let usingOnDeviceSpeech = false;

  const startRecognition = (processLocally) => {
    if (recognition !== activeRecognition) return;
    try {
      if ('processLocally' in activeRecognition) activeRecognition.processLocally = processLocally;
      usingOnDeviceSpeech = processLocally;
      recognitionPreparing = false;
      document.querySelector('#mic-button').disabled = false;
      activeRecognition.start();
    } catch (error) {
      recognition = null;
      const message = error.name === 'InvalidStateError'
        ? 'Chrome finished preparing voice recognition. Tap the mic again to start.'
        : 'The microphone could not start. Allow microphone access for this site, or use Wispr Flow or type.';
      showVoiceError(message);
    }
  };

  activeRecognition.onstart = () => {
    setListening(true);
    if (usingOnDeviceSpeech) setVoiceStatus(`Listening on this device in ${selectedLanguage}. Speak now.`, 'listening');
  };
  activeRecognition.onresult = (event) => {
    let interim = '';
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const text = event.results[index][0].transcript;
      heardSpeech = true;
      if (event.results[index].isFinal) finalTranscript += `${text} `;
      else interim += text;
    }
    const prefix = baseText ? `${baseText} ` : '';
    elements.description.value = `${prefix}${finalTranscript}${interim}`.slice(0, 500);
    updateCharacterCount();
    setVoiceStatus('Hearing speech…', 'listening');
  };
  activeRecognition.onerror = (event) => {
    if (event.error === 'aborted') return;
    reportedError = true;
    const messages = {
      'no-speech': 'I did not hear speech. Check microphone access and speak clearly, then try again.',
      'not-allowed': 'Microphone access is blocked. Allow it for this site in Chrome’s site settings, then try again.',
      'service-not-allowed': 'This browser has disabled speech recognition for this site. Use Wispr Flow or type instead.',
      'audio-capture': 'No working microphone was found. Connect or select a microphone, then try again.',
      network: 'The browser could not reach its online speech service. Check your connection, or use Wispr Flow or type.',
      'language-not-supported': `${selectedLanguage} speech recognition is unavailable in this browser. Choose another language, use Wispr Flow, or type.`,
    };
    errorMessage = messages[event.error] || 'Voice capture paused. Try again, use Wispr Flow, or type.';
    if (event.error === 'network' && localSetupError) {
      errorMessage = `${localSetupError} The online speech service is also unreachable. Use Wispr Flow or type.`;
    }
    setListening(false);
    setVoiceStatus(errorMessage, 'error');
    showToast(errorMessage);
  };
  activeRecognition.onend = () => {
    recognition = null;
    setListening(false);
    if (reportedError) {
      setVoiceStatus(errorMessage, 'error');
      return;
    }
    if (!finalTranscript.trim()) {
      const message = heardSpeech
        ? 'Speech was heard, but no transcript came back. Try a shorter phrase or use Wispr Flow.'
        : 'No speech was heard. Check your microphone and speak after tapping the mic.';
      setVoiceStatus(message, 'error');
      showToast(message);
      return;
    }
    const source = usingOnDeviceSpeech ? ' on this device' : '';
    setVoiceStatus(`Transcript added${source}. Review it before continuing.`, 'success');
  };

  const supportsOnDeviceSpeech = typeof SpeechRecognition.available === 'function'
    && typeof SpeechRecognition.install === 'function'
    && 'processLocally' in activeRecognition;
  if (!supportsOnDeviceSpeech) {
    startRecognition(false);
    return;
  }

  const localOptions = {
    langs: [activeRecognition.lang],
    processLocally: true,
    quality: 'dictation',
  };
  setVoicePreparing(`Checking for on-device ${selectedLanguage} speech…`);
  let availability = 'unavailable';
  try {
    availability = await SpeechRecognition.available(localOptions);
  } catch {
    localSetupError = `Chrome could not check on-device ${selectedLanguage} recognition.`;
  }

  if (recognition !== activeRecognition) return;
  if (availability === 'available') {
    startRecognition(true);
    return;
  }

  if (availability === 'downloadable' || availability === 'downloading') {
    setVoicePreparing(`Preparing Chrome’s on-device ${selectedLanguage} speech pack…`);
    try {
      const installed = await SpeechRecognition.install(localOptions);
      if (installed) {
        startRecognition(true);
        return;
      }
      localSetupError = `Chrome could not install the on-device ${selectedLanguage} speech pack.`;
    } catch {
      localSetupError = `Chrome could not prepare the on-device ${selectedLanguage} speech pack.`;
    }
  } else if (availability === 'unavailable') {
    localSetupError ||= `On-device speech recognition is unavailable for ${selectedLanguage} in this Chrome.`;
  } else {
    localSetupError ||= `Chrome could not check on-device ${selectedLanguage} recognition.`;
  }

  if (recognition !== activeRecognition) return;
  setVoicePreparing('Trying the browser speech service…');
  startRecognition(false);
}

function updateCharacterCount() {
  if (elements.description.value.length > 500) elements.description.value = elements.description.value.slice(0, 500);
  document.querySelector('#char-count').textContent = String(elements.description.value.length);
}

function showToast(message) {
  const toast = document.querySelector('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 3100);
}

function showDialog(title, copy) {
  document.querySelector('#dialog-title').textContent = title;
  document.querySelector('#dialog-copy').textContent = copy;
  elements.dialog.showModal();
}

function currentPayload() {
  return {
    description: elements.description.value.trim(),
    category: activeCategory,
    area: elements.area.value.trim(),
    landmark: elements.landmark.value.trim(),
    language: elements.language.value,
    latitude: attachedLocation?.latitude ?? null,
    longitude: attachedLocation?.longitude ?? null,
  };
}

function coordinatesText(location) {
  return `${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}`;
}

function updateAreaPreview() {
  if (attachedLocation) return;
  const area = elements.area.value.trim();
  document.querySelector('#map-location-title').textContent = area || 'Location not set';
  document.querySelector('#location-map-copy-title').textContent = area ? 'Area entered manually' : 'Add a location to this report';
  document.querySelector('#location-coordinates').textContent = area || 'Choose GPS or enter your neighbourhood.';
  document.querySelector('#location-badge').textContent = area ? 'AREA SET' : 'MANUAL';
  document.querySelector('#location-map-marker').hidden = true;
  document.querySelector('#service-area-name').textContent = area || 'Location not set';
  document.querySelector('#service-area-note').textContent = area ? 'Entered for this report' : 'Choose GPS or enter an area';
}

function attachLocation(position) {
  const { latitude, longitude, accuracy } = position.coords;
  attachedLocation = { latitude, longitude, accuracyMeters: Math.round(accuracy) };
  gpsAreaValue = `GPS ${coordinatesText(attachedLocation)}`;
  elements.area.value = gpsAreaValue;
  const coordinateLabel = `Lat ${latitude.toFixed(5)} · Lon ${longitude.toFixed(5)}`;
  document.querySelector('#map-location-title').textContent = 'Current device location';
  document.querySelector('#location-map-copy-title').textContent = 'GPS location added';
  document.querySelector('#location-coordinates').textContent = `${coordinateLabel} · ±${Math.round(accuracy)} m`;
  document.querySelector('#location-badge').textContent = 'GPS ACTIVE';
  document.querySelector('#location-map-marker').hidden = false;
  document.querySelector('#map-footer-note').textContent = 'Coordinates are saved with this report on the local demo server.';
  document.querySelector('#service-area-name').textContent = 'Current location';
  document.querySelector('#service-area-note').textContent = coordinateLabel;
  elements.locationStatus.textContent = 'GPS attached to this draft. It is saved only if you submit the report.';
  elements.clearLocationButton.hidden = false;
}

function useCurrentLocation() {
  if (!navigator.geolocation) {
    elements.locationStatus.textContent = 'This browser cannot provide GPS location. Enter an area manually.';
    return;
  }
  elements.locationButton.disabled = true;
  elements.locationButton.textContent = 'Finding location…';
  elements.locationStatus.textContent = 'Waiting for your browser’s location permission…';
  navigator.geolocation.getCurrentPosition((position) => {
    attachLocation(position);
    elements.locationButton.disabled = false;
    elements.locationButton.innerHTML = '<span>⌖</span> Update my location';
  }, (error) => {
    const messages = {
      1: 'Location permission was not granted. You can enter an area manually.',
      2: 'Your device could not determine its location. Try again or enter an area.',
      3: 'Location took too long. Try again or enter an area manually.',
    };
    elements.locationStatus.textContent = messages[error.code] || 'Could not get your location. Enter an area manually.';
    elements.locationButton.disabled = false;
    elements.locationButton.innerHTML = '<span>⌖</span> Use my location';
  }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
}

function clearLocation() {
  attachedLocation = null;
  if (elements.area.value === gpsAreaValue) elements.area.value = '';
  gpsAreaValue = '';
  elements.locationButton.innerHTML = '<span>⌖</span> Use my location';
  elements.clearLocationButton.hidden = true;
  elements.locationStatus.textContent = 'Location removed. Enter an area manually or choose GPS again.';
  document.querySelector('#map-footer-note').textContent = 'No coordinates are collected until you tap Use my location.';
  updateAreaPreview();
}

function prepareReview() {
  const payload = currentPayload();
  elements.formMessage.textContent = '';
  elements.formSuccess.hidden = true;
  if (payload.description.length < 8) {
    elements.formMessage.textContent = 'Add a little more detail so people can understand what needs fixing.';
    elements.description.focus();
    return;
  }
  if (!payload.area) {
    elements.formMessage.textContent = 'Enter the area or choose Use my location to locate this report.';
    elements.area.focus();
    return;
  }

  document.querySelector('#review-description').textContent = payload.description;
  document.querySelector('#review-category').textContent = `Issue · ${payload.category}`;
  document.querySelector('#review-location').textContent = `⌖ ${payload.area}${payload.landmark ? ` · ${payload.landmark}` : ''}${attachedLocation ? ' · GPS coordinates attached' : ''}`;
  document.querySelector('#review-language').textContent = `◉ ${payload.language}`;
  elements.review.hidden = false;
  elements.review.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function saveReport() {
  const payload = currentPayload();
  elements.formMessage.textContent = '';

  elements.submit.disabled = true;
  const confirmButton = document.querySelector('#confirm-submit');
  confirmButton.disabled = true;
    confirmButton.innerHTML = 'Saving case… <span>· · ·</span>';
  try {
    const response = await fetch('/api/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'We could not save this report.');
    const report = data.report;
    elements.review.hidden = true;
    elements.description.value = '';
    elements.landmark.value = '';
    updateCharacterCount();
    reports.unshift(report);
    renderReports();
    renderSuccess(report);
    showToast('Report saved to your account.');
    document.querySelector('#reports').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    elements.formMessage.textContent = error.message.includes('Failed to fetch')
      ? 'The local API is not running. Start it with node server.js and try again.'
      : error.message;
  } finally {
    elements.submit.disabled = false;
    elements.submit.innerHTML = 'Review my report <span>→</span>';
    confirmButton.disabled = false;
    confirmButton.innerHTML = 'Save my case <span>→</span>';
  }
}

function renderSuccess(report) {
  elements.formSuccess.dataset.reportId = report.id;
  const followupAction = report.status === 'Ready to send'
    ? `<button class="case-action primary" data-report-action="mark-submitted" data-report-id="${escapeHtml(report.id)}">I submitted this</button>`
    : report.status === 'Submitted by me'
      ? `<button class="case-action primary" data-report-action="mark-resolved" data-report-id="${escapeHtml(report.id)}">I got this fixed</button>`
      : '';
  elements.formSuccess.innerHTML = `<div class="success-title"><i>✓</i> Case ready for your next step</div><div class="success-copy">Saved privately to your account. It has not been sent to a public service. Share it or find a local official channel below.</div><div class="success-id">CASE ${escapeHtml(report.id)} · ${escapeHtml(report.status)}</div><div class="success-actions"><button class="case-action secondary" data-report-action="share" data-report-id="${escapeHtml(report.id)}">Share or copy complaint</button><button class="case-action secondary" data-report-action="find-channel" data-report-id="${escapeHtml(report.id)}">Find an official channel ↗</button>${followupAction}</div><div class="external-search-note">Channel search shares this issue and area with Google; GPS coordinates are included if you used GPS.</div>`;
  elements.formSuccess.hidden = false;
}

function complaintText(report) {
  const lines = [
    `Civic issue report ${report.id}`,
    `Issue: ${report.category}`,
    `Location: ${report.area}${report.landmark ? `, near ${report.landmark}` : ''}`,
    `Details: ${report.description}`,
    `Reported: ${new Date(report.createdAt).toLocaleString('en-IN')}`,
  ];
  if (Number.isFinite(report.latitude) && Number.isFinite(report.longitude)) {
    const mapUrl = `https://www.google.com/maps/search/?api=1&query=${report.latitude},${report.longitude}`;
    lines.push(`Map pin: ${mapUrl}`);
  }
  lines.push(`NammaSetu follow-up: ${report.status} (self-reported; this is not an official response)`);
  return lines.join('\n');
}

async function copyComplaint(report) {
  const text = complaintText(report);
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const field = document.createElement('textarea');
      field.value = text;
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.append(field);
      field.select();
      const copied = document.execCommand('copy');
      field.remove();
      if (!copied) throw new Error('Clipboard unavailable');
    }
    showToast('Complaint copied. Paste it into the service form or a message.');
  } catch {
    showToast('Could not copy automatically. Try Share complaint or select the report details.');
  }
}

function openChannelSearch(report) {
  const location = Number.isFinite(report.latitude) && Number.isFinite(report.longitude)
    ? `GPS ${report.latitude.toFixed(5)}, ${report.longitude.toFixed(5)}`
    : report.area;
  const query = `official civic complaint channel ${report.category} ${location}`;
  const url = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
  const opened = window.open(url, '_blank');
  if (opened) opened.opener = null;
  else window.location.assign(url);
  showToast('Check that the result is an official service before sharing your details.');
}

async function updateFollowupStatus(report, status, button) {
  button.disabled = true;
  try {
    const response = await fetch(`/api/reports/${encodeURIComponent(report.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ status }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not update your follow-up.');
    reports = reports.map((item) => item.id === data.report.id ? data.report : item);
    renderReports();
    if (!elements.formSuccess.hidden && elements.formSuccess.dataset.reportId === data.report.id) {
      renderSuccess(data.report);
    }
    if (elements.dialog.open) {
      elements.dialog.close();
      showReport(data.report.id);
    }
    showToast(status === 'Submitted by me' ? 'Marked as submitted by you.' : 'Marked as resolved by you.');
  } catch (error) {
    button.disabled = false;
    showToast(error.message);
  }
}

async function handleReportAction(event) {
  const button = event.target.closest('[data-report-action]');
  if (!button) return;
  const reportId = button.dataset.reportId || document.querySelector('#case-actions').dataset.reportId;
  const report = reports.find((item) => item.id === reportId);
  if (!report) return;
  const action = button.dataset.reportAction;
  if (action === 'share') {
    if (navigator.share) {
      try {
        await navigator.share({ title: `Civic issue ${report.id}`, text: complaintText(report) });
      } catch (error) {
        if (error.name !== 'AbortError') showToast('Could not open the share menu. Try copying the complaint.');
      }
    } else {
      await copyComplaint(report);
    }
    return;
  }
  if (action === 'find-channel') {
    openChannelSearch(report);
    return;
  }
  if (action === 'mark-submitted') {
    await updateFollowupStatus(report, 'Submitted by me', button);
    return;
  }
  if (action === 'mark-resolved') await updateFollowupStatus(report, 'Resolved by me', button);
}

function showReport(reportId) {
  const report = reports.find((item) => item.id === reportId);
  if (!report) return;
  const location = Number.isFinite(report.latitude) && Number.isFinite(report.longitude)
    ? ` GPS coordinates: ${report.latitude.toFixed(5)}, ${report.longitude.toFixed(5)}.`
    : '';
  const copy = `${report.category}: ${report.description} Location: ${report.area}${report.landmark ? ` near ${report.landmark}` : ''}.${location} Follow-up status: ${report.status}. NammaSetu has not sent this to a public service.`;
  showDialog(report.id, copy);
  const caseActions = document.querySelector('#case-actions');
  caseActions.hidden = Boolean(report.sample);
  caseActions.dataset.reportId = report.id;
  const statusNote = document.querySelector('#case-status-note');
  statusNote.textContent = report.status === 'Ready to send'
    ? 'Saved privately · not yet submitted. Share this complaint or find a local official channel.'
    : report.status === 'Submitted by me'
      ? 'You marked this as submitted. NammaSetu cannot verify an authority received it.'
      : 'You marked this issue as resolved. This is your update, not an authority confirmation.';
  document.querySelector('[data-report-action="mark-submitted"]').hidden = report.status !== 'Ready to send';
  document.querySelector('[data-report-action="mark-resolved"]').hidden = report.status !== 'Submitted by me';
}

function showAuth(message = '') {
  currentUser = null;
  reports = [];
  elements.appShell.hidden = true;
  elements.authScreen.hidden = false;
  elements.authMessage.textContent = message;
  elements.authServerNote.hidden = !message.toLowerCase().includes('server');
}

function showApp(user) {
  currentUser = user;
  elements.authScreen.hidden = true;
  elements.appShell.hidden = false;
  const firstName = user.name.trim().split(/\s+/)[0] || 'neighbour';
  const initials = user.name.trim().split(/\s+/).slice(0, 2).map((part) => part[0].toUpperCase()).join('');
  document.querySelector('#greeting-name').textContent = firstName;
  document.querySelector('#member-name').textContent = user.name;
  document.querySelector('#member-initials').textContent = initials;
  document.querySelector('#top-avatar').textContent = initials;
  loadReports();
}

function setAuthMode(mode) {
  const registering = mode === 'register';
  elements.loginForm.hidden = registering;
  elements.registerForm.hidden = !registering;
  elements.authMessage.textContent = '';
  elements.authServerNote.hidden = true;
  document.querySelector('#login-tab').classList.toggle('active', !registering);
  document.querySelector('#register-tab').classList.toggle('active', registering);
  document.querySelector('#login-tab').setAttribute('aria-selected', String(!registering));
  document.querySelector('#register-tab').setAttribute('aria-selected', String(registering));
  document.querySelector('#auth-heading').textContent = registering ? 'Create your account' : 'Welcome back';
  document.querySelector('#auth-intro').textContent = registering
    ? 'Your email gets a private sign-in and a separate report list.'
    : 'Sign in to see your reports and local updates.';
}

async function submitAuth(form, endpoint) {
  elements.authMessage.textContent = '';
  elements.authServerNote.hidden = true;
  const submitButton = form.querySelector('.auth-submit');
  submitButton.disabled = true;
  try {
    const body = Object.fromEntries(new FormData(form).entries());
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'We could not sign you in.');
    form.reset();
    showApp(data.user);
  } catch (error) {
    if (error.message.includes('Failed to fetch')) {
      elements.authMessage.textContent = 'NammaSetu could not reach its local server.';
      elements.authServerNote.hidden = false;
    } else {
      elements.authMessage.textContent = error.message;
    }
  } finally {
    submitButton.disabled = false;
  }
}

async function checkSession() {
  try {
    const response = await fetch('/api/auth/me', { credentials: 'same-origin' });
    if (!response.ok) throw new Error('The local server did not respond correctly.');
    const data = await response.json();
    if (data.user) showApp(data.user);
    else showAuth();
  } catch {
    showAuth('The local server is not connected.');
  }
}

document.querySelectorAll('.category-chip').forEach((button) => button.addEventListener('click', () => setCategory(button.dataset.category)));
elements.description.addEventListener('input', updateCharacterCount);
elements.submit.addEventListener('click', prepareReview);
document.querySelector('#confirm-submit').addEventListener('click', saveReport);
document.querySelector('#edit-report').addEventListener('click', () => { elements.review.hidden = true; elements.description.focus(); });
document.querySelector('#mic-button').addEventListener('click', beginVoiceCapture);
document.querySelector('#start-reporting').addEventListener('click', () => {
  document.querySelector('#report-form-section').scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => elements.description.focus(), 350);
});
document.querySelector('#refresh-reports').addEventListener('click', loadReports);
document.querySelector('#learn-more').addEventListener('click', () => showDialog('From a voice note to a useful report.', 'The flow helps people describe a local issue, add a neighbourhood or landmark, and keep a reference number. A production service would need an authorised civic partner to verify, route, and update real cases.'));
document.querySelector('#privacy-link').addEventListener('click', () => showDialog('Your location is optional.', 'The browser asks for GPS permission only when you tap Use my location. Coordinates stay in this page until you submit; then they are stored with your report on the local demo server. No external location lookup or municipal submission is made.'));
document.querySelector('#map-details').addEventListener('click', () => showDialog('Your location, your choice', 'Choose Use my location to attach device GPS coordinates, or enter an area manually. The browser asks for permission only after you tap. Coordinates are saved with a submitted report on this local demo server; no external location lookup is used.'));
document.querySelector('#change-area').addEventListener('click', () => {
  document.querySelector('#report-form-section').scrollIntoView({ behavior: 'smooth', block: 'center' });
  elements.locationButton.focus();
  showToast('Choose GPS or enter your area for this report.');
});
document.querySelector('#demo-note').addEventListener('click', () => showDialog('A prototype for “India Runs on Voice”.', 'NammaSetu explores civic services: make reporting a neighbourhood issue feel as easy as saying it aloud. People can attach their device location or enter an area manually. This demo saves reports locally; it does not route them to a municipal office.'));
elements.area.addEventListener('input', updateAreaPreview);
elements.locationButton.addEventListener('click', useCurrentLocation);
elements.clearLocationButton.addEventListener('click', clearLocation);
document.querySelector('#dialog-done').addEventListener('click', () => elements.dialog.close());
document.querySelector('#case-actions').addEventListener('click', handleReportAction);
elements.formSuccess.addEventListener('click', handleReportAction);
document.querySelector('#login-tab').addEventListener('click', () => setAuthMode('login'));
document.querySelector('#register-tab').addEventListener('click', () => setAuthMode('register'));
elements.loginForm.addEventListener('submit', (event) => { event.preventDefault(); submitAuth(elements.loginForm, '/api/auth/login'); });
elements.registerForm.addEventListener('submit', (event) => { event.preventDefault(); submitAuth(elements.registerForm, '/api/auth/register'); });
document.querySelector('#logout-button').addEventListener('click', async () => {
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    setAuthMode('login');
    showAuth();
  } catch {
    showToast('Could not sign out while the server is disconnected.');
  }
});
document.querySelector('#language-select').addEventListener('change', () => {
  if (!elements.voiceField.classList.contains('listening')) setListening(false);
  showToast(`Voice language set to ${elements.language.value}.`);
});
document.querySelector('#report-list').addEventListener('click', (event) => {
  const card = event.target.closest('[data-report-id]');
  if (card) showReport(card.dataset.reportId);
});
document.querySelector('#report-list').addEventListener('keydown', (event) => {
  const card = event.target.closest('[data-report-id]');
  if (card && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    showReport(card.dataset.reportId);
  }
});
elements.description.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') prepareReview();
});

checkSession();
updateAreaPreview();
