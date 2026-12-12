// Pure, dependency-free identity normalization, validation, and SHA-256 lookup helpers
// Works identically in HTTPS browsers, localhost, LAN HTTP fallback, and Node.js.

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256HexSync(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const padLen = ((bytes.length + 8) >>> 6 << 6) + 64;
  const padded = new Uint8Array(padLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(padLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let i = 0; i < padLen; i += 64) {
    for (let t = 0; t < 16; t++) {
      w[t] = view.getUint32(i + t * 4, false);
    }
    for (let t = 16; t < 64; t++) {
      const s0 = ((w[t - 15] >>> 7) | (w[t - 15] << 25)) ^ ((w[t - 15] >>> 18) | (w[t - 15] << 14)) ^ (w[t - 15] >>> 3);
      const s1 = ((w[t - 2] >>> 17) | (w[t - 2] << 15)) ^ ((w[t - 2] >>> 19) | (w[t - 2] << 13)) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let t = 0; t < 64; t++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[t] + w[t]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export async function sha256Hex(input: string): Promise<string> {
  try {
    if (typeof globalThis.crypto?.subtle?.digest === 'function') {
      const encoded = new TextEncoder().encode(input);
      const buf = await globalThis.crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback to deterministic sync SHA-256 on non-secure origins
  }
  return sha256HexSync(input);
}

/**
 * Normalizes phone numbers into canonical digits format.
 * Indonesian local `08...` and `8...` become `628...`.
 */
export function normalizePhoneNumber(raw: string | undefined | null): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('620')) {
    return `62${digits.slice(3)}`;
  }
  if (digits.startsWith('0')) {
    return `62${digits.slice(1)}`;
  }
  if (digits.startsWith('8') && digits.length >= 9 && digits.length <= 13) {
    return `62${digits}`;
  }
  return digits;
}

export function isValidPhoneNumber(raw: string | undefined | null): boolean {
  const norm = normalizePhoneNumber(raw);
  return norm.length >= 9 && norm.length <= 15;
}

export function formatPhoneDisplay(raw: string | undefined | null): string {
  const norm = normalizePhoneNumber(raw);
  if (!norm) return '';
  if (norm.startsWith('62')) {
    return `0${norm.slice(2)}`;
  }
  return norm;
}

export function formatWhatsAppNumber(raw: string | undefined | null): string {
  return normalizePhoneNumber(raw);
}

export function normalizePartnerCode(raw: string | undefined | null): string {
  return (raw || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '-')
    .replace(/[^A-Z0-9-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

export function isValidPartnerCode(raw: string | undefined | null): boolean {
  const norm = normalizePartnerCode(raw);
  return /^[A-Z0-9][A-Z0-9-]{2,31}$/.test(norm);
}

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function generatePartnerCode(seedName?: string): string {
  const cleanSeed = (seedName || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 3);
  const prefix = cleanSeed.length >= 2 ? `MTR-${cleanSeed}` : 'MTR';
  let suffix = '';
  const bytes = new Uint8Array(4);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 4; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < 4; i++) {
    suffix += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  }
  return `${prefix}-${suffix}`;
}

export function maskEmailAddress(email: string | undefined | null): string {
  const clean = (email || '').trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return '';
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (!domain) return '';
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

export type LoginLookupType = 'phone' | 'partnerCode';

export async function computeLoginLookupId(
  type: LoginLookupType,
  rawValue: string | undefined | null
): Promise<string> {
  const normalized =
    type === 'phone' ? normalizePhoneNumber(rawValue) : normalizePartnerCode(rawValue);
  if (!normalized) return '';
  if (type === 'phone' && !isValidPhoneNumber(normalized)) return '';
  if (type === 'partnerCode' && !isValidPartnerCode(normalized)) return '';
  const hex = await sha256Hex(`${type}:${normalized}`);
  return `lkp_${hex.slice(0, 48)}`;
}

export function generateSecureInviteId(): string {
  const bytes = new Uint8Array(12);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 12; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `inv_${hex}`;
}

export const INTERNAL_USERNAME_DOMAIN = 'akun.farmohub.local';
export const DIRECT_LOOKUP_DOMAIN = 'direct.farmohub.local';

export function normalizeUsername(raw: string | undefined | null): string {
  return (raw || '')
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 40);
}

export function isValidUsername(raw: string | undefined | null): boolean {
  const clean = normalizeUsername(raw);
  return /^[a-z0-9][a-z0-9._-]{2,39}$/.test(clean);
}

export function isInternalPlaceholderEmail(email: string | undefined | null): boolean {
  const clean = (email || '').trim().toLowerCase();
  return (
    clean.endsWith(`@${INTERNAL_USERNAME_DOMAIN}`) ||
    clean.endsWith(`@${DIRECT_LOOKUP_DOMAIN}`)
  );
}

export function formatLoginIdentityDisplay(
  email: string | undefined | null,
  username?: string | undefined | null
): string {
  const cleanUsername = normalizeUsername(username);
  if (cleanUsername) return `@${cleanUsername}`;
  const cleanEmail = (email || '').trim().toLowerCase();
  if (!cleanEmail) return '';
  if (cleanEmail.endsWith(`@${INTERNAL_USERNAME_DOMAIN}`)) {
    return `@${cleanEmail.slice(0, -INTERNAL_USERNAME_DOMAIN.length - 1)}`;
  }
  if (cleanEmail.endsWith(`@${DIRECT_LOOKUP_DOMAIN}`)) {
    return 'Akses Langsung (Tanpa Email)';
  }
  return cleanEmail;
}

export interface ResolvedEmailOrUsername {
  authEmail: string;
  username: string;
  isSyntheticUsername: boolean;
  isValid: boolean;
  error?: string;
}

export function resolveEmailOrUsernameInput(
  rawIdentifier: string | undefined | null
): ResolvedEmailOrUsername {
  const raw = (rawIdentifier || '').trim();
  if (!raw) {
    return {
      authEmail: '',
      username: '',
      isSyntheticUsername: false,
      isValid: false,
      error: 'Email atau Username wajib diisi.',
    };
  }
  if (raw.includes('@')) {
    const clean = raw.toLowerCase();
    const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean);
    if (!validEmail) {
      return {
        authEmail: clean,
        username: '',
        isSyntheticUsername: false,
        isValid: false,
        error: 'Format Email tidak valid (contoh: mitra@farmohub.id).',
      };
    }
    if (clean.endsWith(`@${INTERNAL_USERNAME_DOMAIN}`)) {
      const extracted = normalizeUsername(clean.slice(0, clean.indexOf('@')));
      return {
        authEmail: clean,
        username: extracted,
        isSyntheticUsername: true,
        isValid: isValidUsername(extracted),
      };
    }
    return {
      authEmail: clean,
      username: '',
      isSyntheticUsername: false,
      isValid: true,
    };
  }

  const cleanUser = normalizeUsername(raw);
  if (!isValidUsername(cleanUser)) {
    return {
      authEmail: '',
      username: cleanUser,
      isSyntheticUsername: true,
      isValid: false,
      error: 'Username minimal 3 karakter (hanya huruf, angka, titik, garis bawah, atau tanda hubung).',
    };
  }
  return {
    authEmail: `${cleanUser}@${INTERNAL_USERNAME_DOMAIN}`,
    username: cleanUser,
    isSyntheticUsername: true,
    isValid: true,
  };
}

const PASSWORD_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

export function generateSecurePassword(length = 10): string {
  const len = Math.max(8, Math.min(24, length));
  const bytes = new Uint8Array(len);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < len; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < len; i++) {
    out += PASSWORD_CHARS[bytes[i] % PASSWORD_CHARS.length];
  }
  return out;
}
