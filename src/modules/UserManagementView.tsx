import { useCallback, useMemo, useState } from 'react';
import {
  Building2,
  Calendar,
  CheckSquare,
  Copy,
  Edit2,
  ExternalLink,
  Eye,
  EyeOff,
  Info,
  KeyRound,
  ListChecks,
  Lock,
  MessageCircle,
  Phone,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
} from 'lucide-react';
import { deleteDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import {
  formatLoginIdentityDisplay,
  formatPhoneDisplay,
  formatWhatsAppNumber,
  generatePartnerCode,
  generateSecurePassword,
  isInternalPlaceholderEmail,
  normalizePartnerCode,
} from '../lib/authIdentifiers';
import { firebaseProjectId } from '../lib/firebase';
import {
  addMonthsToIsoDate,
  evaluateSubscriptionPeriod,
  getLocalIsoDate,
} from '../lib/subscription';
import { getEffectiveTenantId, isIsolatedTenant, tenantDoc } from '../lib/tenantDb';
import {
  ALL_ACTIONS,
  ALL_MODULES,
  canManagePartnerSuperAdmins,
  createFullPermissions,
  getDefaultPermissionsForRole,
  hasUserPermission,
  normalizePermissions,
} from '../lib/rbac';
import {
  inviteOrUpdateUser,
  makeId,
  removeInvite,
  removePartnerWorkspace,
  removeUserAccess,
  seedDefaultRoleChecklists,
  togglePartnerWorkspaceStatus,
  updateExistingUserAccess,
  updateInviteAccess,
  writeAuditLog,
} from '../services/firestoreService';
import {
  ModuleKey,
  PermissionAction,
  PermissionMatrix,
  RoleChecklistItem,
  RoleName,
  UserAccount,
  UserInvite,
  WorkspaceRecord,
} from '../types/ims';
import {
  ConfirmModal,
  DataTable,
  Modal,
  SearchableSelect,
  StatCard,
  TableSortBar,
  useToast,
} from '../components/ui/UiPrimitives';
import { SortDirection, SortOption, sortRowsByOption } from '../lib/sorting';

const ASSIGNABLE_ROLES: Exclude<RoleName, 'Super Admin'>[] = [
  'Admin',
  'Finance',
  'Pengelola',
  'Investor',
];

function countAllowedModules(matrix: PermissionMatrix | undefined): number {
  if (!matrix) return 0;
  return ALL_MODULES.filter((m) => Boolean(matrix[m.key]?.view)).length;
}

export function UserManagementView() {
  const {
    userAccount,
    usersList,
    partnerUsersList,
    invitesList,
    workspacesList,
    rolesList,
    roleChecklists,
    settings,
    refreshAllData,
    enterPartnerOverview,
    isOverviewReadOnly,
  } = useApp();
  const { pushToast } = useToast();

  const isSuperAdmin = userAccount?.role === 'Super Admin' && !isOverviewReadOnly;
  const canInspectPartners =
    userAccount?.role === 'Super Admin' && !isIsolatedTenant(userAccount) && !isOverviewReadOnly;
  const canManagePartnerAdmins = canManagePartnerSuperAdmins(userAccount) && !isOverviewReadOnly;
  const isRestrictedPartnerAdmin =
    isSuperAdmin && Boolean(userAccount?.restrictedToGrantedModules) && isIsolatedTenant(userAccount);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<'users' | 'checklists'>('users');

  const canManageTargetUser = useCallback(
    (target: UserAccount): boolean => {
      if (!userAccount) return false;
      if (isSuperAdmin) return true;
      return canManagePartnerAdmins && target.role === 'Super Admin' && isIsolatedTenant(target);
    },
    [userAccount, isSuperAdmin, canManagePartnerAdmins]
  );

  const canManageTargetInvite = useCallback(
    (inv: UserInvite): boolean => {
      if (!userAccount) return false;
      if (isSuperAdmin) return true;
      return canManagePartnerAdmins && inv.role === 'Super Admin' && isIsolatedTenant(inv);
    },
    [userAccount, isSuperAdmin, canManagePartnerAdmins]
  );

  const clampMatrixToActor = useCallback(
    (matrix: PermissionMatrix): PermissionMatrix => {
      if (!isRestrictedPartnerAdmin) return matrix;
      const clamped = {} as PermissionMatrix;
      for (const mod of ALL_MODULES) {
        clamped[mod.key] = {
          view: Boolean(matrix[mod.key]?.view) && hasUserPermission(userAccount, mod.key, 'view'),
          create: Boolean(matrix[mod.key]?.create) && hasUserPermission(userAccount, mod.key, 'create'),
          edit: Boolean(matrix[mod.key]?.edit) && hasUserPermission(userAccount, mod.key, 'edit'),
          delete: Boolean(matrix[mod.key]?.delete) && hasUserPermission(userAccount, mod.key, 'delete'),
          approve: Boolean(matrix[mod.key]?.approve) && hasUserPermission(userAccount, mod.key, 'approve'),
          export: Boolean(matrix[mod.key]?.export) && hasUserPermission(userAccount, mod.key, 'export'),
          import: Boolean(matrix[mod.key]?.import) && hasUserPermission(userAccount, mod.key, 'import'),
        };
      }
      return clamped;
    },
    [isRestrictedPartnerAdmin, userAccount]
  );

  const getEffectiveRoleTemplate = useCallback(
    (role: RoleName): PermissionMatrix => {
      const saved = rolesList.find((r) => r.name === role);
      const raw = saved?.permissions
        ? normalizePermissions(saved.permissions, role)
        : getDefaultPermissionsForRole(role);
      return clampMatrixToActor(raw);
    },
    [rolesList, clampMatrixToActor]
  );

  // Add / Invite User Modal state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [showInvitePassword, setShowInvitePassword] = useState(false);
  const [emailAuthGuideBanner, setEmailAuthGuideBanner] = useState(false);
  const [inviteForm, setInviteForm] = useState<{
    email: string;
    password: string;
    phoneNumber: string;
    partnerCode: string;
    displayName: string;
    role: RoleName;
    workspaceMode: 'shared' | 'isolated';
    workspaceName: string;
    subscriptionStartDate: string;
    subscriptionEndDate: string;
    permissions: PermissionMatrix;
  }>(() => ({
    email: '',
    password: '',
    phoneNumber: '',
    partnerCode: '',
    displayName: '',
    role: 'Admin',
    workspaceMode: 'shared',
    workspaceName: '',
    subscriptionStartDate: '',
    subscriptionEndDate: '',
    permissions: getDefaultPermissionsForRole('Admin'),
  }));

  // WhatsApp / Copy credential share modal
  const [sharePromptTarget, setSharePromptTarget] = useState<{
    inviteId: string;
    email: string;
    username?: string;
    initialPassword?: string;
    phoneNumber?: string;
    partnerCode?: string;
    displayName: string;
    role: RoleName;
    workspaceName?: string;
    isIsolated?: boolean;
    permissions: PermissionMatrix;
    subject: string;
    body: string;
  } | null>(null);

  // Role Checklist tab states
  const [checklistRole, setChecklistRole] = useState<Exclude<RoleName, 'Super Admin'>>('Admin');
  const [checklistModalOpen, setChecklistModalOpen] = useState(false);
  const [editingChecklist, setEditingChecklist] = useState<RoleChecklistItem | null>(null);
  const [deleteChecklistTarget, setDeleteChecklistTarget] = useState<RoleChecklistItem | null>(null);
  const [checklistForm, setChecklistForm] = useState<{
    role: Exclude<RoleName, 'Super Admin'>;
    title: string;
    category: string;
    description: string;
    moduleKey: ModuleKey | '';
    required: boolean;
    sortOrder: number;
  }>({
    role: 'Admin',
    title: '',
    category: 'Operasional',
    description: '',
    moduleKey: 'dashboard',
    required: true,
    sortOrder: 1,
  });

  // Inline Role Permission quick-edit in Ceklis tab
  const [inlineRolePerms, setInlineRolePerms] = useState<PermissionMatrix | null>(null);
  const [inlinePermRole, setInlinePermRole] = useState<Exclude<RoleName, 'Super Admin'> | null>(null);

  // Edit Active/Registered User Modal state
  const [editUserTarget, setEditUserTarget] = useState<UserAccount | null>(null);
  const [editUserForm, setEditUserForm] = useState<{
    displayName: string;
    phoneNumber: string;
    partnerCode: string;
    role: RoleName;
    status: 'active' | 'inactive';
    workspaceName: string;
    subscriptionStartDate: string;
    subscriptionEndDate: string;
    permissions: PermissionMatrix;
  } | null>(null);

  // Edit Invite Modal state
  const [editInviteTarget, setEditInviteTarget] = useState<UserInvite | null>(null);
  const [editInviteForm, setEditInviteForm] = useState<{
    displayName: string;
    phoneNumber: string;
    partnerCode: string;
    role: RoleName;
    status: 'active' | 'inactive' | 'claimed';
    workspaceName: string;
    subscriptionStartDate: string;
    subscriptionEndDate: string;
    permissions: PermissionMatrix;
  } | null>(null);

  // Delete Targets
  const [deleteUserTarget, setDeleteUserTarget] = useState<UserAccount | null>(null);
  const [deleteInviteTarget, setDeleteInviteTarget] = useState<UserInvite | null>(null);
  const [deleteWorkspaceTarget, setDeleteWorkspaceTarget] = useState<WorkspaceRecord | null>(null);

  // Role Default Template Modal state
  const [roleTemplateOpen, setRoleTemplateOpen] = useState(false);
  const [templateRole, setTemplateRole] = useState<Exclude<RoleName, 'Super Admin'>>('Admin');
  const [templateMatrix, setTemplateMatrix] = useState<PermissionMatrix>(
    getDefaultPermissionsForRole('Admin')
  );

  const [inviteSortKey, setInviteSortKey] = useState('');
  const [inviteSortDir, setInviteSortDir] = useState<SortDirection>('asc');
  const [checklistSortKey, setChecklistSortKey] = useState('');
  const [checklistSortDir, setChecklistSortDir] = useState<SortDirection>('asc');

  const pendingInvites = useMemo(
    () => invitesList.filter((inv) => inv.status !== 'claimed'),
    [invitesList]
  );

  const inviteSortOptions = useMemo<SortOption<UserInvite>[]>(
    () => [
      { key: 'displayName', label: 'Nama Lengkap', getValue: (inv) => inv.displayName },
      { key: 'email', label: 'Email Google', getValue: (inv) => inv.email || '' },
      { key: 'phoneNumber', label: 'Nomor HP', getValue: (inv) => inv.phoneNumber || '' },
      { key: 'partnerCode', label: 'Kode Mitra', getValue: (inv) => inv.partnerCode || '' },
      { key: 'role', label: 'Role', getValue: (inv) => inv.role },
      {
        key: 'access',
        label: 'Cakupan Akses (Jumlah Modul)',
        getValue: (inv) => countAllowedModules(normalizePermissions(inv.permissions, inv.role)),
        defaultDirection: 'desc',
      },
      {
        key: 'status',
        label: 'Status Undangan',
        getValue: (inv) =>
          inv.status === 'active'
            ? 'Menunggu Persetujuan & Login'
            : inv.status === 'claimed'
            ? 'Disetujui & Aktif'
            : 'Nonaktif',
      },
      { key: 'notifiedAt', label: 'Tanggal Email Dikirim', getValue: (inv) => inv.notifiedAt || '', defaultDirection: 'desc' },
    ],
    []
  );

  const sortedInvites = useMemo(
    () =>
      sortRowsByOption(
        invitesList,
        inviteSortOptions.find((o) => o.key === inviteSortKey),
        inviteSortDir
      ),
    [invitesList, inviteSortOptions, inviteSortKey, inviteSortDir]
  );

  const currentRoleChecklists = useMemo(
    () =>
      roleChecklists
        .filter((c) => c.role === checklistRole)
        .sort((a, b) => (a.sortOrder || 99) - (b.sortOrder || 99)),
    [roleChecklists, checklistRole]
  );

  const checklistSortOptions = useMemo<SortOption<RoleChecklistItem>[]>(
    () => [
      { key: 'sortOrder', label: 'Urutan', getValue: (c) => Number(c.sortOrder) || 99 },
      { key: 'title', label: 'Judul Tugas / Ceklis', getValue: (c) => c.title },
      { key: 'category', label: 'Kategori', getValue: (c) => c.category || 'Operasional' },
      {
        key: 'moduleKey',
        label: 'Modul Terkait',
        getValue: (c) => ALL_MODULES.find((m) => m.key === c.moduleKey)?.label || c.moduleKey || '',
      },
      { key: 'required', label: 'Wajib / Opsional', getValue: (c) => (c.required ? 'Wajib' : 'Opsional') },
      { key: 'checked', label: 'Status Ceklis', getValue: (c) => (c.checked ? 1 : 0), defaultDirection: 'desc' },
      { key: 'description', label: 'Deskripsi', getValue: (c) => c.description || '' },
      { key: 'checkedBy', label: 'Diceklis Oleh', getValue: (c) => c.checkedBy || '' },
    ],
    []
  );

  const sortedRoleChecklists = useMemo(
    () =>
      sortRowsByOption(
        currentRoleChecklists,
        checklistSortOptions.find((o) => o.key === checklistSortKey),
        checklistSortDir
      ),
    [currentRoleChecklists, checklistSortOptions, checklistSortKey, checklistSortDir]
  );

  const activeInlineRoleMatrix = useMemo(() => {
    if (inlinePermRole === checklistRole && inlineRolePerms) {
      return inlineRolePerms;
    }
    return getEffectiveRoleTemplate(checklistRole);
  }, [checklistRole, inlinePermRole, inlineRolePerms, getEffectiveRoleTemplate]);

  const toggleMatrixCell = (
    matrix: PermissionMatrix,
    modKey: ModuleKey,
    action: PermissionAction
  ): PermissionMatrix => {
    const currentRow = matrix[modKey] || {
      view: false,
      create: false,
      edit: false,
      delete: false,
      approve: false,
      export: false,
      import: false,
    };
    const nextVal = !currentRow[action];
    const nextRow = { ...currentRow, [action]: nextVal };
    if (action !== 'view' && nextVal) {
      nextRow.view = true;
    }
    if (action === 'view' && !nextVal) {
      nextRow.create = false;
      nextRow.edit = false;
      nextRow.delete = false;
      nextRow.approve = false;
      nextRow.export = false;
      nextRow.import = false;
    }
    return {
      ...matrix,
      [modKey]: nextRow,
    };
  };

  const toggleWholeModule = (matrix: PermissionMatrix, modKey: ModuleKey): PermissionMatrix => {
    const row = matrix[modKey];
    const allChecked = ALL_ACTIONS.every((a) => Boolean(row?.[a.key]));
    const nextVal = !allChecked;
    return {
      ...matrix,
      [modKey]: {
        view: nextVal,
        create: nextVal,
        edit: nextVal,
        delete: nextVal,
        approve: nextVal,
        export: nextVal,
        import: nextVal,
      },
    };
  };

  const makeViewOnlyMatrix = (): PermissionMatrix => {
    const m = {} as PermissionMatrix;
    for (const mod of ALL_MODULES) {
      m[mod.key] = {
        view: true,
        create: false,
        edit: false,
        delete: false,
        approve: false,
        export: false,
        import: false,
      };
    }
    return m;
  };

  const makeEmptyMatrix = (): PermissionMatrix => {
    const m = {} as PermissionMatrix;
    for (const mod of ALL_MODULES) {
      m[mod.key] = {
        view: false,
        create: false,
        edit: false,
        delete: false,
        approve: false,
        export: false,
        import: false,
      };
    }
    return m;
  };

  const buildInviteShareDraft = (params: {
    inviteId: string;
    email: string;
    username?: string;
    initialPassword?: string;
    phoneNumber?: string;
    partnerCode?: string;
    displayName: string;
    role: RoleName;
    workspaceName?: string;
    isIsolated?: boolean;
    subscriptionStartDate?: string;
    subscriptionEndDate?: string;
    permissions: PermissionMatrix;
  }) => {
    const allowedMods = ALL_MODULES.filter((m) => params.permissions[m.key]?.view).map((m) => `- ${m.label}`);
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const workspaceLabel = params.isIsolated
      ? `Akun Super Admin Mitra: ${params.workspaceName || params.displayName}`
      : settings.farmName;
    const subscriptionLine =
      params.isIsolated && (params.subscriptionStartDate || params.subscriptionEndDate)
        ? `Masa Berlangganan: ${params.subscriptionStartDate || 'Sekarang'} s.d. ${
            params.subscriptionEndDate || 'Tanpa batas waktu'
          }`
        : '';
    const subject = `[${settings.farmName}] Informasi Akses ${
      params.isIsolated ? 'Super Admin Mitra' : `Akun (${params.role})`
    }`;
    const hasSyntheticEmail = isInternalPlaceholderEmail(params.email);
    const loginIdLabel = params.username
      ? params.username
      : hasSyntheticEmail
      ? formatLoginIdentityDisplay(params.email, params.username).replace(/^@/, '')
      : params.email;
    const loginOptions = [
      params.username
        ? `- Username Login: ${params.username}`
        : params.email && !hasSyntheticEmail
        ? `- Email Login: ${params.email}`
        : '',
      params.initialPassword
        ? `- Password Awal: ${params.initialPassword} (Segera ganti di menu Edit Profil setelah masuk)`
        : '',
      params.phoneNumber ? `- Nomor HP (Login Langsung): ${params.phoneNumber}` : '',
      params.partnerCode ? `- Kode Mitra (Login Langsung): ${params.partnerCode}` : '',
    ].filter(Boolean);
    const body = [
      `Halo ${params.displayName},`,
      '',
      `${userAccount?.displayName || 'Super Admin'} (${userAccount?.role || 'Pengelola'}) telah mendaftarkan akses Anda di sistem FARMO HUB.`,
      '',
      `Role yang diberikan: ${params.role}${params.isIsolated ? ' (Workspace Mitra Mandiri)' : ''}`,
      `Lingkup Data: ${workspaceLabel}`,
      subscriptionLine,
      '',
      `Identitas Login Terdaftar:`,
      ...loginOptions,
      params.isIsolated
        ? 'Catatan: Pencatatan transaksi, panen, stok, laporan, dan master data Anda sepenuhnya terpisah dan tidak terhubung dengan data utama maupun mitra lain.'
        : '',
      `Fitur/Modul yang diizinkan:`,
      ...allowedMods,
      '',
      `Langkah Masuk:`,
      `1. Buka aplikasi: ${origin}`,
      params.initialPassword
        ? `2. Pilih tab "Email / Pass", masukkan ${params.username ? `username "${loginIdLabel}"` : `email "${params.email}"`} beserta password di atas, lalu klik "Masuk Tanpa Google".`
        : params.partnerCode
        ? `2. Pilih tab "Kode Mitra" lalu masukkan kode "${params.partnerCode}" (atau tab "Nomor HP"), lalu klik "Masuk Langsung Tanpa Google".`
        : params.phoneNumber
        ? `2. Pilih tab "Nomor HP" lalu masukkan nomor "${params.phoneNumber}", lalu klik "Masuk Langsung Tanpa Google".`
        : `2. Klik "Sign in with Google" menggunakan email ${params.email} lalu konfirmasi akses.`,
      '',
      `Salam,`,
      `FARMO HUB · ${settings.farmName}`,
    ]
      .filter((line, i, arr) => !(line === '' && arr[i - 1] === ''))
      .join('\n');
    return {
      ...params,
      subject,
      body,
    };
  };

  const handleOpenAddUser = () => {
    setShowInvitePassword(false);
    setEmailAuthGuideBanner(false);
    setInviteForm({
      email: '',
      password: '',
      phoneNumber: '',
      partnerCode: '',
      displayName: '',
      role: 'Admin',
      workspaceMode: 'shared',
      workspaceName: '',
      subscriptionStartDate: '',
      subscriptionEndDate: '',
      permissions: getEffectiveRoleTemplate('Admin'),
    });
    setInviteOpen(true);
  };

  const handleOpenAddPartnerAdmin = () => {
    setShowInvitePassword(false);
    setEmailAuthGuideBanner(false);
    const todayIso = getLocalIsoDate();
    setInviteForm({
      email: '',
      password: '',
      phoneNumber: '',
      partnerCode: generatePartnerCode('Mitra'),
      displayName: '',
      role: 'Super Admin',
      workspaceMode: 'isolated',
      workspaceName: '',
      subscriptionStartDate: todayIso,
      subscriptionEndDate: addMonthsToIsoDate(todayIso, 1),
      permissions: createFullPermissions(),
    });
    setInviteOpen(true);
  };

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    const isPartnerInvite = inviteForm.role === 'Super Admin' || inviteForm.workspaceMode === 'isolated';
    if (!isSuperAdmin && (!canManagePartnerAdmins || !isPartnerInvite)) return;

    if (!inviteForm.displayName.trim()) {
      pushToast('warning', 'Nama Pengguna wajib diisi.');
      return;
    }
    if (!inviteForm.email.trim() && !inviteForm.phoneNumber.trim() && !inviteForm.partnerCode.trim()) {
      pushToast('warning', 'Isi minimal satu identitas login: Email / Username, Nomor HP, atau Kode Mitra.');
      return;
    }
    if (inviteForm.password && inviteForm.password.length < 6) {
      pushToast('warning', 'Password login minimal 6 karakter.');
      return;
    }
    if (inviteForm.password && !inviteForm.email.trim()) {
      pushToast('warning', 'Email atau Username wajib diisi jika menetapkan Password.');
      return;
    }
    if (inviteForm.email.trim() && !inviteForm.email.includes('@') && !inviteForm.password) {
      pushToast('warning', 'Login menggunakan Username (tanpa Email) wajib diberi Password minimal 6 karakter.');
      return;
    }
    if (isPartnerInvite && !inviteForm.workspaceName.trim()) {
      pushToast('warning', 'Nama Usaha / Workspace Mitra wajib diisi untuk Akun Super Admin Mitra.');
      return;
    }
    if (
      isPartnerInvite &&
      inviteForm.subscriptionStartDate &&
      inviteForm.subscriptionEndDate &&
      inviteForm.subscriptionEndDate < inviteForm.subscriptionStartDate
    ) {
      pushToast('warning', 'Tanggal Berakhir Berlangganan tidak boleh lebih awal dari Tanggal Mulai.');
      return;
    }
    setSaving(true);
    setEmailAuthGuideBanner(false);
    try {
      const effectivePerms = clampMatrixToActor(
        normalizePermissions(inviteForm.permissions, inviteForm.role)
      );
      const res = await inviteOrUpdateUser(
        {
          email: inviteForm.email,
          password: inviteForm.password,
          authMode: inviteForm.password ? 'email_password' : undefined,
          phoneNumber: inviteForm.phoneNumber,
          partnerCode: inviteForm.partnerCode,
          displayName: inviteForm.displayName,
          role: inviteForm.role,
          workspaceMode: isPartnerInvite ? 'isolated' : 'same',
          workspaceName: inviteForm.workspaceName.trim(),
          subscriptionStartDate: isPartnerInvite ? inviteForm.subscriptionStartDate : '',
          subscriptionEndDate: isPartnerInvite ? inviteForm.subscriptionEndDate : '',
          permissions: effectivePerms,
        },
        userAccount
      );
      const displayPhone = res.normalizedPhone ? formatPhoneDisplay(res.normalizedPhone) : '';
      const identityLabel =
        (res.username ? `@${res.username}` : '') ||
        res.email ||
        res.partnerCode ||
        displayPhone ||
        inviteForm.displayName.trim();
      pushToast(
        'success',
        res.mode === 'updated_existing_user'
          ? `Akun ${identityLabel} diperbarui & diaktifkan langsung.`
          : res.mode === 'created_email_password'
          ? `Akun Email/Password ${identityLabel} aktif & siap digunakan tanpa Google.`
          : isPartnerInvite
          ? `Super Admin Mitra ${identityLabel} terdaftar dan siap digunakan.`
          : `Akun ${identityLabel} ditambahkan dan siap masuk langsung.`
      );
      const transientPassword = inviteForm.password || undefined;
      setInviteOpen(false);
      await refreshAllData();
      if (res.mode === 'invited' || res.mode === 'created_email_password') {
        setSharePromptTarget(
          buildInviteShareDraft({
            inviteId: res.inviteId,
            email: res.email,
            username: res.username || undefined,
            initialPassword: transientPassword,
            phoneNumber: displayPhone,
            partnerCode: res.partnerCode,
            displayName: inviteForm.displayName.trim(),
            role: inviteForm.role,
            workspaceName: inviteForm.workspaceName.trim(),
            isIsolated: isPartnerInvite,
            subscriptionStartDate: isPartnerInvite ? inviteForm.subscriptionStartDate : undefined,
            subscriptionEndDate: isPartnerInvite ? inviteForm.subscriptionEndDate : undefined,
            permissions: effectivePerms,
          })
        );
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Terjadi kesalahan saat menyimpan akun.';
      if (rawMsg.startsWith('EMAIL_AUTH_DISABLED::')) {
        setEmailAuthGuideBanner(true);
        pushToast('error', 'Provider Email/Password Belum Aktif', rawMsg.replace('EMAIL_AUTH_DISABLED::', ''));
      } else {
        pushToast('error', 'Gagal menyimpan pengguna', rawMsg);
      }
    } finally {
      setSaving(false);
    }
  };

  const openEditUser = (u: UserAccount) => {
    setEditUserTarget(u);
    setEditUserForm({
      displayName: u.displayName,
      phoneNumber: u.phoneNumber || '',
      partnerCode: u.partnerCode || '',
      role: u.role,
      status: u.status,
      workspaceName: u.workspaceName || '',
      subscriptionStartDate: u.subscriptionStartDate || '',
      subscriptionEndDate: u.subscriptionEndDate || '',
      permissions: normalizePermissions(u.permissions, u.role),
    });
  };

  const handleSaveUserEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount || !editUserTarget || !editUserForm) return;
    if (!canManageTargetUser(editUserTarget)) return;
    const isolated = isIsolatedTenant(editUserTarget);
    if (
      isolated &&
      editUserForm.subscriptionStartDate &&
      editUserForm.subscriptionEndDate &&
      editUserForm.subscriptionEndDate < editUserForm.subscriptionStartDate
    ) {
      pushToast('warning', 'Tanggal Berakhir Berlangganan tidak boleh lebih awal dari Tanggal Mulai.');
      return;
    }
    setSaving(true);
    try {
      await updateExistingUserAccess(
        editUserTarget,
        {
          displayName: editUserForm.displayName,
          phoneNumber: editUserForm.phoneNumber,
          partnerCode: editUserForm.partnerCode,
          role: editUserForm.role,
          status: editUserForm.status,
          workspaceName: isolated ? editUserForm.workspaceName : undefined,
          subscriptionStartDate: isolated ? editUserForm.subscriptionStartDate : undefined,
          subscriptionEndDate: isolated ? editUserForm.subscriptionEndDate : undefined,
          permissions: clampMatrixToActor(editUserForm.permissions),
        },
        userAccount
      );
      const label =
        formatLoginIdentityDisplay(editUserTarget.email, editUserTarget.username) ||
        editUserTarget.displayName;
      pushToast('success', `Hak akses ${label} diperbarui.`);
      setEditUserTarget(null);
      setEditUserForm(null);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal memperbarui pengguna', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleQuickStatus = async (u: UserAccount) => {
    if (!userAccount || u.uid === userAccount.uid) return;
    const isPartnerAdmin = u.role === 'Super Admin' && isIsolatedTenant(u);
    if (u.role === 'Super Admin' && !isPartnerAdmin) return;
    if (!canManageTargetUser(u)) return;
    setSaving(true);
    const nextStatus = u.status === 'active' ? 'inactive' : 'active';
    try {
      await updateExistingUserAccess(
        u,
        {
          displayName: u.displayName,
          phoneNumber: u.phoneNumber || '',
          partnerCode: u.partnerCode || '',
          role: u.role,
          status: nextStatus,
          workspaceName: isPartnerAdmin ? u.workspaceName : undefined,
          subscriptionStartDate: isPartnerAdmin ? u.subscriptionStartDate : undefined,
          subscriptionEndDate: isPartnerAdmin ? u.subscriptionEndDate : undefined,
          permissions: normalizePermissions(u.permissions, u.role),
        },
        userAccount
      );
      const label = formatLoginIdentityDisplay(u.email, u.username) || u.displayName;
      pushToast(
        'success',
        nextStatus === 'active' ? `Akun ${label} diaktifkan.` : `Akun ${label} dinonaktifkan.`
      );
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal mengubah status akun', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveUser = async () => {
    if (!userAccount || !deleteUserTarget || !canManageTargetUser(deleteUserTarget)) return;
    setSaving(true);
    try {
      const label =
        formatLoginIdentityDisplay(deleteUserTarget.email, deleteUserTarget.username) ||
        deleteUserTarget.displayName;
      await removeUserAccess(deleteUserTarget, userAccount);
      pushToast('success', `Akun pengguna ${label} telah dihapus.`);
      setDeleteUserTarget(null);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus akun pengguna', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const openEditInvite = (inv: UserInvite) => {
    setEditInviteTarget(inv);
    setEditInviteForm({
      displayName: inv.displayName,
      phoneNumber: inv.phoneNumber || '',
      partnerCode: inv.partnerCode || '',
      role: inv.role,
      status: inv.status,
      workspaceName: inv.workspaceName || '',
      subscriptionStartDate: inv.subscriptionStartDate || '',
      subscriptionEndDate: inv.subscriptionEndDate || '',
      permissions: normalizePermissions(inv.permissions, inv.role),
    });
  };

  const handleSaveInviteEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount || !editInviteTarget || !editInviteForm) return;
    if (!canManageTargetInvite(editInviteTarget)) return;
    const isolated = isIsolatedTenant(editInviteTarget);
    if (
      isolated &&
      editInviteForm.subscriptionStartDate &&
      editInviteForm.subscriptionEndDate &&
      editInviteForm.subscriptionEndDate < editInviteForm.subscriptionStartDate
    ) {
      pushToast('warning', 'Tanggal Berakhir Berlangganan tidak boleh lebih awal dari Tanggal Mulai.');
      return;
    }
    setSaving(true);
    try {
      await updateInviteAccess(
        editInviteTarget,
        {
          displayName: editInviteForm.displayName,
          phoneNumber: editInviteForm.phoneNumber,
          partnerCode: editInviteForm.partnerCode,
          role: editInviteForm.role,
          status: editInviteForm.status,
          workspaceName: isolated ? editInviteForm.workspaceName : undefined,
          subscriptionStartDate: isolated ? editInviteForm.subscriptionStartDate : undefined,
          subscriptionEndDate: isolated ? editInviteForm.subscriptionEndDate : undefined,
          permissions: clampMatrixToActor(editInviteForm.permissions),
        },
        userAccount
      );
      pushToast(
        'success',
        `Akses undangan ${formatLoginIdentityDisplay(editInviteTarget.email, editInviteTarget.username) || editInviteForm.partnerCode || editInviteForm.phoneNumber || editInviteTarget.displayName} diperbarui.`
      );
      setEditInviteTarget(null);
      setEditInviteForm(null);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal memperbarui undangan', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveInvite = async () => {
    if (!userAccount || !deleteInviteTarget || !canManageTargetInvite(deleteInviteTarget)) return;
    setSaving(true);
    try {
      const label =
        formatLoginIdentityDisplay(deleteInviteTarget.email, deleteInviteTarget.username) ||
        deleteInviteTarget.partnerCode ||
        deleteInviteTarget.phoneNumber ||
        deleteInviteTarget.displayName;
      await removeInvite(deleteInviteTarget, userAccount);
      pushToast('success', `Undangan ${label} berhasil dihapus.`);
      setDeleteInviteTarget(null);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus undangan', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleWorkspaceQuickStatus = async (ws: WorkspaceRecord) => {
    if (!userAccount || !canManagePartnerAdmins) return;
    setSaving(true);
    const nextStatus = ws.status === 'active' ? 'inactive' : 'active';
    try {
      await togglePartnerWorkspaceStatus(ws, nextStatus, userAccount);
      pushToast(
        'success',
        nextStatus === 'active'
          ? `Workspace mitra "${ws.workspaceName}" diaktifkan.`
          : `Workspace mitra "${ws.workspaceName}" dinonaktifkan.`
      );
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal mengubah status workspace mitra', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleRemoveWorkspace = async () => {
    if (!userAccount || !deleteWorkspaceTarget || !canManagePartnerAdmins) return;
    setSaving(true);
    try {
      await removePartnerWorkspace(deleteWorkspaceTarget, userAccount);
      pushToast('success', `Workspace mitra "${deleteWorkspaceTarget.workspaceName}" telah dihapus.`);
      setDeleteWorkspaceTarget(null);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus workspace mitra', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleOpenRoleTemplates = () => {
    setTemplateRole('Admin');
    setTemplateMatrix(getEffectiveRoleTemplate('Admin'));
    setRoleTemplateOpen(true);
  };

  const handleSaveRoleTemplate = async () => {
    if (!userAccount || !isSuperAdmin) return;
    setSaving(true);
    try {
      const rId = `role_${templateRole.toLowerCase().replace(/\s+/g, '_')}`;
      const normalized = clampMatrixToActor(normalizePermissions(templateMatrix, templateRole));
      await setDoc(tenantDoc(userAccount, 'roles', rId), {
        name: templateRole,
        description: `Matriks hak akses default untuk role ${templateRole}`,
        permissions: normalized,
        updatedBy: userAccount.uid,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        user: userAccount,
        actionType: 'Ubah Template Role',
        module: 'users',
        targetId: rId,
        description: `Memperbarui matriks hak akses default untuk role ${templateRole}.`,
      });
      pushToast('success', `Template hak akses role ${templateRole} disimpan.`);
      setRoleTemplateOpen(false);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan template role', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveInlineRolePerms = async () => {
    if (!userAccount || !isSuperAdmin) return;
    setSaving(true);
    try {
      const rId = `role_${checklistRole.toLowerCase().replace(/\s+/g, '_')}`;
      const normalized = clampMatrixToActor(normalizePermissions(activeInlineRoleMatrix, checklistRole));
      await setDoc(tenantDoc(userAccount, 'roles', rId), {
        name: checklistRole,
        description: `Matriks hak akses default untuk role ${checklistRole}`,
        permissions: normalized,
        updatedBy: userAccount.uid,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        user: userAccount,
        actionType: 'Ubah Ceklis Akses Role',
        module: 'users',
        targetId: rId,
        description: `Memperbarui ceklis fitur & hak akses role ${checklistRole}.`,
      });
      pushToast('success', `Hak akses fitur untuk role ${checklistRole} disimpan.`);
      setInlineRolePerms(null);
      setInlinePermRole(null);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan ceklis akses role', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveChecklistItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount || !isSuperAdmin) return;
    if (!checklistForm.title.trim()) {
      pushToast('warning', 'Judul item ceklis wajib diisi.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        role: checklistForm.role,
        title: checklistForm.title.trim(),
        category: checklistForm.category.trim() || 'Operasional',
        description: checklistForm.description.trim(),
        ...(checklistForm.moduleKey ? { moduleKey: checklistForm.moduleKey } : {}),
        required: checklistForm.required,
        sortOrder: Number(checklistForm.sortOrder) || 1,
      };
      if (editingChecklist) {
        await updateDoc(tenantDoc(userAccount, 'roleChecklists', editingChecklist.id), {
          ...payload,
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Edit Ceklis Role',
          module: 'users',
          targetId: editingChecklist.id,
          description: `Memperbarui item ceklis role ${checklistForm.role}: ${checklistForm.title}.`,
        });
        pushToast('success', 'Item ceklis role diperbarui.');
      } else {
        const id = makeId('chk');
        await setDoc(tenantDoc(userAccount, 'roleChecklists', id), {
          ...payload,
          checked: false,
          createdBy: userAccount.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Tambah Ceklis Role',
          module: 'users',
          targetId: id,
          description: `Menambahkan item ceklis baru untuk role ${checklistForm.role}: ${checklistForm.title}.`,
        });
        pushToast('success', 'Item ceklis role ditambahkan.');
      }
      setChecklistModalOpen(false);
      setEditingChecklist(null);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan item ceklis', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleChecklistItem = async (item: RoleChecklistItem) => {
    if (!userAccount) return;
    const nextChecked = !item.checked;
    try {
      await updateDoc(tenantDoc(userAccount, 'roleChecklists', item.id), {
        checked: nextChecked,
        checkedBy: nextChecked ? userAccount.displayName || userAccount.email : '',
        checkedAt: nextChecked ? new Date().toISOString() : '',
        updatedAt: serverTimestamp(),
      });
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal memperbarui status ceklis', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDeleteChecklistItem = async () => {
    if (!userAccount || !isSuperAdmin || !deleteChecklistTarget) return;
    setSaving(true);
    try {
      await deleteDoc(tenantDoc(userAccount, 'roleChecklists', deleteChecklistTarget.id));
      await writeAuditLog({
        user: userAccount,
        actionType: 'Hapus Ceklis Role',
        module: 'users',
        targetId: deleteChecklistTarget.id,
        beforeSummary: `${deleteChecklistTarget.role} · ${deleteChecklistTarget.title}`,
        description: `Menghapus item ceklis role ${deleteChecklistTarget.role}: ${deleteChecklistTarget.title}.`,
      });
      pushToast('success', 'Item ceklis dihapus.');
      setDeleteChecklistTarget(null);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus item ceklis', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleSeedChecklistDefaults = async () => {
    if (!userAccount || !isSuperAdmin) return;
    setSaving(true);
    try {
      const added = await seedDefaultRoleChecklists(userAccount.uid, getEffectiveTenantId(userAccount));
      if (added > 0) {
        pushToast('success', `${added} item ceklis default ditambahkan.`);
        await refreshAllData();
      } else {
        pushToast('info', 'Daftar ceklis sudah terisi sebelumnya.');
      }
    } catch (err) {
      pushToast('error', 'Gagal memuat template ceklis default', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const renderPermissionGrid = (
    matrix: PermissionMatrix,
    onChange: (next: PermissionMatrix) => void,
    disabled = false,
    roleForTemplate?: RoleName
  ) => (
    <div className="space-y-2">
      {!disabled && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          {roleForTemplate && roleForTemplate !== 'Super Admin' && (
            <button
              type="button"
              onClick={() => onChange(getEffectiveRoleTemplate(roleForTemplate))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#EDF2EE] dark:bg-[#122A21] font-medium hover:opacity-85"
            >
              <Shield className="w-3 h-3" />
              Terapkan Template {roleForTemplate}
            </button>
          )}
          <button
            type="button"
            onClick={() => onChange(clampMatrixToActor(makeViewOnlyMatrix()))}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#DCE5DE] dark:border-[#1E3D31] font-medium hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
          >
            Lihat Saja (Semua Modul)
          </button>
          <button
            type="button"
            onClick={() => onChange(clampMatrixToActor(createFullPermissions()))}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#DCE5DE] dark:border-[#1E3D31] font-medium hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
          >
            <CheckSquare className="w-3 h-3" />
            {isRestrictedPartnerAdmin ? 'Centang Sesuai Izin Anda' : 'Centang Semua'}
          </button>
          <button
            type="button"
            onClick={() => onChange(makeEmptyMatrix())}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#DCE5DE] dark:border-[#1E3D31] text-red-600 dark:text-red-400 font-medium hover:bg-red-50 dark:hover:bg-red-950/30"
          >
            Kosongkan
          </button>
        </div>
      )}

      <div className="border border-[#DCE5DE] dark:border-[#1E3D31] rounded-xl overflow-x-auto max-h-[340px]">
        <table className="w-full text-xs">
          <thead className="bg-[#EDF2EE] dark:bg-[#122A21] sticky top-0 z-10">
            <tr>
              <th className="px-3 py-2 text-left">Modul</th>
              {ALL_ACTIONS.map((a) => (
                <th key={a.key} className="px-2 py-2 text-center">
                  {a.label}
                </th>
              ))}
              {!disabled && <th className="px-2 py-2 text-center">Semua</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
            {ALL_MODULES.map((m) => {
              const allRowChecked = ALL_ACTIONS.every((a) => Boolean(matrix[m.key]?.[a.key]));
              return (
                <tr key={m.key} className="hover:bg-[#F6F8F6] dark:hover:bg-[#122A21]/60">
                  <td className="px-3 py-1.5 font-medium whitespace-nowrap">
                    <span>{m.label}</span>
                    <span className="ml-1.5 text-[10px] text-[#4A6357] dark:text-[#98B4A6]">
                      ({m.group})
                    </span>
                  </td>
                  {ALL_ACTIONS.map((a) => {
                    const actionLockedByScope =
                      isRestrictedPartnerAdmin && !hasUserPermission(userAccount, m.key, a.key);
                    return (
                      <td key={a.key} className="px-2 py-1.5 text-center">
                        <input
                          type="checkbox"
                          disabled={disabled || actionLockedByScope}
                          checked={Boolean(matrix[m.key]?.[a.key])}
                          onChange={() => onChange(clampMatrixToActor(toggleMatrixCell(matrix, m.key, a.key)))}
                          className="w-3.5 h-3.5 accent-[#0C3B2E] cursor-pointer disabled:cursor-not-allowed disabled:opacity-40"
                        />
                      </td>
                    );
                  })}
                  {!disabled && (
                    <td className="px-2 py-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => onChange(clampMatrixToActor(toggleWholeModule(matrix, m.key)))}
                        className="px-1.5 py-0.5 rounded bg-[#EDF2EE] dark:bg-[#122A21] text-[10px] font-semibold hover:opacity-80"
                      >
                        {allRowChecked ? 'Hapus' : 'Penuh'}
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );

  const renderSubscriptionFields = (params: {
    startDate: string;
    endDate: string;
    onChange: (nextStart: string, nextEnd: string) => void;
  }) => {
    const evalSub = evaluateSubscriptionPeriod(params.startDate, params.endDate);
    return (
      <div className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#10241C] dark:text-[#ECF3EE]">
            <Calendar className="w-3.5 h-3.5 text-[#0C3B2E] dark:text-[#6D9773]" />
            <span>Periode Langganan Otomatis (Aktif / Nonaktif)</span>
          </div>
          <span
            className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
              evalSub.isAccessAllowed
                ? 'bg-[#EDF2EE] dark:bg-[#0D1F18] text-[#0C3B2E] dark:text-[#84B38B]'
                : 'bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400'
            }`}
          >
            {evalSub.label}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block font-medium mb-1">Tanggal Mulai Berlangganan</label>
            <input
              type="date"
              value={params.startDate}
              onChange={(e) => params.onChange(e.target.value, params.endDate)}
              className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Tanggal Berakhir Berlangganan</label>
            <input
              type="date"
              value={params.endDate}
              onChange={(e) => params.onChange(params.startDate, e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-[#4A6357] dark:text-[#98B4A6] mr-1">Durasi Cepat:</span>
          {[
            { label: '+1 Bln', months: 1 },
            { label: '+3 Bln', months: 3 },
            { label: '+6 Bln', months: 6 },
            { label: '+1 Thn', months: 12 },
          ].map((preset) => (
            <button
              key={preset.months}
              type="button"
              onClick={() => {
                const base = params.startDate || getLocalIsoDate();
                params.onChange(base, addMonthsToIsoDate(base, preset.months));
              }}
              className="px-2 py-1 rounded-lg bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] font-semibold hover:bg-[#EDF2EE] dark:hover:bg-[#1E3D31]/50"
            >
              {preset.label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => params.onChange('', '')}
            className="px-2 py-1 rounded-lg bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] text-[#4A6357] dark:text-[#98B4A6] font-medium hover:bg-[#EDF2EE] dark:hover:bg-[#1E3D31]/50"
          >
            Tanpa Batas
          </button>
        </div>
        <p className="text-[10px] text-[#4A6357] dark:text-[#98B4A6]">
          Sistem mengaktifkan akses mitra otomatis saat memasuki rentang tanggal ini dan menangguhkannya otomatis setelah tanggal berakhir lewat.
        </p>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className={`grid grid-cols-1 gap-4 ${canManagePartnerAdmins ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'}`}>
        <StatCard
          label="Pengguna Aktif"
          value={`${usersList.filter((u) => u.status === 'active').length}`}
          tone="positive"
        />
        <StatCard
          label="Pengguna Nonaktif"
          value={`${usersList.filter((u) => u.status !== 'active').length}`}
          tone="warning"
        />
        <StatCard
          label="Menunggu Login Pertama"
          value={`${pendingInvites.filter((i) => i.status === 'active').length}`}
          tone="gold"
        />
        {canManagePartnerAdmins && (
          <StatCard
            label="Akun Mitra Terdaftar"
            value={`${partnerUsersList.length}`}
            subtext="Workspace terisolasi · dikelola Super Admin"
            tone="neutral"
          />
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-[#DCE5DE] dark:border-[#1E3D31] pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('users')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'users'
              ? 'bg-[#0C3B2E] text-white dark:bg-[#6D9773] dark:text-[#07130F]'
              : 'bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] text-[#4A6357] dark:text-[#98B4A6]'
          }`}
        >
          <Shield className="w-3.5 h-3.5" />
          Pengguna &amp; Workspace Mitra
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('checklists')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'checklists'
              ? 'bg-[#0C3B2E] text-white dark:bg-[#6D9773] dark:text-[#07130F]'
              : 'bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] text-[#4A6357] dark:text-[#98B4A6]'
          }`}
        >
          <ListChecks className="w-3.5 h-3.5" />
          Ceklis Item per Role ({roleChecklists.length})
        </button>
      </div>

      {!isSuperAdmin && !canManagePartnerAdmins && (
        <div className="flex items-start gap-2.5 p-4 rounded-2xl bg-[#EDF2EE] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs text-[#4A6357] dark:text-[#98B4A6]">
          <Info className="w-4 h-4 text-[#0C3B2E] dark:text-[#6D9773] shrink-0 mt-0.5" />
          <span>
            Anda melihat daftar pengguna dengan akses baca saja. Penambahan, penghapusan, dan perubahan hak akses akun hanya dapat dilakukan oleh <strong>Super Admin</strong>.
          </span>
        </div>
      )}

      {!isSuperAdmin && canManagePartnerAdmins && (
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-[#EDF2EE] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs text-[#4A6357] dark:text-[#98B4A6]">
          <div className="flex items-start gap-2.5 min-w-0">
            <Building2 className="w-4 h-4 text-[#0C3B2E] dark:text-[#6D9773] shrink-0 mt-0.5" />
            <span>
              Sebagai <strong>Pengelola</strong>, Anda dapat menambahkan dan mengatur status aktif/nonaktif <strong>Akun Super Admin Mitra</strong> dengan workspace terisolasi.
            </span>
          </div>
          <button
            type="button"
            onClick={handleOpenAddPartnerAdmin}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold hover:opacity-90 whitespace-nowrap shrink-0"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Tambah Akun Mitra
          </button>
        </div>
      )}

      {activeTab === 'users' && (
        <>
          {canManagePartnerAdmins && (
            <div className="ios-glass-card rounded-2xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-[#0C3B2E] dark:text-[#6D9773]" />
                    Akun Super Admin Mitra (Workspace Terisolasi)
                  </h3>
                  <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
                    Setiap mitra memiliki pencatatan mandiri serta status akses Aktif/Nonaktif yang dikelola langsung oleh Super Admin.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleOpenAddPartnerAdmin}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold hover:opacity-90 whitespace-nowrap shrink-0"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Tambah Akun Mitra
                </button>
              </div>
              {partnerUsersList.length === 0 && workspacesList.length === 0 ? (
                <p className="text-xs text-[#4A6357] dark:text-[#98B4A6] py-3 border-t border-[#DCE5DE] dark:border-[#1E3D31]">
                  Belum ada Akun Super Admin Mitra. Klik &quot;Tambah Akun Mitra&quot; untuk mendaftarkan mitra baru.
                </p>
              ) : (
                <div className="overflow-x-auto border-t border-[#DCE5DE] dark:border-[#1E3D31] pt-2">
                  <table className="w-full text-xs">
                    <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
                      <tr>
                        <th className="px-3 py-2 text-left">Pengguna Mitra</th>
                        <th className="px-3 py-2 text-left">Workspace Mitra</th>
                        <th className="px-3 py-2 text-left">Periode Langganan</th>
                        <th className="px-3 py-2 text-left">Hak Akses Modul</th>
                        <th className="px-3 py-2 text-left">Status Akses</th>
                        <th className="px-3 py-2 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
                      {partnerUsersList.map((p) => {
                        const tid = getEffectiveTenantId(p);
                        const subEval = evaluateSubscriptionPeriod(
                          p.subscriptionStartDate,
                          p.subscriptionEndDate
                        );
                        const isManualActive = p.status === 'active';
                        const isEffectiveActive = isManualActive && subEval.isAccessAllowed;
                        return (
                          <tr key={p.uid} className="hover:bg-[#F6F8F6] dark:hover:bg-[#122A21]/60">
                            <td className="px-3 py-2">
                              <p className="font-semibold">{p.displayName}</p>
                              <p className="text-[#4A6357] dark:text-[#98B4A6]">
                                {formatLoginIdentityDisplay(p.email, p.username)}
                              </p>
                              {(p.phoneNumber || p.partnerCode || p.authMode) && (
                                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                  {p.authMode === 'email_password' && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#EDF2EE] dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] text-[10px] font-semibold text-[#0C3B2E] dark:text-[#84B38B]">
                                      <Lock className="w-2.5 h-2.5" />
                                      Email/Pass
                                    </span>
                                  )}
                                  {p.phoneNumber && (
                                    <span className="inline-flex items-center gap-1 text-[10px] text-[#4A6357] dark:text-[#98B4A6]">
                                      <Phone className="w-2.5 h-2.5" />
                                      {p.phoneNumber}
                                    </span>
                                  )}
                                  {p.partnerCode && (
                                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#EDF2EE] dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums text-[10px] font-semibold text-[#0C3B2E] dark:text-[#84B38B]">
                                      <KeyRound className="w-2.5 h-2.5" />
                                      {p.partnerCode}
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-2">
                              <p className="font-semibold text-[#0C3B2E] dark:text-[#84B38B]">
                                {p.workspaceName || p.displayName}
                              </p>
                              <p className="text-[10px] tabular-nums text-[#4A6357] dark:text-[#98B4A6]">
                                ID: {tid}
                              </p>
                            </td>
                            <td className="px-3 py-2 space-y-1">
                              {subEval.hasSubscriptionWindow ? (
                                <>
                                  <p className="text-[11px] tabular-nums text-[#10241C] dark:text-[#ECF3EE]">
                                    {subEval.startDate || '-'} s.d. {subEval.endDate || '∞'}
                                  </p>
                                  <span
                                    className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                      subEval.isAccessAllowed
                                        ? 'bg-[#EDF2EE] dark:bg-[#122A21] text-[#0C3B2E] dark:text-[#84B38B]'
                                        : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                                    }`}
                                  >
                                    {subEval.label}
                                  </span>
                                </>
                              ) : (
                                <span className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                                  Tanpa Batas
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-[#4A6357] dark:text-[#98B4A6]">
                              {p.restrictedToGrantedModules
                                ? `${countAllowedModules(normalizePermissions(p.permissions, p.role))}/${ALL_MODULES.length} modul`
                                : `Penuh (${ALL_MODULES.length}/${ALL_MODULES.length} modul)`}
                            </td>
                            <td className="px-3 py-2">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-lg text-[11px] font-semibold ${
                                  isEffectiveActive
                                    ? 'bg-[#EDF2EE] dark:bg-[#122A21] text-[#0C3B2E] dark:text-[#84B38B]'
                                    : 'bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400'
                                }`}
                              >
                                {!isManualActive
                                  ? 'Nonaktif (Manual)'
                                  : subEval.state === 'expired'
                                  ? 'Berakhir (Otomatis)'
                                  : subEval.state === 'upcoming'
                                  ? 'Belum Mulai'
                                  : 'Aktif'}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right">
                              <div className="inline-flex items-center justify-end gap-1">
                                {canInspectPartners && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void enterPartnerOverview({
                                        tenantId: tid,
                                        workspaceName: p.workspaceName || p.displayName,
                                        ownerName: p.displayName,
                                        partnerCode: p.partnerCode,
                                        status: p.status,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-[11px] font-semibold hover:opacity-90 whitespace-nowrap"
                                    title="Buka Overview Dashboard Mitra"
                                  >
                                    <Eye className="w-3 h-3" />
                                    Buka Overview
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openEditUser(p)}
                                  className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                                  title="Edit Workspace & Hak Akses Mitra"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => handleToggleQuickStatus(p)}
                                  className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21] disabled:opacity-50"
                                  title={p.status === 'active' ? 'Nonaktifkan Akun Mitra' : 'Aktifkan Akun Mitra'}
                                >
                                  {p.status === 'active' ? (
                                    <UserX className="w-3.5 h-3.5 text-[#BB8A52]" />
                                  ) : (
                                    <UserCheck className="w-3.5 h-3.5 text-[#6D9773]" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteUserTarget(p)}
                                  className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                                  title="Hapus Akun Mitra"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {workspacesList
                        .filter(
                          (ws) =>
                            ws.tenantId &&
                            ws.tenantId !== 'default' &&
                            !partnerUsersList.some((p) => getEffectiveTenantId(p) === ws.tenantId)
                        )
                        .map((ws) => {
                          const wsSubEval = evaluateSubscriptionPeriod(
                            ws.subscriptionStartDate,
                            ws.subscriptionEndDate
                          );
                          const wsManualActive = ws.status === 'active';
                          const wsEffectiveActive = wsManualActive && wsSubEval.isAccessAllowed;
                          return (
                            <tr key={ws.tenantId} className="hover:bg-[#F6F8F6] dark:hover:bg-[#122A21]/60">
                              <td className="px-3 py-2">
                                <p className="font-semibold">{ws.workspaceName}</p>
                                <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                                  Belum diklaim pengguna · {ws.partnerCode || ws.ownerPhone || ws.ownerEmail}
                                </p>
                              </td>
                              <td className="px-3 py-2">
                                <p className="font-semibold text-[#0C3B2E] dark:text-[#84B38B]">
                                  {ws.workspaceName}
                                </p>
                                <p className="text-[10px] tabular-nums text-[#4A6357] dark:text-[#98B4A6]">
                                  ID: {ws.tenantId}
                                </p>
                              </td>
                              <td className="px-3 py-2 space-y-1">
                                {wsSubEval.hasSubscriptionWindow ? (
                                  <>
                                    <p className="text-[11px] tabular-nums text-[#10241C] dark:text-[#ECF3EE]">
                                      {wsSubEval.startDate || '-'} s.d. {wsSubEval.endDate || '∞'}
                                    </p>
                                    <span
                                      className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                        wsSubEval.isAccessAllowed
                                          ? 'bg-[#EDF2EE] dark:bg-[#122A21] text-[#0C3B2E] dark:text-[#84B38B]'
                                          : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                                      }`}
                                    >
                                      {wsSubEval.label}
                                    </span>
                                  </>
                                ) : (
                                  <span className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                                    Tanpa Batas
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-[#4A6357] dark:text-[#98B4A6]">
                                Undangan Terdaftar
                              </td>
                              <td className="px-3 py-2">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded-lg text-[11px] font-semibold ${
                                    wsEffectiveActive
                                      ? 'bg-[#EDF2EE] dark:bg-[#122A21] text-[#0C3B2E] dark:text-[#84B38B]'
                                      : 'bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-400'
                                  }`}
                                >
                                  {!wsManualActive
                                    ? 'Nonaktif (Manual)'
                                    : wsSubEval.state === 'expired'
                                    ? 'Berakhir (Otomatis)'
                                    : wsSubEval.state === 'upcoming'
                                    ? 'Belum Mulai'
                                    : 'Aktif'}
                                </span>
                              </td>
                              <td className="px-3 py-2 text-right">
                                <div className="inline-flex items-center justify-end gap-1">
                                  {canInspectPartners && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void enterPartnerOverview({
                                          tenantId: ws.tenantId,
                                          workspaceName: ws.workspaceName,
                                          partnerCode: ws.partnerCode,
                                          status: ws.status,
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-[11px] font-semibold hover:opacity-90 whitespace-nowrap"
                                    >
                                      <Eye className="w-3 h-3" />
                                      Buka Overview
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => handleToggleWorkspaceQuickStatus(ws)}
                                    className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21] disabled:opacity-50"
                                    title={wsManualActive ? 'Nonaktifkan Workspace Mitra' : 'Aktifkan Workspace Mitra'}
                                  >
                                    {wsManualActive ? (
                                      <UserX className="w-3.5 h-3.5 text-[#BB8A52]" />
                                    ) : (
                                      <UserCheck className="w-3.5 h-3.5 text-[#6D9773]" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeleteWorkspaceTarget(ws)}
                                    className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                                    title="Hapus Workspace Mitra"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

      <DataTable
        data={usersList}
        searchPlaceholder="Cari nama, email, username, no HP, kode mitra, atau role..."
        searchFilter={(r, q) =>
          [r.displayName, r.email, r.username || '', r.phoneNumber || '', r.partnerCode || '', r.role].some((v) =>
            v.toLowerCase().includes(q)
          )
        }
        sortOptions={[
          { key: 'user', label: 'Nama Pengguna', getValue: (r) => r.displayName },
          { key: 'email', label: 'Email Google', getValue: (r) => r.email },
          { key: 'phoneNumber', label: 'Nomor HP', getValue: (r) => r.phoneNumber || '' },
          { key: 'partnerCode', label: 'Kode Mitra', getValue: (r) => r.partnerCode || '' },
          { key: 'role', label: 'Role', getValue: (r) => r.role },
          {
            key: 'access',
            label: 'Cakupan Akses (Modul)',
            getValue: (r) =>
              r.role === 'Super Admin' && !r.restrictedToGrantedModules
                ? ALL_MODULES.length
                : countAllowedModules(normalizePermissions(r.permissions, r.role)),
            defaultDirection: 'desc',
          },
          { key: 'status', label: 'Status Akun', getValue: (r) => (r.status === 'active' ? 'Aktif' : 'Nonaktif') },
        ]}
        headerExtra={
          isSuperAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleOpenRoleTemplates}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium hover:bg-[#EDF2EE] dark:hover:bg-[#122A21] whitespace-nowrap shrink-0"
              >
                <Shield className="w-3.5 h-3.5" />
                Template Matriks Role
              </button>
              <button
                type="button"
                onClick={handleOpenAddUser}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold hover:opacity-90 whitespace-nowrap shrink-0"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Tambah / Undang Pengguna
              </button>
            </div>
          )
        }
        columns={[
          {
            key: 'user',
            header: 'Pengguna',
            sortValue: (r) => r.displayName,
            render: (r) => (
              <div className="flex items-center gap-2.5">
                {r.photoURL ? (
                  <img
                    src={r.photoURL}
                    alt={r.displayName}
                    referrerPolicy="no-referrer"
                    className="w-7 h-7 rounded-lg object-cover shrink-0"
                  />
                ) : (
                  <div className="w-7 h-7 rounded-lg bg-[#6D9773] text-[#07130F] flex items-center justify-center text-[10px] font-bold shrink-0">
                    {r.displayName.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="text-xs min-w-0">
                  <p className="font-semibold truncate">{r.displayName}</p>
                  <p className="text-[#4A6357] dark:text-[#98B4A6] truncate">
                    {formatLoginIdentityDisplay(r.email, r.username)}
                  </p>
                  {r.authMode === 'email_password' && (
                    <span className="inline-flex items-center gap-1 mt-0.5 px-1.5 py-0.5 rounded bg-[#EDF2EE] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-[10px] font-semibold text-[#0C3B2E] dark:text-[#84B38B]">
                      <Lock className="w-2.5 h-2.5" />
                      Password Aktif
                    </span>
                  )}
                </div>
              </div>
            ),
          },
          {
            key: 'loginAccess',
            header: 'No. HP & Kode Mitra',
            sortValue: (r) => r.partnerCode || r.phoneNumber || '',
            render: (r) => (
              <div className="text-xs space-y-1">
                {r.phoneNumber ? (
                  <p className="flex items-center gap-1 text-[#10241C] dark:text-[#ECF3EE]">
                    <Phone className="w-3 h-3 text-[#6D9773] shrink-0" />
                    <span>{r.phoneNumber}</span>
                  </p>
                ) : (
                  <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">No. HP belum diatur</p>
                )}
                {r.partnerCode && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#EDF2EE] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums text-[10px] font-semibold text-[#0C3B2E] dark:text-[#84B38B]">
                    <KeyRound className="w-2.5 h-2.5" />
                    {r.partnerCode}
                  </span>
                )}
              </div>
            ),
          },
          {
            key: 'role',
            header: 'Role',
            sortValue: (r) => r.role,
            render: (r) => <span className="text-xs font-semibold">{r.role}</span>,
          },
          {
            key: 'access',
            header: 'Cakupan Akses',
            sortValue: (r) =>
              r.role === 'Super Admin'
                ? ALL_MODULES.length
                : countAllowedModules(normalizePermissions(r.permissions, r.role)),
            defaultSortDirection: 'desc',
            render: (r) => (
              <span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
                {r.role === 'Super Admin'
                  ? `Penuh (${ALL_MODULES.length}/${ALL_MODULES.length} modul)`
                  : `${countAllowedModules(normalizePermissions(r.permissions, r.role))}/${ALL_MODULES.length} modul`}
              </span>
            ),
          },
          {
            key: 'status',
            header: 'Status',
            sortValue: (r) => (r.status === 'active' ? 'Aktif' : 'Nonaktif'),
            render: (r) => (
              <span
                className={`text-xs font-semibold ${
                  r.status === 'active'
                    ? 'text-[#0C3B2E] dark:text-[#84B38B]'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {r.status === 'active' ? 'Aktif' : 'Nonaktif'}
              </span>
            ),
          },
          ...(isSuperAdmin
            ? [
                {
                  key: 'actions',
                  header: 'Aksi',
                  align: 'right' as const,
                  render: (r: UserAccount) => (
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => openEditUser(r)}
                        className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                        title="Edit Role & Hak Akses"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      {r.uid !== userAccount?.uid && r.role !== 'Super Admin' && (
                        <>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleToggleQuickStatus(r)}
                            className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21] disabled:opacity-50"
                            title={r.status === 'active' ? 'Nonaktifkan Akun' : 'Aktifkan Akun'}
                          >
                            {r.status === 'active' ? (
                              <UserX className="w-3.5 h-3.5 text-[#BB8A52]" />
                            ) : (
                              <UserCheck className="w-3.5 h-3.5 text-[#6D9773]" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteUserTarget(r)}
                            className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                            title="Hapus Akun Pengguna"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  ),
                },
              ]
            : []),
        ]}
      />

      {/* Invites / Pre-registered accounts list */}
      {invitesList.length > 0 && (
        <div className="ios-glass-card rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold">Daftar Undangan &amp; Identitas Login Terdaftar</h3>
              <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
                Pengguna di bawah ini dapat masuk menggunakan Email Google, Nomor HP, atau Kode Mitra yang terdaftar.
              </p>
            </div>
            <TableSortBar
              sortOptions={inviteSortOptions}
              sortKey={inviteSortKey}
              sortDirection={inviteSortDir}
              onChangeSort={(k, d) => {
                setInviteSortKey(k);
                setInviteSortDir(d);
              }}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
                <tr>
                  <th className="px-3 py-2 text-left">Identitas Masuk (Email / HP / Kode)</th>
                  <th className="px-3 py-2 text-left">Nama</th>
                  <th className="px-3 py-2 text-left">Role &amp; Lingkup</th>
                  <th className="px-3 py-2 text-left">Cakupan Akses</th>
                  <th className="px-3 py-2 text-left">Status</th>
                  {(isSuperAdmin || canManagePartnerAdmins) && <th className="px-3 py-2 text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
                {sortedInvites.map((inv) => {
                  const invIsIsolated = inv.role === 'Super Admin' && isIsolatedTenant(inv);
                  const canActOnInv = canManageTargetInvite(inv);
                  return (
                  <tr key={inv.id} className="hover:bg-[#F6F8F6] dark:hover:bg-[#122A21]/60">
                    <td className="px-3 py-2 space-y-1">
                      <p className="text-xs">
                        {inv.email || inv.username ? (
                          formatLoginIdentityDisplay(inv.email, inv.username)
                        ) : (
                          <span className="italic text-[#4A6357] dark:text-[#98B4A6]">
                            Email terikat saat login pertama
                          </span>
                        )}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {inv.authMode === 'email_password' && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#EDF2EE] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-[10px] font-semibold text-[#0C3B2E] dark:text-[#84B38B]">
                            <Lock className="w-2.5 h-2.5" />
                            Email/Pass
                          </span>
                        )}
                        {inv.phoneNumber && (
                          <span className="inline-flex items-center gap-1 text-[10px] text-[#4A6357] dark:text-[#98B4A6]">
                            <Phone className="w-2.5 h-2.5" />
                            {inv.phoneNumber}
                          </span>
                        )}
                        {inv.partnerCode && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#EDF2EE] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums text-[10px] font-semibold text-[#0C3B2E] dark:text-[#84B38B]">
                            <KeyRound className="w-2.5 h-2.5" />
                            {inv.partnerCode}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2 font-medium">{inv.displayName}</td>
                    <td className="px-3 py-2">
                      <p className="font-semibold">{inv.role}</p>
                      {invIsIsolated && (
                        <p className="text-[10px] text-[#0C3B2E] dark:text-[#84B38B]">
                          Workspace Mitra: {inv.workspaceName || '-'}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-2 text-[#4A6357] dark:text-[#98B4A6]">
                      {countAllowedModules(normalizePermissions(inv.permissions, inv.role))}/{ALL_MODULES.length} modul
                    </td>
                    <td className="px-3 py-2 font-semibold">
                      <div className="space-y-0.5">
                        <p>
                          {inv.status === 'active'
                            ? 'Menunggu Persetujuan & Login'
                            : inv.status === 'claimed'
                            ? 'Disetujui & Aktif'
                            : 'Nonaktif'}
                        </p>
                        {inv.notifiedAt && (
                          <p className="text-[10px] font-normal text-[#4A6357] dark:text-[#98B4A6]">
                            Dibagikan {inv.notifiedAt.slice(0, 10)}
                          </p>
                        )}
                      </div>
                    </td>
                    {(isSuperAdmin || canManagePartnerAdmins) && (
                      <td className="px-3 py-2 text-right">
                        {canActOnInv ? (
                        <div className="inline-flex items-center justify-end gap-1">
                          {inv.status === 'active' && (
                            <button
                              type="button"
                              onClick={() =>
                                setSharePromptTarget(
                                  buildInviteShareDraft({
                                    inviteId: inv.id,
                                    email: inv.email || '',
                                    username: inv.username,
                                    phoneNumber: inv.phoneNumber || '',
                                    partnerCode: inv.partnerCode || '',
                                    displayName: inv.displayName,
                                    role: inv.role,
                                    workspaceName: inv.workspaceName,
                                    isIsolated: invIsIsolated,
                                    permissions: normalizePermissions(inv.permissions, inv.role),
                                  })
                                )
                              }
                              className="p-1.5 rounded-lg text-[#0C3B2E] dark:text-[#6D9773] hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                              title="Bagikan Info Login / Kirim WhatsApp"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditInvite(inv)}
                            className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                            title="Edit Undangan & Hak Akses"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteInviteTarget(inv)}
                            className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                            title="Hapus Undangan"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        ) : (
                          <span className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">Baca saja</span>
                        )}
                      </td>
                    )}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
        </>
      )}

      {activeTab === 'checklists' && (
        <div className="space-y-6">
          <div className="ios-glass-card rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold">Daftar Ceklis Item untuk Role: {checklistRole}</h3>
                <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
                  Kelola tugas operasional &amp; kepatuhan harian yang harus diceklis oleh anggota sesuai role mereka.
                </p>
              </div>
              {isSuperAdmin && (
                <div className="flex flex-wrap items-center gap-2">
                  {roleChecklists.length === 0 && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleSeedChecklistDefaults}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Muat Template Default
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setEditingChecklist(null);
                      setChecklistForm({
                        role: checklistRole,
                        title: '',
                        category: 'Operasional',
                        description: '',
                        moduleKey: 'dashboard',
                        required: true,
                        sortOrder: currentRoleChecklists.length + 1,
                      });
                      setChecklistModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold hover:opacity-90"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Tambah Item Ceklis
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                {ASSIGNABLE_ROLES.map((r) => {
                  const count = roleChecklists.filter((c) => c.role === r).length;
                  const doneCount = roleChecklists.filter((c) => c.role === r && c.checked).length;
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => {
                        setChecklistRole(r);
                        setInlinePermRole(null);
                        setInlineRolePerms(null);
                      }}
                      className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                        checklistRole === r
                          ? 'bg-[#0C3B2E] text-white dark:bg-[#6D9773] dark:text-[#07130F]'
                          : 'bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]'
                      }`}
                    >
                      {r} ({doneCount}/{count})
                    </button>
                  );
                })}
              </div>
              <TableSortBar
                sortOptions={checklistSortOptions}
                sortKey={checklistSortKey}
                sortDirection={checklistSortDir}
                onChangeSort={(k, d) => {
                  setChecklistSortKey(k);
                  setChecklistSortDir(d);
                }}
              />
            </div>

            <div className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31] border border-[#DCE5DE] dark:border-[#1E3D31] rounded-xl overflow-hidden">
              {sortedRoleChecklists.map((item) => (
                <div
                  key={item.id}
                  className="p-3.5 flex items-start justify-between gap-3 hover:bg-[#F6F8F6] dark:hover:bg-[#122A21]/60"
                >
                  <label className="flex items-start gap-3 cursor-pointer flex-1 min-w-0">
                    <input
                      type="checkbox"
                      checked={Boolean(item.checked)}
                      onChange={() => handleToggleChecklistItem(item)}
                      className="mt-0.5 w-4 h-4 accent-[#0C3B2E] cursor-pointer shrink-0"
                    />
                    <div className="space-y-0.5 min-w-0">
                      <p className={`text-xs font-semibold ${item.checked ? 'line-through text-[#4A6357] dark:text-[#98B4A6]' : ''}`}>
                        {item.title}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                        <span>{item.category || 'Operasional'}</span>
                        <span>· {item.required ? 'Wajib' : 'Opsional'}</span>
                        {item.moduleKey && (
                          <span>
                            · Modul: {ALL_MODULES.find((m) => m.key === item.moduleKey)?.label || item.moduleKey}
                          </span>
                        )}
                        {item.checked && item.checkedBy && (
                          <span className="text-[#0C3B2E] dark:text-[#6D9773] font-medium">
                            · Diceklis {item.checkedBy}
                          </span>
                        )}
                      </div>
                      {item.description && (
                        <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">{item.description}</p>
                      )}
                    </div>
                  </label>
                  {isSuperAdmin && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingChecklist(item);
                          setChecklistForm({
                            role: item.role,
                            title: item.title,
                            category: item.category || 'Operasional',
                            description: item.description || '',
                            moduleKey: item.moduleKey || '',
                            required: Boolean(item.required),
                            sortOrder: Number(item.sortOrder) || 1,
                          });
                          setChecklistModalOpen(true);
                        }}
                        className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                        title="Edit Item Ceklis"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteChecklistTarget(item)}
                        className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                        title="Hapus Item Ceklis"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {currentRoleChecklists.length === 0 && (
                <div className="p-6 text-center text-xs text-[#4A6357] dark:text-[#98B4A6]">
                  Belum ada item ceklis untuk role {checklistRole}. Klik &quot;Tambah Item Ceklis&quot; untuk membuat tugas baru.
                </div>
              )}
            </div>
          </div>

          {isSuperAdmin && (
            <div className="ios-glass-card rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold">Ceklis Izin Fitur Bawaan Role: {checklistRole}</h3>
                  <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
                    Atur fitur apa saja yang diizinkan secara default untuk pengguna baru dengan role {checklistRole}.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveInlineRolePerms}
                  className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50"
                >
                  {saving ? 'Menyimpan...' : `Simpan Izin Role ${checklistRole}`}
                </button>
              </div>
              {renderPermissionGrid(
                activeInlineRoleMatrix,
                (next) => {
                  setInlinePermRole(checklistRole);
                  setInlineRolePerms(next);
                },
                false
              )}
            </div>
          )}
        </div>
      )}

      {/* Add / Invite User Modal */}
      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title={
          inviteForm.role === 'Super Admin' || inviteForm.workspaceMode === 'isolated'
            ? 'Tambah Akun Super Admin Mitra'
            : 'Tambah / Undang Pengguna'
        }
        subtitle={
          inviteForm.role === 'Super Admin' || inviteForm.workspaceMode === 'isolated'
            ? 'Akun mitra memiliki workspace dan pencatatan mandiri terisolasi yang dikelola oleh Super Admin.'
            : 'Buat akun Email/Username + Password (tanpa Google), atau daftarkan Nomor HP / Kode Mitra.'
        }
        maxWidthClass="max-w-4xl"
      >
        <form onSubmit={handleInviteSubmit} className="space-y-4 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Nama Pengguna *</label>
              <input
                type="text"
                required
                value={inviteForm.displayName}
                onChange={(e) => setInviteForm({ ...inviteForm, displayName: e.target.value })}
                placeholder="Nama lengkap penanggung jawab"
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Email / Username Login</label>
              <input
                type="text"
                value={inviteForm.email}
                onChange={(e) => setInviteForm({ ...inviteForm, email: e.target.value })}
                placeholder="mitra@email.com atau mitra_nisa"
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Nomor HP (Opsi Login)</label>
              <input
                type="tel"
                value={inviteForm.phoneNumber}
                onChange={(e) => setInviteForm({ ...inviteForm, phoneNumber: e.target.value })}
                placeholder="081234567890"
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Role</label>
              {isSuperAdmin ? (
                <SearchableSelect
                  value={inviteForm.role}
                  onChange={(val) => {
                    const r = val as RoleName;
                    const isPartner = r === 'Super Admin';
                    setInviteForm({
                      ...inviteForm,
                      role: r,
                      workspaceMode: isPartner ? 'isolated' : 'shared',
                      partnerCode:
                        isPartner && !inviteForm.partnerCode
                          ? generatePartnerCode(inviteForm.workspaceName || inviteForm.displayName || 'Mitra')
                          : inviteForm.partnerCode,
                      permissions: isPartner ? createFullPermissions() : getEffectiveRoleTemplate(r),
                    });
                  }}
                  options={[
                    ...ASSIGNABLE_ROLES.map((r) => ({ value: r, label: r })),
                    ...(canManagePartnerAdmins
                      ? [{ value: 'Super Admin', label: 'Akun Super Admin Mitra' }]
                      : []),
                  ]}
                  placeholder="Pilih role..."
                />
              ) : (
                <input
                  type="text"
                  readOnly
                  value="Akun Super Admin Mitra"
                  className="w-full px-3 py-2 rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] font-semibold cursor-not-allowed"
                />
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 items-end p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
            <div>
              <label className="block text-xs font-medium mb-1">
                Password Login Tanpa Google (Min. 6 karakter)
              </label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    type={showInvitePassword ? 'text' : 'password'}
                    minLength={6}
                    autoComplete="new-password"
                    value={inviteForm.password}
                    onChange={(e) => setInviteForm({ ...inviteForm, password: e.target.value })}
                    placeholder="Kosongkan jika pakai Google / No.HP / Kode"
                    className="w-full pl-3 pr-9 py-2 rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setShowInvitePassword((prev) => !prev)}
                    aria-label={showInvitePassword ? 'Sembunyikan password' : 'Lihat password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-[#4A6357] dark:text-[#98B4A6]"
                  >
                    {showInvitePassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setInviteForm({ ...inviteForm, password: generateSecurePassword(10) });
                    setShowInvitePassword(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] bg-white dark:bg-[#0D1F18] text-xs font-semibold hover:bg-[#EDF2EE] dark:hover:bg-[#122A21] whitespace-nowrap shrink-0"
                >
                  <Lock className="w-3.5 h-3.5 text-[#6D9773]" />
                  Acak Password
                </button>
              </div>
              <p className="mt-1 text-[10px] text-[#4A6357] dark:text-[#98B4A6]">
                Wajib diisi jika Anda memasukkan Username (tanpa &quot;@&quot;) atau ingin login Email + Password tanpa Google.
              </p>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Kode Mitra (Opsi Login Cepat)</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={inviteForm.partnerCode}
                  onChange={(e) =>
                    setInviteForm({ ...inviteForm, partnerCode: normalizePartnerCode(e.target.value) })
                  }
                  placeholder="Contoh: MTR-BDG-8X4A"
                  className="flex-1 px-3 py-2 rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums text-xs uppercase"
                />
                <button
                  type="button"
                  onClick={() =>
                    setInviteForm({
                      ...inviteForm,
                      partnerCode: generatePartnerCode(
                        inviteForm.workspaceName || inviteForm.displayName || 'MTR'
                      ),
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] bg-white dark:bg-[#0D1F18] text-xs font-semibold hover:bg-[#EDF2EE] dark:hover:bg-[#122A21] whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5 text-[#6D9773]" />
                  Buat Otomatis
                </button>
              </div>
              <p className="mt-1 text-[10px] text-[#4A6357] dark:text-[#98B4A6]">
                Pembuatan akun dengan Password berlangsung terpisah sehingga sesi login Anda tetap aman.
              </p>
            </div>
          </div>

          {emailAuthGuideBanner && (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300 space-y-1.5">
              <p className="font-semibold">
                Provider Email/Password Belum Diaktifkan di Firebase Console
              </p>
              <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                Buka Firebase Console → Authentication → Sign-in method → klik Add new provider → pilih Email/Password → Enable → Save, lalu simpan ulang form ini.
              </p>
              <a
                href={`https://console.firebase.google.com/project/${firebaseProjectId}/authentication/providers`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-[11px] font-semibold"
              >
                <span>Buka Sign-in Method Firebase Console</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          )}

          {(inviteForm.role === 'Super Admin' || inviteForm.workspaceMode === 'isolated') && (
            <div className="space-y-3">
              <div className="p-3.5 rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
                <label className="block text-xs font-semibold mb-1">
                  Nama Usaha / Workspace Mitra *
                </label>
                <input
                  type="text"
                  required
                  value={inviteForm.workspaceName}
                  onChange={(e) => setInviteForm({ ...inviteForm, workspaceName: e.target.value })}
                  placeholder="Contoh: Jamur Mitra Bandung"
                  className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs"
                />
              </div>
              {renderSubscriptionFields({
                startDate: inviteForm.subscriptionStartDate,
                endDate: inviteForm.subscriptionEndDate,
                onChange: (nextStart, nextEnd) =>
                  setInviteForm({
                    ...inviteForm,
                    subscriptionStartDate: nextStart,
                    subscriptionEndDate: nextEnd,
                  }),
              })}
            </div>
          )}

          <div>
            <p className="text-xs font-semibold mb-2">Kustomisasi Hak Akses per Modul &amp; Tindakan</p>
            {renderPermissionGrid(
              inviteForm.permissions,
              (next) => setInviteForm({ ...inviteForm, permissions: next }),
              false,
              inviteForm.role
            )}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setInviteOpen(false)}
              className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : 'Simpan & Aktifkan Akses'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit User Access Modal */}
      <Modal
        open={Boolean(editUserTarget && editUserForm)}
        onClose={() => {
          setEditUserTarget(null);
          setEditUserForm(null);
        }}
        title={`Edit Hak Akses: ${editUserTarget?.displayName || editUserTarget?.email || ''}`}
        subtitle={editUserTarget?.email ? `Identitas akun: ${editUserTarget.email}` : undefined}
        maxWidthClass="max-w-4xl"
      >
        {editUserTarget && editUserForm && (
          <form onSubmit={handleSaveUserEdit} className="space-y-4 text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Nama Tampilan</label>
                <input
                  type="text"
                  required
                  value={editUserForm.displayName}
                  onChange={(e) => setEditUserForm({ ...editUserForm, displayName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Role</label>
                <SearchableSelect
                  disabled={editUserTarget.role === 'Super Admin'}
                  value={editUserForm.role}
                  onChange={(val) => {
                    const r = val as RoleName;
                    setEditUserForm({
                      ...editUserForm,
                      role: r,
                      permissions: getEffectiveRoleTemplate(r),
                    });
                  }}
                  options={
                    editUserTarget.role === 'Super Admin'
                      ? [
                          {
                            value: 'Super Admin',
                            label: isIsolatedTenant(editUserTarget)
                              ? 'Akun Super Admin Mitra'
                              : 'Super Admin',
                          },
                        ]
                      : ASSIGNABLE_ROLES.map((r) => ({ value: r, label: r }))
                  }
                  placeholder="Pilih role..."
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Status Akun</label>
                <SearchableSelect
                  disabled={
                    editUserTarget.uid === userAccount?.uid ||
                    (editUserTarget.role === 'Super Admin' && !isIsolatedTenant(editUserTarget))
                  }
                  value={editUserForm.status}
                  onChange={(val) =>
                    setEditUserForm({ ...editUserForm, status: val as 'active' | 'inactive' })
                  }
                  options={[
                    { value: 'active', label: 'Aktif' },
                    { value: 'inactive', label: 'Nonaktif (Blokir Sesi)' },
                  ]}
                  placeholder="Status akun..."
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Nomor HP (Opsi Login)</label>
                <input
                  type="tel"
                  value={editUserForm.phoneNumber}
                  onChange={(e) => setEditUserForm({ ...editUserForm, phoneNumber: e.target.value })}
                  placeholder="081234567890"
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Kode Mitra (Opsi Login)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={editUserForm.partnerCode}
                    onChange={(e) =>
                      setEditUserForm({
                        ...editUserForm,
                        partnerCode: normalizePartnerCode(e.target.value),
                      })
                    }
                    placeholder="MTR-XXXX"
                    className="flex-1 px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums text-xs uppercase"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setEditUserForm({
                        ...editUserForm,
                        partnerCode: generatePartnerCode(
                          editUserForm.workspaceName || editUserForm.displayName || 'MTR'
                        ),
                      })
                    }
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-semibold hover:bg-[#EDF2EE] dark:hover:bg-[#122A21] whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-[#6D9773]" />
                    Acak Kode
                  </button>
                </div>
              </div>
            </div>

            {isIsolatedTenant(editUserTarget) && (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
                  <label className="block text-xs font-medium mb-1">Nama Workspace Mitra</label>
                  <input
                    type="text"
                    required
                    value={editUserForm.workspaceName}
                    onChange={(e) => setEditUserForm({ ...editUserForm, workspaceName: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs"
                  />
                </div>
                {renderSubscriptionFields({
                  startDate: editUserForm.subscriptionStartDate,
                  endDate: editUserForm.subscriptionEndDate,
                  onChange: (nextStart, nextEnd) =>
                    setEditUserForm({
                      ...editUserForm,
                      subscriptionStartDate: nextStart,
                      subscriptionEndDate: nextEnd,
                    }),
                })}
              </div>
            )}

            <div>
              <p className="text-xs font-semibold mb-2">Matriks Izin Pengguna</p>
              {renderPermissionGrid(
                editUserForm.permissions,
                (next) => setEditUserForm({ ...editUserForm, permissions: next }),
                editUserTarget.role === 'Super Admin' && !isIsolatedTenant(editUserTarget),
                editUserForm.role
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditUserTarget(null);
                  setEditUserForm(null);
                }}
                className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Edit Invite Modal */}
      <Modal
        open={Boolean(editInviteTarget && editInviteForm)}
        onClose={() => {
          setEditInviteTarget(null);
          setEditInviteForm(null);
        }}
        title={`Edit Undangan: ${editInviteTarget?.displayName || editInviteTarget?.email || ''}`}
        subtitle={
          editInviteTarget?.email
            ? `Email Google: ${editInviteTarget.email}`
            : 'Undangan Nomor HP / Kode Mitra siap masuk langsung'
        }
        maxWidthClass="max-w-4xl"
      >
        {editInviteTarget && editInviteForm && (
          <form onSubmit={handleSaveInviteEdit} className="space-y-4 text-sm">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Nama Pengguna</label>
                <input
                  type="text"
                  required
                  value={editInviteForm.displayName}
                  onChange={(e) => setEditInviteForm({ ...editInviteForm, displayName: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Role</label>
                <SearchableSelect
                  disabled={editInviteTarget.role === 'Super Admin'}
                  value={editInviteForm.role}
                  onChange={(val) => {
                    const r = val as RoleName;
                    setEditInviteForm({
                      ...editInviteForm,
                      role: r,
                      permissions: getEffectiveRoleTemplate(r),
                    });
                  }}
                  options={
                    editInviteTarget.role === 'Super Admin'
                      ? [{ value: 'Super Admin', label: 'Akun Super Admin Mitra' }]
                      : ASSIGNABLE_ROLES.map((r) => ({ value: r, label: r }))
                  }
                  placeholder="Pilih role..."
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Status Undangan</label>
                <SearchableSelect
                  value={editInviteForm.status}
                  onChange={(val) =>
                    setEditInviteForm({
                      ...editInviteForm,
                      status: val as 'active' | 'inactive' | 'claimed',
                    })
                  }
                  options={[
                    { value: 'active', label: 'Aktif (Siap Login)' },
                    { value: 'inactive', label: 'Nonaktif' },
                    ...(editInviteTarget.status === 'claimed'
                      ? [{ value: 'claimed', label: 'Sudah Diaktifkan' }]
                      : []),
                  ]}
                  placeholder="Status undangan..."
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Nomor HP (Opsi Login)</label>
                <input
                  type="tel"
                  value={editInviteForm.phoneNumber}
                  onChange={(e) => setEditInviteForm({ ...editInviteForm, phoneNumber: e.target.value })}
                  placeholder="081234567890"
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Kode Mitra (Opsi Login)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={editInviteForm.partnerCode}
                    onChange={(e) =>
                      setEditInviteForm({
                        ...editInviteForm,
                        partnerCode: normalizePartnerCode(e.target.value),
                      })
                    }
                    placeholder="MTR-XXXX"
                    className="flex-1 px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums text-xs uppercase"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setEditInviteForm({
                        ...editInviteForm,
                        partnerCode: generatePartnerCode(
                          editInviteForm.workspaceName || editInviteForm.displayName || 'MTR'
                        ),
                      })
                    }
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-semibold hover:bg-[#EDF2EE] dark:hover:bg-[#122A21] whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="w-3.5 h-3.5 text-[#6D9773]" />
                    Acak Kode
                  </button>
                </div>
              </div>
            </div>

            {isIsolatedTenant(editInviteTarget) && (
              <div className="space-y-3">
                <div className="p-3.5 rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
                  <label className="block text-xs font-medium mb-1">Nama Workspace Mitra</label>
                  <input
                    type="text"
                    required
                    value={editInviteForm.workspaceName}
                    onChange={(e) => setEditInviteForm({ ...editInviteForm, workspaceName: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs"
                  />
                </div>
                {renderSubscriptionFields({
                  startDate: editInviteForm.subscriptionStartDate,
                  endDate: editInviteForm.subscriptionEndDate,
                  onChange: (nextStart, nextEnd) =>
                    setEditInviteForm({
                      ...editInviteForm,
                      subscriptionStartDate: nextStart,
                      subscriptionEndDate: nextEnd,
                    }),
                })}
              </div>
            )}

            <div>
              <p className="text-xs font-semibold mb-2">Matriks Izin Undangan</p>
              {renderPermissionGrid(
                editInviteForm.permissions,
                (next) => setEditInviteForm({ ...editInviteForm, permissions: next }),
                false,
                editInviteForm.role
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditInviteTarget(null);
                  setEditInviteForm(null);
                }}
                className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : 'Simpan Undangan'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Role Default Template Modal */}
      <Modal
        open={roleTemplateOpen}
        onClose={() => setRoleTemplateOpen(false)}
        title="Konfigurasi Template Matriks Role"
        maxWidthClass="max-w-4xl"
      >
        <div className="space-y-4 text-sm">
          <div className="max-w-xs">
            <label className="block text-xs font-medium mb-1">Pilih Role</label>
            <SearchableSelect
              value={templateRole}
              onChange={(val) => {
                const r = val as Exclude<RoleName, 'Super Admin'>;
                setTemplateRole(r);
                setTemplateMatrix(getEffectiveRoleTemplate(r));
              }}
              options={ASSIGNABLE_ROLES.map((r) => ({ value: r, label: r }))}
              placeholder="Pilih role..."
            />
          </div>
          {renderPermissionGrid(templateMatrix, setTemplateMatrix, false)}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setRoleTemplateOpen(false)}
              className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
            >
              Tutup
            </button>
            <button
              type="button"
              onClick={handleSaveRoleTemplate}
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : 'Simpan Template Role'}
            </button>
          </div>
        </div>
      </Modal>

      {/* WhatsApp / Copy Share Credential Modal */}
      <Modal
        open={Boolean(sharePromptTarget)}
        onClose={() => setSharePromptTarget(null)}
        title="Bagikan Informasi Akses Login"
        subtitle="Salin pesan atau kirim panduan masuk (Email, Nomor HP, dan/atau Kode Mitra) ke pengguna terdaftar."
        maxWidthClass="max-w-xl"
      >
        {sharePromptTarget && (
          <div className="space-y-4 text-sm">
            <div className="p-3 rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] text-xs space-y-1">
              <p>
                <strong>Penerima:</strong> {sharePromptTarget.displayName}{' '}
                {sharePromptTarget.email || sharePromptTarget.username
                  ? `(${formatLoginIdentityDisplay(sharePromptTarget.email, sharePromptTarget.username)})`
                  : ''}
              </p>
              <p>
                <strong>Role:</strong> {sharePromptTarget.role}
                {sharePromptTarget.isIsolated && sharePromptTarget.workspaceName
                  ? ` · Workspace: ${sharePromptTarget.workspaceName}`
                  : ''}
              </p>
              {sharePromptTarget.initialPassword && (
                <p>
                  <strong>Password Login:</strong>{' '}
                  <span className="tabular-nums font-bold text-[#0C3B2E] dark:text-[#84B38B]">
                    {sharePromptTarget.initialPassword}
                  </span>
                </p>
              )}
              {sharePromptTarget.phoneNumber && (
                <p>
                  <strong>Nomor HP Login:</strong> {sharePromptTarget.phoneNumber}
                </p>
              )}
              {sharePromptTarget.partnerCode && (
                <p>
                  <strong>Kode Mitra Login:</strong>{' '}
                  <span className="tabular-nums font-bold text-[#0C3B2E] dark:text-[#84B38B]">
                    {sharePromptTarget.partnerCode}
                  </span>
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Subjek Undangan</label>
              <input
                type="text"
                value={sharePromptTarget.subject}
                onChange={(e) => setSharePromptTarget({ ...sharePromptTarget, subject: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Pesan Panduan Masuk</label>
              <textarea
                rows={8}
                value={sharePromptTarget.body}
                onChange={(e) => setSharePromptTarget({ ...sharePromptTarget, body: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(sharePromptTarget.body);
                      pushToast('success', 'Info login disalin ke clipboard.');
                    } catch {
                      pushToast('info', 'Salin manual isi panduan dari kotak teks di atas.');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-semibold hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Salin Info Login
                </button>
                {sharePromptTarget.phoneNumber && formatWhatsAppNumber(sharePromptTarget.phoneNumber) && (
                  <a
                    href={`https://wa.me/${formatWhatsAppNumber(sharePromptTarget.phoneNumber)}?text=${encodeURIComponent(sharePromptTarget.body)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#16A34A] text-white text-xs font-semibold hover:opacity-90"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    Kirim WhatsApp
                  </a>
                )}
                {sharePromptTarget.email && !isInternalPlaceholderEmail(sharePromptTarget.email) && (
                  <a
                    href={`mailto:${encodeURIComponent(sharePromptTarget.email)}?subject=${encodeURIComponent(sharePromptTarget.subject)}&body=${encodeURIComponent(sharePromptTarget.body)}`}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Aplikasi Email
                  </a>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSharePromptTarget(null)}
                className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Add / Edit Checklist Item Modal */}
      <Modal
        open={checklistModalOpen}
        onClose={() => {
          setChecklistModalOpen(false);
          setEditingChecklist(null);
        }}
        title={editingChecklist ? 'Edit Item Ceklis Role' : 'Tambah Item Ceklis Role'}
      >
        <form onSubmit={handleSaveChecklistItem} className="space-y-4 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Role Target *</label>
              <SearchableSelect
                value={checklistForm.role}
                onChange={(val) =>
                  setChecklistForm({
                    ...checklistForm,
                    role: val as Exclude<RoleName, 'Super Admin'>,
                  })
                }
                options={ASSIGNABLE_ROLES.map((r) => ({ value: r, label: r }))}
                placeholder="Pilih role..."
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Kategori</label>
              <input
                type="text"
                value={checklistForm.category}
                onChange={(e) => setChecklistForm({ ...checklistForm, category: e.target.value })}
                placeholder="Operasional / Keuangan / Kumbung"
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium mb-1">Judul Item Ceklis *</label>
              <input
                type="text"
                required
                value={checklistForm.title}
                onChange={(e) => setChecklistForm({ ...checklistForm, title: e.target.value })}
                placeholder="Contoh: Verifikasi laporan panen & kas harian"
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Modul Terkait</label>
              <SearchableSelect
                value={checklistForm.moduleKey}
                onChange={(val) => setChecklistForm({ ...checklistForm, moduleKey: val as ModuleKey | '' })}
                options={[
                  { value: '', label: 'Umum (Semua Modul)' },
                  ...ALL_MODULES.map((m) => ({ value: m.key, label: m.label })),
                ]}
                placeholder="Pilih modul..."
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Urutan Tampil</label>
              <input
                type="number"
                min={1}
                value={checklistForm.sortOrder}
                onChange={(e) => setChecklistForm({ ...checklistForm, sortOrder: Number(e.target.value) || 1 })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium mb-1">Deskripsi / Catatan</label>
              <textarea
                rows={2}
                value={checklistForm.description}
                onChange={(e) => setChecklistForm({ ...checklistForm, description: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <label className="flex items-center gap-2 text-xs font-medium sm:col-span-2">
              <input
                type="checkbox"
                checked={checklistForm.required}
                onChange={(e) => setChecklistForm({ ...checklistForm, required: e.target.checked })}
                className="w-4 h-4 accent-[#0C3B2E]"
              />
              <span>Tandai sebagai tugas wajib role</span>
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setChecklistModalOpen(false);
                setEditingChecklist(null);
              }}
              className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : 'Simpan Item Ceklis'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteUserTarget)}
        onClose={() => setDeleteUserTarget(null)}
        onConfirm={handleRemoveUser}
        title="Hapus Akun Pengguna"
        message={`Hapus akun "${
          deleteUserTarget
            ? formatLoginIdentityDisplay(deleteUserTarget.email, deleteUserTarget.username) ||
              deleteUserTarget.displayName
            : ''
        }" dan cabut seluruh aksesnya dari sistem?`}
        confirmLabel="Hapus Akun"
        danger
        loading={saving}
      />

      <ConfirmModal
        open={Boolean(deleteInviteTarget)}
        onClose={() => setDeleteInviteTarget(null)}
        onConfirm={handleRemoveInvite}
        title="Hapus Undangan Pengguna"
        message={`Hapus undangan "${
          deleteInviteTarget
            ? formatLoginIdentityDisplay(deleteInviteTarget.email, deleteInviteTarget.username) ||
              deleteInviteTarget.partnerCode ||
              deleteInviteTarget.phoneNumber ||
              deleteInviteTarget.displayName
            : ''
        }" dari daftar akses?`}
        confirmLabel="Hapus Undangan"
        danger
        loading={saving}
      />

      <ConfirmModal
        open={Boolean(deleteWorkspaceTarget)}
        onClose={() => setDeleteWorkspaceTarget(null)}
        onConfirm={handleRemoveWorkspace}
        title="Hapus Workspace Mitra"
        message={`Hapus workspace mitra "${deleteWorkspaceTarget?.workspaceName || ''}" beserta seluruh undangan login terkait?`}
        confirmLabel="Hapus Workspace"
        danger
        loading={saving}
      />

      <ConfirmModal
        open={Boolean(deleteChecklistTarget)}
        onClose={() => setDeleteChecklistTarget(null)}
        onConfirm={handleDeleteChecklistItem}
        title="Hapus Item Ceklis Role"
        message={`Hapus item ceklis "${deleteChecklistTarget?.title}" dari role ${deleteChecklistTarget?.role}?`}
        confirmLabel="Hapus"
        danger
        loading={saving}
      />
    </div>
  );
}
