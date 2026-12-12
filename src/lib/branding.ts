import { doc, getDoc } from 'firebase/firestore';
import { db } from './firebase';
import { PublicBranding } from '../types/ims';

const STORAGE_LOGO_KEY = 'farmo_app_logo';
const STORAGE_NAME_KEY = 'farmo_app_name';

export function getCachedAppBranding(): { appLogoUrl: string; farmName: string } {
  try {
    const appLogoUrl = localStorage.getItem(STORAGE_LOGO_KEY) || '';
    const farmName = localStorage.getItem(STORAGE_NAME_KEY) || 'Tiramo Farm';
    return { appLogoUrl, farmName };
  } catch {
    return { appLogoUrl: '', farmName: 'Tiramo Farm' };
  }
}

export function setCachedAppBranding(branding: { appLogoUrl?: string; farmName?: string }): void {
  try {
    if (branding.appLogoUrl !== undefined) {
      if (branding.appLogoUrl) {
        localStorage.setItem(STORAGE_LOGO_KEY, branding.appLogoUrl);
      } else {
        localStorage.removeItem(STORAGE_LOGO_KEY);
      }
    }
    if (branding.farmName && branding.farmName.trim()) {
      localStorage.setItem(STORAGE_NAME_KEY, branding.farmName.trim());
    }
  } catch {
    // ignore storage errors
  }
}

export async function fetchPublicBranding(): Promise<PublicBranding | null> {
  try {
    const snap = await getDoc(doc(db, 'publicBranding', 'default'));
    if (!snap.exists()) return null;
    const data = snap.data() as PublicBranding;
    setCachedAppBranding({
      appLogoUrl: data.appLogoUrl || '',
      farmName: data.farmName || 'Tiramo Farm',
    });
    return data;
  } catch {
    return null;
  }
}

export function resizeAppLogoToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file logo.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar logo tidak didukung.'));
      img.onload = () => {
        const maxSize = 256;
        const scale = Math.min(1, maxSize / Math.max(img.width || maxSize, img.height || maxSize));
        const width = Math.max(32, Math.round((img.width || maxSize) * scale));
        const height = Math.max(32, Math.round((img.height || maxSize) * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas tidak tersedia di browser ini.'));
          return;
        }
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        // Try PNG first to preserve transparent backgrounds; fall back to WebP/JPEG if > 58KB
        const pngData = canvas.toDataURL('image/png');
        if (pngData.length <= 58000) {
          resolve(pngData);
          return;
        }
        const webpData = canvas.toDataURL('image/webp', 0.82);
        if (webpData.length <= 58000) {
          resolve(webpData);
          return;
        }
        const jpegData = canvas.toDataURL('image/jpeg', 0.78);
        resolve(jpegData);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}
