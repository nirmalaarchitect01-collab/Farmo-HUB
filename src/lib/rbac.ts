import { ModuleKey, PermissionAction, PermissionMatrix, RoleName, UserAccount } from '../types/ims.ts';
import { isIsolatedTenant } from './tenantIdentity.ts';

export const ALL_MODULES: { key: ModuleKey; label: string; group: string }[] = [
  { key: 'dashboard', label: 'Dashboard', group: 'Ringkasan' },
  { key: 'statistics', label: 'Statistik', group: 'Ringkasan' },
  { key: 'transactions', label: 'Transaksi', group: 'Keuangan' },
  { key: 'invoices', label: 'Invoice', group: 'Keuangan' },
  { key: 'sales', label: 'Data Penjualan', group: 'Keuangan' },
  { key: 'journal', label: 'Jurnal Umum', group: 'Keuangan' },
  { key: 'opex', label: 'OPEX', group: 'Keuangan' },
  { key: 'capex', label: 'CAPEX', group: 'Keuangan' },
  { key: 'production', label: 'Produksi & Baglog', group: 'Operasional' },
  { key: 'payroll', label: 'Absensi & Upah', group: 'Operasional' },
  { key: 'climate', label: 'Monitoring Suhu & RH', group: 'Operasional' },
  { key: 'salesMonitor', label: 'Monitor Penjualan', group: 'Analisis' },
  { key: 'profitSharing', label: 'Profit Sharing', group: 'Analisis' },
  { key: 'simulation', label: 'Simulasi Profit', group: 'Analisis' },
  { key: 'geminiAi', label: 'Gemini AI Analis', group: 'Analisis' },
  { key: 'reconciliation', label: 'Rekonsiliasi & Audit', group: 'Audit & Sistem' },
  { key: 'masterData', label: 'Master Data', group: 'Audit & Sistem' },
  { key: 'auditLogs', label: 'Histori Aktivitas', group: 'Audit & Sistem' },
  { key: 'users', label: 'Manajemen Pengguna', group: 'Audit & Sistem' },
  { key: 'settings', label: 'Pengaturan Aplikasi', group: 'Audit & Sistem' },
];

export const ALL_ACTIONS: { key: PermissionAction; label: string }[] = [
  { key: 'view', label: 'View' },
  { key: 'create', label: 'Create' },
  { key: 'edit', label: 'Edit' },
  { key: 'delete', label: 'Delete' },
  { key: 'approve', label: 'Approve' },
  { key: 'export', label: 'Export' },
  { key: 'import', label: 'Import' },
];

function emptyRow(val = false): Record<PermissionAction, boolean> {
  return {
    view: val,
    create: val,
    edit: val,
    delete: val,
    approve: val,
    export: val,
    import: val,
  };
}

export function createFullPermissions(): PermissionMatrix {
  const m = {} as PermissionMatrix;
  for (const mod of ALL_MODULES) {
    m[mod.key] = emptyRow(true);
  }
  return m;
}

export function getDefaultPermissionsForRole(role: RoleName): PermissionMatrix {
  if (role === 'Super Admin') {
    return createFullPermissions();
  }

  const m = {} as PermissionMatrix;
  for (const mod of ALL_MODULES) {
    m[mod.key] = emptyRow(false);
  }

  if (role === 'Admin') {
    const ops: ModuleKey[] = [
      'dashboard', 'statistics', 'transactions', 'invoices', 'sales',
      'production', 'payroll', 'climate', 'salesMonitor', 'opex', 'capex',
      'masterData', 'reconciliation', 'auditLogs',
    ];
    for (const k of ops) {
      m[k] = { view: true, create: true, edit: true, delete: false, approve: true, export: true, import: true };
    }
    m.journal.view = true;
    m.journal.export = true;
    m.profitSharing.view = true;
    m.simulation.view = true;
    m.geminiAi = { ...emptyRow(false), view: true, create: true, export: true };
    m.settings.view = true;
    return m;
  }

  if (role === 'Finance') {
    const fin: ModuleKey[] = ['transactions', 'invoices', 'sales', 'journal', 'opex', 'capex', 'profitSharing'];
    for (const k of fin) {
      m[k] = { view: true, create: true, edit: true, delete: false, approve: true, export: true, import: true };
    }
    m.dashboard.view = true;
    m.statistics.view = true;
    m.salesMonitor.view = true;
    m.simulation = { ...emptyRow(false), view: true, create: true, export: true };
    m.geminiAi = { ...emptyRow(false), view: true, create: true, export: true };
    m.reconciliation = { ...emptyRow(false), view: true, edit: true, export: true };
    m.masterData.view = true;
    m.payroll = { ...emptyRow(false), view: true, create: true, approve: true, export: true };
    m.auditLogs.view = true;
    m.settings.view = true;
    return m;
  }

  if (role === 'Pengelola') {
    const prod: ModuleKey[] = ['production', 'payroll', 'climate'];
    for (const k of prod) {
      m[k] = { view: true, create: true, edit: true, delete: false, approve: false, export: true, import: true };
    }
    m.dashboard.view = true;
    m.geminiAi = { ...emptyRow(false), view: true, create: true };
    m.salesMonitor.view = true;
    m.masterData.view = true;
    m.users = { ...emptyRow(false), view: true, create: true };
    m.settings.view = true;
    return m;
  }

  // Investor: strictly limited to investor & profit-sharing views
  m.dashboard.view = true;
  m.profitSharing.view = true;
  m.profitSharing.export = true;
  m.simulation.view = true;
  m.geminiAi = { ...emptyRow(false), view: true };
  m.settings.view = true;
  return m;
}

export function normalizePermissions(
  matrix: Partial<PermissionMatrix> | undefined | null,
  fallbackRole: RoleName
): PermissionMatrix {
  const base = getDefaultPermissionsForRole(fallbackRole);
  if (!matrix) return base;
  const normalized = {} as PermissionMatrix;
  for (const mod of ALL_MODULES) {
    const existingRow = matrix[mod.key];
    const fallbackRow = base[mod.key];
    normalized[mod.key] = {
      view: existingRow ? Boolean(existingRow.view) : Boolean(fallbackRow?.view),
      create: existingRow ? Boolean(existingRow.create) : Boolean(fallbackRow?.create),
      edit: existingRow ? Boolean(existingRow.edit) : Boolean(fallbackRow?.edit),
      delete: existingRow ? Boolean(existingRow.delete) : Boolean(fallbackRow?.delete),
      approve: existingRow ? Boolean(existingRow.approve) : Boolean(fallbackRow?.approve),
      export: existingRow ? Boolean(existingRow.export) : Boolean(fallbackRow?.export),
      import: existingRow ? Boolean(existingRow.import) : Boolean(fallbackRow?.import),
    };
  }
  return normalized;
}

export function canManagePartnerSuperAdmins(user: UserAccount | null | undefined): boolean {
  if (!user || user.status !== 'active') return false;
  if (isIsolatedTenant(user)) return false;
  return user.role === 'Super Admin' || user.role === 'Pengelola';
}

export function canViewUsersModule(user: UserAccount | null | undefined): boolean {
  return hasUserPermission(user, 'users', 'view') || canManagePartnerSuperAdmins(user);
}

export function hasUserPermission(
  user: UserAccount | null | undefined,
  mod: ModuleKey,
  action: PermissionAction
): boolean {
  if (!user || user.status !== 'active') return false;
  if (user.role === 'Super Admin') {
    if (user.restrictedToGrantedModules && isIsolatedTenant(user)) {
      return Boolean(user.permissions?.[mod]?.[action]);
    }
    return true;
  }
  if (mod === 'users' && (action === 'view' || action === 'create') && canManagePartnerSuperAdmins(user)) {
    return true;
  }
  if (user.permissions?.[mod] === undefined) {
    return Boolean(getDefaultPermissionsForRole(user.role)?.[mod]?.[action]);
  }
  return Boolean(user.permissions?.[mod]?.[action]);
}

export function emailToKey(email: string): string {
  const clean = email.trim().toLowerCase();
  let hex = '';
  for (let i = 0; i < clean.length; i++) {
    hex += clean.charCodeAt(i).toString(16).padStart(2, '0');
  }
  return `inv_${hex.slice(0, 120)}`;
}
