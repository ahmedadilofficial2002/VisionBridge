// ─── BlindHomeScreen ──────────────────────────────────────────────────────────
//
// Fully compatible with Expo Go — uses expo-av for audio recording.
//
// UX Flow:
//   IDLE       → camera live, mic button visible, "Press & hold to speak"
//   RECORDING  → user holds mic button → audio captured via expo-av
//   PROCESSING → audio sent to /transcribe (Whisper), result sent to /detect
//   SPEAKING   → TTS plays the answer → back to IDLE
//
// Wake-word "VB": if the transcript starts with "vb", we strip it and treat
//   the remainder as the question — no always-on background listener needed.
//
import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity,
  Animated, Vibration, StatusBar, ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Audio } from 'expo-av';
import * as Speech from 'expo-speech';
import * as ImageManipulator from 'expo-image-manipulator';
import { useTranslation } from 'react-i18next';
import { COLORS, RADIUS, SPACING } from '../constants/theme';
import {
  detectScene, transcribeAudio, logSession, checkHealth, requestHelpSession,
} from '../services/backend';

// Optional (requires dev build): native speech recognition
let ExpoSpeechRecognition = null;
try {
  // eslint-disable-next-line global-require
  ExpoSpeechRecognition = require('expo-speech-recognition');
} catch {
  ExpoSpeechRecognition = null;
}

// ── Constants ─────────────────────────────────────────────────────────────────
const APP_STATE = {
  IDLE:       'IDLE',
  RECORDING:  'RECORDING',
  PROCESSING: 'PROCESSING',
  SPEAKING:   'SPEAKING',
};

const LANG_LOCALE = { ar: 'ar', fr: 'fr-FR', en: 'en-US' };
const SNAPSHOT_WIDTH = 460;
const SNAPSHOT_HEIGHT = 360;
const MAX_ANALYZE_MS = 40_000;
const HELP_KEYWORDS = ['help', 'emergency', 'نجدة', 'ساعد', 'مساعدة', 'secours', 'aide', 'sos'];
const WAKE_WORD = 'vb';
const LANG_KEYWORDS = {
  ar: ['arabic', 'عربي', 'لغة عربية'],
  fr: ['french', 'français', 'france', 'لغة فرنسية'],
  en: ['english', 'انجليزي', 'لغة انجليزية'],
};

const RECORDING_OPTIONS = {
  android: {
    extension:        '.m4a',
    outputFormat:     Audio.AndroidOutputFormat.MPEG_4,
    audioEncoder:     Audio.AndroidAudioEncoder.AAC,
    sampleRate:       16000,
    numberOfChannels: 1,
    bitRate:          64000,
  },
  ios: {
    extension:            '.m4a',
    outputFormat:         Audio.IOSOutputFormat.MPEG4AAC,
    audioQuality:         Audio.IOSAudioQuality.MEDIUM,
    sampleRate:           16000,
    numberOfChannels:     1,
    bitRate:              64000,
    linearPCMBitDepth:    16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat:     false,
  },
  web: {},
};

// ── Component ─────────────────────────────────────────────────────────────────
export default function BlindHomeScreen({ navigation, route }) {
  const { t, i18n } = useTranslation();
  const glassId = route.params?.glassId || 'VB-0001-2024';

  const [appState,    setAppState]    = useState(APP_STATE.IDLE);
  const [statusMsg,   setStatusMsg]   = useState('');
  const [serverOk,    setServerOk]    = useState(true);
  const [audioPerm,   setAudioPerm]   = useState(false);
  const [recDuration, setRecDuration] = useState(0);
  const [isAlwaysOn,  setIsAlwaysOn]  = useState(true); // Default to voice-active

  const cameraRef     = useRef(null);
  const recordingRef  = useRef(null);
  const appStateRef   = useRef(APP_STATE.IDLE);
  const durationTimer = useRef(null);
  const autoStopTimer = useRef(null);
  const latestTranscriptRef = useRef('');
  const speechResultSubRef = useRef(null);

  const [camPerm, requestCamPerm] = useCameraPermissions();

  const pulseAnim = useRef(new Animated.Value(1)).current;
  const ringAnim  = useRef(new Animated.Value(0)).current;
  const pulseLoop = useRef(null);

  const setStateSynced = (s) => {
    appStateRef.current = s;
    setAppState(s);
  };

  // ── Pulse animation while recording ──────────────────────────────────────
  useEffect(() => {
    if (appState === APP_STATE.RECORDING) {
      pulseLoop.current = Animated.loop(
        Animated.sequence([
          Animated.parallel([
            Animated.timing(pulseAnim, { toValue: 1.22, duration: 600, useNativeDriver: true }),
            Animated.timing(ringAnim,  { toValue: 1,    duration: 600, useNativeDriver: true }),
          ]),
          Animated.parallel([
            Animated.timing(pulseAnim, { toValue: 1.00, duration: 600, useNativeDriver: true }),
            Animated.timing(ringAnim,  { toValue: 0.3,  duration: 600, useNativeDriver: true }),
          ]),
        ]),
      );
      pulseLoop.current.start();
    } else {
      pulseLoop.current?.stop();
      pulseAnim.setValue(1);
      ringAnim.setValue(0);
    }
  }, [appState]);

  // ── Mount ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    requestCamPerm();
    (async () => {
      const { granted } = await Audio.requestPermissionsAsync();
      setAudioPerm(granted);
      await Audio.setAudioModeAsync({
        allowsRecordingIOS:        true,
        playsInSilentModeIOS:      true,
        staysActiveInBackground:   false,
        shouldDuckAndroid:         true,
        playThroughEarpieceAndroid: false,
      });
      const ok = await checkHealth();
      setServerOk(ok);
    })();

    return () => {
      speechResultSubRef.current?.remove?.();
      stopRecording(true);
      Speech.stop();
      clearInterval(durationTimer.current);
      clearTimeout(autoStopTimer.current);
    };
  }, []);

  // ── Start recording ───────────────────────────────────────────────────────
  const startRecording = useCallback(async () => {
    if (appStateRef.current !== APP_STATE.IDLE) return;
    if (!audioPerm) {
      const { granted } = await Audio.requestPermissionsAsync();
      if (!granted) return;
      setAudioPerm(true);
    }
    try {
      Vibration.vibrate(60);
      const { recording } = await Audio.Recording.createAsync(RECORDING_OPTIONS);
      recordingRef.current = recording;
      setStateSynced(APP_STATE.RECORDING);
      setRecDuration(0);
      durationTimer.current = setInterval(() => setRecDuration((d) => d + 1), 1000);
    } catch (err) {
      console.error('[VB] startRecording:', err);
    }
  }, [audioPerm]);

  // ── Stop recording (returns URI or null) ──────────────────────────────────
  const stopRecording = useCallback(async (discard = false) => {
    clearInterval(durationTimer.current);
    const rec = recordingRef.current;
    if (!rec) return null;
    recordingRef.current = null;
    try { await rec.stopAndUnloadAsync(); } catch { /* already stopped */ }
    if (discard) return null;
    return rec.getURI() ?? null;
  }, []);

  const speakAndReturn = useCallback((text) => {
    setStatusMsg(text);
    setStateSynced(APP_STATE.SPEAKING);
    Speech.speak(text, {
      language: LANG_LOCALE[i18n.language] ?? 'en-US',
      rate: 0.88,
      onDone:  returnToIdle,
      onError: returnToIdle,
    });
  }, [i18n.language, returnToIdle]);

  const runVisionPipeline = useCallback(async (question) => {
    setStateSynced(APP_STATE.PROCESSING);
    setStatusMsg(t('processing'));

    // Capture photo
    const photo = await cameraRef.current.takePictureAsync({
      quality: 0.72, skipProcessing: true, shutterSound: false,
    });

    // Resize before upload to speed up network transfer and model inference.
    const resized = await ImageManipulator.manipulateAsync(
      photo.uri,
      [{ resize: { width: SNAPSHOT_WIDTH, height: SNAPSHOT_HEIGHT } }],
      { compress: 0.78, format: ImageManipulator.SaveFormat.JPEG },
    );

    // Scene detection (Ollama via Flask) with hard UI timeout,
    // so the app never remains stuck in "analyzing".
    let analyzeTimer = null;
    const result = await Promise.race([
      detectScene(resized.uri, question, i18n.language),
      new Promise((_, reject) => {
        analyzeTimer = setTimeout(() => reject(new Error('Analysis is taking too long')), MAX_ANALYZE_MS);
      }),
    ]).finally(() => {
      if (analyzeTimer) clearTimeout(analyzeTimer);
    });

    // Log for Sara dashboard
    logSession(glassId, question, result.answer);

    // Speak answer
    const answer = result.answer || 'I could not analyze the image clearly.';
    speakAndReturn(answer);
  }, [i18n.language, speakAndReturn, t]);

  // ── Process voice commands ────────────────────────────────────────────────
  const processCommand = useCallback(async (text) => {
    const lowText = text.toLowerCase();
    console.log('[VB] processing command:', lowText);

    // 1. SOS / Help
    const wantsHelp = HELP_KEYWORDS.some((k) => lowText.includes(k));
    if (wantsHelp) {
      try {
        setStateSynced(APP_STATE.PROCESSING);
        setStatusMsg('Requesting family help...');
        const help = await requestHelpSession(glassId, text);
        navigation.navigate('BlindHelpCall', { session: help, glassId });
        return true;
      } catch (e) {
        console.warn('[VB] help request failed:', e?.message);
      }
    }

    // 2. Language Switch
    for (const [lang, keywords] of Object.entries(LANG_KEYWORDS)) {
      if (keywords.some((k) => lowText.includes(k))) {
        i18n.changeLanguage(lang);
        const msg = lang === 'ar' ? 'تم تغيير اللغة للعربية' : lang === 'fr' ? 'Langue changée en français' : 'Language changed to English';
        speakAndReturn(msg);
        return true;
      }
    }

    // 3. Wake Word "VB" -> Trigger AI Pipeline
    if (lowText.includes(WAKE_WORD) || lowText.includes('v b')) {
      // Strip wake word and run pipeline
      let question = text.replace(/^\s*v\.?\s*b\.?\s*/i, '').trim();
      if (!question) question = 'What do you see?';
      await runVisionPipeline(question);
      return true;
    }

    return false;
  }, [glassId, i18n, navigation, runVisionPipeline, speakAndReturn]);

  // ── Single-tap flow: listen 5s → STT → snap → detect → TTS ────────────────
  const startFiveSecondListen = useCallback(async () => {
    if (appStateRef.current !== APP_STATE.IDLE) return;

    latestTranscriptRef.current = '';
    Vibration.vibrate(60);
    setStateSynced(APP_STATE.RECORDING);
    setStatusMsg(t('listening'));
    setRecDuration(0);
    clearInterval(durationTimer.current);
    durationTimer.current = setInterval(() => setRecDuration((d) => d + 1), 1000);

    // Start native speech recognition if available (dev build)
    if (ExpoSpeechRecognition?.addSpeechRecognitionListener && ExpoSpeechRecognition?.ExpoSpeechRecognitionModule) {
      try {
        const perm = await ExpoSpeechRecognition.ExpoSpeechRecognitionModule.requestPermissionsAsync();
        if (perm?.granted) {
          speechResultSubRef.current?.remove?.();
          speechResultSubRef.current = ExpoSpeechRecognition.addSpeechRecognitionListener('result', (ev) => {
            const transcript = ev?.results?.[0]?.transcript ?? '';
            if (transcript) latestTranscriptRef.current = transcript;
          });

          ExpoSpeechRecognition.ExpoSpeechRecognitionModule.start({
            lang: LANG_LOCALE[i18n.language] ?? 'en-US',
            interimResults: true,
            maxAlternatives: 1,
            continuous: true,
            requiresOnDeviceRecognition: false,
            addsPunctuation: true,
          });
        }
      } catch (e) {
        console.warn('[VB] Speech recognition unavailable:', e?.message);
      }
    }

    // Always start audio recording as a fallback (and for consistent UX timer),
    // even if native STT is available.
    try {
      if (!audioPerm) {
        const { granted } = await Audio.requestPermissionsAsync();
        if (!granted) throw new Error('Microphone permission denied');
        setAudioPerm(true);
      }
      const { recording } = await Audio.Recording.createAsync(RECORDING_OPTIONS);
      recordingRef.current = recording;
    } catch (e) {
      console.warn('[VB] Audio recording failed:', e?.message);
    }

    // Auto-stop at 5 seconds and run pipeline
    clearTimeout(autoStopTimer.current);
    autoStopTimer.current = setTimeout(async () => {
      Vibration.vibrate(80);
      clearInterval(durationTimer.current);

      try {
        await ExpoSpeechRecognition?.ExpoSpeechRecognitionModule?.stop?.();
      } catch { /* ignore */ }
      
      speechResultSubRef.current?.remove?.();
      speechResultSubRef.current = null;
      const audioUri = await stopRecording(false);

      // Derive question
      let question = (latestTranscriptRef.current || '').trim();
      if (!question && audioUri) {
        try {
          question = await transcribeAudio(audioUri, i18n.language);
        } catch (e) {
          console.warn('[VB] backend transcription failed:', e?.message);
        }
      }

      if (!question) {
        returnToIdle();
        return;
      }

      // Process as command (Wake word, SOS, or Language)
      const handled = await processCommand(question);
      
      // If not handled as a command, just run vision pipeline normally
      if (!handled) {
        try {
          await runVisionPipeline(question);
        } catch (err) {
          console.error('[VB] pipeline error:', err);
          const errMsg =
            i18n.language === 'ar' ? 'حدث خطأ، حاول مجددًا' :
            i18n.language === 'fr' ? 'Une erreur est survenue' :
            'Something went wrong. Please try again.';
          speakAndReturn(errMsg);
        }
      }
    }, 5000);
  }, [audioPerm, i18n.language, navigation, runVisionPipeline, speakAndReturn, stopRecording, t]);

  const returnToIdle = useCallback(() => {
    clearTimeout(autoStopTimer.current);
    setStateSynced(APP_STATE.IDLE);
    setStatusMsg('');
    setRecDuration(0);
  }, []);

  // ── Continuous listening loop ──────────────────────────────────────────────
  useEffect(() => {
    let timer = null;
    if (isAlwaysOn && appState === APP_STATE.IDLE) {
      // Small delay before restarting to allow UI to breathe
      timer = setTimeout(() => {
        if (appStateRef.current === APP_STATE.IDLE) {
          startFiveSecondListen();
        }
      }, 1500);
    }
    return () => clearTimeout(timer);
  }, [isAlwaysOn, appState, startFiveSecondListen]);

  // ── UI config per state ───────────────────────────────────────────────────
  const cfg = {
    [APP_STATE.IDLE]:       { 
      color: COLORS.cyan,    
      icon: isAlwaysOn ? '👂' : '🎤', 
      label: isAlwaysOn ? t('listening') : t('tapToSpeak'),  
      hint: isAlwaysOn ? 'Voice Active: Say "VB" or "Help me"' : 'Tap to start voice control' 
    },
    [APP_STATE.RECORDING]:  { color: '#FF4D6A',      icon: '🔴', label: t('listening'),   hint: 'Processing your voice...' },
    [APP_STATE.PROCESSING]: { color: COLORS.warning, icon: '⚙️',  label: t('processing'), hint: statusMsg },
    [APP_STATE.SPEAKING]:   { color: COLORS.success, icon: '🔊', label: t('speaking'),    hint: 'Tap to stop' },
  }[appState];

  // ── Permission guards ─────────────────────────────────────────────────────
  if (!camPerm) return <View style={styles.centerView}><ActivityIndicator color={COLORS.cyan} /></View>;
  if (!camPerm.granted) {
    return (
      <View style={styles.centerView}>
        <Text style={styles.permText}>Camera permission required</Text>
        <TouchableOpacity onPress={requestCamPerm} style={styles.permBtn}>
          <Text style={styles.permBtnText}>Grant Permission</Text>
        </TouchableOpacity>
      </View>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />
      <CameraView ref={cameraRef} style={StyleSheet.absoluteFill} facing="back" />
      <View style={styles.scrim} />

      <SafeAreaView style={styles.safe}>

        {/* Top bar */}
        <View style={styles.topBar}>
          <View style={styles.brandRow}>
            <View style={[styles.dot, { backgroundColor: cfg.color }]} />
            <Text style={styles.brand}>VisionBridge</Text>
          </View>
          <View style={styles.topRight}>
            {['ar', 'en', 'fr'].map((code) => (
              <TouchableOpacity
                key={code}
                onPress={() => i18n.changeLanguage(code)}
                style={[styles.langChip, i18n.language === code && styles.langChipActive]}
              >
                <Text style={[styles.langChipText, i18n.language === code && { color: COLORS.cyan }]}>
                  {code.toUpperCase()}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              onPress={() => setIsAlwaysOn(!isAlwaysOn)}
              style={[styles.langChip, isAlwaysOn && { backgroundColor: COLORS.success + '40' }]}
            >
              <Text style={[styles.langChipText, isAlwaysOn && { color: COLORS.success }]}>
                {isAlwaysOn ? 'VOICE ON' : 'VOICE OFF'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => { Speech.stop(); navigation.replace('BlindLogin'); }}
              style={styles.closeBtn}
            >
              <Text style={styles.closeBtnText}>✕</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Offline warning */}
        {!serverOk && (
          <View style={styles.offlineBanner}>
            <Text style={styles.offlineText}>⚠️  {t('serverOffline')}</Text>
          </View>
        )}

        {/* Center status card */}
        <View style={styles.centerArea}>
          {appState !== APP_STATE.IDLE && (
            <View style={styles.statusCard}>
              <Text style={styles.statusIcon}>{cfg.icon}</Text>
              <Text style={styles.statusLabel}>{cfg.label}</Text>
              {appState === APP_STATE.RECORDING && (
                <Text style={styles.recTimer}>{recDuration}s</Text>
              )}
              {appState === APP_STATE.PROCESSING && (
                <ActivityIndicator color={COLORS.warning} style={{ marginTop: 8 }} />
              )}
              {appState === APP_STATE.SPEAKING && !!statusMsg && (
                <Text style={styles.answerText} numberOfLines={6}>{statusMsg}</Text>
              )}
            </View>
          )}
        </View>

        {/* Bottom mic area */}
        <View style={styles.bottomArea}>
          <Animated.View
            pointerEvents="none"
            style={[styles.glowRing, { borderColor: cfg.color, opacity: ringAnim, transform: [{ scale: pulseAnim }] }]}
          />

          {appState === APP_STATE.SPEAKING ? (
            <TouchableOpacity
              onPress={() => { Speech.stop(); returnToIdle(); }}
              style={[styles.micBtn, { borderColor: cfg.color }]}
              activeOpacity={0.75}
            >
              <Text style={styles.micIcon}>{cfg.icon}</Text>
            </TouchableOpacity>
          ) : appState === APP_STATE.PROCESSING ? (
            <View style={[styles.micBtn, { borderColor: cfg.color }]}>
              <ActivityIndicator color={cfg.color} size="large" />
            </View>
          ) : (
            <TouchableOpacity
              onPress={startFiveSecondListen}
              style={[styles.micBtn, { borderColor: cfg.color }]}
              activeOpacity={0.8}
              disabled={appState !== APP_STATE.IDLE}
            >
              <Text style={styles.micIcon}>{cfg.icon}</Text>
            </TouchableOpacity>
          )}

          <Text style={[styles.cfgLabel, { color: cfg.color }]}>{cfg.label}</Text>
          <Text style={styles.hintText}>{cfg.hint}</Text>
        </View>

      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(7,11,20,0.42)' },
  safe: { flex: 1 },
  centerView: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: COLORS.bg, gap: 16 },
  permText:    { color: COLORS.text, fontSize: 16 },
  permBtn:     { paddingVertical: 12, paddingHorizontal: 24, backgroundColor: COLORS.cyan, borderRadius: RADIUS.md },
  permBtnText: { color: COLORS.bg, fontWeight: '700' },

  topBar:        { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: SPACING.md, paddingTop: SPACING.sm, paddingBottom: SPACING.xs },
  brandRow:      { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot:           { width: 8, height: 8, borderRadius: 4 },
  brand:         { color: COLORS.text, fontSize: 14, fontWeight: '700', letterSpacing: 0.5 },
  topRight:      { flexDirection: 'row', alignItems: 'center', gap: 6 },
  langChip:      { paddingVertical: 5, paddingHorizontal: 10, borderRadius: RADIUS.full, borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)' },
  langChipActive:{ borderColor: COLORS.cyan, backgroundColor: 'rgba(0,212,255,0.12)' },
  langChipText:  { color: COLORS.textSub, fontSize: 11, fontWeight: '700' },
  closeBtn:      { width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center', marginLeft: 4 },
  closeBtnText:  { color: COLORS.textSub, fontSize: 13 },

  offlineBanner: { marginHorizontal: SPACING.md, marginTop: 4, padding: 8, backgroundColor: 'rgba(255,75,106,0.15)', borderRadius: RADIUS.sm, borderWidth: 1, borderColor: COLORS.danger },
  offlineText:   { color: COLORS.danger, fontSize: 12, textAlign: 'center' },

  centerArea:  { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: SPACING.lg },
  statusCard:  { backgroundColor: 'rgba(7,11,20,0.85)', borderRadius: RADIUS.xl, padding: SPACING.lg, alignItems: 'center', borderWidth: 1, borderColor: 'rgba(0,212,255,0.15)', minWidth: 260, maxWidth: 320, gap: 6 },
  statusIcon:  { fontSize: 38 },
  statusLabel: { color: COLORS.text, fontWeight: '700', fontSize: 15 },
  recTimer:    { color: '#FF4D6A', fontSize: 22, fontWeight: '800' },
  answerText:  { color: COLORS.textSub, fontSize: 13, textAlign: 'center', lineHeight: 20, marginTop: 4 },

  bottomArea: { alignItems: 'center', paddingBottom: 48, gap: 10 },
  glowRing:   { position: 'absolute', width: 116, height: 116, borderRadius: 58, borderWidth: 2, bottom: 98 },
  micBtn:     { width: 88, height: 88, borderRadius: 44, backgroundColor: 'rgba(0,0,0,0.6)', borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  micIcon:    { fontSize: 36 },
  cfgLabel:   { fontSize: 13, fontWeight: '700' },
  hintText:   { color: COLORS.textDim, fontSize: 11 },
});