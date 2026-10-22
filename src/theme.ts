import React, {createContext, type ReactNode, useContext} from 'react'

/**
 * The three palettes, named for what they look like. There is no "auto" option
 * on purpose: a theme is a choice the user makes, not something the app decides
 * on their behalf.
 */
export const THEME_MODES = ['warm', 'light', 'dark'] as const
export type ThemeMode = (typeof THEME_MODES)[number]

export type Theme = {
  mode: ThemeMode
  /** Legacy accent alias — kept in the type for compatibility, mirrors `text`. */
  primary: string
  /** Legacy alias for muted secondary text. */
  gray: string
  /** Legacy dark ink color, kept in the type for compatibility. */
  dark: string
  /** Full-screen background. */
  background: string
  dimSecondary: boolean
  /** Buttons render as outlined boxes — never filled. */
  inverseButton: boolean
  /** Legacy secondary accent, kept in the type for compatibility. */
  secondary: string
  /** The ONE restrained accent — warm white, used sparingly. */
  accent: string
  success: string
  error: string
  warning: string
  info: string
  /** Frame and border lines — barely visible. */
  border: string
  /** Primary foreground. */
  text: string
  /** Dimmed foreground for secondary text. */
  muted: string
  /** Slightly-raised background — chips, key badges. */
  surface: string
  /** Selected-row background (raised selection). */
  selection: string
  /** Emphasis color — tagline, titles, the downloading line. */
  emphasized: string
}

// Auto (default): matte-black with a warm cast — the cinematic look. No
// champagne gold, no yellow, no purple — the rose reads as engraved light.
const WARM: Omit<Theme, 'mode'> = {
  primary: '#ece5d9',
  gray: '#8a8073',
  dark: '#12100c',
  background: '#12100c',
  dimSecondary: false,
  inverseButton: false,
  secondary: '#b9a98f',
  accent: '#f2e9da',
  success: '#a8c4a4',
  error: '#d18a80',
  warning: '#c6ae86',
  info: '#b9a98f',
  border: '#2c261e',
  text: '#ece5d9',
  muted: '#8a8073',
  surface: '#191612',
  selection: '#241f18',
  emphasized: '#f7f0e3',
}

// Dark: PURE matte black — zero warmth, neutral grays, pure white accent.
const BLACK: Omit<Theme, 'mode'> = {
  primary: '#e8e8e8',
  gray: '#6f6f6f',
  dark: '#000000',
  background: '#000000',
  dimSecondary: false,
  inverseButton: false,
  secondary: '#a3b3c9',
  accent: '#fafafa',
  success: '#94c9a8',
  error: '#d08787',
  warning: '#b8ab8c',
  info: '#a3b3c9',
  border: '#1e1e1e',
  text: '#e8e8e8',
  muted: '#6f6f6f',
  surface: '#0b0b0b',
  selection: '#161616',
  emphasized: '#f2f2f2',
}

const LIGHT: Omit<Theme, 'mode'> = {
  primary: '#1a1a1e',
  gray: '#6f6c66',
  dark: '#f5f3ef',
  background: '#f5f3ef',
  dimSecondary: false,
  inverseButton: false,
  secondary: '#4a5a70',
  accent: '#3a3a40',
  success: '#3f7d5c',
  error: '#b05252',
  warning: '#8a7a4a',
  info: '#4a5a70',
  border: '#d8d5ce',
  text: '#1a1a1e',
  muted: '#6f6c66',
  surface: '#ffffff',
  selection: '#e8e8ec',
  emphasized: '#232327',
}

const themes: Record<ThemeMode, Theme> = {
  // warm is the default: matte charcoal with a brown cast. dark is the PURE
  // black variant with neutral grays, so the two never look like the same theme.
  warm: {mode: 'warm', ...WARM},
  light: {mode: 'light', ...LIGHT},
  dark: {mode: 'dark', ...BLACK},
}

const ThemeContext = createContext<Theme>(themes.warm)

export function themeFor(mode: ThemeMode): Theme {
  return themes[mode]
}

export function ThemeProvider({mode, children}: {mode: ThemeMode; children: ReactNode}) {
  return React.createElement(ThemeContext.Provider, {value: themeFor(mode)}, children)
}

export function useTheme(): Theme {
  return useContext(ThemeContext)
}

/**
 * 'auto' was the old name of the warm palette. It is still accepted so an
 * existing config.json or a script keeps working, but it is never offered:
 * the palette lists three explicit themes.
 */
const LEGACY_THEME_ALIASES: Record<string, ThemeMode> = {auto: 'warm'}

/** The mode a value names, or undefined when it names nothing. */
export function normalizeThemeMode(value: unknown): ThemeMode | undefined {
  if (typeof value !== 'string') return undefined
  if ((THEME_MODES as readonly string[]).includes(value)) return value as ThemeMode
  return LEGACY_THEME_ALIASES[value]
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return normalizeThemeMode(value) !== undefined
}

