import fs from 'fs';
import path from 'path';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

const ALLOWED_FOCUSES = new Set([
  'overview',
  'finance',
  'production',
  'climate',
  'profit',
  'qa',
]);

let cachedFirebaseApiKey = null;

function getFirebaseApiKey() {
  const envKey = process.env.VITE_FIREBASE_API_KEY || process.env.FIREBASE_API_KEY;
  if (envKey) {
    return envKey;
  }
  if (cachedFirebaseApiKey) {
    return cachedFirebaseApiKey;
  }
  const candidatePaths = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    '/var/task/firebase-applet-config.json',
  ];
  for (const configPath of candidatePaths) {
    try {
      if (!fs.existsSync(configPath)) continue;
      const raw = fs.readFileSync(configPath, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.apiKey === 'string' && parsed.apiKey) {
        cachedFirebaseApiKey = parsed.apiKey;
        return parsed.apiKey;
      }
    } catch {
      // try next path
    }
  }
  return '';
}

async function verifyFirebaseIdToken(authHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw Object.assign(new Error('Sesi login Firebase tidak ditemukan. Silakan login ulang.'), {
      statusCode: 401,
    });
  }
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken || idToken.length > 8192) {
    throw Object.assign(new Error('Token autentikasi tidak valid.'), { statusCode: 401 });
  }

  const firebaseApiKey = getFirebaseApiKey();
  if (!firebaseApiKey) {
    throw Object.assign(new Error('Konfigurasi Firebase API key tidak tersedia di server.'), {
      statusCode: 500,
    });
  }

  const verifyResp = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    }
  );

  if (!verifyResp.ok) {
    throw Object.assign(new Error('Token sesi Firebase tidak valid atau sudah kedaluwarsa.'), {
      statusCode: 401,
    });
  }

  const lookupData = await verifyResp.json();
  const verifiedUser = lookupData?.users?.[0];
  if (!verifiedUser?.localId || verifiedUser.disabled) {
    throw Object.assign(new Error('Akun pengguna tidak aktif atau tidak terverifikasi.'), {
      statusCode: 401,
    });
  }

  return { uid: verifiedUser.localId, email: verifiedUser.email };
}

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw Object.assign(
      new Error(
        'GEMINI_API_KEY belum dikonfigurasi pada Secrets / Environment Variables server.'
      ),
      { statusCode: 503 }
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

/**
 * @param {{ authorizationHeader?: string; body: unknown }} params
 * @returns {Promise<{ status: number; body: Record<string, unknown> }>}
 */
export async function handleGeminiAnalyze(params) {
  try {
    await verifyFirebaseIdToken(params.authorizationHeader);

    if (!params.body || typeof params.body !== 'object' || Array.isArray(params.body)) {
      return { status: 400, body: { error: 'Payload permintaan tidak valid.' } };
    }

    const payload = params.body;
    const prompt = typeof payload.prompt === 'string' ? payload.prompt.trim() : '';
    if (!prompt || prompt.length > 4000) {
      return {
        status: 400,
        body: { error: 'Pertanyaan atau instruksi analisis harus berupa teks (1-4000 karakter).' },
      };
    }

    const focus =
      typeof payload.focus === 'string' && ALLOWED_FOCUSES.has(payload.focus)
        ? payload.focus
        : 'overview';

    let summaryJson = '{}';
    if (payload.farmSummary && typeof payload.farmSummary === 'object' && !Array.isArray(payload.farmSummary)) {
      summaryJson = JSON.stringify(payload.farmSummary);
      if (summaryJson.length > 24000) {
        return {
          status: 400,
          body: { error: 'Ringkasan data terlalu besar untuk dianalisis dalam satu permintaan.' },
        };
      }
    }

    const historyItems = [];
    if (Array.isArray(payload.history)) {
      for (const item of payload.history.slice(-10)) {
        if (
          item &&
          typeof item === 'object' &&
          (item.role === 'user' || item.role === 'model') &&
          typeof item.text === 'string' &&
          item.text.trim()
        ) {
          historyItems.push({
            role: item.role,
            text: item.text.trim().slice(0, 2000),
          });
        }
      }
    }

    const systemInstruction = [
      'Anda adalah Analis Keuangan & Operasional Senior untuk sistem manajemen budidaya jamur tiram FARMO HUB (Tiramo Farm).',
      'Jawab dalam Bahasa Indonesia yang terstruktur, ringkas, profesional, dan langsung dapat ditindaklanjuti.',
      'Gunakan angka yang disediakan pada konteks ringkasan sistem di bawah ini secara akurat; jangan mengarang angka yang tidak ada di data.',
      'Jika ada metrik yang bernilai 0 atau belum tersedia, nyatakan dengan jujur bahwa data belum tercatat.',
      'Format rupiah menggunakan Rp dan angka metrik menggunakan satuan KG, baglog, °C, atau %.',
      `Fokus analisis saat ini: ${focus}.`,
      `Ringkasan data aktual FARMO HUB: ${summaryJson}`,
    ].join('\n');

    const contents = [
      ...historyItems.map((h) => ({
        role: h.role,
        parts: [{ text: h.text }],
      })),
      {
        role: 'user',
        parts: [{ text: prompt }],
      },
    ];

    const ai = getGeminiClient();
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents,
      config: {
        systemInstruction,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const text = (response.text || '').trim();
    if (!text) {
      return {
        status: 502,
        body: { error: 'Gemini AI tidak mengembalikan teks respons. Silakan coba lagi.' },
      };
    }

    return {
      status: 200,
      body: {
        text,
        model: 'gemini-4-hydrogen',
      },
    };
  } catch (err) {
    const errObj = err && typeof err === 'object' ? err : null;
    const rawStatus = Number(errObj?.statusCode || errObj?.status || 500);
    const status = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
    const message =
      (errObj && typeof errObj.message === 'string' && errObj.message) ||
      'Terjadi kesalahan saat memanggil Google Gemini AI.';
    return {
      status,
      body: { error: message },
    };
  }
}
