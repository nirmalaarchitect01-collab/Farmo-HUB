import { ThemeColors } from '../types/ims';

export interface ThemePreset {
  id: string;
  name: string;
  description: string;
  colors: ThemeColors;
}

export const DEFAULT_THEME_COLORS: ThemeColors = {
  preset: 'tiramo-classic',
  primary: '#6D9773',
  forest: '#0C3B2E',
  gold: '#BB8A52',
};

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'tiramo-classic',
    name: 'Tiramo Classic',
    description: 'Hijau budidaya, forest tua, & emas hangat (Default)',
    colors: { preset: 'tiramo-classic', primary: '#6D9773', forest: '#0C3B2E', gold: '#BB8A52' },
  },
  {
    id: 'emerald-canopy',
    name: 'Emerald Canopy',
    description: 'Zamrud cerah dengan aksen amber elegan',
    colors: { preset: 'emerald-canopy', primary: '#4E9F76', forest: '#082F23', gold: '#D4A359' },
  },
  {
    id: 'sage-terracotta',
    name: 'Sage & Terracotta',
    description: 'Nuansa organik lembut & tanah liat hangat',
    colors: { preset: 'sage-terracotta', primary: '#7A9A7E', forest: '#1D352D', gold: '#C86D51' },
  },
  {
    id: 'pine-slate',
    name: 'Pine & Ocean Slate',
    description: 'Biru-hijau pinus modern & kontras tinggi',
    colors: { preset: 'pine-slate', primary: '#5C8D89', forest: '#102A33', gold: '#C99E5C' },
  },
  {
    id: 'obsidian-gold',
    name: 'Obsidian & Brass',
    description: 'Gelap eksekutif dengan aksen kuningan mewah',
    colors: { preset: 'obsidian-gold', primary: '#749B7A', forest: '#182420', gold: '#C7934B' },
  },
];

export function isValidHexColor(val: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(val);
}

export function applyThemeColors(colors?: ThemeColors | null): void {
  const safe =
    colors &&
    isValidHexColor(colors.primary) &&
    isValidHexColor(colors.forest) &&
    isValidHexColor(colors.gold)
      ? colors
      : DEFAULT_THEME_COLORS;

  const root = document.documentElement;
  root.style.setProperty('--brand-primary', safe.primary);
  root.style.setProperty('--brand-forest', safe.forest);
  root.style.setProperty('--brand-gold', safe.gold);
}
