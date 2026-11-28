// ─── FamilyHomeScreen.js ─────────────────────────────────────────────────────────
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View, Text, StyleSheet, FlatList, TouchableOpacity,
  StatusBar, Animated, RefreshControl, Vibration,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { COLORS, RADIUS, SPACING } from '../constants/theme';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { API_BASE_URL, getActiveHelpSession, getLogs, registerPushToken } from '../services/backend';

// Configure notification behavior
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

const POLL_INTERVAL_MS = 15_000; // refresh every 15 s

// ── Format timestamp ──
const fmt = (ts) => {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

// ── Session card ──
function SessionCard({ item, index }) {
  const fadeAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 300,
      delay: index * 60,
      useNativeDriver: true,
    }).start();
  }, []);

  return (
    <Animated.View style={[styles.card, { opacity: fadeAnim }]}>
      <View style={styles.cardTop}>
        <Text style={styles.cardTime}>{fmt(item.ts)}</Text>
        {item.cache && <Text style={styles.cacheBadge}>CACHED</Text>}
      </View>
      <Text style={styles.cardQ}>❓ {item.question}</Text>
      <Text style={styles.cardA}>🔊 {item.answer}</Text>
    </Animated.View>
  );
}

export default function FamilyHomeScreen({ navigation, route }) {
  const { t } = useTranslation();
  const glassId = route.params?.glassId || 'VB-0001-2024';

  const [sessions,     setSessions]     = useState([]);
  const [refreshing,   setRefreshing]   = useState(false);
  const [lastUpdated,  setLastUpdated]  = useState(null);
  const [connected,    setConnected]    = useState(true);
  const [helpSession,  setHelpSession]  = useState(null);
  const [notifCount,   setNotifCount]   = useState(0);

  const pollRef = useRef(null);

  // ── Fetch logs from backend ──
  const fetchLogs = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const data = await getLogs(glassId);
      setSessions(data.logs ?? []);
      setConnected(true);
    } catch {
      setConnected(false);
      // On no backend: keep whatever we have + show demo if empty
      if (sessions.length === 0) {
        setSessions(DEMO_SESSIONS);
      }
    } finally {
      setRefreshing(false);
      setLastUpdated(new Date());
    }
  }, [sessions.length, glassId]);

  useEffect(() => {
    fetchLogs(false);
    pollRef.current = setInterval(() => fetchLogs(true), POLL_INTERVAL_MS);

    // Register for push notifications
    (async () => {
      // Remote notifications are not supported in Expo Go (SDK 53+)
      if (Constants.appOwnership === 'expo') {
        console.warn('[VB] Remote push notifications are disabled in Expo Go. Use a development build to test SOS alerts.');
        return;
      }

      try {
        const { status: existingStatus } = await Notifications.getPermissionsAsync();
        let finalStatus = existingStatus;
        if (existingStatus !== 'granted') {
          const { status } = await Notifications.requestPermissionsAsync();
          finalStatus = status;
        }
        if (finalStatus !== 'granted') {
          console.warn('[VB] Notification permission not granted');
          return;
        }

        const projectId = Constants.expoConfig?.extra?.eas?.projectId;
        if (!projectId) {
          console.warn('[VB] No EAS Project ID found in app.json. Push tokens cannot be generated.');
          return;
        }

        const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
        console.log('[VB] Push Token:', token);
        await registerPushToken(glassId, token);
      } catch (err) {
        console.warn('[VB] Push token registration failed:', err.message);
      }
    })();

    // Handle notifications received while app is in foreground
    const foregroundSub = Notifications.addNotificationReceivedListener((notification) => {
      console.log('[VB] Notification received:', notification);
      Vibration.vibrate([0, 500, 200, 500]);
    });

    // Handle notification taps
    const responseSub = Notifications.addNotificationResponseReceivedListener((response) => {
      const { data } = response.notification.request.content;
      if (data?.screen === 'FamilyHelpCall' && data?.sessionId) {
        navigation.navigate('FamilyHelpCall', { session: { sessionId: data.sessionId }, glassId });
      }
    });

    return () => {
      clearInterval(pollRef.current);
      foregroundSub.remove();
      responseSub.remove();
    };
  }, [fetchLogs, glassId, navigation]);

  useEffect(() => {
    const timer = setInterval(async () => {
      try {
        const r = await getActiveHelpSession(glassId);
        if (r?.active && !helpSession) {
          // New emergency detected
          setNotifCount(prev => prev + 1);
          Vibration.vibrate([0, 500, 200, 500]); // Heavy vibration for emergency
        }
        setHelpSession(r?.active ? r.session : null);
      } catch {
        setHelpSession(null);
      }
    }, 1200); // Poll faster (1.2s) for emergencies
    return () => clearInterval(timer);
  }, [glassId, helpSession]);

  const onRefresh = () => fetchLogs(false);

  // ── Glass status indicator ──
  const GlassStatus = () => (
    <View style={styles.statusRow}>
      <View style={[styles.statusDot, { backgroundColor: connected ? COLORS.success : COLORS.danger }]} />
      <Text style={styles.statusText}>
        Glass {glassId} · {connected ? 'Online' : 'Offline'}
      </Text>
    </View>
  );

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor={COLORS.bg} />

      {/* ── Header ── */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.replace('FamilyLogin')}
          style={styles.backBtn}
        >
          <Text style={styles.backArrow}>←</Text>
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.badge}>FAMILY</Text>
          <Text style={styles.title}>{t('familyPanel')}</Text>
        </View>
        
        {/* Notification Bell */}
        <TouchableOpacity 
          style={styles.notifBtn} 
          onPress={() => setNotifCount(0)}
        >
          <Text style={styles.notifIcon}>🔔</Text>
          {notifCount > 0 && (
            <View style={styles.notifBadge}>
              <Text style={styles.notifBadgeText}>{notifCount}</Text>
            </View>
          )}
        </TouchableOpacity>

        <TouchableOpacity onPress={onRefresh} style={styles.refreshBtn}>
          <Text style={styles.refreshText}>↻</Text>
        </TouchableOpacity>
      </View>

      {/* ── Stats strip ── */}
      <View style={styles.statsStrip}>
        <View style={styles.statBox}>
          <Text style={styles.statNum}>{sessions.length}</Text>
          <Text style={styles.statLabel}>Sessions</Text>
        </View>
        <View style={styles.divider} />
        <GlassStatus />
        {lastUpdated && (
          <>
            <View style={styles.divider} />
            <Text style={styles.updateTime}>
              Updated {fmt(lastUpdated)}
            </Text>
          </>
        )}
      </View>

      {helpSession && (
        <TouchableOpacity
          style={styles.helpBanner}
          onPress={() => {
            setNotifCount(0);
            navigation.navigate('FamilyHelpCall', { session: helpSession, glassId });
          }}
        >
          <Text style={styles.helpTitle}>🚨 Help Request Incoming</Text>
          <Text style={styles.helpSub}>Tap to join live assist call</Text>
        </TouchableOpacity>
      )}

      {/* ── Session list ── */}
      <FlatList
        data={sessions}
        keyExtractor={(_, i) => String(i)}
        renderItem={({ item, index }) => <SessionCard item={item} index={index} />}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={COLORS.cyan}
          />
        }
        ListEmptyComponent={
          <View style={styles.emptyState}>
            <Text style={styles.emptyIcon}>📋</Text>
            <Text style={styles.emptyText}>{t('noLogs')}</Text>
          </View>
        }
      />
    </SafeAreaView>
  );
}

// ── Demo data (shown when backend is offline) ──────────────────────────────────
const DEMO_SESSIONS = [
  { ts: Date.now() - 60_000 * 5, question: 'What do you see?', answer: 'There is a table with books and a lamp in front of you.', cache: false },
  { ts: Date.now() - 60_000 * 12, question: 'Is the door open?', answer: 'The door appears to be closed.', cache: true },
  { ts: Date.now() - 60_000 * 25, question: 'What color is the cup?', answer: 'The cup is red with a white logo on it.', cache: false },
];

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },

  // ── Header ──
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
  },
  backBtn: {
    width: 42,
    height: 42,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: { color: COLORS.text, fontSize: 18 },
  notifBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  notifIcon: { fontSize: 20 },
  notifBadge: {
    position: 'absolute',
    top: 2,
    right: 2,
    backgroundColor: COLORS.danger,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    borderWidth: 2,
    borderColor: COLORS.bg,
  },
  notifBadgeText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  badge: {
    color: COLORS.purple,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.5,
    marginBottom: 2,
  },
  title: {
    color: COLORS.text,
    fontSize: 20,
    fontWeight: '700',
  },
  refreshBtn: {
    width: 42,
    height: 42,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  refreshText: {
    color: COLORS.cyan,
    fontSize: 22,
  },

  // ── Stats strip ──
  statsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: SPACING.md,
    marginBottom: SPACING.md,
    backgroundColor: COLORS.surface2,
    borderRadius: RADIUS.md,
    paddingVertical: 12,
    paddingHorizontal: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  statBox: { alignItems: 'center' },
  statNum: {
    color: COLORS.cyan,
    fontSize: 20,
    fontWeight: '800',
  },
  statLabel: {
    color: COLORS.textSub,
    fontSize: 10,
    fontWeight: '600',
  },
  divider: {
    width: 1,
    height: 28,
    backgroundColor: COLORS.border,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    color: COLORS.textSub,
    fontSize: 11,
  },
  updateTime: {
    color: COLORS.textDim,
    fontSize: 10,
  },

  // ── List ──
  listContent: {
    paddingHorizontal: SPACING.md,
    paddingBottom: SPACING.xl,
    gap: 10,
  },
  card: {
    backgroundColor: COLORS.surface2,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 6,
  },
  cardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardTime: {
    color: COLORS.textDim,
    fontSize: 11,
    fontWeight: '600',
  },
  cacheBadge: {
    color: COLORS.purple,
    fontSize: 9,
    fontWeight: '700',
    borderWidth: 1,
    borderColor: COLORS.purple,
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  cardQ: {
    color: COLORS.textSub,
    fontSize: 13,
  },
  cardA: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: '500',
    lineHeight: 20,
  },

  // ── Empty ──
  emptyState: {
    alignItems: 'center',
    paddingTop: 80,
    gap: 12,
  },
  emptyIcon: { fontSize: 40 },
  emptyText: {
    color: COLORS.textSub,
    fontSize: 14,
  },
  helpBanner: {
    marginHorizontal: SPACING.md,
    marginBottom: SPACING.md,
    borderWidth: 1,
    borderColor: COLORS.danger,
    borderRadius: RADIUS.md,
    backgroundColor: 'rgba(255,0,0,0.14)',
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  helpTitle: { color: COLORS.danger, fontSize: 14, fontWeight: '800' },
  helpSub: { color: COLORS.textSub, fontSize: 12, marginTop: 3 },
});
