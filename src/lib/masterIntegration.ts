import {
  AccountRecord,
  AppSettings,
  AttendanceRecord,
  CapexRecord,
  ClimateRecord,
  InvestorRecord,
  MasterDataItem,
  OpexRecord,
  PayrollPayment,
  ProductionRecord,
  SaleRecord,
  TransactionRecord,
} from '../types/ims';
import {
  CUSTOM_SUBMENU_GROUP,
  CustomMasterSubmenuDef,
  OPERATIONAL_PARAM_DEFS,
  OPERATIONAL_PARAM_GROUP,
  parseCustomSubmenus,
} from './masterOptions';

export type MasterSyncSection =
  | 'Ringkasan'
  | 'Keuangan'
  | 'Operasional'
  | 'Analisis'
  | 'Audit & Sistem';

export interface IntegratedCustomSubmenuSummary {
  submenu: CustomMasterSubmenuDef;
  items: MasterDataItem[];
  activeItems: MasterDataItem[];
  usageCount: number;
}

export interface MasterDataIntegrationSnapshot {
  activeCounts: {
    customers: number;
    vendors: number;
    workers: number;
    owners: number;
    cycles: number;
    investors: number;
    products: number;
    paymentStatuses: number;
    paymentMethods: number;
    accounts: number;
    operationalParams: number;
    customSubmenus: number;
  };
  customSubmenusForSection: (section: MasterSyncSection) => IntegratedCustomSubmenuSummary[];
  allCustomSubmenus: IntegratedCustomSubmenuSummary[];
  operationalParamsReadyCount: number;
  unregisteredReferences: {
    customers: string[];
    owners: string[];
    products: string[];
    workers: string[];
    paymentMethods: string[];
    paymentStatuses: string[];
  };
  syncCoveragePct: number;
}

function norm(v?: string | null): string {
  return (v || '').trim().toLowerCase();
}

export function buildMasterDataIntegrationSnapshot(params: {
  masterData: MasterDataItem[];
  cycles: MasterDataItem[];
  products: MasterDataItem[];
  customers: MasterDataItem[];
  vendors: MasterDataItem[];
  investors: InvestorRecord[];
  accounts: AccountRecord[];
  transactions: TransactionRecord[];
  sales: SaleRecord[];
  opex: OpexRecord[];
  capex: CapexRecord[];
  production: ProductionRecord[];
  attendance: AttendanceRecord[];
  payroll: PayrollPayment[];
  climate: ClimateRecord[];
  settings: AppSettings;
}): MasterDataIntegrationSnapshot {
  const {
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
  } = params;

  const workers = masterData.filter((m) => m.group === 'Pekerja');
  const owners = masterData.filter((m) => m.group === 'Pemilik Produk');
  const paymentStatuses = masterData.filter((m) => m.group === 'Status Pembayaran');
  const paymentMethods = masterData.filter((m) => m.group === 'Metode Pembayaran');
  const opParams = masterData.filter((m) => m.group === OPERATIONAL_PARAM_GROUP);

  const customSubmenus = parseCustomSubmenus(masterData);

  // Build searchable corpus for usage counting of custom sub-menu items
  const recordStrings: string[] = [
    ...transactions.map((t) => `${t.category} ${t.counterparty || ''} ${t.item || ''} ${t.notes || ''} ${t.description || ''}`.toLowerCase()),
    ...sales.map((s) => `${s.customerName} ${s.productName} ${s.buyerType || ''} ${s.productOwner}`.toLowerCase()),
    ...opex.map((o) => `${o.category} ${o.item} ${o.description || ''}`.toLowerCase()),
    ...capex.map((c) => `${c.category} ${c.assetName}`.toLowerCase()),
    ...production.map((p) => `${p.cycleId} ${p.notes || ''}`.toLowerCase()),
    ...attendance.map((a) => `${a.workerName} ${a.notes || ''}`.toLowerCase()),
    ...payroll.map((p) => `${p.workerName} ${p.paymentMethod} ${p.notes || ''}`.toLowerCase()),
    ...climate.map((c) => `${c.cycleId || ''} ${c.warning || ''}`.toLowerCase()),
  ];

  const allCustomSubmenus: IntegratedCustomSubmenuSummary[] = customSubmenus.map((submenu) => {
    const items = masterData.filter(
      (m) => m.group === submenu.itemGroup && m.group !== CUSTOM_SUBMENU_GROUP
    );
    const activeItems = items.filter((m) => m.active !== false);
    const labels = activeItems.map((i) => norm(i.label)).filter(Boolean);
    const usageCount =
      labels.length === 0
        ? 0
        : recordStrings.reduce(
            (acc, text) => acc + (labels.some((lbl) => text.includes(lbl)) ? 1 : 0),
            0
          );
    return {
      submenu,
      items,
      activeItems,
      usageCount,
    };
  });

  // Unregistered references audit (Audit & Sistem)
  const customerSet = new Set(customers.map((c) => norm(c.label)).filter(Boolean));
  const ownerSet = new Set([
    'tiramo farm',
    ...owners.map((o) => norm(o.label)),
    ...investors.map((i) => norm(i.name)),
  ]);
  const productSet = new Set(products.map((p) => norm(p.label)).filter(Boolean));
  const workerSet = new Set(workers.map((w) => norm(w.label)).filter(Boolean));
  const methodSet = new Set(paymentMethods.map((m) => norm(m.label)).filter(Boolean));
  const statusSet = new Set(paymentStatuses.map((s) => norm(s.label)).filter(Boolean));

  const missingCustomers = new Set<string>();
  const missingOwners = new Set<string>();
  const missingProducts = new Set<string>();
  const missingWorkers = new Set<string>();
  const missingMethods = new Set<string>();
  const missingStatuses = new Set<string>();

  for (const s of sales) {
    if (s.customerName && !customerSet.has(norm(s.customerName))) missingCustomers.add(s.customerName);
    if (s.productOwner && !ownerSet.has(norm(s.productOwner))) missingOwners.add(s.productOwner);
    if (s.productName && !productSet.has(norm(s.productName))) missingProducts.add(s.productName);
    if (s.paymentMethod && methodSet.size > 0 && !methodSet.has(norm(s.paymentMethod))) {
      missingMethods.add(s.paymentMethod);
    }
    if (s.paymentStatus && statusSet.size > 0 && !statusSet.has(norm(s.paymentStatus))) {
      missingStatuses.add(s.paymentStatus);
    }
  }
  for (const t of transactions) {
    if (t.paymentMethod && methodSet.size > 0 && !methodSet.has(norm(t.paymentMethod))) {
      missingMethods.add(t.paymentMethod);
    }
    if (t.paymentStatus && statusSet.size > 0 && !statusSet.has(norm(t.paymentStatus))) {
      missingStatuses.add(t.paymentStatus);
    }
  }
  for (const a of attendance) {
    if (a.workerName && !workerSet.has(norm(a.workerName))) missingWorkers.add(a.workerName);
  }

  const operationalParamsReadyCount = OPERATIONAL_PARAM_DEFS.filter((def) =>
    opParams.some((p) => p.code === def.code && p.active !== false)
  ).length;

  const totalMissing =
    missingCustomers.size +
    missingOwners.size +
    missingProducts.size +
    missingWorkers.size +
    missingMethods.size +
    missingStatuses.size;
  const baselineRefs = Math.max(1, sales.length + transactions.length + attendance.length);
  const syncCoveragePct = Math.max(0, Math.min(100, Math.round((1 - totalMissing / baselineRefs) * 100)));

  return {
    activeCounts: {
      customers: customers.filter((c) => c.active !== false).length,
      vendors: vendors.filter((v) => v.active !== false).length,
      workers: workers.filter((w) => w.active !== false).length,
      owners: owners.filter((o) => o.active !== false).length,
      cycles: cycles.filter((c) => c.active !== false).length,
      investors: investors.filter((i) => i.active !== false).length,
      products: products.filter((p) => p.active !== false).length,
      paymentStatuses: paymentStatuses.filter((s) => s.active !== false).length,
      paymentMethods: paymentMethods.filter((m) => m.active !== false).length,
      accounts: accounts.filter((a) => a.active !== false).length,
      operationalParams: opParams.filter((p) => p.active !== false).length,
      customSubmenus: customSubmenus.filter((s) => s.active).length,
    },
    customSubmenusForSection: (section) =>
      allCustomSubmenus.filter(
        (entry) => entry.submenu.active && entry.submenu.linkedSections.includes(section)
      ),
    allCustomSubmenus,
    operationalParamsReadyCount,
    unregisteredReferences: {
      customers: Array.from(missingCustomers).slice(0, 8),
      owners: Array.from(missingOwners).slice(0, 8),
      products: Array.from(missingProducts).slice(0, 8),
      workers: Array.from(missingWorkers).slice(0, 8),
      paymentMethods: Array.from(missingMethods).slice(0, 8),
      paymentStatuses: Array.from(missingStatuses).slice(0, 8),
    },
    syncCoveragePct,
  };
}
