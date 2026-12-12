import { getApps, initializeApp } from 'firebase/app';
import {
  type Auth,
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import defaultFirebaseConfig from '../../firebase-applet-config.json';

const resolvedFirebaseConfig = {
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || defaultFirebaseConfig.projectId,
  appId: import.meta.env.VITE_FIREBASE_APP_ID || defaultFirebaseConfig.appId,
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || defaultFirebaseConfig.apiKey,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || defaultFirebaseConfig.authDomain,
  storageBucket:
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || defaultFirebaseConfig.storageBucket,
  messagingSenderId:
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || defaultFirebaseConfig.messagingSenderId,
  measurementId:
    import.meta.env.VITE_FIREBASE_MEASUREMENT_ID || defaultFirebaseConfig.measurementId,
};

export const firebaseProjectId = resolvedFirebaseConfig.projectId;

const app = initializeApp(resolvedFirebaseConfig);
const firestoreDbId =
  import.meta.env.VITE_FIREBASE_DATABASE_ID ||
  (defaultFirebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId ||
  'ai-studio-2b80b433-bd03-41fe-a9e1-e6904a06328d';

function createFirestoreInstance(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firestoreDbId
    );
  } catch {
    try {
      return initializeFirestore(
        app,
        {
          experimentalAutoDetectLongPolling: true,
        },
        firestoreDbId
      );
    } catch {
      return getFirestore(app, firestoreDbId);
    }
  }
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function getSecondaryAuth(): Auth {
  const existing = getApps().find((a) => a.name === 'userProvisioner');
  const provisionerApp = existing || initializeApp(resolvedFirebaseConfig, 'userProvisioner');
  return getAuth(provisionerApp);
}

export const GOOGLE_DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'];

let cachedDriveAccessToken: string | null = null;
let cachedDriveAccountEmail: string | null = null;

export function getDriveOAuthAuth(): Auth {
  const existing = getApps().find((a) => a.name === 'googleDriveConnector');
  const driveApp = existing || initializeApp(resolvedFirebaseConfig, 'googleDriveConnector');
  return getAuth(driveApp);
}

export function getCachedDriveSession(): { accessToken: string | null; email: string | null } {
  return {
    accessToken: cachedDriveAccessToken,
    email: cachedDriveAccountEmail,
  };
}

export function clearDriveTokenCache(): void {
  cachedDriveAccessToken = null;
  cachedDriveAccountEmail = null;
}

export async function connectGoogleDriveInMemory(): Promise<{
  accessToken: string;
  email: string;
}> {
  const driveAuth = getDriveOAuthAuth();
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    prompt: 'consent select_account',
    include_granted_scopes: 'true',
  });
  try {
    const result = await signInWithPopup(driveAuth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Izin akses Google Drive tidak diterima. Silakan coba lagi dan centang izin Drive.');
    }
    cachedDriveAccessToken = credential.accessToken;
    cachedDriveAccountEmail = result.user?.email || '';
    return {
      accessToken: cachedDriveAccessToken,
      email: cachedDriveAccountEmail,
    };
  } finally {
    await signOut(driveAuth).catch(() => undefined);
  }
}

export interface ParsedFirebaseAuthError {
  code: string;
  isUnauthorizedDomain: boolean;
  isPopupBlocked: boolean;
  isPopupClosed: boolean;
  message: string;
}

export function parseFirebaseAuthError(error: unknown): ParsedFirebaseAuthError {
  const errObj = error as { code?: string; message?: string } | null;
  const rawMessage = error instanceof Error ? error.message : String(error || 'Terjadi kesalahan autentikasi.');
  const code = errObj?.code || (rawMessage.match(/auth\/[a-z0-9-]+/i)?.[0] ?? '');

  if (code === 'auth/unauthorized-domain' || rawMessage.includes('auth/unauthorized-domain')) {
    const hostname = typeof window !== 'undefined' ? window.location.hostname : 'domain-ini';
    return {
      code: 'auth/unauthorized-domain',
      isUnauthorizedDomain: true,
      isPopupBlocked: false,
      isPopupClosed: false,
      message: `Domain "${hostname}" belum terdaftar di Authorized Domains Firebase Authentication.`,
    };
  }

  if (code === 'auth/popup-blocked') {
    return {
      code,
      isUnauthorizedDomain: false,
      isPopupBlocked: true,
      isPopupClosed: false,
      message: 'Pop-up login diblokir oleh browser. Izinkan pop-up untuk situs ini lalu coba lagi.',
    };
  }

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return {
      code,
      isUnauthorizedDomain: false,
      isPopupBlocked: false,
      isPopupClosed: true,
      message: 'Jendela login Google ditutup sebelum proses masuk selesai.',
    };
  }

  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return {
      code,
      isUnauthorizedDomain: false,
      isPopupBlocked: false,
      isPopupClosed: false,
      message: 'Email/username atau password tidak cocok. Periksa kembali lalu coba lagi.',
    };
  }

  if (code === 'auth/invalid-email') {
    return {
      code,
      isUnauthorizedDomain: false,
      isPopupBlocked: false,
      isPopupClosed: false,
      message: 'Format email atau username tidak valid.',
    };
  }

  if (code === 'auth/weak-password') {
    return {
      code,
      isUnauthorizedDomain: false,
      isPopupBlocked: false,
      isPopupClosed: false,
      message: 'Password terlalu lemah. Gunakan minimal 6 karakter.',
    };
  }

  if (code === 'auth/email-already-in-use') {
    return {
      code,
      isUnauthorizedDomain: false,
      isPopupBlocked: false,
      isPopupClosed: false,
      message: 'Email atau username tersebut sudah terdaftar di sistem autentikasi.',
    };
  }

  if (code === 'auth/too-many-requests') {
    return {
      code,
      isUnauthorizedDomain: false,
      isPopupBlocked: false,
      isPopupClosed: false,
      message: 'Terlalu banyak percobaan login gagal. Tunggu beberapa saat sebelum mencoba lagi.',
    };
  }

  if (code === 'auth/requires-recent-login') {
    return {
      code,
      isUnauthorizedDomain: false,
      isPopupBlocked: false,
      isPopupClosed: false,
      message: 'Demi keamanan, silakan masukkan password saat ini atau login ulang sebelum mengubah password.',
    };
  }

  if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
    return {
      code,
      isUnauthorizedDomain: false,
      isPopupBlocked: false,
      isPopupClosed: false,
      message: 'EMAIL_AUTH_DISABLED::Metode login Email/Password belum diaktifkan di Firebase Console Authentication → Sign-in method.',
    };
  }

  return {
    code,
    isUnauthorizedDomain: false,
    isPopupBlocked: false,
    isPopupClosed: false,
    message: rawMessage,
  };
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isFirestoreUnavailableError(error: unknown): boolean {
  const errObj = error as { code?: string; message?: string } | null;
  const code = (errObj?.code || '').toLowerCase();
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  return (
    code === 'unavailable' ||
    msg.includes('code=unavailable') ||
    msg.includes('could not reach cloud firestore backend') ||
    msg.includes('client is offline') ||
    msg.includes('network error') ||
    msg.includes('failed to get document because the client is offline')
  );
}

export async function testConnection(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore sedang dalam mode offline sementara.');
    }
    return false;
  }
}
