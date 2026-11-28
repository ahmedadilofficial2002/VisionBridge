// ─── VisionBridge i18n ────────────────────────────────────────────────────────
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import * as Localization from 'expo-localization';

const resources = {
  ar: {
    translation: {
      // Welcome
      welcome:      'مرحباً بك في VisionBridge',
      choose:       'كيف تريد الدخول للنظام؟',
      blindUser:    'مستخدم النظارة',
      familyMember: 'فرد من العائلة',

      // Auth
      blindLogin:  'تسجيل دخول النظارة',
      familyLogin: 'دخول فرد العائلة',
      fullName:    'الاسم الكامل',
      enterName:   'أدخل اسمك الكامل',
      glassId:     'رقم هوية النظارة',
      login:       'دخول',
      loading:     'جاري التحقق...',
      logout:      'خروج',
      demoData:    'عرض بيانات تجريبية',
      fillAll:     'يرجى تعبئة جميع الحقول',
      wrongData:   'البيانات غير صحيحة',

      // Home — Blind
      awaitingWake:  'قل "VB" للبدء',
      blindAfterWakePrompt: 'نعم؟ كيف أستطيع مساعدتك؟',
      blindPausedWake: 'توقف مؤقت. قل "VB" للمتابعة.',
      wakeWordHint:  'قل "VB" أو VisionBridge، أو "Help" للطوارئ',
      languageChanged: 'تم تغيير اللغة إلى العربية',
      listening:     'استمع إليك...',
      processing:    'جاري التحليل...',
      speaking:      'الإجابة:',
      tapToSpeak:    'اضغط للتحدث',
      serverOffline: 'الخادم غير متاح، تحقق من الاتصال',

      // Home — Family
      familyPanel:  'لوحة العائلة',
      logs:         'سجل الجلسات',
      noLogs:       'لا توجد جلسات بعد',
      refresh:      'تحديث',
      sessionAt:    'جلسة في',

      // General
      lang:       'اللغة',
      error:      'خطأ',
      retry:      'إعادة المحاولة',
      connecting: 'جاري الاتصال...',
    },
  },

  en: {
    translation: {
      welcome:      'Welcome to VisionBridge',
      choose:       'How would you like to enter the system?',
      blindUser:    'Glass User',
      familyMember: 'Family Member',

      blindLogin:  'Glass Login',
      familyLogin: 'Family Login',
      fullName:    'Full Name',
      enterName:   'Enter your full name',
      glassId:     'Glass ID',
      login:       'Login',
      loading:     'Verifying...',
      logout:      'Logout',
      demoData:    'Show demo credentials',
      fillAll:     'Please fill all fields',
      wrongData:   'Invalid credentials',

      awaitingWake:  'Say "VB" to begin',
      blindAfterWakePrompt: 'Yes? How can I help you?',
      blindPausedWake: 'Paused. Say "VB" to start.',
      wakeWordHint:  'Say "VB" or VisionBridge, or "Help" for emergency',
      languageChanged: 'Language changed to English',
      listening:     'Listening...',
      processing:    'Analyzing scene...',
      speaking:      'Answer:',
      tapToSpeak:    'Tap to speak',
      serverOffline: 'Server offline — check connection',

      familyPanel:  'Family Dashboard',
      logs:         'Session Logs',
      noLogs:       'No sessions yet',
      refresh:      'Refresh',
      sessionAt:    'Session at',

      lang:       'Language',
      error:      'Error',
      retry:      'Retry',
      connecting: 'Connecting...',
    },
  },

  fr: {
    translation: {
      welcome:      'Bienvenue sur VisionBridge',
      choose:       'Comment voulez-vous accéder au système ?',
      blindUser:    'Utilisateur des lunettes',
      familyMember: 'Membre de la famille',

      blindLogin:  'Connexion Lunettes',
      familyLogin: 'Connexion Famille',
      fullName:    'Nom complet',
      enterName:   'Entrez votre nom',
      glassId:     'ID Lunettes',
      login:       'Connexion',
      loading:     'Vérification...',
      logout:      'Déconnexion',
      demoData:    'Voir les identifiants de démo',
      fillAll:     'Veuillez remplir tous les champs',
      wrongData:   'Identifiants invalides',

      awaitingWake:  'Dites "VB" pour commencer',
      blindAfterWakePrompt: 'Oui ? Comment puis-je vous aider ?',
      blindPausedWake: 'En pause. Dites « VB » pour continuer.',
      wakeWordHint:  'Dites « VB » ou VisionBridge, ou « Help » en urgence',
      languageChanged: 'Langue changée en français',
      listening:     'À l\'écoute...',
      processing:    'Analyse en cours...',
      speaking:      'Réponse :',
      tapToSpeak:    'Appuyez pour parler',
      serverOffline: 'Serveur hors ligne',

      familyPanel:  'Tableau de bord famille',
      logs:         'Journal des sessions',
      noLogs:       'Aucune session pour l\'instant',
      refresh:      'Actualiser',
      sessionAt:    'Session à',

      lang:       'Langue',
      error:      'Erreur',
      retry:      'Réessayer',
      connecting: 'Connexion...',
    },
  },
};

const deviceLang = Localization.getLocales()?.[0]?.languageCode ?? 'en';
const supportedLangs = ['ar', 'en', 'fr'];

i18n
  .use(initReactI18next)
  .init({
    resources,
    lng:         supportedLangs.includes(deviceLang) ? deviceLang : 'en',
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
    compatibilityJSON: 'v3',
  });

export default i18n;
