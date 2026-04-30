# VisionBridge 👁

AI-powered assistive system for visually impaired users.

---

## Architecture

```
Mobile App (React Native / Expo)
   ↕  HTTP POST /detect
Flask Server (Python)
   ↕  HTTP POST localhost:11434/api/generate
Ollama (Qwen3-VL vision model)
```

---

## Quick Start

### 1 · Backend

```bash
# Install Ollama  →  https://ollama.com
ollama pull qwen3-vl:2b-instruct-q4_K_M

# Install Python deps
pip install -r requirements.txt

# Start server
python app.py
```

Server starts on `http://0.0.0.0:5000`

### 2 · Mobile App

```bash
npm install
npx expo start
```

> ⚠️ Set your server's LAN IP in `src/services/backend.js`:
> ```js
> export const API_BASE_URL = 'http://YOUR_LAN_IP:5000';
> ```

---

## Project Structure

```
VisionBridge/
├── App.js                          ← Entry point
├── app.py                          ← Flask backend
├── requirements.txt
├── package.json
└── src/
    ├── constants/
    │   └── theme.js                ← Colors, spacing, radii
    ├── navigation/
    │   └── AppNavigator.js         ← React Navigation stack
    ├── screens/
    │   ├── WelcomeScreen.js        ← Login choice + language picker
    │   ├── BlindLoginScreen.js     ← Glass user auth
    │   ├── BlindHomeScreen.js      ← Camera + STT + TTS main screen
    │   ├── FamilyLoginScreen.js    ← Family member auth
    │   └── FamilyHomeScreen.js     ← Session log dashboard
    ├── services/
    │   └── backend.js              ← API calls + credentials
    └── i18n.js                     ← Translations (ar / en / fr)
```

---

## BlindHomeScreen Flow

```
  ┌─────────────────────────────────────────────────────┐
  │  IDLE                                               │
  │  • Camera live                                      │
  │  • Continuous STT listening for wake word "VB"      │
  └──────────────────────┬──────────────────────────────┘
                         │  "VB" detected
                         ▼
  ┌─────────────────────────────────────────────────────┐
  │  LISTENING                                          │
  │  • Vibration feedback                               │
  │  • TTS "Yes?" acknowledgment                        │
  │  • STT captures user question (10s max)             │
  │  • 2.5s silence → auto-send                         │
  └──────────────────────┬──────────────────────────────┘
                         │  question captured
                         ▼
  ┌─────────────────────────────────────────────────────┐
  │  PROCESSING                                         │
  │  • Take JPEG photo (quality 0.72)                   │
  │  • POST /detect { image, question, lang }           │
  └──────────────────────┬──────────────────────────────┘
                         │  answer received
                         ▼
  ┌─────────────────────────────────────────────────────┐
  │  SPEAKING                                           │
  │  • TTS plays the answer                             │
  │  • Session logged to /log                           │
  └──────────────────────┬──────────────────────────────┘
                         │  TTS done
                         └──────────────────▶ IDLE
```

---

## Backend Endpoints

| Method | Path      | Description                        |
|--------|-----------|------------------------------------|
| GET    | /health   | Liveness + Ollama status           |
| POST   | /detect   | Main vision Q&A                    |
| POST   | /log      | Receive session log from mobile    |
| GET    | /logs     | Retrieve logs for family dashboard |

---

## Demo Credentials

| Role   | Name  | Glass ID      |
|--------|-------|---------------|
| Glass  | Ahmed | VB-0001-2024  |
| Family | Sara  | VB-0001-2024  |

Change these in `src/services/backend.js`.

---

## Languages Supported

| Code | Locale  | TTS voice |
|------|---------|-----------|
| ar   | ar-SA   | Arabic    |
| en   | en-US   | English   |
| fr   | fr-FR   | French    |
