// ─── VisionBridge Design Tokens ───────────────────────────────────────────────

export const COLORS = {
  // Core backgrounds
  bg:       '#070B14',
  surface:  '#0D1420',
  surface2: '#131929',
  surface3: '#1A2235',

  // Borders
  border:      'rgba(0, 212, 255, 0.12)',
  borderLight: 'rgba(0, 212, 255, 0.25)',

  // Text
  text:    '#FFFFFF',
  textSub: '#8892AA',
  textDim: '#4A5568',

  // Brand
  cyan:   '#00D4FF',
  purple: '#7B5EFF',

  // Status
  danger:  '#FF4D6A',
  success: '#00E5A0',
  warning: '#FFB830',

  // Utility
  white:       '#FFFFFF',
  black:       '#000000',
  transparent: 'transparent',

  // Overlays
  overlay30: 'rgba(0, 0, 0, 0.30)',
  overlay60: 'rgba(0, 0, 0, 0.60)',
};

export const FONTS = {
  regular: 'System',
  medium:  'System',
  bold:    'System',
  mono:    'Courier New',
};

export const RADIUS = {
  xs: 6,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  full: 999,
};

export const SPACING = {
  xs: 6,
  sm: 10,
  md: 16,
  lg: 24,
  xl: 32,
  xxl: 48,
};

export const SHADOWS = {
  cyan: {
    shadowColor: '#00D4FF',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 8,
  },
  purple: {
    shadowColor: '#7B5EFF',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 8,
  },
};
