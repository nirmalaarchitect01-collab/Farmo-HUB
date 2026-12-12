import {
  AccountRecord,
  AppSettings,
  AssetRecord,
  AttendanceRecord,
  CapexRecord,
  ClimateRecord,
  InvestorDistributionItem,
  InvestorRecord,
  JournalLineRecord,
  MasterDataItem,
  OpexRecord,
  PayrollPayment,
  ProductionRecord,
  SaleRecord,
  SimulationCycleInput,
  TransactionRecord,
} from '../types/ims';

export function toIDR(value: number | string | undefined | null): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n);
}

export function formatIDR(value: number | undefined | null): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(toIDR(value));
}

export function formatNumber(value: number | undefined | null, decimals = 2): string {
  const n = Number(value) || 0;
  return new Intl.NumberFormat('id-ID', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(n);
}

export interface GeneratedJournalLineSpec {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  description: string;
}

export function getCashAccountCode(
  paymentMethod: string,
  masterData?: MasterDataItem[]
): { code: string; name: string } {
  const clean = (paymentMethod || '').trim();
  const lower = clean.toLowerCase();
  if (masterData && masterData.length > 0 && clean) {
    const matched = masterData.find(
      (m) =>
        m.group === 'Metode Pembayaran' &&
        (m.label.trim().toLowerCase() === lower || m.code.trim().toLowerCase() === lower)
    );
    const hint = (matched?.value || '').toLowerCase();
    if (hint.includes('1101') || hint.includes('tunai') || hint.includes('cash')) {
      return { code: '1101', name: 'Kas Tunai' };
    }
    if (hint.includes('1102') || hint.includes('bank') || hint.includes('qris') || hint.includes('transfer')) {
      return { code: '1102', name: 'Bank Tiramo' };
    }
  }
  if (lower.includes('tunai') || lower.includes('cash')) {
    return { code: '1101', name: 'Kas Tunai' };
  }
  return { code: '1102', name: 'Bank Tiramo' };
}

export function getOpexExpenseAccount(category: string): { code: string; name: string } {
  const lower = (category || '').toLowerCase();
  if (lower.includes('baglog')) return { code: '5101', name: 'Beban Baglog' };
  if (lower.includes('upah')) return { code: '5102', name: 'Beban Upah Pekerja' };
  if (lower.includes('pekerja')) return { code: '5105', name: 'Beban Pekerja Lainnya' };
  if (lower.includes('perawatan') || lower.includes('maintenance')) return { code: '5104', name: 'Beban Perawatan Kumbung' };
  return { code: '5103', name: 'Beban Operasional Umum' };
}

export function resolveAccountName(code: string, accounts: AccountRecord[]): string {
  const found = accounts.find((a) => a.code === code);
  if (found) return found.name;
  const fallback: Record<string, string> = {
    '1101': 'Kas Tunai',
    '1102': 'Bank Tiramo',
    '1200': 'Piutang Usaha',
    '1300': 'Piutang Kasbon Pemilik',
    '1500': 'Aset Tetap CAPEX',
    '1590': 'Akumulasi Penyusutan Aset',
    '2100': 'Utang Usaha',
    '2200': 'Utang Titip Jual',
    '3100': 'Modal Investor',
    '3200': 'Penyesuaian Saldo & Ekuitas',
    '4100': 'Pendapatan Penjualan Jamur',
    '5101': 'Beban Baglog',
    '5102': 'Beban Upah Pekerja',
    '5103': 'Beban Operasional Umum',
    '5104': 'Beban Perawatan Kumbung',
    '5105': 'Beban Pekerja Lainnya',
    '5200': 'Beban Penyusutan CAPEX',
  };
  return fallback[code] || `Akun ${code}`;
}

export function mapTransactionAccounts(
  trx: Pick<
    TransactionRecord,
    | 'trxType'
    | 'category'
    | 'ownerName'
    | 'saleType'
    | 'paymentStatus'
    | 'paymentMethod'
    | 'total'
    | 'paidAmount'
    | 'description'
    | 'debitAccountCode'
    | 'creditAccountCode'
  >,
  accounts: AccountRecord[],
  masterData?: MasterDataItem[]
): {
  debitAccountCode: string;
  creditAccountCode: string;
  lines: GeneratedJournalLineSpec[];
  skipJournal: boolean;
} {
  const total = toIDR(trx.total);
  const cashAcc = getCashAccountCode(trx.paymentMethod, masterData);
  const desc = trx.description || `${trx.trxType} - ${trx.category}`;

  // Rule 6: Free sales create NO sales revenue journal
  if (trx.trxType === 'Penjualan' && (trx.saleType === 'Gratis' || trx.paymentStatus === 'Gratis' || total === 0)) {
    return {
      debitAccountCode: '0000',
      creditAccountCode: '0000',
      lines: [],
      skipJournal: true,
    };
  }

  if (trx.trxType === 'Penjualan') {
    const isConsignment = Boolean(trx.ownerName && trx.ownerName !== 'Tiramo Farm');
    const creditCode = isConsignment ? '2200' : '4100';
    const creditName = resolveAccountName(creditCode, accounts);

    if (trx.paymentStatus === 'Sebagian' && toIDR(trx.paidAmount) > 0 && toIDR(trx.paidAmount) < total) {
      const paid = toIDR(trx.paidAmount);
      const remainder = total - paid;
      return {
        debitAccountCode: cashAcc.code,
        creditAccountCode: creditCode,
        skipJournal: false,
        lines: [
          { accountCode: cashAcc.code, accountName: cashAcc.name, debit: paid, credit: 0, description: `${desc} (Bayar Sebagian)` },
          { accountCode: '1200', accountName: resolveAccountName('1200', accounts), debit: remainder, credit: 0, description: `${desc} (Sisa Piutang)` },
          { accountCode: creditCode, accountName: creditName, debit: 0, credit: total, description: desc },
        ],
      };
    }

    const isUnpaid = trx.paymentStatus === 'Piutang' || trx.paymentStatus === 'Belum Lunas' || trx.paymentStatus === 'Kredit';
    const debitCode = isUnpaid ? '1200' : cashAcc.code;
    const debitName = isUnpaid ? resolveAccountName('1200', accounts) : cashAcc.name;
    return {
      debitAccountCode: debitCode,
      creditAccountCode: creditCode,
      skipJournal: false,
      lines: [
        { accountCode: debitCode, accountName: debitName, debit: total, credit: 0, description: desc },
        { accountCode: creditCode, accountName: creditName, debit: 0, credit: total, description: desc },
      ],
    };
  }

  if (trx.trxType === 'Penerimaan Modal') {
    return {
      debitAccountCode: cashAcc.code,
      creditAccountCode: '3100',
      skipJournal: false,
      lines: [
        { accountCode: cashAcc.code, accountName: cashAcc.name, debit: total, credit: 0, description: desc },
        { accountCode: '3100', accountName: resolveAccountName('3100', accounts), debit: 0, credit: total, description: desc },
      ],
    };
  }

  if (trx.trxType === 'Pengembalian Modal') {
    return {
      debitAccountCode: '3100',
      creditAccountCode: cashAcc.code,
      skipJournal: false,
      lines: [
        { accountCode: '3100', accountName: resolveAccountName('3100', accounts), debit: total, credit: 0, description: desc },
        { accountCode: cashAcc.code, accountName: cashAcc.name, debit: 0, credit: total, description: desc },
      ],
    };
  }

  if (trx.trxType === 'Pengeluaran OPEX') {
    const exp = getOpexExpenseAccount(trx.category);
    const isUnpaid = trx.paymentStatus === 'Utang' || trx.paymentStatus === 'Belum Lunas';
    const creditCode = isUnpaid ? '2100' : cashAcc.code;
    const creditName = isUnpaid ? resolveAccountName('2100', accounts) : cashAcc.name;
    return {
      debitAccountCode: exp.code,
      creditAccountCode: creditCode,
      skipJournal: false,
      lines: [
        { accountCode: exp.code, accountName: exp.name, debit: total, credit: 0, description: desc },
        { accountCode: creditCode, accountName: creditName, debit: 0, credit: total, description: desc },
      ],
    };
  }

  if (trx.trxType === 'Pengeluaran CAPEX') {
    const isUnpaid = trx.paymentStatus === 'Utang' || trx.paymentStatus === 'Belum Lunas';
    const creditCode = isUnpaid ? '2100' : cashAcc.code;
    const creditName = isUnpaid ? resolveAccountName('2100', accounts) : cashAcc.name;
    return {
      debitAccountCode: '1500',
      creditAccountCode: creditCode,
      skipJournal: false,
      lines: [
        { accountCode: '1500', accountName: resolveAccountName('1500', accounts), debit: total, credit: 0, description: desc },
        { accountCode: creditCode, accountName: creditName, debit: 0, credit: total, description: desc },
      ],
    };
  }

  if (trx.trxType === 'Pembayaran Utang') {
    const isTitipJual = (trx.category || '').toLowerCase().includes('titip');
    const debitCode = isTitipJual ? '2200' : '2100';
    return {
      debitAccountCode: debitCode,
      creditAccountCode: cashAcc.code,
      skipJournal: false,
      lines: [
        { accountCode: debitCode, accountName: resolveAccountName(debitCode, accounts), debit: total, credit: 0, description: desc },
        { accountCode: cashAcc.code, accountName: cashAcc.name, debit: 0, credit: total, description: desc },
      ],
    };
  }

  if (trx.trxType === 'Penerimaan Piutang') {
    const isKasbon = (trx.category || '').toLowerCase().includes('kasbon');
    const creditCode = isKasbon ? '1300' : '1200';
    return {
      debitAccountCode: cashAcc.code,
      creditAccountCode: creditCode,
      skipJournal: false,
      lines: [
        { accountCode: cashAcc.code, accountName: cashAcc.name, debit: total, credit: 0, description: desc },
        { accountCode: creditCode, accountName: resolveAccountName(creditCode, accounts), debit: 0, credit: total, description: desc },
      ],
    };
  }

  if (trx.trxType === 'Pemberian Kasbon') {
    return {
      debitAccountCode: '1300',
      creditAccountCode: cashAcc.code,
      skipJournal: false,
      lines: [
        { accountCode: '1300', accountName: resolveAccountName('1300', accounts), debit: total, credit: 0, description: desc },
        { accountCode: cashAcc.code, accountName: cashAcc.name, debit: 0, credit: total, description: desc },
      ],
    };
  }

  // Penyesuaian Rekonsiliasi or custom mapping
  const dCode = trx.debitAccountCode || cashAcc.code;
  const cCode = trx.creditAccountCode || '3200';
  return {
    debitAccountCode: dCode,
    creditAccountCode: cCode,
    skipJournal: total === 0,
    lines:
      total === 0
        ? []
        : [
            { accountCode: dCode, accountName: resolveAccountName(dCode, accounts), debit: total, credit: 0, description: desc },
            { accountCode: cCode, accountName: resolveAccountName(cCode, accounts), debit: 0, credit: total, description: desc },
          ],
  };
}

export function computeInvoiceStatusFromTransactions(
  trxs: Pick<TransactionRecord, 'paymentStatus' | 'saleType' | 'total'>[]
): 'Lunas' | 'Piutang' | 'Sebagian' {
  const nonFree = trxs.filter(
    (t) => t.saleType !== 'Gratis' && t.paymentStatus !== 'Gratis' && toIDR(t.total) > 0
  );
  if (nonFree.length === 0) return 'Lunas';

  const allLunas = nonFree.every((t) => t.paymentStatus === 'Lunas');
  if (allLunas) return 'Lunas';

  const allPiutang = nonFree.every(
    (t) =>
      t.paymentStatus === 'Piutang' ||
      t.paymentStatus === 'Belum Lunas' ||
      t.paymentStatus === 'Kredit'
  );
  if (allPiutang) return 'Piutang';

  return 'Sebagian';
}

export function distributeInvoiceStatusToTransactions(params: {
  trxs: Pick<TransactionRecord, 'id' | 'date' | 'total' | 'saleType' | 'paymentStatus' | 'paidAmount'>[];
  targetStatus: 'Lunas' | 'Piutang' | 'Sebagian';
  partialPaidAmount?: number;
}): Map<string, { paymentStatus: string; paidAmount: number }> {
  const result = new Map<string, { paymentStatus: string; paidAmount: number }>();
  const nonFree: typeof params.trxs = [];

  for (const t of params.trxs) {
    const tTotal = toIDR(t.total);
    if (t.saleType === 'Gratis' || t.paymentStatus === 'Gratis' || tTotal <= 0) {
      result.set(t.id, { paymentStatus: 'Gratis', paidAmount: 0 });
    } else {
      nonFree.push(t);
    }
  }

  if (nonFree.length === 0) return result;

  if (params.targetStatus === 'Lunas') {
    for (const t of nonFree) {
      result.set(t.id, { paymentStatus: 'Lunas', paidAmount: toIDR(t.total) });
    }
    return result;
  }

  if (params.targetStatus === 'Piutang') {
    for (const t of nonFree) {
      result.set(t.id, { paymentStatus: 'Piutang', paidAmount: 0 });
    }
    return result;
  }

  // 'Sebagian': allocate partialPaidAmount chronologically across non-free transactions
  const sorted = [...nonFree].sort(
    (a, b) => (a.date || '').localeCompare(b.date || '') || a.id.localeCompare(b.id)
  );
  const sumTotal = sorted.reduce((s, t) => s + toIDR(t.total), 0);
  let remainingPaid = Math.max(0, Math.min(sumTotal, toIDR(params.partialPaidAmount)));

  for (const t of sorted) {
    const tTotal = toIDR(t.total);
    const alloc = Math.min(tTotal, remainingPaid);
    remainingPaid -= alloc;
    if (alloc >= tTotal) {
      result.set(t.id, { paymentStatus: 'Lunas', paidAmount: tTotal });
    } else if (alloc > 0) {
      result.set(t.id, { paymentStatus: 'Sebagian', paidAmount: alloc });
    } else {
      result.set(t.id, { paymentStatus: 'Piutang', paidAmount: 0 });
    }
  }

  return result;
}

export interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  type: AccountRecord['type'] | 'Lainnya';
  normalBalance: 'Debit' | 'Kredit';
  totalDebit: number;
  totalCredit: number;
  endingBalance: number;
}

export function computeTrialBalance(
  lines: JournalLineRecord[],
  accounts: AccountRecord[]
): { rows: TrialBalanceRow[]; sumDebit: number; sumCredit: number; isBalanced: boolean } {
  const map = new Map<string, { debit: number; credit: number; name: string }>();

  for (const acc of accounts) {
    map.set(acc.code, { debit: 0, credit: 0, name: acc.name });
  }

  for (const line of lines) {
    const prev = map.get(line.accountCode) || { debit: 0, credit: 0, name: line.accountName };
    prev.debit += toIDR(line.debit);
    prev.credit += toIDR(line.credit);
    map.set(line.accountCode, prev);
  }

  let sumDebit = 0;
  let sumCredit = 0;
  const rows: TrialBalanceRow[] = [];

  for (const [code, totals] of Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
    const acc = accounts.find((a) => a.code === code);
    const normalBalance = acc?.normalBalance || (code.startsWith('1') || code.startsWith('5') ? 'Debit' : 'Kredit');
    const endingBalance =
      normalBalance === 'Debit' ? totals.debit - totals.credit : totals.credit - totals.debit;
    sumDebit += totals.debit;
    sumCredit += totals.credit;
    if (totals.debit !== 0 || totals.credit !== 0 || acc) {
      rows.push({
        accountCode: code,
        accountName: totals.name,
        type: acc?.type || 'Lainnya',
        normalBalance,
        totalDebit: totals.debit,
        totalCredit: totals.credit,
        endingBalance,
      });
    }
  }

  return {
    rows,
    sumDebit,
    sumCredit,
    isBalanced: sumDebit === sumCredit,
  };
}

function roundKg(v: number): number {
  return Math.round((Number(v) || 0) * 1000) / 1000;
}

export function isBaglogSaleProduct(productName?: string): boolean {
  return (productName || '').toLowerCase().includes('baglog');
}

export interface DayCycleInventory {
  key: string;
  date: string;
  cycleId: string;
  harvestKg: number;
  prodSoldKg: number;
  prodFreeKg: number;
  salesTiramoSoldKg: number;
  salesTiramoFreeKg: number;
  salesConsignmentSoldKg: number;
  effectiveSoldKg: number;
  effectiveFreeKg: number;
  soldSource: 'sales' | 'production' | 'none';
  freeSource: 'sales' | 'production' | 'none';
}

export interface MushroomInventoryMetrics {
  totalHarvestKg: number;
  totalSoldTiramoKg: number;
  totalFreeTiramoKg: number;
  totalConsignmentSoldKg: number;
  totalSoldAllKg: number;
  salesModuleTiramoKg: number;
  salesModuleFreeTiramoKg: number;
  salesModuleAllKg: number;
  productionModuleSoldKg: number;
  productionModuleFreeKg: number;
  rawStockBalanceKg: number;
  availableStockKg: number;
  stockDeficitKg: number;
  byDayCycle: Map<string, DayCycleInventory>;
}

export function computeMushroomInventoryMetrics(
  production: ProductionRecord[],
  sales: SaleRecord[]
): MushroomInventoryMetrics {
  const dateToCycles = new Map<string, Set<string>>();
  for (const p of production) {
    const cyc = p.cycleId || 'SIKLUS_1';
    if (!dateToCycles.has(p.date)) dateToCycles.set(p.date, new Set());
    dateToCycles.get(p.date)!.add(cyc);
  }

  interface Bucket {
    key: string;
    date: string;
    cycleId: string;
    harvestKg: number;
    prodSoldKg: number;
    prodFreeKg: number;
    salesTiramoCount: number;
    salesTiramoSoldKg: number;
    salesFreeCount: number;
    salesTiramoFreeKg: number;
    salesConsignmentSoldKg: number;
  }

  const buckets = new Map<string, Bucket>();
  const ensureBucket = (date: string, cycleId: string): Bucket => {
    const key = `${date}::${cycleId}`;
    let b = buckets.get(key);
    if (!b) {
      b = {
        key,
        date,
        cycleId,
        harvestKg: 0,
        prodSoldKg: 0,
        prodFreeKg: 0,
        salesTiramoCount: 0,
        salesTiramoSoldKg: 0,
        salesFreeCount: 0,
        salesTiramoFreeKg: 0,
        salesConsignmentSoldKg: 0,
      };
      buckets.set(key, b);
    }
    return b;
  };

  for (const p of production) {
    const cyc = p.cycleId || 'SIKLUS_1';
    const b = ensureBucket(p.date, cyc);
    b.harvestKg += Number(p.harvestKg) || 0;
    b.prodSoldKg += Number(p.soldKg) || 0;
    b.prodFreeKg += Number(p.freeKg) || 0;
  }

  for (const s of sales) {
    if (isBaglogSaleProduct(s.productName)) continue;
    const qty = Math.max(0, Number(s.volumeKg) || 0);
    let cyc = s.cycleId || '';
    if (!cyc) {
      const candidates = dateToCycles.get(s.date);
      cyc = candidates && candidates.size === 1 ? Array.from(candidates)[0] : 'SIKLUS_1';
    }
    const b = ensureBucket(s.date, cyc);
    const isFree = Boolean(s.isFree) || s.paymentStatus === 'Gratis';
    const isConsignment =
      Boolean(s.isConsignment) || (Boolean(s.productOwner) && s.productOwner !== 'Tiramo Farm');

    if (isConsignment) {
      if (!isFree) b.salesConsignmentSoldKg += qty;
    } else if (isFree) {
      b.salesFreeCount += 1;
      b.salesTiramoFreeKg += qty;
    } else {
      b.salesTiramoCount += 1;
      b.salesTiramoSoldKg += qty;
    }
  }

  let totalHarvestKg = 0;
  let totalSoldTiramoKg = 0;
  let totalFreeTiramoKg = 0;
  let totalConsignmentSoldKg = 0;
  let salesModuleTiramoKg = 0;
  let salesModuleFreeTiramoKg = 0;
  let productionModuleSoldKg = 0;
  let productionModuleFreeKg = 0;

  const byDayCycle = new Map<string, DayCycleInventory>();

  for (const b of buckets.values()) {
    const effectiveSoldKg = b.salesTiramoCount > 0 ? b.salesTiramoSoldKg : b.prodSoldKg;
    const effectiveFreeKg = b.salesFreeCount > 0 ? b.salesTiramoFreeKg : b.prodFreeKg;
    const soldSource: DayCycleInventory['soldSource'] =
      b.salesTiramoCount > 0 ? 'sales' : b.prodSoldKg > 0 ? 'production' : 'none';
    const freeSource: DayCycleInventory['freeSource'] =
      b.salesFreeCount > 0 ? 'sales' : b.prodFreeKg > 0 ? 'production' : 'none';

    totalHarvestKg += b.harvestKg;
    totalSoldTiramoKg += effectiveSoldKg;
    totalFreeTiramoKg += effectiveFreeKg;
    totalConsignmentSoldKg += b.salesConsignmentSoldKg;
    salesModuleTiramoKg += b.salesTiramoSoldKg;
    salesModuleFreeTiramoKg += b.salesTiramoFreeKg;
    productionModuleSoldKg += b.prodSoldKg;
    productionModuleFreeKg += b.prodFreeKg;

    byDayCycle.set(b.key, {
      key: b.key,
      date: b.date,
      cycleId: b.cycleId,
      harvestKg: roundKg(b.harvestKg),
      prodSoldKg: roundKg(b.prodSoldKg),
      prodFreeKg: roundKg(b.prodFreeKg),
      salesTiramoSoldKg: roundKg(b.salesTiramoSoldKg),
      salesTiramoFreeKg: roundKg(b.salesTiramoFreeKg),
      salesConsignmentSoldKg: roundKg(b.salesConsignmentSoldKg),
      effectiveSoldKg: roundKg(effectiveSoldKg),
      effectiveFreeKg: roundKg(effectiveFreeKg),
      soldSource,
      freeSource,
    });
  }

  const rHarvest = roundKg(totalHarvestKg);
  const rSoldTiramo = roundKg(totalSoldTiramoKg);
  const rFreeTiramo = roundKg(totalFreeTiramoKg);
  const rConsignSold = roundKg(totalConsignmentSoldKg);
  const rawStockBalanceKg = roundKg(rHarvest - rSoldTiramo - rFreeTiramo);
  const availableStockKg = Math.max(0, rawStockBalanceKg);
  const stockDeficitKg = Math.max(0, roundKg(-rawStockBalanceKg));

  return {
    totalHarvestKg: rHarvest,
    totalSoldTiramoKg: rSoldTiramo,
    totalFreeTiramoKg: rFreeTiramo,
    totalConsignmentSoldKg: rConsignSold,
    totalSoldAllKg: roundKg(rSoldTiramo + rConsignSold),
    salesModuleTiramoKg: roundKg(salesModuleTiramoKg),
    salesModuleFreeTiramoKg: roundKg(salesModuleFreeTiramoKg),
    salesModuleAllKg: roundKg(salesModuleTiramoKg + rConsignSold),
    productionModuleSoldKg: roundKg(productionModuleSoldKg),
    productionModuleFreeKg: roundKg(productionModuleFreeKg),
    rawStockBalanceKg,
    availableStockKg,
    stockDeficitKg,
    byDayCycle,
  };
}

export interface DashboardMetrics {
  omzetTiramo: number;
  paidSalesTiramo: number;
  paidSalesTiramoCount: number;
  partialPaidSalesTiramo: number;
  unpaidSalesTiramo: number;
  totalSalesAllOwners: number;
  totalHarvestKg: number;
  totalSoldKg: number;
  totalSoldAllKg: number;
  totalConsignmentSoldKg: number;
  salesModuleSoldKg: number;
  productionModuleSoldKg: number;
  totalFreeKg: number;
  availableStockKg: number;
  stockDeficitKg: number;
  totalOpex: number;
  totalCapex: number;
  grossCapitalIn: number;
  capitalReturned: number;
  netCapital: number;
  netProfit: number;
  cashAndBankBalance: number;
  customerReceivables: number;
  ownerKasbonReceivable: number;
  tradePayables: number;
  consignmentPayables: number;
  totalBaglogs: number;
  totalProductionCost: number;
  totalWorkerWages: number;
  paidWorkerWages: number;
  unpaidWorkerWages: number;
  incompleteDataCount: number;
  climateWarningCount: number;
  isJournalBalanced: boolean;
  journalDebitTotal: number;
  journalCreditTotal: number;
  opexAllocationDiff: number;
  capexAllocationDiff: number;
}

export function computeDashboardMetrics(params: {
  transactions: TransactionRecord[];
  sales: SaleRecord[];
  production: ProductionRecord[];
  opex: OpexRecord[];
  capex: CapexRecord[];
  attendance: AttendanceRecord[];
  payroll: PayrollPayment[];
  climate: ClimateRecord[];
  journalLines: JournalLineRecord[];
  accounts: AccountRecord[];
  investors: InvestorRecord[];
}): DashboardMetrics {
  const {
    transactions,
    sales,
    production,
    opex,
    capex,
    attendance,
    payroll,
    climate,
    journalLines,
    accounts,
    investors,
  } = params;

  // Rule 4, 5, 6: Only Tiramo non-free sales count as Omzet Tiramo
  const tiramoSales = sales.filter((s) => !s.isFree && !s.isConsignment && s.productOwner === 'Tiramo Farm');
  const omzetTiramo = tiramoSales.reduce((sum, s) => sum + toIDR(s.total), 0);
  const paidTiramoList = tiramoSales.filter((s) => s.paymentStatus === 'Lunas');
  const paidSalesTiramo = paidTiramoList.reduce((sum, s) => sum + toIDR(s.total), 0);
  const paidSalesTiramoCount = paidTiramoList.length;
  const partialPaidSalesTiramo = tiramoSales
    .filter((s) => s.paymentStatus === 'Sebagian')
    .reduce((sum, s) => sum + Math.min(toIDR(s.total), Math.max(0, toIDR(s.paidAmount))), 0);
  const unpaidSalesTiramo = tiramoSales
    .filter((s) => s.paymentStatus !== 'Lunas')
    .reduce((sum, s) => {
      if (s.paymentStatus === 'Sebagian') {
        return sum + Math.max(0, toIDR(s.total) - Math.max(0, toIDR(s.paidAmount)));
      }
      return sum + toIDR(s.total);
    }, 0);
  const totalSalesAllOwners = sales.filter((s) => !s.isFree).reduce((sum, s) => sum + toIDR(s.total), 0);

  const inventory = computeMushroomInventoryMetrics(production, sales);
  const totalHarvestKg = inventory.totalHarvestKg;
  const totalSoldKg = inventory.totalSoldTiramoKg;
  const totalFreeKg = inventory.totalFreeTiramoKg;
  const availableStockKg = inventory.availableStockKg;
  const totalBaglogs = production.reduce((max, p) => Math.max(max, Number(p.baglogCount) || 0), 0);

  const totalOpex = opex.reduce((sum, o) => sum + toIDR(o.total), 0);
  const totalCapex = capex.reduce((sum, c) => sum + toIDR(c.total), 0);

  const grossCapitalIn = transactions
    .filter((t) => t.trxType === 'Penerimaan Modal')
    .reduce((sum, t) => sum + toIDR(t.total), 0);
  const capitalReturned = transactions
    .filter((t) => t.trxType === 'Pengembalian Modal')
    .reduce((sum, t) => sum + toIDR(t.total), 0);
  const netCapital = grossCapitalIn - capitalReturned;

  const totalMonthlyDep = capex.reduce((sum, c) => sum + toIDR(c.monthlyDepreciation), 0);
  const totalProductionCost = totalOpex + totalMonthlyDep;
  const netProfit = omzetTiramo - totalOpex;

  const tb = computeTrialBalance(journalLines, accounts);
  const getBal = (code: string) => tb.rows.find((r) => r.accountCode === code)?.endingBalance || 0;

  const cashAndBankBalance = getBal('1101') + getBal('1102');
  const customerReceivables = Math.max(0, getBal('1200'));
  const ownerKasbonReceivable = Math.max(0, getBal('1300'));
  const tradePayables = Math.max(0, getBal('2100'));
  const consignmentPayables = Math.max(0, getBal('2200'));

  const totalWorkerWages = attendance.reduce((sum, a) => sum + toIDR(a.totalWage), 0);
  const paidWorkerWages = payroll.reduce((sum, p) => sum + toIDR(p.amount), 0);
  const unpaidWorkerWages = Math.max(0, totalWorkerWages - paidWorkerWages);

  const incompleteDataCount = transactions.filter(
    (t) => t.validationStatus !== 'Valid' || !t.counterparty || !t.cycleId
  ).length;

  const climateWarningCount = climate.filter(
    (c) => c.tempStatus !== 'AMAN' || c.rhStatus !== 'AMAN'
  ).length;

  const opexAlloc = allocateOpexToInvestors(opex, investors);
  const capexAlloc = allocateCapexToInvestors(capex, investors);

  return {
    omzetTiramo,
    paidSalesTiramo,
    paidSalesTiramoCount,
    partialPaidSalesTiramo,
    unpaidSalesTiramo,
    totalSalesAllOwners,
    totalHarvestKg,
    totalSoldKg,
    totalSoldAllKg: inventory.totalSoldAllKg,
    totalConsignmentSoldKg: inventory.totalConsignmentSoldKg,
    salesModuleSoldKg: inventory.salesModuleTiramoKg,
    productionModuleSoldKg: inventory.productionModuleSoldKg,
    totalFreeKg,
    availableStockKg,
    stockDeficitKg: inventory.stockDeficitKg,
    totalOpex,
    totalCapex,
    grossCapitalIn,
    capitalReturned,
    netCapital,
    netProfit,
    cashAndBankBalance,
    customerReceivables,
    ownerKasbonReceivable,
    tradePayables,
    consignmentPayables,
    totalBaglogs,
    totalProductionCost,
    totalWorkerWages,
    paidWorkerWages,
    unpaidWorkerWages,
    incompleteDataCount,
    climateWarningCount,
    isJournalBalanced: tb.isBalanced,
    journalDebitTotal: tb.sumDebit,
    journalCreditTotal: tb.sumCredit,
    opexAllocationDiff: opexAlloc.diff,
    capexAllocationDiff: capexAlloc.diff,
  };
}

export function allocateOpexToInvestors(
  opexList: OpexRecord[],
  investors: InvestorRecord[]
): {
  perInvestor: Record<string, number>;
  totalOpex: number;
  totalAllocated: number;
  diff: number;
} {
  const active = investors.filter((i) => i.active);
  const perInvestor: Record<string, number> = {};
  for (const inv of active) perInvestor[inv.id] = 0;

  let totalOpex = 0;
  if (active.length === 0) {
    totalOpex = opexList.reduce((s, o) => s + toIDR(o.total), 0);
    return { perInvestor, totalOpex, totalAllocated: 0, diff: totalOpex };
  }

  const totalBaglogs = active.reduce((s, i) => s + (Number(i.baglogCount) || 0), 0);
  const totalOpexWeight = active.reduce((s, i) => s + (Number(i.opexWeightPct) || 0), 0);

  for (const o of opexList) {
    const amount = toIDR(o.total);
    totalOpex += amount;

    if (o.allocationScheme === 'Khusus' && o.ownerBearer) {
      const target = active.find((i) => i.name.toLowerCase() === o.ownerBearer?.toLowerCase());
      if (target) {
        perInvestor[target.id] += amount;
        continue;
      }
    }

    let allocatedForItem = 0;
    active.forEach((inv, idx) => {
      let share = 0;
      if (idx === active.length - 1) {
        share = amount - allocatedForItem;
      } else if (o.allocationScheme === 'Bobot Baglog') {
        const ratio =
          totalBaglogs > 0
            ? (Number(inv.baglogCount) || 0) / totalBaglogs
            : totalOpexWeight > 0
            ? (Number(inv.opexWeightPct) || 0) / totalOpexWeight
            : 1 / active.length;
        share = Math.round(amount * ratio);
      } else {
        // OPEX Umum dibagi rata
        share = Math.round(amount / active.length);
      }
      perInvestor[inv.id] += share;
      allocatedForItem += share;
    });
  }

  const totalAllocated = Object.values(perInvestor).reduce((s, v) => s + v, 0);
  return {
    perInvestor,
    totalOpex,
    totalAllocated,
    diff: totalOpex - totalAllocated,
  };
}

export function allocateCapexToInvestors(
  capexList: CapexRecord[],
  investors: InvestorRecord[]
): {
  perInvestor: Record<string, number>;
  totalCapex: number;
  totalAllocated: number;
  diff: number;
} {
  const active = investors.filter((i) => i.active);
  const perInvestor: Record<string, number> = {};
  for (const inv of active) perInvestor[inv.id] = 0;

  let totalCapex = 0;
  if (active.length === 0) {
    totalCapex = capexList.reduce((s, c) => s + toIDR(c.total), 0);
    return { perInvestor, totalCapex, totalAllocated: 0, diff: totalCapex };
  }

  const totalCapexWeight = active.reduce((s, i) => s + (Number(i.capexWeightPct) || 0), 0);
  const totalBaglogs = active.reduce((s, i) => s + (Number(i.baglogCount) || 0), 0);

  for (const c of capexList) {
    const amount = toIDR(c.total);
    totalCapex += amount;
    let allocatedForItem = 0;

    active.forEach((inv, idx) => {
      let share = 0;
      if (idx === active.length - 1) {
        share = amount - allocatedForItem;
      } else if (c.allocationScheme === 'CAPEX Rak' && totalBaglogs > 0) {
        share = Math.round(amount * ((Number(inv.baglogCount) || 0) / totalBaglogs));
      } else if (totalCapexWeight > 0) {
        share = Math.round(amount * ((Number(inv.capexWeightPct) || 0) / totalCapexWeight));
      } else {
        share = Math.round(amount / active.length);
      }
      perInvestor[inv.id] += share;
      allocatedForItem += share;
    });
  }

  const totalAllocated = Object.values(perInvestor).reduce((s, v) => s + v, 0);
  return {
    perInvestor,
    totalCapex,
    totalAllocated,
    diff: totalCapex - totalAllocated,
  };
}

export function computeDepreciationSchedule(asset: AssetRecord, maxMonths = 60): {
  monthIndex: number;
  depreciation: number;
  accumulated: number;
  bookValue: number;
}[] {
  const life = Math.min(maxMonths, Math.max(1, Math.round(asset.usefulLifeMonths || 12)));
  const cost = toIDR(asset.acquisitionCost);
  const monthly = Math.round(cost / Math.max(1, Math.round(asset.usefulLifeMonths || 12)));
  const rows = [];
  let accumulated = 0;
  for (let m = 1; m <= life; m++) {
    const dep = m === Math.round(asset.usefulLifeMonths) ? Math.max(0, cost - accumulated) : Math.min(monthly, Math.max(0, cost - accumulated));
    accumulated += dep;
    rows.push({
      monthIndex: m,
      depreciation: dep,
      accumulated,
      bookValue: Math.max(0, cost - accumulated),
    });
  }
  return rows;
}

export function computeProfitSharing(params: {
  revenueTiramo: number;
  opexList: OpexRecord[];
  capexList: CapexRecord[];
  cycleMonths: number;
  investors: InvestorRecord[];
  settings: AppSettings;
  agreedNetProfitOverride?: number | null;
  includeOpex?: boolean;
  includeCapex?: boolean;
  includeZakat?: boolean;
}): {
  revenueTiramo: number;
  opexCycle: number;
  capexCycle: number;
  rawOpexCycle: number;
  rawCapexCycle: number;
  includeOpex: boolean;
  includeCapex: boolean;
  includeZakat: boolean;
  totalCost: number;
  netProfit: number;
  effectiveNetProfit: number;
  zakatAmount: number;
  profitAfterZakat: number;
  investorShare: number;
  managementShare: number;
  anjarShare: number;
  mulkanShare: number;
  investorPool: number;
  totalOwnershipPct: number;
  distributions: InvestorDistributionItem[];
} {
  const { revenueTiramo, opexList, capexList, cycleMonths, investors, settings, agreedNetProfitOverride } = params;
  const includeOpex = params.includeOpex !== false;
  const includeCapex = params.includeCapex !== false;
  const includeZakat = params.includeZakat !== false;

  const active = investors.filter((i) => i.active);
  const rawOpexCycle = opexList.reduce((s, o) => s + toIDR(o.total), 0);
  const capexMonthly = capexList.reduce((s, c) => s + toIDR(c.monthlyDepreciation), 0);
  const rawCapexCycle = toIDR(capexMonthly * Math.max(1, cycleMonths));
  const opexCycle = includeOpex ? rawOpexCycle : 0;
  const capexCycle = includeCapex ? rawCapexCycle : 0;
  const totalCost = opexCycle + capexCycle;
  const netProfit = toIDR(revenueTiramo) - totalCost;
  const effectiveNetProfit =
    agreedNetProfitOverride !== undefined && agreedNetProfitOverride !== null
      ? toIDR(agreedNetProfitOverride)
      : netProfit;

  const zakatRate = Number(settings.zakatRate) || 0;
  const zakatAmount = includeZakat && effectiveNetProfit > 0 ? Math.round(effectiveNetProfit * (zakatRate / 100)) : 0;
  const profitAfterZakat = effectiveNetProfit - zakatAmount;

  const investorPct = Number(settings.investorSharePct ?? settings.anjarSharePct ?? 0) || 0;
  const managementPct = Number(settings.managementSharePct ?? settings.mulkanSharePct ?? 0) || 0;
  const investorShare = profitAfterZakat > 0 ? Math.round(profitAfterZakat * (investorPct / 100)) : 0;
  const managementShare = profitAfterZakat > 0 ? Math.round(profitAfterZakat * (managementPct / 100)) : 0;
  const investorPool = profitAfterZakat - investorShare - managementShare;

  const totalAgreedCap = active.reduce((s, i) => s + toIDR(i.agreedCapital), 0);
  const opexAlloc = includeOpex ? allocateOpexToInvestors(opexList, active) : { perInvestor: {} as Record<string, number> };
  const capexAlloc = includeCapex ? allocateCapexToInvestors(capexList, active) : { perInvestor: {} as Record<string, number> };

  let totalOwnershipPct = 0;
  let distributedPool = 0;

  const distributions: InvestorDistributionItem[] = active.map((inv, idx) => {
    const ownershipPct =
      totalAgreedCap > 0
        ? (toIDR(inv.agreedCapital) / totalAgreedCap) * 100
        : Number(inv.ownershipPct) || 0;
    totalOwnershipPct += ownershipPct;

    let profitShare = 0;
    if (idx === active.length - 1) {
      profitShare = investorPool - distributedPool;
    } else {
      profitShare = Math.round(investorPool * (ownershipPct / 100));
    }
    distributedPool += profitShare;

    const monthlyProfitShare = Math.round(profitShare / Math.max(1, cycleMonths));
    const actualCap = toIDR(inv.actualCapital);
    const roiPct = actualCap > 0 ? (profitShare / actualCap) * 100 : 0;

    return {
      investorId: inv.id,
      investorName: inv.name,
      ownershipPct,
      agreedCapital: toIDR(inv.agreedCapital),
      actualCapital: actualCap,
      opexAllocated: includeOpex ? (opexAlloc.perInvestor[inv.id] || 0) : 0,
      capexAllocated: includeCapex ? (capexAlloc.perInvestor[inv.id] || 0) : 0,
      profitShare,
      monthlyProfitShare,
      roiPct,
    };
  });

  return {
    revenueTiramo: toIDR(revenueTiramo),
    opexCycle,
    capexCycle,
    rawOpexCycle,
    rawCapexCycle,
    includeOpex,
    includeCapex,
    includeZakat,
    totalCost,
    netProfit,
    effectiveNetProfit,
    zakatAmount,
    profitAfterZakat,
    investorShare,
    managementShare,
    anjarShare: investorShare,
    mulkanShare: managementShare,
    investorPool,
    totalOwnershipPct,
    distributions,
  };
}

export function computeAnnualSimulation(params: {
  baseRevenue: number;
  baseCost: number;
  totalCapital: number;
  factors: { revenueFactor: number; costFactor: number }[];
  settings: AppSettings;
}): {
  cycles: SimulationCycleInput[];
  annualRevenue: number;
  annualCost: number;
  annualNetProfit: number;
  annualZakat: number;
  annualAfterZakat: number;
  annualInvestorPool: number;
  annualInvestorShare: number;
  annualManagementShare: number;
  annualAnjar: number;
  annualMulkan: number;
  capitalPlusProfit: number;
  monthlyEstimatedProfit: number;
  roiPct: number;
} {
  const { baseRevenue, baseCost, totalCapital, factors, settings } = params;
  const cycles: SimulationCycleInput[] = [];
  const investorPct = Number(settings.investorSharePct ?? settings.anjarSharePct ?? 0) || 0;
  const managementPct = Number(settings.managementSharePct ?? settings.mulkanSharePct ?? 0) || 0;

  for (let i = 0; i < 4; i++) {
    const revF = i === 0 ? 1 : factors[i]?.revenueFactor ?? 1;
    const costF = i === 0 ? 1 : factors[i]?.costFactor ?? 1;
    const revenue = Math.round(baseRevenue * revF);
    const totalCost = Math.round(baseCost * costF);
    const netProfit = revenue - totalCost;
    const zakat = netProfit > 0 ? Math.round(netProfit * ((settings.zakatRate || 0) / 100)) : 0;
    const profitAfterZakat = netProfit - zakat;
    const investorShare = profitAfterZakat > 0 ? Math.round(profitAfterZakat * (investorPct / 100)) : 0;
    const managementShare = profitAfterZakat > 0 ? Math.round(profitAfterZakat * (managementPct / 100)) : 0;
    const investorPool = profitAfterZakat - investorShare - managementShare;

    cycles.push({
      cycleIndex: i + 1,
      label: i === 0 ? 'Siklus 1 (Aktual)' : `Siklus ${i + 1} (Proyeksi)`,
      revenueFactor: revF,
      costFactor: costF,
      revenue,
      totalCost,
      netProfit,
      zakat,
      profitAfterZakat,
      investorPool,
      investorShare,
      managementShare,
      anjarShare: investorShare,
      mulkanShare: managementShare,
    });
  }

  const annualRevenue = cycles.reduce((s, c) => s + c.revenue, 0);
  const annualCost = cycles.reduce((s, c) => s + c.totalCost, 0);
  const annualNetProfit = cycles.reduce((s, c) => s + c.netProfit, 0);
  const annualZakat = cycles.reduce((s, c) => s + c.zakat, 0);
  const annualAfterZakat = cycles.reduce((s, c) => s + c.profitAfterZakat, 0);
  const annualInvestorPool = cycles.reduce((s, c) => s + c.investorPool, 0);
  const annualInvestorShare = cycles.reduce((s, c) => s + (c.investorShare ?? c.anjarShare), 0);
  const annualManagementShare = cycles.reduce((s, c) => s + (c.managementShare ?? c.mulkanShare), 0);
  const capitalPlusProfit = toIDR(totalCapital) + annualAfterZakat;
  const monthlyEstimatedProfit = Math.round(annualAfterZakat / 12);
  const roiPct = totalCapital > 0 ? (annualAfterZakat / totalCapital) * 100 : 0;

  return {
    cycles,
    annualRevenue,
    annualCost,
    annualNetProfit,
    annualZakat,
    annualAfterZakat,
    annualInvestorPool,
    annualInvestorShare,
    annualManagementShare,
    annualAnjar: annualInvestorShare,
    annualMulkan: annualManagementShare,
    capitalPlusProfit,
    monthlyEstimatedProfit,
    roiPct,
  };
}

export function evaluateClimate(
  temp07: number,
  rh07: number,
  temp12: number,
  rh12: number,
  temp15: number,
  rh15: number,
  settings: AppSettings
): {
  avgTemp: number;
  avgRh: number;
  tempStatus: string;
  rhStatus: string;
  warning: string;
} {
  const avgTemp = Number(((temp07 + temp12 + temp15) / 3).toFixed(2));
  const avgRh = Number(((rh07 + rh12 + rh15) / 3).toFixed(2));

  let tempStatus = 'AMAN';
  if (avgTemp > settings.tempMax) tempStatus = 'Terlalu Panas';
  else if (avgTemp < settings.tempMin) tempStatus = 'Terlalu Dingin';

  let rhStatus = 'AMAN';
  if (avgRh > settings.rhMax) rhStatus = 'Terlalu Lembap';
  else if (avgRh < settings.rhMin) rhStatus = 'Terlalu Kering';

  const warnings: string[] = [];
  if (tempStatus !== 'AMAN') warnings.push(`PERIKSA Suhu (${tempStatus})`);
  if (rhStatus !== 'AMAN') warnings.push(`PERIKSA RH (${rhStatus})`);

  return {
    avgTemp,
    avgRh,
    tempStatus,
    rhStatus,
    warning: warnings.length > 0 ? warnings.join(' · ') : 'Kondisi Kumbung Optimal',
  };
}

export function evaluateBaglogQuality(harvestPerBaglogKg: number, settings: AppSettings): string {
  if (harvestPerBaglogKg >= (settings.baglogExcellentMin || 0.45)) return 'Sangat Baik';
  if (harvestPerBaglogKg >= (settings.baglogGoodMin || 0.3)) return 'Baik';
  if (harvestPerBaglogKg >= (settings.baglogFairMin || 0.18)) return 'Cukup';
  return 'Kurang';
}

export interface DescriptiveStats {
  count: number;
  sum: number;
  mean: number;
  median: number;
  mode: number | null;
  stdDev: number;
  cv: number;
  min: number;
  q1: number;
  q3: number;
  max: number;
  range: number;
  skewness: number;
  kurtosis: number;
  distributionShape: string;
  variationLevel: string;
}

export function computeDescriptiveStats(values: number[]): DescriptiveStats {
  const clean = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  const n = clean.length;
  if (n === 0) {
    return {
      count: 0,
      sum: 0,
      mean: 0,
      median: 0,
      mode: null,
      stdDev: 0,
      cv: 0,
      min: 0,
      q1: 0,
      q3: 0,
      max: 0,
      range: 0,
      skewness: 0,
      kurtosis: 0,
      distributionShape: 'Tidak Ada Data',
      variationLevel: 'Tidak Ada Data',
    };
  }

  const sum = clean.reduce((a, b) => a + b, 0);
  const mean = sum / n;
  const percentile = (p: number) => {
    const idx = (n - 1) * p;
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return clean[lo];
    return clean[lo] + (clean[hi] - clean[lo]) * (idx - lo);
  };

  const median = percentile(0.5);
  const q1 = percentile(0.25);
  const q3 = percentile(0.75);
  const min = clean[0];
  const max = clean[n - 1];
  const range = max - min;

  const freq = new Map<number, number>();
  let maxFreq = 0;
  let modeVal: number | null = null;
  for (const v of clean) {
    const r = Math.round(v * 100) / 100;
    const c = (freq.get(r) || 0) + 1;
    freq.set(r, c);
    if (c > maxFreq) {
      maxFreq = c;
      modeVal = r;
    }
  }
  if (maxFreq <= 1) modeVal = null;

  const variance =
    n > 1 ? clean.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / (n - 1) : 0;
  const stdDev = Math.sqrt(variance);
  const cv = mean !== 0 ? (stdDev / Math.abs(mean)) * 100 : 0;

  let skewness = 0;
  let kurtosis = 0;
  if (n > 2 && stdDev > 0) {
    const m3 = clean.reduce((acc, v) => acc + Math.pow((v - mean) / stdDev, 3), 0) / n;
    const m4 = clean.reduce((acc, v) => acc + Math.pow((v - mean) / stdDev, 4), 0) / n;
    skewness = m3;
    kurtosis = m4 - 3;
  }

  let distributionShape = 'Simetris (Normal)';
  if (skewness > 0.5) distributionShape = 'Miring Kanan (Positif)';
  else if (skewness < -0.5) distributionShape = 'Miring Kiri (Negatif)';

  let variationLevel = 'Rendah (Homogen)';
  if (cv >= 50) variationLevel = 'Tinggi (Heterogen)';
  else if (cv >= 20) variationLevel = 'Sedang';

  return {
    count: n,
    sum,
    mean,
    median,
    mode: modeVal,
    stdDev,
    cv,
    min,
    q1,
    q3,
    max,
    range,
    skewness,
    kurtosis,
    distributionShape,
    variationLevel,
  };
}

export function computePearsonCorrelation(x: number[], y: number[]): number {
  const n = Math.min(x.length, y.length);
  if (n < 2) return 0;
  const meanX = x.slice(0, n).reduce((a, b) => a + b, 0) / n;
  const meanY = y.slice(0, n).reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - meanX;
    const dy = y[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  return den === 0 ? 0 : Number((num / den).toFixed(4));
}
