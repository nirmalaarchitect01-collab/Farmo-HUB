export type RoleName = 'Super Admin' | 'Admin' | 'Finance' | 'Pengelola' | 'Investor';

export type PermissionAction = 'view' | 'create' | 'edit' | 'delete' | 'approve' | 'export' | 'import';

export type ModuleKey =
  | 'dashboard'
  | 'statistics'
  | 'transactions'
  | 'invoices'
  | 'production'
  | 'payroll'
  | 'climate'
  | 'sales'
  | 'journal'
  | 'opex'
  | 'capex'
  | 'salesMonitor'
  | 'profitSharing'
  | 'simulation'
  | 'geminiAi'
  | 'reconciliation'
  | 'masterData'
  | 'auditLogs'
  | 'users'
  | 'settings';

export type PermissionMatrix = Record<ModuleKey, Record<PermissionAction, boolean>>;

export type ThemeMode = 'light' | 'dark' | 'system';
export type ViewportPreview = 'auto' | 'desktop' | 'tablet' | 'mobile';

export interface ThemeColors {
  preset?: string;
  primary: string;
  forest: string;
  gold: string;
}

export interface UserAccount {
  uid: string;
  email: string;
  username?: string;
  displayName: string;
  phoneNumber?: string;
  normalizedPhone?: string;
  partnerCode?: string;
  photoURL?: string;
  themeMode?: ThemeMode;
  themeColors?: ThemeColors;
  role: RoleName;
  status: 'active' | 'inactive';
  tenantId?: string;
  workspaceName?: string;
  restrictedToGrantedModules?: boolean;
  inviteId?: string;
  authMode?: 'google' | 'email_password' | 'direct_lookup';
  claimedLookupId?: string;
  subscriptionStartDate?: string;
  subscriptionEndDate?: string;
  permissions: PermissionMatrix;
  lastLoginAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UserInvite {
  id: string;
  email: string;
  username?: string;
  displayName: string;
  phoneNumber?: string;
  normalizedPhone?: string;
  partnerCode?: string;
  role: RoleName;
  status: 'active' | 'inactive' | 'claimed';
  approvalStatus?: 'pending' | 'approved';
  authMode?: 'google' | 'email_password' | 'direct_lookup';
  notifiedAt?: string;
  tenantId?: string;
  workspaceName?: string;
  invitedByTenantId?: string;
  restrictedToGrantedModules?: boolean;
  claimedLookupId?: string;
  subscriptionStartDate?: string;
  subscriptionEndDate?: string;
  permissions: PermissionMatrix;
  invitedByUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LoginLookupRecord {
  id: string;
  lookupType: 'phone' | 'partnerCode';
  inviteId: string;
  targetUid?: string;
  tenantId: string;
  workspaceName: string;
  role: RoleName;
  status: 'active' | 'inactive' | 'claimed';
  emailRequired: boolean;
  emailHintMasked?: string;
  subscriptionStartDate?: string;
  subscriptionEndDate?: string;
  updatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkspaceRecord {
  id: string;
  tenantId: string;
  workspaceName: string;
  ownerUid?: string;
  ownerEmail: string;
  ownerPhone?: string;
  partnerCode?: string;
  createdByUid: string;
  status: 'active' | 'inactive';
  subscriptionStartDate?: string;
  subscriptionEndDate?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkspaceProfileRecord {
  id: string;
  tenantId: string;
  workspaceName: string;
  ownerUid: string;
  ownerEmail?: string;
  ownerPhone?: string;
  partnerCode?: string;
  farmAddress?: string;
  farmWhatsapp?: string;
  status: 'active' | 'inactive';
  updatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface WorkspaceMemberRecord {
  id: string;
  uid: string;
  tenantId: string;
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
  updatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PublicBranding {
  appLogoUrl?: string;
  farmName: string;
  updatedBy?: string;
  updatedAt?: unknown;
}

export interface RoleChecklistItem {
  id: string;
  role: Exclude<RoleName, 'Super Admin'>;
  title: string;
  category?: string;
  description?: string;
  moduleKey?: ModuleKey;
  checked: boolean;
  checkedBy?: string;
  checkedAt?: string;
  required?: boolean;
  sortOrder?: number;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BootstrapConfig {
  superAdminUid: string;
  superAdminEmail: string;
  superAdminName: string;
  claimedAt: unknown;
}

export interface RoleConfigRecord {
  id: string;
  name: RoleName;
  description?: string;
  permissions: PermissionMatrix;
  updatedBy?: string;
  updatedAt?: unknown;
}

export type TransactionType =
  | 'Penjualan'
  | 'Penerimaan Modal'
  | 'Pengeluaran OPEX'
  | 'Pengeluaran CAPEX'
  | 'Pembayaran Utang'
  | 'Penerimaan Piutang'
  | 'Pengembalian Modal'
  | 'Pemberian Kasbon'
  | 'Penyesuaian Rekonsiliasi';

export interface TransactionRecord {
  id: string;
  trxNumber: string;
  date: string;
  trxType: TransactionType | string;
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
  debitAccountCode: string;
  creditAccountCode: string;
  validationStatus: string;
  approved?: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SaleRecord {
  id: string;
  transactionId: string;
  trxNumber?: string;
  date: string;
  buyerType?: string;
  productOwner: string;
  customerName: string;
  productName: string;
  volumeKg: number;
  pricePerKg?: number;
  total: number;
  paidAmount?: number;
  paymentStatus: string;
  paymentMethod?: string;
  isTiramoRevenue?: boolean;
  isConsignment?: boolean;
  isFree?: boolean;
  cycleId?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InvoiceItem {
  date?: string;
  trxNumber?: string;
  product: string;
  quantity: number;
  unit: string;
  unitPrice: number;
  subtotal: number;
}

export interface InvoiceRecord {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  periodStart?: string;
  periodEnd?: string;
  transactionId?: string;
  transactionIds?: string[];
  customerName: string;
  customerAddress?: string;
  customerWhatsapp?: string;
  items: InvoiceItem[];
  total: number;
  paidAmount?: number;
  notes?: string;
  paymentMethod?: string;
  bankInfo?: string;
  status: 'Lunas' | 'Piutang' | 'Sebagian';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProductionRecord {
  id: string;
  date: string;
  cycleId: string;
  harvestKg: number;
  soldKg: number;
  freeKg: number;
  baglogCount: number;
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface BaglogBatch {
  id: string;
  batchCode: string;
  cycleId: string;
  quantity: number;
  weightPerBaglogKg: number;
  potentialHarvestKg: number;
  entryDate: string;
  status: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AttendanceRecord {
  id: string;
  date: string;
  workerId: string;
  workerName: string;
  workDays: number;
  harvestKg?: number;
  wageScheme: 'Harian' | 'Per KG';
  rate: number;
  kgForWage?: number;
  totalWage: number;
  cycleId: string;
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PayrollPayment {
  id: string;
  date: string;
  workerId: string;
  workerName: string;
  amount: number;
  periodMonth?: string;
  paymentMethod: string;
  transactionId: string;
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ClimateRecord {
  id: string;
  date: string;
  temp07: number;
  rh07: number;
  temp12: number;
  rh12: number;
  temp15: number;
  rh15: number;
  avgTemp: number;
  avgRh: number;
  tempStatus: string;
  rhStatus: string;
  warning?: string;
  cycleId?: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AccountRecord {
  id: string;
  code: string;
  name: string;
  type: 'Aset' | 'Kewajiban' | 'Ekuitas' | 'Pendapatan' | 'Beban';
  normalBalance: 'Debit' | 'Kredit';
  active: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface JournalEntryRecord {
  id: string;
  journalNumber: string;
  date: string;
  transactionId: string;
  trxNumber: string;
  description: string;
  totalDebit: number;
  totalCredit: number;
  isCorrection?: boolean;
  correctsJournalId?: string;
  cycleId?: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface JournalLineRecord {
  id: string;
  journalEntryId: string;
  journalNumber?: string;
  date: string;
  transactionId?: string;
  trxNumber?: string;
  accountCode: string;
  accountName: string;
  description?: string;
  debit: number;
  credit: number;
  cycleId?: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface OpexRecord {
  id: string;
  transactionId: string;
  date: string;
  category: string;
  item: string;
  description?: string;
  quantity?: number;
  unit?: string;
  unitPrice?: number;
  total: number;
  ownerBearer?: string;
  allocationScheme: 'Merata' | 'Bobot Baglog' | 'Khusus';
  cycleId: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CapexRecord {
  id: string;
  transactionId: string;
  date: string;
  category: string;
  assetName: string;
  quantity?: number;
  unit?: string;
  unitPrice?: number;
  total: number;
  usefulLifeMonths: number;
  monthlyDepreciation: number;
  allocationScheme: 'CAPEX Umum' | 'CAPEX Rak';
  cycleId: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AssetRecord {
  id: string;
  capexId: string;
  assetName: string;
  category: string;
  acquisitionDate: string;
  acquisitionCost: number;
  usefulLifeMonths: number;
  monthlyDepreciation: number;
  active: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InvestorRecord {
  id: string;
  name: string;
  email?: string;
  agreedCapital: number;
  actualCapital: number;
  ownershipPct: number;
  baglogCount: number;
  opexWeightPct: number;
  capexWeightPct: number;
  effectiveDate: string;
  active: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InvestorCapitalLog {
  id: string;
  investorId: string;
  investorName: string;
  date: string;
  changeType: string;
  amount: number;
  transactionId?: string;
  notes?: string;
  createdBy: string;
  createdAt?: unknown;
}

export interface InvestorDistributionItem {
  investorId: string;
  investorName: string;
  ownershipPct: number;
  agreedCapital: number;
  actualCapital: number;
  opexAllocated: number;
  capexAllocated: number;
  profitShare: number;
  monthlyProfitShare: number;
  roiPct: number;
}

export interface ProfitSharingSnapshot {
  id: string;
  cycleId: string;
  cycleName: string;
  startDate?: string;
  cutoffDate?: string;
  cycleMonths?: number;
  includeOpex?: boolean;
  includeCapex?: boolean;
  includeZakat?: boolean;
  investorSharePct?: number;
  managementSharePct?: number;
  anjarSharePct?: number;
  mulkanSharePct?: number;
  finalizedAt?: unknown;
  finalizedBy: string;
  revenueTiramo: number;
  opexCycle: number;
  capexCycle: number;
  totalCost: number;
  netProfit: number;
  agreedNetProfit?: number;
  zakatRate: number;
  zakatAmount: number;
  profitAfterZakat: number;
  investorShare?: number;
  managementShare?: number;
  anjarShare: number;
  mulkanShare: number;
  investorDistributions: InvestorDistributionItem[];
  notes?: string;
  createdAt?: unknown;
  updatedBy?: string;
  updatedAt?: unknown;
}

export interface SimulationCycleInput {
  cycleIndex: number;
  label: string;
  revenueFactor: number;
  costFactor: number;
  revenue: number;
  totalCost: number;
  netProfit: number;
  zakat: number;
  profitAfterZakat: number;
  investorPool: number;
  investorShare?: number;
  managementShare?: number;
  anjarShare: number;
  mulkanShare: number;
}

export interface ProfitSimulationRecord {
  id: string;
  name: string;
  baseCycleId: string;
  cycles: SimulationCycleInput[];
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MasterDataItem {
  id: string;
  group: string;
  code: string;
  label: string;
  value?: string;
  numericValue?: number;
  extra?: Record<string, unknown>;
  active: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ReconciliationItem {
  id: string;
  key: string;
  label: string;
  referenceValue: number;
  notes?: string;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface AuditLogRecord {
  id: string;
  activityId: string;
  actorUid: string;
  actorName: string;
  actorEmail: string;
  actorRole: string;
  actionType: string;
  module: string;
  targetId?: string;
  beforeSummary?: string;
  afterSummary?: string;
  description: string;
  status: 'Sukses' | 'Gagal' | string;
  createdAt?: unknown;
}

export interface AppSettings {
  id?: string;
  farmName: string;
  farmAddress: string;
  farmWhatsapp: string;
  bankInfo: string;
  appLogoUrl?: string;
  zakatRate: number;
  investorSharePct?: number;
  managementSharePct?: number;
  anjarSharePct: number;
  mulkanSharePct: number;
  tempMin: number;
  tempMax: number;
  rhMin: number;
  rhMax: number;
  baglogExcellentMin: number;
  baglogGoodMin: number;
  baglogFairMin: number;
  harvestWageRatePerKg: number;
  reportCutoffDay: number;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface GlobalFilterState {
  year: string;
  month: string;
  cycleId: string;
  startDate: string;
  endDate: string;
}
