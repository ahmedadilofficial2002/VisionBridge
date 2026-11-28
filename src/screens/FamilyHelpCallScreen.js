//FamilyHelpCallScreen.js
import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, StatusBar, Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Audio } from 'expo-av';
import { COLORS, RADIUS, SPACING } from '../constants/theme';
import {
  getLatestHelpFrame, pullHelpAudio, pushHelpAudio, endHelpSession, getActiveHelpSession, getLogs,
} from '../services/backend';

const FRAME_PULL_MS = 200; // 5 FPS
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

export default function FamilyHelpCallScreen({ navigation, route }) {
  const session = route.params?.session;
  const sessionId = session?.sessionId;
  const glassId = route.params?.glassId || 'VB-0001-2024';
  const [imageUri, setImageUri] = useState(null);
  const [status, setStatus] = useState('Connecting...');
  const [latestQA, setLatestQA] = useState(null);
  const frameTimer = useRef(null);
  const audioPollTimer = useRef(null);
  const sessionPollTimer = useRef(null);
  const qaPollTimer = useRef(null);
  const recordingRef = useRef(null);
  const lastAudioTs = useRef(0);
  const playingRef = useRef(false);
  const isCallActiveRef = useRef(true);

  useEffect(() => {
    Audio.requestPermissionsAsync();
    Audio.setAudioModeAsync({
      allowsRecordingIOS: true,
      playsInSilentModeIOS: true,
      shouldDuckAndroid: true,
      playThroughEarpieceAndroid: false,
    });
  }, []);

  useEffect(() => {
    if (!sessionId) return;
    frameTimer.current = setInterval(async () => {
      try {
        const r = await getLatestHelpFrame(sessionId);
        const b64 = r?.frame?.image_b64;
        if (b64) {
          setImageUri(`data:image/jpeg;base64,${b64}`);
          setStatus('Live video stream');
        }
      } catch {
        // ignore
      }
    }, FRAME_PULL_MS);

    audioPollTimer.current = setInterval(async () => {
      try {
        const data = await pullHelpAudio(sessionId, 'family', lastAudioTs.current);
        const msgs = data?.messages || [];
        if (!msgs.length) return;
        lastAudioTs.current = msgs[msgs.length - 1].ts;
        if (playingRef.current) return;
        const msg = msgs[msgs.length - 1];
        playingRef.current = true;
        const { sound } = await Audio.Sound.createAsync({ uri: `data:${msg.mime};base64,${msg.b64}` });
        await sound.playAsync();
        setStatus('Blind user is speaking...');
        sound.setOnPlaybackStatusUpdate((st) => {
          if (st.didJustFinish) {
            sound.unloadAsync();
            playingRef.current = false;
            setStatus('Live video stream');
          }
        });
      } catch {
        // ignore
      }
    }, AUDIO_PULL_MS);

    sessionPollTimer.current = setInterval(async () => {
      try {
        const state = await getActiveHelpSession(glassId);
        if (!state?.active) {
          navigation.replace('FamilyHome', { glassId });
        }
      } catch {
        // ignore
      }
    }, 2000);

    qaPollTimer.current = setInterval(async () => {
      try {
        const data = await getLogs(glassId);
        const first = data?.logs?.[0];
        if (!first) return;
        setLatestQA({
          question: first.question || '',
          answer: first.answer || '',
          ts: first.ts || 0,
        });
      } catch {
        // ignore
      }
    }, 2200);

    return () => {
      clearInterval(frameTimer.current);
      clearInterval(audioPollTimer.current);
      clearInterval(sessionPollTimer.current);
      clearInterval(qaPollTimer.current);
    };
  }, [navigation, sessionId, glassId]);

  // Continuous full-duplex recording loop
  useEffect(() => {
    if (!sessionId) return;
    isCallActiveRef.current = true;

    const runContinuousRecording = async () => {
      while (isCallActiveRef.current) {
        try {
          const { recording: rec } = await Audio.Recording.createAsync(RECORDING_OPTIONS);
          await new Promise(resolve => setTimeout(resolve, 1500));
          
          if (!isCallActiveRef.current) {
            await rec.stopAndUnloadAsync();
            break;
          }

          await rec.stopAndUnloadAsync();
          const uri = rec.getURI();
          if (uri && sessionId) {
            pushHelpAudio(sessionId, 'family', uri).catch(() => {});
          }
        } catch (err) {
          await new Promise(resolve => setTimeout(resolve, 500));
        }
      }
    };

    runContinuousRecording();

    return () => {
      isCallActiveRef.current = false;
    };
  }, [sessionId]);

  const onEnd = async () => {
    isCallActiveRef.current = false;
    try {
      await endHelpSession(sessionId, 'family');
    } catch {
      // ignore
    }
    navigation.replace('FamilyHome', { glassId });
  };

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Text style={styles.title}>Emergency Help Session</Text>
        <Text style={styles.sub}>{status}</Text>
      </View>
      <View style={styles.videoBox}>
        {imageUri ? (
          <Image source={{ uri: imageUri }} style={styles.video} resizeMode="cover" />
        ) : (
          <Text style={styles.waiting}>Waiting for blind camera stream...</Text>
        )}
      </View>
      <View style={styles.qaCard}>
        <Text style={styles.qaTitle}>Latest Blind Q&A</Text>
        <Text style={styles.qaQ} numberOfLines={2}>
          Q: {latestQA?.question || 'No question yet'}
        </Text>
        <Text style={styles.qaA} numberOfLines={3}>
          A: {latestQA?.answer || 'No answer yet'}
        </Text>
      </View>
      <View style={styles.controls}>
        <View style={styles.duplexIndicator}>
          <Text style={styles.duplexTxt}>🎙️ Full Duplex Audio Active</Text>
        </View>
        <TouchableOpacity style={styles.endBtn} onPress={onEnd}>
          <Text style={styles.endTxt}>End Connection</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bg },
  header: { paddingHorizontal: SPACING.md, paddingTop: SPACING.sm, paddingBottom: SPACING.sm },
  title: { color: COLORS.text, fontSize: 20, fontWeight: '800' },
  sub: { color: COLORS.textSub, marginTop: 6 },
  videoBox: {
    marginHorizontal: SPACING.md, marginTop: 8, flex: 1,
    borderRadius: RADIUS.lg, overflow: 'hidden', borderWidth: 1, borderColor: COLORS.border,
    backgroundColor: COLORS.surface2, alignItems: 'center', justifyContent: 'center',
  },
  video: { width: '100%', height: '100%' },
  waiting: { color: COLORS.textSub },
  qaCard: {
    marginHorizontal: SPACING.md,
    marginTop: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface2,
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 4,
  },
  qaTitle: { color: COLORS.cyan, fontSize: 12, fontWeight: '800' },
  qaQ: { color: COLORS.textSub, fontSize: 12 },
  qaA: { color: COLORS.text, fontSize: 13, fontWeight: '600' },
  controls: { padding: SPACING.md, gap: 10 },
  duplexIndicator: {
    borderWidth: 1, borderColor: COLORS.success, borderRadius: RADIUS.lg,
    paddingVertical: 16, alignItems: 'center', backgroundColor: 'rgba(0,255,0,0.05)',
  },
  duplexTxt: { color: COLORS.success, fontWeight: '700' },
  endBtn: {
    borderWidth: 1, borderColor: COLORS.danger, borderRadius: RADIUS.lg,
    paddingVertical: 14, alignItems: 'center', backgroundColor: 'rgba(255,0,0,0.18)',
  },
  endTxt: { color: COLORS.danger, fontWeight: '700' },
});
