// ─── VisionBridge Backend Service ─────────────────────────────────────────────
// ⚠️  Set this to your current Flask server LAN IP.
// Your IP can change between Wi-Fi reconnects (e.g., 192.168.1.6 -> 192.168.1.2).
// this should be the ip address of where the flask server is running
export const API_BASE_URL = 'http://10.92.178.146:5001';

// ── Health check ─────────────────────────────────────────────────────────────
export const checkHealth = async (timeoutMs = 4000) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${API_BASE_URL}/health`, { signal: controller.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    clearTimeout(timer);
    return false;
  }
};

// ── Main scene-detection call ─────────────────────────────────────────────────
/**
 * @param {string} imageUri   - local file URI from expo-camera
 * @param {string} question   - user question (from STT or default)
 * @param {string} lang       - 'en' | 'ar' | 'fr'
 * @returns {Promise<{question, answer, lang, cache?}>}
 */
export const detectScene = async (imageUri, question, lang = 'en') => {
  const formData = new FormData();

  formData.append('image', {
    uri:  imageUri,
    name: 'photo.jpg',
    type: 'image/jpeg',
  });
  formData.append('question', question);
  formData.append('lang',     lang);

  const controller = new AbortController();
  // Vision + Ollama can take a while on first run / slower machines.
  const timer = setTimeout(() => controller.abort(), 90_000); // 90s timeout

  try {
    const res = await fetch(`${API_BASE_URL}/detect`, {
      method:  'POST',
      body:    formData,
      // IMPORTANT: don't set Content-Type manually for FormData in RN
      // (it can omit the boundary and break the upload).
      signal:  controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `HTTP ${res.status}`);
    }

    return res.json();
  } catch (err) {
    clearTimeout(timer);
    if (err.name === 'AbortError') throw new Error('Request timed out');
    throw err;
  }
};

// ── Speech-to-text fallback (Whisper on backend) ─────────────────────────────
export const transcribeAudio = async (audioUri, lang = 'en') => {
  const formData = new FormData();
  formData.append('audio', {
    uri: audioUri,
    name: 'speech.m4a',
    type: 'audio/m4a',
  });
  formData.append('lang', lang);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);

  try {
    const res = await fetch(`${API_BASE_URL}/transcribe`, {
      method: 'POST',
      body: formData,
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error(errBody.error || `HTTP ${res.status}`);
    }

    const data = await res.json();
    return (data?.text || '').trim();
  } catch (err) {
    clearTimeout(timer);
    if (err.name === 'AbortError') throw new Error('Transcription timed out');
    throw err;
  }
};

// ── Log session to family dashboard ───────────────────────────────────────────
export const logSession = async (glassId, question, answer) => {
  try {
    await fetch(`${API_BASE_URL}/log`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ glassId, question, answer, ts: Date.now() }),
    });
  } catch {
    // non-critical, silently fail
  }
};

export const getLogs = async (glassId) => {
  const res = await fetch(`${API_BASE_URL}/logs?glassId=${encodeURIComponent(glassId)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

export const registerPushToken = async (glassId, token) => {
  try {
    await fetch(`${API_BASE_URL}/push/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ glassId, token }),
    });
  } catch {
    // non-critical
  }
};

// ── Emergency Help Session APIs ───────────────────────────────────────────────
export const requestHelpSession = async (glassId, trigger = 'help') => {
  const res = await fetch(`${API_BASE_URL}/help/request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ glassId, trigger }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

export const getActiveHelpSession = async (glassId) => {
  const res = await fetch(`${API_BASE_URL}/help/active?glassId=${encodeURIComponent(glassId)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

export const endHelpSession = async (sessionId, endedBy = 'family') => {
  const res = await fetch(`${API_BASE_URL}/help/end`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, endedBy }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

export const pushHelpFrame = async (sessionId, imageUri) => {
  const formData = new FormData();
  formData.append('sessionId', sessionId);
  formData.append('image', { uri: imageUri, name: 'frame.jpg', type: 'image/jpeg' });
  const res = await fetch(`${API_BASE_URL}/help/frame`, { method: 'POST', body: formData });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  return res.json();
};

export const getLatestHelpFrame = async (sessionId) => {
  const res = await fetch(`${API_BASE_URL}/help/frame/latest?sessionId=${encodeURIComponent(sessionId)}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};

export const pushHelpAudio = async (sessionId, sender, audioUri, mime = 'audio/m4a') => {
  const formData = new FormData();
  formData.append('sessionId', sessionId);
  formData.append('sender', sender);
  formData.append('mime', mime);
  formData.append('audio', { uri: audioUri, name: 'clip.m4a', type: mime });
  const res = await fetch(`${API_BASE_URL}/help/audio`, { method: 'POST', body: formData });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  return res.json();
};

export const pullHelpAudio = async (sessionId, role, afterTs = 0) => {
  const q = `sessionId=${encodeURIComponent(sessionId)}&role=${encodeURIComponent(role)}&after=${afterTs}`;
  const res = await fetch(`${API_BASE_URL}/help/audio/pull?${q}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
};
