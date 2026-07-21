// EDIT THIS: point to your own hosted backend once deployed
const API_BASE = 'https://your-server.example.com/api';
const WS_BASE = 'wss://your-server.example.com/ws';

let token = localStorage.getItem('token');
let myUserId = localStorage.getItem('userId');
let ws;

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/service-worker.js');
}

function show(screenId) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.add('hidden'));
  document.getElementById(screenId).classList.remove('hidden');
}

async function api(path, opts = {}) {
  const res = await fetch(API_BASE + path, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(opts.headers || {})
    }
  });
  if (!res.ok) throw new Error((await res.json()).error || 'request failed');
  return res.json();
}

// ---------- auth ----------
document.getElementById('btn-signup').onclick = async () => {
  try {
    const email = document.getElementById('auth-email').value;
    const password = document.getElementById('auth-password').value;
    const displayName = document.getElementById('auth-name').value;
    const data = await api('/signup', { method: 'POST', body: JSON.stringify({ email, password, displayName }) });
    onAuthed(data);
  } catch (e) { document.getElementById('auth-error').textContent = e.message; }
};

document.getElementById('btn-login').onclick = async () => {
  try {
    const email = document.getElementById('auth-email').value;
    const password = document.getElementById('auth-password').value;
    const data = await api('/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    onAuthed(data);
  } catch (e) { document.getElementById('auth-error').textContent = e.message; }
};

async function onAuthed(data) {
  token = data.token;
  myUserId = data.user.id;
  localStorage.setItem('token', token);
  localStorage.setItem('userId', myUserId);
  const status = await api('/pair/status');
  if (status.paired) startMain(); else show('pair-screen');
}

// ---------- pairing ----------
document.getElementById('btn-create-invite').onclick = async () => {
  const data = await api('/pair/create-invite', { method: 'POST' });
  document.getElementById('invite-code').textContent = `Your code: ${data.invite_code} (send this to her)`;
};

document.getElementById('btn-join').onclick = async () => {
  const code = document.getElementById('join-code').value;
  await api('/pair/accept-invite', { method: 'POST', body: JSON.stringify({ code }) });
  startMain();
};

// ---------- main app ----------
function startMain() {
  show('main-screen');
  connectWs();
  loadMessages();
  loadPet();
}

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab').forEach((t) => t.classList.add('hidden'));
    btn.classList.add('active');
    document.getElementById('tab-' + btn.dataset.tab).classList.remove('hidden');
  };
});

// ---------- websocket ----------
function connectWs() {
  ws = new WebSocket(`${WS_BASE}?token=${token}`);
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'chat') renderMessage(msg.message);
    if (msg.type === 'presence') {
      document.getElementById('presence-dot').classList.toggle('online', msg.online);
    }
  };
  ws.onclose = () => setTimeout(connectWs, 2000); // auto-reconnect
}

async function loadMessages() {
  const msgs = await api('/messages');
  document.getElementById('messages').innerHTML = '';
  msgs.forEach(renderMessage);
}

function renderMessage(m) {
  const div = document.createElement('div');
  div.className = 'msg ' + (m.sender_id === myUserId ? 'mine' : 'theirs');
  if (m.kind === 'voice') {
    const audio = document.createElement('audio');
    audio.controls = true;
    audio.src = API_BASE.replace('/api', '') + m.content;
    div.appendChild(audio);
  } else {
    div.textContent = m.content;
  }
  document.getElementById('messages').appendChild(div);
  div.scrollIntoView();
}

// ---------- voice memos ----------
let mediaRecorder;
let recordedChunks = [];
let isRecording = false;

document.getElementById('btn-record').onclick = async () => {
  if (!isRecording) {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    mediaRecorder = new MediaRecorder(stream);
    recordedChunks = [];
    mediaRecorder.ondataavailable = (e) => recordedChunks.push(e.data);
    mediaRecorder.onstop = async () => {
      const blob = new Blob(recordedChunks, { type: 'audio/webm' });
      const formData = new FormData();
      formData.append('audio', blob, 'memo.webm');
      await fetch(API_BASE + '/upload-voice', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData
      });
      stream.getTracks().forEach((t) => t.stop());
    };
    mediaRecorder.start();
    isRecording = true;
    document.getElementById('btn-record').textContent = '⏹️';
  } else {
    mediaRecorder.stop();
    isRecording = false;
    document.getElementById('btn-record').textContent = '🎙️';
  }
};

document.getElementById('btn-send').onclick = () => {
  const input = document.getElementById('chat-input');
  if (!input.value.trim()) return;
  ws.send(JSON.stringify({ type: 'chat', kind: 'text', content: input.value }));
  input.value = '';
};

// ---------- pet ----------
async function loadPet() {
  const pet = await api('/pet');
  if (!pet) return;
  document.getElementById('pet-name').textContent = pet.name;
  document.getElementById('pet-affection').textContent = `Affection: ${pet.affection}`;
}

document.getElementById('btn-feed').onclick = async () => {
  const pet = await api('/pet/feed', { method: 'POST' });
  document.getElementById('pet-affection').textContent = `Affection: ${pet.affection}`;
};

// ---------- location (explicit opt-in toggle, only sends while this tab is open) ----------
let sharingLocation = false;
let locationInterval;

document.getElementById('btn-toggle-location').onclick = () => {
  sharingLocation = !sharingLocation;
  document.getElementById('btn-toggle-location').textContent = `Share my location: ${sharingLocation ? 'ON' : 'OFF'}`;
  if (sharingLocation) {
    locationInterval = setInterval(pushLocation, 30000);
    pushLocation();
  } else {
    clearInterval(locationInterval);
    api('/location', { method: 'POST', body: JSON.stringify({ lat: null, lng: null, shared: false }) });
  }
};

function pushLocation() {
  navigator.geolocation.getCurrentPosition((pos) => {
    api('/location', {
      method: 'POST',
      body: JSON.stringify({ lat: pos.coords.latitude, lng: pos.coords.longitude, shared: true })
    });
  });
}

setInterval(async () => {
  const loc = await api('/partner-location');
  document.getElementById('partner-location').textContent = loc
    ? `Last seen at ${loc.lat.toFixed(3)}, ${loc.lng.toFixed(3)}`
    : 'Partner location not shared yet.';
}, 15000);

// ---------- boot ----------
if (token) {
  api('/pair/status').then((status) => {
    if (status.paired) startMain(); else show('pair-screen');
  }).catch(() => show('auth-screen')); // token expired/invalid, log in again
} else {
  show('auth-screen');
}
