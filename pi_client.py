import time
import requests
import os
import subprocess
from gpiozero import Button

# ─── Configuration ─────────────────────────────────────────────────────────────
BACKEND_URL = "http://192.168.1.5:5001" 
GLASS_ID = "VB-0001-2024"             # Linking key
TEMP_IMAGE = "/tmp/vb_capture.jpg"
TEMP_AUDIO = "/tmp/vb_request.wav"
CURRENT_LANG = "en"

# ─── Initialize GPIO ──────────────────────────────────────────────────────────
# Button 1: AI Pipeline Trigger (GPIO 17)
# Button 2: Emergency SOS (GPIO 27)
try:
    btn_ai = Button(17)
    btn_sos = Button(27)
    print("GPIO Buttons initialized (GPIO 17, 27)")
except Exception as e:
    print(f"GPIO Init Error: {e}")
    btn_ai = None
    btn_sos = None

# ─── Helpers ──────────────────────────────────────────────────────────────────
def speak(text):
    """Simple TTS using espeak or similar on Pi"""
    print(f"TTS: {text}")
    try:
        subprocess.run(["espeak", "-v", "en-us", text], check=False)
    except:
        pass

def capture_image():
    """Capture image using libcamera (modern Pi) or raspistill"""
    print("Capturing...")
    try:
        subprocess.run(["libcamera-still", "-o", TEMP_IMAGE, "--immediate", "--nopreview"], check=True)
        return True
    except:
        try:
            subprocess.run(["raspistill", "-o", TEMP_IMAGE, "-t", "100"], check=True)
            return True
        except:
            print("Camera capture failed")
            return False

def record_audio(duration=4):
    """Record audio from USB microphone using arecord"""
    print(f"Recording for {duration}s...")
    try:
        # -D plughw:1,0 might need adjustment depending on your USB mic card number
        # arecord -d 4 -f S16_LE -r 16000 /tmp/vb_request.wav
        subprocess.run(["arecord", "-d", str(duration), "-f", "S16_LE", "-r", "16000", TEMP_AUDIO], check=True)
        return True
    except Exception as e:
        print(f"Audio recording failed: {e}")
        return False

# ─── Triggers ─────────────────────────────────────────────────────────────────
def run_ai_pipeline():
    print("AI Pipeline Triggered")
    speak("Please ask your question")
    
    if not record_audio():
        speak("Microphone error")
        return

    speak("Processing")
    
    if not capture_image():
        speak("Camera error")
        return

    try:
        # 1. Transcribe the audio first
        question = "What do you see?" # Default
        with open(TEMP_AUDIO, 'rb') as f:
            r_stt = requests.post(f"{BACKEND_URL}/transcribe", files={'audio': f}, timeout=20)
            if r_stt.ok:
                question = r_stt.json().get('text', question)
                print(f"User asked: {question}")

        # 2. Detect scene with the transcribed question
        with open(TEMP_IMAGE, 'rb') as f:
            files = {'image': f}
            data = {'question': question, 'lang': CURRENT_LANG}
            r = requests.post(f"{BACKEND_URL}/detect", files=files, data=data, timeout=30)
            
        if r.ok:
            answer = r.json().get('answer', 'I see something but cannot describe it.')
            print(f"AI Answer: {answer}")
            speak(answer)
            
            # Log to backend
            requests.post(f"{BACKEND_URL}/log", json={
                'glassId': GLASS_ID,
                'question': question,
                'answer': answer
            }, timeout=5)
        else:
            speak("Server error")
    except Exception as e:
        print(f"Pipeline Error: {e}")
        speak("Connection failed")

def trigger_sos():
    print("SOS Triggered")
    speak("Requesting emergency help")
    try:
        r = requests.post(f"{BACKEND_URL}/help/request", json={
            "glassId": GLASS_ID, 
            "trigger": "physical_button"
        }, timeout=10)
        if r.ok:
            print("SOS request sent successfully")
        else:
            speak("SOS failed")
    except Exception as e:
        print(f"SOS Error: {e}")
        speak("Network error")

# ─── Main Loop ────────────────────────────────────────────────────────────────
if __name__ == "__main__":
    if btn_ai and btn_sos:
        btn_ai.when_pressed = run_ai_pipeline
        btn_sos.when_pressed = trigger_sos
        print(f"VisionBridge Pi Client started. Glass ID: {GLASS_ID}")
        
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            print("Shutting down...")
    else:
        print("Buttons not initialized. Exit.")
