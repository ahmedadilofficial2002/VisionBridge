// ─── BlindLoginScreen ─────────────────────────────────────────────────────────
import React, { useState, useRef, useEffect } from 'react';
import {
  View, Text, TextInput, TouchableOpacity,
  StyleSheet, Animated, Alert, StatusBar,
  KeyboardAvoidingView, Platform, ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { COLORS, RADIUS, SPACING } from '../constants/theme';

const DEMO_CREDENTIALS = {
  name:    'Ahmed',
  glassId: 'VB-0001-2024',
};

export default function BlindLoginScreen({ navigation }) {
  const { t } = useTranslation();

  const [name,    setName]    = useState('');
  const [glassId, setGlassId] = useState('');
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState('');

  const fadeAnim  = useRef(new Animated.Value(0)).current;
  const shakeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(fadeAnim, { toValue: 1, duration: 420, useNativeDriver: true }).start();
  }, []);

  const shake = () => {
    Animated.sequence([
      Animated.timing(shakeAnim, { toValue: 10, duration: 50, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: -10, duration: 50, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 6, duration: 50, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 0, duration: 50, useNativeDriver: true }),
    ]).start();
  };

  const handleLogin = async () => {
    if (!name.trim() || !glassId.trim()) {
      setError(t('fillAll'));
      shake();
      return;
    }

    setLoading(true);
    setError('');

    // Simulate network round-trip
    await new Promise((r) => setTimeout(r, 700));

    const nameMatch    = name.trim().toLowerCase() === DEMO_CREDENTIALS.name.toLowerCase();
    const glassMatch   = glassId.trim().toUpperCase() === DEMO_CREDENTIALS.glassId.toUpperCase();

    if (nameMatch && glassMatch) {
      setLoading(false);
      navigation.replace('BlindHome', { glassId: glassId.trim().toUpperCase() }); // Pass glassId
    } else {
      setLoading(false);
      setError(t('wrongData'));
      shake();
    }
  };

  const showHint = () => {
    Alert.alert(
      t('demoData'),
      `${t('fullName')}: ${DEMO_CREDENTIALS.name}\nGlass ID: ${DEMO_CREDENTIALS.glassId}`,
      [{ text: 'OK' }],
    );
  };

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor={COLORS.bg} />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <Animated.View style={{ opacity: fadeAnim }}>

            {/* ── Header ── */}
            <View style={styles.header}>
              <TouchableOpacity
                onPress={() => navigation.goBack()}
                style={styles.backBtn}
              >
                <Text style={styles.backArrow}>←</Text>
              </TouchableOpacity>
              <View>
                <Text style={styles.badge}>GLASS USER</Text>
                <Text style={styles.title}>{t('blindLogin')}</Text>
              </View>
            </View>

            {/* ── Info card ── */}
            <View style={styles.card}>
              <Text style={styles.cardIcon}>👁</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.cardTitle}>Smart Glass Login</Text>
                <Text style={styles.cardSub}>
                  Enter your registered name and the Glass ID printed on your device.
                </Text>
              </View>
            </View>

            {/* ── Form ── */}
            <Animated.View style={{ transform: [{ translateX: shakeAnim }] }}>
              <Text style={styles.label}>{t('fullName')}</Text>
              <TextInput
                style={styles.input}
                placeholder={t('enterName')}
                placeholderTextColor={COLORS.textDim}
                value={name}
                onChangeText={(v) => { setName(v); setError(''); }}
                autoCapitalize="words"
                returnKeyType="next"
              />

              <Text style={styles.label}>{t('glassId')}</Text>
              <TextInput
                style={[styles.input, styles.monoInput]}
                placeholder="VB-XXXX-XXXX"
                placeholderTextColor={COLORS.textDim}
                value={glassId}
                onChangeText={(v) => {
                  setGlassId(v.replace(/[^A-Za-z0-9-]/g, '').toUpperCase());
                  setError('');
                }}
                maxLength={13}
                autoCapitalize="characters"
                returnKeyType="done"
                onSubmitEditing={handleLogin}
              />

              {!!error && <Text style={styles.error}>{error}</Text>}
            </Animated.View>

            {/* ── Login button ── */}
            <TouchableOpacity
              style={[styles.loginBtn, loading && styles.loginBtnDisabled]}
              onPress={handleLogin}
              disabled={loading}
              activeOpacity={0.8}
            >
              <Text style={styles.loginBtnText}>
                {loading ? t('loading') : t('login')}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity onPress={showHint} style={styles.hintBtn}>
              <Text style={styles.hintText}>{t('demoData')}</Text>
            </TouchableOpacity>

          </Animated.View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  scroll: {
    flexGrow: 1,
    padding: SPACING.lg,
    paddingTop: SPACING.md,
  },

  // ── Header ──
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginBottom: SPACING.lg,
  },
  backBtn: {
    width: 42,
    height: 42,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: {
    color: COLORS.text,
    fontSize: 18,
  },
  badge: {
    color: COLORS.cyan,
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

  // ── Card ──
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    backgroundColor: COLORS.surface2,
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: SPACING.lg,
  },
  cardIcon: { fontSize: 24 },
  cardTitle: {
    color: COLORS.text,
    fontWeight: '700',
    marginBottom: 4,
  },
  cardSub: {
    color: COLORS.textSub,
    fontSize: 12,
    lineHeight: 18,
  },

  // ── Form ──
  label: {
    color: COLORS.textSub,
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.5,
    marginBottom: 6,
    marginTop: 14,
  },
  input: {
    backgroundColor: COLORS.surface2,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: RADIUS.md,
    color: COLORS.text,
    fontSize: 15,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  monoInput: {
    fontFamily: 'Courier New',
    letterSpacing: 1.5,
  },
  error: {
    color: COLORS.danger,
    marginTop: 10,
    textAlign: 'center',
    fontSize: 13,
  },

  // ── Buttons ──
  loginBtn: {
    backgroundColor: COLORS.cyan,
    paddingVertical: 16,
    borderRadius: RADIUS.md,
    marginTop: SPACING.lg,
    alignItems: 'center',
  },
  loginBtnDisabled: {
    opacity: 0.55,
  },
  loginBtnText: {
    color: COLORS.bg,
    fontWeight: '800',
    fontSize: 16,
  },
  hintBtn: {
    marginTop: 14,
    alignItems: 'center',
  },
  hintText: {
    color: COLORS.textSub,
    fontSize: 12,
  },
});
