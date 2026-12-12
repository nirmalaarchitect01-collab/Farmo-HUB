import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { collection, getDoc, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import {
  auth,
  clearDriveTokenCache,
  connectGoogleDriveInMemory,
  db,
  getCachedDriveSession,
  googleProvider,
  isFirestoreUnavailableError,
  testConnection,
} from '../lib/firebase';
import { buildMultiSheetExcelBuffer } from '../lib/excelPdf';
import { setCachedAppBranding } from '../lib/branding';
import { canManagePartnerSuperAdmins, canViewUsersModule, hasUserPermission } from '../lib/rbac';
import { DEFAULT_APP_SETTINGS } from '../lib/defaultSeeds';
import { mergeMasterOperationalParamsIntoSettings } from '../lib/masterOptions';
import {
  buildMasterDataIntegrationSnapshot,
  MasterDataIntegrationSnapshot,
} from '../lib/masterIntegration';
import { evaluateSubscriptionPeriod, SubscriptionEvaluation } from '../lib/subscription';
import {
  DEFAULT_TENANT_ID,
  getEffectiveTenantId,
  isIsolatedTenant,
  tenantCollection,
  tenantDoc,
} from '../lib/tenantDb';
import {
  changeOwnPassword,
  claimFirstSuperAdmin,
  confirmAndClaimInvite,
  loginWithDirectIdentifier,
  lookupLoginAccess,
  resolveAuthenticatedUser,
  resolveInviteByLookupForSignedInUser,
  sendResetPasswordForIdentifier,
  signInWithEmailOrUsername,
  updateUserProfile,
  writeAuditLog,
} from '../services/firestoreService';
import {
  deleteDriveFile,
  downloadDriveJsonBackup,
  DriveBackupFile,
  ensureWorkspaceDriveFolder,
  listWorkspaceDriveFiles,
  restoreWorkspaceSnapshotToFirestore,
  uploadMultipartFileToDrive,
  WorkspaceDriveSnapshot,
} from '../services/googleDriveService';
import { LoginLookupType } from '../lib/authIdentifiers';
import { applyThemeColors, DEFAULT_THEME_COLORS } from '../lib/theme';
import {
  AccountRecord,
  AppSettings,
  AssetRecord,
  AttendanceRecord,
  AuditLogRecord,
  BaglogBatch,
  BootstrapConfig,
  CapexRecord,
  ClimateRecord,
  GlobalFilterState,
  InvestorCapitalLog,
  InvestorRecord,
  InvoiceRecord,
  JournalEntryRecord,
  JournalLineRecord,
  LoginLookupRecord,
  MasterDataItem,
  OpexRecord,
  PayrollPayment,
  ProductionRecord,
  ProfitSharingSnapshot,
  ProfitSimulationRecord,
  ReconciliationItem,
  RoleChecklistItem,
  RoleConfigRecord,
  SaleRecord,
  ThemeColors,
  ThemeMode,
  TransactionRecord,
  UserAccount,
  UserInvite,
  ViewportPreview,
  WorkspaceRecord,
} from '../types/ims';

export type AuthGateState =
  | 'loading'
  | 'signed_out'
  | 'connection_error'
  | 'needs_bootstrap'
  | 'pending_approval'
  | 'uninvited'
  | 'inactive'
  | 'authenticated';

export interface PartnerOverviewTarget {
  tenantId: string;
  workspaceName: string;
  ownerName?: string;
  partnerCode?: string;
  status?: 'active' | 'inactive';
}

interface AppContextValue {
  authState: AuthGateState;
  firebaseUser: User | null;
  userAccount: UserAccount | null;
  pendingInvite: UserInvite | null;
  pendingLoginLookup: LoginLookupRecord | null;
  lookupMismatchMessage: string | null;
  inactiveReason: string | null;
  subscriptionStatus: SubscriptionEvaluation;
  bootstrap: BootstrapConfig | null;
  dataLoading: boolean;
  themeMode: ThemeMode;
  setThemeMode: (mode: ThemeMode) => void;
  themeColors: ThemeColors;
  setThemeColors: (colors: ThemeColors) => void;
  updateMyProfile: (updates: {
    displayName: string;
    photoURL: string;
    themeMode: ThemeMode;
    themeColors: ThemeColors;
  }) => Promise<void>;
  viewportPreview: ViewportPreview;
  setViewportPreview: (vp: ViewportPreview) => void;
  globalFilter: GlobalFilterState;
  setGlobalFilter: React.Dispatch<React.SetStateAction<GlobalFilterState>>;
  loginWithGoogle: () => Promise<void>;
  loginWithEmailPassword: (identifier: string, password: string) => Promise<void>;
  sendPasswordReset: (identifier: string) => Promise<{ sentTo: string }>;
  changeMyPassword: (currentPassword: string, newPassword: string) => Promise<void>;
  loginWithIdentifierDirect: (type: LoginLookupType, rawValue: string) => Promise<void>;
  verifyLoginIdentifier: (type: LoginLookupType, rawValue: string) => Promise<LoginLookupRecord>;
  clearPendingLoginLookup: () => void;
  claimInviteByIdentifier: (type: LoginLookupType, rawValue: string) => Promise<void>;
  logoutUser: () => Promise<void>;
  claimSuperAdminNow: () => Promise<void>;
  confirmInviteNow: () => Promise<void>;
  declineInviteNow: () => Promise<void>;
  retryAuthConnection: () => Promise<void>;
  refreshAllData: () => Promise<void>;

  // Personal Google Drive Backup & Restore (in-memory OAuth token only)
  driveConnected: boolean;
  driveEmail: string | null;
  driveConnecting: boolean;
  driveBusy: boolean;
  driveFolderId: string | null;
  driveFolderUrl: string | null;
  driveFiles: DriveBackupFile[];
  connectGoogleDrive: () => Promise<void>;
  disconnectGoogleDrive: () => void;
  refreshDriveFiles: () => Promise<void>;
  saveJsonBackupToDrive: (overwriteFileId?: string) => Promise<DriveBackupFile>;
  saveExcelBackupToDrive: () => Promise<DriveBackupFile>;
  restoreFromDriveFile: (fileId: string) => Promise<{
    restoredCount: number;
    skippedCount: number;
    restoredCollections: string[];
  }>;
  deleteFileFromDrive: (fileId: string) => Promise<void>;

  // Tiramo Farm Super Admin Partner Overview Mode
  partnerOverview: PartnerOverviewTarget | null;
  isOverviewReadOnly: boolean;
  workspacesList: WorkspaceRecord[];
  enterPartnerOverview: (target: PartnerOverviewTarget) => Promise<void>;
  exitPartnerOverview: () => Promise<void>;

  // Master Data 5-Section Integration Snapshot
  masterIntegration: MasterDataIntegrationSnapshot;

  // Domain Collections
  settings: AppSettings;
  accounts: AccountRecord[];
  masterData: MasterDataItem[];
  cycles: MasterDataItem[];
  products: MasterDataItem[];
  customers: MasterDataItem[];
  vendors: MasterDataItem[];
  transactions: TransactionRecord[];
  sales: SaleRecord[];
  invoices: InvoiceRecord[];
  production: ProductionRecord[];
  baglogs: BaglogBatch[];
  attendance: AttendanceRecord[];
  payroll: PayrollPayment[];
  climate: ClimateRecord[];
  journalEntries: JournalEntryRecord[];
  journalLines: JournalLineRecord[];
  opex: OpexRecord[];
  capex: CapexRecord[];
  assets: AssetRecord[];
  investors: InvestorRecord[];
  investorCapital: InvestorCapitalLog[];
  profitSharingSnapshots: ProfitSharingSnapshot[];
  profitSimulations: ProfitSimulationRecord[];
  reconciliation: ReconciliationItem[];
  auditLogs: AuditLogRecord[];
  usersList: UserAccount[];
  partnerUsersList: UserAccount[];
  invitesList: UserInvite[];
  rolesList: RoleConfigRecord[];
  roleChecklists: RoleChecklistItem[];
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

const PENDING_LOOKUP_STORAGE_KEY = 'farmo_pending_login_lookup';

function readStoredPendingLookup(): LoginLookupRecord | null {
  try {
    const raw = sessionStorage.getItem(PENDING_LOOKUP_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as LoginLookupRecord) : null;
  } catch {
    return null;
  }
}

function writeStoredPendingLookup(lookup: LoginLookupRecord | null): void {
  try {
    if (lookup) {
      sessionStorage.setItem(PENDING_LOOKUP_STORAGE_KEY, JSON.stringify(lookup));
    } else {
      sessionStorage.removeItem(PENDING_LOOKUP_STORAGE_KEY);
    }
  } catch {
    // ignore storage restrictions
  }
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [authState, setAuthState] = useState<AuthGateState>('loading');
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userAccount, setUserAccount] = useState<UserAccount | null>(null);
  const [pendingInvite, setPendingInvite] = useState<UserInvite | null>(null);
  const [pendingLoginLookup, setPendingLoginLookup] = useState<LoginLookupRecord | null>(() =>
    readStoredPendingLookup()
  );
  const [lookupMismatchMessage, setLookupMismatchMessage] = useState<string | null>(null);
  const [inactiveReason, setInactiveReason] = useState<string | null>(null);
  const [bootstrap, setBootstrap] = useState<BootstrapConfig | null>(null);
  const [dataLoading, setDataLoading] = useState(false);

  const [partnerOverview, setPartnerOverview] = useState<PartnerOverviewTarget | null>(null);
  const [workspacesList, setWorkspacesList] = useState<WorkspaceRecord[]>([]);
  const directLoginInFlightRef = useRef(false);

  // Per-partner in-memory Google Drive state
  const [driveConnected, setDriveConnected] = useState(false);
  const [driveEmail, setDriveEmail] = useState<string | null>(null);
  const [driveConnecting, setDriveConnecting] = useState(false);
  const [driveBusy, setDriveBusy] = useState(false);
  const [driveFolderId, setDriveFolderId] = useState<string | null>(null);
  const [driveFolderUrl, setDriveFolderUrl] = useState<string | null>(null);
  const [driveFiles, setDriveFiles] = useState<DriveBackupFile[]>([]);

  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => {
    const saved = localStorage.getItem('farmo_theme');
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    return 'system';
  });

  const [themeColors, setThemeColorsState] = useState<ThemeColors>(() => {
    try {
      const raw = localStorage.getItem('farmo_theme_colors');
      if (raw) return { ...DEFAULT_THEME_COLORS, ...(JSON.parse(raw) as ThemeColors) };
    } catch {
      // ignore invalid JSON
    }
    return DEFAULT_THEME_COLORS;
  });

  const [viewportPreview, setViewportPreview] = useState<ViewportPreview>('auto');
  const [globalFilter, setGlobalFilter] = useState<GlobalFilterState>({
    year: '',
    month: '',
    cycleId: '',
    startDate: '',
    endDate: '',
  });

  const [settings, setSettings] = useState<AppSettings>({
    ...DEFAULT_APP_SETTINGS,
    updatedBy: '',
  });
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [masterData, setMasterData] = useState<MasterDataItem[]>([]);
  const [cycles, setCycles] = useState<MasterDataItem[]>([]);
  const [products, setProducts] = useState<MasterDataItem[]>([]);
  const [customers, setCustomers] = useState<MasterDataItem[]>([]);
  const [vendors, setVendors] = useState<MasterDataItem[]>([]);
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [production, setProduction] = useState<ProductionRecord[]>([]);
  const [baglogs, setBaglogs] = useState<BaglogBatch[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [payroll, setPayroll] = useState<PayrollPayment[]>([]);
  const [climate, setClimate] = useState<ClimateRecord[]>([]);
  const [journalEntries, setJournalEntries] = useState<JournalEntryRecord[]>([]);
  const [journalLines, setJournalLines] = useState<JournalLineRecord[]>([]);
  const [opex, setOpex] = useState<OpexRecord[]>([]);
  const [capex, setCapex] = useState<CapexRecord[]>([]);
  const [assets, setAssets] = useState<AssetRecord[]>([]);
  const [investors, setInvestors] = useState<InvestorRecord[]>([]);
  const [investorCapital, setInvestorCapital] = useState<InvestorCapitalLog[]>([]);
  const [profitSharingSnapshots, setProfitSharingSnapshots] = useState<ProfitSharingSnapshot[]>([]);
  const [profitSimulations, setProfitSimulations] = useState<ProfitSimulationRecord[]>([]);
  const [reconciliation, setReconciliation] = useState<ReconciliationItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [usersList, setUsersList] = useState<UserAccount[]>([]);
  const [partnerUsersList, setPartnerUsersList] = useState<UserAccount[]>([]);
  const [invitesList, setInvitesList] = useState<UserInvite[]>([]);
  const [rolesList, setRolesList] = useState<RoleConfigRecord[]>([]);
  const [roleChecklists, setRoleChecklists] = useState<RoleChecklistItem[]>([]);

  const effectiveSettings = useMemo(
    () => mergeMasterOperationalParamsIntoSettings(settings, masterData),
    [settings, masterData]
  );

  const subscriptionStatus = useMemo(
    () =>
      evaluateSubscriptionPeriod(
        userAccount?.subscriptionStartDate,
        userAccount?.subscriptionEndDate
      ),
    [userAccount?.subscriptionStartDate, userAccount?.subscriptionEndDate]
  );

  const masterIntegration = useMemo(
    () =>
      buildMasterDataIntegrationSnapshot({
        masterData,
        cycles,
        products,
        customers,
        vendors,
        investors,
        accounts,
        transactions,
        sales,
        opex,
        capex,
        production,
        attendance,
        payroll,
        climate,
        settings: effectiveSettings,
      }),
    [
      masterData,
      cycles,
      products,
      customers,
      vendors,
      investors,
      accounts,
      transactions,
      sales,
      opex,
      capex,
      production,
      attendance,
      payroll,
      climate,
      effectiveSettings,
    ]
  );

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setThemeModeState(mode);
    localStorage.setItem('farmo_theme', mode);
  }, []);

  const setThemeColors = useCallback((colors: ThemeColors) => {
    setThemeColorsState(colors);
    localStorage.setItem('farmo_theme_colors', JSON.stringify(colors));
    applyThemeColors(colors);
  }, []);

  useEffect(() => {
    applyThemeColors(themeColors);
  }, [themeColors]);

  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const shouldDark = themeMode === 'dark' || (themeMode === 'system' && prefersDark);
      root.classList.toggle('dark', shouldDark);
    };
    apply();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [themeMode]);

  useEffect(() => {
    testConnection();
  }, []);

  const loadAuthorizedCollections = useCallback(
    async (acc: UserAccount, overviewTarget: PartnerOverviewTarget | null = null) => {
      setDataLoading(true);
      try {
        const canInspectPartners = acc.role === 'Super Admin' && !isIsolatedTenant(acc);
        const isOverview = Boolean(canInspectPartners && overviewTarget?.tenantId);
        const activeTenantId = isOverview
          ? overviewTarget!.tenantId
          : getEffectiveTenantId(acc);
        const isolated = isOverview ? true : isIsolatedTenant(acc);
        const canSeeUsers = canViewUsersModule(acc);

        const safeFetch = async <T,>(
          allowed: boolean,
          colName: string,
          orderField = 'createdAt',
          lim = 500
        ): Promise<T[]> => {
          if (!allowed) return [];
          try {
            const snap = await getDocs(
              query(tenantCollection(activeTenantId, colName), orderBy(orderField, 'desc'), limit(lim))
            );
            return snap.docs.map((d) => ({ id: d.id, ...d.data() } as T));
          } catch (err) {
            console.warn(`[safeFetch:${colName}]`, err);
            return [];
          }
        };

        const safeUsers = async (): Promise<{
          workspaceUsers: UserAccount[];
          partnerAdmins: UserAccount[];
        }> => {
          if (!canSeeUsers) return { workspaceUsers: [], partnerAdmins: [] };
          try {
            if (isIsolatedTenant(acc) && !isOverview) {
              const snap = await getDocs(
                query(collection(db, 'users'), where('tenantId', '==', activeTenantId), limit(200))
              );
              const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as unknown as UserAccount));
              return { workspaceUsers: list, partnerAdmins: [] };
            }
            const snap = await getDocs(
              query(collection(db, 'users'), orderBy('createdAt', 'desc'), limit(200))
            );
            const all = snap.docs.map((d) => ({ id: d.id, ...d.data() } as unknown as UserAccount));
            if (isOverview) {
              return {
                workspaceUsers: all.filter((u) => u.tenantId === activeTenantId),
                partnerAdmins: all.filter((u) => isIsolatedTenant(u) && u.role === 'Super Admin'),
              };
            }
            return {
              workspaceUsers: all.filter((u) => !isIsolatedTenant(u)),
              partnerAdmins: all.filter((u) => isIsolatedTenant(u) && u.role === 'Super Admin'),
            };
          } catch (err) {
            console.warn('[safeUsers]', err);
            return { workspaceUsers: [], partnerAdmins: [] };
          }
        };

        const safeInvites = async (): Promise<UserInvite[]> => {
          if (!canSeeUsers) return [];
          try {
            if (isIsolatedTenant(acc) && !isOverview) {
              const snap = await getDocs(
                query(collection(db, 'userInvites'), where('tenantId', '==', activeTenantId), limit(200))
              );
              return snap.docs.map((d) => ({ id: d.id, ...d.data() } as UserInvite));
            }
            const snap = await getDocs(
              query(collection(db, 'userInvites'), orderBy('createdAt', 'desc'), limit(200))
            );
            const all = snap.docs.map((d) => ({ id: d.id, ...d.data() } as UserInvite));
            if (isOverview) {
              return all.filter((inv) => inv.tenantId === activeTenantId);
            }
            if (canManagePartnerSuperAdmins(acc)) {
              return all.filter(
                (inv) => !inv.invitedByTenantId || inv.invitedByTenantId === DEFAULT_TENANT_ID
              );
            }
            return all.filter((inv) => !isIsolatedTenant(inv));
          } catch (err) {
            console.warn('[safeInvites]', err);
            return [];
          }
        };

        const safeWorkspaces = async (): Promise<WorkspaceRecord[]> => {
          if (!canInspectPartners) return [];
          try {
            const snap = await getDocs(
              query(collection(db, 'workspaces'), orderBy('createdAt', 'desc'), limit(200))
            );
            return snap.docs.map((d) => ({ ...(d.data() as WorkspaceRecord), tenantId: d.id }));
          } catch (err) {
            console.warn('[safeWorkspaces]', err);
            return [];
          }
        };

        const safeSettings = async () => {
          try {
            const s = await getDoc(tenantDoc(activeTenantId, 'appSettings', 'default'));
            if (s.exists()) {
              const merged = { ...DEFAULT_APP_SETTINGS, ...(s.data() as AppSettings) };
              setSettings(merged);
              if (!isOverview) {
                setCachedAppBranding({
                  appLogoUrl: merged.appLogoUrl || '',
                  farmName: merged.farmName,
                });
              }
            } else {
              const fallbackSettings: AppSettings = {
                ...DEFAULT_APP_SETTINGS,
                farmName:
                  overviewTarget?.workspaceName ||
                  acc.workspaceName ||
                  DEFAULT_APP_SETTINGS.farmName,
                updatedBy: '',
              };
              setSettings(fallbackSettings);
            }
          } catch {
            // keep default
          }
        };

        const safeRoles = async (): Promise<RoleConfigRecord[]> => {
          if (!canSeeUsers) return [];
          try {
            const snap = await getDocs(query(tenantCollection(activeTenantId, 'roles'), limit(20)));
            return snap.docs.map((d) => ({ id: d.id, ...d.data() } as RoleConfigRecord));
          } catch {
            return [];
          }
        };

        const allowView = (mod: Parameters<typeof hasUserPermission>[1]) =>
          isOverview || hasUserPermission(acc, mod, 'view');

        const [
          accs,
          md,
          cycs,
          prds,
          custs,
          vends,
          trxs,
          sls,
          invs,
          prods,
          bags,
          atts,
          pays,
          clim,
          jes,
          jls,
          opx,
          cpx,
          asts,
          invsList,
          invCaps,
          snaps,
          sims,
          recons,
          logs,
          usrs,
          invsInvites,
          rls,
          chkList,
          wsList,
        ] = await Promise.all([
          safeFetch<AccountRecord>(
            allowView('journal') || allowView('masterData') || allowView('transactions'),
            'accounts',
            'code',
            200
          ),
          safeFetch<MasterDataItem>(true, 'masterData', 'createdAt', 500),
          safeFetch<MasterDataItem>(true, 'productionCycles', 'createdAt', 100),
          safeFetch<MasterDataItem>(true, 'products', 'createdAt', 200),
          safeFetch<MasterDataItem>(
            allowView('masterData') ||
              allowView('sales') ||
              allowView('invoices') ||
              allowView('transactions'),
            'customers',
            'createdAt',
            300
          ),
          safeFetch<MasterDataItem>(
            allowView('masterData') || allowView('opex') || allowView('capex') || allowView('transactions'),
            'vendors',
            'createdAt',
            300
          ),
          safeFetch<TransactionRecord>(allowView('transactions'), 'transactions', 'date', 1000),
          safeFetch<SaleRecord>(allowView('sales'), 'sales', 'date', 1000),
          safeFetch<InvoiceRecord>(allowView('invoices'), 'invoices', 'invoiceDate', 500),
          safeFetch<ProductionRecord>(allowView('production'), 'production', 'date', 1000),
          safeFetch<BaglogBatch>(allowView('production'), 'baglogs', 'entryDate', 300),
          safeFetch<AttendanceRecord>(allowView('payroll'), 'attendance', 'date', 1000),
          safeFetch<PayrollPayment>(allowView('payroll'), 'payroll', 'date', 500),
          safeFetch<ClimateRecord>(allowView('climate'), 'climateMonitoring', 'date', 1000),
          safeFetch<JournalEntryRecord>(allowView('journal'), 'journalEntries', 'date', 1000),
          safeFetch<JournalLineRecord>(allowView('journal'), 'journalLines', 'date', 2000),
          safeFetch<OpexRecord>(allowView('opex'), 'opex', 'date', 1000),
          safeFetch<CapexRecord>(allowView('capex'), 'capex', 'date', 500),
          safeFetch<AssetRecord>(allowView('capex'), 'assets', 'acquisitionDate', 500),
          safeFetch<InvestorRecord>(
            allowView('profitSharing') || allowView('masterData'),
            'investors',
            'createdAt',
            200
          ),
          safeFetch<InvestorCapitalLog>(allowView('profitSharing'), 'investorCapital', 'date', 500),
          safeFetch<ProfitSharingSnapshot>(
            allowView('profitSharing'),
            'profitSharingSnapshots',
            'createdAt',
            200
          ),
          safeFetch<ProfitSimulationRecord>(allowView('simulation'), 'profitSimulations', 'createdAt', 100),
          safeFetch<ReconciliationItem>(allowView('reconciliation'), 'reconciliation', 'updatedAt', 100),
          safeFetch<AuditLogRecord>(allowView('auditLogs'), 'auditLogs', 'createdAt', 500),
          safeUsers(),
          safeInvites(),
          safeRoles(),
          safeFetch<RoleChecklistItem>(true, 'roleChecklists', 'createdAt', 300),
          safeWorkspaces(),
          safeSettings(),
        ]);

        setAccounts(accs);
        setMasterData(md);
        setCycles(cycs);
        setProducts(prds);
        setCustomers(custs);
        setVendors(vends);
        setTransactions(trxs);
        setSales(sls);
        setInvoices(invs);
        setProduction(prods);
        setBaglogs(bags);
        setAttendance(atts);
        setPayroll(pays);
        setClimate(clim);
        setJournalEntries(jes);
        setJournalLines(jls);
        setOpex(opx);
        setCapex(cpx);
        setAssets(asts);
        setInvestors(invsList);
        setInvestorCapital(invCaps);
        setProfitSharingSnapshots(snaps);
        setProfitSimulations(sims);
        setReconciliation(recons);
        setAuditLogs(logs);
        setUsersList(usrs.workspaceUsers);
        setPartnerUsersList(usrs.partnerAdmins);
        setInvitesList(invsInvites);
        setRolesList(rls);
        setRoleChecklists(chkList);
        if (canInspectPartners) {
          setWorkspacesList(wsList);
        }
        void isolated;
      } finally {
        setDataLoading(false);
      }
    },
    []
  );

  const refreshAllData = useCallback(async () => {
    if (userAccount) {
      await loadAuthorizedCollections(userAccount, partnerOverview);
    }
  }, [userAccount, partnerOverview, loadAuthorizedCollections]);

  const resetDriveState = useCallback(() => {
    clearDriveTokenCache();
    setDriveConnected(false);
    setDriveEmail(null);
    setDriveFolderId(null);
    setDriveFolderUrl(null);
    setDriveFiles([]);
  }, []);

  const enterPartnerOverview = useCallback(
    async (target: PartnerOverviewTarget) => {
      if (!userAccount || userAccount.role !== 'Super Admin' || isIsolatedTenant(userAccount)) {
        return;
      }
      resetDriveState();
      setPartnerOverview(target);
      await loadAuthorizedCollections(userAccount, target);
    },
    [userAccount, loadAuthorizedCollections, resetDriveState]
  );

  const exitPartnerOverview = useCallback(async () => {
    if (!userAccount) return;
    resetDriveState();
    setPartnerOverview(null);
    await loadAuthorizedCollections(userAccount, null);
  }, [userAccount, loadAuthorizedCollections, resetDriveState]);

  const runAuthResolution = useCallback(
    async (u: User) => {
      setAuthState('loading');
      setLookupMismatchMessage(null);
      setInactiveReason(null);
      const activeLookup = readStoredPendingLookup();
      try {
        const res = await resolveAuthenticatedUser(u, activeLookup);
        setBootstrap(res.bootstrap || null);
        setPendingInvite(res.pendingInvite || null);
        if (res.lookupMismatchMessage) {
          setLookupMismatchMessage(res.lookupMismatchMessage);
        }
        if (res.state === 'needs_bootstrap') {
          setAuthState('needs_bootstrap');
        } else if (res.state === 'pending_approval') {
          setAuthState('pending_approval');
        } else if (res.state === 'uninvited') {
          setAuthState('uninvited');
        } else if (res.state === 'inactive') {
          setUserAccount(res.userAccount || null);
          setInactiveReason(res.inactiveReason || null);
          setAuthState('inactive');
        } else if (res.state === 'active' && res.userAccount) {
          writeStoredPendingLookup(null);
          setPendingLoginLookup(null);
          setInactiveReason(null);
          setPartnerOverview(null);
          setUserAccount(res.userAccount);
          if (res.userAccount.themeMode) {
            setThemeMode(res.userAccount.themeMode);
          }
          if (res.userAccount.themeColors) {
            setThemeColors(res.userAccount.themeColors);
          }
          setAuthState('authenticated');
          await loadAuthorizedCollections(res.userAccount, null);
        }
      } catch (err) {
        if (isFirestoreUnavailableError(err)) {
          setAuthState('connection_error');
        } else {
          setAuthState('signed_out');
        }
      }
    },
    [loadAuthorizedCollections, setThemeMode, setThemeColors]
  );

  const retryAuthConnection = useCallback(async () => {
    const current = auth.currentUser || firebaseUser;
    if (!current) {
      setAuthState('signed_out');
      return;
    }
    await testConnection();
    await runAuthResolution(current);
  }, [firebaseUser, runAuthResolution]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (u) => {
      setFirebaseUser(u);
      if (!u) {
        resetDriveState();
        setUserAccount(null);
        setPendingInvite(null);
        setPartnerOverview(null);
        setWorkspacesList([]);
        setLookupMismatchMessage(null);
        setInactiveReason(null);
        setAuthState('signed_out');
        return;
      }
      if (directLoginInFlightRef.current) {
        return;
      }
      await runAuthResolution(u);
    });
    return unsub;
  }, [runAuthResolution, resetDriveState]);

  useEffect(() => {
    const handleOnline = () => {
      if (authState === 'connection_error' && (auth.currentUser || firebaseUser)) {
        void retryAuthConnection();
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [authState, firebaseUser, retryAuthConnection]);

  const loginWithGoogle = async () => {
    await signInWithPopup(auth, googleProvider);
  };

  const loginWithEmailPassword = async (identifier: string, password: string) => {
    await signInWithEmailOrUsername(identifier, password);
  };

  const sendPasswordReset = async (identifier: string) => {
    return sendResetPasswordForIdentifier(identifier);
  };

  const changeMyPassword = async (currentPassword: string, newPassword: string) => {
    await changeOwnPassword(currentPassword, newPassword);
  };

  const loginWithIdentifierDirect = async (type: LoginLookupType, rawValue: string) => {
    directLoginInFlightRef.current = true;
    try {
      const acc = await loginWithDirectIdentifier(type, rawValue);
      writeStoredPendingLookup(null);
      setPendingLoginLookup(null);
      setLookupMismatchMessage(null);
      setPartnerOverview(null);
      setUserAccount(acc);
      if (acc.themeMode) {
        setThemeMode(acc.themeMode);
      }
      if (acc.themeColors) {
        setThemeColors(acc.themeColors);
      }
      setAuthState('authenticated');
      await loadAuthorizedCollections(acc, null);
    } finally {
      directLoginInFlightRef.current = false;
    }
  };

  const verifyLoginIdentifier = async (
    type: LoginLookupType,
    rawValue: string
  ): Promise<LoginLookupRecord> => {
    const record = await lookupLoginAccess(type, rawValue);
    if (!record) {
      throw new Error(
        type === 'phone'
          ? 'Nomor HP ini belum didaftarkan oleh Super Admin.'
          : 'Kode Mitra ini belum didaftarkan oleh Super Admin.'
      );
    }
    if (record.status === 'inactive') {
      throw new Error('Akses untuk Nomor HP / Kode Mitra ini sedang dinonaktifkan oleh Super Admin.');
    }
    writeStoredPendingLookup(record);
    setPendingLoginLookup(record);
    setLookupMismatchMessage(null);
    return record;
  };

  const clearPendingLoginLookup = () => {
    writeStoredPendingLookup(null);
    setPendingLoginLookup(null);
    setLookupMismatchMessage(null);
  };

  const claimInviteByIdentifier = async (type: LoginLookupType, rawValue: string) => {
    if (!firebaseUser) {
      throw new Error('Silakan masuk dengan Google terlebih dahulu.');
    }
    const invite = await resolveInviteByLookupForSignedInUser(firebaseUser, type, rawValue);
    setLookupMismatchMessage(null);
    setPendingInvite(invite);
    setAuthState('pending_approval');
  };

  const logoutUser = async () => {
    if (userAccount) {
      try {
        await writeAuditLog({
          user: userAccount,
          actionType: 'Logout',
          module: 'users',
          targetId: userAccount.uid,
          description: `Pengguna ${userAccount.email} keluar dari sistem.`,
        });
      } catch {
        // ignore if already revoked
      }
    }
    resetDriveState();
    writeStoredPendingLookup(null);
    setPendingLoginLookup(null);
    setLookupMismatchMessage(null);
    setInactiveReason(null);
    setPartnerOverview(null);
    setWorkspacesList([]);
    await signOut(auth);
  };

  const claimSuperAdminNow = async () => {
    if (!firebaseUser) return;
    const acc = await claimFirstSuperAdmin(firebaseUser);
    writeStoredPendingLookup(null);
    setPendingLoginLookup(null);
    setUserAccount(acc);
    setAuthState('authenticated');
    await loadAuthorizedCollections(acc, null);
  };

  const confirmInviteNow = async () => {
    if (!firebaseUser || !pendingInvite) return;
    const acc = await confirmAndClaimInvite(firebaseUser, pendingInvite);
    writeStoredPendingLookup(null);
    setPendingLoginLookup(null);
    setLookupMismatchMessage(null);
    setPendingInvite(null);
    setUserAccount(acc);
    setAuthState('authenticated');
    await loadAuthorizedCollections(acc, null);
  };

  const declineInviteNow = async () => {
    setPendingInvite(null);
    await logoutUser();
  };

  const updateMyProfile = async (updates: {
    displayName: string;
    photoURL: string;
    themeMode: ThemeMode;
    themeColors: ThemeColors;
  }) => {
    if (!userAccount) return;
    const updated = await updateUserProfile(userAccount, updates);
    setUserAccount(updated);
    setThemeMode(updates.themeMode);
    setThemeColors(updates.themeColors);
  };

  const getActiveWorkspaceTitle = useCallback(() => {
    return (
      effectiveSettings.farmName ||
      userAccount?.workspaceName ||
      'Tiramo Farm'
    );
  }, [effectiveSettings.farmName, userAccount?.workspaceName]);

  const requireDriveSession = useCallback(async () => {
    if (partnerOverview) {
      throw new Error('Operasi Google Drive dinonaktifkan saat mode Overview baca-saja.');
    }
    const { accessToken, email } = getCachedDriveSession();
    if (!accessToken) {
      resetDriveState();
      throw new Error(
        'Sesi Google Drive belum terhubung atau telah berakhir. Klik "Hubungkan Google Drive" terlebih dahulu.'
      );
    }
    let folderId = driveFolderId;
    if (!folderId) {
      const folder = await ensureWorkspaceDriveFolder(accessToken, getActiveWorkspaceTitle());
      folderId = folder.id;
      setDriveFolderId(folder.id);
      setDriveFolderUrl(folder.webViewLink || null);
    }
    return { accessToken, email, folderId };
  }, [partnerOverview, driveFolderId, getActiveWorkspaceTitle, resetDriveState]);

  const handleDriveError = useCallback(
    (err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('telah berakhir') || msg.includes('(401)')) {
        resetDriveState();
      }
    },
    [resetDriveState]
  );

  const connectGoogleDrive = useCallback(async () => {
    if (partnerOverview) {
      throw new Error('Mode Overview hanya baca. Kembali ke workspace Anda untuk menghubungkan Drive.');
    }
    setDriveConnecting(true);
    try {
      const session = await connectGoogleDriveInMemory();
      const folder = await ensureWorkspaceDriveFolder(
        session.accessToken,
        getActiveWorkspaceTitle()
      );
      const files = await listWorkspaceDriveFiles(session.accessToken, folder.id);
      setDriveConnected(true);
      setDriveEmail(session.email || null);
      setDriveFolderId(folder.id);
      setDriveFolderUrl(folder.webViewLink || null);
      setDriveFiles(files);
    } catch (err) {
      handleDriveError(err);
      throw err;
    } finally {
      setDriveConnecting(false);
    }
  }, [partnerOverview, getActiveWorkspaceTitle, handleDriveError]);

  const disconnectGoogleDrive = useCallback(() => {
    resetDriveState();
  }, [resetDriveState]);

  const refreshDriveFiles = useCallback(async () => {
    setDriveBusy(true);
    try {
      const { accessToken, folderId } = await requireDriveSession();
      const files = await listWorkspaceDriveFiles(accessToken, folderId);
      setDriveFiles(files);
    } catch (err) {
      handleDriveError(err);
      throw err;
    } finally {
      setDriveBusy(false);
    }
  }, [requireDriveSession, handleDriveError]);

  const saveJsonBackupToDrive = useCallback(
    async (overwriteFileId?: string): Promise<DriveBackupFile> => {
      if (!userAccount) {
        throw new Error('Sesi pengguna tidak aktif.');
      }
      setDriveBusy(true);
      try {
        const { accessToken, folderId } = await requireDriveSession();
        const wsName = getActiveWorkspaceTitle();
        const effTenantId = getEffectiveTenantId(userAccount);
        const stripMeta = <T extends object>(arr: T[]) =>
          arr.map((item) => ({ ...(item as Record<string, unknown>) }));

        const snapshot: WorkspaceDriveSnapshot = {
          app: 'FARMO HUB',
          version: 1,
          exportedAt: new Date().toISOString(),
          tenantId: effTenantId,
          workspaceName: wsName,
          exportedBy: userAccount.displayName || userAccount.email || userAccount.uid,
          settings: effectiveSettings,
          collections: {
            accounts: stripMeta(accounts),
            masterData: stripMeta(masterData),
            productionCycles: stripMeta(cycles),
            products: stripMeta(products),
            customers: stripMeta(customers),
            vendors: stripMeta(vendors),
            investors: stripMeta(investors),
            transactions: stripMeta(transactions),
            sales: stripMeta(sales),
            invoices: stripMeta(invoices),
            production: stripMeta(production),
            baglogs: stripMeta(baglogs),
            attendance: stripMeta(attendance),
            payroll: stripMeta(payroll),
            climateMonitoring: stripMeta(climate),
            journalEntries: stripMeta(journalEntries),
            journalLines: stripMeta(journalLines),
            opex: stripMeta(opex),
            capex: stripMeta(capex),
            assets: stripMeta(assets),
            investorCapital: stripMeta(investorCapital),
            profitSharingSnapshots: stripMeta(profitSharingSnapshots),
            profitSimulations: stripMeta(profitSimulations),
            reconciliation: stripMeta(reconciliation),
          },
        };

        const safeSlug = wsName
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 32) || 'workspace';
        const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
        const existingTarget = overwriteFileId
          ? driveFiles.find((f) => f.id === overwriteFileId)
          : undefined;
        const fileName = existingTarget?.name || `FARMO_HUB_${safeSlug}_${stamp}.json`;

        const uploaded = await uploadMultipartFileToDrive(accessToken, {
          folderId,
          fileName,
          mimeType: 'application/json',
          bodyBlob: new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' }),
          existingFileId: overwriteFileId,
        });
        const files = await listWorkspaceDriveFiles(accessToken, folderId);
        setDriveFiles(files);
        await writeAuditLog({
          user: userAccount,
          actionType: overwriteFileId ? 'Perbarui Cadangan Drive' : 'Simpan Cadangan Drive',
          module: 'settings',
          targetId: uploaded.id,
          afterSummary: `${uploaded.name} (${wsName})`,
          description: `${overwriteFileId ? 'Memperbarui' : 'Menyimpan'} snapshot data workspace ke Google Drive (${uploaded.name}).`,
        });
        return uploaded;
      } catch (err) {
        handleDriveError(err);
        throw err;
      } finally {
        setDriveBusy(false);
      }
    },
    [
      userAccount,
      requireDriveSession,
      getActiveWorkspaceTitle,
      effectiveSettings,
      accounts,
      masterData,
      cycles,
      products,
      customers,
      vendors,
      investors,
      transactions,
      sales,
      invoices,
      production,
      baglogs,
      attendance,
      payroll,
      climate,
      journalEntries,
      journalLines,
      opex,
      capex,
      assets,
      investorCapital,
      profitSharingSnapshots,
      profitSimulations,
      reconciliation,
      driveFiles,
      handleDriveError,
    ]
  );

  const saveExcelBackupToDrive = useCallback(async (): Promise<DriveBackupFile> => {
    if (!userAccount) {
      throw new Error('Sesi pengguna tidak aktif.');
    }
    setDriveBusy(true);
    try {
      const { accessToken, folderId } = await requireDriveSession();
      const wsName = getActiveWorkspaceTitle();
      const buffer = await buildMultiSheetExcelBuffer({
        sheets: [
          {
            sheetName: 'Transaksi',
            columns: [
              { key: 'trxNumber', header: 'No Transaksi', width: 20 },
              { key: 'date', header: 'Tanggal', width: 14 },
              { key: 'trxType', header: 'Jenis', width: 18 },
              { key: 'category', header: 'Kategori', width: 18 },
              { key: 'counterparty', header: 'Pihak', width: 22 },
              { key: 'description', header: 'Keterangan', width: 28 },
              { key: 'total', header: 'Total', width: 18, isCurrency: true },
              { key: 'paymentStatus', header: 'Status', width: 14 },
              { key: 'cycleId', header: 'Siklus', width: 14 },
            ],
            rows: transactions as unknown as Record<string, unknown>[],
          },
          {
            sheetName: 'Penjualan',
            columns: [
              { key: 'date', header: 'Tanggal', width: 14 },
              { key: 'customerName', header: 'Pelanggan', width: 22 },
              { key: 'productName', header: 'Produk', width: 20 },
              { key: 'productOwner', header: 'Pemilik', width: 18 },
              { key: 'volumeKg', header: 'Volume (KG)', width: 14, isNumber: true },
              { key: 'total', header: 'Total', width: 18, isCurrency: true },
              { key: 'paymentStatus', header: 'Status', width: 14 },
            ],
            rows: sales as unknown as Record<string, unknown>[],
          },
          {
            sheetName: 'Produksi',
            columns: [
              { key: 'date', header: 'Tanggal', width: 14 },
              { key: 'cycleId', header: 'Siklus', width: 14 },
              { key: 'harvestKg', header: 'Panen (KG)', width: 14, isNumber: true },
              { key: 'soldKg', header: 'Terjual (KG)', width: 14, isNumber: true },
              { key: 'freeKg', header: 'Gratis (KG)', width: 14, isNumber: true },
              { key: 'baglogCount', header: 'Baglog', width: 14, isNumber: true },
              { key: 'notes', header: 'Catatan', width: 26 },
            ],
            rows: production as unknown as Record<string, unknown>[],
          },
          {
            sheetName: 'OPEX',
            columns: [
              { key: 'date', header: 'Tanggal', width: 14 },
              { key: 'category', header: 'Kategori', width: 18 },
              { key: 'item', header: 'Item', width: 22 },
              { key: 'total', header: 'Total', width: 18, isCurrency: true },
              { key: 'allocationScheme', header: 'Alokasi', width: 16 },
              { key: 'cycleId', header: 'Siklus', width: 14 },
            ],
            rows: opex as unknown as Record<string, unknown>[],
          },
          {
            sheetName: 'CAPEX',
            columns: [
              { key: 'date', header: 'Tanggal', width: 14 },
              { key: 'category', header: 'Kategori', width: 18 },
              { key: 'assetName', header: 'Nama Aset', width: 22 },
              { key: 'total', header: 'Nilai Perolehan', width: 18, isCurrency: true },
              { key: 'usefulLifeMonths', header: 'Umur (Bln)', width: 12, isNumber: true },
              { key: 'monthlyDepreciation', header: 'Penyusutan/Bln', width: 18, isCurrency: true },
            ],
            rows: capex as unknown as Record<string, unknown>[],
          },
          {
            sheetName: 'Investor',
            columns: [
              { key: 'name', header: 'Nama Investor', width: 24 },
              { key: 'agreedCapital', header: 'Modal Disepakati', width: 18, isCurrency: true },
              { key: 'actualCapital', header: 'Modal Aktual', width: 18, isCurrency: true },
              { key: 'ownershipPct', header: 'Porsi (%)', width: 12, isNumber: true },
              { key: 'baglogCount', header: 'Jumlah Baglog', width: 14, isNumber: true },
            ],
            rows: investors as unknown as Record<string, unknown>[],
          },
        ],
      });

      const safeSlug = wsName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 32) || 'workspace';
      const stamp = new Date().toISOString().slice(0, 10);
      const fileName = `Laporan_${safeSlug}_${stamp}.xlsx`;
      const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

      const uploaded = await uploadMultipartFileToDrive(accessToken, {
        folderId,
        fileName,
        mimeType,
        bodyBlob: new Blob([buffer], { type: mimeType }),
      });
      const files = await listWorkspaceDriveFiles(accessToken, folderId);
      setDriveFiles(files);
      await writeAuditLog({
        user: userAccount,
        actionType: 'Ekspor Excel ke Drive',
        module: 'settings',
        targetId: uploaded.id,
        afterSummary: `${uploaded.name} (${wsName})`,
        description: `Menyimpan laporan Excel multi-sheet ke Google Drive pribadi (${uploaded.name}).`,
      });
      return uploaded;
    } catch (err) {
      handleDriveError(err);
      throw err;
    } finally {
      setDriveBusy(false);
    }
  }, [
    userAccount,
    requireDriveSession,
    getActiveWorkspaceTitle,
    transactions,
    sales,
    production,
    opex,
    capex,
    investors,
    handleDriveError,
  ]);

  const restoreFromDriveFile = useCallback(
    async (fileId: string) => {
      if (!userAccount) {
        throw new Error('Sesi pengguna tidak aktif.');
      }
      setDriveBusy(true);
      try {
        const { accessToken } = await requireDriveSession();
        const snapshot = await downloadDriveJsonBackup(accessToken, fileId);
        const result = await restoreWorkspaceSnapshotToFirestore({
          snapshot,
          actor: userAccount,
        });
        await loadAuthorizedCollections(userAccount, null);
        return result;
      } catch (err) {
        handleDriveError(err);
        throw err;
      } finally {
        setDriveBusy(false);
      }
    },
    [userAccount, requireDriveSession, loadAuthorizedCollections, handleDriveError]
  );

  const deleteFileFromDrive = useCallback(
    async (fileId: string) => {
      if (!userAccount) {
        throw new Error('Sesi pengguna tidak aktif.');
      }
      setDriveBusy(true);
      try {
        const { accessToken, folderId } = await requireDriveSession();
        await deleteDriveFile(accessToken, fileId);
        const files = await listWorkspaceDriveFiles(accessToken, folderId);
        setDriveFiles(files);
        await writeAuditLog({
          user: userAccount,
          actionType: 'Hapus File Drive',
          module: 'settings',
          targetId: fileId,
          description: `Menghapus file cadangan dari Google Drive pribadi (${fileId}).`,
        });
      } catch (err) {
        handleDriveError(err);
        throw err;
      } finally {
        setDriveBusy(false);
      }
    },
    [userAccount, requireDriveSession, handleDriveError]
  );

  return (
    <AppContext.Provider
      value={{
        authState,
        firebaseUser,
        userAccount,
        pendingInvite,
        pendingLoginLookup,
        lookupMismatchMessage,
        inactiveReason,
        subscriptionStatus,
        bootstrap,
        dataLoading,
        themeMode,
        setThemeMode,
        themeColors,
        setThemeColors,
        updateMyProfile,
        viewportPreview,
        setViewportPreview,
        globalFilter,
        setGlobalFilter,
        loginWithGoogle,
        loginWithEmailPassword,
        sendPasswordReset,
        changeMyPassword,
        loginWithIdentifierDirect,
        verifyLoginIdentifier,
        clearPendingLoginLookup,
        claimInviteByIdentifier,
        logoutUser,
        claimSuperAdminNow,
        confirmInviteNow,
        declineInviteNow,
        retryAuthConnection,
        refreshAllData,
        driveConnected,
        driveEmail,
        driveConnecting,
        driveBusy,
        driveFolderId,
        driveFolderUrl,
        driveFiles,
        connectGoogleDrive,
        disconnectGoogleDrive,
        refreshDriveFiles,
        saveJsonBackupToDrive,
        saveExcelBackupToDrive,
        restoreFromDriveFile,
        deleteFileFromDrive,
        partnerOverview,
        isOverviewReadOnly: Boolean(partnerOverview),
        workspacesList,
        enterPartnerOverview,
        exitPartnerOverview,
        masterIntegration,
        settings: effectiveSettings,
        accounts,
        masterData,
        cycles,
        products,
        customers,
        vendors,
        transactions,
        sales,
        invoices,
        production,
        baglogs,
        attendance,
        payroll,
        climate,
        journalEntries,
        journalLines,
        opex,
        capex,
        assets,
        investors,
        investorCapital,
        profitSharingSnapshots,
        profitSimulations,
        reconciliation,
        auditLogs,
        usersList,
        partnerUsersList,
        invitesList,
        rolesList,
        roleChecklists,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}
