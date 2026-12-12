import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  deleteDoc,
  deleteField,
  type DocumentReference,
} from 'firebase/firestore';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  User,
} from 'firebase/auth';
import {
  auth,
  db,
  getSecondaryAuth,
  handleFirestoreError,
  OperationType,
  parseFirebaseAuthError,
} from '../lib/firebase';
import { setCachedAppBranding } from '../lib/branding';
import {
  DEFAULT_TENANT_ID,
  getEffectiveTenantId,
  isIsolatedTenant,
  tenantCollection,
  tenantDoc,
  tenantPath,
} from '../lib/tenantDb';
import {
  createFullPermissions,
  emailToKey,
  getDefaultPermissionsForRole,
  hasUserPermission,
  normalizePermissions,
} from '../lib/rbac';
import {
  computeLoginLookupId,
  formatPhoneDisplay,
  generateSecureInviteId,
  isInternalPlaceholderEmail,
  isValidPartnerCode,
  isValidPhoneNumber,
  LoginLookupType,
  maskEmailAddress,
  normalizePartnerCode,
  normalizePhoneNumber,
  resolveEmailOrUsernameInput,
} from '../lib/authIdentifiers';
import {
  evaluateSubscriptionPeriod,
  normalizeSubscriptionDate,
} from '../lib/subscription';
import {
  computeInvoiceStatusFromTransactions,
  distributeInvoiceStatusToTransactions,
  mapTransactionAccounts,
  toIDR,
} from '../lib/accountingEngine';
import {
  DEFAULT_ACCOUNTS,
  DEFAULT_APP_SETTINGS,
  DEFAULT_MASTER_DATA,
} from '../lib/defaultSeeds';
import {
  AccountRecord,
  AppSettings,
  AuditLogRecord,
  BootstrapConfig,
  InvoiceItem,
  InvoiceRecord,
  LoginLookupRecord,
  PayrollPayment,
  PermissionMatrix,
  ProfitSharingSnapshot,
  RoleChecklistItem,
  RoleName,
  ThemeColors,
  ThemeMode,
  TransactionRecord,
  UserAccount,
  UserInvite,
  WorkspaceRecord,
} from '../types/ims';

export function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function makeDocNumber(prefix: string, dateStr?: string): string {
  const d = (dateStr || new Date().toISOString().slice(0, 10)).replace(/-/g, '').slice(0, 6);
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${d}-${rand}`;
}

function clampStr(val: unknown, maxLen: number, fallback = ''): string {
  const s = typeof val === 'string' ? val.trim() : val == null ? '' : String(val).trim();
  if (!s) return fallback.slice(0, maxLen);
  return s.slice(0, maxLen);
}

function safeActorFields(user: Pick<UserAccount, 'uid' | 'displayName' | 'email' | 'role'>) {
  return {
    actorUid: clampStr(user.uid, 128, 'unknown'),
    actorName: clampStr(user.displayName || user.email, 160, 'Pengguna'),
    actorEmail: clampStr(
      user.email && user.email.includes('@') ? user.email : `${user.uid}@direct.farmohub.local`,
      200,
      'pengguna@direct.farmohub.local'
    ),
    actorRole: clampStr(user.role, 64, 'Pengguna'),
  };
}

export function sanitizeAppSettingsPayload(settings: AppSettings, updatedByUid: string) {
  const cleanLogo = clampStr(settings.appLogoUrl, 65000, '');
  const invPct = Number(settings.investorSharePct ?? settings.anjarSharePct ?? 50);
  const mgmtPct = Number(settings.managementSharePct ?? settings.mulkanSharePct ?? 50);
  return {
    farmName: clampStr(settings.farmName, 160, 'Tiramo Farm'),
    farmAddress: clampStr(settings.farmAddress, 400, ''),
    farmWhatsapp: clampStr(settings.farmWhatsapp, 40, ''),
    bankInfo: clampStr(settings.bankInfo, 400, ''),
    appLogoUrl: cleanLogo,
    zakatRate: Number.isFinite(Number(settings.zakatRate)) ? Number(settings.zakatRate) : 2.5,
    investorSharePct: Number.isFinite(invPct) ? invPct : 50,
    managementSharePct: Number.isFinite(mgmtPct) ? mgmtPct : 50,
    anjarSharePct: Number.isFinite(invPct) ? invPct : 50,
    mulkanSharePct: Number.isFinite(mgmtPct) ? mgmtPct : 50,
    tempMin: Number.isFinite(Number(settings.tempMin)) ? Number(settings.tempMin) : 22,
    tempMax: Number.isFinite(Number(settings.tempMax)) ? Number(settings.tempMax) : 28,
    rhMin: Number.isFinite(Number(settings.rhMin)) ? Number(settings.rhMin) : 80,
    rhMax: Number.isFinite(Number(settings.rhMax)) ? Number(settings.rhMax) : 90,
    baglogExcellentMin: Number.isFinite(Number(settings.baglogExcellentMin)) ? Number(settings.baglogExcellentMin) : 0.45,
    baglogGoodMin: Number.isFinite(Number(settings.baglogGoodMin)) ? Number(settings.baglogGoodMin) : 0.35,
    baglogFairMin: Number.isFinite(Number(settings.baglogFairMin)) ? Number(settings.baglogFairMin) : 0.25,
    harvestWageRatePerKg: Number.isFinite(Number(settings.harvestWageRatePerKg)) ? Number(settings.harvestWageRatePerKg) : 2000,
    reportCutoffDay: Number.isFinite(Number(settings.reportCutoffDay)) ? Number(settings.reportCutoffDay) : 25,
    updatedBy: clampStr(updatedByUid, 128, 'system'),
    updatedAt: serverTimestamp(),
  };
}

async function syncWorkspaceProfileDoc(params: {
  tenantId: string;
  workspaceName: string;
  ownerUid: string;
  ownerEmail?: string;
  ownerPhone?: string;
  partnerCode?: string;
  status: 'active' | 'inactive';
  actorUid: string;
}): Promise<void> {
  const tid = getEffectiveTenantId(params.tenantId);
  if (tid === DEFAULT_TENANT_ID) return;
  try {
    const profileRef = doc(db, 'workspaces', tid, 'profile', 'default');
    const existing = await getDoc(profileRef);
    const payload = {
      tenantId: tid,
      workspaceName: clampStr(params.workspaceName, 160, 'Mitra Farmo Hub'),
      ownerUid: clampStr(params.ownerUid, 128),
      ...(params.ownerEmail ? { ownerEmail: clampStr(params.ownerEmail, 200) } : {}),
      ...(params.ownerPhone ? { ownerPhone: clampStr(params.ownerPhone, 32) } : {}),
      ...(params.partnerCode ? { partnerCode: clampStr(params.partnerCode, 32) } : {}),
      status: params.status,
      updatedBy: clampStr(params.actorUid, 128),
      updatedAt: serverTimestamp(),
    };
    if (existing.exists()) {
      await updateDoc(profileRef, payload);
    } else {
      await setDoc(profileRef, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.warn('[syncWorkspaceProfileDoc]', err);
  }
}

async function syncWorkspaceMemberDoc(params: {
  tenantId: string;
  uid: string;
  email?: string;
  username?: string;
  displayName: string;
  phoneNumber?: string;
  partnerCode?: string;
  role: RoleName;
  status: 'active' | 'inactive';
  restrictedToGrantedModules?: boolean;
  authMode?: 'google' | 'email_password' | 'direct_lookup';
  permissions: PermissionMatrix;
  actorUid: string;
}): Promise<void> {
  const tid = getEffectiveTenantId(params.tenantId);
  if (tid === DEFAULT_TENANT_ID || !params.uid) return;
  try {
    const memberRef = doc(db, 'workspaces', tid, 'members', params.uid);
    const existing = await getDoc(memberRef);
    const payload = {
      uid: clampStr(params.uid, 128),
      tenantId: tid,
      ...(params.email ? { email: clampStr(params.email, 200) } : {}),
      ...(params.username ? { username: clampStr(params.username, 64) } : {}),
      displayName: clampStr(params.displayName, 160, 'Pengguna Mitra'),
      ...(params.phoneNumber ? { phoneNumber: clampStr(params.phoneNumber, 32) } : {}),
      ...(params.partnerCode ? { partnerCode: clampStr(params.partnerCode, 32) } : {}),
      role: params.role,
      status: params.status,
      ...(params.restrictedToGrantedModules !== undefined
        ? { restrictedToGrantedModules: Boolean(params.restrictedToGrantedModules) }
        : {}),
      ...(params.authMode ? { authMode: params.authMode } : {}),
      permissions: params.permissions,
      updatedBy: clampStr(params.actorUid, 128),
      updatedAt: serverTimestamp(),
    };
    if (existing.exists()) {
      await updateDoc(memberRef, payload);
    } else {
      await setDoc(memberRef, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.warn('[syncWorkspaceMemberDoc]', err);
  }
}

export async function writeAuditLog(params: {
  user: Pick<UserAccount, 'uid' | 'displayName' | 'email' | 'role' | 'tenantId'>;
  actionType: string;
  module: string;
  targetId?: string;
  beforeSummary?: string;
  afterSummary?: string;
  description: string;
  status?: 'Sukses' | 'Gagal';
}): Promise<void> {
  const id = makeId('log');
  const tenantId = getEffectiveTenantId(params.user);
  const actor = safeActorFields(params.user);
  const payload = {
    activityId: makeDocNumber('ACT'),
    ...actor,
    actionType: clampStr(params.actionType, 64, 'Aktivitas'),
    module: clampStr(params.module, 64, 'system'),
    ...(params.targetId ? { targetId: clampStr(params.targetId, 128) } : {}),
    ...(params.beforeSummary ? { beforeSummary: clampStr(params.beforeSummary, 1000) } : {}),
    ...(params.afterSummary ? { afterSummary: clampStr(params.afterSummary, 1000) } : {}),
    description: clampStr(params.description, 500, 'Aktivitas sistem tercatat.'),
    status: params.status || 'Sukses',
    createdAt: serverTimestamp(),
  };
  try {
    await setDoc(tenantDoc(tenantId, 'auditLogs', id), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, tenantPath(tenantId, 'auditLogs', id));
  }
}

export async function getBootstrapConfig(): Promise<BootstrapConfig | null> {
  try {
    const snap = await getDoc(doc(db, 'systemConfig', 'bootstrap'));
    return snap.exists() ? (snap.data() as BootstrapConfig) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'systemConfig/bootstrap');
  }
}

export async function seedDefaultSystemData(
  uid: string,
  tenantId: string = DEFAULT_TENANT_ID,
  customFarmName?: string
): Promise<void> {
  const effTenant = getEffectiveTenantId(tenantId);
  const batch = writeBatch(db);
  let opCount = 0;

  // AppSettings
  const settingsRef = tenantDoc(effTenant, 'appSettings', 'default');
  const settingsSnap = await getDoc(settingsRef);
  if (!settingsSnap.exists()) {
    const baseSettings =
      effTenant === DEFAULT_TENANT_ID
        ? DEFAULT_APP_SETTINGS
        : {
            ...DEFAULT_APP_SETTINGS,
            farmName: (customFarmName || 'Mitra Farmo Hub').trim(),
            farmAddress: 'Lokasi Budidaya Jamur Tiram',
            farmWhatsapp: '',
            bankInfo: '',
            appLogoUrl: '',
          };
    batch.set(settingsRef, {
      ...baseSettings,
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
    opCount++;
  }

  // Roles
  const existingRoles = await getDocs(query(tenantCollection(effTenant, 'roles'), limit(2)));
  if (existingRoles.empty) {
    const roleNames: RoleName[] = ['Super Admin', 'Admin', 'Finance', 'Pengelola', 'Investor'];
    for (const r of roleNames) {
      const rId = `role_${r.toLowerCase().replace(/\s+/g, '_')}`;
      batch.set(tenantDoc(effTenant, 'roles', rId), {
        name: r,
        description: `Matriks hak akses default untuk role ${r}`,
        permissions: getDefaultPermissionsForRole(r),
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      });
      opCount++;
    }
  }

  // Accounts
  const existingAccs = await getDocs(query(tenantCollection(effTenant, 'accounts'), limit(5)));
  if (existingAccs.empty) {
    for (const acc of DEFAULT_ACCOUNTS) {
      batch.set(tenantDoc(effTenant, 'accounts', `acc_${acc.code}`), {
        ...acc,
        createdBy: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      opCount++;
    }
  }

  // Master Data & Production Cycles
  const existingMaster = await getDocs(query(tenantCollection(effTenant, 'masterData'), limit(5)));
  if (existingMaster.empty) {
    for (const item of DEFAULT_MASTER_DATA) {
      const id = `md_${item.code.toLowerCase()}`;
      if (item.group === 'Siklus Produksi') {
        batch.set(tenantDoc(effTenant, 'productionCycles', id), {
          ...item,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else if (item.group === 'Produk') {
        batch.set(tenantDoc(effTenant, 'products', id), {
          ...item,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(tenantDoc(effTenant, 'masterData', id), {
          ...item,
          createdBy: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      opCount++;
    }
  }

  if (opCount > 0) {
    await batch.commit();
  }

  await seedDefaultRoleChecklists(uid, effTenant);
}

const DEFAULT_ROLE_CHECKLIST_ITEMS: Omit<RoleChecklistItem, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>[] = [
  {
    role: 'Admin',
    title: 'Verifikasi catatan panen & penjualan harian',
    category: 'Operasional',
    description: 'Pastikan data panen, penjualan reguler, dan stok baglog harian sudah terinput lengkap.',
    moduleKey: 'sales',
    checked: false,
    required: true,
    sortOrder: 1,
  },
  {
    role: 'Admin',
    title: 'Cek tagihan jatuh tempo & kirim invoice pelanggan',
    category: 'Penagihan',
    description: 'Tinjau invoice berstatus Piutang/Sebagian dan kirim pengingat ke pelanggan.',
    moduleKey: 'invoices',
    checked: false,
    required: true,
    sortOrder: 2,
  },
  {
    role: 'Admin',
    title: 'Validasi absensi & jadwal pekerja kumbung',
    category: 'SDM',
    description: 'Periksa daftar hadir harian sebelum periode pembayaran upah.',
    moduleKey: 'payroll',
    checked: false,
    required: false,
    sortOrder: 3,
  },
  {
    role: 'Finance',
    title: 'Rekonsiliasi saldo kas, piutang, dan jurnal umum',
    category: 'Akuntansi',
    description: 'Cocokkan mutasi kas/transfer dengan jurnal double-entry sistem.',
    moduleKey: 'journal',
    checked: false,
    required: true,
    sortOrder: 1,
  },
  {
    role: 'Finance',
    title: 'Tinjau pengeluaran OPEX & penyusutan CAPEX siklus',
    category: 'Keuangan',
    description: 'Pastikan seluruh biaya operasional dan aset tetap memiliki skema alokasi benar.',
    moduleKey: 'opex',
    checked: false,
    required: true,
    sortOrder: 2,
  },
  {
    role: 'Finance',
    title: 'Verifikasi perhitungan profit sharing & zakat usaha',
    category: 'Profit Sharing',
    description: 'Periksa angka laba bersih dan pembagian investor sebelum finalisasi.',
    moduleKey: 'profitSharing',
    checked: false,
    required: false,
    sortOrder: 3,
  },
  {
    role: 'Pengelola',
    title: 'Catat monitoring suhu & kelembaban (07:00, 12:00, 15:00)',
    category: 'Kumbung',
    description: 'Input pembacaan suhu dan RH harian serta cek peringatan di luar ambang ideal.',
    moduleKey: 'climate',
    checked: false,
    required: true,
    sortOrder: 1,
  },
  {
    role: 'Pengelola',
    title: 'Input hasil panen segar & sortir kualitas baglog',
    category: 'Produksi',
    description: 'Laporkan jumlah kg panen, terjual, gratis, dan status batch baglog aktif.',
    moduleKey: 'production',
    checked: false,
    required: true,
    sortOrder: 2,
  },
  {
    role: 'Pengelola',
    title: 'Rekap kehadiran pekerja harian / panen per KG',
    category: 'Absensi',
    description: 'Pastikan jam/hari kerja dan bobot panen pekerja tercatat di akhir shift.',
    moduleKey: 'payroll',
    checked: false,
    required: false,
    sortOrder: 3,
  },
  {
    role: 'Investor',
    title: 'Tinjau ringkasan pendapatan & progres siklus berjalan',
    category: 'Portofolio',
    description: 'Pantau performa omzet Tiramo Farm dan progres panen pada periode aktif.',
    moduleKey: 'dashboard',
    checked: false,
    required: true,
    sortOrder: 1,
  },
  {
    role: 'Investor',
    title: 'Periksa laporan bagi hasil & proyeksi simulasi',
    category: 'Profit Sharing',
    description: 'Cek porsi modal, bobot biaya OPEX/CAPEX, serta estimasi ROI siklus.',
    moduleKey: 'profitSharing',
    checked: false,
    required: false,
    sortOrder: 2,
  },
];

export async function seedDefaultRoleChecklists(
  uid: string,
  tenantId: string = DEFAULT_TENANT_ID
): Promise<number> {
  const effTenant = getEffectiveTenantId(tenantId);
  const existingSnap = await getDocs(query(tenantCollection(effTenant, 'roleChecklists'), limit(1)));
  if (!existingSnap.empty) return 0;
  const batch = writeBatch(db);
  DEFAULT_ROLE_CHECKLIST_ITEMS.forEach((item, idx) => {
    const id = `chk_${item.role.toLowerCase()}_${idx + 1}`;
    batch.set(tenantDoc(effTenant, 'roleChecklists', id), {
      ...item,
      createdBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });
  await batch.commit();
  return DEFAULT_ROLE_CHECKLIST_ITEMS.length;
}

export async function claimFirstSuperAdmin(firebaseUser: User): Promise<UserAccount> {
  const email = (firebaseUser.email || '').toLowerCase();
  const displayName = firebaseUser.displayName || email.split('@')[0] || 'Super Admin';
  const permissions = createFullPermissions();
  const logId = makeId('log');

  try {
    await runTransaction(db, async (tx) => {
      const bootRef = doc(db, 'systemConfig', 'bootstrap');
      const bootSnap = await tx.get(bootRef);
      if (bootSnap.exists()) {
        throw new Error('Kepemilikan Super Admin sudah diklaim oleh pengguna lain.');
      }

      tx.set(bootRef, {
        superAdminUid: firebaseUser.uid,
        superAdminEmail: email,
        superAdminName: displayName,
        claimedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'users', firebaseUser.uid), {
        uid: firebaseUser.uid,
        email,
        displayName,
        photoURL: firebaseUser.photoURL || '',
        role: 'Super Admin',
        status: 'active',
        tenantId: DEFAULT_TENANT_ID,
        workspaceName: 'Tiramo Farm',
        restrictedToGrantedModules: false,
        permissions,
        lastLoginAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'auditLogs', logId), {
        activityId: makeDocNumber('ACT'),
        actorUid: firebaseUser.uid,
        actorName: displayName,
        actorEmail: email,
        actorRole: 'Super Admin',
        actionType: 'Klaim Super Admin',
        module: 'users',
        targetId: firebaseUser.uid,
        description: `Aktivasi awal sistem: ${email} mengklaim kepemilikan Super Admin pertama.`,
        status: 'Sukses',
        createdAt: serverTimestamp(),
      });
    });

    await seedDefaultSystemData(firebaseUser.uid, DEFAULT_TENANT_ID);

    const createdSnap = await getDoc(doc(db, 'users', firebaseUser.uid));
    return createdSnap.data() as UserAccount;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'systemConfig/bootstrap');
  }
}

async function assertUniqueIdentifiers(params: {
  normalizedPhone?: string;
  partnerCode?: string;
  excludeUid?: string;
  excludeInviteId?: string;
}): Promise<void> {
  if (params.normalizedPhone) {
    const phoneLookupId = await computeLoginLookupId('phone', params.normalizedPhone);
    if (phoneLookupId) {
      const snap = await getDoc(doc(db, 'loginLookups', phoneLookupId));
      if (snap.exists()) {
        const existing = snap.data() as Omit<LoginLookupRecord, 'id'>;
        const sameUid = Boolean(params.excludeUid && existing.targetUid === params.excludeUid);
        const sameInvite = Boolean(params.excludeInviteId && existing.inviteId === params.excludeInviteId);
        if (!sameUid && !sameInvite) {
          throw new Error('Nomor HP ini sudah terdaftar pada akun pengguna atau mitra lain.');
        }
      }
    }
  }
  if (params.partnerCode) {
    const codeLookupId = await computeLoginLookupId('partnerCode', params.partnerCode);
    if (codeLookupId) {
      const snap = await getDoc(doc(db, 'loginLookups', codeLookupId));
      if (snap.exists()) {
        const existing = snap.data() as Omit<LoginLookupRecord, 'id'>;
        const sameUid = Boolean(params.excludeUid && existing.targetUid === params.excludeUid);
        const sameInvite = Boolean(params.excludeInviteId && existing.inviteId === params.excludeInviteId);
        if (!sameUid && !sameInvite) {
          throw new Error(`Kode Mitra "${params.partnerCode}" sudah digunakan oleh akun lain.`);
        }
      }
    }
  }
}

async function syncLoginLookupRecords(params: {
  prevPhone?: string;
  nextPhone?: string;
  prevCode?: string;
  nextCode?: string;
  inviteId: string;
  targetUid?: string;
  tenantId: string;
  workspaceName: string;
  role: RoleName;
  status: 'active' | 'inactive' | 'claimed';
  email?: string;
  subscriptionStartDate?: string;
  subscriptionEndDate?: string;
  actorUid: string;
}): Promise<void> {
  const prevPhoneId = params.prevPhone ? await computeLoginLookupId('phone', params.prevPhone) : '';
  const nextPhoneId = params.nextPhone ? await computeLoginLookupId('phone', params.nextPhone) : '';
  const prevCodeId = params.prevCode ? await computeLoginLookupId('partnerCode', params.prevCode) : '';
  const nextCodeId = params.nextCode ? await computeLoginLookupId('partnerCode', params.nextCode) : '';

  if (prevPhoneId && prevPhoneId !== nextPhoneId) {
    try {
      await deleteDoc(doc(db, 'loginLookups', prevPhoneId));
    } catch {
      // ignore if lookup did not exist
    }
  }
  if (prevCodeId && prevCodeId !== nextCodeId) {
    try {
      await deleteDoc(doc(db, 'loginLookups', prevCodeId));
    } catch {
      // ignore if lookup did not exist
    }
  }

  const cleanEmail = (params.email || '').trim().toLowerCase();
  const isSyntheticEmail = isInternalPlaceholderEmail(cleanEmail);
  const subStart = normalizeSubscriptionDate(params.subscriptionStartDate);
  const subEnd = normalizeSubscriptionDate(params.subscriptionEndDate);

  const basePayload: Record<string, unknown> = {
    inviteId: params.inviteId || '',
    targetUid: params.targetUid || '',
    tenantId: getEffectiveTenantId(params.tenantId),
    workspaceName: clampStr(params.workspaceName, 160, 'Tiramo Farm'),
    role: params.role,
    status: params.status,
    emailRequired: Boolean(cleanEmail && cleanEmail.includes('@') && !isSyntheticEmail),
    emailHintMasked: isSyntheticEmail ? '' : maskEmailAddress(cleanEmail),
    subscriptionStartDate: subStart,
    subscriptionEndDate: subEnd,
    updatedBy: params.actorUid,
    updatedAt: serverTimestamp(),
  };

  const pairs: Array<{ id: string; type: LoginLookupType }> = [];
  if (nextPhoneId) pairs.push({ id: nextPhoneId, type: 'phone' });
  if (nextCodeId) pairs.push({ id: nextCodeId, type: 'partnerCode' });

  for (const pair of pairs) {
    const ref = doc(db, 'loginLookups', pair.id);
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, {
        ...basePayload,
        lookupType: pair.type,
      });
    } else {
      await setDoc(ref, {
        ...basePayload,
        lookupType: pair.type,
        createdAt: serverTimestamp(),
      });
    }
  }
}

async function deleteLoginLookupsForIdentity(params: {
  normalizedPhone?: string;
  partnerCode?: string;
}): Promise<void> {
  const ids = [
    params.normalizedPhone ? await computeLoginLookupId('phone', params.normalizedPhone) : '',
    params.partnerCode ? await computeLoginLookupId('partnerCode', params.partnerCode) : '',
  ].filter(Boolean);
  for (const id of ids) {
    try {
      await deleteDoc(doc(db, 'loginLookups', id));
    } catch {
      // ignore missing
    }
  }
}

export async function lookupLoginAccess(
  type: LoginLookupType,
  rawValue: string
): Promise<LoginLookupRecord | null> {
  if (type === 'phone') {
    if (!isValidPhoneNumber(rawValue)) {
      throw new Error('Format Nomor HP tidak valid. Masukkan minimal 9 digit angka (contoh: 081234567890).');
    }
  } else if (!isValidPartnerCode(rawValue)) {
    throw new Error('Format Kode Mitra tidak valid. Gunakan minimal 3 karakter huruf/angka (contoh: MTR-ABCD).');
  }
  const lookupId = await computeLoginLookupId(type, rawValue);
  if (!lookupId) return null;
  const snap = await getDoc(doc(db, 'loginLookups', lookupId));
  if (!snap.exists()) return null;
  return { id: snap.id, ...(snap.data() as Omit<LoginLookupRecord, 'id'>) };
}

export async function loginWithDirectIdentifier(
  type: LoginLookupType,
  rawValue: string
): Promise<UserAccount> {
  const lookup = await lookupLoginAccess(type, rawValue);
  if (!lookup) {
    throw new Error(
      type === 'phone'
        ? 'Nomor HP ini belum didaftarkan oleh Super Admin.'
        : 'Kode Mitra ini belum didaftarkan oleh Super Admin.'
    );
  }
  if (lookup.status === 'inactive') {
    throw new Error('Akses untuk Nomor HP / Kode Mitra ini sedang dinonaktifkan oleh Super Admin.');
  }
  const lookupSub = evaluateSubscriptionPeriod(lookup.subscriptionStartDate, lookup.subscriptionEndDate);
  if (!lookupSub.isAccessAllowed) {
    throw new Error(lookupSub.reason || 'Masa berlangganan akun ini sedang tidak aktif.');
  }
  if (!lookup.inviteId) {
    throw new Error('Data pendaftaran akun untuk identitas ini tidak ditemukan. Hubungi Super Admin.');
  }

  let firebaseUser = auth.currentUser;
  if (!firebaseUser) {
    try {
      const cred = await signInAnonymously(auth);
      firebaseUser = cred.user;
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (
        code === 'auth/admin-restricted-operation' ||
        code === 'auth/operation-not-allowed'
      ) {
        throw new Error(
          'DIRECT_ANON_DISABLED::Login langsung tanpa Google memerlukan pengaktifan provider "Anonymous" sekali saja di Firebase Console Authentication → Sign-in method.'
        );
      }
      throw err;
    }
  }

  const inviteSnap = await getDoc(doc(db, 'userInvites', lookup.inviteId));
  if (!inviteSnap.exists()) {
    throw new Error('Data undangan / pendaftaran tidak ditemukan atau telah dihapus Super Admin.');
  }
  const invite = { id: inviteSnap.id, ...(inviteSnap.data() as Omit<UserInvite, 'id'>) };
  if (invite.status === 'inactive') {
    throw new Error('Akun ini sedang dinonaktifkan oleh Super Admin.');
  }
  const inviteSub = evaluateSubscriptionPeriod(invite.subscriptionStartDate, invite.subscriptionEndDate);
  if (!inviteSub.isAccessAllowed) {
    throw new Error(inviteSub.reason || 'Masa berlangganan akun ini sedang tidak aktif.');
  }
  const effTenantId = getEffectiveTenantId(invite);
  const isolated = effTenantId !== DEFAULT_TENANT_ID;

  const cleanExistingEmail = (invite.email || '').trim().toLowerCase();
  const safeToken = (invite.partnerCode || invite.normalizedPhone || invite.id)
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
  const accountEmail = cleanExistingEmail || `${safeToken}@direct.farmohub.local`;
  const safeDisplayName = clampStr(invite.displayName || accountEmail, 150, accountEmail);

  let userRef = doc(db, 'users', firebaseUser.uid);
  let existingUserSnap = await getDoc(userRef);
  if (existingUserSnap.exists() && existingUserSnap.data()?.inviteId !== invite.id) {
    await signOut(auth).catch(() => undefined);
    const freshCred = await signInAnonymously(auth);
    firebaseUser = freshCred.user;
    userRef = doc(db, 'users', firebaseUser.uid);
    existingUserSnap = await getDoc(userRef);
  }

  const nextAccount: UserAccount = {
    uid: firebaseUser.uid,
    email: accountEmail,
    displayName: safeDisplayName,
    ...(invite.phoneNumber ? { phoneNumber: invite.phoneNumber } : {}),
    ...(invite.normalizedPhone ? { normalizedPhone: invite.normalizedPhone } : {}),
    ...(invite.partnerCode ? { partnerCode: invite.partnerCode } : {}),
    photoURL: '',
    role: invite.role,
    status: 'active',
    authMode: 'direct_lookup',
    claimedLookupId: lookup.id,
    tenantId: effTenantId,
    ...(invite.workspaceName ? { workspaceName: invite.workspaceName } : {}),
    ...(invite.subscriptionStartDate ? { subscriptionStartDate: invite.subscriptionStartDate } : {}),
    ...(invite.subscriptionEndDate ? { subscriptionEndDate: invite.subscriptionEndDate } : {}),
    restrictedToGrantedModules: Boolean(
      invite.restrictedToGrantedModules ?? (isolated && invite.role === 'Super Admin')
    ),
    inviteId: invite.id,
    permissions: normalizePermissions(invite.permissions, invite.role),
  };

  const batch = writeBatch(db);
  if (existingUserSnap.exists() && existingUserSnap.data()?.inviteId === invite.id) {
    batch.update(userRef, {
      displayName: safeDisplayName,
      authMode: 'direct_lookup',
      claimedLookupId: lookup.id,
      status: 'active',
      role: invite.role,
      ...(invite.workspaceName ? { workspaceName: clampStr(invite.workspaceName, 160) } : {}),
      ...(invite.phoneNumber ? { phoneNumber: invite.phoneNumber } : {}),
      ...(invite.normalizedPhone ? { normalizedPhone: invite.normalizedPhone } : {}),
      ...(invite.partnerCode ? { partnerCode: invite.partnerCode } : {}),
      subscriptionStartDate: invite.subscriptionStartDate || '',
      subscriptionEndDate: invite.subscriptionEndDate || '',
      permissions: nextAccount.permissions,
      lastLoginAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(userRef, {
      ...nextAccount,
      lastLoginAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  batch.update(doc(db, 'userInvites', invite.id), {
    ...(cleanExistingEmail ? {} : { email: accountEmail }),
    status: 'claimed',
    approvalStatus: 'approved',
    authMode: 'direct_lookup',
    claimedLookupId: lookup.id,
    updatedAt: serverTimestamp(),
  });

  const lookupIds = new Set<string>([lookup.id]);
  if (invite.normalizedPhone) {
    const pid = await computeLoginLookupId('phone', invite.normalizedPhone);
    if (pid) lookupIds.add(pid);
  }
  if (invite.partnerCode) {
    const cid = await computeLoginLookupId('partnerCode', invite.partnerCode);
    if (cid) lookupIds.add(cid);
  }
  for (const lid of lookupIds) {
    const lSnap = await getDoc(doc(db, 'loginLookups', lid));
    if (lSnap.exists()) {
      batch.update(doc(db, 'loginLookups', lid), {
        targetUid: firebaseUser.uid,
        status: 'claimed',
        updatedBy: firebaseUser.uid,
        updatedAt: serverTimestamp(),
      });
    }
  }

  batch.set(tenantDoc(effTenantId, 'auditLogs', makeId('log')), {
    activityId: makeDocNumber('ACT'),
    ...safeActorFields({
      uid: firebaseUser.uid,
      displayName: safeDisplayName,
      email: accountEmail,
      role: invite.role,
    }),
    actionType: 'Login Langsung Mitra',
    module: 'users',
    targetId: firebaseUser.uid,
    description: clampStr(
      `Masuk langsung via ${type === 'phone' ? 'Nomor HP' : 'Kode Mitra'} tanpa verifikasi Google (${invite.workspaceName || 'Tiramo Farm'}).`,
      500
    ),
    status: 'Sukses',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    if (isolated) {
      const wsRef = doc(db, 'workspaces', effTenantId);
      const wsSnapCheck = await getDoc(wsRef);
      if (wsSnapCheck.exists()) {
        const wsCheckData = wsSnapCheck.data() as WorkspaceRecord;
        if (wsCheckData.status !== 'active') {
          await signOut(auth).catch(() => undefined);
          throw new Error(
            `Workspace mitra "${wsCheckData.workspaceName || invite.workspaceName || effTenantId}" sedang dinonaktifkan oleh Super Admin.`
          );
        }
        const wsSub = evaluateSubscriptionPeriod(
          wsCheckData.subscriptionStartDate,
          wsCheckData.subscriptionEndDate
        );
        if (!wsSub.isAccessAllowed) {
          await signOut(auth).catch(() => undefined);
          throw new Error(wsSub.reason || 'Masa berlangganan workspace ini sedang tidak aktif.');
        }
      }
      await syncWorkspaceMemberDoc({
        tenantId: effTenantId,
        uid: firebaseUser.uid,
        email: accountEmail,
        displayName: safeDisplayName,
        phoneNumber: invite.phoneNumber,
        partnerCode: invite.partnerCode,
        role: invite.role,
        status: 'active',
        restrictedToGrantedModules: nextAccount.restrictedToGrantedModules,
        authMode: 'direct_lookup',
        permissions: nextAccount.permissions,
        actorUid: firebaseUser.uid,
      });
      if (invite.role === 'Super Admin') {
        const wsSnap = wsSnapCheck;
        const wsName = clampStr(invite.workspaceName || safeDisplayName, 160, 'Mitra Farmo Hub');
        if (wsSnap.exists()) {
          await updateDoc(wsRef, {
            workspaceName: wsName,
            ownerUid: firebaseUser.uid,
            ownerEmail: accountEmail,
            ...(invite.phoneNumber ? { ownerPhone: invite.phoneNumber } : {}),
            ...(invite.partnerCode ? { partnerCode: invite.partnerCode } : {}),
            status: 'active',
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(wsRef, {
            tenantId: effTenantId,
            workspaceName: wsName,
            ownerUid: firebaseUser.uid,
            ownerEmail: accountEmail,
            ...(invite.phoneNumber ? { ownerPhone: invite.phoneNumber } : {}),
            ...(invite.partnerCode ? { partnerCode: invite.partnerCode } : {}),
            createdByUid: invite.invitedByUid,
            status: 'active',
            ...(invite.subscriptionStartDate ? { subscriptionStartDate: invite.subscriptionStartDate } : {}),
            ...(invite.subscriptionEndDate ? { subscriptionEndDate: invite.subscriptionEndDate } : {}),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await syncWorkspaceProfileDoc({
          tenantId: effTenantId,
          workspaceName: wsName,
          ownerUid: firebaseUser.uid,
          ownerEmail: accountEmail,
          ownerPhone: invite.phoneNumber,
          partnerCode: invite.partnerCode,
          status: 'active',
          actorUid: firebaseUser.uid,
        });
        await seedDefaultSystemData(firebaseUser.uid, effTenantId, wsName);
      }
    }
    return nextAccount;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${firebaseUser.uid}`);
  }
}

export async function provisionEmailPasswordAuthUser(
  emailLower: string,
  password: string
): Promise<string> {
  const secAuth = getSecondaryAuth();
  try {
    const cred = await createUserWithEmailAndPassword(secAuth, emailLower, password);
    return cred.user.uid;
  } catch (err) {
    const parsed = parseFirebaseAuthError(err);
    if (parsed.code === 'auth/email-already-in-use') {
      try {
        const existingCred = await signInWithEmailAndPassword(secAuth, emailLower, password);
        return existingCred.user.uid;
      } catch {
        throw new Error(
          'Email atau username ini sudah terdaftar di Firebase Auth dengan password berbeda. Gunakan email/username lain atau minta pengguna reset password.'
        );
      }
    }
    throw new Error(parsed.message);
  } finally {
    await signOut(secAuth).catch(() => undefined);
  }
}

export async function signInWithEmailOrUsername(
  rawIdentifier: string,
  password: string
): Promise<User> {
  const resolved = resolveEmailOrUsernameInput(rawIdentifier);
  if (!resolved.isValid || !resolved.authEmail) {
    throw new Error(resolved.error || 'Format Email atau Username tidak valid.');
  }
  if (!password || password.length < 6) {
    throw new Error('Password wajib diisi (minimal 6 karakter).');
  }
  try {
    const cred = await signInWithEmailAndPassword(auth, resolved.authEmail, password);
    return cred.user;
  } catch (err) {
    const parsed = parseFirebaseAuthError(err);
    throw new Error(parsed.message);
  }
}

export async function sendResetPasswordForIdentifier(
  rawIdentifier: string
): Promise<{ sentTo: string }> {
  const resolved = resolveEmailOrUsernameInput(rawIdentifier);
  if (!resolved.isValid || !resolved.authEmail) {
    throw new Error(resolved.error || 'Masukkan alamat Email terdaftar terlebih dahulu.');
  }
  if (resolved.isSyntheticUsername || isInternalPlaceholderEmail(resolved.authEmail)) {
    throw new Error(
      'Akun login berbasis Username tidak memiliki email asli untuk reset mandiri. Silakan hubungi Super Admin untuk dibuatkan kredensial baru.'
    );
  }
  try {
    await sendPasswordResetEmail(auth, resolved.authEmail);
    return { sentTo: resolved.authEmail };
  } catch (err) {
    const parsed = parseFirebaseAuthError(err);
    throw new Error(parsed.message);
  }
}

export async function changeOwnPassword(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser || !currentUser.email) {
    throw new Error('Sesi pengguna tidak ditemukan. Silakan masuk ulang terlebih dahulu.');
  }
  const usesPassword = currentUser.providerData?.some((p) => p.providerId === 'password');
  if (!usesPassword) {
    throw new Error('Akun ini login menggunakan Google atau Kode Mitra tanpa password.');
  }
  if (!currentPassword) {
    throw new Error('Password saat ini wajib diisi untuk verifikasi.');
  }
  if (!newPassword || newPassword.length < 6) {
    throw new Error('Password baru minimal 6 karakter.');
  }
  if (currentPassword === newPassword) {
    throw new Error('Password baru harus berbeda dari password saat ini.');
  }
  try {
    const credential = EmailAuthProvider.credential(currentUser.email, currentPassword);
    await reauthenticateWithCredential(currentUser, credential);
    await updatePassword(currentUser, newPassword);
  } catch (err) {
    const parsed = parseFirebaseAuthError(err);
    if (
      parsed.code === 'auth/invalid-credential' ||
      parsed.code === 'auth/wrong-password'
    ) {
      throw new Error('Password saat ini tidak sesuai.');
    }
    throw new Error(parsed.message);
  }
}

export async function resolveInviteByLookupForSignedInUser(
  firebaseUser: User,
  type: LoginLookupType,
  rawValue: string
): Promise<UserInvite> {
  const lookup = await lookupLoginAccess(type, rawValue);
  if (!lookup) {
    throw new Error(
      type === 'phone'
        ? 'Nomor HP ini belum didaftarkan oleh Super Admin.'
        : 'Kode Mitra ini belum didaftarkan oleh Super Admin.'
    );
  }
  if (lookup.status === 'inactive') {
    throw new Error('Akses untuk akun ini sedang dinonaktifkan oleh Super Admin.');
  }
  const emailLower = (firebaseUser.email || '').toLowerCase();
  if (lookup.targetUid && lookup.targetUid !== firebaseUser.uid) {
    throw new Error(
      `Identitas ini sudah terhubung ke akun ${lookup.emailHintMasked || 'lain'}.`
    );
  }
  if (!lookup.inviteId) {
    throw new Error('Undangan aktif untuk identitas ini tidak ditemukan. Hubungi Super Admin.');
  }
  const inviteSnap = await getDoc(doc(db, 'userInvites', lookup.inviteId));
  if (!inviteSnap.exists()) {
    throw new Error('Data undangan tidak ditemukan atau sudah dicabut oleh Super Admin.');
  }
  const inviteData = inviteSnap.data() as Omit<UserInvite, 'id'>;
  if (inviteData.status !== 'active') {
    throw new Error('Undangan ini sudah diklaim atau dinonaktifkan.');
  }
  if (inviteData.email && inviteData.email.toLowerCase() !== emailLower) {
    throw new Error(
      `Identitas ini terdaftar khusus untuk email Google ${maskEmailAddress(inviteData.email)}. Anda login sebagai ${emailLower}.`
    );
  }
  return {
    id: inviteSnap.id,
    ...inviteData,
    ...(inviteData.email === '' ? { claimedLookupId: lookup.id } : {}),
  };
}

export async function resolveAuthenticatedUser(
  firebaseUser: User,
  pendingLookup?: LoginLookupRecord | null
): Promise<{
  state: 'needs_bootstrap' | 'active' | 'inactive' | 'uninvited' | 'pending_approval';
  userAccount?: UserAccount;
  pendingInvite?: UserInvite;
  bootstrap?: BootstrapConfig | null;
  lookupMismatchMessage?: string;
  inactiveReason?: string;
}> {
  const bootstrap = await getBootstrapConfig();
  if (!bootstrap) {
    return { state: 'needs_bootstrap', bootstrap: null };
  }

  try {
    const userRef = doc(db, 'users', firebaseUser.uid);
    const userSnap = await getDoc(userRef);

    if (userSnap.exists()) {
      const userData = userSnap.data() as UserAccount;
      if (userData.status !== 'active') {
        return {
          state: 'inactive',
          userAccount: userData,
          bootstrap,
          inactiveReason: 'Akun Anda berstatus nonaktif. Silakan hubungi Super Admin untuk mengaktifkan kembali akses.',
        };
      }
      const userSub = evaluateSubscriptionPeriod(
        userData.subscriptionStartDate,
        userData.subscriptionEndDate
      );
      if (!userSub.isAccessAllowed) {
        return {
          state: 'inactive',
          userAccount: userData,
          bootstrap,
          inactiveReason: userSub.reason,
        };
      }
      if (isIsolatedTenant(userData)) {
        const effTid = getEffectiveTenantId(userData);
        try {
          const wsSnap = await getDoc(doc(db, 'workspaces', effTid));
          if (wsSnap.exists()) {
            const wsData = wsSnap.data() as WorkspaceRecord;
            if (wsData.status !== 'active') {
              return {
                state: 'inactive',
                userAccount: userData,
                bootstrap,
                inactiveReason: `Workspace mitra "${wsData.workspaceName || userData.workspaceName || effTid}" sedang dinonaktifkan oleh Super Admin.`,
              };
            }
            const wsSub = evaluateSubscriptionPeriod(wsData.subscriptionStartDate, wsData.subscriptionEndDate);
            if (!wsSub.isAccessAllowed) {
              return {
                state: 'inactive',
                userAccount: userData,
                bootstrap,
                inactiveReason: wsSub.reason,
              };
            }
            if (
              (!userData.subscriptionStartDate && wsData.subscriptionStartDate) ||
              (!userData.subscriptionEndDate && wsData.subscriptionEndDate)
            ) {
              userData.subscriptionStartDate = wsData.subscriptionStartDate || userData.subscriptionStartDate;
              userData.subscriptionEndDate = wsData.subscriptionEndDate || userData.subscriptionEndDate;
            }
          }
        } catch {
          // continue if workspace doc read is unavailable
        }
      }
      // Preserve user-customized profile fields while updating lastLoginAt (non-blocking if offline)
      const preservedName = userData.displayName || firebaseUser.displayName || userData.email;
      const preservedPhoto =
        userData.photoURL !== undefined ? userData.photoURL : firebaseUser.photoURL || '';
      try {
        await updateDoc(userRef, {
          displayName: preservedName,
          photoURL: preservedPhoto,
          lastLoginAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        if (isIsolatedTenant(userData) && userData.role === 'Super Admin') {
          const effTid = getEffectiveTenantId(userData);
          const settingsCheck = await getDoc(tenantDoc(effTid, 'appSettings', 'default'));
          if (!settingsCheck.exists()) {
            await seedDefaultSystemData(firebaseUser.uid, effTid, userData.workspaceName);
          }
        }
        await writeAuditLog({
          user: userData,
          actionType: 'Login',
          module: 'users',
          targetId: firebaseUser.uid,
          description: `Pengguna ${userData.email} berhasil login ke sistem.`,
        });
      } catch (telemetryErr) {
        console.warn('[resolveAuthenticatedUser:nonCriticalTelemetry]', telemetryErr);
      }
      return { state: 'active', userAccount: userData, bootstrap };
    }

    if (firebaseUser.isAnonymous) {
      return { state: 'uninvited', bootstrap };
    }

    const isPasswordProvider =
      Boolean(firebaseUser.providerData?.some((p) => p.providerId === 'password')) &&
      !firebaseUser.emailVerified;

    // 1. Check invitation by verified Google email or Email/Password invite
    const emailLower = (firebaseUser.email || '').toLowerCase();
    const inviteKey = emailToKey(emailLower);
    let inviteSnap = null as Awaited<ReturnType<typeof getDoc>> | null;
    try {
      const candidate = await getDoc(doc(db, 'userInvites', inviteKey));
      if (candidate.exists()) {
        inviteSnap = candidate;
      }
    } catch {
      // password user reading non-email_password invite gets denied cleanly
    }

    if (!inviteSnap) {
      try {
        const q = isPasswordProvider
          ? query(
              collection(db, 'userInvites'),
              where('email', '==', emailLower),
              where('authMode', '==', 'email_password'),
              where('status', '==', 'active'),
              limit(1)
            )
          : query(
              collection(db, 'userInvites'),
              where('email', '==', emailLower),
              where('status', '==', 'active'),
              limit(1)
            );
        const qSnap = await getDocs(q);
        if (!qSnap.empty) {
          inviteSnap = qSnap.docs[0];
        }
      } catch {
        // ignore if no matching invite readable
      }
    }

    // 2. Fallback: Check verified Nomor HP / Kode Mitra lookup selected during login
    if ((!inviteSnap || !inviteSnap.exists()) && pendingLookup?.inviteId) {
      if (pendingLookup.status === 'claimed' && pendingLookup.targetUid && pendingLookup.targetUid !== firebaseUser.uid) {
        return {
          state: 'uninvited',
          bootstrap,
          lookupMismatchMessage: `Nomor HP / Kode Mitra yang Anda masukkan sudah terhubung ke akun ${pendingLookup.emailHintMasked || 'lain'}. Silakan keluar lalu login dengan akun tersebut.`,
        };
      }
      try {
        const lookupInviteSnap = await getDoc(doc(db, 'userInvites', pendingLookup.inviteId));
        if (lookupInviteSnap.exists()) {
          const lookupInvData = lookupInviteSnap.data() as Omit<UserInvite, 'id'>;
          if (lookupInvData.status === 'active') {
            if (isPasswordProvider && lookupInvData.authMode !== 'email_password') {
              return {
                state: 'uninvited',
                bootstrap,
                lookupMismatchMessage:
                  'Identitas ini bukan akun Email/Password. Silakan masuk dengan Google atau Nomor HP/Kode Mitra.',
              };
            }
            if (!lookupInvData.email || lookupInvData.email.toLowerCase() === emailLower) {
              return {
                state: 'pending_approval',
                pendingInvite: {
                  id: lookupInviteSnap.id,
                  ...lookupInvData,
                  ...(lookupInvData.email === '' ? { claimedLookupId: pendingLookup.id } : {}),
                },
                bootstrap,
              };
            }
            return {
              state: 'uninvited',
              bootstrap,
              lookupMismatchMessage: `Nomor HP / Kode Mitra tersebut terdaftar khusus untuk akun ${maskEmailAddress(lookupInvData.email)}. Anda saat ini login sebagai ${emailLower}.`,
            };
          }
        }
      } catch {
        // permission denied for non-matching invite
      }
    }

    if (!inviteSnap || !inviteSnap.exists()) {
      return { state: 'uninvited', bootstrap };
    }

    const invite = inviteSnap.data() as Omit<UserInvite, 'id'>;
    if (invite.status !== 'active') {
      return { state: 'uninvited', bootstrap };
    }
    const inviteSub = evaluateSubscriptionPeriod(invite.subscriptionStartDate, invite.subscriptionEndDate);
    if (!inviteSub.isAccessAllowed) {
      return {
        state: 'inactive',
        bootstrap,
        inactiveReason: inviteSub.reason,
      };
    }

    // Require explicit user approval confirmation on first login
    return {
      state: 'pending_approval',
      pendingInvite: { id: inviteSnap.id, ...invite },
      bootstrap,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${firebaseUser.uid}`);
  }
}

export async function confirmAndClaimInvite(
  firebaseUser: User,
  invite: UserInvite
): Promise<UserAccount> {
  const emailLower = (firebaseUser.email || '').toLowerCase();
  const userRef = doc(db, 'users', firebaseUser.uid);
  const batch = writeBatch(db);
  const safeDisplayName = clampStr(
    firebaseUser.displayName || invite.displayName || emailLower,
    150,
    emailLower
  );
  const effTenantId = getEffectiveTenantId(invite);
  const isolated = effTenantId !== DEFAULT_TENANT_ID;
  const isPasswordProvider = Boolean(
    firebaseUser.providerData?.some((p) => p.providerId === 'password') && !firebaseUser.emailVerified
  );
  const effectiveAuthMode: 'google' | 'email_password' = isPasswordProvider
    ? 'email_password'
    : 'google';

  const newAccount: UserAccount = {
    uid: firebaseUser.uid,
    email: emailLower,
    ...(invite.username ? { username: invite.username } : {}),
    displayName: safeDisplayName,
    ...(invite.phoneNumber ? { phoneNumber: invite.phoneNumber } : {}),
    ...(invite.normalizedPhone ? { normalizedPhone: invite.normalizedPhone } : {}),
    ...(invite.partnerCode ? { partnerCode: invite.partnerCode } : {}),
    photoURL: (firebaseUser.photoURL || '').slice(0, 64000),
    role: invite.role,
    status: 'active',
    authMode: effectiveAuthMode,
    tenantId: effTenantId,
    ...(invite.workspaceName ? { workspaceName: invite.workspaceName } : {}),
    ...(invite.subscriptionStartDate ? { subscriptionStartDate: invite.subscriptionStartDate } : {}),
    ...(invite.subscriptionEndDate ? { subscriptionEndDate: invite.subscriptionEndDate } : {}),
    restrictedToGrantedModules: Boolean(invite.restrictedToGrantedModules ?? (isolated && invite.role === 'Super Admin')),
    inviteId: invite.id,
    permissions: normalizePermissions(invite.permissions, invite.role),
  };

  batch.set(userRef, {
    ...newAccount,
    lastLoginAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  const inviteWasEmailLess = !invite.email;
  batch.update(doc(db, 'userInvites', invite.id), {
    ...(inviteWasEmailLess ? { email: emailLower, claimedLookupId: invite.claimedLookupId || '' } : {}),
    status: 'claimed',
    approvalStatus: 'approved',
    updatedAt: serverTimestamp(),
  });

  // Synchronize any registered loginLookups atomically inside the same batch
  const lookupIdsToUpdate = new Set<string>();
  if (invite.claimedLookupId) lookupIdsToUpdate.add(invite.claimedLookupId);
  if (invite.normalizedPhone) {
    const pid = await computeLoginLookupId('phone', invite.normalizedPhone);
    if (pid) lookupIdsToUpdate.add(pid);
  }
  if (invite.partnerCode) {
    const cid = await computeLoginLookupId('partnerCode', invite.partnerCode);
    if (cid) lookupIdsToUpdate.add(cid);
  }
  for (const lid of lookupIdsToUpdate) {
    const lSnap = await getDoc(doc(db, 'loginLookups', lid));
    if (lSnap.exists()) {
      batch.update(doc(db, 'loginLookups', lid), {
        targetUid: firebaseUser.uid,
        status: 'claimed',
        emailRequired: true,
        emailHintMasked: isInternalPlaceholderEmail(emailLower) ? '' : maskEmailAddress(emailLower),
        updatedBy: firebaseUser.uid,
        updatedAt: serverTimestamp(),
      });
    }
  }

  batch.set(tenantDoc(effTenantId, 'auditLogs', makeId('log')), {
    activityId: makeDocNumber('ACT'),
    ...safeActorFields({
      uid: firebaseUser.uid,
      displayName: newAccount.displayName,
      email: emailLower,
      role: newAccount.role,
    }),
    actionType: 'Konfirmasi & Aktivasi Undangan',
    module: 'users',
    targetId: firebaseUser.uid,
    description: clampStr(
      `Pengguna ${emailLower} menyetujui undangan${invite.partnerCode ? ` (Kode Mitra: ${invite.partnerCode})` : ''} dan mengaktifkan akun sebagai ${newAccount.role}${isolated ? ` (Workspace Mitra ${invite.workspaceName || effTenantId})` : ''}.`,
      500
    ),
    status: 'Sukses',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    if (isolated) {
      await syncWorkspaceMemberDoc({
        tenantId: effTenantId,
        uid: firebaseUser.uid,
        email: emailLower,
        username: invite.username,
        displayName: safeDisplayName,
        phoneNumber: invite.phoneNumber,
        partnerCode: invite.partnerCode,
        role: invite.role,
        status: 'active',
        restrictedToGrantedModules: newAccount.restrictedToGrantedModules,
        authMode: effectiveAuthMode,
        permissions: newAccount.permissions,
        actorUid: firebaseUser.uid,
      });
      if (invite.role === 'Super Admin') {
        const wsRef = doc(db, 'workspaces', effTenantId);
        const wsSnap = await getDoc(wsRef);
        const wsName = clampStr(invite.workspaceName || safeDisplayName, 160, 'Mitra Farmo Hub');
        if (wsSnap.exists()) {
          await updateDoc(wsRef, {
            workspaceName: wsName,
            ownerUid: firebaseUser.uid,
            ownerEmail: emailLower,
            ...(invite.phoneNumber ? { ownerPhone: invite.phoneNumber } : {}),
            ...(invite.partnerCode ? { partnerCode: invite.partnerCode } : {}),
            status: 'active',
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(wsRef, {
            tenantId: effTenantId,
            workspaceName: wsName,
            ownerUid: firebaseUser.uid,
            ownerEmail: emailLower,
            ...(invite.phoneNumber ? { ownerPhone: invite.phoneNumber } : {}),
            ...(invite.partnerCode ? { partnerCode: invite.partnerCode } : {}),
            createdByUid: invite.invitedByUid,
            status: 'active',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await syncWorkspaceProfileDoc({
          tenantId: effTenantId,
          workspaceName: wsName,
          ownerUid: firebaseUser.uid,
          ownerEmail: emailLower,
          ownerPhone: invite.phoneNumber,
          partnerCode: invite.partnerCode,
          status: 'active',
          actorUid: firebaseUser.uid,
        });
        await seedDefaultSystemData(firebaseUser.uid, effTenantId, wsName);
      }
    }
    return newAccount;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${firebaseUser.uid}`);
  }
}

export async function createCentralTransaction(
  payload: Omit<
    TransactionRecord,
    'id' | 'trxNumber' | 'debitAccountCode' | 'creditAccountCode' | 'validationStatus' | 'createdBy' | 'createdAt' | 'updatedAt'
  > & {
    debitAccountCode?: string;
    creditAccountCode?: string;
    opexAllocationScheme?: 'Merata' | 'Bobot Baglog' | 'Khusus';
    capexUsefulLifeMonths?: number;
    capexAllocationScheme?: 'CAPEX Umum' | 'CAPEX Rak';
  },
  user: UserAccount,
  accounts: AccountRecord[]
): Promise<string> {
  const trxId = makeId('trx');
  const trxNumber = makeDocNumber('TRX', payload.date);
  const total = toIDR(payload.total);
  const mapped = mapTransactionAccounts(
    {
      ...payload,
      total,
      debitAccountCode: payload.debitAccountCode || '1101',
      creditAccountCode: payload.creditAccountCode || '3200',
    },
    accounts
  );

  const safeCategory = (payload.category || 'Umum').trim().slice(0, 78) || 'Umum';
  const safeTrxType = (payload.trxType || 'Penjualan').trim().slice(0, 60) || 'Penjualan';
  const safePayStatus = (payload.paymentStatus || 'Lunas').trim().slice(0, 38) || 'Lunas';
  const safePayMethod = (payload.paymentMethod || 'Tunai').trim().slice(0, 38) || 'Tunai';
  const safeCycleId = (payload.cycleId || 'SIKLUS_1').trim().slice(0, 62) || 'SIKLUS_1';
  const safeDesc = (payload.description || `${safeTrxType} - ${safeCategory}`).trim().slice(0, 490) || `${safeTrxType} - ${safeCategory}`;

  const validationStatus =
    payload.counterparty && safeCycleId && (total > 0 || payload.saleType === 'Gratis')
      ? 'Valid'
      : 'Perlu Dilengkapi';

  const batch = writeBatch(db);
  const trxRef = tenantDoc(user, 'transactions', trxId);
  batch.set(trxRef, {
    trxNumber,
    date: payload.date,
    trxType: safeTrxType,
    category: safeCategory,
    ownerName: (payload.ownerName || 'Tiramo Farm').slice(0, 118),
    counterparty: (payload.counterparty || '').slice(0, 158),
    buyerType: (payload.buyerType || '').slice(0, 62),
    saleType: (payload.saleType || 'Reguler').slice(0, 62),
    description: safeDesc,
    item: (payload.item || '').slice(0, 158),
    quantity: Number(payload.quantity) || 0,
    unit: (payload.unit || 'KG').slice(0, 30),
    unitPrice: toIDR(payload.unitPrice),
    total,
    paidAmount: toIDR(payload.paidAmount ?? (safePayStatus === 'Lunas' ? total : 0)),
    paymentStatus: safePayStatus,
    paymentMethod: safePayMethod,
    notes: (payload.notes || '').slice(0, 490),
    cycleId: safeCycleId,
    debitAccountCode: (mapped.debitAccountCode || '1101').slice(0, 30),
    creditAccountCode: (mapped.creditAccountCode || '3200').slice(0, 30),
    validationStatus,
    approved: user.role === 'Super Admin',
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  // Auto Double-Entry Journal
  if (!mapped.skipJournal && mapped.lines.length > 0) {
    const sumD = mapped.lines.reduce((s, l) => s + l.debit, 0);
    const sumC = mapped.lines.reduce((s, l) => s + l.credit, 0);
    if (sumD !== sumC) {
      throw new Error(`Jurnal tidak seimbang: Debit (${sumD}) != Kredit (${sumC})`);
    }
    const jeId = makeId('je');
    const jeNumber = makeDocNumber('JRN', payload.date);
    batch.set(tenantDoc(user, 'journalEntries', jeId), {
      journalNumber: jeNumber,
      date: payload.date,
      transactionId: trxId,
      trxNumber,
      description: clampStr(safeDesc, 500, `${safeTrxType} - ${safeCategory}`),
      totalDebit: sumD,
      totalCredit: sumC,
      isCorrection: false,
      cycleId: safeCycleId,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
    });
    for (const line of mapped.lines) {
      batch.set(tenantDoc(user, 'journalLines', makeId('jl')), {
        journalEntryId: jeId,
        journalNumber: jeNumber,
        date: payload.date,
        transactionId: trxId,
        trxNumber,
        accountCode: clampStr(line.accountCode, 32, '1101'),
        accountName: clampStr(line.accountName, 160, 'Akun'),
        description: clampStr(line.description, 500, safeDesc),
        debit: toIDR(line.debit),
        credit: toIDR(line.credit),
        cycleId: safeCycleId,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
    }
  }

  // Linked domain records
  if (payload.trxType === 'Penjualan') {
    const isFree = payload.saleType === 'Gratis' || payload.paymentStatus === 'Gratis';
    const isConsignment = Boolean(payload.ownerName && payload.ownerName !== 'Tiramo Farm');
    const isTiramoRevenue = !isFree && !isConsignment;
    batch.set(tenantDoc(user, 'sales', `sale_${trxId}`), {
      transactionId: trxId,
      trxNumber,
      date: payload.date,
      buyerType: clampStr(payload.buyerType, 64, 'Umum'),
      productOwner: clampStr(payload.ownerName, 120, 'Tiramo Farm'),
      customerName: clampStr(payload.counterparty, 160, 'Pelanggan Umum'),
      productName: clampStr(payload.item, 160, 'Jamur Tiram Putih Segar'),
      volumeKg: Number(payload.quantity) || 0,
      pricePerKg: toIDR(payload.unitPrice),
      total: isFree ? 0 : total,
      paidAmount: isFree ? 0 : toIDR(payload.paidAmount ?? (safePayStatus === 'Lunas' ? total : 0)),
      paymentStatus: isFree ? 'Gratis' : safePayStatus,
      paymentMethod: safePayMethod,
      isTiramoRevenue,
      isConsignment,
      isFree,
      cycleId: safeCycleId,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else if (payload.trxType === 'Pengeluaran OPEX') {
    const defaultScheme =
      safeCategory.toLowerCase().includes('baglog') ? 'Bobot Baglog' : 'Merata';
    batch.set(tenantDoc(user, 'opex', `opex_${trxId}`), {
      transactionId: trxId,
      date: payload.date,
      category: safeCategory,
      item: clampStr(payload.item || payload.description || safeCategory, 160, safeCategory),
      description: clampStr(payload.description, 500, ''),
      quantity: Number(payload.quantity) || 1,
      unit: clampStr(payload.unit, 32, 'Unit'),
      unitPrice: toIDR(payload.unitPrice || total),
      total,
      ownerBearer: clampStr(payload.ownerName, 120, 'Tiramo Farm'),
      allocationScheme: payload.opexAllocationScheme || defaultScheme,
      cycleId: safeCycleId,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else if (payload.trxType === 'Pengeluaran CAPEX') {
    const life = Math.max(1, Math.round(payload.capexUsefulLifeMonths || 36));
    const monthlyDep = Math.round(total / life);
    const capexId = `capex_${trxId}`;
    const scheme =
      payload.capexAllocationScheme ||
      (safeCategory.toLowerCase().includes('rak') ? 'CAPEX Rak' : 'CAPEX Umum');
    const safeAssetName = clampStr(payload.item || payload.description || safeCategory, 160, safeCategory);
    batch.set(tenantDoc(user, 'capex', capexId), {
      transactionId: trxId,
      date: payload.date,
      category: safeCategory,
      assetName: safeAssetName,
      quantity: Number(payload.quantity) || 1,
      unit: clampStr(payload.unit, 32, 'Unit'),
      unitPrice: toIDR(payload.unitPrice || total),
      total,
      usefulLifeMonths: life,
      monthlyDepreciation: monthlyDep,
      allocationScheme: scheme,
      cycleId: safeCycleId,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(tenantDoc(user, 'assets', `asset_${trxId}`), {
      capexId,
      assetName: safeAssetName,
      category: safeCategory,
      acquisitionDate: payload.date,
      acquisitionCost: total,
      usefulLifeMonths: life,
      monthlyDepreciation: monthlyDep,
      active: true,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(tenantDoc(user, 'auditLogs', makeId('log')), {
    activityId: makeDocNumber('ACT'),
    ...safeActorFields(user),
    actionType: 'Tambah Transaksi',
    module: 'transactions',
    targetId: trxId,
    afterSummary: clampStr(`${trxNumber} · ${safeTrxType} · ${total}`, 1000),
    description: clampStr(
      `Mencatat transaksi ${trxNumber} (${safeTrxType} - ${safeCategory}) senilai Rp ${total.toLocaleString('id-ID')}.`,
      500
    ),
    status: 'Sukses',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return trxId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, tenantPath(user, 'transactions', trxId));
  }
}

class ChunkedBatchWriter {
  private ops: ((b: ReturnType<typeof writeBatch>) => void)[] = [];

  set(ref: DocumentReference, data: Record<string, unknown>) {
    this.ops.push((b) => b.set(ref, data));
  }

  update(ref: DocumentReference, data: Record<string, unknown>) {
    this.ops.push((b) => b.update(ref, data));
  }

  delete(ref: DocumentReference) {
    this.ops.push((b) => b.delete(ref));
  }

  async commit(): Promise<void> {
    for (let i = 0; i < this.ops.length; i += 400) {
      const batch = writeBatch(db);
      this.ops.slice(i, i + 400).forEach((fn) => fn(batch));
      await batch.commit();
    }
  }
}

async function queueJournalRebuildForTransaction(params: {
  writer: ChunkedBatchWriter;
  trxId: string;
  trxNumber: string;
  date: string;
  description: string;
  cycleId: string;
  mapped: ReturnType<typeof mapTransactionAccounts>;
  user: UserAccount;
}): Promise<void> {
  const { writer, trxId, trxNumber, date, description, cycleId, mapped, user } = params;
  const [jeSnap, jlSnap] = await Promise.all([
    getDocs(query(tenantCollection(user, 'journalEntries'), where('transactionId', '==', trxId))),
    getDocs(query(tenantCollection(user, 'journalLines'), where('transactionId', '==', trxId))),
  ]);

  let preservedJeNumber = '';
  jeSnap.forEach((d) => {
    const data = d.data() as { journalNumber?: string; isCorrection?: boolean };
    if (!data.isCorrection && !preservedJeNumber && data.journalNumber) {
      preservedJeNumber = data.journalNumber;
    }
    writer.delete(d.ref);
  });
  jlSnap.forEach((d) => writer.delete(d.ref));

  if (!mapped.skipJournal && mapped.lines.length > 0) {
    const sumD = mapped.lines.reduce((s, l) => s + l.debit, 0);
    const sumC = mapped.lines.reduce((s, l) => s + l.credit, 0);
    if (sumD !== sumC) {
      throw new Error(`Jurnal tidak seimbang: Debit (${sumD}) != Kredit (${sumC})`);
    }
    const jeId = makeId('je');
    const jeNumber = clampStr(preservedJeNumber || makeDocNumber('JRN', date), 64, 'JRN');
    const safeDesc = clampStr(description, 500, `Jurnal ${trxNumber}`);
    const safeCycle = clampStr(cycleId, 64, 'SIKLUS_1');
    writer.set(tenantDoc(user, 'journalEntries', jeId), {
      journalNumber: jeNumber,
      date,
      transactionId: trxId,
      trxNumber: clampStr(trxNumber, 64, trxId),
      description: safeDesc,
      totalDebit: sumD,
      totalCredit: sumC,
      isCorrection: false,
      cycleId: safeCycle,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
    });
    for (const line of mapped.lines) {
      writer.set(tenantDoc(user, 'journalLines', makeId('jl')), {
        journalEntryId: jeId,
        journalNumber: jeNumber,
        date,
        transactionId: trxId,
        trxNumber: clampStr(trxNumber, 64, trxId),
        accountCode: clampStr(line.accountCode, 32, '1101'),
        accountName: clampStr(line.accountName, 160, 'Akun'),
        description: clampStr(line.description, 500, safeDesc),
        debit: toIDR(line.debit),
        credit: toIDR(line.credit),
        cycleId: safeCycle,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
    }
  }
}

async function findInvoicesByTransactionId(trxId: string, user: UserAccount): Promise<InvoiceRecord[]> {
  if (!trxId) return [];
  const [byArrSnap, bySingleSnap] = await Promise.all([
    getDocs(query(tenantCollection(user, 'invoices'), where('transactionIds', 'array-contains', trxId))),
    getDocs(query(tenantCollection(user, 'invoices'), where('transactionId', '==', trxId))),
  ]);
  const map = new Map<string, InvoiceRecord>();
  byArrSnap.forEach((d) => map.set(d.id, { id: d.id, ...(d.data() as Omit<InvoiceRecord, 'id'>) }));
  bySingleSnap.forEach((d) => map.set(d.id, { id: d.id, ...(d.data() as Omit<InvoiceRecord, 'id'>) }));
  return Array.from(map.values());
}

async function queueLinkedInvoicesSyncForTransaction(params: {
  writer: ChunkedBatchWriter;
  trxId: string;
  mode: 'updated' | 'deleted';
  updatedTrx?: TransactionRecord;
  user: UserAccount;
}): Promise<number> {
  const { writer, trxId, mode, updatedTrx, user } = params;
  const linkedInvoices = await findInvoicesByTransactionId(trxId, user);
  if (linkedInvoices.length === 0) return 0;

  let syncedCount = 0;
  for (const inv of linkedInvoices) {
    const rawIds = Array.from(
      new Set([...(inv.transactionIds || []), ...(inv.transactionId ? [inv.transactionId] : [])].filter(Boolean))
    );
    const nextIds = mode === 'deleted' ? rawIds.filter((id) => id !== trxId) : rawIds;

    if (nextIds.length === 0) {
      writer.update(tenantDoc(user, 'invoices', inv.id), {
        transactionId: '',
        transactionIds: [],
        updatedAt: serverTimestamp(),
      });
      syncedCount++;
      continue;
    }

    const otherIds = nextIds.filter((id) => id !== trxId);
    const otherSnaps = await Promise.all(otherIds.map((id) => getDoc(tenantDoc(user, 'transactions', id))));
    const linkedTrxs: TransactionRecord[] = [];
    for (const snap of otherSnaps) {
      if (snap.exists()) {
        linkedTrxs.push({ id: snap.id, ...(snap.data() as Omit<TransactionRecord, 'id'>) });
      }
    }
    if (mode === 'updated' && updatedTrx) {
      linkedTrxs.push(updatedTrx);
    }

    if (linkedTrxs.length === 0) {
      writer.update(tenantDoc(user, 'invoices', inv.id), {
        transactionId: nextIds[0] || '',
        transactionIds: nextIds,
        updatedAt: serverTimestamp(),
      });
      syncedCount++;
      continue;
    }

    const nextStatus = computeInvoiceStatusFromTransactions(linkedTrxs);
    let nextItems: InvoiceItem[] = inv.items;
    let nextTotal = toIDR(inv.total);

    if (mode === 'updated' && updatedTrx) {
      if (nextIds.length === 1 && inv.items.length === 1) {
        const qty = Number(updatedTrx.quantity) || 1;
        const unitPrice = toIDR(updatedTrx.unitPrice || updatedTrx.total / qty);
        nextItems = [
          {
            date: updatedTrx.date,
            ...(updatedTrx.trxNumber ? { trxNumber: updatedTrx.trxNumber } : {}),
            product: updatedTrx.item || inv.items[0].product || 'Jamur Tiram Putih Segar',
            quantity: qty,
            unit: updatedTrx.unit || inv.items[0].unit || 'KG',
            unitPrice,
            subtotal: toIDR(updatedTrx.total),
          },
        ];
        nextTotal = toIDR(updatedTrx.total);
      } else if (
        updatedTrx.trxNumber &&
        inv.items.some((it) => it.trxNumber && it.trxNumber === updatedTrx.trxNumber)
      ) {
        const matchCount = inv.items.filter((it) => it.trxNumber === updatedTrx.trxNumber).length;
        if (matchCount === 1) {
          const qty = Number(updatedTrx.quantity) || 1;
          const unitPrice = toIDR(updatedTrx.unitPrice || updatedTrx.total / qty);
          nextItems = inv.items.map((it) =>
            it.trxNumber === updatedTrx.trxNumber
              ? {
                  ...it,
                  date: updatedTrx.date,
                  product: updatedTrx.item || it.product,
                  quantity: qty,
                  unit: updatedTrx.unit || it.unit,
                  unitPrice,
                  subtotal: toIDR(updatedTrx.total),
                }
              : it
          );
          nextTotal = nextItems.reduce((s, it) => s + toIDR(it.subtotal), 0);
        }
      }
    }

    const rawPaidSum = linkedTrxs.reduce((s, t) => {
      if (t.saleType === 'Gratis' || t.paymentStatus === 'Gratis') return s;
      return s + (t.paymentStatus === 'Lunas' ? toIDR(t.total) : Math.max(0, toIDR(t.paidAmount)));
    }, 0);
    const nextPaidAmount =
      nextStatus === 'Lunas'
        ? nextTotal
        : nextStatus === 'Piutang'
        ? 0
        : Math.min(nextTotal, rawPaidSum);

    const nonFreeMethods = Array.from(
      new Set(
        linkedTrxs
          .filter((t) => t.saleType !== 'Gratis' && t.paymentMethod)
          .map((t) => t.paymentMethod)
      )
    );
    const nextMethod =
      nonFreeMethods.length === 1
        ? nonFreeMethods[0]
        : (mode === 'updated' && updatedTrx?.paymentMethod) || inv.paymentMethod || 'Transfer Bank';

    writer.update(tenantDoc(user, 'invoices', inv.id), {
      transactionId: nextIds[0] || '',
      transactionIds: nextIds,
      items: nextItems,
      total: nextTotal,
      paidAmount: nextPaidAmount,
      status: nextStatus,
      paymentMethod: nextMethod,
      updatedAt: serverTimestamp(),
    });
    syncedCount++;
  }
  return syncedCount;
}

export async function deleteCentralTransaction(
  trx: TransactionRecord,
  user: UserAccount
): Promise<void> {
  const writer = new ChunkedBatchWriter();
  writer.delete(tenantDoc(user, 'transactions', trx.id));

  // Clean linked sub-records if exist
  const [jeSnap, jlSnap, saleSnap, opexSnap, capexSnap, assetSnap] = await Promise.all([
    getDocs(query(tenantCollection(user, 'journalEntries'), where('transactionId', '==', trx.id))),
    getDocs(query(tenantCollection(user, 'journalLines'), where('transactionId', '==', trx.id))),
    getDocs(query(tenantCollection(user, 'sales'), where('transactionId', '==', trx.id))),
    getDocs(query(tenantCollection(user, 'opex'), where('transactionId', '==', trx.id))),
    getDocs(query(tenantCollection(user, 'capex'), where('transactionId', '==', trx.id))),
    getDoc(tenantDoc(user, 'assets', `asset_${trx.id}`)),
  ]);

  jeSnap.forEach((d) => writer.delete(d.ref));
  jlSnap.forEach((d) => writer.delete(d.ref));
  saleSnap.forEach((d) => writer.delete(d.ref));
  opexSnap.forEach((d) => writer.delete(d.ref));
  capexSnap.forEach((d) => writer.delete(d.ref));
  if (assetSnap.exists()) writer.delete(assetSnap.ref);

  let syncedInvoices = 0;
  try {
    syncedInvoices = await queueLinkedInvoicesSyncForTransaction({
      writer,
      trxId: trx.id,
      mode: 'deleted',
      user,
    });
  } catch (err) {
    console.warn('[deleteCentralTransaction:invoiceSync]', err);
  }

  writer.set(tenantDoc(user, 'auditLogs', makeId('log')), {
    activityId: makeDocNumber('ACT'),
    ...safeActorFields(user),
    actionType: 'Hapus Transaksi',
    module: 'transactions',
    targetId: trx.id,
    beforeSummary: clampStr(`${trx.trxNumber} · ${trx.trxType} · ${trx.total}`, 1000),
    description: clampStr(
      `Menghapus transaksi ${trx.trxNumber} beserta jurnal, sub-catatan${syncedInvoices > 0 ? `, dan memperbarui ${syncedInvoices} invoice terkait` : ''}.`,
      500
    ),
    status: 'Sukses',
    createdAt: serverTimestamp(),
  });

  try {
    await writer.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, tenantPath(user, 'transactions', trx.id));
  }
}

export async function updateCentralTransaction(
  existingTrx: TransactionRecord,
  payload: {
    date: string;
    trxType: string;
    category: string;
    ownerName?: string;
    counterparty?: string;
    buyerType?: string;
    saleType?: string;
    description?: string;
    item?: string;
    quantity?: number;
    unit?: string;
    unitPrice?: number;
    total: number;
    paidAmount?: number;
    paymentStatus: string;
    paymentMethod: string;
    notes?: string;
    cycleId: string;
    opexAllocationScheme?: 'Merata' | 'Bobot Baglog' | 'Khusus';
    capexUsefulLifeMonths?: number;
    capexAllocationScheme?: 'CAPEX Umum' | 'CAPEX Rak';
  },
  user: UserAccount,
  accounts: AccountRecord[]
): Promise<{ syncedInvoices: number }> {
  const isFreeSale =
    payload.trxType === 'Penjualan' &&
    (payload.saleType === 'Gratis' || payload.paymentStatus === 'Gratis');
  const total = isFreeSale ? 0 : toIDR(payload.total);
  const effectivePaymentStatus = isFreeSale ? 'Gratis' : payload.paymentStatus;
  const effectivePaidAmount = isFreeSale
    ? 0
    : effectivePaymentStatus === 'Lunas'
    ? total
    : effectivePaymentStatus === 'Piutang' || effectivePaymentStatus === 'Utang'
    ? 0
    : Math.min(total, Math.max(0, toIDR(payload.paidAmount)));

  const mapped = mapTransactionAccounts(
    {
      ...payload,
      paymentStatus: effectivePaymentStatus,
      paidAmount: effectivePaidAmount,
      total,
      debitAccountCode: existingTrx.debitAccountCode || '1101',
      creditAccountCode: existingTrx.creditAccountCode || '3200',
    },
    accounts
  );
  const validationStatus =
    payload.counterparty && payload.cycleId && (total > 0 || payload.saleType === 'Gratis')
      ? 'Valid'
      : 'Perlu Dilengkapi';

  const safeCategory = (payload.category || 'Umum').trim().slice(0, 78) || 'Umum';
  const safeTrxType = (payload.trxType || 'Penjualan').trim().slice(0, 60) || 'Penjualan';
  const safePayStatus = (effectivePaymentStatus || 'Lunas').trim().slice(0, 38) || 'Lunas';
  const safePayMethod = (payload.paymentMethod || 'Tunai').trim().slice(0, 38) || 'Tunai';
  const safeCycleId = (payload.cycleId || 'SIKLUS_1').trim().slice(0, 62) || 'SIKLUS_1';
  const descriptionText = (payload.description || `${safeTrxType} - ${safeCategory}`).trim().slice(0, 490) || `${safeTrxType} - ${safeCategory}`;

  const writer = new ChunkedBatchWriter();
  const updatedTrxFields = {
    date: payload.date,
    trxType: safeTrxType,
    category: safeCategory,
    ownerName: (payload.ownerName || 'Tiramo Farm').slice(0, 118),
    counterparty: (payload.counterparty || '').slice(0, 158),
    buyerType: (payload.buyerType || '').slice(0, 62),
    saleType: (payload.saleType || 'Reguler').slice(0, 62),
    description: descriptionText,
    item: (payload.item || '').slice(0, 158),
    quantity: Number(payload.quantity) || 0,
    unit: (payload.unit || 'KG').slice(0, 30),
    unitPrice: toIDR(payload.unitPrice),
    total,
    paidAmount: effectivePaidAmount,
    paymentStatus: safePayStatus,
    paymentMethod: safePayMethod,
    notes: (payload.notes || '').slice(0, 490),
    cycleId: safeCycleId,
    debitAccountCode: (mapped.debitAccountCode || '1101').slice(0, 30),
    creditAccountCode: (mapped.creditAccountCode || '3200').slice(0, 30),
    validationStatus,
  };

  writer.update(tenantDoc(user, 'transactions', existingTrx.id), {
    ...updatedTrxFields,
    updatedAt: serverTimestamp(),
  });

  // Clean obsolete sub-domain records if transaction type changed
  if (existingTrx.trxType !== payload.trxType) {
    if (existingTrx.trxType === 'Penjualan') {
      const oldSale = await getDoc(tenantDoc(user, 'sales', `sale_${existingTrx.id}`));
      if (oldSale.exists()) writer.delete(oldSale.ref);
    } else if (existingTrx.trxType === 'Pengeluaran OPEX') {
      const oldOpex = await getDoc(tenantDoc(user, 'opex', `opex_${existingTrx.id}`));
      if (oldOpex.exists()) writer.delete(oldOpex.ref);
    } else if (existingTrx.trxType === 'Pengeluaran CAPEX') {
      const [oldCapex, oldAsset] = await Promise.all([
        getDoc(tenantDoc(user, 'capex', `capex_${existingTrx.id}`)),
        getDoc(tenantDoc(user, 'assets', `asset_${existingTrx.id}`)),
      ]);
      if (oldCapex.exists()) writer.delete(oldCapex.ref);
      if (oldAsset.exists()) writer.delete(oldAsset.ref);
    }
  }

  if (payload.trxType === 'Penjualan') {
    const saleRef = tenantDoc(user, 'sales', `sale_${existingTrx.id}`);
    const saleSnap = await getDoc(saleRef);
    const isConsignment = Boolean(payload.ownerName && payload.ownerName !== 'Tiramo Farm');
    const isTiramoRevenue = !isFreeSale && !isConsignment;
    const saleFields = {
      date: payload.date,
      buyerType: clampStr(payload.buyerType, 64, 'Umum'),
      productOwner: clampStr(payload.ownerName, 120, 'Tiramo Farm'),
      customerName: clampStr(payload.counterparty, 160, 'Pelanggan Umum'),
      productName: clampStr(payload.item, 160, 'Jamur Tiram Putih Segar'),
      volumeKg: Number(payload.quantity) || 0,
      pricePerKg: toIDR(payload.unitPrice),
      total,
      paidAmount: effectivePaidAmount,
      paymentStatus: safePayStatus,
      paymentMethod: safePayMethod,
      isTiramoRevenue,
      isConsignment,
      isFree: isFreeSale,
      cycleId: safeCycleId,
      updatedAt: serverTimestamp(),
    };
    if (saleSnap.exists()) {
      writer.update(saleRef, saleFields);
    } else {
      writer.set(saleRef, {
        ...saleFields,
        transactionId: existingTrx.id,
        trxNumber: clampStr(existingTrx.trxNumber, 64, existingTrx.id),
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
    }
  } else if (payload.trxType === 'Pengeluaran OPEX') {
    const opexRef = tenantDoc(user, 'opex', `opex_${existingTrx.id}`);
    const opexSnap = await getDoc(opexRef);
    const defaultScheme =
      safeCategory.toLowerCase().includes('baglog') ? 'Bobot Baglog' : 'Merata';
    const opexFields = {
      date: payload.date,
      category: safeCategory,
      item: clampStr(payload.item || payload.description || safeCategory, 160, safeCategory),
      description: clampStr(payload.description, 500, ''),
      quantity: Number(payload.quantity) || 1,
      unit: clampStr(payload.unit, 32, 'Unit'),
      unitPrice: toIDR(payload.unitPrice || total),
      total,
      ownerBearer: clampStr(payload.ownerName, 120, 'Tiramo Farm'),
      allocationScheme: payload.opexAllocationScheme || defaultScheme,
      cycleId: safeCycleId,
      updatedAt: serverTimestamp(),
    };
    if (opexSnap.exists()) {
      writer.update(opexRef, opexFields);
    } else {
      writer.set(opexRef, {
        ...opexFields,
        transactionId: existingTrx.id,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
    }
  } else if (payload.trxType === 'Pengeluaran CAPEX') {
    const capexId = `capex_${existingTrx.id}`;
    const capexRef = tenantDoc(user, 'capex', capexId);
    const assetRef = tenantDoc(user, 'assets', `asset_${existingTrx.id}`);
    const [capexSnap, assetSnap] = await Promise.all([getDoc(capexRef), getDoc(assetRef)]);
    const life = Math.max(1, Math.round(payload.capexUsefulLifeMonths || 36));
    const monthlyDep = Math.round(total / life);
    const scheme =
      payload.capexAllocationScheme ||
      (safeCategory.toLowerCase().includes('rak') ? 'CAPEX Rak' : 'CAPEX Umum');
    const safeAssetName = clampStr(payload.item || payload.description || safeCategory, 160, safeCategory);
    const capexFields = {
      date: payload.date,
      category: safeCategory,
      assetName: safeAssetName,
      quantity: Number(payload.quantity) || 1,
      unit: clampStr(payload.unit, 32, 'Unit'),
      unitPrice: toIDR(payload.unitPrice || total),
      total,
      usefulLifeMonths: life,
      monthlyDepreciation: monthlyDep,
      allocationScheme: scheme,
      cycleId: safeCycleId,
      updatedAt: serverTimestamp(),
    };
    if (capexSnap.exists()) {
      writer.update(capexRef, capexFields);
    } else {
      writer.set(capexRef, {
        ...capexFields,
        transactionId: existingTrx.id,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
    }
    const assetFields = {
      assetName: safeAssetName,
      category: safeCategory,
      acquisitionDate: payload.date,
      acquisitionCost: total,
      usefulLifeMonths: life,
      monthlyDepreciation: monthlyDep,
      active: true,
      updatedAt: serverTimestamp(),
    };
    if (assetSnap.exists()) {
      writer.update(assetRef, assetFields);
    } else {
      writer.set(assetRef, {
        ...assetFields,
        capexId,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
      });
    }
  }

  // Rebuild double-entry journal lines so General Journal, Trial Balance & Dashboard stay 100% synced
  await queueJournalRebuildForTransaction({
    writer,
    trxId: existingTrx.id,
    trxNumber: existingTrx.trxNumber,
    date: payload.date,
    description: descriptionText,
    cycleId: safeCycleId,
    mapped,
    user,
  });

  // Auto-sync any linked Invoices
  let syncedInvoices = 0;
  try {
    syncedInvoices = await queueLinkedInvoicesSyncForTransaction({
      writer,
      trxId: existingTrx.id,
      mode: 'updated',
      updatedTrx: {
        ...existingTrx,
        ...updatedTrxFields,
      },
      user,
    });
  } catch (err) {
    console.warn('[updateCentralTransaction:invoiceSync]', err);
  }

  writer.set(tenantDoc(user, 'auditLogs', makeId('log')), {
    activityId: makeDocNumber('ACT'),
    ...safeActorFields(user),
    actionType: 'Edit Transaksi',
    module: 'transactions',
    targetId: existingTrx.id,
    beforeSummary: clampStr(`${existingTrx.trxNumber} · ${existingTrx.paymentStatus} · Rp ${existingTrx.total.toLocaleString('id-ID')}`, 1000),
    afterSummary: clampStr(`${existingTrx.trxNumber} · ${safePayStatus} · Rp ${total.toLocaleString('id-ID')}`, 1000),
    description: clampStr(
      `Memperbarui transaksi ${existingTrx.trxNumber} (${safeTrxType} - ${safePayStatus}) beserta jurnal, penjualan${syncedInvoices > 0 ? `, dan ${syncedInvoices} invoice terkait` : ''}.`,
      500
    ),
    status: 'Sukses',
    createdAt: serverTimestamp(),
  });

  try {
    await writer.commit();
    return { syncedInvoices };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, tenantPath(user, 'transactions', existingTrx.id));
  }
}

export async function syncLinkedTransactionsFromInvoice(params: {
  linkedTransactionIds: string[];
  nextStatus: 'Lunas' | 'Piutang' | 'Sebagian';
  nextPaymentMethod: string;
  partialPaidAmount?: number;
  user: UserAccount;
  accounts: AccountRecord[];
  writer?: ChunkedBatchWriter;
}): Promise<number> {
  const {
    linkedTransactionIds,
    nextStatus,
    nextPaymentMethod,
    partialPaidAmount,
    user,
    accounts,
  } = params;
  const uniqueIds = Array.from(new Set(linkedTransactionIds.filter(Boolean)));
  if (uniqueIds.length === 0) return 0;

  const trxSnaps = await Promise.all(uniqueIds.map((id) => getDoc(tenantDoc(user, 'transactions', id))));
  const existingTrxs: TransactionRecord[] = [];
  for (const snap of trxSnaps) {
    if (snap.exists()) {
      existingTrxs.push({ id: snap.id, ...(snap.data() as Omit<TransactionRecord, 'id'>) });
    }
  }
  if (existingTrxs.length === 0) return 0;

  const writer = params.writer || new ChunkedBatchWriter();
  const distribution = distributeInvoiceStatusToTransactions({
    trxs: existingTrxs,
    targetStatus: nextStatus,
    partialPaidAmount,
  });

  for (const trx of existingTrxs) {
    const dist = distribution.get(trx.id);
    if (!dist) continue;

    const mapped = mapTransactionAccounts(
      {
        ...trx,
        paymentStatus: dist.paymentStatus,
        paidAmount: dist.paidAmount,
        paymentMethod: nextPaymentMethod,
      },
      accounts
    );

    writer.update(tenantDoc(user, 'transactions', trx.id), {
      paymentStatus: dist.paymentStatus,
      paidAmount: dist.paidAmount,
      paymentMethod: nextPaymentMethod,
      debitAccountCode: mapped.debitAccountCode,
      creditAccountCode: mapped.creditAccountCode,
      updatedAt: serverTimestamp(),
    });

    if (trx.trxType === 'Penjualan') {
      const saleSnap = await getDoc(tenantDoc(user, 'sales', `sale_${trx.id}`));
      if (saleSnap.exists()) {
        const isFree = trx.saleType === 'Gratis' || dist.paymentStatus === 'Gratis';
        writer.update(saleSnap.ref, {
          paymentStatus: isFree ? 'Gratis' : dist.paymentStatus,
          paidAmount: isFree ? 0 : dist.paidAmount,
          paymentMethod: nextPaymentMethod,
          updatedAt: serverTimestamp(),
        });
      }
    }

    await queueJournalRebuildForTransaction({
      writer,
      trxId: trx.id,
      trxNumber: trx.trxNumber,
      date: trx.date,
      description: trx.description || `${trx.trxType} - ${trx.category}`,
      cycleId: trx.cycleId || 'SIKLUS_1',
      mapped,
      user,
    });
  }

  if (!params.writer) {
    await writer.commit();
  }
  return existingTrxs.length;
}

export async function updateInvoiceStatusWithSync(params: {
  invoice: InvoiceRecord;
  nextStatus: 'Lunas' | 'Piutang' | 'Sebagian';
  nextPaymentMethod: string;
  partialPaidAmount?: number;
  user: UserAccount;
  accounts: AccountRecord[];
}): Promise<{ syncedTransactions: number }> {
  const { invoice, nextStatus, nextPaymentMethod, partialPaidAmount, user, accounts } = params;
  const invTotal = toIDR(invoice.total);
  const nextPaidAmount =
    nextStatus === 'Lunas'
      ? invTotal
      : nextStatus === 'Piutang'
      ? 0
      : Math.max(0, Math.min(invTotal, toIDR(partialPaidAmount)));

  const linkedIds = Array.from(
    new Set([...(invoice.transactionIds || []), ...(invoice.transactionId ? [invoice.transactionId] : [])].filter(Boolean))
  );

  const writer = new ChunkedBatchWriter();
  writer.update(tenantDoc(user, 'invoices', invoice.id), {
    status: nextStatus,
    paymentMethod: nextPaymentMethod,
    paidAmount: nextPaidAmount,
    updatedAt: serverTimestamp(),
  });

  const syncedTransactions = await syncLinkedTransactionsFromInvoice({
    linkedTransactionIds: linkedIds,
    nextStatus,
    nextPaymentMethod,
    partialPaidAmount: nextPaidAmount,
    user,
    accounts,
    writer,
  });

  writer.set(tenantDoc(user, 'auditLogs', makeId('log')), {
    activityId: makeDocNumber('ACT'),
    ...safeActorFields(user),
    actionType: 'Ubah Status Invoice',
    module: 'invoices',
    targetId: invoice.id,
    beforeSummary: clampStr(`${invoice.invoiceNumber} · ${invoice.status}`, 1000),
    afterSummary: clampStr(`${invoice.invoiceNumber} · ${nextStatus} (${nextPaymentMethod})`, 1000),
    description: clampStr(
      `Mengubah status invoice ${invoice.invoiceNumber} dari ${invoice.status} menjadi ${nextStatus} (${nextPaymentMethod})${syncedTransactions > 0 ? ` dan menyinkronkan ${syncedTransactions} transaksi, penjualan, serta jurnal` : ''}.`,
      500
    ),
    status: 'Sukses',
    createdAt: serverTimestamp(),
  });

  try {
    await writer.commit();
    return { syncedTransactions };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, tenantPath(user, 'invoices', invoice.id));
  }
}

export async function createJournalCorrection(params: {
  originalJournalId: string;
  originalTrxId: string;
  originalTrxNumber: string;
  date: string;
  description: string;
  lines: { accountCode: string; accountName: string; debit: number; credit: number }[];
  user: UserAccount;
}): Promise<void> {
  const sumD = params.lines.reduce((s, l) => s + toIDR(l.debit), 0);
  const sumC = params.lines.reduce((s, l) => s + toIDR(l.credit), 0);
  if (sumD !== sumC || sumD <= 0) {
    throw new Error('Jurnal koreksi harus seimbang (Total Debit = Total Kredit > 0).');
  }

  const batch = writeBatch(db);
  const jeId = makeId('jec');
  const jeNumber = makeDocNumber('JKR', params.date);
  batch.set(tenantDoc(params.user, 'journalEntries', jeId), {
    journalNumber: jeNumber,
    date: params.date,
    transactionId: params.originalTrxId,
    trxNumber: params.originalTrxNumber,
    description: `[KOREKSI] ${params.description}`,
    totalDebit: sumD,
    totalCredit: sumC,
    isCorrection: true,
    correctsJournalId: params.originalJournalId,
    createdBy: params.user.uid,
    createdAt: serverTimestamp(),
  });

  for (const l of params.lines) {
    batch.set(tenantDoc(params.user, 'journalLines', makeId('jlc')), {
      journalEntryId: jeId,
      journalNumber: jeNumber,
      date: params.date,
      transactionId: params.originalTrxId,
      trxNumber: params.originalTrxNumber,
      accountCode: l.accountCode,
      accountName: l.accountName,
      description: `[KOREKSI] ${params.description}`,
      debit: toIDR(l.debit),
      credit: toIDR(l.credit),
      createdBy: params.user.uid,
      createdAt: serverTimestamp(),
    });
  }

  batch.set(tenantDoc(params.user, 'auditLogs', makeId('log')), {
    activityId: makeDocNumber('ACT'),
    ...safeActorFields(params.user),
    actionType: 'Koreksi Jurnal',
    module: 'journal',
    targetId: jeId,
    description: clampStr(
      `Menerbitkan jurnal koreksi ${jeNumber} untuk jurnal ${params.originalJournalId}: ${params.description}`,
      500
    ),
    status: 'Sukses',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, tenantPath(params.user, 'journalEntries', jeId));
  }
}

export async function recordWagePaymentWithTransaction(
  params: {
    date: string;
    workerId: string;
    workerName: string;
    amount: number;
    periodMonth: string;
    paymentMethod: string;
    cycleId: string;
    notes: string;
  },
  user: UserAccount,
  accounts: AccountRecord[]
): Promise<void> {
  const amount = toIDR(params.amount);
  const trxId = await createCentralTransaction(
    {
      date: params.date,
      trxType: 'Pengeluaran OPEX',
      category: 'Upah Pekerja',
      ownerName: 'Tiramo Farm',
      counterparty: params.workerName,
      description: `Pembayaran upah ${params.workerName} periode ${params.periodMonth}`,
      item: `Upah ${params.workerName}`,
      quantity: 1,
      unit: 'Periode',
      unitPrice: amount,
      total: amount,
      paidAmount: amount,
      paymentStatus: 'Lunas',
      paymentMethod: params.paymentMethod,
      notes: params.notes,
      cycleId: params.cycleId,
    },
    user,
    accounts
  );

  const payrollId = makeId('pay');
  try {
    await setDoc(tenantDoc(user, 'payroll', payrollId), {
      date: params.date,
      workerId: params.workerId,
      workerName: params.workerName,
      amount,
      periodMonth: params.periodMonth,
      paymentMethod: params.paymentMethod,
      transactionId: trxId,
      notes: params.notes,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, tenantPath(user, 'payroll', payrollId));
  }
}

export async function deletePayrollWithTransaction(
  payment: PayrollPayment,
  user: UserAccount
): Promise<void> {
  try {
    await deleteDoc(tenantDoc(user, 'payroll', payment.id));
    if (payment.transactionId) {
      const trxSnap = await getDoc(tenantDoc(user, 'transactions', payment.transactionId));
      if (trxSnap.exists()) {
        await deleteCentralTransaction(
          { id: trxSnap.id, ...(trxSnap.data() as Omit<TransactionRecord, 'id'>) },
          user
        );
      }
    }
    await writeAuditLog({
      user,
      actionType: 'Hapus Pembayaran Upah',
      module: 'payroll',
      targetId: payment.id,
      beforeSummary: `${payment.workerName} · Rp ${payment.amount.toLocaleString('id-ID')}`,
      description: `Menghapus pembayaran upah ${payment.workerName} beserta transaksi OPEX terkait.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, tenantPath(user, 'payroll', payment.id));
  }
}

export async function finalizeProfitSharingSnapshot(
  snapshot: Omit<ProfitSharingSnapshot, 'id' | 'finalizedAt' | 'createdAt' | 'updatedBy' | 'updatedAt'>,
  user: UserAccount
): Promise<string> {
  const id = makeId('pss');
  const batch = writeBatch(db);
  const cleanPayload = Object.fromEntries(
    Object.entries(snapshot).filter(([, v]) => v !== undefined)
  );
  batch.set(tenantDoc(user, 'profitSharingSnapshots', id), {
    ...cleanPayload,
    finalizedBy: user.uid,
    finalizedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
  });
  const periodInfo =
    snapshot.startDate && snapshot.cutoffDate
      ? ` (${snapshot.startDate} s/d ${snapshot.cutoffDate})`
      : '';
  batch.set(tenantDoc(user, 'auditLogs', makeId('log')), {
    activityId: makeDocNumber('ACT'),
    ...safeActorFields(user),
    actionType: 'Pengesahan Profit Sharing',
    module: 'profitSharing',
    targetId: id,
    afterSummary: clampStr(`${snapshot.cycleName}${periodInfo} · Laba Setelah Zakat Rp ${snapshot.profitAfterZakat.toLocaleString('id-ID')}`, 1000),
    description: clampStr(`Mengesahkan snapshot pembagian keuntungan periode ${snapshot.cycleName}${periodInfo}.`, 500),
    status: 'Sukses',
    createdAt: serverTimestamp(),
  });
  try {
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, tenantPath(user, 'profitSharingSnapshots', id));
  }
}

export async function updateProfitSharingSnapshot(
  snapshotId: string,
  nextData: Omit<ProfitSharingSnapshot, 'id' | 'finalizedAt' | 'finalizedBy' | 'createdAt' | 'updatedBy' | 'updatedAt' | 'agreedNetProfit'> & {
    agreedNetProfit?: number | null;
  },
  prevSnapshot: ProfitSharingSnapshot,
  user: UserAccount
): Promise<void> {
  const investorSharePct = Number(nextData.investorSharePct ?? nextData.anjarSharePct ?? 0);
  const managementSharePct = Number(nextData.managementSharePct ?? nextData.mulkanSharePct ?? 0);
  const investorShare = Math.round(Number(nextData.investorShare ?? nextData.anjarShare ?? 0));
  const managementShare = Math.round(Number(nextData.managementShare ?? nextData.mulkanShare ?? 0));

  const rawPayload: Record<string, unknown> = {
    cycleId: nextData.cycleId,
    cycleName: nextData.cycleName,
    startDate: nextData.startDate || '',
    cutoffDate: nextData.cutoffDate || '',
    cycleMonths: Math.max(1, Number(nextData.cycleMonths || 3)),
    includeOpex: nextData.includeOpex !== false,
    includeCapex: nextData.includeCapex !== false,
    includeZakat: nextData.includeZakat !== false,
    investorSharePct,
    managementSharePct,
    anjarSharePct: investorSharePct,
    mulkanSharePct: managementSharePct,
    revenueTiramo: toIDR(nextData.revenueTiramo),
    opexCycle: toIDR(nextData.opexCycle),
    capexCycle: toIDR(nextData.capexCycle),
    totalCost: toIDR(nextData.totalCost),
    netProfit: Math.round(Number(nextData.netProfit) || 0),
    zakatRate: Number(nextData.zakatRate) || 0,
    zakatAmount: Math.round(Number(nextData.zakatAmount) || 0),
    profitAfterZakat: Math.round(Number(nextData.profitAfterZakat) || 0),
    investorShare,
    managementShare,
    anjarShare: investorShare,
    mulkanShare: managementShare,
    investorDistributions: nextData.investorDistributions || [],
    notes: nextData.notes || '',
    updatedBy: user.uid,
    updatedAt: serverTimestamp(),
  };

  if (nextData.agreedNetProfit !== undefined && nextData.agreedNetProfit !== null) {
    rawPayload.agreedNetProfit = Math.round(Number(nextData.agreedNetProfit) || 0);
  } else if (prevSnapshot.agreedNetProfit !== undefined) {
    rawPayload.agreedNetProfit = deleteField();
  }

  try {
    await updateDoc(tenantDoc(user, 'profitSharingSnapshots', snapshotId), rawPayload);
    const prevFlags = [
      prevSnapshot.includeOpex !== false ? 'OPEX' : null,
      prevSnapshot.includeCapex !== false ? 'CAPEX' : null,
      prevSnapshot.includeZakat !== false ? 'Zakat' : null,
    ]
      .filter(Boolean)
      .join('+');
    const nextFlags = [
      nextData.includeOpex !== false ? 'OPEX' : null,
      nextData.includeCapex !== false ? 'CAPEX' : null,
      nextData.includeZakat !== false ? 'Zakat' : null,
    ]
      .filter(Boolean)
      .join('+');
    await writeAuditLog({
      user,
      actionType: 'Edit Riwayat Profit Sharing',
      module: 'profitSharing',
      targetId: snapshotId,
      beforeSummary: `${prevSnapshot.cycleName} · Laba Akhir Rp ${toIDR(prevSnapshot.profitAfterZakat).toLocaleString('id-ID')} (${prevFlags || 'Tanpa Potongan'})`,
      afterSummary: `${nextData.cycleName} · Laba Akhir Rp ${toIDR(nextData.profitAfterZakat).toLocaleString('id-ID')} (${nextFlags || 'Tanpa Potongan'})`,
      description: `Memperbarui riwayat pengesahan profit sharing ${nextData.cycleName}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, tenantPath(user, 'profitSharingSnapshots', snapshotId));
  }
}

export async function inviteOrUpdateUser(
  params: {
    email?: string;
    username?: string;
    password?: string;
    authMode?: 'google' | 'email_password';
    displayName: string;
    phoneNumber?: string;
    partnerCode?: string;
    role: RoleName;
    permissions: PermissionMatrix;
    workspaceName?: string;
    workspaceMode?: 'same' | 'isolated';
    subscriptionStartDate?: string;
    subscriptionEndDate?: string;
  },
  actor: UserAccount
): Promise<{
  mode: 'updated_existing_user' | 'invited' | 'created_email_password';
  inviteId: string;
  tenantId: string;
  normalizedPhone: string;
  partnerCode: string;
  email: string;
  username: string;
}> {
  const rawIdentityInput = (params.email || params.username || '').trim();
  const resolvedIdentity = rawIdentityInput
    ? resolveEmailOrUsernameInput(rawIdentityInput)
    : null;
  if (resolvedIdentity && !resolvedIdentity.isValid) {
    throw new Error(resolvedIdentity.error || 'Format Email atau Username tidak valid.');
  }

  const emailLower = resolvedIdentity?.authEmail || '';
  const cleanUsername = resolvedIdentity?.username || '';
  const rawPassword = params.password || '';
  if (rawPassword && rawPassword.length < 6) {
    throw new Error('Password login minimal 6 karakter.');
  }
  if (rawPassword && rawPassword.length > 128) {
    throw new Error('Password maksimal 128 karakter.');
  }
  if (rawPassword && !emailLower) {
    throw new Error('Email atau Username wajib diisi jika Anda menetapkan Password login.');
  }
  if (resolvedIdentity?.isSyntheticUsername && !rawPassword) {
    throw new Error('Akun login berbasis Username (tanpa Email) wajib diberi Password minimal 6 karakter.');
  }

  const subStart = normalizeSubscriptionDate(params.subscriptionStartDate);
  const subEnd = normalizeSubscriptionDate(params.subscriptionEndDate);
  if (subStart && subEnd && subEnd < subStart) {
    throw new Error('Tanggal Berakhir Berlangganan tidak boleh lebih awal dari Tanggal Mulai Berlangganan.');
  }

  const cleanName = params.displayName.trim();
  const rawPhone = (params.phoneNumber || '').trim();
  const normalizedPhone = normalizePhoneNumber(rawPhone);
  const displayPhone = normalizedPhone ? formatPhoneDisplay(normalizedPhone) : '';
  const cleanCode = normalizePartnerCode(params.partnerCode);

  if (!cleanName) {
    throw new Error('Nama Pengguna wajib diisi.');
  }
  if (rawPhone && !isValidPhoneNumber(normalizedPhone)) {
    throw new Error('Format Nomor HP tidak valid. Masukkan minimal 9 digit angka (contoh: 081234567890).');
  }
  if ((params.partnerCode || '').trim() && !isValidPartnerCode(cleanCode)) {
    throw new Error('Format Kode Mitra tidak valid. Gunakan minimal 3 karakter huruf/angka (contoh: MTR-ABCD).');
  }
  if (!emailLower && !normalizedPhone && !cleanCode) {
    throw new Error('Isi minimal salah satu identitas masuk: Email / Username, Nomor HP, atau Kode Mitra.');
  }

  const actorTenant = getEffectiveTenantId(actor);
  const isPartnerSuperAdmin = params.role === 'Super Admin' || params.workspaceMode === 'isolated';

  if (actor.role !== 'Super Admin') {
    if (actor.role !== 'Pengelola' || actorTenant !== DEFAULT_TENANT_ID || !isPartnerSuperAdmin) {
      throw new Error('Role Anda hanya diizinkan menambahkan Akun Super Admin Mitra.');
    }
  }
  if (isPartnerSuperAdmin && actorTenant !== DEFAULT_TENANT_ID) {
    throw new Error('Workspace mitra hanya dapat mengundang peran tim internal di dalam workspace sendiri.');
  }

  const effectiveAuthMode: 'google' | 'email_password' =
    rawPassword || resolvedIdentity?.isSyntheticUsername || params.authMode === 'email_password'
      ? 'email_password'
      : 'google';

  const normalizedPerms = normalizePermissions(params.permissions, params.role);
  const inviteId = emailLower ? emailToKey(emailLower) : generateSecureInviteId();
  const ref = doc(db, 'userInvites', inviteId);
  const cleanWorkspaceName = isPartnerSuperAdmin
    ? clampStr(params.workspaceName || cleanName, 160, cleanName)
    : clampStr(actor.workspaceName || 'Tiramo Farm', 160, 'Tiramo Farm');

  try {
    if (emailLower) {
      const existingUsersSnap = await getDocs(
        actorTenant !== DEFAULT_TENANT_ID
          ? query(
              collection(db, 'users'),
              where('tenantId', '==', actorTenant),
              where('email', '==', emailLower),
              limit(1)
            )
          : query(collection(db, 'users'), where('email', '==', emailLower), limit(1))
      );

      if (!existingUsersSnap.empty) {
        const existingDoc = existingUsersSnap.docs[0];
        const existingUser = existingDoc.data() as UserAccount;
        const existingTenant = getEffectiveTenantId(existingUser);
        if (
          existingUser.role === 'Super Admin' ||
          isPartnerSuperAdmin ||
          existingTenant !== actorTenant ||
          actor.role !== 'Super Admin'
        ) {
          throw new Error(
            'Email / username ini sudah terdaftar sebagai Super Admin atau di workspace lain. Gunakan identitas login yang berbeda.'
          );
        }

        await assertUniqueIdentifiers({
          normalizedPhone: normalizedPhone || undefined,
          partnerCode: cleanCode || undefined,
          excludeUid: existingDoc.id,
          excludeInviteId: existingUser.inviteId || inviteId,
        });

        await updateDoc(doc(db, 'users', existingDoc.id), {
          displayName: cleanName,
          ...(cleanUsername ? { username: cleanUsername } : {}),
          phoneNumber: displayPhone,
          normalizedPhone,
          partnerCode: cleanCode,
          role: params.role,
          status: 'active',
          tenantId: actorTenant,
          permissions: normalizedPerms,
          updatedAt: serverTimestamp(),
        });
        if (actorTenant !== DEFAULT_TENANT_ID) {
          await syncWorkspaceMemberDoc({
            tenantId: actorTenant,
            uid: existingDoc.id,
            email: emailLower,
            username: cleanUsername || existingUser.username,
            displayName: cleanName,
            phoneNumber: displayPhone,
            partnerCode: cleanCode,
            role: params.role,
            status: 'active',
            restrictedToGrantedModules: existingUser.restrictedToGrantedModules,
            authMode: existingUser.authMode,
            permissions: normalizedPerms,
            actorUid: actor.uid,
          });
        }
        const invSnap = await getDoc(ref);
        if (invSnap.exists()) {
          await updateDoc(ref, {
            displayName: cleanName,
            ...(cleanUsername ? { username: cleanUsername } : {}),
            phoneNumber: displayPhone,
            normalizedPhone,
            partnerCode: cleanCode,
            role: params.role,
            status: 'claimed',
            approvalStatus: 'approved',
            tenantId: actorTenant,
            invitedByTenantId: actorTenant,
            permissions: normalizedPerms,
            updatedAt: serverTimestamp(),
          });
        }
        await syncLoginLookupRecords({
          prevPhone: existingUser.normalizedPhone,
          nextPhone: normalizedPhone,
          prevCode: existingUser.partnerCode,
          nextCode: cleanCode,
          inviteId: existingUser.inviteId || inviteId,
          targetUid: existingDoc.id,
          tenantId: actorTenant,
          workspaceName: cleanWorkspaceName,
          role: params.role,
          status: 'claimed',
          email: emailLower,
          actorUid: actor.uid,
        });
        await writeAuditLog({
          user: actor,
          actionType: 'Sinkronkan Pengguna',
          module: 'users',
          targetId: existingDoc.id,
          afterSummary: `${emailLower} (${params.role} · Aktif${cleanCode ? ` · ${cleanCode}` : ''})`,
          description: `Memperbarui dan mengaktifkan kembali akun pengguna ${emailLower} sebagai ${params.role}.`,
        });
        return {
          mode: 'updated_existing_user',
          inviteId,
          tenantId: actorTenant,
          normalizedPhone,
          partnerCode: cleanCode,
          email: emailLower,
          username: cleanUsername || existingUser.username || '',
        };
      }
    }

    const snap = emailLower ? await getDoc(ref) : null;
    const existingInviteData = snap && snap.exists() ? (snap.data() as UserInvite) : null;
    if (existingInviteData) {
      const existingByTenant = getEffectiveTenantId(existingInviteData.invitedByTenantId || DEFAULT_TENANT_ID);
      if (existingByTenant !== actorTenant) {
        throw new Error('Email / username ini sudah memiliki undangan di workspace lain.');
      }
    }

    await assertUniqueIdentifiers({
      normalizedPhone: normalizedPhone || undefined,
      partnerCode: cleanCode || undefined,
      excludeInviteId: existingInviteData ? inviteId : undefined,
    });

    const targetTenantId = isPartnerSuperAdmin
      ? (existingInviteData?.tenantId && existingInviteData.tenantId !== DEFAULT_TENANT_ID
          ? existingInviteData.tenantId
          : makeId('mitra'))
      : actorTenant;

    // Direct Email/Username + Password provisioning via Secondary Firebase Auth (never logs out admin)
    if (rawPassword && emailLower) {
      const createdUid = await provisionEmailPasswordAuthUser(emailLower, rawPassword);
      const existingUidSnap = await getDoc(doc(db, 'users', createdUid));
      if (existingUidSnap.exists()) {
        const existingUidUser = existingUidSnap.data() as UserAccount;
        if (
          existingUidUser.role === 'Super Admin' ||
          getEffectiveTenantId(existingUidUser) !== targetTenantId
        ) {
          throw new Error('Akun autentikasi ini sudah terhubung dengan pengguna aktif di workspace lain.');
        }
      }

      if (snap && snap.exists()) {
        await updateDoc(ref, {
          displayName: cleanName,
          ...(cleanUsername ? { username: cleanUsername } : {}),
          phoneNumber: displayPhone,
          normalizedPhone,
          partnerCode: cleanCode,
          role: params.role,
          status: 'claimed',
          approvalStatus: 'approved',
          authMode: 'email_password',
          tenantId: targetTenantId,
          workspaceName: cleanWorkspaceName,
          invitedByTenantId: actorTenant,
          restrictedToGrantedModules: isPartnerSuperAdmin,
          ...(subStart ? { subscriptionStartDate: subStart } : {}),
          ...(subEnd ? { subscriptionEndDate: subEnd } : {}),
          permissions: normalizedPerms,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          email: emailLower,
          ...(cleanUsername ? { username: cleanUsername } : {}),
          displayName: cleanName,
          phoneNumber: displayPhone,
          normalizedPhone,
          partnerCode: cleanCode,
          role: params.role,
          status: 'claimed',
          approvalStatus: 'approved',
          authMode: 'email_password',
          tenantId: targetTenantId,
          workspaceName: cleanWorkspaceName,
          invitedByTenantId: actorTenant,
          restrictedToGrantedModules: isPartnerSuperAdmin,
          ...(subStart ? { subscriptionStartDate: subStart } : {}),
          ...(subEnd ? { subscriptionEndDate: subEnd } : {}),
          permissions: normalizedPerms,
          invitedByUid: actor.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const activeAccountPayload = {
        uid: createdUid,
        email: emailLower,
        ...(cleanUsername ? { username: cleanUsername } : {}),
        displayName: cleanName,
        ...(displayPhone ? { phoneNumber: displayPhone } : {}),
        ...(normalizedPhone ? { normalizedPhone } : {}),
        ...(cleanCode ? { partnerCode: cleanCode } : {}),
        photoURL: '',
        role: params.role,
        status: 'active' as const,
        authMode: 'email_password' as const,
        tenantId: targetTenantId,
        workspaceName: cleanWorkspaceName,
        restrictedToGrantedModules: isPartnerSuperAdmin,
        ...(subStart ? { subscriptionStartDate: subStart } : {}),
        ...(subEnd ? { subscriptionEndDate: subEnd } : {}),
        inviteId,
        permissions: normalizedPerms,
      };

      if (existingUidSnap.exists()) {
        await updateDoc(doc(db, 'users', createdUid), {
          ...activeAccountPayload,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'users', createdUid), {
          ...activeAccountPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (isPartnerSuperAdmin) {
        const wsRef = doc(db, 'workspaces', targetTenantId);
        const wsSnap = await getDoc(wsRef);
        if (wsSnap.exists()) {
          await updateDoc(wsRef, {
            workspaceName: cleanWorkspaceName,
            ownerUid: createdUid,
            ownerEmail: emailLower,
            ownerPhone: displayPhone,
            partnerCode: cleanCode,
            status: 'active',
            ...(subStart ? { subscriptionStartDate: subStart } : {}),
            ...(subEnd ? { subscriptionEndDate: subEnd } : {}),
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(wsRef, {
            tenantId: targetTenantId,
            workspaceName: cleanWorkspaceName,
            ownerUid: createdUid,
            ownerEmail: emailLower,
            ...(displayPhone ? { ownerPhone: displayPhone } : {}),
            ...(cleanCode ? { partnerCode: cleanCode } : {}),
            createdByUid: actor.uid,
            status: 'active',
            ...(subStart ? { subscriptionStartDate: subStart } : {}),
            ...(subEnd ? { subscriptionEndDate: subEnd } : {}),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await syncWorkspaceProfileDoc({
          tenantId: targetTenantId,
          workspaceName: cleanWorkspaceName,
          ownerUid: createdUid,
          ownerEmail: emailLower,
          ownerPhone: displayPhone,
          partnerCode: cleanCode,
          status: 'active',
          actorUid: actor.uid,
        });
        await syncWorkspaceMemberDoc({
          tenantId: targetTenantId,
          uid: createdUid,
          email: emailLower,
          username: cleanUsername || undefined,
          displayName: cleanName,
          phoneNumber: displayPhone,
          partnerCode: cleanCode,
          role: params.role,
          status: 'active',
          restrictedToGrantedModules: true,
          authMode: 'email_password',
          permissions: normalizedPerms,
          actorUid: actor.uid,
        });
        const wsSettingsSnap = await getDoc(tenantDoc(targetTenantId, 'appSettings', 'default'));
        if (!wsSettingsSnap.exists()) {
          await seedDefaultSystemData(actor.uid, targetTenantId, cleanWorkspaceName);
        }
      } else if (actorTenant !== DEFAULT_TENANT_ID) {
        await syncWorkspaceMemberDoc({
          tenantId: actorTenant,
          uid: createdUid,
          email: emailLower,
          username: cleanUsername || undefined,
          displayName: cleanName,
          phoneNumber: displayPhone,
          partnerCode: cleanCode,
          role: params.role,
          status: 'active',
          restrictedToGrantedModules: false,
          authMode: 'email_password',
          permissions: normalizedPerms,
          actorUid: actor.uid,
        });
      }

      await syncLoginLookupRecords({
        prevPhone: existingInviteData?.normalizedPhone,
        nextPhone: normalizedPhone,
        prevCode: existingInviteData?.partnerCode,
        nextCode: cleanCode,
        inviteId,
        targetUid: createdUid,
        tenantId: targetTenantId,
        workspaceName: cleanWorkspaceName,
        role: params.role,
        status: 'claimed',
        email: emailLower,
        subscriptionStartDate: subStart,
        subscriptionEndDate: subEnd,
        actorUid: actor.uid,
      });

      const identityLabel = [cleanUsername ? `@${cleanUsername}` : emailLower, displayPhone, cleanCode]
        .filter(Boolean)
        .join(' · ');
      await writeAuditLog({
        user: actor,
        actionType: isPartnerSuperAdmin ? 'Buat Super Admin Mitra (Password)' : 'Buat Akun Email/Password',
        module: 'users',
        targetId: createdUid,
        afterSummary: `${identityLabel} (${params.role}${isPartnerSuperAdmin ? ` · Workspace: ${cleanWorkspaceName}` : ''})`,
        description: `Membuat dan mengaktifkan langsung akun login Email/Username & Password (${identityLabel}) sebagai ${params.role}.`,
      });

      return {
        mode: 'created_email_password',
        inviteId,
        tenantId: targetTenantId,
        normalizedPhone,
        partnerCode: cleanCode,
        email: emailLower,
        username: cleanUsername,
      };
    }

    const initialStatus = 'active' as const;

    if (snap && snap.exists()) {
      await updateDoc(ref, {
        displayName: cleanName,
        ...(cleanUsername ? { username: cleanUsername } : {}),
        phoneNumber: displayPhone,
        normalizedPhone,
        partnerCode: cleanCode,
        role: params.role,
        status: initialStatus,
        approvalStatus: 'pending',
        authMode: effectiveAuthMode,
        tenantId: targetTenantId,
        workspaceName: cleanWorkspaceName,
        invitedByTenantId: actorTenant,
        restrictedToGrantedModules: isPartnerSuperAdmin,
        ...(subStart ? { subscriptionStartDate: subStart } : {}),
        ...(subEnd ? { subscriptionEndDate: subEnd } : {}),
        permissions: normalizedPerms,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        email: emailLower,
        ...(cleanUsername ? { username: cleanUsername } : {}),
        displayName: cleanName,
        phoneNumber: displayPhone,
        normalizedPhone,
        partnerCode: cleanCode,
        role: params.role,
        status: initialStatus,
        approvalStatus: 'pending',
        authMode: effectiveAuthMode,
        tenantId: targetTenantId,
        workspaceName: cleanWorkspaceName,
        invitedByTenantId: actorTenant,
        restrictedToGrantedModules: isPartnerSuperAdmin,
        ...(subStart ? { subscriptionStartDate: subStart } : {}),
        ...(subEnd ? { subscriptionEndDate: subEnd } : {}),
        permissions: normalizedPerms,
        invitedByUid: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (isPartnerSuperAdmin) {
      const wsRef = doc(db, 'workspaces', targetTenantId);
      const wsSnap = await getDoc(wsRef);
      const fallbackOwnerEmail = emailLower || `${cleanCode || normalizedPhone || inviteId}@direct.farmohub.local`;
      if (wsSnap.exists()) {
        await updateDoc(wsRef, {
          workspaceName: cleanWorkspaceName,
          ownerPhone: displayPhone,
          partnerCode: cleanCode,
          status: initialStatus,
          ...(subStart ? { subscriptionStartDate: subStart } : {}),
          ...(subEnd ? { subscriptionEndDate: subEnd } : {}),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(wsRef, {
          tenantId: targetTenantId,
          workspaceName: cleanWorkspaceName,
          ownerUid: actor.uid,
          ownerEmail: fallbackOwnerEmail,
          ...(displayPhone ? { ownerPhone: displayPhone } : {}),
          ...(cleanCode ? { partnerCode: cleanCode } : {}),
          createdByUid: actor.uid,
          status: initialStatus,
          ...(subStart ? { subscriptionStartDate: subStart } : {}),
          ...(subEnd ? { subscriptionEndDate: subEnd } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await syncWorkspaceProfileDoc({
        tenantId: targetTenantId,
        workspaceName: cleanWorkspaceName,
        ownerUid: wsSnap.exists() ? String(wsSnap.data()?.ownerUid || actor.uid) : actor.uid,
        ownerEmail: fallbackOwnerEmail,
        ownerPhone: displayPhone,
        partnerCode: cleanCode,
        status: initialStatus,
        actorUid: actor.uid,
      });
    }

    await syncLoginLookupRecords({
      prevPhone: existingInviteData?.normalizedPhone,
      nextPhone: normalizedPhone,
      prevCode: existingInviteData?.partnerCode,
      nextCode: cleanCode,
      inviteId,
      tenantId: targetTenantId,
      workspaceName: cleanWorkspaceName,
      role: params.role,
      status: initialStatus,
      email: emailLower,
      subscriptionStartDate: subStart,
      subscriptionEndDate: subEnd,
      actorUid: actor.uid,
    });

    const identityDesc = [emailLower, displayPhone, cleanCode].filter(Boolean).join(' · ');
    await writeAuditLog({
      user: actor,
      actionType: isPartnerSuperAdmin ? 'Undang Super Admin Mitra' : 'Undang Pengguna',
      module: 'users',
      targetId: inviteId,
      afterSummary: `${identityDesc} (${params.role}${isPartnerSuperAdmin ? ` · Workspace: ${cleanWorkspaceName}` : ''})`,
      description: isPartnerSuperAdmin
        ? `Mendaftarkan Akun Super Admin Mitra (${identityDesc}) dengan workspace "${cleanWorkspaceName}".`
        : `Menambahkan/mengundang akses (${identityDesc}) sebagai ${params.role}.`,
    });
    return {
      mode: 'invited',
      inviteId,
      tenantId: targetTenantId,
      normalizedPhone,
      partnerCode: cleanCode,
      email: emailLower,
      username: cleanUsername,
    };
  } catch (err) {
    if (err instanceof Error && !err.message.startsWith('{')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `userInvites/${inviteId}`);
  }
}

export async function markInviteNotified(inviteId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'userInvites', inviteId), {
      notifiedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `userInvites/${inviteId}`);
  }
}

export async function updateInviteAccess(
  invite: UserInvite,
  updates: {
    displayName: string;
    phoneNumber?: string;
    partnerCode?: string;
    role: RoleName;
    status: 'active' | 'inactive' | 'claimed';
    permissions: PermissionMatrix;
    workspaceName?: string;
    subscriptionStartDate?: string;
    subscriptionEndDate?: string;
  },
  actor: UserAccount
): Promise<void> {
  const cleanName = updates.displayName.trim();
  if (!cleanName) {
    throw new Error('Nama tampilan wajib diisi.');
  }
  const rawPhone = (updates.phoneNumber ?? invite.phoneNumber ?? '').trim();
  const normalizedPhone = normalizePhoneNumber(rawPhone);
  const displayPhone = normalizedPhone ? formatPhoneDisplay(normalizedPhone) : '';
  const cleanCode = normalizePartnerCode(updates.partnerCode ?? invite.partnerCode ?? '');
  if (rawPhone && !isValidPhoneNumber(normalizedPhone)) {
    throw new Error('Format Nomor HP tidak valid.');
  }
  if ((updates.partnerCode ?? '').trim() && !isValidPartnerCode(cleanCode)) {
    throw new Error('Format Kode Mitra tidak valid (minimal 3 karakter huruf/angka).');
  }
  if (!invite.email && !normalizedPhone && !cleanCode) {
    throw new Error('Undangan tanpa Email Google wajib memiliki minimal Nomor HP atau Kode Mitra.');
  }
  const subStart =
    updates.subscriptionStartDate !== undefined
      ? normalizeSubscriptionDate(updates.subscriptionStartDate)
      : normalizeSubscriptionDate(invite.subscriptionStartDate);
  const subEnd =
    updates.subscriptionEndDate !== undefined
      ? normalizeSubscriptionDate(updates.subscriptionEndDate)
      : normalizeSubscriptionDate(invite.subscriptionEndDate);
  if (subStart && subEnd && subEnd < subStart) {
    throw new Error('Tanggal Berakhir Berlangganan tidak boleh lebih awal dari Tanggal Mulai Berlangganan.');
  }

  await assertUniqueIdentifiers({
    normalizedPhone: normalizedPhone || undefined,
    partnerCode: cleanCode || undefined,
    excludeInviteId: invite.id,
  });

  const normalizedPerms = normalizePermissions(updates.permissions, updates.role);
  const nextWorkspaceName = updates.workspaceName?.trim();
  const invTenant = getEffectiveTenantId(invite);
  const wsNextStatus: 'active' | 'inactive' = updates.status === 'inactive' ? 'inactive' : 'active';
  try {
    await updateDoc(doc(db, 'userInvites', invite.id), {
      displayName: cleanName,
      phoneNumber: displayPhone,
      normalizedPhone,
      partnerCode: cleanCode,
      role: updates.role,
      status: updates.status,
      ...(nextWorkspaceName !== undefined ? { workspaceName: nextWorkspaceName } : {}),
      subscriptionStartDate: subStart,
      subscriptionEndDate: subEnd,
      permissions: normalizedPerms,
      updatedAt: serverTimestamp(),
    });
    if (isIsolatedTenant(invite) && invite.role === 'Super Admin') {
      try {
        const wsRef = doc(db, 'workspaces', invTenant);
        const wsSnap = await getDoc(wsRef);
        if (wsSnap.exists()) {
          await updateDoc(wsRef, {
            ...(nextWorkspaceName !== undefined ? { workspaceName: nextWorkspaceName } : {}),
            ownerPhone: displayPhone,
            partnerCode: cleanCode,
            status: wsNextStatus,
            subscriptionStartDate: subStart,
            subscriptionEndDate: subEnd,
            updatedAt: serverTimestamp(),
          });
          await syncWorkspaceProfileDoc({
            tenantId: invTenant,
            workspaceName: nextWorkspaceName || String(wsSnap.data()?.workspaceName || cleanName),
            ownerUid: String(wsSnap.data()?.ownerUid || actor.uid),
            ownerEmail: String(wsSnap.data()?.ownerEmail || invite.email || ''),
            ownerPhone: displayPhone,
            partnerCode: cleanCode,
            status: wsNextStatus,
            actorUid: actor.uid,
          });
        }
      } catch {
        // non-blocking workspace sync
      }
    }
    await syncLoginLookupRecords({
      prevPhone: invite.normalizedPhone,
      nextPhone: normalizedPhone,
      prevCode: invite.partnerCode,
      nextCode: cleanCode,
      inviteId: invite.id,
      tenantId: invTenant,
      workspaceName: nextWorkspaceName || invite.workspaceName || cleanName,
      role: updates.role,
      status: updates.status,
      email: invite.email,
      subscriptionStartDate: subStart,
      subscriptionEndDate: subEnd,
      actorUid: actor.uid,
    });
    await writeAuditLog({
      user: actor,
      actionType: 'Edit Undangan',
      module: 'users',
      targetId: invite.id,
      beforeSummary: `${invite.email || invite.partnerCode || invite.phoneNumber} (${invite.role} · ${invite.status})`,
      afterSummary: `${invite.email || cleanCode || displayPhone} (${updates.role} · ${updates.status})`,
      description: `Memperbarui hak akses undangan untuk ${invite.displayName}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `userInvites/${invite.id}`);
  }
}

export async function removeInvite(invite: UserInvite, actor: UserAccount): Promise<void> {
  const invTenant = getEffectiveTenantId(invite);
  try {
    await deleteDoc(doc(db, 'userInvites', invite.id));
    await deleteLoginLookupsForIdentity({
      normalizedPhone: invite.normalizedPhone,
      partnerCode: invite.partnerCode,
    });
    if (isIsolatedTenant(invite) && invite.role === 'Super Admin') {
      try {
        await deleteDoc(doc(db, 'workspaces', invTenant, 'profile', 'default'));
      } catch {
        // ignore missing profile
      }
      try {
        await deleteDoc(doc(db, 'workspaces', invTenant));
      } catch {
        // ignore missing workspace
      }
    }
    await writeAuditLog({
      user: actor,
      actionType: 'Hapus Undangan',
      module: 'users',
      targetId: invite.id,
      beforeSummary: `${invite.email || invite.partnerCode || invite.phoneNumber} (${invite.role})`,
      description: `Menghapus undangan/akses tertunda untuk ${invite.displayName}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `userInvites/${invite.id}`);
  }
}

export async function updateExistingUserAccess(
  targetUser: UserAccount,
  updates: {
    role: RoleName;
    status: 'active' | 'inactive';
    permissions: PermissionMatrix;
    displayName: string;
    phoneNumber?: string;
    partnerCode?: string;
    workspaceName?: string;
    subscriptionStartDate?: string;
    subscriptionEndDate?: string;
  },
  actor: UserAccount
): Promise<void> {
  const cleanName = updates.displayName.trim();
  if (!cleanName) {
    throw new Error('Nama tampilan wajib diisi.');
  }
  const rawPhone = (updates.phoneNumber ?? targetUser.phoneNumber ?? '').trim();
  const normalizedPhone = normalizePhoneNumber(rawPhone);
  const displayPhone = normalizedPhone ? formatPhoneDisplay(normalizedPhone) : '';
  const cleanCode = normalizePartnerCode(updates.partnerCode ?? targetUser.partnerCode ?? '');
  if (rawPhone && !isValidPhoneNumber(normalizedPhone)) {
    throw new Error('Format Nomor HP tidak valid.');
  }
  if ((updates.partnerCode ?? '').trim() && !isValidPartnerCode(cleanCode)) {
    throw new Error('Format Kode Mitra tidak valid (minimal 3 karakter huruf/angka).');
  }
  const subStart =
    updates.subscriptionStartDate !== undefined
      ? normalizeSubscriptionDate(updates.subscriptionStartDate)
      : normalizeSubscriptionDate(targetUser.subscriptionStartDate);
  const subEnd =
    updates.subscriptionEndDate !== undefined
      ? normalizeSubscriptionDate(updates.subscriptionEndDate)
      : normalizeSubscriptionDate(targetUser.subscriptionEndDate);
  if (subStart && subEnd && subEnd < subStart) {
    throw new Error('Tanggal Berakhir Berlangganan tidak boleh lebih awal dari Tanggal Mulai Berlangganan.');
  }

  await assertUniqueIdentifiers({
    normalizedPhone: normalizedPhone || undefined,
    partnerCode: cleanCode || undefined,
    excludeUid: targetUser.uid,
    excludeInviteId: targetUser.inviteId,
  });

  const normalizedPerms = normalizePermissions(updates.permissions, updates.role);
  const nextWorkspaceName = updates.workspaceName?.trim();
  const targetTenant = getEffectiveTenantId(targetUser);
  const effectiveStatus: 'active' | 'inactive' = updates.status;

  try {
    await updateDoc(doc(db, 'users', targetUser.uid), {
      displayName: cleanName,
      phoneNumber: displayPhone,
      normalizedPhone,
      partnerCode: cleanCode,
      role: updates.role,
      status: effectiveStatus,
      ...(nextWorkspaceName !== undefined ? { workspaceName: nextWorkspaceName } : {}),
      ...(targetUser.role === 'Super Admin' && isIsolatedTenant(targetUser)
        ? { restrictedToGrantedModules: true }
        : {}),
      subscriptionStartDate: subStart,
      subscriptionEndDate: subEnd,
      permissions: normalizedPerms,
      updatedAt: serverTimestamp(),
    });

    if (isIsolatedTenant(targetUser)) {
      await syncWorkspaceMemberDoc({
        tenantId: targetTenant,
        uid: targetUser.uid,
        email: targetUser.email,
        username: targetUser.username,
        displayName: cleanName,
        phoneNumber: displayPhone,
        partnerCode: cleanCode,
        role: updates.role,
        status: effectiveStatus,
        restrictedToGrantedModules:
          targetUser.role === 'Super Admin' ? true : targetUser.restrictedToGrantedModules,
        authMode: targetUser.authMode,
        permissions: normalizedPerms,
        actorUid: actor.uid,
      });
    }

    if (targetUser.role !== 'Super Admin' || isIsolatedTenant(targetUser)) {
      const linkedIds = Array.from(
        new Set([targetUser.inviteId, targetUser.email ? emailToKey(targetUser.email) : ''].filter(Boolean) as string[])
      );
      for (const invId of linkedIds) {
        try {
          const invSnap = await getDoc(doc(db, 'userInvites', invId));
          if (invSnap.exists()) {
            await updateDoc(doc(db, 'userInvites', invId), {
              displayName: cleanName,
              phoneNumber: displayPhone,
              normalizedPhone,
              partnerCode: cleanCode,
              role: updates.role,
              status: effectiveStatus === 'inactive' ? 'inactive' : 'claimed',
              ...(nextWorkspaceName !== undefined ? { workspaceName: nextWorkspaceName } : {}),
              subscriptionStartDate: subStart,
              subscriptionEndDate: subEnd,
              permissions: normalizedPerms,
              updatedAt: serverTimestamp(),
            });
          }
        } catch {
          // non-blocking invite sync
        }
      }
    }

    if (isIsolatedTenant(targetUser) && targetUser.role === 'Super Admin') {
      try {
        const wsRef = doc(db, 'workspaces', targetTenant);
        const wsSnap = await getDoc(wsRef);
        if (wsSnap.exists()) {
          const wsData = wsSnap.data();
          const finalWsName = nextWorkspaceName ?? String(wsData.workspaceName || cleanName);
          await updateDoc(wsRef, {
            workspaceName: finalWsName,
            ownerPhone: displayPhone,
            partnerCode: cleanCode,
            status: effectiveStatus,
            subscriptionStartDate: subStart,
            subscriptionEndDate: subEnd,
            updatedAt: serverTimestamp(),
          });
          await syncWorkspaceProfileDoc({
            tenantId: targetTenant,
            workspaceName: finalWsName,
            ownerUid: targetUser.uid,
            ownerEmail: targetUser.email,
            ownerPhone: displayPhone,
            partnerCode: cleanCode,
            status: effectiveStatus,
            actorUid: actor.uid,
          });
        }
      } catch {
        // non-blocking workspace metadata sync
      }
    }

    await syncLoginLookupRecords({
      prevPhone: targetUser.normalizedPhone,
      nextPhone: normalizedPhone,
      prevCode: targetUser.partnerCode,
      nextCode: cleanCode,
      inviteId: targetUser.inviteId || '',
      targetUid: targetUser.uid,
      tenantId: targetTenant,
      workspaceName: nextWorkspaceName || targetUser.workspaceName || 'Tiramo Farm',
      role: updates.role,
      status: effectiveStatus === 'active' ? 'claimed' : 'inactive',
      email: targetUser.email,
      subscriptionStartDate: subStart,
      subscriptionEndDate: subEnd,
      actorUid: actor.uid,
    });

    await writeAuditLog({
      user: actor,
      actionType: 'Ubah Hak Akses',
      module: 'users',
      targetId: targetUser.uid,
      beforeSummary: `${targetUser.role} · ${targetUser.status}`,
      afterSummary: `${updates.role} · ${effectiveStatus}${cleanCode ? ` · ${cleanCode}` : ''}`,
      description: `Memperbarui profil akses untuk ${targetUser.displayName || targetUser.email}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${targetUser.uid}`);
  }
}

export async function removeUserAccess(targetUser: UserAccount, actor: UserAccount): Promise<void> {
  if (targetUser.uid === actor.uid) {
    throw new Error('Anda tidak dapat menghapus akun Anda sendiri.');
  }
  if (targetUser.role === 'Super Admin' && !isIsolatedTenant(targetUser)) {
    throw new Error('Akun Super Admin utama tidak dapat dihapus.');
  }
  const targetTenant = getEffectiveTenantId(targetUser);
  const actorTenant = getEffectiveTenantId(actor);
  try {
    await deleteDoc(doc(db, 'users', targetUser.uid));

    if (isIsolatedTenant(targetUser)) {
      try {
        await deleteDoc(doc(db, 'workspaces', targetTenant, 'members', targetUser.uid));
      } catch {
        // ignore if member doc not created yet
      }
      if (targetUser.role === 'Super Admin') {
        try {
          await deleteDoc(doc(db, 'workspaces', targetTenant, 'profile', 'default'));
        } catch {
          // ignore if profile doc missing
        }
        try {
          await deleteDoc(doc(db, 'workspaces', targetTenant));
        } catch {
          // ignore if workspace doc missing
        }
      }
    }

    const inviteIds = new Set<string>();
    if (targetUser.email) {
      inviteIds.add(emailToKey(targetUser.email));
    }
    if (targetUser.inviteId) {
      inviteIds.add(targetUser.inviteId);
    }
    if (targetUser.email) {
      try {
        const matchingInvites = await getDocs(
          actorTenant !== DEFAULT_TENANT_ID
            ? query(
                collection(db, 'userInvites'),
                where('tenantId', '==', targetTenant),
                where('email', '==', targetUser.email.toLowerCase()),
                limit(10)
              )
            : query(
                collection(db, 'userInvites'),
                where('email', '==', targetUser.email.toLowerCase()),
                limit(10)
              )
        );
        matchingInvites.forEach((d) => inviteIds.add(d.id));
      } catch {
        // ignore list query restriction; direct inviteId/emailToKey still handled below
      }
    }

    for (const invId of inviteIds) {
      try {
        const invSnap = await getDoc(doc(db, 'userInvites', invId));
        if (invSnap.exists()) {
          await deleteDoc(doc(db, 'userInvites', invId));
        }
      } catch {
        // ignore if invite already deleted
      }
    }

    await deleteLoginLookupsForIdentity({
      normalizedPhone: targetUser.normalizedPhone,
      partnerCode: targetUser.partnerCode,
    });

    await writeAuditLog({
      user: actor,
      actionType: 'Hapus Pengguna',
      module: 'users',
      targetId: targetUser.uid,
      beforeSummary: `${targetUser.email} (${targetUser.role})`,
      description: `Menghapus akun dan mencabut akses pengguna ${targetUser.email}.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `users/${targetUser.uid}`);
  }
}

export async function togglePartnerWorkspaceStatus(
  ws: WorkspaceRecord,
  nextStatus: 'active' | 'inactive',
  actor: UserAccount
): Promise<void> {
  const tid = getEffectiveTenantId(ws.tenantId);
  if (tid === DEFAULT_TENANT_ID) return;
  try {
    await updateDoc(doc(db, 'workspaces', tid), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
    await syncWorkspaceProfileDoc({
      tenantId: tid,
      workspaceName: ws.workspaceName,
      ownerUid: ws.ownerUid || actor.uid,
      ownerEmail: ws.ownerEmail,
      ownerPhone: ws.ownerPhone,
      partnerCode: ws.partnerCode,
      status: nextStatus,
      actorUid: actor.uid,
    });
    const invSnap = await getDocs(
      query(collection(db, 'userInvites'), where('tenantId', '==', tid), limit(20))
    );
    for (const d of invSnap.docs) {
      const inv = d.data() as UserInvite;
      await updateDoc(doc(db, 'userInvites', d.id), {
        status: nextStatus === 'inactive' ? 'inactive' : 'active',
        updatedAt: serverTimestamp(),
      });
      await syncLoginLookupRecords({
        prevPhone: inv.normalizedPhone,
        nextPhone: inv.normalizedPhone,
        prevCode: inv.partnerCode,
        nextCode: inv.partnerCode,
        inviteId: d.id,
        tenantId: tid,
        workspaceName: ws.workspaceName,
        role: inv.role,
        status: nextStatus === 'inactive' ? 'inactive' : 'active',
        email: inv.email,
        subscriptionStartDate: inv.subscriptionStartDate ?? ws.subscriptionStartDate,
        subscriptionEndDate: inv.subscriptionEndDate ?? ws.subscriptionEndDate,
        actorUid: actor.uid,
      });
    }
    await writeAuditLog({
      user: actor,
      actionType: nextStatus === 'active' ? 'Aktifkan Workspace Mitra' : 'Nonaktifkan Workspace Mitra',
      module: 'users',
      targetId: tid,
      description: `${nextStatus === 'active' ? 'Mengaktifkan' : 'Menonaktifkan'} workspace mitra "${ws.workspaceName}".`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${tid}`);
  }
}

export async function removePartnerWorkspace(ws: WorkspaceRecord, actor: UserAccount): Promise<void> {
  const tid = getEffectiveTenantId(ws.tenantId);
  if (tid === DEFAULT_TENANT_ID) {
    throw new Error('Workspace utama tidak dapat dihapus.');
  }
  try {
    try {
      const invSnap = await getDocs(
        query(collection(db, 'userInvites'), where('tenantId', '==', tid), limit(50))
      );
      for (const d of invSnap.docs) {
        const inv = d.data() as UserInvite;
        await deleteDoc(doc(db, 'userInvites', d.id));
        await deleteLoginLookupsForIdentity({
          normalizedPhone: inv.normalizedPhone,
          partnerCode: inv.partnerCode,
        });
      }
    } catch {
      // ignore if none
    }
    await deleteLoginLookupsForIdentity({
      normalizedPhone: ws.ownerPhone ? normalizePhoneNumber(ws.ownerPhone) : undefined,
      partnerCode: ws.partnerCode ? normalizePartnerCode(ws.partnerCode) : undefined,
    });
    try {
      await deleteDoc(doc(db, 'workspaces', tid, 'profile', 'default'));
    } catch {
      // ignore missing profile
    }
    await deleteDoc(doc(db, 'workspaces', tid));
    await writeAuditLog({
      user: actor,
      actionType: 'Hapus Workspace Mitra',
      module: 'users',
      targetId: tid,
      beforeSummary: `${ws.workspaceName} (${tid})`,
      description: `Menghapus workspace mitra "${ws.workspaceName}" beserta undangan terkait.`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `workspaces/${tid}`);
  }
}

export async function updateUserProfile(
  actor: UserAccount,
  updates: {
    displayName: string;
    photoURL: string;
    themeMode: ThemeMode;
    themeColors: ThemeColors;
  }
): Promise<UserAccount> {
  const cleanName = updates.displayName.trim();
  if (!cleanName) {
    throw new Error('Nama tampilan tidak boleh kosong.');
  }
  if (updates.photoURL.length > 64000) {
    throw new Error('Ukuran foto profil terlalu besar. Gunakan foto yang lebih kecil atau URL gambar.');
  }
  const cleanColors: ThemeColors = {
    preset: updates.themeColors.preset || 'custom',
    primary: updates.themeColors.primary,
    forest: updates.themeColors.forest,
    gold: updates.themeColors.gold,
  };
  try {
    await updateDoc(doc(db, 'users', actor.uid), {
      displayName: cleanName,
      photoURL: updates.photoURL,
      themeMode: updates.themeMode,
      themeColors: cleanColors,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLog({
      user: { ...actor, displayName: cleanName },
      actionType: 'Edit Profil',
      module: 'users',
      targetId: actor.uid,
      beforeSummary: `${actor.displayName} · ${actor.themeMode || 'system'}`,
      afterSummary: `${cleanName} · ${updates.themeMode} (${cleanColors.preset || 'custom'})`,
      description: `Pengguna ${actor.email} memperbarui profil, foto, atau tema warna.`,
    });
    return {
      ...actor,
      displayName: cleanName,
      photoURL: updates.photoURL,
      themeMode: updates.themeMode,
      themeColors: cleanColors,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${actor.uid}`);
  }
}

export const OPERATIONAL_COLLECTIONS_FOR_RESET: { key: string; label: string; collections: string[] }[] = [
  { key: 'transactions', label: 'Transaksi & Jurnal Umum', collections: ['transactions', 'journalEntries', 'journalLines'] },
  { key: 'sales', label: 'Data Penjualan & Invoice', collections: ['sales', 'invoices'] },
  { key: 'opex_capex', label: 'OPEX, CAPEX & Aset', collections: ['opex', 'capex', 'assets'] },
  { key: 'production', label: 'Produksi & Baglog', collections: ['production', 'baglogs'] },
  { key: 'payroll', label: 'Absensi & Pembayaran Upah', collections: ['attendance', 'payroll'] },
  { key: 'climate', label: 'Monitoring Suhu & RH', collections: ['climateMonitoring'] },
  { key: 'profit', label: 'Simulasi & Modal Investor', collections: ['investorCapital', 'profitSharing', 'profitSimulations', 'reconciliation'] },
];

export async function resetOperationalData(params: {
  collectionsToClear: string[];
  periodStart?: string;
  periodEnd?: string;
  actor: UserAccount;
}): Promise<{ deletedCount: number }> {
  const uniqueCols = Array.from(new Set(params.collectionsToClear));
  let deletedCount = 0;

  for (const colName of uniqueCols) {
    const snap = await getDocs(tenantCollection(params.actor, colName));
    const docsToDelete = snap.docs.filter((d) => {
      if (!params.periodStart && !params.periodEnd) return true;
      const dateField = (d.data().date || d.data().invoiceDate || d.data().entryDate || '') as string;
      if (!dateField) return false;
      if (params.periodStart && dateField < params.periodStart) return false;
      if (params.periodEnd && dateField > params.periodEnd) return false;
      return true;
    });

    for (let i = 0; i < docsToDelete.length; i += 400) {
      const chunk = docsToDelete.slice(i, i + 400);
      const batch = writeBatch(db);
      chunk.forEach((docSnap) => batch.delete(docSnap.ref));
      await batch.commit();
      deletedCount += chunk.length;
    }
  }

  await writeAuditLog({
    user: params.actor,
    actionType: 'Reset Data',
    module: 'settings',
    afterSummary: `${deletedCount} dokumen dihapus (${uniqueCols.join(', ')})`,
    description: `Reset data operasional oleh Super Admin. Cakupan: ${uniqueCols.join(', ')}${params.periodStart ? ` (${params.periodStart} s.d. ${params.periodEnd || 'sekarang'})` : ' (Semua Periode)'}.`,
  });

  return { deletedCount };
}

export async function saveAppSettings(settings: AppSettings, actor: UserAccount): Promise<void> {
  try {
    const cleanLogo = (settings.appLogoUrl || '').trim();
    if (cleanLogo.length > 64000) {
      throw new Error('Ukuran logo aplikasi terlalu besar. Gunakan gambar di bawah 64 KB atau URL HTTPS.');
    }
    const payload = sanitizeAppSettingsPayload(settings, actor.uid);
    await setDoc(tenantDoc(actor, 'appSettings', 'default'), payload);
    setCachedAppBranding({
      appLogoUrl: cleanLogo,
      farmName: payload.farmName,
    });
    if (!isIsolatedTenant(actor)) {
      await setDoc(doc(db, 'publicBranding', 'default'), {
        appLogoUrl: cleanLogo,
        farmName: payload.farmName,
        updatedBy: actor.uid,
        updatedAt: serverTimestamp(),
      });
    }
    await writeAuditLog({
      user: actor,
      actionType: 'Ubah Pengaturan',
      module: 'settings',
      targetId: 'default',
      description: clampStr(`Memperbarui parameter sistem, logo aplikasi, dan profil usaha (${payload.farmName}).`, 500),
    });
  } catch (err) {
    if (err instanceof Error && !err.message.startsWith('{')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, tenantPath(actor, 'appSettings', 'default'));
  }
}

export async function fetchCollectionOrdered<T>(
  colName: string,
  limitCount = 500,
  tenantIdOrUser?: string | UserAccount | null
): Promise<T[]> {
  try {
    const q = query(tenantCollection(tenantIdOrUser, colName), orderBy('createdAt', 'desc'), limit(limitCount));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...d.data() } as T));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, tenantPath(tenantIdOrUser, colName));
  }
}

export type MasterSyncCategory =
  | 'Pelanggan'
  | 'Vendor'
  | 'Pekerja'
  | 'Pemilik Produk'
  | 'Produk'
  | 'Siklus Produksi'
  | 'Investor'
  | 'Status Pembayaran'
  | 'Metode Pembayaran'
  | 'Kategori OPEX'
  | 'Kategori CAPEX'
  | 'Jenis Penjualan'
  | 'Jenis Pembeli';

interface PendingUpdateOp {
  col: string;
  id: string;
  patch: Record<string, unknown>;
}

async function commitBatchedUpdates(ops: PendingUpdateOp[], actor: UserAccount): Promise<void> {
  for (let i = 0; i < ops.length; i += 400) {
    const chunk = ops.slice(i, i + 400);
    const batch = writeBatch(db);
    chunk.forEach((op) => batch.update(tenantDoc(actor, op.col, op.id), op.patch));
    await batch.commit();
  }
}

/**
 * Propagates Master Data label/code renames to linked operational collections
 * while respecting module edit permissions and Firestore update rules.
 */
export async function syncMasterDataLabelReferences(params: {
  category: MasterSyncCategory;
  itemId: string;
  oldLabel: string;
  newLabel: string;
  oldCode?: string;
  newCode?: string;
  actor: UserAccount;
}): Promise<{ updatedCount: number; updatedCollections: string[] }> {
  const oldL = params.oldLabel.trim();
  const newL = params.newLabel.trim();
  const oldC = (params.oldCode || '').trim();
  const newC = (params.newCode || '').trim();
  const labelChanged = Boolean(oldL && newL && oldL !== newL);
  const codeChanged = Boolean(oldC && newC && oldC !== newC);

  if (!labelChanged && !(params.category === 'Siklus Produksi' && codeChanged)) {
    return { updatedCount: 0, updatedCollections: [] };
  }

  const ops: PendingUpdateOp[] = [];
  const touched = new Set<string>();
  const can = (mod: Parameters<typeof hasUserPermission>[1]) =>
    hasUserPermission(params.actor, mod, 'edit');

  const queueQueryUpdates = async (
    col: string,
    field: string,
    matchVal: string,
    buildPatch: (data: Record<string, unknown>) => Record<string, unknown> | null,
    includeUpdatedAt = true
  ) => {
    const snap = await getDocs(query(tenantCollection(params.actor, col), where(field, '==', matchVal)));
    snap.docs.forEach((d) => {
      const patch = buildPatch(d.data() as Record<string, unknown>);
      if (patch) {
        ops.push({
          col,
          id: d.id,
          patch: includeUpdatedAt ? { ...patch, updatedAt: serverTimestamp() } : patch,
        });
        touched.add(col);
      }
    });
  };

  if (params.category === 'Pelanggan' && labelChanged) {
    if (can('sales')) {
      await queueQueryUpdates('sales', 'customerName', oldL, () => ({ customerName: newL }));
    }
    if (can('transactions')) {
      await queueQueryUpdates('transactions', 'counterparty', oldL, (d) =>
        d.trxType === 'Penjualan' || d.trxType === 'Pembayaran Piutang' ? { counterparty: newL } : null
      );
    }
    if (can('invoices')) {
      await queueQueryUpdates('invoices', 'customerName', oldL, () => ({ customerName: newL }));
    }
  } else if (params.category === 'Vendor' && labelChanged) {
    if (can('transactions')) {
      await queueQueryUpdates('transactions', 'counterparty', oldL, (d) =>
        d.trxType === 'OPEX' || d.trxType === 'CAPEX' || d.trxType === 'Pembayaran Utang'
          ? { counterparty: newL }
          : null
      );
    }
  } else if (params.category === 'Pekerja' && labelChanged) {
    if (can('payroll')) {
      const seenAtt = new Set<string>();
      const attById = await getDocs(query(tenantCollection(params.actor, 'attendance'), where('workerId', '==', params.itemId)));
      attById.docs.forEach((d) => {
        if ((d.data().workerName || '') !== newL) {
          seenAtt.add(d.id);
          ops.push({ col: 'attendance', id: d.id, patch: { workerName: newL, updatedAt: serverTimestamp() } });
          touched.add('attendance');
        }
      });
      const attByName = await getDocs(query(tenantCollection(params.actor, 'attendance'), where('workerName', '==', oldL)));
      attByName.docs.forEach((d) => {
        if (!seenAtt.has(d.id)) {
          ops.push({ col: 'attendance', id: d.id, patch: { workerName: newL, updatedAt: serverTimestamp() } });
          touched.add('attendance');
        }
      });

      const seenPay = new Set<string>();
      const payById = await getDocs(query(tenantCollection(params.actor, 'payroll'), where('workerId', '==', params.itemId)));
      payById.docs.forEach((d) => {
        if ((d.data().workerName || '') !== newL) {
          seenPay.add(d.id);
          ops.push({ col: 'payroll', id: d.id, patch: { workerName: newL, updatedAt: serverTimestamp() } });
          touched.add('payroll');
        }
      });
      const payByName = await getDocs(query(tenantCollection(params.actor, 'payroll'), where('workerName', '==', oldL)));
      payByName.docs.forEach((d) => {
        if (!seenPay.has(d.id)) {
          ops.push({ col: 'payroll', id: d.id, patch: { workerName: newL, updatedAt: serverTimestamp() } });
          touched.add('payroll');
        }
      });
    }
    if (can('transactions')) {
      await queueQueryUpdates('transactions', 'counterparty', oldL, (d) =>
        String(d.category || '').toLowerCase().includes('upah') ? { counterparty: newL } : null
      );
    }
  } else if (params.category === 'Pemilik Produk' && labelChanged) {
    if (can('sales')) {
      await queueQueryUpdates('sales', 'productOwner', oldL, () => ({ productOwner: newL }));
    }
    if (can('transactions')) {
      await queueQueryUpdates('transactions', 'ownerName', oldL, () => ({ ownerName: newL }));
    }
    if (can('opex')) {
      await queueQueryUpdates('opex', 'ownerBearer', oldL, () => ({ ownerBearer: newL }));
    }
  } else if (params.category === 'Produk' && labelChanged) {
    if (can('sales')) {
      await queueQueryUpdates('sales', 'productName', oldL, () => ({ productName: newL }));
    }
    if (can('transactions')) {
      await queueQueryUpdates('transactions', 'item', oldL, () => ({ item: newL }));
    }
    if (can('invoices')) {
      const invSnap = await getDocs(tenantCollection(params.actor, 'invoices'));
      invSnap.docs.forEach((d) => {
        const items = (d.data().items || []) as InvoiceItem[];
        if (items.some((it) => it.product === oldL)) {
          const nextItems = items.map((it) =>
            it.product === oldL ? { ...it, product: newL } : it
          );
          ops.push({ col: 'invoices', id: d.id, patch: { items: nextItems, updatedAt: serverTimestamp() } });
          touched.add('invoices');
        }
      });
    }
  } else if (params.category === 'Siklus Produksi' && codeChanged) {
    const cycleCols: { col: string; perm: Parameters<typeof hasUserPermission>[1] }[] = [
      { col: 'transactions', perm: 'transactions' },
      { col: 'sales', perm: 'sales' },
      { col: 'production', perm: 'production' },
      { col: 'baglogs', perm: 'production' },
      { col: 'attendance', perm: 'payroll' },
      { col: 'opex', perm: 'opex' },
      { col: 'capex', perm: 'capex' },
      { col: 'climateMonitoring', perm: 'climate' },
    ];
    for (const c of cycleCols) {
      if (can(c.perm)) {
        await queueQueryUpdates(c.col, 'cycleId', oldC, () => ({ cycleId: newC }));
      }
    }
  } else if (params.category === 'Investor' && labelChanged) {
    if (can('profitSharing')) {
      const seenCap = new Set<string>();
      const capById = await getDocs(query(tenantCollection(params.actor, 'investorCapital'), where('investorId', '==', params.itemId)));
      capById.docs.forEach((d) => {
        if ((d.data().investorName || '') !== newL) {
          seenCap.add(d.id);
          ops.push({ col: 'investorCapital', id: d.id, patch: { investorName: newL } });
          touched.add('investorCapital');
        }
      });
      const capByName = await getDocs(query(tenantCollection(params.actor, 'investorCapital'), where('investorName', '==', oldL)));
      capByName.docs.forEach((d) => {
        if (!seenCap.has(d.id)) {
          ops.push({ col: 'investorCapital', id: d.id, patch: { investorName: newL } });
          touched.add('investorCapital');
        }
      });
    }
    if (can('sales')) {
      await queueQueryUpdates('sales', 'productOwner', oldL, () => ({ productOwner: newL }));
    }
    if (can('transactions')) {
      await queueQueryUpdates('transactions', 'ownerName', oldL, () => ({ ownerName: newL }));
      await queueQueryUpdates('transactions', 'counterparty', oldL, (d) =>
        d.trxType === 'Modal Masuk' || d.trxType === 'Pembayaran Utang' ? { counterparty: newL } : null
      );
    }
    if (can('opex')) {
      await queueQueryUpdates('opex', 'ownerBearer', oldL, () => ({ ownerBearer: newL }));
    }
  } else if (params.category === 'Status Pembayaran' && labelChanged) {
    if (can('transactions')) {
      await queueQueryUpdates('transactions', 'paymentStatus', oldL, () => ({ paymentStatus: newL }));
    }
    if (can('sales')) {
      await queueQueryUpdates('sales', 'paymentStatus', oldL, () => ({ paymentStatus: newL }));
    }
    if (can('invoices') && (newL === 'Lunas' || newL === 'Piutang' || newL === 'Sebagian')) {
      await queueQueryUpdates('invoices', 'status', oldL, () => ({ status: newL }));
    }
  } else if (params.category === 'Metode Pembayaran' && labelChanged) {
    if (can('transactions')) {
      await queueQueryUpdates('transactions', 'paymentMethod', oldL, () => ({ paymentMethod: newL }));
    }
    if (can('sales')) {
      await queueQueryUpdates('sales', 'paymentMethod', oldL, () => ({ paymentMethod: newL }));
    }
    if (can('invoices')) {
      await queueQueryUpdates('invoices', 'paymentMethod', oldL, () => ({ paymentMethod: newL }));
    }
    if (can('payroll')) {
      await queueQueryUpdates('payroll', 'paymentMethod', oldL, () => ({ paymentMethod: newL }));
    }
  } else if (params.category === 'Kategori OPEX' && labelChanged) {
    if (can('opex')) {
      await queueQueryUpdates('opex', 'category', oldL, () => ({ category: newL }));
    }
    if (can('transactions')) {
      await queueQueryUpdates('transactions', 'category', oldL, (d) =>
        d.trxType === 'OPEX' ? { category: newL } : null
      );
    }
  } else if (params.category === 'Kategori CAPEX' && labelChanged) {
    if (can('capex')) {
      await queueQueryUpdates('capex', 'category', oldL, () => ({ category: newL }));
      await queueQueryUpdates('assets', 'category', oldL, () => ({ category: newL }));
    }
    if (can('transactions')) {
      await queueQueryUpdates('transactions', 'category', oldL, (d) =>
        d.trxType === 'CAPEX' ? { category: newL } : null
      );
    }
  } else if (params.category === 'Jenis Penjualan' && labelChanged) {
    if (can('transactions')) {
      await queueQueryUpdates('transactions', 'saleType', oldL, () => ({ saleType: newL }));
    }
  } else if (params.category === 'Jenis Pembeli' && labelChanged) {
    if (can('transactions')) {
      await queueQueryUpdates('transactions', 'buyerType', oldL, () => ({ buyerType: newL }));
    }
    if (can('sales')) {
      await queueQueryUpdates('sales', 'buyerType', oldL, () => ({ buyerType: newL }));
    }
  }

  if (ops.length > 0) {
    await commitBatchedUpdates(ops, params.actor);
  }

  return { updatedCount: ops.length, updatedCollections: Array.from(touched) };
}

