import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { IOS_SPRING_SNAPPY } from '../lib/motion';
import { AlertTriangle, ArrowRight, CheckCircle2, Download, FileEdit, Wallet } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { computeTrialBalance, formatIDR, resolveAccountName, toIDR } from '../lib/accountingEngine';
import { exportRowsToExcel, exportTableToPdf } from '../lib/excelPdf';
import { hasUserPermission } from '../lib/rbac';
import { createJournalCorrection } from '../services/firestoreService';
import { DataTable, Modal, SearchableSelect, StatCard, TableSortBar, useToast } from '../components/ui/UiPrimitives';
import { MasterSyncStrip } from '../components/ui/MasterSyncStrip';
import { SortDirection, SortOption, sortRowsByOption } from '../lib/sorting';
import { AccountRecord, JournalLineRecord } from '../types/ims';

interface IntegratedAccountBalanceRow {
  accountCode: string;
  accountName: string;
  type: AccountRecord['type'] | 'Lainnya';
  normalBalance: 'Debit' | 'Kredit';
  openingBalance: number;
  periodDebit: number;
  periodCredit: number;
  netMutation: number;
  endingBalance: number;
  entryCount: number;
}

function getFallbackAccountMeta(code: string): {
  type: AccountRecord['type'] | 'Lainnya';
  normalBalance: 'Debit' | 'Kredit';
} {
  if (code.startsWith('1')) return { type: 'Aset', normalBalance: 'Debit' };
  if (code.startsWith('2')) return { type: 'Kewajiban', normalBalance: 'Kredit' };
  if (code.startsWith('3')) return { type: 'Ekuitas', normalBalance: 'Kredit' };
  if (code.startsWith('4')) return { type: 'Pendapatan', normalBalance: 'Kredit' };
  if (code.startsWith('5')) return { type: 'Beban', normalBalance: 'Debit' };
  return { type: 'Lainnya', normalBalance: 'Debit' };
}

function compareJournalLinesChronological(a: JournalLineRecord, b: JournalLineRecord): number {
  const d = a.date.localeCompare(b.date);
  if (d !== 0) return d;
  const j = (a.journalNumber || '').localeCompare(b.journalNumber || '');
  if (j !== 0) return j;
  return a.id.localeCompare(b.id);
}

export function GeneralJournalView() {
  const { userAccount, isOverviewReadOnly, journalEntries, journalLines, accounts, settings, refreshAllData } = useApp();
  const { pushToast } = useToast();
  const canEdit =
    !isOverviewReadOnly &&
    (hasUserPermission(userAccount, 'journal', 'create') ||
      hasUserPermission(userAccount, 'journal', 'edit'));
  const canExport = hasUserPermission(userAccount, 'journal', 'export');

  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 8)}01`;

  const [tab, setTab] = useState<'journal' | 'saldo' | 'ledger' | 'trial'>('journal');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [selectedAccount, setSelectedAccount] = useState('');
  const [saldoTypeFilter, setSaldoTypeFilter] = useState<string>('ALL');
  const [showZeroBalance, setShowZeroBalance] = useState(true);
  const [saldoSortKey, setSaldoSortKey] = useState('');
  const [saldoSortDir, setSaldoSortDir] = useState<SortDirection>('asc');
  const [trialSortKey, setTrialSortKey] = useState('');
  const [trialSortDir, setTrialSortDir] = useState<SortDirection>('asc');

  // Correction modal
  const [corrOpen, setCorrOpen] = useState(false);
  const [corrEntryId, setCorrEntryId] = useState('');
  const [corrReason, setCorrReason] = useState('');
  const [corrDebitCode, setCorrDebitCode] = useState('1101');
  const [corrCreditCode, setCorrCreditCode] = useState('3200');
  const [corrAmount, setCorrAmount] = useState(0);
  const [busy, setBusy] = useState(false);

  const accountLookup = useMemo(() => {
    const map = new Map<string, AccountRecord>();
    accounts.forEach((a) => map.set(a.code, a));
    return map;
  }, [accounts]);

  // Hitung Saldo Awal, Mutasi Periode, dan Saldo Akhir otomatis terintegrasi untuk seluruh akun
  const accountBalances = useMemo<IntegratedAccountBalanceRow[]>(() => {
    const map = new Map<
      string,
      {
        name: string;
        type: AccountRecord['type'] | 'Lainnya';
        normalBalance: 'Debit' | 'Kredit';
        openDebit: number;
        openCredit: number;
        periodDebit: number;
        periodCredit: number;
        entryCount: number;
      }
    >();

    for (const acc of accounts) {
      map.set(acc.code, {
        name: acc.name,
        type: acc.type,
        normalBalance: acc.normalBalance,
        openDebit: 0,
        openCredit: 0,
        periodDebit: 0,
        periodCredit: 0,
        entryCount: 0,
      });
    }

    for (const line of journalLines) {
      const acc = accountLookup.get(line.accountCode);
      const fallback = getFallbackAccountMeta(line.accountCode);
      const existing = map.get(line.accountCode) || {
        name: line.accountName || resolveAccountName(line.accountCode, accounts),
        type: acc?.type || fallback.type,
        normalBalance: acc?.normalBalance || fallback.normalBalance,
        openDebit: 0,
        openCredit: 0,
        periodDebit: 0,
        periodCredit: 0,
        entryCount: 0,
      };

      const d = toIDR(line.debit);
      const c = toIDR(line.credit);

      if (startDate && line.date < startDate) {
        existing.openDebit += d;
        existing.openCredit += c;
      } else if (!endDate || line.date <= endDate) {
        existing.periodDebit += d;
        existing.periodCredit += c;
        existing.entryCount += 1;
      }

      map.set(line.accountCode, existing);
    }

    return Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([code, item]) => {
        const isDebitNormal = item.normalBalance === 'Debit';
        const openingBalance = isDebitNormal
          ? item.openDebit - item.openCredit
          : item.openCredit - item.openDebit;
        const netMutation = isDebitNormal
          ? item.periodDebit - item.periodCredit
          : item.periodCredit - item.periodDebit;
        return {
          accountCode: code,
          accountName: item.name,
          type: item.type,
          normalBalance: item.normalBalance,
          openingBalance,
          periodDebit: item.periodDebit,
          periodCredit: item.periodCredit,
          netMutation,
          endingBalance: openingBalance + netMutation,
          entryCount: item.entryCount,
        };
      });
  }, [accounts, accountLookup, journalLines, startDate, endDate]);

  const filteredSaldoRows = useMemo(() => {
    return accountBalances.filter((row) => {
      if (saldoTypeFilter !== 'ALL' && row.type !== saldoTypeFilter) return false;
      if (
        !showZeroBalance &&
        row.openingBalance === 0 &&
        row.periodDebit === 0 &&
        row.periodCredit === 0 &&
        row.endingBalance === 0
      ) {
        return false;
      }
      return true;
    });
  }, [accountBalances, saldoTypeFilter, showZeroBalance]);

  // Hitung saldo berjalan kronologis per akun untuk setiap baris jurnal
  const runningBalanceByLineId = useMemo(() => {
    const sortedAll = [...journalLines].sort(compareJournalLinesChronological);
    const runningMap = new Map<string, number>();
    const lineBalanceMap = new Map<string, number>();

    for (const line of sortedAll) {
      const acc = accountLookup.get(line.accountCode);
      const normalBalance = acc?.normalBalance || getFallbackAccountMeta(line.accountCode).normalBalance;
      const prev = runningMap.get(line.accountCode) || 0;
      const delta =
        normalBalance === 'Debit'
          ? toIDR(line.debit) - toIDR(line.credit)
          : toIDR(line.credit) - toIDR(line.debit);
      const next = prev + delta;
      runningMap.set(line.accountCode, next);
      lineBalanceMap.set(line.id, next);
    }

    return lineBalanceMap;
  }, [journalLines, accountLookup]);

  const filteredLines = useMemo(() => {
    return journalLines.filter((l) => {
      if (startDate && l.date < startDate) return false;
      if (endDate && l.date > endDate) return false;
      if (tab === 'ledger' && selectedAccount && l.accountCode !== selectedAccount) return false;
      return true;
    });
  }, [journalLines, startDate, endDate, tab, selectedAccount]);

  const journalWithAccountBalance = useMemo(() => {
    return filteredLines.map((l) => ({
      ...l,
      runningAccountBalance: runningBalanceByLineId.get(l.id) ?? 0,
    }));
  }, [filteredLines, runningBalanceByLineId]);

  const trialBalance = useMemo(() => {
    const periodLines = journalLines.filter((l) => {
      if (startDate && l.date < startDate) return false;
      if (endDate && l.date > endDate) return false;
      return true;
    });
    return computeTrialBalance(periodLines, accounts);
  }, [journalLines, accounts, startDate, endDate]);

  // Buku Besar dengan Saldo Awal Periode + Saldo Berjalan per Akun
  const ledgerWithRunningBalance = useMemo(() => {
    const sorted = [...filteredLines].sort(compareJournalLinesChronological);
    const runningByAccount = new Map<string, number>();

    for (const row of accountBalances) {
      runningByAccount.set(row.accountCode, row.openingBalance);
    }

    return sorted.map((l) => {
      const acc = accountLookup.get(l.accountCode);
      const normalBalance = acc?.normalBalance || getFallbackAccountMeta(l.accountCode).normalBalance;
      const prev = runningByAccount.get(l.accountCode) || 0;
      const delta =
        normalBalance === 'Debit'
          ? toIDR(l.debit) - toIDR(l.credit)
          : toIDR(l.credit) - toIDR(l.debit);
      const next = prev + delta;
      runningByAccount.set(l.accountCode, next);
      return { ...l, runningBalance: next };
    });
  }, [filteredLines, accountBalances, accountLookup]);

  const selectedAccountSummary = useMemo(() => {
    if (!selectedAccount) return null;
    return accountBalances.find((r) => r.accountCode === selectedAccount) || null;
  }, [accountBalances, selectedAccount]);

  const quickBalances = useMemo(() => {
    const getEnd = (code: string) =>
      accountBalances.find((r) => r.accountCode === code)?.endingBalance || 0;
    const cash = getEnd('1101');
    const bank = getEnd('1102');
    const receivables = getEnd('1200');
    const payables = getEnd('2100') + getEnd('2200');
    const revenue = getEnd('4100');
    const expense = accountBalances
      .filter((r) => r.accountCode.startsWith('5'))
      .reduce((s, r) => s + r.endingBalance, 0);
    return {
      cash,
      bank,
      totalCashBank: cash + bank,
      receivables,
      payables,
      revenue,
      expense,
    };
  }, [accountBalances]);

  const jumpToLedger = (accountCode: string) => {
    setSelectedAccount(accountCode);
    setTab('ledger');
  };

  const applyPresetRange = (preset: 'all' | 'month' | '7d') => {
    if (preset === 'all') {
      setStartDate('');
      setEndDate('');
      return;
    }
    if (preset === 'month') {
      setStartDate(monthStart);
      setEndDate(today);
      return;
    }
    const d = new Date();
    d.setDate(d.getDate() - 6);
    setStartDate(d.toISOString().slice(0, 10));
    setEndDate(today);
  };

  const handleCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    const orig = journalEntries.find((j) => j.id === corrEntryId);
    if (!orig) return;
    setBusy(true);
    try {
      const dAcc = accounts.find((a) => a.code === corrDebitCode);
      const cAcc = accounts.find((a) => a.code === corrCreditCode);
      await createJournalCorrection({
        originalJournalId: orig.id,
        originalTrxId: orig.transactionId,
        originalTrxNumber: orig.trxNumber,
        date: new Date().toISOString().slice(0, 10),
        description: corrReason,
        lines: [
          {
            accountCode: corrDebitCode,
            accountName: dAcc?.name || corrDebitCode,
            debit: toIDR(corrAmount),
            credit: 0,
          },
          {
            accountCode: corrCreditCode,
            accountName: cAcc?.name || corrCreditCode,
            debit: 0,
            credit: toIDR(corrAmount),
          },
        ],
        user: userAccount,
      });
      pushToast('success', 'Jurnal koreksi berhasil diposting');
      setCorrOpen(false);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal memposting koreksi', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleExportExcel = () => {
    if (tab === 'saldo') {
      exportRowsToExcel({
        fileName: `Saldo_Akun_Jurnal_${startDate || 'awal'}_${endDate || 'sekarang'}.xlsx`,
        sheetName: 'Saldo Akun',
        columns: [
          { key: 'accountCode', header: 'Kode Akun', width: 14 },
          { key: 'accountName', header: 'Nama Akun', width: 28 },
          { key: 'type', header: 'Tipe', width: 14 },
          { key: 'normalBalance', header: 'Saldo Normal', width: 14 },
          { key: 'openingBalance', header: 'Saldo Awal', width: 18, isCurrency: true },
          { key: 'periodDebit', header: 'Mutasi Debit', width: 18, isCurrency: true },
          { key: 'periodCredit', header: 'Mutasi Kredit', width: 18, isCurrency: true },
          { key: 'endingBalance', header: 'Saldo Akhir', width: 18, isCurrency: true },
        ],
        rows: filteredSaldoRows as unknown as Record<string, unknown>[],
      });
      return;
    }
    if (tab === 'trial') {
      exportRowsToExcel({
        fileName: `Neraca_Saldo.xlsx`,
        sheetName: 'Neraca Saldo',
        columns: [
          { key: 'accountCode', header: 'Kode Akun', width: 14 },
          { key: 'accountName', header: 'Nama Akun', width: 28 },
          { key: 'type', header: 'Tipe', width: 14 },
          { key: 'totalDebit', header: 'Total Debit', width: 18, isCurrency: true },
          { key: 'totalCredit', header: 'Total Kredit', width: 18, isCurrency: true },
          { key: 'endingBalance', header: 'Saldo Akhir', width: 18, isCurrency: true },
        ],
        rows: trialBalance.rows as unknown as Record<string, unknown>[],
      });
      return;
    }
    if (tab === 'ledger') {
      exportRowsToExcel({
        fileName: `Buku_Besar_${selectedAccount || 'Semua'}.xlsx`,
        sheetName: 'Buku Besar',
        columns: [
          { key: 'date', header: 'Tanggal', width: 14 },
          { key: 'journalNumber', header: 'No Jurnal', width: 18 },
          { key: 'accountCode', header: 'Kode Akun', width: 12 },
          { key: 'accountName', header: 'Nama Akun', width: 24 },
          { key: 'description', header: 'Keterangan', width: 30 },
          { key: 'debit', header: 'Debit', width: 16, isCurrency: true },
          { key: 'credit', header: 'Kredit', width: 16, isCurrency: true },
          { key: 'runningBalance', header: 'Saldo Akun', width: 18, isCurrency: true },
        ],
        rows: ledgerWithRunningBalance as unknown as Record<string, unknown>[],
      });
      return;
    }
    exportRowsToExcel({
      fileName: `Jurnal_Umum.xlsx`,
      sheetName: 'Jurnal Umum',
      columns: [
        { key: 'journalNumber', header: 'No Jurnal', width: 18 },
        { key: 'date', header: 'Tanggal', width: 14 },
        { key: 'trxNumber', header: 'No Transaksi', width: 18 },
        { key: 'accountCode', header: 'Kode Akun', width: 12 },
        { key: 'accountName', header: 'Nama Akun', width: 24 },
        { key: 'description', header: 'Keterangan', width: 30 },
        { key: 'debit', header: 'Debit', width: 16, isCurrency: true },
        { key: 'credit', header: 'Kredit', width: 16, isCurrency: true },
        { key: 'runningAccountBalance', header: 'Saldo Akun', width: 18, isCurrency: true },
      ],
      rows: journalWithAccountBalance as unknown as Record<string, unknown>[],
    });
  };

  const handleExportPdf = () => {
    if (!userAccount) return;
    const periodLabel =
      startDate || endDate ? `${startDate || 'Awal'} - ${endDate || 'Sekarang'}` : 'Semua Periode';

    if (tab === 'saldo') {
      exportTableToPdf({
        title: 'Laporan Saldo Akun Terintegrasi',
        periodLabel,
        settings,
        user: userAccount,
        headers: ['Kode', 'Nama Akun', 'Tipe', 'Saldo Awal', 'Mutasi Debit', 'Mutasi Kredit', 'Saldo Akhir'],
        rows: filteredSaldoRows.map((r) => [
          r.accountCode,
          r.accountName,
          `${r.type} (${r.normalBalance})`,
          formatIDR(r.openingBalance),
          formatIDR(r.periodDebit),
          formatIDR(r.periodCredit),
          formatIDR(r.endingBalance),
        ]),
        totalsLine: `Total Kas & Bank: ${formatIDR(quickBalances.totalCashBank)} | Total Mutasi Debit: ${formatIDR(trialBalance.sumDebit)} | Kredit: ${formatIDR(trialBalance.sumCredit)}`,
        fileName: 'Saldo_Akun_Tiramo.pdf',
      });
      return;
    }

    if (tab === 'trial') {
      exportTableToPdf({
        title: 'Neraca Saldo Tiramo Farm',
        periodLabel,
        settings,
        user: userAccount,
        headers: ['Kode', 'Nama Akun', 'Tipe', 'Debit', 'Kredit', 'Saldo Akhir'],
        rows: trialBalance.rows.map((r) => [
          r.accountCode,
          r.accountName,
          r.type,
          formatIDR(r.totalDebit),
          formatIDR(r.totalCredit),
          formatIDR(r.endingBalance),
        ]),
        totalsLine: `Total Debit: ${formatIDR(trialBalance.sumDebit)} | Total Kredit: ${formatIDR(trialBalance.sumCredit)}`,
        fileName: 'Jurnal_Neraca_Saldo.pdf',
      });
      return;
    }

    if (tab === 'ledger') {
      exportTableToPdf({
        title: `Buku Besar${selectedAccountSummary ? ` (${selectedAccountSummary.accountCode} - ${selectedAccountSummary.accountName})` : ''}`,
        periodLabel,
        settings,
        user: userAccount,
        headers: ['Tanggal', 'No Jurnal', 'Akun', 'Keterangan', 'Debit', 'Kredit', 'Saldo Akun'],
        rows: ledgerWithRunningBalance.map((l) => [
          l.date,
          l.journalNumber || '-',
          `${l.accountCode} ${l.accountName}`,
          l.description || '-',
          formatIDR(l.debit),
          formatIDR(l.credit),
          formatIDR(l.runningBalance),
        ]),
        totalsLine: selectedAccountSummary
          ? `Saldo Awal: ${formatIDR(selectedAccountSummary.openingBalance)} | Saldo Akhir: ${formatIDR(selectedAccountSummary.endingBalance)}`
          : `Total Debit: ${formatIDR(trialBalance.sumDebit)} | Total Kredit: ${formatIDR(trialBalance.sumCredit)}`,
        fileName: `Buku_Besar_${selectedAccount || 'Semua'}.pdf`,
      });
      return;
    }

    exportTableToPdf({
      title: 'Laporan Jurnal Umum',
      periodLabel,
      settings,
      user: userAccount,
      headers: ['No Jurnal', 'Tanggal', 'No Trx', 'Kode', 'Nama Akun', 'Debit', 'Kredit', 'Saldo Akun'],
      rows: journalWithAccountBalance.map((l) => [
        l.journalNumber || '-',
        l.date,
        l.trxNumber || '-',
        l.accountCode,
        l.accountName,
        formatIDR(l.debit),
        formatIDR(l.credit),
        formatIDR(l.runningAccountBalance),
      ]),
      totalsLine: `Total Debit: ${formatIDR(trialBalance.sumDebit)} | Total Kredit: ${formatIDR(trialBalance.sumCredit)}`,
      fileName: 'Jurnal_Umum.pdf',
    });
  };

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Keuangan" compact />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total Jurnal Tercatat"
          value={`${journalEntries.length}`}
          subtext="Otomatis dari transaksi"
        />
        <StatCard label="Total Debit Periode" value={formatIDR(trialBalance.sumDebit)} />
        <StatCard label="Total Kredit Periode" value={formatIDR(trialBalance.sumCredit)} />
        <StatCard
          label="Kontrol Keseimbangan"
          value={trialBalance.isBalanced ? 'SEIMBANG' : 'SELISIH'}
          subtext={`Selisih: ${formatIDR(trialBalance.sumDebit - trialBalance.sumCredit)}`}
          tone={trialBalance.isBalanced ? 'positive' : 'warning'}
        />
      </div>

      {/* Ringkasan Saldo Otomatis Terintegrasi */}
      <div className="ios-glass-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wallet className="w-4 h-4 text-[#0C3B2E] dark:text-[#6D9773]" />
            <div>
              <h3 className="text-xs font-bold text-[#0C3B2E] dark:text-[#6D9773]">
                Saldo Akun Otomatis Terintegrasi
              </h3>
              <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                Dihitung real-time dari seluruh posting jurnal ({endDate ? `s.d. ${endDate}` : 'semua tanggal'}). Klik kartu akun untuk membuka Buku Besar.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setTab('saldo')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#0C3B2E] dark:text-[#6D9773] hover:underline"
          >
            Lihat Semua Saldo Akun
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {[
            { code: '1101', label: 'Kas Tunai (1101)', value: quickBalances.cash, clickable: true },
            { code: '1102', label: 'Bank Tiramo (1102)', value: quickBalances.bank, clickable: true },
            { code: '1101', label: 'Total Kas & Bank', value: quickBalances.totalCashBank, highlight: true, clickable: false },
            { code: '1200', label: 'Piutang Usaha (1200)', value: quickBalances.receivables, clickable: true },
            { code: '2100', label: 'Utang & Titip Jual', value: quickBalances.payables, clickable: true },
            { code: '4100', label: 'Pendapatan (4100)', value: quickBalances.revenue, clickable: true },
          ].map((card) => (
            <button
              key={card.label}
              type="button"
              onClick={() => {
                if (card.clickable) {
                  jumpToLedger(card.code);
                } else {
                  setTab('saldo');
                }
              }}
              className={`text-left p-2.5 rounded-xl border transition-colors ${
                card.highlight
                  ? 'bg-[#0C3B2E]/5 dark:bg-[#6D9773]/10 border-[#0C3B2E]/30 dark:border-[#6D9773]/40'
                  : 'bg-[#F6F8F6] dark:bg-[#122A21] border-[#DCE5DE] dark:border-[#1E3D31] hover:border-[#0C3B2E]'
              }`}
            >
              <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] truncate">{card.label}</p>
              <p className="text-xs font-bold tabular-nums mt-0.5">{formatIDR(card.value)}</p>
            </button>
          ))}
        </div>
      </div>

      {/* Controls */}
      <div className="ios-glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-[#EDF2EE]/80 dark:bg-[#122A21]/80">
          {(
            [
              { id: 'journal', label: 'Jurnal Umum' },
              { id: 'saldo', label: 'Saldo Akun' },
              { id: 'ledger', label: 'Buku Besar' },
              { id: 'trial', label: 'Neraca Saldo' },
            ] as const
          ).map((t) => {
            const active = tab === t.id;
            return (
              <motion.button
                key={t.id}
                type="button"
                whileTap={{ scale: 0.96 }}
                transition={IOS_SPRING_SNAPPY}
                onClick={() => setTab(t.id)}
                className={`relative px-3 py-1.5 rounded-lg text-xs font-medium ${
                  active ? 'text-[#0C3B2E] dark:text-[#6D9773]' : 'text-[#4A6357] dark:text-[#98B4A6]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="journal-tab-pill"
                    transition={IOS_SPRING_SNAPPY}
                    className="absolute inset-0 rounded-lg bg-white dark:bg-[#0D1F18] shadow-xs"
                  />
                )}
                <span className="relative z-10">{t.label}</span>
              </motion.button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 p-0.5 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
            <button
              type="button"
              onClick={() => applyPresetRange('all')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium ${
                !startDate && !endDate
                  ? 'bg-[#0C3B2E] text-white dark:bg-[#6D9773] dark:text-[#07130F]'
                  : 'text-[#4A6357] dark:text-[#98B4A6]'
              }`}
            >
              Semua
            </button>
            <button
              type="button"
              onClick={() => applyPresetRange('month')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium ${
                startDate === monthStart && endDate === today
                  ? 'bg-[#0C3B2E] text-white dark:bg-[#6D9773] dark:text-[#07130F]'
                  : 'text-[#4A6357] dark:text-[#98B4A6]'
              }`}
            >
              Bulan Ini
            </button>
            <button
              type="button"
              onClick={() => applyPresetRange('7d')}
              className="px-2.5 py-1 rounded-lg text-[11px] font-medium text-[#4A6357] dark:text-[#98B4A6]"
            >
              7 Hari
            </button>
          </div>
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            aria-label="Tanggal mulai"
            className="px-3 py-1.5 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
          />
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            aria-label="Tanggal akhir"
            className="px-3 py-1.5 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
          />
          {tab === 'ledger' && (
            <SearchableSelect
              value={selectedAccount}
              onChange={setSelectedAccount}
              options={[
                { value: '', label: 'Semua Akun' },
                ...accounts.map((a) => ({ value: a.code, label: `${a.code} - ${a.name}` })),
              ]}
              ariaLabel="Filter Akun Buku Besar"
              className="min-w-[200px]"
            />
          )}
          {canEdit && journalEntries.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setCorrEntryId(journalEntries[0].id);
                setCorrAmount(journalEntries[0].totalDebit);
                setCorrReason('');
                setCorrOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#BB8A52] text-white text-xs font-semibold"
            >
              <FileEdit className="w-3.5 h-3.5" />
              Jurnal Koreksi
            </button>
          )}
          {canExport && (
            <>
              <button
                type="button"
                onClick={handleExportExcel}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
              >
                <Download className="w-3.5 h-3.5" />
                Excel
              </button>
              {userAccount && (
                <button
                  type="button"
                  onClick={handleExportPdf}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
                >
                  <Download className="w-3.5 h-3.5" />
                  PDF
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {tab === 'journal' && (
        <DataTable
          data={journalWithAccountBalance}
          searchPlaceholder="Cari nomor jurnal, transaksi, akun..."
          searchFilter={(r, q) =>
            [r.journalNumber, r.trxNumber, r.accountCode, r.accountName, r.description]
              .filter(Boolean)
              .some((v) => String(v).toLowerCase().includes(q))
          }
          sortOptions={[
            { key: 'jnum', label: 'No Jurnal', getValue: (r) => r.journalNumber || '' },
            { key: 'date', label: 'Tanggal', getValue: (r) => r.date, defaultDirection: 'desc' },
            { key: 'trx', label: 'No Transaksi', getValue: (r) => r.trxNumber || '' },
            { key: 'code', label: 'Kode Akun', getValue: (r) => r.accountCode },
            { key: 'name', label: 'Nama Akun', getValue: (r) => r.accountName },
            { key: 'desc', label: 'Keterangan', getValue: (r) => r.description || '' },
            { key: 'debit', label: 'Debit', getValue: (r) => r.debit || 0, defaultDirection: 'desc' },
            { key: 'credit', label: 'Kredit', getValue: (r) => r.credit || 0, defaultDirection: 'desc' },
            { key: 'saldo', label: 'Saldo Akun', getValue: (r) => r.runningAccountBalance, defaultDirection: 'desc' },
            { key: 'cycleId', label: 'Siklus', getValue: (r) => r.cycleId || '' },
          ]}
          columns={[
            {
              key: 'jnum',
              header: 'No Jurnal',
              sortValue: (r) => r.journalNumber || '',
              render: (r) => <span className="tabular-nums text-xs">{r.journalNumber || '-'}</span>,
            },
            {
              key: 'date',
              header: 'Tanggal',
              sortValue: (r) => r.date,
              defaultSortDirection: 'desc',
              render: (r) => <span className="tabular-nums text-xs">{r.date}</span>,
            },
            {
              key: 'trx',
              header: 'No Transaksi',
              sortValue: (r) => r.trxNumber || '',
              render: (r) => <span className="tabular-nums text-xs">{r.trxNumber || '-'}</span>,
            },
            {
              key: 'code',
              header: 'Kode',
              sortValue: (r) => r.accountCode,
              render: (r) => <span className="tabular-nums text-xs">{r.accountCode}</span>,
            },
            {
              key: 'name',
              header: 'Nama Akun',
              sortValue: (r) => r.accountName,
              render: (r) => (
                <button
                  type="button"
                  onClick={() => jumpToLedger(r.accountCode)}
                  className="text-xs font-medium text-left hover:underline text-[#0C3B2E] dark:text-[#6D9773]"
                >
                  {r.accountName}
                </button>
              ),
            },
            {
              key: 'desc',
              header: 'Keterangan',
              sortValue: (r) => r.description || '',
              render: (r) => (
                <span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">{r.description || '-'}</span>
              ),
            },
            {
              key: 'debit',
              header: 'Debit',
              align: 'right',
              sortValue: (r) => r.debit || 0,
              defaultSortDirection: 'desc',
              render: (r) => <span className="tabular-nums">{r.debit > 0 ? formatIDR(r.debit) : '-'}</span>,
            },
            {
              key: 'credit',
              header: 'Kredit',
              align: 'right',
              sortValue: (r) => r.credit || 0,
              defaultSortDirection: 'desc',
              render: (r) => <span className="tabular-nums">{r.credit > 0 ? formatIDR(r.credit) : '-'}</span>,
            },
            {
              key: 'saldo',
              header: 'Saldo Akun',
              align: 'right',
              sortValue: (r) => r.runningAccountBalance,
              defaultSortDirection: 'desc',
              render: (r) => (
                <span className="tabular-nums font-semibold text-[#0C3B2E] dark:text-[#6D9773]">
                  {formatIDR(r.runningAccountBalance)}
                </span>
              ),
            },
          ]}
        />
      )}

      {tab === 'saldo' && (() => {
        const saldoSortOpts: SortOption<IntegratedAccountBalanceRow>[] = [
          { key: 'accountCode', label: 'Kode Akun', getValue: (r) => r.accountCode },
          { key: 'accountName', label: 'Nama Akun', getValue: (r) => r.accountName },
          { key: 'type', label: 'Tipe Akun', getValue: (r) => r.type },
          { key: 'normalBalance', label: 'Saldo Normal', getValue: (r) => r.normalBalance },
          { key: 'openingBalance', label: 'Saldo Awal', getValue: (r) => r.openingBalance, defaultDirection: 'desc' },
          { key: 'periodDebit', label: 'Mutasi Debit', getValue: (r) => r.periodDebit, defaultDirection: 'desc' },
          { key: 'periodCredit', label: 'Mutasi Kredit', getValue: (r) => r.periodCredit, defaultDirection: 'desc' },
          { key: 'endingBalance', label: 'Saldo Akhir', getValue: (r) => r.endingBalance, defaultDirection: 'desc' },
        ];
        const sortedSaldoRows = sortRowsByOption(
          filteredSaldoRows,
          saldoSortOpts.find((o) => o.key === saldoSortKey),
          saldoSortDir
        );
        return (
          <div className="ios-glass-card rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-[#DCE5DE] dark:border-[#1E3D31] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold">Saldo Akun & Mutasi Periode</h3>
                <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                  Saldo Awal (sebelum {startDate || 'awal'}) + Mutasi Periode = Saldo Akhir. Terintegrasi otomatis dengan seluruh transaksi & jurnal koreksi.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <TableSortBar
                  sortOptions={saldoSortOpts}
                  sortKey={saldoSortKey}
                  sortDirection={saldoSortDir}
                  onChangeSort={(k, d) => {
                    setSaldoSortKey(k);
                    setSaldoSortDir(d);
                  }}
                />
                <SearchableSelect
                  value={saldoTypeFilter}
                  onChange={setSaldoTypeFilter}
                  options={[
                    { value: 'ALL', label: 'Semua Tipe Akun' },
                    'Aset',
                    'Kewajiban',
                    'Ekuitas',
                    'Pendapatan',
                    'Beban',
                  ]}
                  ariaLabel="Filter Tipe Akun"
                  className="min-w-[170px]"
                />
                <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer px-2.5 py-1.5 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
                  <input
                    type="checkbox"
                    checked={showZeroBalance}
                    onChange={(e) => setShowZeroBalance(e.target.checked)}
                    className="accent-[#0C3B2E]"
                  />
                  Tampilkan bersaldo 0
                </label>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
                  <tr>
                    <th className="px-4 py-3 text-left">Kode</th>
                    <th className="px-4 py-3 text-left">Nama Akun</th>
                    <th className="px-4 py-3 text-left">Tipe (Normal)</th>
                    <th className="px-4 py-3 text-right">Saldo Awal</th>
                    <th className="px-4 py-3 text-right">Mutasi Debit</th>
                    <th className="px-4 py-3 text-right">Mutasi Kredit</th>
                    <th className="px-4 py-3 text-right">Saldo Akhir</th>
                    <th className="px-4 py-3 text-right">Buku Besar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
                  {sortedSaldoRows.map((r) => (
                    <tr key={r.accountCode} className="hover:bg-[#F6F8F6] dark:hover:bg-[#122A21]/50">
                      <td className="px-4 py-2.5 tabular-nums">{r.accountCode}</td>
                      <td className="px-4 py-2.5 font-medium">{r.accountName}</td>
                      <td className="px-4 py-2.5 text-[#4A6357] dark:text-[#98B4A6]">
                        {r.type} ({r.normalBalance})
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{formatIDR(r.openingBalance)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{formatIDR(r.periodDebit)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{formatIDR(r.periodCredit)}</td>
                      <td
                        className={`px-4 py-2.5 text-right tabular-nums font-semibold ${
                          r.endingBalance < 0 ? 'text-red-600' : 'text-[#0C3B2E] dark:text-[#6D9773]'
                        }`}
                      >
                        {formatIDR(r.endingBalance)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => jumpToLedger(r.accountCode)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#DCE5DE] dark:border-[#1E3D31] text-[11px] font-medium hover:border-[#0C3B2E]"
                        >
                          Rincian
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-[#EDF2EE] dark:bg-[#122A21] font-bold">
                    <td colSpan={3} className="px-4 py-3">
                      TOTAL ({sortedSaldoRows.length} AKUN)
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">-</td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatIDR(sortedSaldoRows.reduce((s, r) => s + r.periodDebit, 0))}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatIDR(sortedSaldoRows.reduce((s, r) => s + r.periodCredit, 0))}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatIDR(
                        sortedSaldoRows.reduce((s, r) => s + r.periodDebit, 0) -
                          sortedSaldoRows.reduce((s, r) => s + r.periodCredit, 0)
                      )}
                    </td>
                    <td className="px-4 py-3" />
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {tab === 'ledger' && (
        <div className="space-y-4">
          {selectedAccountSummary && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <StatCard
                label={`Saldo Awal (${selectedAccountSummary.accountCode})`}
                value={formatIDR(selectedAccountSummary.openingBalance)}
                subtext={startDate ? `Sebelum ${startDate}` : 'Awal pembukuan'}
              />
              <StatCard
                label="Mutasi Debit Periode"
                value={formatIDR(selectedAccountSummary.periodDebit)}
              />
              <StatCard
                label="Mutasi Kredit Periode"
                value={formatIDR(selectedAccountSummary.periodCredit)}
              />
              <StatCard
                label="Saldo Akhir Akun"
                value={formatIDR(selectedAccountSummary.endingBalance)}
                subtext={`${selectedAccountSummary.accountName} (${selectedAccountSummary.normalBalance})`}
                tone="positive"
              />
            </div>
          )}

          <DataTable
            data={ledgerWithRunningBalance}
            searchPlaceholder="Cari keterangan atau nomor jurnal..."
            searchFilter={(r, q) =>
              [r.journalNumber, r.accountCode, r.accountName, r.description]
                .filter(Boolean)
                .some((v) => String(v).toLowerCase().includes(q))
            }
            sortOptions={[
              { key: 'date', label: 'Tanggal', getValue: (r) => r.date, defaultDirection: 'desc' },
              { key: 'jnum', label: 'No Jurnal', getValue: (r) => r.journalNumber || '' },
              { key: 'acc', label: 'Kode & Nama Akun', getValue: (r) => `${r.accountCode} ${r.accountName}` },
              { key: 'desc', label: 'Keterangan', getValue: (r) => r.description || '' },
              { key: 'debit', label: 'Debit', getValue: (r) => r.debit || 0, defaultDirection: 'desc' },
              { key: 'credit', label: 'Kredit', getValue: (r) => r.credit || 0, defaultDirection: 'desc' },
              { key: 'bal', label: 'Saldo Akun', getValue: (r) => r.runningBalance, defaultDirection: 'desc' },
            ]}
            columns={[
              {
                key: 'date',
                header: 'Tanggal',
                sortValue: (r) => r.date,
                defaultSortDirection: 'desc',
                render: (r) => <span className="tabular-nums text-xs">{r.date}</span>,
              },
              {
                key: 'jnum',
                header: 'No Jurnal',
                sortValue: (r) => r.journalNumber || '',
                render: (r) => <span className="tabular-nums text-xs">{r.journalNumber || '-'}</span>,
              },
              {
                key: 'acc',
                header: 'Akun',
                sortValue: (r) => `${r.accountCode} ${r.accountName}`,
                render: (r) => (
                  <span className="text-xs">
                    {r.accountCode} · {r.accountName}
                  </span>
                ),
              },
              {
                key: 'desc',
                header: 'Keterangan',
                sortValue: (r) => r.description || '',
                render: (r) => <span className="text-xs">{r.description || '-'}</span>,
              },
              {
                key: 'debit',
                header: 'Debit',
                align: 'right',
                sortValue: (r) => r.debit || 0,
                defaultSortDirection: 'desc',
                render: (r) => <span className="tabular-nums">{r.debit > 0 ? formatIDR(r.debit) : '-'}</span>,
              },
              {
                key: 'credit',
                header: 'Kredit',
                align: 'right',
                sortValue: (r) => r.credit || 0,
                defaultSortDirection: 'desc',
                render: (r) => <span className="tabular-nums">{r.credit > 0 ? formatIDR(r.credit) : '-'}</span>,
              },
              {
                key: 'bal',
                header: 'Saldo Akun',
                align: 'right',
                sortValue: (r) => r.runningBalance,
                defaultSortDirection: 'desc',
                render: (r) => (
                  <span className="tabular-nums font-semibold text-[#0C3B2E] dark:text-[#6D9773]">
                    {formatIDR(r.runningBalance)}
                  </span>
                ),
              },
            ]}
          />
        </div>
      )}

      {tab === 'trial' && (() => {
        const trialSortOpts: SortOption<(typeof trialBalance.rows)[number]>[] = [
          { key: 'accountCode', label: 'Kode Akun', getValue: (r) => r.accountCode },
          { key: 'accountName', label: 'Nama Akun', getValue: (r) => r.accountName },
          { key: 'type', label: 'Tipe Akun', getValue: (r) => r.type },
          { key: 'totalDebit', label: 'Mutasi Debit', getValue: (r) => r.totalDebit, defaultDirection: 'desc' },
          { key: 'totalCredit', label: 'Mutasi Kredit', getValue: (r) => r.totalCredit, defaultDirection: 'desc' },
          { key: 'endingBalance', label: 'Saldo Akhir', getValue: (r) => r.endingBalance, defaultDirection: 'desc' },
        ];
        const sortedTrialRows = sortRowsByOption(
          trialBalance.rows,
          trialSortOpts.find((o) => o.key === trialSortKey),
          trialSortDir
        );
        return (
          <div className="ios-glass-card rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-[#DCE5DE] dark:border-[#1E3D31] flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm font-semibold">Neraca Saldo Akun</span>
              <div className="flex flex-wrap items-center gap-3">
                <TableSortBar
                  sortOptions={trialSortOpts}
                  sortKey={trialSortKey}
                  sortDirection={trialSortDir}
                  onChangeSort={(k, d) => {
                    setTrialSortKey(k);
                    setTrialSortDir(d);
                  }}
                />
                <span
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                    trialBalance.isBalanced ? 'text-[#6D9773]' : 'text-red-600'
                  }`}
                >
                  {trialBalance.isBalanced ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : (
                    <AlertTriangle className="w-4 h-4" />
                  )}
                  {trialBalance.isBalanced ? 'Debit = Kredit Seimbang' : 'Tidak Seimbang'}
                </span>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
                  <tr>
                    <th className="px-4 py-3 text-left">Kode</th>
                    <th className="px-4 py-3 text-left">Nama Akun</th>
                    <th className="px-4 py-3 text-left">Tipe</th>
                    <th className="px-4 py-3 text-right">Mutasi Debit</th>
                    <th className="px-4 py-3 text-right">Mutasi Kredit</th>
                    <th className="px-4 py-3 text-right">Saldo Akhir</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
                  {sortedTrialRows.map((r) => (
                    <tr key={r.accountCode} className="hover:bg-[#F6F8F6] dark:hover:bg-[#122A21]/50">
                      <td className="px-4 py-2.5 tabular-nums">{r.accountCode}</td>
                      <td className="px-4 py-2.5 font-medium">
                        <button
                          type="button"
                          onClick={() => jumpToLedger(r.accountCode)}
                          className="hover:underline text-left text-[#0C3B2E] dark:text-[#6D9773]"
                        >
                          {r.accountName}
                        </button>
                      </td>
                      <td className="px-4 py-2.5 text-[#4A6357] dark:text-[#98B4A6]">
                        {r.type} ({r.normalBalance})
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{formatIDR(r.totalDebit)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{formatIDR(r.totalCredit)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-semibold">
                        {formatIDR(r.endingBalance)}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-[#EDF2EE] dark:bg-[#122A21] font-bold">
                    <td colSpan={3} className="px-4 py-3">
                      TOTAL NERACA SALDO
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatIDR(trialBalance.sumDebit)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatIDR(trialBalance.sumCredit)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatIDR(trialBalance.sumDebit - trialBalance.sumCredit)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* Formal Journal Correction Modal */}
      <Modal
        open={corrOpen}
        onClose={() => setCorrOpen(false)}
        title="Terbitkan Jurnal Koreksi"
        subtitle="Jurnal yang sudah diposting bersifat permanen; koreksi dicatat sebagai jurnal baru di histori."
      >
        <form onSubmit={handleCorrection} className="space-y-4">
          <div>
            <label className="block text-xs font-medium mb-1">Jurnal Asli yang Dikoreksi</label>
            <SearchableSelect
              value={corrEntryId}
              onChange={setCorrEntryId}
              options={journalEntries.map((j) => ({
                value: j.id,
                label: `${j.journalNumber} · ${j.date} · ${j.description} (${formatIDR(j.totalDebit)})`,
              }))}
              ariaLabel="Jurnal Asli yang Dikoreksi"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Akun Debit Koreksi</label>
              <SearchableSelect
                value={corrDebitCode}
                onChange={setCorrDebitCode}
                options={accounts.map((a) => ({ value: a.code, label: `${a.code} - ${a.name}` }))}
                ariaLabel="Akun Debit Koreksi"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Akun Kredit Koreksi</label>
              <SearchableSelect
                value={corrCreditCode}
                onChange={setCorrCreditCode}
                options={accounts.map((a) => ({ value: a.code, label: `${a.code} - ${a.name}` }))}
                ariaLabel="Akun Kredit Koreksi"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Nominal Koreksi (Rp)</label>
            <input
              type="number"
              min="1"
              required
              value={corrAmount}
              onChange={(e) => setCorrAmount(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Alasan Koreksi (Tercatat di Audit Log)</label>
            <input
              type="text"
              required
              value={corrReason}
              onChange={(e) => setCorrReason(e.target.value)}
              placeholder="Contoh: Penyesuaian klasifikasi akun OPEX"
              className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setCorrOpen(false)}
              className="px-4 py-2 rounded-xl border text-sm"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold"
            >
              {busy ? 'Memposting...' : 'Posting Jurnal Koreksi'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
