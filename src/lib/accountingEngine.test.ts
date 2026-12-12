import assert from 'node:assert/strict';
import {
  allocateCapexToInvestors,
  allocateOpexToInvestors,
  computeAnnualSimulation,
  computeDashboardMetrics,
  computeDepreciationSchedule,
  computeDescriptiveStats,
  computeInvoiceStatusFromTransactions,
  computeMushroomInventoryMetrics,
  computePearsonCorrelation,
  computeProfitSharing,
  computeTrialBalance,
  distributeInvoiceStatusToTransactions,
  evaluateBaglogQuality,
  evaluateClimate,
  getCashAccountCode,
  mapTransactionAccounts,
} from './accountingEngine.ts';
import {
  computeCycleDaysCount,
  getActiveCyclesList,
  getActiveMasterLabels,
  getCycleCutoffDefaults,
  getCycleDateBounds,
  getInvoiceStatusOptions,
  getProductOwnerOptions,
  isDateWithinRange,
  mergeMasterOperationalParamsIntoSettings,
  resolveCycleForDate,
} from './masterOptions.ts';
import { DEFAULT_ACCOUNTS, DEFAULT_APP_SETTINGS } from './defaultSeeds.ts';
import { compareSortValues, sortRowsByOption, SortOption } from './sorting.ts';
import {
  DEFAULT_TENANT_ID,
  getEffectiveTenantId,
  isIsolatedTenant,
} from './tenantIdentity.ts';
import {
  canManagePartnerSuperAdmins,
  canViewUsersModule,
  createFullPermissions,
  getDefaultPermissionsForRole,
  hasUserPermission,
} from './rbac.ts';
import {
  computeLoginLookupId,
  formatPhoneDisplay,
  formatWhatsAppNumber,
  generatePartnerCode,
  generateSecureInviteId,
  isValidPartnerCode,
  isValidPhoneNumber,
  maskEmailAddress,
  normalizePartnerCode,
  normalizePhoneNumber,
} from './authIdentifiers.ts';
import {
  AccountRecord,
  AppSettings,
  AssetRecord,
  CapexRecord,
  InvestorRecord,
  JournalLineRecord,
  MasterDataItem,
  OpexRecord,
  ProductionRecord,
  SaleRecord,
  TransactionRecord,
  UserAccount,
} from '../types/ims.ts';

const accounts: AccountRecord[] = DEFAULT_ACCOUNTS.map((a, i) => ({
  ...a,
  id: `acc_${i}`,
  createdBy: 'test',
}));

const settings: AppSettings = {
  ...DEFAULT_APP_SETTINGS,
  investorSharePct: 10,
  managementSharePct: 10,
  anjarSharePct: 10,
  mulkanSharePct: 10,
  updatedBy: 'test',
};

function assertBalanced(lines: { debit: number; credit: number }[], label: string) {
  const d = lines.reduce((s, l) => s + l.debit, 0);
  const c = lines.reduce((s, l) => s + l.credit, 0);
  assert.equal(d, c, `${label}: Debit (${d}) must equal Credit (${c})`);
}

// 1. Penjualan Tunai Tiramo
{
  const res = mapTransactionAccounts(
    {
      trxType: 'Penjualan',
      category: 'Reguler',
      ownerName: 'Tiramo Farm',
      saleType: 'Reguler',
      paymentStatus: 'Lunas',
      paymentMethod: 'Tunai',
      total: 160000,
      debitAccountCode: '',
      creditAccountCode: '',
    },
    accounts
  );
  assert.equal(res.skipJournal, false);
  assert.equal(res.debitAccountCode, '1101');
  assert.equal(res.creditAccountCode, '4100');
  assertBalanced(res.lines, 'Penjualan Tunai');
}

// 2. Penjualan Kredit (Piutang) & Sebagian
{
  const creditSale = mapTransactionAccounts(
    {
      trxType: 'Penjualan',
      category: 'Reguler',
      ownerName: 'Tiramo Farm',
      saleType: 'Reguler',
      paymentStatus: 'Piutang',
      paymentMethod: 'Transfer Bank',
      total: 320000,
      debitAccountCode: '',
      creditAccountCode: '',
    },
    accounts
  );
  assert.equal(creditSale.debitAccountCode, '1200');
  assert.equal(creditSale.creditAccountCode, '4100');
  assertBalanced(creditSale.lines, 'Penjualan Piutang');

  const partialSale = mapTransactionAccounts(
    {
      trxType: 'Penjualan',
      category: 'Reguler',
      ownerName: 'Tiramo Farm',
      saleType: 'Reguler',
      paymentStatus: 'Sebagian',
      paymentMethod: 'Transfer Bank',
      total: 500000,
      paidAmount: 200000,
      debitAccountCode: '',
      creditAccountCode: '',
    },
    accounts
  );
  assert.equal(partialSale.lines.length, 3);
  assert.equal(partialSale.lines[0].debit, 200000);
  assert.equal(partialSale.lines[1].debit, 300000);
  assert.equal(partialSale.lines[2].credit, 500000);
  assertBalanced(partialSale.lines, 'Penjualan Sebagian');
}

// 3. Penjualan Titip Jual ≠ Omzet Tiramo (2200)
{
  const titip = mapTransactionAccounts(
    {
      trxType: 'Penjualan',
      category: 'Titip Jual',
      ownerName: 'Mitra Titip Jual',
      saleType: 'Titip Jual',
      paymentStatus: 'Lunas',
      paymentMethod: 'Transfer Bank',
      total: 250000,
      debitAccountCode: '',
      creditAccountCode: '',
    },
    accounts
  );
  assert.equal(titip.debitAccountCode, '1102');
  assert.equal(titip.creditAccountCode, '2200');
  assertBalanced(titip.lines, 'Titip Jual');
}

// 4. Penjualan Gratis -> 0 Revenue & Skip Journal
{
  const freeSale = mapTransactionAccounts(
    {
      trxType: 'Penjualan',
      category: 'Gratis',
      ownerName: 'Tiramo Farm',
      saleType: 'Gratis',
      paymentStatus: 'Gratis',
      paymentMethod: 'Tunai',
      total: 0,
      debitAccountCode: '',
      creditAccountCode: '',
    },
    accounts
  );
  assert.equal(freeSale.skipJournal, true);
  assert.equal(freeSale.lines.length, 0);
}

// 5. Pelunasan Piutang, Pembayaran Utang Titip Jual, Modal, Kasbon, OPEX, CAPEX
{
  const pelunasan = mapTransactionAccounts(
    { trxType: 'Penerimaan Piutang', category: 'Piutang Usaha', paymentStatus: 'Lunas', paymentMethod: 'Transfer Bank', total: 300000, debitAccountCode: '', creditAccountCode: '' },
    accounts
  );
  assert.equal(pelunasan.debitAccountCode, '1102');
  assert.equal(pelunasan.creditAccountCode, '1200');
  assertBalanced(pelunasan.lines, 'Penerimaan Piutang');

  const bayarTitip = mapTransactionAccounts(
    { trxType: 'Pembayaran Utang', category: 'Titip Jual', paymentStatus: 'Lunas', paymentMethod: 'Transfer Bank', total: 250000, debitAccountCode: '', creditAccountCode: '' },
    accounts
  );
  assert.equal(bayarTitip.debitAccountCode, '2200');
  assertBalanced(bayarTitip.lines, 'Bayar Utang Titip Jual');

  const modalIn = mapTransactionAccounts(
    { trxType: 'Penerimaan Modal', category: 'Modal Awal', paymentStatus: 'Lunas', paymentMethod: 'Transfer Bank', total: 50000000, debitAccountCode: '', creditAccountCode: '' },
    accounts
  );
  assert.equal(modalIn.creditAccountCode, '3100');
  assertBalanced(modalIn.lines, 'Penerimaan Modal');

  const kasbon = mapTransactionAccounts(
    { trxType: 'Pemberian Kasbon', category: 'Kasbon', paymentStatus: 'Lunas', paymentMethod: 'Tunai', total: 1000000, debitAccountCode: '', creditAccountCode: '' },
    accounts
  );
  assert.equal(kasbon.debitAccountCode, '1300');
  assertBalanced(kasbon.lines, 'Kasbon');

  const opexBaglog = mapTransactionAccounts(
    { trxType: 'Pengeluaran OPEX', category: 'Baglog', paymentStatus: 'Lunas', paymentMethod: 'Transfer Bank', total: 15000000, debitAccountCode: '', creditAccountCode: '' },
    accounts
  );
  assert.equal(opexBaglog.debitAccountCode, '5101');
  assertBalanced(opexBaglog.lines, 'OPEX Baglog');

  const capexRak = mapTransactionAccounts(
    { trxType: 'Pengeluaran CAPEX', category: 'Rak', paymentStatus: 'Lunas', paymentMethod: 'Transfer Bank', total: 6000000, debitAccountCode: '', creditAccountCode: '' },
    accounts
  );
  assert.equal(capexRak.debitAccountCode, '1500');
  assertBalanced(capexRak.lines, 'CAPEX Rak');
}

// 6. CAPEX 60-Month Depreciation & Exact Reconciliation
{
  const asset: AssetRecord = {
    id: 'a1',
    capexId: 'c1',
    assetName: 'Rak Kumbung Bambu',
    category: 'Rak',
    acquisitionDate: '2026-01-01',
    acquisitionCost: 6000000,
    usefulLifeMonths: 60,
    monthlyDepreciation: 100000,
    active: true,
    createdBy: 'test',
  };
  const sched = computeDepreciationSchedule(asset, 60);
  assert.equal(sched.length, 60);
  assert.equal(sched[0].depreciation, 100000);
  assert.equal(sched[59].accumulated, 6000000);
  assert.equal(sched[59].bookValue, 0);
}

// 7. OPEX / CAPEX Investor Allocation & Profit Sharing Exact Residual Sum
{
  const investors: InvestorRecord[] = [
    {
      id: 'i1',
      name: 'Investor A',
      agreedCapital: 30000000,
      actualCapital: 30000000,
      ownershipPct: 60,
      baglogCount: 6000,
      opexWeightPct: 60,
      capexWeightPct: 60,
      effectiveDate: '2026-01-01',
      active: true,
      createdBy: 'test',
    },
    {
      id: 'i2',
      name: 'Investor B',
      agreedCapital: 20000000,
      actualCapital: 20000000,
      ownershipPct: 40,
      baglogCount: 4000,
      opexWeightPct: 40,
      capexWeightPct: 40,
      effectiveDate: '2026-01-01',
      active: true,
      createdBy: 'test',
    },
  ];
  const opexList: OpexRecord[] = [
    { id: 'o1', transactionId: 't1', date: '2026-01-05', category: 'Baglog', item: 'Baglog', total: 10000001, allocationScheme: 'Bobot Baglog', cycleId: 'SIKLUS_1', createdBy: 'test' },
    { id: 'o2', transactionId: 't2', date: '2026-01-06', category: 'Operasional', item: 'Listrik', total: 999999, allocationScheme: 'Merata', cycleId: 'SIKLUS_1', createdBy: 'test' },
  ];
  const capexList: CapexRecord[] = [
    { id: 'c1', transactionId: 't3', date: '2026-01-02', category: 'Rak', assetName: 'Rak', total: 6000000, usefulLifeMonths: 60, monthlyDepreciation: 100000, allocationScheme: 'CAPEX Rak', cycleId: 'SIKLUS_1', createdBy: 'test' },
  ];

  const oAlloc = allocateOpexToInvestors(opexList, investors);
  assert.equal(oAlloc.diff, 0);
  const cAlloc = allocateCapexToInvestors(capexList, investors);
  assert.equal(cAlloc.diff, 0);

  const ps = computeProfitSharing({
    revenueTiramo: 30000000,
    opexList,
    capexList,
    cycleMonths: 3,
    investors,
    settings,
  });
  // Total Cost = 11,000,000 + (100,000 * 3) = 11,300,000
  assert.equal(ps.totalCost, 11300000);
  assert.equal(ps.netProfit, 18700000);
  const distSum = ps.distributions.reduce((s, d) => s + d.profitShare, 0);
  assert.equal(distSum, ps.investorPool);

  // Annual simulation
  const sim = computeAnnualSimulation({
    baseRevenue: 30000000,
    baseCost: 11300000,
    totalCapital: 50000000,
    factors: [
      { revenueFactor: 1, costFactor: 1 },
      { revenueFactor: 1.1, costFactor: 1 },
      { revenueFactor: 1.1, costFactor: 1 },
      { revenueFactor: 1.1, costFactor: 1 },
    ],
    settings,
  });
  assert.equal(sim.cycles.length, 4);
  assert.equal(sim.cycles[0].revenue, 30000000);
  assert.equal(sim.cycles[1].revenue, 33000000);
}

// 8. Dashboard Metrics Separation (Tiramo vs Titip Jual vs Gratis & Lunas vs Piutang/Sebagian)
{
  const sales: SaleRecord[] = [
    { id: 's1', transactionId: 't1', date: '2026-01-10', productOwner: 'Tiramo Farm', customerName: 'Pasar', productName: 'Jamur', volumeKg: 100, total: 1600000, paymentStatus: 'Lunas', isTiramoRevenue: true, isConsignment: false, isFree: false, createdBy: 'test' },
    { id: 's1b', transactionId: 't1b', date: '2026-01-11', productOwner: 'Tiramo Farm', customerName: 'Resto', productName: 'Jamur', volumeKg: 50, total: 800000, paidAmount: 300000, paymentStatus: 'Sebagian', isTiramoRevenue: true, isConsignment: false, isFree: false, createdBy: 'test' },
    { id: 's1c', transactionId: 't1c', date: '2026-01-12', productOwner: 'Tiramo Farm', customerName: 'Warung', productName: 'Jamur', volumeKg: 25, total: 400000, paidAmount: 0, paymentStatus: 'Piutang', isTiramoRevenue: true, isConsignment: false, isFree: false, createdBy: 'test' },
    { id: 's2', transactionId: 't2', date: '2026-01-11', productOwner: 'Mitra Titip Jual', customerName: 'Pasar', productName: 'Jamur', volumeKg: 50, total: 800000, paymentStatus: 'Lunas', isTiramoRevenue: false, isConsignment: true, isFree: false, createdBy: 'test' },
    { id: 's3', transactionId: 't3', date: '2026-01-12', productOwner: 'Tiramo Farm', customerName: 'Warga', productName: 'Jamur', volumeKg: 5, total: 0, paymentStatus: 'Gratis', isTiramoRevenue: false, isConsignment: false, isFree: true, createdBy: 'test' },
  ];
  const production: ProductionRecord[] = [
    { id: 'p1', date: '2026-01-10', cycleId: 'SIKLUS_1', harvestKg: 200, soldKg: 100, freeKg: 0, baglogCount: 10000, createdBy: 'test' },
  ];
  const trxs: TransactionRecord[] = [];
  const jls: JournalLineRecord[] = [
    { id: 'j1', journalEntryId: 'je1', date: '2026-01-10', accountCode: '1101', accountName: 'Kas Tunai', debit: 1600000, credit: 0, createdBy: 'test' },
    { id: 'j2', journalEntryId: 'je1', date: '2026-01-10', accountCode: '4100', accountName: 'Pendapatan', debit: 0, credit: 1600000, createdBy: 'test' },
  ];
  const dash = computeDashboardMetrics({
    transactions: trxs,
    sales,
    production,
    opex: [],
    capex: [],
    attendance: [],
    payroll: [],
    climate: [],
    journalLines: jls,
    accounts,
    investors: [],
  });
  assert.equal(dash.omzetTiramo, 2800000);
  assert.equal(dash.paidSalesTiramo, 1600000);
  assert.equal(dash.paidSalesTiramoCount, 1);
  assert.equal(dash.partialPaidSalesTiramo, 300000);
  assert.equal(dash.unpaidSalesTiramo, 900000);
  assert.equal(dash.totalSalesAllOwners, 3600000);
  assert.equal(dash.totalSoldKg, 175);
  assert.equal(dash.totalConsignmentSoldKg, 50);
  assert.equal(dash.totalFreeKg, 5);
  assert.equal(dash.availableStockKg, 20);
  assert.equal(dash.isJournalBalanced, true);
  assert.equal(computeTrialBalance(jls, accounts).sumDebit, 1600000);
}

// 9. Climate, Baglog, Statistics & Correlation
{
  const clim = evaluateClimate(25, 85, 27, 80, 26, 84, settings);
  assert.equal(clim.tempStatus, 'AMAN');
  assert.equal(clim.rhStatus, 'AMAN');

  assert.equal(evaluateBaglogQuality(0.5, settings), 'Sangat Baik');
  assert.equal(evaluateBaglogQuality(0.32, settings), 'Baik');
  assert.equal(evaluateBaglogQuality(0.2, settings), 'Cukup');
  assert.equal(evaluateBaglogQuality(0.1, settings), 'Kurang');

  const stats = computeDescriptiveStats([10, 20, 20, 30, 40]);
  assert.equal(stats.count, 5);
  assert.equal(stats.mean, 24);
  assert.equal(stats.median, 20);
  assert.equal(stats.mode, 20);

  const corr = computePearsonCorrelation([1, 2, 3, 4], [2, 4, 6, 8]);
  assert.equal(corr, 1);
}

// 10. Invoice <-> Transaction Status Bidirectional Sync Helpers
{
  const linkedTrxs = [
    { id: 't1', date: '2026-02-01', total: 100000, saleType: 'Reguler', paymentStatus: 'Piutang', paidAmount: 0 },
    { id: 't2', date: '2026-02-02', total: 100000, saleType: 'Reguler', paymentStatus: 'Piutang', paidAmount: 0 },
    { id: 't3', date: '2026-02-03', total: 0, saleType: 'Gratis', paymentStatus: 'Gratis', paidAmount: 0 },
  ];

  assert.equal(computeInvoiceStatusFromTransactions(linkedTrxs), 'Piutang');

  const partialMap = distributeInvoiceStatusToTransactions({
    trxs: linkedTrxs,
    targetStatus: 'Sebagian',
    partialPaidAmount: 140000,
  });
  assert.deepEqual(partialMap.get('t1'), { paymentStatus: 'Lunas', paidAmount: 100000 });
  assert.deepEqual(partialMap.get('t2'), { paymentStatus: 'Sebagian', paidAmount: 40000 });
  assert.deepEqual(partialMap.get('t3'), { paymentStatus: 'Gratis', paidAmount: 0 });

  const derivedAfterPartial = computeInvoiceStatusFromTransactions([
    { total: 100000, saleType: 'Reguler', paymentStatus: partialMap.get('t1')!.paymentStatus },
    { total: 100000, saleType: 'Reguler', paymentStatus: partialMap.get('t2')!.paymentStatus },
  ]);
  assert.equal(derivedAfterPartial, 'Sebagian');

  const lunasMap = distributeInvoiceStatusToTransactions({
    trxs: linkedTrxs,
    targetStatus: 'Lunas',
  });
  assert.deepEqual(lunasMap.get('t1'), { paymentStatus: 'Lunas', paidAmount: 100000 });
  assert.deepEqual(lunasMap.get('t2'), { paymentStatus: 'Lunas', paidAmount: 100000 });
  assert.deepEqual(lunasMap.get('t3'), { paymentStatus: 'Gratis', paidAmount: 0 });
}

// 11. Mushroom Stock & Sold KG Synchronization (Produksi Panen Harian <-> Data Penjualan)
{
  const prod: ProductionRecord[] = [
    // Day 1: manual soldKg=20 without sales records -> should count 20
    { id: 'p1', date: '2026-03-01', cycleId: 'SIKLUS_1', harvestKg: 50, soldKg: 20, freeKg: 2, baglogCount: 1000, createdBy: 'test' },
    // Day 2: harvest=40, manual soldKg=10 AND sales records=15 -> sales overrides manual (15, no double count)
    { id: 'p2', date: '2026-03-02', cycleId: 'SIKLUS_1', harvestKg: 40, soldKg: 10, freeKg: 0, baglogCount: 1000, createdBy: 'test' },
  ];
  const sls: SaleRecord[] = [
    { id: 's1', transactionId: 't1', date: '2026-03-02', cycleId: 'SIKLUS_1', productOwner: 'Tiramo Farm', customerName: 'A', productName: 'Jamur Tiram Putih Segar', volumeKg: 15, total: 240000, paymentStatus: 'Lunas', isFree: false, isConsignment: false, createdBy: 'test' },
    // Day 3: sale without harvest row on that day -> still reduces stock!
    { id: 's2', transactionId: 't2', date: '2026-03-03', cycleId: 'SIKLUS_1', productOwner: 'Tiramo Farm', customerName: 'B', productName: 'Jamur Tiram Grade A', volumeKg: 12.5, total: 225000, paymentStatus: 'Lunas', isFree: false, isConsignment: false, createdBy: 'test' },
    // Baglog sale -> excluded from mushroom stock!
    { id: 's3', transactionId: 't3', date: '2026-03-03', cycleId: 'SIKLUS_1', productOwner: 'Tiramo Farm', customerName: 'C', productName: 'Baglog Jamur Siap Tanam', volumeKg: 100, total: 300000, paymentStatus: 'Lunas', isFree: false, isConsignment: false, createdBy: 'test' },
    // Consignment sale -> tracked separately, does NOT subtract Tiramo harvest stock
    { id: 's4', transactionId: 't4', date: '2026-03-03', cycleId: 'SIKLUS_1', productOwner: 'Mitra Titip Jual', customerName: 'D', productName: 'Jamur Tiram Putih Segar', volumeKg: 30, total: 480000, paymentStatus: 'Lunas', isFree: false, isConsignment: true, createdBy: 'test' },
  ];

  const inv = computeMushroomInventoryMetrics(prod, sls);
  assert.equal(inv.totalHarvestKg, 90); // 50 + 40
  assert.equal(inv.totalSoldTiramoKg, 47.5); // 20 (Day 1 prod) + 15 (Day 2 sales) + 12.5 (Day 3 sales)
  assert.equal(inv.totalFreeTiramoKg, 2); // Day 1 free
  assert.equal(inv.totalConsignmentSoldKg, 30);
  assert.equal(inv.totalSoldAllKg, 77.5);
  assert.equal(inv.availableStockKg, 40.5); // 90 - 47.5 - 2 = 40.5
  assert.equal(inv.stockDeficitKg, 0);
}

// 12. Master Data Integration & Payment Method Account Mapping
{
  const md: MasterDataItem[] = [
    { id: 'm1', group: 'Metode Pembayaran', code: 'PAY_PETTY', label: 'Kas Kecil', value: '1101 - Kas Tunai', active: true, createdBy: 'test' },
    { id: 'm2', group: 'Metode Pembayaran', code: 'PAY_OVO', label: 'OVO Merchant', value: '1102 - Bank Tiramo', active: true, createdBy: 'test' },
    { id: 'm3', group: 'Metode Pembayaran', code: 'PAY_OLD', label: 'Cek Lama', value: '1102 - Bank Tiramo', active: false, createdBy: 'test' },
    { id: 'm4', group: 'Pemilik Produk', code: 'OWN_A', label: 'Kumbung Mitra A', active: true, createdBy: 'test' },
    { id: 'm5', group: 'Status Pembayaran', code: 'ST_1', label: 'Lunas', active: true, createdBy: 'test' },
    { id: 'm6', group: 'Status Pembayaran', code: 'ST_2', label: 'Piutang', active: true, createdBy: 'test' },
  ];
  assert.equal(getCashAccountCode('Kas Kecil', md).code, '1101');
  assert.equal(getCashAccountCode('OVO Merchant', md).code, '1102');
  assert.deepEqual(getActiveMasterLabels(md, 'Metode Pembayaran', []), ['Kas Kecil', 'OVO Merchant']);

  const invs: InvestorRecord[] = [
    { id: 'i1', name: 'Investor Aktif', agreedCapital: 100, actualCapital: 100, ownershipPct: 50, baglogCount: 100, opexWeightPct: 50, capexWeightPct: 50, effectiveDate: '2026-01-01', active: true, createdBy: 't' },
    { id: 'i2', name: 'Investor Nonaktif', agreedCapital: 100, actualCapital: 100, ownershipPct: 50, baglogCount: 100, opexWeightPct: 50, capexWeightPct: 50, effectiveDate: '2026-01-01', active: false, createdBy: 't' },
  ];
  const owners = getProductOwnerOptions(md, invs);
  assert.deepEqual(owners, ['Tiramo Farm', 'Kumbung Mitra A', 'Investor Aktif']);

  assert.deepEqual(getInvoiceStatusOptions(md), ['Lunas', 'Piutang']);

  const cycles: MasterDataItem[] = [
    { id: 'c1', group: 'Siklus Produksi', code: 'SIKLUS_1', label: 'Siklus 1', active: false, createdBy: 't' },
    { id: 'c2', group: 'Siklus Produksi', code: 'SIKLUS_2', label: 'Siklus 2', active: true, createdBy: 't' },
  ];
  assert.deepEqual(getActiveCyclesList(cycles).map((c) => c.code), ['SIKLUS_2']);
  assert.deepEqual(getActiveCyclesList(cycles, 'SIKLUS_1').map((c) => c.code), ['SIKLUS_1', 'SIKLUS_2']);
}

// 13. Universal Field Sorting Utility (compareSortValues & sortRowsByOption)
{
  interface SortRow {
    id: string;
    name: string;
    qty: number;
    active: boolean;
    note?: string | null;
  }

  const rows: SortRow[] = [
    { id: '1', name: 'Siklus 10', qty: 150, active: false, note: '' },
    { id: '2', name: 'Siklus 2', qty: 25, active: true, note: 'Prioritas' },
    { id: '3', name: 'Siklus 1', qty: 150, active: true, note: null },
    { id: '4', name: 'Siklus 3', qty: 400, active: false, note: 'Agenda' },
  ];

  // Natural Indonesian numeric collation on strings
  const nameOpt: SortOption<SortRow> = { key: 'name', label: 'Nama', getValue: (r) => r.name };
  assert.deepEqual(
    sortRowsByOption(rows, nameOpt, 'asc').map((r) => r.name),
    ['Siklus 1', 'Siklus 2', 'Siklus 3', 'Siklus 10']
  );
  assert.deepEqual(
    sortRowsByOption(rows, nameOpt, 'desc').map((r) => r.name),
    ['Siklus 10', 'Siklus 3', 'Siklus 2', 'Siklus 1']
  );

  // Numeric sorting + tie-breaking stability (id '1' stays before '3' when qty === 150)
  const qtyOpt: SortOption<SortRow> = { key: 'qty', label: 'Qty', getValue: (r) => r.qty };
  assert.deepEqual(
    sortRowsByOption(rows, qtyOpt, 'asc').map((r) => r.id),
    ['2', '1', '3', '4']
  );
  assert.deepEqual(
    sortRowsByOption(rows, qtyOpt, 'desc').map((r) => r.id),
    ['4', '1', '3', '2']
  );

  // Boolean sorting
  assert.equal(compareSortValues(false, true, 'asc') < 0, true);
  assert.equal(compareSortValues(true, false, 'desc') < 0, true);

  // Empty values always stay at the bottom regardless of asc/desc
  const noteOpt: SortOption<SortRow> = { key: 'note', label: 'Catatan', getValue: (r) => r.note };
  assert.deepEqual(
    sortRowsByOption(rows, noteOpt, 'asc').map((r) => r.id),
    ['4', '2', '1', '3']
  );
  assert.deepEqual(
    sortRowsByOption(rows, noteOpt, 'desc').map((r) => r.id),
    ['2', '4', '1', '3']
  );

  // Undefined option preserves original order
  assert.deepEqual(
    sortRowsByOption(rows, undefined, 'asc').map((r) => r.id),
    ['1', '2', '3', '4']
  );
}

// 14. Multi-Tenant Isolation & Partner Super Admin RBAC
{
  assert.equal(getEffectiveTenantId(null), DEFAULT_TENANT_ID);
  assert.equal(getEffectiveTenantId(undefined), DEFAULT_TENANT_ID);
  assert.equal(getEffectiveTenantId({ tenantId: '' }), DEFAULT_TENANT_ID);
  assert.equal(getEffectiveTenantId({ tenantId: '   ' }), DEFAULT_TENANT_ID);
  assert.equal(getEffectiveTenantId({ tenantId: 'default' }), DEFAULT_TENANT_ID);
  assert.equal(getEffectiveTenantId({ tenantId: 'ws_mitra_a' }), 'ws_mitra_a');

  assert.equal(isIsolatedTenant({ tenantId: 'default' }), false);
  assert.equal(isIsolatedTenant({ tenantId: 'ws_mitra_a' }), true);

  const fullPerms = createFullPermissions();
  const partnerPerms = getDefaultPermissionsForRole('Pengelola');
  partnerPerms.transactions = { view: true, create: true, edit: false, delete: false, approve: false, export: true, import: false };
  partnerPerms.invoices = { view: true, create: true, edit: false, delete: false, approve: false, export: true, import: false };
  partnerPerms.auditLogs = { view: false, create: false, edit: false, delete: false, approve: false, export: false, import: false };

  const primarySuperAdmin: UserAccount = {
    uid: 'u_sa',
    email: 'owner@tiramo.id',
    displayName: 'Owner Tiramo',
    role: 'Super Admin',
    status: 'active',
    tenantId: 'default',
    permissions: fullPerms,
  };

  const defaultPengelola: UserAccount = {
    uid: 'u_pengelola',
    email: 'pengelola@tiramo.id',
    displayName: 'Pengelola Tiramo',
    role: 'Pengelola',
    status: 'active',
    tenantId: 'default',
    permissions: getDefaultPermissionsForRole('Pengelola'),
  };

  const partnerSuperAdmin: UserAccount = {
    uid: 'u_partner',
    email: 'mitra@jamur.id',
    displayName: 'Mitra Jamur A',
    role: 'Super Admin',
    status: 'active',
    tenantId: 'ws_mitra_a',
    workspaceName: 'Kumbung Mitra A',
    restrictedToGrantedModules: true,
    permissions: partnerPerms,
  };

  const inactivePengelola: UserAccount = {
    ...defaultPengelola,
    status: 'inactive',
  };

  // Default Pengelola & Primary Super Admin can manage Partner Super Admins
  assert.equal(canManagePartnerSuperAdmins(primarySuperAdmin), true);
  assert.equal(canManagePartnerSuperAdmins(defaultPengelola), true);
  assert.equal(canManagePartnerSuperAdmins(inactivePengelola), false);
  assert.equal(canViewUsersModule(defaultPengelola), true);

  // Isolated Partner Super Admin CANNOT manage other Partner Super Admins across tenants
  assert.equal(canManagePartnerSuperAdmins(partnerSuperAdmin), false);

  // Primary Super Admin has unrestricted permissions across all modules
  assert.equal(hasUserPermission(primarySuperAdmin, 'auditLogs', 'delete'), true);
  assert.equal(hasUserPermission(primarySuperAdmin, 'transactions', 'delete'), true);

  // Isolated Partner Super Admin with restrictedToGrantedModules obeys granted permissions
  assert.equal(hasUserPermission(partnerSuperAdmin, 'transactions', 'view'), true);
  assert.equal(hasUserPermission(partnerSuperAdmin, 'transactions', 'create'), true);
  assert.equal(hasUserPermission(partnerSuperAdmin, 'transactions', 'delete'), false);
  assert.equal(hasUserPermission(partnerSuperAdmin, 'auditLogs', 'view'), false);
}

// 15. Profit Sharing Cut Off Checklist (OPEX, CAPEX, Zakat toggles)
{
  const testInvestors: InvestorRecord[] = [
    {
      id: 'inv_a',
      name: 'Investor A',
      agreedCapital: 60_000_000,
      actualCapital: 60_000_000,
      ownershipPct: 60,
      baglogCount: 6000,
      opexWeightPct: 60,
      capexWeightPct: 60,
      effectiveDate: '2026-01-01',
      active: true,
      createdBy: 'test',
    },
    {
      id: 'inv_b',
      name: 'Investor B',
      agreedCapital: 40_000_000,
      actualCapital: 40_000_000,
      ownershipPct: 40,
      baglogCount: 4000,
      opexWeightPct: 40,
      capexWeightPct: 40,
      effectiveDate: '2026-01-01',
      active: true,
      createdBy: 'test',
    },
  ];
  const testOpex: OpexRecord[] = [
    {
      id: 'op_1',
      transactionId: 'trx_op_1',
      date: '2026-01-10',
      cycleId: 'SIKLUS_1',
      category: 'Operasional',
      item: 'Listrik Kumbung',
      quantity: 1,
      unit: 'Bln',
      unitPrice: 2_000_000,
      total: 2_000_000,
      allocationScheme: 'Merata',
      createdBy: 'test',
    },
  ];
  const testCapex: CapexRecord[] = [
    {
      id: 'cp_1',
      transactionId: 'trx_cp_1',
      date: '2026-01-05',
      cycleId: 'SIKLUS_1',
      category: 'CAPEX Umum',
      assetName: 'Rak Kumbung',
      quantity: 1,
      unitPrice: 12_000_000,
      total: 12_000_000,
      usefulLifeMonths: 12,
      monthlyDepreciation: 1_000_000,
      allocationScheme: 'CAPEX Umum',
      createdBy: 'test',
    },
  ];

  // Baseline (all checked)
  const full = computeProfitSharing({
    revenueTiramo: 20_000_000,
    opexList: testOpex,
    capexList: testCapex,
    cycleMonths: 3,
    investors: testInvestors,
    settings,
    includeOpex: true,
    includeCapex: true,
    includeZakat: true,
  });
  assert.equal(full.opexCycle, 2_000_000);
  assert.equal(full.capexCycle, 3_000_000);
  assert.equal(full.totalCost, 5_000_000);
  assert.equal(full.netProfit, 15_000_000);
  assert.equal(full.zakatAmount, 375_000); // 2.5% of 15jt
  assert.equal(full.distributions.reduce((s, d) => s + d.profitShare, 0), full.investorPool);

  // Exclude OPEX only
  const noOpex = computeProfitSharing({
    revenueTiramo: 20_000_000,
    opexList: testOpex,
    capexList: testCapex,
    cycleMonths: 3,
    investors: testInvestors,
    settings,
    includeOpex: false,
    includeCapex: true,
    includeZakat: true,
  });
  assert.equal(noOpex.opexCycle, 0);
  assert.equal(noOpex.rawOpexCycle, 2_000_000);
  assert.equal(noOpex.capexCycle, 3_000_000);
  assert.equal(noOpex.totalCost, 3_000_000);
  assert.equal(noOpex.netProfit, 17_000_000);
  assert.equal(noOpex.distributions.every((d) => d.opexAllocated === 0), true);
  assert.equal(noOpex.distributions.reduce((s, d) => s + d.profitShare, 0), noOpex.investorPool);

  // Exclude CAPEX & Zakat
  const opexOnly = computeProfitSharing({
    revenueTiramo: 20_000_000,
    opexList: testOpex,
    capexList: testCapex,
    cycleMonths: 3,
    investors: testInvestors,
    settings,
    includeOpex: true,
    includeCapex: false,
    includeZakat: false,
  });
  assert.equal(opexOnly.opexCycle, 2_000_000);
  assert.equal(opexOnly.capexCycle, 0);
  assert.equal(opexOnly.rawCapexCycle, 3_000_000);
  assert.equal(opexOnly.zakatAmount, 0);
  assert.equal(opexOnly.profitAfterZakat, 18_000_000);
  assert.equal(opexOnly.distributions.every((d) => d.capexAllocated === 0), true);
  assert.equal(opexOnly.distributions.reduce((s, d) => s + d.profitShare, 0), opexOnly.investorPool);
}

// 16. Cycle Start/Cutoff Date Bounds, Cutoff Defaults & Auto-Resolve
{
  const cycleItems: MasterDataItem[] = [
    {
      id: 'c1',
      group: 'productionCycles',
      code: 'SIKLUS_1',
      label: 'Siklus 1 (Jan–Mar)',
      numericValue: 3,
      active: true,
      createdBy: 'test',
      extra: {
        startDate: '2026-01-01',
        cutoffDate: '2026-03-31',
        includeOpex: true,
        includeCapex: false,
        includeZakat: true,
      },
    },
    {
      id: 'c2',
      group: 'productionCycles',
      code: 'SIKLUS_2',
      label: 'Siklus 2 (Apr–Jun)',
      numericValue: 3,
      active: true,
      createdBy: 'test',
      extra: {
        startDate: '2026-04-01',
        cutoffDate: '2026-06-30',
        includeOpex: true,
        includeCapex: true,
        includeZakat: false,
      },
    },
  ];

  assert.deepEqual(getCycleDateBounds(cycleItems[0]), {
    startDate: '2026-01-01',
    cutoffDate: '2026-03-31',
  });
  assert.deepEqual(getCycleCutoffDefaults(cycleItems[0]), {
    includeOpex: true,
    includeCapex: false,
    includeZakat: true,
  });
  assert.deepEqual(getCycleCutoffDefaults(cycleItems[1]), {
    includeOpex: true,
    includeCapex: true,
    includeZakat: false,
  });
  assert.equal(computeCycleDaysCount('2026-01-01', '2026-01-31'), 31);
  assert.equal(computeCycleDaysCount('2026-02-10', '2026-02-01'), 0);
  assert.equal(isDateWithinRange('2026-02-15', '2026-01-01', '2026-03-31'), true);
  assert.equal(isDateWithinRange('2026-04-01', '2026-01-01', '2026-03-31'), false);
  assert.equal(resolveCycleForDate('2026-02-20', cycleItems, 'SIKLUS_1'), 'SIKLUS_1');
  assert.equal(resolveCycleForDate('2026-05-10', cycleItems, 'SIKLUS_1'), 'SIKLUS_2');
  assert.equal(resolveCycleForDate('2026-09-01', cycleItems, 'SIKLUS_1'), 'SIKLUS_1');
}

// 17. Phone Number, Partner Code, Masking & Deterministic Login Lookup Hashes
async function runAuthIdentifierTests() {
  // Indonesian phone normalization
  assert.equal(normalizePhoneNumber('0812-3456-7890'), '6281234567890');
  assert.equal(normalizePhoneNumber('+62 812 3456 7890'), '6281234567890');
  assert.equal(normalizePhoneNumber('62081234567890'), '6281234567890');
  assert.equal(normalizePhoneNumber('81234567890'), '6281234567890');
  assert.equal(formatPhoneDisplay('+6281234567890'), '081234567890');
  assert.equal(formatWhatsAppNumber('0812-3456-7890'), '6281234567890');
  assert.equal(isValidPhoneNumber('081234567890'), true);
  assert.equal(isValidPhoneNumber('12345'), false);

  // Partner code normalization & generator
  assert.equal(normalizePartnerCode('  mtr bdg 01!! '), 'MTR-BDG-01');
  assert.equal(isValidPartnerCode('MTR-BDG-01'), true);
  assert.equal(isValidPartnerCode('AB'), false);
  const generatedCode = generatePartnerCode('Bandung Mitra');
  assert.equal(generatedCode.startsWith('MTR-BAN-'), true);
  assert.equal(isValidPartnerCode(generatedCode), true);

  // Email masking & secure invite ID
  assert.equal(maskEmailAddress('budi.santoso@gmail.com'), 'bu***@gmail.com');
  assert.equal(maskEmailAddress('a@tiramo.id'), 'a***@tiramo.id');
  assert.equal(/^inv_[0-9a-f]{24}$/.test(generateSecureInviteId()), true);

  // Deterministic SHA-256 lookup IDs across equivalent phone/code inputs
  const phoneLookupA = await computeLoginLookupId('phone', '0812-3456-7890');
  const phoneLookupB = await computeLoginLookupId('phone', '+62 812 3456 7890');
  const codeLookupA = await computeLoginLookupId('partnerCode', 'mtr bdg 01');
  const codeLookupB = await computeLoginLookupId('partnerCode', 'MTR-BDG-01');
  assert.equal(phoneLookupA, phoneLookupB);
  assert.equal(/^lkp_[0-9a-f]{48}$/.test(phoneLookupA), true);
  assert.equal(codeLookupA, codeLookupB);
  assert.notEqual(phoneLookupA, codeLookupA);
  assert.equal(await computeLoginLookupId('phone', '123'), '');
}

// 18. Master Data Operational Params Sync
{
  const syncedSettings = mergeMasterOperationalParamsIntoSettings(
    { ...DEFAULT_APP_SETTINGS, updatedBy: 'test' },
    [
      { id: 'op1', group: 'Parameter Operasional', code: 'OP_TEMP_MAX', label: 'Suhu Max', numericValue: 31, active: true, createdBy: 'test' },
      { id: 'op2', group: 'Parameter Operasional', code: 'OP_WAGE_KG', label: 'Upah KG', numericValue: 2000, active: true, createdBy: 'test' },
    ]
  );
  assert.equal(syncedSettings.tempMax, 31);
  assert.equal(syncedSettings.harvestWageRatePerKg, 2000);
}

runAuthIdentifierTests()
  .then(() => {
    console.log('ALL FARMO HUB ACCOUNTING & FORMULA TESTS PASSED (18/18 SUITES)');
  })
  .catch((err) => {
    console.error('Auth identifier tests failed:', err);
    process.exit(1);
  });


