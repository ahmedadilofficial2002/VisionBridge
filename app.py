#app.py

import os,time,uuid,base64,threading,tempfile,hashlib
from collections import defaultdict,deque
from flask import Flask,request,jsonify,send_file
from flask_cors import CORS
import requests
import whisper

app=Flask(__name__)
CORS(app)

# -------- Existing AI config ----------
VISION_MODEL="qwen3-vl:2b-instruct-q4_K_M"
OLLAMA_URL="http://127.0.0.1:11434/api/generate"

# Load Whisper once at startup for speed
print("Loading Whisper model...")
whisper_model = whisper.load_model("base")
print("Whisper model loaded.")

# -------- Shared state ----------
help_lock=threading.Lock()
help_session=None

# session logs stored by glassId
session_logs = defaultdict(list)

# latest live frame from Pi
live_frames={}

# simple audio message relay
help_audio=defaultdict(list)

# Push tokens registered by family app
push_tokens={}

# ---------- RASPBERRY PI GPIO (Buttons) ----------
try:
    from gpiozero import Button
    # Button 1: GPIO 17 (AI Pipeline Trigger)
    # Button 2: GPIO 27 (Emergency SOS)
    btn_ai = Button(17)
    btn_sos = Button(27)

    def on_ai_press():
        print("PI: AI button pressed")
        # In a real scenario, this would trigger a capture and detect call.
        # Since this is the server, we might broadcast an event or just log it.

    def on_sos_press():
        print("PI: SOS button pressed")
        # Trigger help request automatically
        try:
            requests.post("http://127.0.0.1:5001/help/request", json={"glassId": "VB-0001-2024", "trigger": "physical_button"}, timeout=5)
        except Exception as e:
            print(f"Internal SOS request failed: {e}")

    btn_ai.when_pressed = on_ai_press
    btn_sos.when_pressed = on_sos_press
    print("GPIO Buttons initialized (GPIO 17, 27)")
except (ImportError, Exception) as e:
    print(f"GPIO not available or error: {e}")


# Push tokens registered by family app (stored as list per glassId)
push_tokens=defaultdict(set)

# ---------- PUSH NOTIFICATION ----------
def send_expo_push(glassId,title,body,data=None):
    # Get copy of tokens to avoid modification during iteration
    tokens = list(push_tokens.get(glassId, []))
    print(f"Sending push to {len(tokens)} devices for {glassId}")
    for token in tokens:
        try:
            requests.post(
                "https://exp.host/--/api/v2/push/send",
                json={
                    "to": token,
                    "title": title,
                    "body": body,
                    "sound": "default",
                    "priority": "high",
                    "badge": 1,
                    "data": data or {}
                },
                timeout=8
            )
        except Exception as e:
            print(f'Push error for token {token}:',e)


@app.route('/push/register',methods=['POST'])
def register_push():
    data=request.get_json() or {}
    glassId=data.get('glassId')
    token=data.get('token')

    if not glassId or not token:
        return jsonify({'error':'bad payload'}),400

    push_tokens[glassId].add(token)
    print(f"PI: Registered token for {glassId}. Total tokens: {len(push_tokens[glassId])}")
    return jsonify({'ok':True})


# ---------- SOS HELP SESSION ----------
@app.route('/help/request',methods=['POST'])
def request_help():
    global help_session

    data=request.get_json() or {}
    glassId=data.get('glassId','VB-0001-2024')

    with help_lock:
        help_session={
            'sessionId':str(uuid.uuid4()),
            'glassId':glassId,
            'status':'active',
            'startedAt':int(time.time()*1000)
        }

    send_expo_push(
        glassId,
        'VisionBridge Emergency',
        'Ahmed requests assistance. Tap to join.',
        {
          'screen':'FamilyHelpCall',
          'sessionId':help_session['sessionId']
        }
    )

    return jsonify(help_session)


@app.route('/help/active')
def active_help():
    global help_session
    glassId = request.args.get('glassId')
    
    if not help_session:
        return jsonify({'active':False})
    
    # If a specific glassId is requested, filter for it
    if glassId and help_session.get('glassId') != glassId:
        return jsonify({'active':False})

    return jsonify({
      'active':True,
      'session':help_session
    })

@app.route('/detect', methods=['POST'])
def detect():
    if 'image' not in request.files:
        return jsonify({'error': 'no image'}), 400

    q = request.form.get('question', 'What do you see?')
    lang = request.form.get('lang', 'en')
    img = request.files['image'].read()

    # Dynamic prompt based on language
    prompts = {
        'ar': f"أنت مساعد بصري للأشخاص المكفوفين. صف ما تراه بدقة، بما في ذلك الأشياء والأشخاص وتعبيرات وجوههم (سعيد، حزين، غاضب، إلخ). السؤال: {q}. أجب باختصار.",
        'fr': f"Vous êtes un assistant visuel pour aveugles. Décrivez ce que vous voyez, y compris les objets, les personnes et leurs expressions faciales (joyeux, triste, en colère, etc.). Question: {q}. Répondez de manière concise.",
        'en': f"You are a visual assistant for the blind. Describe the scene accurately, including objects, people, and their facial expressions (happy, sad, angry, etc.). Question: {q}. Answer concisely."
    }
    prompt = prompts.get(lang, prompts['en'])

    img_b64 = base64.b64encode(img).decode()

    try:
        r = requests.post(
            OLLAMA_URL,
            json={
                "model": VISION_MODEL,
                "prompt": prompt,
                "images": [img_b64],
                "stream": False
            },
            timeout=120
        )
        r.raise_for_status()
        answer = r.json().get("response", "No response from model.")
        return jsonify({"answer": answer})
    except Exception as e:
        print(f"Ollama error: {e}")
        return jsonify({"error": str(e)}), 500

@app.route('/transcribe', methods=['POST'])
def transcribe():
    if 'audio' not in request.files:
        return jsonify({'error': 'no audio'}), 400

    f = request.files['audio']

    # Use a safer temp file handling
    with tempfile.NamedTemporaryFile(delete=False, suffix=".wav") as tmp:
        tmp.write(f.read())
        tmp_path = tmp.name

    try:
        result = whisper_model.transcribe(tmp_path)
        return jsonify({"text": result["text"]})
    except Exception as e:
        print(f"Transcription error: {e}")
        return jsonify({"error": str(e)}), 500
    finally:
        if os.path.exists(tmp_path):
            os.unlink(tmp_path)

@app.route('/log', methods=['POST'])
def log_session():
    data = request.get_json() or {}
    glassId = data.get('glassId')
    if not glassId:
        return jsonify({'error': 'missing glassId'}), 400
    
    session_logs[glassId].append({
        'question': data.get('question'),
        'answer': data.get('answer'),
        'ts': data.get('ts', int(time.time()*1000)),
        'cache': data.get('cache', False)
    })
    
    # Keep only last 100 logs
    if len(session_logs[glassId]) > 100:
        session_logs[glassId].pop(0)
        
    return jsonify({'ok': True})

@app.route('/logs', methods=['GET'])
def get_logs():
    glassId = request.args.get('glassId')
    if not glassId:
        return jsonify({'error': 'missing glassId'}), 400
    
    return jsonify({'logs': session_logs.get(glassId, [])[::-1]}) # Return reversed (latest first)

@app.route('/help/end',methods=['POST'])
def end_help():
    global help_session
    help_session=None
    return jsonify({'ok':True})


# ---------- PI CAMERA STREAM ----------
@app.route('/help/frame',methods=['POST'])
def upload_frame():

    if 'image' not in request.files:
        return jsonify({'error':'no frame'}),400

    sessionId=request.form['sessionId']

    img=request.files['image'].read()

    live_frames[sessionId]={
      'image_b64':base64.b64encode(img).decode(),
      'ts':int(time.time()*1000)
    }

    return jsonify({'ok':True})


@app.route('/help/frame/latest')
def latest_frame():

    sid=request.args.get('sessionId')

    return jsonify({
      'frame':live_frames.get(sid)
    })


# ---------- AUDIO TALKBACK ----------
@app.route('/help/audio',methods=['POST'])
def push_audio():
    sessionId=request.form.get('sessionId')
    sender=request.form.get('sender')
    f=request.files.get('audio')
    
    if not sessionId or not f:
        return jsonify({'error':'missing data'}),400
        
    data = f.read()
    mime = f.content_type or 'audio/wav'
    
    if sender == 'family':
        # Convert family .m4a to .wav so Pi can play it with aplay
        import subprocess
        with tempfile.NamedTemporaryFile(delete=False, suffix=".m4a") as tmp_in:
            tmp_in.write(data)
            tmp_in_path = tmp_in.name
        tmp_out_path = tmp_in_path + ".wav"
        try:
            subprocess.run(["ffmpeg", "-y", "-i", tmp_in_path, "-ar", "16000", "-ac", "1", tmp_out_path], check=True, capture_output=True)
            with open(tmp_out_path, 'rb') as f_wav:
                data = f_wav.read()
            mime = "audio/wav"
        except Exception as e:
            print(f"FFmpeg conversion error: {e}")
        finally:
            if os.path.exists(tmp_in_path): os.unlink(tmp_in_path)
            if os.path.exists(tmp_out_path): os.unlink(tmp_out_path)
    elif sender == 'blind':
        mime = "audio/wav"

    b64_data=base64.b64encode(data).decode()
    
    # Optional: transcribe blind audio to check for commands like "end"
    transcript = ""
    if sender == 'blind':
        try:
            # We need to save to temp file for whisper
            with tempfile.NamedTemporaryFile(delete=False, suffix=".wav") as tmp:
                tmp.write(data)
                tmp_path = tmp.name
            res = whisper_model.transcribe(tmp_path)
            transcript = res.get("text", "")
            os.unlink(tmp_path)
        except Exception as e:
            print(f"Internal transcription error: {e}")

    msgs=help_audio[sessionId]
    msg={
        'id':len(msgs)+1,
        'sender':sender,
        'b64':b64_data,
        'mime':mime,
        'ts':int(time.time()*1000),
        'transcript': transcript
    }
    msgs.append(msg)

    if len(msgs)>50:
        del msgs[:20]

    return jsonify({'ok':True, 'transcript': transcript})


@app.route('/help/audio/pull')
def pull_audio():

    sid=request.args['sessionId']
    role=request.args['role']
    after=int(request.args.get('after',0))

    wanted='blind' if role=='family' else 'family'

    msgs=[
      m for m in help_audio[sid]
      if m['sender']==wanted and m['ts']>after
    ]

    return jsonify({'messages':msgs})


@app.route('/')
def index():
    return "VisionBridge Server is Running (Port 5001)"

@app.route('/health')
def health():
    return jsonify({'status':'ok'})

# ---------- TTS Endpoint (Better Quality) ----------
@app.route('/tts', methods=['POST'])
def text_to_speech():
    data = request.get_json() or {}
    text = data.get('text', '')
    lang = data.get('lang', 'en')
    
    if not text:
        return jsonify({'error': 'no text'}), 400
    
    temp_file_path = None
    try:
        print(f"Generating TTS for: {text}")
        tts = gTTS(text=text, lang=lang, slow=False)
        temp_file = tempfile.NamedTemporaryFile(delete=False, suffix='.mp3')
        temp_file_path = temp_file.name
        temp_file.close()
        tts.save(temp_file_path)
        print(f"TTS saved to: {temp_file_path}")
        
        # Use Flask's send_file
        return send_file(temp_file_path, mimetype='audio/mpeg')
    except Exception as e:
        print(f"TTS error: {e}")
        return jsonify({'error': str(e)}), 500
    finally:
        # Cleanup temp file after response is sent
        if temp_file_path and os.path.exists(temp_file_path):
            try:
                # Small delay to ensure file is not in use
                time.sleep(0.1)
                os.unlink(temp_file_path)
            except:
                pass


if __name__=='__main__':
    app.run(
      host='0.0.0.0',
      port=5001,
      threaded=True
    )