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
  IDLE: 'IDLE',
  PASSIVE: 'PASSIVE', // Silent background listening
  RECORDING: 'RECORDING',
  PROCESSING: 'PROCESSING',
  SPEAKING: 'SPEAKING',
};

const LANG_LOCALE = { ar: 'ar', fr: 'fr-FR', en: 'en-US' };
const SNAPSHOT_WIDTH = 460;
const SNAPSHOT_HEIGHT = 360;
const MAX_ANALYZE_MS = 40_000;
const WAKE_ALIASES = [
  'vb',
  'v b',
  'visionbridge',
  'vision bridge',
  'في بي',
  'فيي بيي',
  'bebe',
  'bé bé',
  'vé bé',
  'vébé',
  'bévé',
  'be be',
  've be',
  'be ve',
  'Viber',
  'bibi',
];

const HELP_KEYWORDS_BY_LANG = {
  en: ['help', 'emergency', 'sos', 'please help', 'need help', 'help me', 'save me'],
  ar: ['مساعدة', 'طارئ', 'استغاثة', 'help', 'emergency', 'sos', 'ساعدني', 'طوارئ', 'أريد مساعدة', 'انقذني'],
  fr: ['aide', 'urgence', 'sos', 'help', 'emergency', 'sos', 'aidez moi', 'aidez-moi', 'au secours', 'besoin d aide', 'besoin d\'aide'],
};

const STOP_KEYWORDS_BY_LANG = {
  en: ['stop', 'pause', 'enough'],
  ar: ['توقف', 'وقف', 'كفى', 'stop', 'pause', 'enough'],
  fr: ['arrête', 'arrêter', 'pause', 'stop', 'pause', 'enough'],
};

const LANG_SWITCH_COMMANDS = {
  en: {
    ar: [
      'change to arabic', 'switch to arabic', 'change language to arabic',
      'set language to arabic', 'use arabic', 'arabic language', 'arabic', 'arab', 'switch language to arabic',
      'change the language to arabic', 'switch the language to arabic', 'set the language to arabic'
    ],
    fr: [
      'change to french', 'switch to french', 'change language to french',
      'set language to french', 'use french', 'french language', 'french', 'fr', 'switch language to french',
      'change the language to french', 'switch the language to french', 'set the language to french'
    ],
    en: [
      'change to english', 'switch to english', 'change language to english',
      'set language to english', 'use english', 'english language', 'english', 'en', 'switch language to english',
      'change the language to english', 'switch the language to english', 'set the language to english'
    ]
  },
  ar: {
    en: [
      'غير الى الانجليزية', 'غير اللغة الى الانجليزية', 'اللغة الانجليزية',
      'تغيير اللغة الى الانجليزية', 'استخدم الانجليزية', 'انجليزية', 'english', 'انجليزي', 'english', 'غير اللغة الى الانجليزي', 'غير الى الانجليزي'
    ],
    fr: [
      'غير الى الفرنسية', 'غير اللغة الى الفرنسية', 'اللغة الفرنسية',
      'تغيير اللغة الى الفرنسية', 'استخدم الفرنسية', 'فرنسية', 'french', 'فرنسي', 'غير اللغة الى فرنسي', 'غير الى فرنسي'
    ],
    ar: [
      'غير الى العربية', 'غير اللغة الى العربية', 'اللغة العربية',
      'تغيير اللغة الى العربية', 'استخدم العربية', 'عربية', 'arabic', 'عربي', 'غير اللغة الى عربي', 'غير الى عربي'
    ]
  },
  fr: {
    en: [
      'passer à l\'anglais', 'changer la langue en anglais', 'langue anglaise',
      'changer en anglais', 'utiliser l\'anglais', 'anglais', 'english', 'en', 'mettre en anglais',
      'passer en anglais'
    ],
    ar: [
      'passer à l\'arabe', 'changer la langue en arabe', 'langue arabe',
      'changer en arabe', 'utiliser l\'arabe', 'arabe', 'arabic', 'ar', 'mettre en arabe',
      'passer en arabe'
    ],
    fr: [
      'passer au français', 'changer la langue en français', 'langue française',
      'changer en français', 'utiliser le français', 'français', 'french', 'fr', 'mettre en français',
      'passer en français'
    ]
  }
};

const RECORDING_OPTIONS = {
  android: {
    extension: '.m4a',
    outputFormat: Audio.AndroidOutputFormat.MPEG_4,
    audioEncoder: Audio.AndroidAudioEncoder.AAC,
    sampleRate: 16000,
    numberOfChannels: 1,
    bitRate: 64000,
  },
  ios: {
    extension: '.m4a',
    outputFormat: Audio.IOSOutputFormat.MPEG4AAC,
    audioQuality: Audio.IOSAudioQuality.MEDIUM,
    sampleRate: 16000,
    numberOfChannels: 1,
    bitRate: 64000,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  web: {},
};

// ── Component ─────────────────────────────────────────────────────────────────
export default function BlindHomeScreen({ navigation, route }) {
  const { t, i18n } = useTranslation();
  const glassId = route.params?.glassId || 'VB-0001-2024';

  const [appState, setAppState] = useState(APP_STATE.IDLE);
  const [statusMsg, setStatusMsg] = useState('');
  const [serverOk, setServerOk] = useState(true);
  const [audioPerm, setAudioPerm] = useState(false);
  const [recDuration, setRecDuration] = useState(0);
  const [isAlwaysOn, setIsAlwaysOn] = useState(true);
  const [isWaitingForQuestion, setIsWaitingForQuestion] = useState(false);
  const isWaitingForQuestionRef = useRef(false);
  const silenceTimer = useRef(null);

  const cameraRef = useRef(null);
  const recordingRef = useRef(null);
  const isPreparingRecordingRef = useRef(false);
  const isPassiveSessionActiveRef = useRef(false);
  const isSpeechRecognitionActiveRef = useRef(false);
  const appStateRef = useRef(APP_STATE.IDLE);
  const durationTimer = useRef(null);
  const autoStopTimer = useRef(null);
  const latestTranscriptRef = useRef('');
  const speechResultSubRef = useRef(null);
  const isFinalizingRef = useRef(false);

  const [camPerm, requestCamPerm] = useCameraPermissions();

  const pulseAnim = useRef(new Animated.Value(1)).current;
  const ringAnim = useRef(new Animated.Value(0)).current;
  const pulseLoop = useRef(null);

  const setStateSynced = (s) => {
    appStateRef.current = s;
    setAppState(s);
  };

  const setIsWaitingSynced = (val) => {
    isWaitingForQuestionRef.current = val;
    setIsWaitingForQuestion(val);
  };

  const normalizeTranscript = useCallback((text = '') => (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  ), []);

  const containsWakeWord = useCallback((text = '') => {
    const normalized = normalizeTranscript(text);
    if (!normalized) return false;
    return WAKE_ALIASES.some((alias) => {
      const normalizedAlias = normalizeTranscript(alias);
      return normalized === normalizedAlias
        || normalized.startsWith(`${normalizedAlias} `)
        || normalized.includes(` ${normalizedAlias} `)
        || normalized.endsWith(` ${normalizedAlias}`);
    });
  }, [normalizeTranscript]);

  const checkLangSwitch = useCallback((text = '', currentLang) => {
    const normalizedText = normalizeTranscript(text);
    console.log('[VB] checkLangSwitch', { text, normalizedText, currentLang });

    const commands = LANG_SWITCH_COMMANDS[currentLang] || LANG_SWITCH_COMMANDS.en;
    for (const targetLang of ['en', 'ar', 'fr']) {
      const targetCommands = commands[targetLang] || [];
      const matched = targetCommands.some(cmd => {
        const normalizedCmd = normalizeTranscript(cmd);
        const includes = normalizedText.includes(normalizedCmd) || normalizedText === normalizedCmd;
        if (includes) {
          console.log('[VB] Language switch command matched', { targetLang, cmd, normalizedCmd, normalizedText });
        }
        return includes;
      });
      if (matched) return targetLang;
    }
    return null;
  }, [normalizeTranscript]);

  // ── Pulse animation while recording ──────────────────────────────────────
  useEffect(() => {
    if (appState === APP_STATE.RECORDING) {
      pulseLoop.current = Animated.loop(
        Animated.sequence([
          Animated.parallel([
            Animated.timing(pulseAnim, { toValue: 1.22, duration: 600, useNativeDriver: true }),
            Animated.timing(ringAnim, { toValue: 1, duration: 600, useNativeDriver: true }),
          ]),
          Animated.parallel([
            Animated.timing(pulseAnim, { toValue: 1.00, duration: 600, useNativeDriver: true }),
            Animated.timing(ringAnim, { toValue: 0.3, duration: 600, useNativeDriver: true }),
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
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
        staysActiveInBackground: false,
        shouldDuckAndroid: true,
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
    isPreparingRecordingRef.current = false;
    const rec = recordingRef.current;
    if (!rec) return null;
    recordingRef.current = null;
    try { await rec.stopAndUnloadAsync(); } catch { /* already stopped */ }
    if (discard) return null;
    return rec.getURI() ?? null;
  }, []);

  const returnToListening = useCallback(() => {
    setStateSynced(APP_STATE.IDLE);
    setStatusMsg('Listening resumed...');
    setRecDuration(0);
    clearTimeout(autoStopTimer.current);
    setIsWaitingSynced(false);

    // Directly start listening again after 150ms to ensure a smooth loop
    setTimeout(() => {
      if (appStateRef.current === APP_STATE.IDLE) {
        isPassiveSessionActiveRef.current = false;
        startFiveSecondListen(false);
      }
    }, 150);
  }, [startFiveSecondListen]);

  const speakAndReturn = useCallback((text) => {
    setStatusMsg(text);
    setStateSynced(APP_STATE.SPEAKING);
    Speech.speak(text, {
      language: LANG_LOCALE[i18n.language] ?? 'en-US',
      rate: 0.88,
      onDone: returnToListening,
      onError: returnToListening,
    });
  }, [i18n.language, returnToListening]);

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
    const normalizedText = normalizeTranscript(text);
    const currentLang = i18n.language || 'en';
    console.log('[VB] processCommand called', { text, normalizedText, currentLang });

    const stopKeywords = STOP_KEYWORDS_BY_LANG[currentLang] || STOP_KEYWORDS_BY_LANG.en;
    const helpKeywords = HELP_KEYWORDS_BY_LANG[currentLang] || HELP_KEYWORDS_BY_LANG.en;

    // 0. Language switch command
    const targetLang = checkLangSwitch(text, currentLang);
    if (targetLang && targetLang !== currentLang) {
      console.log('[VB] processCommand switching to', targetLang);
      await applyBlindLanguage(targetLang);
      return true;
    }

    // 1. Stop Command -> Fully pause listening
    const stopMatched = stopKeywords.some(k => normalizedText.includes(normalizeTranscript(k)));
    if (stopMatched) {
      Vibration.vibrate(150);
      clearTimeout(autoStopTimer.current);
      clearTimeout(silenceTimer.current);

      try {
        Speech.stop();
        ExpoSpeechRecognition?.ExpoSpeechRecognitionModule?.stop?.();
      } catch { /* ignore */ }

      returnToIdle();
      setStatusMsg(t('blindPausedWake'));
      return true;
    }

    // 2. Wake Word "VB" -> THE ONLY ACCEPTED TRIGGER
    if (containsWakeWord(text)) {
      clearTimeout(autoStopTimer.current);
      clearTimeout(silenceTimer.current);

      try {
        // Force stop any current speech or recognition to reset state
        Speech.stop();
        ExpoSpeechRecognition?.ExpoSpeechRecognitionModule?.stop?.();
      } catch { /* ignore */ }

      Vibration.vibrate([0, 100, 80, 100]);
      setIsWaitingSynced(true);
      setStateSynced(APP_STATE.SPEAKING);
      const afterWakeMsg = t('blindAfterWakePrompt');
      setStatusMsg(afterWakeMsg);

      let speechStarted = false;
      const speechTimeout = setTimeout(() => {
        if (!speechStarted) {
          console.warn('[VB] Speech failed to start, falling back to direct recording');
          setStateSynced(APP_STATE.RECORDING);
          setRecDuration(0);
          startFiveSecondListen(true);
        }
      }, 1500); // 1.5s fallback if speech engine hangs

      setTimeout(() => {
        Speech.speak(afterWakeMsg, {
          language: LANG_LOCALE[i18n.language] ?? 'en-US',
          rate: 1.0,
          onStart: () => { speechStarted = true; clearTimeout(speechTimeout); },
          onDone: () => {
            setStateSynced(APP_STATE.RECORDING);
            setRecDuration(0);
            startFiveSecondListen(true);
          },
          onError: () => {
            clearTimeout(speechTimeout);
            setStateSynced(APP_STATE.RECORDING);
            setRecDuration(0);
            startFiveSecondListen(true);
          }
        });
      }, 50);

      return true;
    }

    // 3. SOS - Emergency exception (safety invariant)
    const helpMatched = helpKeywords.some(k => normalizedText.includes(normalizeTranscript(k)));
    if (helpMatched) {
      try {
        setStateSynced(APP_STATE.PROCESSING);
        const help = await requestHelpSession(glassId, text);
        navigation.navigate('BlindHelpCall', { session: help, glassId });
        return true;
      } catch { /* fail silent */ }
    }

    return false;
  }, [containsWakeWord, checkLangSwitch, applyBlindLanguage, glassId, i18n, navigation, returnToIdle, startFiveSecondListen, t, normalizeTranscript]);

  const handleFinalResult = useCallback(async () => {
    if (isFinalizingRef.current) return;
    isFinalizingRef.current = true;
    Vibration.vibrate(80);
    clearInterval(durationTimer.current);
    clearTimeout(silenceTimer.current); // Force clear to prevent double-firing

    try {
      try {
        await ExpoSpeechRecognition?.ExpoSpeechRecognitionModule?.stop?.();
      } catch { /* ignore */ }
      isSpeechRecognitionActiveRef.current = false;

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
        // If we were waiting for a question but got silence, reset and prompt again or go idle
        if (isWaitingForQuestionRef.current) {
          console.log('[VB] Silence detected after wake word, resetting...');
          setIsWaitingSynced(false);
        }
        returnToIdle();
        return;
      }

      // If we were waiting for a question after saying wake word
      if (isWaitingForQuestionRef.current) {
        setIsWaitingSynced(false);
        try {
          await runVisionPipeline(question);
        } catch (err) {
          console.error('[VB] pipeline error (stage 2):', err);
          const errMsg =
            i18n.language === 'ar' ? 'حدث خطأ، حاول مجددًا' :
              i18n.language === 'fr' ? 'Une erreur est survenue' :
                'Something went wrong. Please try again.';
          speakAndReturn(errMsg);
        }
        return;
      }

      // Process as command (Wake word, SOS, or Language)
      const handled = await processCommand(question);

      // If not handled as a command and not always on, just run vision pipeline normally
      if (!handled && !isAlwaysOn) {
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
    } finally {
      isFinalizingRef.current = false;
    }
  }, [glassId, i18n, isAlwaysOn, isWaitingForQuestion, processCommand, returnToIdle, runVisionPipeline, speakAndReturn, stopRecording]);

  const resetSilenceTimer = useCallback((isStageTwo = false) => {
    clearTimeout(silenceTimer.current);
    // Stage 1 (Wake word): 5s chunks
    // Stage 2 (Question): 2 seconds of silence to trigger processing
    const duration = isStageTwo ? 2000 : 5000;
    silenceTimer.current = setTimeout(() => {
      handleFinalResult();
    }, duration);
  }, [handleFinalResult]);

  // ── Single-tap flow: listen until silence → STT → snap → detect → TTS ────────
  const startFiveSecondListen = useCallback(async (isStageTwo = false) => {
    if (appStateRef.current !== APP_STATE.IDLE && !isStageTwo) return;
    if (isPreparingRecordingRef.current) return;
    if (!isStageTwo && isAlwaysOn) {
      isPassiveSessionActiveRef.current = true;
    }

    latestTranscriptRef.current = '';

    // Only show "Listening" UI and vibrate if we are in Stage 2 (asking a question)
    // or if the user manually tapped the button.
    if (isStageTwo || !isAlwaysOn) {
      Vibration.vibrate(60);
      setStateSynced(APP_STATE.RECORDING);
      setStatusMsg(t('listening'));
    } else {
      // Stage 1 (Passive): Silent listening, UI stays IDLE or PASSIVE
      setStateSynced(APP_STATE.PASSIVE);
    }

    setRecDuration(0);
    clearInterval(durationTimer.current);

    // Start native speech recognition if available (dev build).
    // In always-on passive mode we keep this running continuously to avoid
    // chunked mic stop/start behavior and improve wake-word responsiveness.
    let speechRecognitionReady = false;
    if (ExpoSpeechRecognition?.addSpeechRecognitionListener && ExpoSpeechRecognition?.ExpoSpeechRecognitionModule) {
      try {
        const perm = await ExpoSpeechRecognition.ExpoSpeechRecognitionModule.requestPermissionsAsync();
        if (perm?.granted) {
          speechRecognitionReady = true;
          speechResultSubRef.current?.remove?.();
          speechResultSubRef.current = ExpoSpeechRecognition.addSpeechRecognitionListener('result', (ev) => {
            const transcript = ev?.results?.[0]?.transcript ?? '';
            if (transcript) {
              console.log('[VB] Passive speech transcript:', transcript);
              latestTranscriptRef.current = transcript;
              const currentLang = i18n.language || 'en';
              const helpKeywords = HELP_KEYWORDS_BY_LANG[currentLang] || HELP_KEYWORDS_BY_LANG.en;
              const stopKeywords = STOP_KEYWORDS_BY_LANG[currentLang] || STOP_KEYWORDS_BY_LANG.en;
              const targetLang = checkLangSwitch(transcript, currentLang);
              const normalizedTranscript = normalizeTranscript(transcript);

              const helpMatched = helpKeywords.some(k => normalizedTranscript.includes(normalizeTranscript(k)));
              const stopMatched = stopKeywords.some(k => normalizedTranscript.includes(normalizeTranscript(k)));

              console.log('[VB] Passive lang check:', { targetLang, currentLang, helpMatched, stopMatched });

              if (!isStageTwo && (
                containsWakeWord(transcript)
                || helpMatched
                || stopMatched
                || (targetLang && targetLang !== currentLang)
              )) {
                console.log('[VB] Passive mode triggering handleFinalResult');
                handleFinalResult();
                return;
              }
              if (isStageTwo || !isAlwaysOn) {
                resetSilenceTimer(isStageTwo);
              }
            }
          });

          await ExpoSpeechRecognition.ExpoSpeechRecognitionModule.start({
            lang: LANG_LOCALE[i18n.language] ?? 'en-US',
            interimResults: true,
            maxAlternatives: 1,
            continuous: true,
            requiresOnDeviceRecognition: false,
            addsPunctuation: true,
          });
          isSpeechRecognitionActiveRef.current = true;
        }
      } catch (e) {
        isSpeechRecognitionActiveRef.current = false;
        console.warn('[VB] Speech recognition unavailable:', e?.message);
      }
    }

    // Start fallback recorder only when needed:
    // - Stage 2 question capture
    // - Voice-off/manual mode
    // - No native speech-recognition support
    const shouldUseRecorderFallback = isStageTwo || !isAlwaysOn || !speechRecognitionReady;
    if (shouldUseRecorderFallback) {
      try {
        isPreparingRecordingRef.current = true;
        await stopRecording(true);
        if (!audioPerm) {
          const { granted } = await Audio.requestPermissionsAsync();
          if (!granted) throw new Error('Microphone permission denied');
          setAudioPerm(true);
        }
        const { recording } = await Audio.Recording.createAsync(RECORDING_OPTIONS);
        recordingRef.current = recording;
      } catch (e) {
        console.warn('[VB] Audio recording failed:', e?.message);
      } finally {
        isPreparingRecordingRef.current = false;
      }
    }

    // Auto-stop is only used for active capture modes (not passive continuous listen).
    if (isStageTwo || !isAlwaysOn || !speechRecognitionReady) {
      resetSilenceTimer(isStageTwo);
    } else {
      clearTimeout(silenceTimer.current);
    }

    // Start elapsed timer after any recorder teardown (stopRecording clears this interval).
    if (isStageTwo || !isAlwaysOn) {
      durationTimer.current = setInterval(() => setRecDuration((d) => d + 1), 1000);
    }
  }, [audioPerm, containsWakeWord, checkLangSwitch, handleFinalResult, i18n.language, isAlwaysOn, resetSilenceTimer, stopRecording, t]);

  const applyBlindLanguage = useCallback(async (code) => {
    console.log('[VB] applyBlindLanguage called', { from: i18n.language, to: code });
    if (code === i18n.language) return;

    try {
      Speech.stop();
      await ExpoSpeechRecognition?.ExpoSpeechRecognitionModule?.stop?.();
    } catch { /* ignore */ }

    speechResultSubRef.current?.remove?.();
    speechResultSubRef.current = null;
    isSpeechRecognitionActiveRef.current = false;
    isPassiveSessionActiveRef.current = false;

    await i18n.changeLanguage(code);
    console.log('[VB] i18n language changed to', i18n.language);

    returnToIdle();

    const langMsg = t('languageChanged');
    console.log('[VB] langMsg', langMsg);
    setStateSynced(APP_STATE.SPEAKING);
    setStatusMsg(langMsg);

    Speech.speak(langMsg, {
      language: LANG_LOCALE[i18n.language] ?? 'en-US',
      rate: 1.0,
      onDone: () => {
        if (isAlwaysOn) {
          setTimeout(() => {
            if (appStateRef.current === APP_STATE.SPEAKING) {
              returnToIdle();
              setTimeout(() => {
                if (appStateRef.current === APP_STATE.IDLE) {
                  startFiveSecondListen(false);
                }
              }, 150);
            }
          }, 50);
        } else {
          returnToIdle();
        }
      },
      onError: () => {
        if (isAlwaysOn) {
          returnToIdle();
          setTimeout(() => startFiveSecondListen(false), 150);
        } else {
          returnToIdle();
        }
      }
    });
  }, [i18n, isAlwaysOn, startFiveSecondListen, returnToIdle, t]);

  const returnToIdle = useCallback(() => {
    clearTimeout(autoStopTimer.current);
    clearTimeout(silenceTimer.current);
    setStateSynced(APP_STATE.IDLE);
    setStatusMsg('');
    setRecDuration(0);
    isPassiveSessionActiveRef.current = false;
  }, []);

  // ── Continuous listening loop ──────────────────────────────────────────────
  useEffect(() => {
    let timer = null;
    if (isAlwaysOn && (appState === APP_STATE.IDLE || appState === APP_STATE.PASSIVE)) {
      // Start listening immediately upon entering the screen or returning to idle
      const delay = (appState === APP_STATE.IDLE) ? 80 : 250;
      timer = setTimeout(() => {
        if (appStateRef.current === APP_STATE.IDLE || appStateRef.current === APP_STATE.PASSIVE) {
          startFiveSecondListen(false);
        }
      }, delay);
    }
    return () => clearTimeout(timer);
  }, [isAlwaysOn, appState, startFiveSecondListen]);

  // ── UI config per state ───────────────────────────────────────────────────
  const cfg = {
    [APP_STATE.IDLE]: {
      color: COLORS.cyan,
      icon: isAlwaysOn ? '👂' : '🎤',
      label: isAlwaysOn ? t('listening') : t('tapToSpeak'),
      hint: isAlwaysOn ? t('wakeWordHint') : 'Tap to start voice control'
    },
    [APP_STATE.PASSIVE]: {
      color: COLORS.cyan,
      icon: '👂',
      label: t('listening'),
      hint: t('wakeWordHint'),
    },
    [APP_STATE.RECORDING]: { color: '#FF4D6A', icon: '🔴', label: t('listening'), hint: 'Processing your voice...' },
    [APP_STATE.PROCESSING]: { color: COLORS.warning, icon: '⚙️', label: t('processing'), hint: statusMsg },
    [APP_STATE.SPEAKING]: { color: COLORS.success, icon: '🔊', label: t('speaking'), hint: 'Tap to stop' },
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
                onPress={() => applyBlindLanguage(code)}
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
          {(appState !== APP_STATE.IDLE && appState !== APP_STATE.PASSIVE) && (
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
  permText: { color: COLORS.text, fontSize: 16 },
  permBtn: { paddingVertical: 12, paddingHorizontal: 24, backgroundColor: COLORS.cyan, borderRadius: RADIUS.md },
  permBtnText: { color: COLORS.bg, fontWeight: '700' },

  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: SPACING.md, paddingTop: SPACING.sm, paddingBottom: SPACING.xs },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  brand: { color: COLORS.text, fontSize: 14, fontWeight: '700', letterSpacing: 0.5 },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  langChip: { paddingVertical: 5, paddingHorizontal: 10, borderRadius: RADIUS.full, borderWidth: 1, borderColor: 'rgba(255,255,255,0.15)' },
  langChipActive: { borderColor: COLORS.cyan, backgroundColor: 'rgba(0,212,255,0.12)' },
  langChipText: { color: COLORS.textSub, fontSize: 11, fontWeight: '700' },
  closeBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center', marginLeft: 4 },
  closeBtnText: { color: COLORS.textSub, fontSize: 13 },

  offlineBanner: { marginHorizontal: SPACING.md, marginTop: 4, padding: 8, backgroundColor: 'rgba(255,75,106,0.15)', borderRadius: RADIUS.sm, borderWidth: 1, borderColor: COLORS.danger },
  offlineText: { color: COLORS.danger, fontSize: 12, textAlign: 'center' },

  centerArea: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: SPACING.lg },
  statusCard: { backgroundColor: 'rgba(7,11,20,0.85)', borderRadius: RADIUS.xl, padding: SPACING.lg, alignItems: 'center', borderWidth: 1, borderColor: 'rgba(0,212,255,0.15)', minWidth: 260, maxWidth: 320, gap: 6 },
  statusIcon: { fontSize: 38 },
  statusLabel: { color: COLORS.text, fontWeight: '700', fontSize: 15 },
  recTimer: { color: '#FF4D6A', fontSize: 22, fontWeight: '800' },
  answerText: { color: COLORS.textSub, fontSize: 13, textAlign: 'center', lineHeight: 20, marginTop: 4 },

  bottomArea: { alignItems: 'center', paddingBottom: 48, gap: 10 },
  glowRing: { position: 'absolute', width: 116, height: 116, borderRadius: 58, borderWidth: 2, bottom: 98 },
  micBtn: { width: 88, height: 88, borderRadius: 44, backgroundColor: 'rgba(0,0,0,0.6)', borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  micIcon: { fontSize: 36 },
  cfgLabel: { fontSize: 13, fontWeight: '700' },
  hintText: { color: COLORS.textDim, fontSize: 11 },
});