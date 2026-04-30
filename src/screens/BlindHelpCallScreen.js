import React, { useEffect, useRef, useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, StatusBar, Image, ActivityIndicator,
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

const FRAME_INTERVAL_MS = 1400;
const AUDIO_PULL_MS = 1500;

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
  const recordingRef = useRef(null);
  const lastAudioTs = useRef(0);
  const playingRef = useRef(false);
  const [camPerm, requestCamPerm] = useCameraPermissions();
  const [status, setStatus] = useState('Waiting for family...');
  const [recording, setRecording] = useState(false);

  useEffect(() => {
    requestCamPerm();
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
  }, [sessionId]);

  const onHoldStart = async () => {
    try {
      const { recording: rec } = await Audio.Recording.createAsync(RECORDING_OPTIONS);
      recordingRef.current = rec;
      setRecording(true);
      setStatus('Recording message...');
    } catch {
      setRecording(false);
    }
  };

  const onHoldEnd = async () => {
    setRecording(false);
    const rec = recordingRef.current;
    recordingRef.current = null;
    if (!rec) return;
    try {
      await rec.stopAndUnloadAsync();
      const uri = rec.getURI();
      if (uri && sessionId) await pushHelpAudio(sessionId, 'blind', uri);
      setStatus('Message sent');
    } catch {
      setStatus('Failed sending message');
    }
  };

  const endCall = async () => {
    try {
      await endHelpSession(sessionId, 'blind');
    } catch {
      // ignore
    }
    Speech.speak('Help call ended');
    navigation.replace('BlindHome', { glassId });
  };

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
        <View style={styles.bottom}>
          <TouchableOpacity
            style={[styles.holdBtn, recording && { borderColor: COLORS.danger }]}
            onPressIn={onHoldStart}
            onPressOut={onHoldEnd}
          >
            <Text style={styles.holdTxt}>{recording ? 'Recording...' : 'Hold to Talk'}</Text>
          </TouchableOpacity>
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
  bottom: { marginTop: 'auto', marginBottom: 40, gap: 12 },
  holdBtn: {
    borderWidth: 2, borderColor: COLORS.cyan, borderRadius: RADIUS.lg,
    paddingVertical: 16, alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.5)',
  },
  holdTxt: { color: COLORS.text, fontWeight: '700', fontSize: 16 },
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
