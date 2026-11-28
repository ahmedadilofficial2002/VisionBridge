import time
import requestscm
import os
import subprocess
import threading
import base64
from enum import Enum
from requests.exceptions import RequestException
import warnings
import signal
import atexit
import sys
import uuid
import traceback
import json
import queue
import re

# ============================================================================
# 1. CONFIGURATION
# ============================================================================
BASE_DIR = "/home/visionbridge/Desktop"

# Set this to the IP of your laptop/server where app.py is running
BACKEND_URL = os.environ.get("VISIONBRIDGE_BACKEND_URL", "http://192.168.1.3:5001")
GLASS_ID = "VB-0001-2024"

# Temporary files
TEMP_IMAGE = "/tmp/vb_capture.jpg"
TEMP_AUDIO = "/tmp/vb_request.wav"
CURRENT_LANG = "en"

# Piper TTS Configuration
PIPER_PATH = f"{BASE_DIR}/piper/piper"
PIPER_MODEL = f"{BASE_DIR}/piper/en_US-amy-medium.onnx"

# Audio Hardware Settings
USB_AUDIO_RECORD_DEVICE = "plughw:1,0"
USB_AUDIO_PLAYBACK_DEVICE = "plughw:1,0"
BT_PLAYBACK_DEVICE = "pulse"

# GPIO Pins
AI_BUTTON_PIN = 17
SOS_BUTTON_PIN = 27
ULTRASONIC_TRIG_PIN = 14
ULTRASONIC_ECHO_PIN = 15

# ============================================================================
# 2. SYSTEM STATE & LOCKS
# ============================================================================
class SystemState(Enum):
    IDLE = "idle"
    AI_RUNNING = "ai_running"
    SOS_ACTIVE = "sos_active"

# Thread Locks
state_lock = threading.Lock()
audio_hw_lock = threading.Lock()
tts_lock = threading.Lock()

# Global Variables
current_state = SystemState.IDLE
active_sos_session = None
streaming_active = False
sos_start_time = None
sos_was_active_with_backend = False

# Silence warnings
warnings.filterwarnings("ignore", module="gpiozero")
warnings.filterwarnings("ignore", category=Warning)


# ============================================================================
# 3. HELPER FUNCTIONS
# ============================================================================
def backend_request(method, path, **kwargs):
    """Make an HTTP request to the Flask backend."""
    path = path if path.startswith("/") else f"/{path}"
    timeout = kwargs.pop("timeout", 10)
    try:
        response = requests.request(method, f"{BACKEND_URL}{path}", timeout=timeout, **kwargs)
        return response
    except RequestException as exc:
        raise RuntimeError(f"Network error communicating with {BACKEND_URL}: {exc}")

def _default_sink_is_bluetooth_playback():
    """Detect if audio should be routed to a Bluetooth headset via Pulse/PipeWire."""
    try:
        r = subprocess.run(["pactl", "get-default-sink"], capture_output=True, text=True, timeout=1.5, check=False)
        if r.returncode == 0 and r.stdout.strip() and "bluez" in r.stdout.lower():
            return True
    except (FileNotFoundError, subprocess.TimeoutExpired):
        pass
    try:
        r = subprocess.run(["wpctl", "inspect", "@DEFAULT_AUDIO_SINK@"], capture_output=True, text=True, timeout=1.5, check=False)
        if r.returncode == 0 and "bluez" in r.stdout.lower():
            return True
    except (FileNotFoundError, subprocess.TimeoutExpired):
        pass
    return False

def get_current_record_device():
    return USB_AUDIO_RECORD_DEVICE

def get_current_playback_device():
    return BT_PLAYBACK_DEVICE if _default_sink_is_bluetooth_playback() else USB_AUDIO_PLAYBACK_DEVICE

def is_system_idle():
    with state_lock:
        return current_state == SystemState.IDLE

def set_system_state(new_state):
    with state_lock:
        global current_state
        current_state = new_state
        print(f"[State] System changed to: {new_state.value}")

def cleanup_temp_files(exclude=[]):
    """Delete leftover temp files to free up space and prevent stale data."""
    temp_files = [TEMP_IMAGE, TEMP_AUDIO, "/tmp/sos_frame.jpg", "/tmp/sos_pi_audio.wav", "/tmp/sos_family_audio.wav"]
    for f in temp_files:
        if f not in exclude and os.path.exists(f):
            try:
                os.remove(f)
            except:
                pass


# ============================================================================
# 4. HARDWARE INIT & CLEANUP
# ============================================================================
btn_ai = None
btn_sos = None
ultrasonic = None
_gpio_shutdown_done = False

try:
    btn_ai = Button(AI_BUTTON_PIN)
    btn_sos = Button(SOS_BUTTON_PIN)
    ultrasonic = DistanceSensor(echo=ULTRASONIC_ECHO_PIN, trigger=ULTRASONIC_TRIG_PIN, max_distance=2)
    print("✅ GPIO initialized successfully!")
except Exception as e:
    print(f"❌ GPIO Init Error: {e}")

def release_gpio():
    global btn_ai, btn_sos, ultrasonic
    for dev in (btn_ai, btn_sos, ultrasonic):
        if dev:
            try: dev.close()
            except: pass

def _graceful_shutdown(_signum=None, _frame=None):
    global _gpio_shutdown_done
    if _gpio_shutdown_done: return
    _gpio_shutdown_done = True
    print("\nShutting down, releasing GPIO...")
    cleanup_temp_files()
    release_gpio()
    sys.exit(0)


# ============================================================================
# 5. CORE AI/MEDIA FUNCTIONS (TTS, Capture, Record)
# ============================================================================
class PiperTTSManager:
    """
    High-performance Piper TTS Daemon.
    Keeps the ONNX model loaded in memory via a persistent subprocess.
    Uses --json-input to stream requests instantly.
    Achieves ~0.2s latency instead of 3-4s model-loading latency.
    """
    def __init__(self, piper_path, model_path):
        self.piper_path = piper_path
        self.model_path = model_path
        self.process = None
        self.lock = threading.Lock()
        self.use_fallback = False
        self.start_process()

    def start_process(self):
        if self.use_fallback:
            return
        if self.process is not None:
            try: self.process.terminate()
            except: pass
        self.process = subprocess.Popen(
            [self.piper_path, "--model", self.model_path, "--json-input"],
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            text=True
        )
        time.sleep(0.5)
        if self.process.poll() is not None:
            print("⚠️ Piper --json-input not supported. Using standard fallback mode.")
            self.use_fallback = True

    def synthesize(self, text, output_file):
        with self.lock:
            if self.use_fallback:
                return self._synthesize_fallback(text, output_file)
            
            if self.process.poll() is not None:
                self.start_process()
                if self.use_fallback:
                    return self._synthesize_fallback(text, output_file)
            
            if os.path.exists(output_file): os.remove(output_file)
            marker_file = output_file + ".marker.wav"
            if os.path.exists(marker_file): os.remove(marker_file)
                
            try:
                # Send the main utterance
                self.process.stdin.write(json.dumps({"text": text, "output_file": output_file}) + "\n")
                # Send a micro-utterance to generate a marker file
                # Piper processes sequentially. When marker is created, main file is complete.
                self.process.stdin.write(json.dumps({"text": ".", "output_file": marker_file}) + "\n")
                self.process.stdin.flush()
            except BrokenPipeError:
                self.start_process()
                return self._synthesize_fallback(text, output_file)
            
            # Poll for marker
            start_time = time.time()
            while time.time() - start_time < 60.0:
                if os.path.exists(marker_file):
                    time.sleep(0.02) # Allow filesystem to finalize
                    try: os.remove(marker_file)
                    except: pass
                    return os.path.exists(output_file) and os.path.getsize(output_file) > 100
                time.sleep(0.05)
            
            return False

    def _synthesize_fallback(self, text, output_file):
        res = subprocess.run(
            [self.piper_path, "--model", self.model_path, "--output_file", output_file],
            input=text.encode("utf-8"),
            capture_output=True,
            timeout=60
        )
        return res.returncode == 0 and os.path.exists(output_file)

# Initialize the persistent Daemon globally
tts_manager = PiperTTSManager(PIPER_PATH, PIPER_MODEL)

def speak(text, wait_for_completion=True):
    """Text-to-Speech using an optimized streaming pipeline. Plays audio sequentially via aplay."""
    if not tts_lock.acquire(blocking=wait_for_completion):
        return

    try:
        print(f"🗣️ TTS: {text}")
        
        # Split text into sentences for streaming synthesis
        sentences = [s.strip() for s in re.split(r'(?<=[.!?])\s+', text) if len(s.strip()) > 0]
        if not sentences:
            sentences = [text]

        playback_device = get_current_playback_device()
        audio_queue = queue.Queue()
        SENTINEL = "DONE"

        def producer():
            for sentence in sentences:
                # Skip very tiny fragments that Piper might choke on
                if len(sentence) < 2:
                    continue
                wav_path = f"/tmp/tts_part_{uuid.uuid4().hex}.wav"
                success = tts_manager.synthesize(sentence, wav_path)
                if success:
                    audio_queue.put(wav_path)
                else:
                    print(f"⚠️ Piper skipped fragment: {sentence}")
            audio_queue.put(SENTINEL)

        def consumer():
            try:
                while True:
                    wav_path = audio_queue.get()
                    if wav_path == SENTINEL:
                        break
                    
                    try:
                        with audio_hw_lock:
                            subprocess.run(["aplay", "-q", "-D", playback_device, wav_path])
                    except Exception as e:
                        print(f"aplay error: {e}")
                    finally:
                        if os.path.exists(wav_path):
                            try: os.remove(wav_path)
                            except: pass
            finally:
                tts_lock.release()

        # Start generating audio in the background
        threading.Thread(target=producer, daemon=True).start()

        if wait_for_completion:
            consumer() # Block current thread until all audio is played
        else:
            threading.Thread(target=consumer, daemon=True).start()

    except Exception as e:
        print(f"❌ TTS Error: {e}")
        tts_lock.release()

def capture_image():
    """Capture a single high-quality image for the AI Pipeline."""
    try:
        cmd = ["rpicam-jpeg", "-o", TEMP_IMAGE, "-t", "1000", "--nopreview", "--width", "460", "--height", "460"]
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
        return result.returncode == 0 and os.path.exists(TEMP_IMAGE) and os.path.getsize(TEMP_IMAGE) > 0
    except:
        return False

def record_audio(duration=4, output_file=TEMP_AUDIO):
    """Record a user query via the microphone."""
    try:
        record_device = get_current_record_device()
        with audio_hw_lock:
            result = subprocess.run(
                ["arecord", "-D", record_device, "-c", "1", "-d", str(duration), "-f", "S16_LE", "-r", "16000", output_file],
                capture_output=True, text=True, timeout=duration + 5
            )
        return result.returncode == 0
    except:
        return False


# ============================================================================
# 6. AI PIPELINE
# ============================================================================
def run_ai_pipeline():
    """Triggered by the AI Button. Records query -> Analyzes image -> Speaks answer."""
    if not is_system_idle():
        speak("System busy, please wait")
        return
    
    set_system_state(SystemState.AI_RUNNING)
    print("▶️ AI Pipeline Started")
    try:
        speak("Please ask your question")
        if not record_audio(4):
            speak("Microphone error")
            return
        
        speak("Processing")
        if not capture_image():
            speak("Camera error")
            return
        
        # 1. Transcribe the audio
        question = "What do you see?"
        if os.path.exists(TEMP_AUDIO):
            with open(TEMP_AUDIO, 'rb') as f:
                r_stt = backend_request("POST", "/transcribe", files={'audio': f}, timeout=20)
                if r_stt.ok:
                    question = r_stt.json().get('text', question)
                    print(f"User asked: {question}")
        
        # 2. Send image and query to AI
        final_q = question if question != "What do you see?" else "What do you see? Are there any people and what are their emotions?"
        r = None
        if os.path.exists(TEMP_IMAGE):
            with open(TEMP_IMAGE, 'rb') as f:
                r = backend_request(
                    "POST", "/detect", 
                    files={'image': f}, data={'question': final_q, 'lang': CURRENT_LANG}, timeout=60
                )
        
        # 3. Speak response
        if r and r.ok:
            answer = r.json().get('answer', 'I see something but cannot describe it.')
            print(f"AI Answer: {answer}")
            speak(answer, wait_for_completion=True)
            # Log to Family Dashboard
            backend_request("POST", "/log", json={'glassId': GLASS_ID, 'question': question, 'answer': answer}, timeout=5)
        else:
            speak("Server error")

    except Exception as e:
        print(f"AI Pipeline Error: {e}")
        speak("Connection failed")
    finally:
        cleanup_temp_files()
        set_system_state(SystemState.IDLE)


# ============================================================================
# 7. SOS & FULL-DUPLEX COMMUNICATION
# ============================================================================
def trigger_sos():
    """Triggered by the SOS Button. Initiates live streaming session with Family App."""
    global active_sos_session, streaming_active, sos_start_time, sos_was_active_with_backend
    
    if not is_system_idle():
        speak("System busy")
        return
    
    set_system_state(SystemState.SOS_ACTIVE)
    sos_was_active_with_backend = False
    print("🚨 SOS Triggered")
    speak("Requesting emergency help")
    
    try:
        r = backend_request("POST", "/help/request", json={"glassId": GLASS_ID, "trigger": "physical_button"}, timeout=10)
        if r.ok:
            active_sos_session = r.json()
            streaming_active = True
            sos_start_time = time.time()
            sos_was_active_with_backend = False
            print("🚨 SOS Session Created")
            speak("Emergency mode activated")
        else:
            speak("SOS failed")
            set_system_state(SystemState.IDLE)
    except Exception as e:
        print(f"SOS Request Error: {e}")
        speak("Network error")
        set_system_state(SystemState.IDLE)

def check_sos_active():
    """Poll backend to check if the family is actively viewing the SOS session."""
    try:
        res = backend_request("GET", "/help/active", params={"glassId": GLASS_ID}, timeout=5)
        return res.json().get('active', False) if res.ok else False
    except:
        return False

def sos_video_stream_loop():
    """Continuously upload camera frames while SOS is active."""
    global streaming_active, active_sos_session
    frame_path = "/tmp/sos_frame.jpg"
    
    while True:
        if current_state == SystemState.SOS_ACTIVE and streaming_active and active_sos_session:
            try:
                # Capture frame using standard proven command
                subprocess.run(
                    ["rpicam-still", "-o", frame_path, "-t", "500", "--nopreview", "--width", "640", "--height", "480", "--encoding", "jpg"],
                    check=True, capture_output=True, timeout=10
                )
                
                # Upload frame to Flask server
                if os.path.exists(frame_path) and os.path.getsize(frame_path) > 0:
                    with open(frame_path, 'rb') as f:
                        img_bytes = f.read()
                    
                    if len(img_bytes) > 0:
                        backend_request(
                            "POST", "/help/frame", 
                            files={'image': ("frame.jpg", img_bytes, "image/jpeg")},
                            data={'sessionId': active_sos_session['sessionId']}, timeout=10
                        )
            except Exception as e:
                print(f"Video stream error: {e}")
            time.sleep(0.1)
        else:
            time.sleep(0.5)

def sos_audio_send_loop():
    """Continuously record and upload microphone audio while SOS is active."""
    while True:
        if current_state == SystemState.SOS_ACTIVE and streaming_active and active_sos_session:
            try:
                pi_audio = "/tmp/sos_pi_audio.wav"
                record_device = get_current_record_device()
                
                # Hardware lock ensures arecord doesn't crash when aplay is speaking
                with audio_hw_lock:
                    subprocess.run(["pkill", "-f", "arecord"], capture_output=True)
                    subprocess.run(
                        ["arecord", "-D", record_device, "-c", "1", "-d", "2", "-f", "S16_LE", "-r", "16000", pi_audio],
                        check=True, capture_output=True, timeout=3
                    )
                    
                if os.path.exists(pi_audio) and os.path.getsize(pi_audio) > 44:
                    with open(pi_audio, 'rb') as f:
                        audio_bytes = f.read()
                    if len(audio_bytes) > 0:
                        backend_request(
                            "POST", "/help/audio",
                            files={'audio': ("audio.wav", audio_bytes, "audio/wav")},
                            data={'sessionId': active_sos_session['sessionId'], 'sender': 'blind'}, timeout=5
                        )
                if os.path.exists(pi_audio): os.remove(pi_audio)
            except Exception as e:
                print(f"Audio send error: {e}")
            time.sleep(0.1)
        else:
            time.sleep(0.2)

def sos_audio_receive_loop():
    """Continuously pull and play family audio messages while SOS is active."""
    last_pull_ts = 0
    while True:
        if current_state == SystemState.SOS_ACTIVE and streaming_active and active_sos_session:
            try:
                res = backend_request(
                    "GET", "/help/audio/pull",
                    params={'sessionId': active_sos_session['sessionId'], 'role': 'blind', 'after': last_pull_ts}, timeout=2
                )
                if not res.ok: continue
                
                msgs = res.json().get('messages', [])
                if msgs:
                    last_pull_ts = msgs[-1]['ts']
                    for msg in msgs:
                        family_audio = "/tmp/sos_family_audio.wav"
                        with open(family_audio, 'wb') as f:
                            f.write(base64.b64decode(msg['b64']))
                        
                        playback_device = get_current_playback_device()
                        # Hardware lock prevents playing audio while recording
                        with audio_hw_lock:
                            subprocess.run(["pkill", "-f", "aplay"], capture_output=True)
                            subprocess.run(["aplay", "-q", "-D", playback_device, family_audio], timeout=3)
                            
                        if os.path.exists(family_audio): os.remove(family_audio)
            except Exception as e:
                pass
            time.sleep(0.2)
        else:
            last_pull_ts = 0
            time.sleep(0.2)

def sos_monitor_loop():
    """Monitor SOS status. Closes SOS session if family hangs up or doesn't answer."""
    global streaming_active, active_sos_session, sos_start_time, sos_was_active_with_backend
    SOS_FAMILY_NO_RESPONSE_S = 90
    
    while True:
        if current_state == SystemState.SOS_ACTIVE:
            elapsed = time.time() - sos_start_time if sos_start_time else 0
            backend_active = check_sos_active()
            
            if backend_active:
                sos_was_active_with_backend = True

            # End SOS if Family answered and then hung up
            if sos_was_active_with_backend and not backend_active:
                print("SOS session ended by family")
                streaming_active = False
                active_sos_session = None
                sos_start_time = None
                sos_was_active_with_backend = False
                set_system_state(SystemState.IDLE)
                cleanup_temp_files()
                speak("Emergency call ended")

            # End SOS if Family never answers within 90s
            elif not sos_was_active_with_backend and elapsed > SOS_FAMILY_NO_RESPONSE_S and not backend_active:
                print("SOS timed out — no family response within 90s")
                streaming_active = False
                active_sos_session = None
                sos_start_time = None
                sos_was_active_with_backend = False
                set_system_state(SystemState.IDLE)
                cleanup_temp_files()
                speak("No response from family, resuming normal operation")
        time.sleep(2)


# ============================================================================
# 8. OBSTACLE DETECTION LOOP
# ============================================================================
def ultrasonic_loop():
    """Continuously measure distance and warn user. Pauses automatically during AI/SOS."""
    last_warning_time = 0
    warning_cooldown = 5
    while True:
        if current_state == SystemState.IDLE and ultrasonic:
            try:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")
                    d_m = float(ultrasonic.distance)

                current_time = time.time()
                if current_time - last_warning_time <= warning_cooldown:
                    time.sleep(0.1)
                    continue
                
                # Ignore invalid readings
                if d_m <= 0 or d_m > 2.5:
                    time.sleep(0.1)
                    continue

                if 1.0 < d_m <= 1.25:
                    speak("Obstacle", wait_for_completion=False)
                    last_warning_time = current_time
                elif 0.5 < d_m <= 1.0:
                    speak("Obstacle close", wait_for_completion=False)
                    last_warning_time = current_time
                elif d_m <= 0.5:
                    speak("Obstacle very close", wait_for_completion=False)
                    last_warning_time = current_time
            except Exception:
                pass
        time.sleep(0.1)


# ============================================================================
# 9. MAIN ENTRY POINT
# ============================================================================
if __name__ == "__main__":
    print(f"[Config] BASE_DIR    : {BASE_DIR}")
    print(f"[Config] PIPER_PATH  : {PIPER_PATH}  (Exists: {os.path.exists(PIPER_PATH)})")
    print(f"[Config] PIPER_MODEL : {PIPER_MODEL}  (Exists: {os.path.exists(PIPER_MODEL)})")
    print(f"[Config] BACKEND_URL : {BACKEND_URL}")

    if not os.path.exists(PIPER_PATH):
        print("❌ FATAL: Piper binary not found.")
    elif not os.path.exists(PIPER_MODEL):
        print("❌ FATAL: Piper model not found.")
    elif btn_ai and btn_sos and ultrasonic:
        # Register Graceful Exit
        atexit.register(_graceful_shutdown)
        signal.signal(signal.SIGINT, _graceful_shutdown)
        signal.signal(signal.SIGTERM, _graceful_shutdown)

        # Attach Hardware Event Listeners
        btn_ai.when_pressed = lambda: threading.Thread(target=run_ai_pipeline, daemon=True).start()
        btn_sos.when_pressed = lambda: threading.Thread(target=trigger_sos, daemon=True).start()

        print(f"\n🚀 VisionBridge Pi Client Started (Glass ID: {GLASS_ID})")
        
        # Start Background Daemons
        threading.Thread(target=sos_video_stream_loop, daemon=True).start()
        threading.Thread(target=sos_audio_send_loop, daemon=True).start()
        threading.Thread(target=sos_audio_receive_loop, daemon=True).start()
        threading.Thread(target=sos_monitor_loop, daemon=True).start()
        threading.Thread(target=ultrasonic_loop, daemon=True).start()
        
        # Keep main thread alive
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            _graceful_shutdown()
    else:
        print("❌ GPIO not fully initialized. Hardware error or pin already in use.")