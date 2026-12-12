import { useMemo, useState } from 'react';
import { CheckCircle2, Download, FlaskConical, Save, AlertTriangle } from 'lucide-react';
import { serverTimestamp, setDoc } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import { tenantDoc, tenantPath } from '../lib/tenantDb';
import {
  allocateCapexToInvestors,
  allocateOpexToInvestors,
  computeDashboardMetrics,
  computeDepreciationSchedule,
  computeProfitSharing,
  computeTrialBalance,
  formatIDR,
  formatNumber,
  mapTransactionAccounts,
  toIDR,
} from '../lib/accountingEngine';
import { exportRowsToExcel, exportTableToPdf } from '../lib/excelPdf';
import { hasUserPermission } from '../lib/rbac';
import { writeAuditLog } from '../services/firestoreService';
import { StatCard, TableSortBar, useToast } from '../components/ui/UiPrimitives';
import { MasterSyncStrip } from '../components/ui/MasterSyncStrip';
import { SortDirection, SortOption, sortRowsByOption } from '../lib/sorting';

interface ReconCheckRow {
  key: string;
  label: string;
  systemValue: number;
  unit: 'IDR' | 'KG' | 'COUNT';
  autoCheckNote?: string;
}

interface SelfTestResult {
  name: string;
  passed: boolean;
  detail: string;
}

export function ReconciliationAuditView() {
  const {
    userAccount,
    isOverviewReadOnly,
    masterIntegration,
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
    reconciliation,
    settings,
    refreshAllData,
  } = useApp();
  const { pushToast } = useToast();

  const canEdit = !isOverviewReadOnly && hasUserPermission(userAccount, 'reconciliation', 'edit');
  const canExport = hasUserPermission(userAccount, 'reconciliation', 'export');

  const [editingRefs, setEditingRefs] = useState<Record<string, string>>({});
  const [editingNotes, setEditingNotes] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<SelfTestResult[] | null>(null);
  const [reconSortKey, setReconSortKey] = useState('');
  const [reconSortDir, setReconSortDir] = useState<SortDirection>('asc');

  const metrics = useMemo(
    () =>
      computeDashboardMetrics({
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
      }),
    [transactions, sales, production, opex, capex, attendance, payroll, climate, journalLines, accounts, investors]
  );

  const profitCalc = useMemo(
    () =>
      computeProfitSharing({
        revenueTiramo: metrics.omzetTiramo,
        opexList: opex,
        capexList: capex,
        cycleMonths: 3,
        investors,
        settings,
      }),
    [metrics.omzetTiramo, opex, capex, investors, settings]
  );

  const consignmentPayments = useMemo(
    () =>
      transactions
        .filter((t) => t.trxType === 'Pembayaran Utang' && (t.category || '').toLowerCase().includes('titip'))
        .reduce((s, t) => s + toIDR(t.total), 0),
    [transactions]
  );

  const totalSoldVolumeKg = useMemo(
    () => sales.filter((s) => !s.isFree).reduce((sum, s) => sum + (Number(s.volumeKg) || 0), 0),
    [sales]
  );

  const baseRows: ReconCheckRow[] = useMemo(() => {
    const rows: ReconCheckRow[] = [
      { key: 'saldo_kas_akhir', label: 'Saldo Kas & Bank Akhir', systemValue: metrics.cashAndBankBalance, unit: 'IDR' },
      { key: 'modal_masuk_bruto', label: 'Modal Masuk Bruto', systemValue: metrics.grossCapitalIn, unit: 'IDR' },
      { key: 'modal_keluar', label: 'Pengembalian Modal Keluar', systemValue: metrics.capitalReturned, unit: 'IDR' },
      { key: 'total_opex', label: 'Total OPEX', systemValue: metrics.totalOpex, unit: 'IDR' },
      { key: 'total_capex', label: 'Total CAPEX', systemValue: metrics.totalCapex, unit: 'IDR' },
      { key: 'penjualan_semua_pemilik', label: 'Penjualan Semua Pemilik (Non-Gratis)', systemValue: metrics.totalSalesAllOwners, unit: 'IDR' },
      { key: 'omzet_tiramo', label: 'Omzet Penjualan Tiramo Farm', systemValue: metrics.omzetTiramo, unit: 'IDR' },
      { key: 'volume_penjualan_kg', label: 'Volume Penjualan (KG)', systemValue: Number(totalSoldVolumeKg.toFixed(2)), unit: 'KG' },
      { key: 'terjual_tiramo_kg', label: 'Jamur Tiramo Terjual (Sinkron Panen & Penjualan)', systemValue: Number(metrics.totalSoldKg.toFixed(2)), unit: 'KG' },
      { key: 'total_panen_kg', label: 'Total Panen Produksi (KG)', systemValue: Number(metrics.totalHarvestKg.toFixed(2)), unit: 'KG' },
      {
        key: 'stok_jamur_tersedia_kg',
        label: 'Stok Jamur Tersedia (KG)',
        systemValue: Number(metrics.availableStockKg.toFixed(2)),
        unit: 'KG',
        autoCheckNote:
          metrics.stockDeficitKg > 0
            ? `Defisit catatan panen: -${formatNumber(metrics.stockDeficitKg, 2)} KG`
            : 'Sinkron panen harian & penjualan',
      },
      { key: 'pembayaran_titip_jual', label: 'Pembayaran Utang Penitip Jual', systemValue: consignmentPayments, unit: 'IDR' },
      { key: 'utang_titip_jual_sisa', label: 'Sisa Kewajiban Titip Jual (2200)', systemValue: metrics.consignmentPayables, unit: 'IDR' },
      { key: 'profit_sharing_net', label: 'Profit Sharing (Laba Setelah Zakat)', systemValue: profitCalc.profitAfterZakat, unit: 'IDR' },
      {
        key: 'kontrol_jurnal_dk',
        label: 'Kontrol Keseimbangan Jurnal (Debit - Kredit)',
        systemValue: metrics.journalDebitTotal - metrics.journalCreditTotal,
        unit: 'IDR',
        autoCheckNote: metrics.isJournalBalanced ? 'Jurnal Seimbang' : 'Selisih D/K Terdeteksi',
      },
      {
        key: 'kontrol_alokasi_opex',
        label: 'Kontrol Alokasi OPEX ke Investor',
        systemValue: metrics.opexAllocationDiff,
        unit: 'IDR',
        autoCheckNote: metrics.opexAllocationDiff === 0 ? 'Teralokasi 100%' : 'Periksa Investor Aktif',
      },
      {
        key: 'kontrol_alokasi_capex',
        label: 'Kontrol Alokasi CAPEX ke Investor',
        systemValue: metrics.capexAllocationDiff,
        unit: 'IDR',
        autoCheckNote: metrics.capexAllocationDiff === 0 ? 'Teralokasi 100%' : 'Periksa Investor Aktif',
      },
      {
        key: 'transaksi_belum_lengkap',
        label: 'Transaksi Belum Lengkap / Kualitas Data',
        systemValue: metrics.incompleteDataCount,
        unit: 'COUNT',
        autoCheckNote: metrics.incompleteDataCount === 0 ? 'Semua Valid' : 'Lengkapi Pihak/Siklus/Nominal',
      },
    ];

    for (const inv of investors.filter((i) => i.active)) {
      rows.push({
        key: `modal_investor_${inv.id}`,
        label: `Modal Aktual Investor — ${inv.name}`,
        systemValue: toIDR(inv.actualCapital),
        unit: 'IDR',
      });
    }
    return rows;
  }, [metrics, totalSoldVolumeKg, consignmentPayments, profitCalc.profitAfterZakat, investors]);

  const mergedRows = useMemo(() => {
    return baseRows.map((row) => {
      const saved = reconciliation.find((r) => r.key === row.key);
      const refVal =
        editingRefs[row.key] !== undefined
          ? Number(editingRefs[row.key]) || 0
          : saved
          ? Number(saved.referenceValue)
          : row.systemValue;
      const diff = Number((row.systemValue - refVal).toFixed(2));
      const matched = Math.abs(diff) < 0.01;
      const note = editingNotes[row.key] !== undefined ? editingNotes[row.key] : saved?.notes || '';
      return {
        ...row,
        refVal,
        diff,
        matched,
        note,
        hasSavedRef: Boolean(saved),
      };
    });
  }, [baseRows, reconciliation, editingRefs, editingNotes]);

  const matchedCount = mergedRows.filter((r) => r.matched).length;
  const diffCount = mergedRows.length - matchedCount;

  type MergedReconRow = (typeof mergedRows)[number];

  const reconSortOptions = useMemo<SortOption<MergedReconRow>[]>(
    () => [
      { key: 'label', label: 'Komponen Rekonsiliasi', getValue: (r) => r.label },
      { key: 'systemValue', label: 'Nilai Sistem', getValue: (r) => r.systemValue, defaultDirection: 'desc' },
      { key: 'refVal', label: 'Nilai Acuan', getValue: (r) => r.refVal, defaultDirection: 'desc' },
      { key: 'diff', label: 'Selisih', getValue: (r) => r.diff, defaultDirection: 'desc' },
      { key: 'matched', label: 'Status (Cocok / Selisih)', getValue: (r) => (r.matched ? 'COCOK' : 'SELISIH') },
      { key: 'note', label: 'Catatan', getValue: (r) => r.note || r.autoCheckNote || '' },
    ],
    []
  );

  const sortedMergedRows = useMemo(
    () =>
      sortRowsByOption(
        mergedRows,
        reconSortOptions.find((o) => o.key === reconSortKey),
        reconSortDir
      ),
    [mergedRows, reconSortOptions, reconSortKey, reconSortDir]
  );

  const handleSaveReference = async (row: (typeof mergedRows)[number]) => {
    if (!userAccount || !canEdit) return;
    setSavingKey(row.key);
    try {
      await setDoc(tenantDoc(userAccount, 'reconciliation', row.key), {
        key: row.key,
        label: row.label,
        referenceValue: row.refVal,
        notes: row.note,
        updatedBy: userAccount.uid,
        updatedAt: serverTimestamp(),
      });
      await writeAuditLog({
        user: userAccount,
        actionType: 'Simpan Acuan Rekonsiliasi',
        module: 'reconciliation',
        targetId: row.key,
        afterSummary: `${row.label}: Acuan ${row.refVal} vs Sistem ${row.systemValue}`,
        description: `Menyimpan nilai acuan rekonsiliasi untuk ${row.label}.`,
      });
      pushToast('success', `Nilai acuan "${row.label}" disimpan.`);
      await refreshAllData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, tenantPath(userAccount, 'reconciliation', row.key));
    } finally {
      setSavingKey(null);
    }
  };

  const runAccountingSelfTests = () => {
    const results: SelfTestResult[] = [];
    const checkBalance = (lines: { debit: number; credit: number }[]) => {
      const d = lines.reduce((s, l) => s + l.debit, 0);
      const c = lines.reduce((s, l) => s + l.credit, 0);
      return d === c && d > 0;
    };

    // 1. Penjualan Tunai Tiramo
    const s1 = mapTransactionAccounts(
      { trxType: 'Penjualan', category: 'Reguler', ownerName: 'Tiramo Farm', saleType: 'Reguler', paymentStatus: 'Lunas', paymentMethod: 'Tunai', total: 160000, debitAccountCode: '', creditAccountCode: '' },
      accounts
    );
    results.push({
      name: '1. Penjualan Tunai Tiramo (Kas 1101 / Pendapatan 4100)',
      passed: s1.debitAccountCode === '1101' && s1.creditAccountCode === '4100' && checkBalance(s1.lines),
      detail: `D:${s1.debitAccountCode} C:${s1.creditAccountCode}`,
    });

    // 2. Penjualan Piutang
    const s2 = mapTransactionAccounts(
      { trxType: 'Penjualan', category: 'Reguler', ownerName: 'Tiramo Farm', saleType: 'Reguler', paymentStatus: 'Piutang', paymentMethod: 'Transfer Bank', total: 200000, debitAccountCode: '', creditAccountCode: '' },
      accounts
    );
    results.push({
      name: '2. Penjualan Kredit/Piutang (Piutang 1200 / Pendapatan 4100)',
      passed: s2.debitAccountCode === '1200' && s2.creditAccountCode === '4100' && checkBalance(s2.lines),
      detail: `D:${s2.debitAccountCode} C:${s2.creditAccountCode}`,
    });

    // 3. Penjualan Sebagian
    const s3 = mapTransactionAccounts(
      { trxType: 'Penjualan', category: 'Reguler', ownerName: 'Tiramo Farm', saleType: 'Reguler', paymentStatus: 'Sebagian', paymentMethod: 'Transfer Bank', total: 300000, paidAmount: 100000, debitAccountCode: '', creditAccountCode: '' },
      accounts
    );
    results.push({
      name: '3. Penjualan Bayar Sebagian (3 Baris Jurnal Seimbang)',
      passed: s3.lines.length === 3 && checkBalance(s3.lines) && s3.lines[1].debit === 200000,
      detail: `Baris:${s3.lines.length}, Sisa Piutang:${s3.lines[1]?.debit || 0}`,
    });

    // 4. Penjualan Titip Jual ≠ Omzet
    const s4 = mapTransactionAccounts(
      { trxType: 'Penjualan', category: 'Titip Jual', ownerName: 'Mitra Titip Jual', saleType: 'Titip Jual', paymentStatus: 'Lunas', paymentMethod: 'Tunai', total: 250000, debitAccountCode: '', creditAccountCode: '' },
      accounts
    );
    results.push({
      name: '4. Penjualan Titip Jual (Utang Titip Jual 2200, bukan Omzet 4100)',
      passed: s4.creditAccountCode === '2200' && checkBalance(s4.lines),
      detail: `D:${s4.debitAccountCode} C:${s4.creditAccountCode}`,
    });

    // 5. Penjualan Gratis (0 Pendapatan)
    const s5 = mapTransactionAccounts(
      { trxType: 'Penjualan', category: 'Gratis', ownerName: 'Tiramo Farm', saleType: 'Gratis', paymentStatus: 'Gratis', paymentMethod: 'Tunai', total: 0, debitAccountCode: '', creditAccountCode: '' },
      accounts
    );
    results.push({
      name: '5. Penjualan Gratis (Skip Jurnal Pendapatan)',
      passed: s5.skipJournal && s5.lines.length === 0,
      detail: `skipJournal=${s5.skipJournal}`,
    });

    // 6. Penerimaan Piutang & Kasbon & Modal & OPEX & CAPEX
    const s6 = mapTransactionAccounts(
      { trxType: 'Penerimaan Piutang', category: 'Pelunasan Usaha', paymentStatus: 'Lunas', paymentMethod: 'Transfer Bank', total: 200000, debitAccountCode: '', creditAccountCode: '' },
      accounts
    );
    const s7 = mapTransactionAccounts(
      { trxType: 'Pembayaran Utang', category: 'Titip Jual', paymentStatus: 'Lunas', paymentMethod: 'Transfer Bank', total: 250000, debitAccountCode: '', creditAccountCode: '' },
      accounts
    );
    const s8 = mapTransactionAccounts(
      { trxType: 'Pemberian Kasbon', category: 'Kasbon', paymentStatus: 'Lunas', paymentMethod: 'Tunai', total: 500000, debitAccountCode: '', creditAccountCode: '' },
      accounts
    );
    const s9 = mapTransactionAccounts(
      { trxType: 'Pengeluaran CAPEX', category: 'Rak', paymentStatus: 'Lunas', paymentMethod: 'Transfer Bank', total: 6000000, debitAccountCode: '', creditAccountCode: '' },
      accounts
    );
    results.push({
      name: '6. Pelunasan Piutang, Utang Titip Jual, Kasbon, CAPEX',
      passed:
        s6.debitAccountCode === '1102' &&
        s6.creditAccountCode === '1200' &&
        s7.debitAccountCode === '2200' &&
        s8.debitAccountCode === '1300' &&
        s9.debitAccountCode === '1500' &&
        checkBalance(s6.lines) &&
        checkBalance(s7.lines) &&
        checkBalance(s8.lines) &&
        checkBalance(s9.lines),
      detail: `Piutang:${s6.creditAccountCode}, TitipJual:${s7.debitAccountCode}, Kasbon:${s8.debitAccountCode}, CAPEX:${s9.debitAccountCode}`,
    });

    // 7. Penyusutan 60 Bulan CAPEX & Alokasi Investor
    const dep = computeDepreciationSchedule(
      {
        id: 'test',
        capexId: 'c1',
        assetName: 'Rak Uji',
        category: 'Rak',
        acquisitionDate: '2026-01-01',
        acquisitionCost: 6000000,
        usefulLifeMonths: 60,
        monthlyDepreciation: 100000,
        active: true,
        createdBy: 'test',
      },
      60
    );
    const tbCheck = computeTrialBalance(journalLines, accounts);
    const opexAlloc = allocateOpexToInvestors(opex, investors);
    const capexAlloc = allocateCapexToInvestors(capex, investors);

    results.push({
      name: '7. Jadwal Penyusutan 60 Bulan (Nilai Buku Akhir = Rp 0)',
      passed: dep.length === 60 && dep[59].bookValue === 0 && dep[59].accumulated === 6000000,
      detail: `Bulan ke-60 Akumulasi:${formatIDR(dep[59].accumulated)} Nilai Buku:${formatIDR(dep[59].bookValue)}`,
    });
    results.push({
      name: '8. Keseimbangan Buku Besar & Alokasi OPEX/CAPEX Live',
      passed:
        tbCheck.isBalanced &&
        (investors.filter((i) => i.active).length === 0 || (opexAlloc.diff === 0 && capexAlloc.diff === 0)),
      detail: `Jurnal D/K:${tbCheck.isBalanced ? 'SEIMBANG' : 'SELISIH'} · Selisih OPEX:${opexAlloc.diff} · CAPEX:${capexAlloc.diff}`,
    });

    setTestResults(results);
    const allOk = results.every((r) => r.passed);
    pushToast(allOk ? 'success' : 'warning', allOk ? 'Semua 8 uji integritas lolos.' : 'Ada uji yang perlu diperiksa.');
  };

  const formatCellVal = (val: number, unit: ReconCheckRow['unit']) => {
    if (unit === 'IDR') return formatIDR(val);
    if (unit === 'KG') return `${formatNumber(val, 2)} KG`;
    return `${formatNumber(val, 0)}`;
  };

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Audit & Sistem" compact />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Item Rekonsiliasi Cocok"
          value={`${matchedCount} / ${mergedRows.length}`}
          tone="positive"
        />
        <StatCard
          label="Item Selisih"
          value={`${diffCount}`}
          tone={diffCount === 0 ? 'positive' : 'warning'}
        />
        <StatCard
          label="Keseimbangan Jurnal (D/K)"
          value={metrics.isJournalBalanced ? 'SEIMBANG' : 'TIDAK SEIMBANG'}
          subtext={`Total D/K: ${formatIDR(metrics.journalDebitTotal)}`}
          tone={metrics.isJournalBalanced ? 'positive' : 'warning'}
        />
        <StatCard
          label="Kualitas Data Transaksi"
          value={metrics.incompleteDataCount === 0 ? '100% Lengkap' : `${metrics.incompleteDataCount} Perlu Cek`}
          tone={metrics.incompleteDataCount === 0 ? 'positive' : 'gold'}
        />
      </div>

      {/* Main Reconciliation Table */}
      <div className="ios-glass-card rounded-2xl overflow-hidden">
        <div className="p-5 border-b border-[#DCE5DE] dark:border-[#1E3D31] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold">Rekonsiliasi & Kontrol Integritas Sistem</h2>
            <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
              Bandingkan angka sistem real-time dengan Nilai Acuan (misalnya saldo mutasi bank / worksheet Excel).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <TableSortBar
              sortOptions={reconSortOptions}
              sortKey={reconSortKey}
              sortDirection={reconSortDir}
              onChangeSort={(k, d) => {
                setReconSortKey(k);
                setReconSortDir(d);
              }}
            />
            <button
              type="button"
              onClick={runAccountingSelfTests}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#BB8A52] text-white text-xs font-semibold"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              Jalankan Uji Integritas Rumus
            </button>
            {canExport && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel({
                      fileName: 'Rekonsiliasi_Audit_Tiramo.xlsx',
                      sheetName: 'Rekonsiliasi',
                      columns: [
                        { key: 'label', header: 'Komponen Rekonsiliasi', width: 34 },
                        { key: 'systemValue', header: 'Nilai Sistem', width: 18, isNumber: true },
                        { key: 'refVal', header: 'Nilai Acuan', width: 18, isNumber: true },
                        { key: 'diff', header: 'Selisih', width: 18, isNumber: true },
                        { key: 'status', header: 'Status', width: 14 },
                        { key: 'note', header: 'Catatan', width: 28 },
                      ],
                      rows: sortedMergedRows.map((r) => ({
                        label: r.label,
                        systemValue: r.systemValue,
                        refVal: r.refVal,
                        diff: r.diff,
                        status: r.matched ? 'COCOK' : 'SELISIH',
                        note: r.note || r.autoCheckNote || '',
                      })),
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  Excel
                </button>
                {userAccount && (
                  <button
                    type="button"
                    onClick={() =>
                      exportTableToPdf({
                        title: 'Laporan Rekonsiliasi & Audit Sistem',
                        periodLabel: new Date().toISOString().slice(0, 10),
                        settings,
                        user: userAccount,
                        headers: ['Komponen', 'Nilai Sistem', 'Nilai Acuan', 'Selisih', 'Status'],
                        rows: sortedMergedRows.map((r) => [
                          r.label,
                          formatCellVal(r.systemValue, r.unit),
                          formatCellVal(r.refVal, r.unit),
                          formatCellVal(r.diff, r.unit),
                          r.matched ? 'COCOK' : 'SELISIH',
                        ]),
                        totalsLine: `Cocok: ${matchedCount} item · Selisih: ${diffCount} item`,
                        fileName: 'Rekonsiliasi_Audit_Tiramo.pdf',
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    PDF
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
              <tr>
                <th className="px-4 py-3 text-left">Komponen Rekonsiliasi</th>
                <th className="px-4 py-3 text-right">Nilai Sistem</th>
                <th className="px-4 py-3 text-right">Nilai Acuan</th>
                <th className="px-4 py-3 text-right">Selisih</th>
                <th className="px-4 py-3 text-center">Status</th>
                <th className="px-4 py-3 text-left">Catatan</th>
                {canEdit && <th className="px-4 py-3 text-right">Simpan</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
              {sortedMergedRows.map((row) => (
                <tr key={row.key}>
                  <td className="px-4 py-2.5 font-medium">
                    <p>{row.label}</p>
                    {row.autoCheckNote && (
                      <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">{row.autoCheckNote}</p>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums font-semibold">
                    {formatCellVal(row.systemValue, row.unit)}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {canEdit ? (
                      <input
                        type="number"
                        step="any"
                        value={editingRefs[row.key] !== undefined ? editingRefs[row.key] : row.refVal}
                        onChange={(e) =>
                          setEditingRefs((prev) => ({ ...prev, [row.key]: e.target.value }))
                        }
                        className="w-32 px-2.5 py-1 rounded-lg bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-right tabular-nums"
                      />
                    ) : (
                      <span className="tabular-nums">{formatCellVal(row.refVal, row.unit)}</span>
                    )}
                  </td>
                  <td
                    className={`px-4 py-2.5 text-right tabular-nums font-semibold ${
                      row.matched ? 'text-[#0C3B2E] dark:text-[#84B38B]' : 'text-red-600 dark:text-red-400'
                    }`}
                  >
                    {formatCellVal(row.diff, row.unit)}
                  </td>
                  <td className="px-4 py-2.5 text-center">
                    <span
                      className={`inline-flex items-center gap-1 font-bold ${
                        row.matched ? 'text-[#0C3B2E] dark:text-[#84B38B]' : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {row.matched ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" /> COCOK
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="w-3.5 h-3.5" /> SELISIH
                        </>
                      )}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    {canEdit ? (
                      <input
                        type="text"
                        value={row.note}
                        onChange={(e) =>
                          setEditingNotes((prev) => ({ ...prev, [row.key]: e.target.value }))
                        }
                        placeholder="Catatan audit..."
                        className="w-40 px-2 py-1 rounded-lg bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                      />
                    ) : (
                      <span className="text-[#4A6357] dark:text-[#98B4A6]">{row.note || '-'}</span>
                    )}
                  </td>
                  {canEdit && (
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => handleSaveReference(row)}
                        disabled={savingKey === row.key}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#EDF2EE] dark:bg-[#122A21] hover:bg-[#6D9773]/20 text-xs font-semibold disabled:opacity-50"
                      >
                        <Save className="w-3 h-3" />
                        {savingKey === row.key ? '...' : 'Simpan'}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Master Data Reference & Operational Parameter Audit */}
      <div className="ios-glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-[#10241C] dark:text-[#ECF3EE]">
              Audit Integritas Referensi Master Data &amp; Parameter Operasional
            </h3>
            <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
              Memeriksa konsistensi nama pelanggan, pemilik, produk, pekerja, metode, dan status bayar di transaksi terhadap Master Data.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs font-semibold tabular-nums">
            <span className="px-2.5 py-1 rounded-lg bg-[#EDF2EE] dark:bg-[#122A21] text-[#0C3B2E] dark:text-[#9EC5A5]">
              Cakupan Sinkron: {masterIntegration.syncCoveragePct}%
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-[#EDF2EE] dark:bg-[#122A21] text-[#0C3B2E] dark:text-[#9EC5A5]">
              Parameter Operasional: {masterIntegration.operationalParamsReadyCount}/8
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {[
            { label: 'Pelanggan Belum di Master Data', items: masterIntegration.unregisteredReferences.customers },
            { label: 'Pemilik Produk Belum di Master Data', items: masterIntegration.unregisteredReferences.owners },
            { label: 'Produk Belum di Master Data', items: masterIntegration.unregisteredReferences.products },
            { label: 'Pekerja Belum di Master Data', items: masterIntegration.unregisteredReferences.workers },
            { label: 'Metode Pembayaran Belum Terdaftar', items: masterIntegration.unregisteredReferences.paymentMethods },
            { label: 'Status Pembayaran Belum Terdaftar', items: masterIntegration.unregisteredReferences.paymentStatuses },
          ].map((group) => {
            const clean = group.items.length === 0;
            return (
              <div
                key={group.label}
                className="p-3.5 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#10241C] dark:text-[#ECF3EE]">{group.label}</span>
                  <span
                    className={`font-bold shrink-0 ${
                      clean ? 'text-[#0C3B2E] dark:text-[#84B38B]' : 'text-[#BB8A52]'
                    }`}
                  >
                    {clean ? 'COCOK' : `${group.items.length} item`}
                  </span>
                </div>
                {clean ? (
                  <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                    Seluruh referensi transaksi cocok dengan Master Data aktif.
                  </p>
                ) : (
                  <p className="text-[11px] text-[#BB8A52] break-words">
                    {group.items.join(', ')}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Interactive Accounting Integrity Self-Test Results */}
      {testResults && (
        <div className="ios-glass-card rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold">Hasil Uji Integritas Rumus & Jurnal Otomatis</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {testResults.map((tr) => (
              <div
                key={tr.name}
                className="p-3.5 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] flex items-start justify-between gap-3"
              >
                <div>
                  <p className="font-semibold">{tr.name}</p>
                  <p className="text-[#4A6357] dark:text-[#98B4A6] mt-0.5 tabular-nums text-[11px]">{tr.detail}</p>
                </div>
                <span
                  className={`font-bold shrink-0 ${
                    tr.passed ? 'text-[#0C3B2E] dark:text-[#84B38B]' : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {tr.passed ? 'LOLOS' : 'GAGAL'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
