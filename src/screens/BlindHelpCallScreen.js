//BlindHelpScreen.js
import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, StatusBar, Image, ActivityIndicator, BackHandler,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Audio } from 'expo-av';
import * as Speech from 'expo-speech';
import * as ImageManipulator from 'expo-image-manipulator';
import { COLORS, RADIUS, SPACING } from '../constants/theme';
import {
  pushHelpFrame, pullHelpAudio, pushHelpAudio, endHelpSession,
} from '../services/backend';

const FRAME_INTERVAL_MS = 500; // ~2 Frames per second (reduces lag)
const AUDIO_PULL_MS = 800; // Pull audio more frequently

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
  },
  web: {},
};

export default function BlindHelpCallScreen({ navigation, route }) {
  const session = route.params?.session;
  const sessionId = session?.sessionId;
  const glassId = route.params?.glassId || 'VB-0001-2024';
  const cameraRef = useRef(null);
  const frameTimer = useRef(null);
  const audioPollTimer = useRef(null);
  const autoMicTimer = useRef(null);
  const recordingRef = useRef(null);
  const lastAudioTs = useRef(0);
  const playingRef = useRef(false);
  const [camPerm, requestCamPerm] = useCameraPermissions();
  const [status, setStatus] = useState('Waiting for family...');
  const [recording, setRecording] = useState(false);

  /** After SOS: stay on Blind Home; one hardware Back → Welcome (stack: Welcome → BlindHome). */
  const goToBlindHomeWithWelcomeUnderneath = () => {
    navigation.reset({
      index: 1,
      routes: [
        { name: 'Welcome' },
        { name: 'BlindHome', params: { glassId } },
      ],
    });
  };

  // ── Voice End Call Handler ──
  const endCall = async () => {
    try {
      await endHelpSession(sessionId, 'blind');
    } catch {
      // ignore
    }
    Speech.speak('Help call ended');
    goToBlindHomeWithWelcomeUnderneath();
  };

  // ── Auto Microphone Loop (Almost Always Live) ──
  const startAutoMic = async () => {
    if (recordingRef.current || !sessionId) return;
    try {
      const { recording: rec } = await Audio.Recording.createAsync(RECORDING_OPTIONS);
      recordingRef.current = rec;
      setRecording(true);
      
      // Record for 1.5 seconds (faster chunks = less gap)
      autoMicTimer.current = setTimeout(async () => {
        if (!recordingRef.current) return;
        try {
          const r = recordingRef.current;
          // Don't set recording to false yet—keep UI showing LIVE
          await r.stopAndUnloadAsync();
          const uri = r.getURI();
          
          // Immediately start new recording BEFORE sending the chunk (minimal gap)
          let newRecStarted = false;
          if (sessionId) {
            try {
              const { recording: newRec } = await Audio.Recording.createAsync(RECORDING_OPTIONS);
              recordingRef.current = newRec;
              newRecStarted = true;
            } catch (e) {
              console.warn('[BlindHelpCall] Failed to restart mic:', e);
            }
          }
          
          // Now send the chunk
          if (uri && sessionId) {
            const res = await pushHelpAudio(sessionId, 'blind', uri);
            if (res?.transcript?.toLowerCase().includes('end')) {
              endCall();
              return;
            }
          }
          
          // If we didn't start a new recording yet, try again
          if (!newRecStarted && sessionId) {
            startAutoMic();
          }
        } catch (e) {
          console.warn('[BlindHelpCall] Chunk error:', e);
          if (sessionId) startAutoMic();
        }
      }, 1500);
    } catch (e) {
      console.error('[BlindHelpCall] Mic start error:', e);
      setRecording(false);
      // Try again after a short delay
      if (sessionId) setTimeout(startAutoMic, 500);
    }
  };

  useEffect(() => {
    requestCamPerm();
    (async () => {
      await Audio.requestPermissionsAsync();
      await Audio.setAudioModeAsync({
        allowsRecordingIOS: true,
        playsInSilentModeIOS: true,
        shouldDuckAndroid: true,
        playThroughEarpieceAndroid: false,
      });
      // Start the mic automatically
      startAutoMic();
    })();

    const backSub = BackHandler.addEventListener('hardwareBackPress', () => {
      endCall();
      return true;
    });

    return () => {
      backSub.remove();
      clearTimeout(autoMicTimer.current);
      if (recordingRef.current) {
        recordingRef.current.stopAndUnloadAsync().catch(() => {});
        recordingRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    frameTimer.current = setInterval(async () => {
      try {
        if (!cameraRef.current) return;
        const photo = await cameraRef.current.takePictureAsync({
          quality: 0.42, skipProcessing: true, shutterSound: false,
        });
        const resized = await ImageManipulator.manipulateAsync(
          photo.uri,
          [{ resize: { width: 460, height: 360 } }],
          { compress: 0.68, format: ImageManipulator.SaveFormat.JPEG },
        );
        await pushHelpFrame(sessionId, resized.uri);
      } catch {
        // keep trying
      }
    }, FRAME_INTERVAL_MS);

    audioPollTimer.current = setInterval(async () => {
      try {
        const data = await pullHelpAudio(sessionId, 'blind', lastAudioTs.current);
        const msgs = data?.messages || [];
        if (!msgs.length) return;
        lastAudioTs.current = msgs[msgs.length - 1].ts;
        if (playingRef.current) return;
        const msg = msgs[msgs.length - 1];
        playingRef.current = true;
        const uri = `data:${msg.mime};base64,${msg.b64}`;
        const { sound } = await Audio.Sound.createAsync({ uri });
        await sound.playAsync();
        setStatus('Family is speaking...');
        sound.setOnPlaybackStatusUpdate((st) => {
          if (st.didJustFinish) {
            sound.unloadAsync();
            playingRef.current = false;
            setStatus('Connected');
          }
        });
      } catch {
        // ignore
      }
    }, AUDIO_PULL_MS);

    return () => {
      clearInterval(frameTimer.current);
      clearInterval(audioPollTimer.current);
    };
  }, [sessionId, glassId]); // Added glassId to dependencies as it's used in endCall

  if (!camPerm) {
    return <View style={styles.center}><ActivityIndicator color={COLORS.cyan} /></View>;
  }
  if (!camPerm.granted) {
    return (
      <View style={styles.center}>
        <Text style={styles.txt}>Camera permission required</Text>
        <TouchableOpacity onPress={requestCamPerm} style={styles.btn}><Text style={styles.btnTxt}>Grant</Text></TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" />
      <CameraView ref={cameraRef} style={StyleSheet.absoluteFill} facing="back" />
      <View style={styles.overlay} />
      <SafeAreaView style={styles.safe}>
        <Text style={styles.title}>Emergency Help Call</Text>
        <Text style={styles.sub}>{status}</Text>
        
        <View style={styles.micIndicator}>
          <View style={[styles.micDot, recording && styles.micDotActive]} />
          <Text style={styles.micText}>
            {recording ? 'Microphone is LIVE' : 'Connecting Audio...'}
          </Text>
        </View>

        <View style={styles.bottom}>
          <Text style={styles.voiceHint}>Say "End" to stop the call</Text>
          <TouchableOpacity style={styles.endBtn} onPress={endCall}>
            <Text style={styles.endTxt}>End Call</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  overlay: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.3)' },
  safe: { flex: 1, paddingHorizontal: SPACING.md, paddingTop: SPACING.sm },
  title: { color: COLORS.text, fontSize: 22, fontWeight: '800' },
  sub: { color: COLORS.textSub, marginTop: 8, fontSize: 14 },
  micIndicator: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.6)',
    padding: 12, borderRadius: RADIUS.md, marginTop: 20, alignSelf: 'flex-start',
    gap: 10,
  },
  micDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#555' },
  micDotActive: { backgroundColor: COLORS.danger },
  micText: { color: COLORS.text, fontSize: 14, fontWeight: '600' },
  voiceHint: { color: COLORS.textSub, textAlign: 'center', marginBottom: 10, fontSize: 12 },
  bottom: { marginTop: 'auto', marginBottom: 40, gap: 12 },
  endBtn: {
    borderWidth: 1, borderColor: COLORS.danger, borderRadius: RADIUS.lg,
    paddingVertical: 14, alignItems: 'center', backgroundColor: 'rgba(255,0,0,0.18)',
  },
  endTxt: { color: COLORS.danger, fontWeight: '700', fontSize: 16 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.bg, gap: 12 },
  txt: { color: COLORS.text },
  btn: { backgroundColor: COLORS.cyan, paddingHorizontal: 16, paddingVertical: 10, borderRadius: RADIUS.md },
  btnTxt: { color: COLORS.bg, fontWeight: '700' },
});
