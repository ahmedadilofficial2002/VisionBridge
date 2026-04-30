// ─── WelcomeScreen ────────────────────────────────────────────────────────────
import React, { useState, useRef, useEffect } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet,
  Animated, StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { COLORS, RADIUS, SPACING } from '../constants/theme';

const LANGUAGES = [
  { code: 'ar', label: '🇸🇦  العربية' },
  { code: 'en', label: '🇬🇧  English' },
  { code: 'fr', label: '🇫🇷  Français' },
];

export default function WelcomeScreen({ navigation }) {
  const { t, i18n } = useTranslation();
  const [langOpen, setLangOpen] = useState(false);

  const fadeAnim  = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(24)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(fadeAnim,  { toValue: 1, duration: 500, useNativeDriver: true }),
      Animated.timing(slideAnim, { toValue: 0, duration: 500, useNativeDriver: true }),
    ]).start();
  }, []);

  const changeLang = (code) => {
    i18n.changeLanguage(code);
    setLangOpen(false);
  };

  const currentLangLabel =
    LANGUAGES.find((l) => l.code === i18n.language)?.label ?? '🌐 Language';

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor={COLORS.bg} />

      {/* ── Language picker ── */}
      <View style={styles.topBar}>
        <TouchableOpacity
          style={styles.langBtn}
          onPress={() => setLangOpen((o) => !o)}
          activeOpacity={0.75}
        >
          <Text style={styles.langBtnText}>{currentLangLabel}</Text>
          <Text style={styles.langCaret}>{langOpen ? '▲' : '▼'}</Text>
        </TouchableOpacity>

        {langOpen && (
          <View style={styles.dropdown}>
            {LANGUAGES.map((l) => (
              <TouchableOpacity
                key={l.code}
                onPress={() => changeLang(l.code)}
                style={[
                  styles.dropdownItem,
                  i18n.language === l.code && styles.dropdownItemActive,
                ]}
              >
                <Text style={styles.dropdownText}>{l.label}</Text>
                {i18n.language === l.code && (
                  <Text style={styles.checkmark}>✓</Text>
                )}
              </TouchableOpacity>
            ))}
          </View>
        )}
      </View>

      {/* ── Main content ── */}
      <Animated.View
        style={[styles.center, { opacity: fadeAnim, transform: [{ translateY: slideAnim }] }]}
      >
        {/* Logo / Brand */}
        <View style={styles.logoRow}>
          <View style={styles.logoDot} />
          <Text style={styles.logoText}>VisionBridge</Text>
        </View>

        <Text style={styles.title}>{t('welcome')}</Text>
        <Text style={styles.sub}>{t('choose')}</Text>

        {/* Blind user button */}
        <TouchableOpacity
          style={[styles.button, styles.buttonCyan]}
          onPress={() => navigation.navigate('BlindLogin')}
          activeOpacity={0.8}
        >
          <Text style={styles.buttonIcon}>👁</Text>
          <Text style={styles.buttonText}>{t('blindUser')}</Text>
        </TouchableOpacity>

        {/* Family member button */}
        <TouchableOpacity
          style={[styles.button, styles.buttonPurple]}
          onPress={() => navigation.navigate('FamilyLogin')}
          activeOpacity={0.8}
        >
          <Text style={styles.buttonIcon}>👨‍👩‍👧</Text>
          <Text style={styles.buttonText}>{t('familyMember')}</Text>
        </TouchableOpacity>
      </Animated.View>

      {/* Footer */}
      <Text style={styles.footer}>v1.0.0 · AI-Powered Assistive System</Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.bg,
    paddingHorizontal: SPACING.lg,
  },

  // ── Language picker ──
  topBar: {
    position: 'absolute',
    top: 56,
    right: SPACING.lg,
    zIndex: 100,
  },
  langBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: COLORS.cyan,
    borderRadius: RADIUS.full,
    backgroundColor: 'rgba(0,212,255,0.08)',
  },
  langBtnText: {
    color: COLORS.cyan,
    fontSize: 13,
    fontWeight: '600',
  },
  langCaret: {
    color: COLORS.cyan,
    fontSize: 10,
  },
  dropdown: {
    marginTop: 6,
    backgroundColor: COLORS.surface2,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
    minWidth: 170,
  },
  dropdownItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  dropdownItemActive: {
    backgroundColor: 'rgba(0,212,255,0.08)',
  },
  dropdownText: {
    color: COLORS.text,
    fontSize: 15,
  },
  checkmark: {
    color: COLORS.cyan,
    fontSize: 14,
    fontWeight: '700',
  },

  // ── Center ──
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingBottom: 60,
  },

  logoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: SPACING.xl,
  },
  logoDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: COLORS.cyan,
  },
  logoText: {
    color: COLORS.textSub,
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 2,
    textTransform: 'uppercase',
  },

  title: {
    fontSize: 34,
    fontWeight: '800',
    color: COLORS.text,
    textAlign: 'center',
    marginBottom: 12,
    letterSpacing: -0.5,
  },
  sub: {
    textAlign: 'center',
    color: COLORS.textSub,
    fontSize: 15,
    lineHeight: 22,
    marginBottom: SPACING.xl,
    maxWidth: 280,
  },

  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    width: '100%',
    padding: 18,
    borderWidth: 1,
    borderRadius: RADIUS.lg,
    marginTop: 14,
  },
  buttonCyan: {
    borderColor: COLORS.cyan,
    backgroundColor: 'rgba(0,212,255,0.06)',
  },
  buttonPurple: {
    borderColor: COLORS.purple,
    backgroundColor: 'rgba(123,94,255,0.06)',
  },
  buttonIcon: {
    fontSize: 22,
  },
  buttonText: {
    color: COLORS.text,
    fontSize: 17,
    fontWeight: '600',
  },

  footer: {
    textAlign: 'center',
    color: COLORS.textDim,
    fontSize: 11,
    paddingBottom: 12,
  },
});
