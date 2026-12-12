import { useMemo, useState } from 'react';
import { Banknote, Download, Edit3, Plus, Trash2 } from 'lucide-react';
import { motion } from 'motion/react';
import { deleteDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { tenantDoc } from '../lib/tenantDb';
import { IOS_SPRING_SNAPPY } from '../lib/motion';
import { hasUserPermission } from '../lib/rbac';
import { getActiveCyclesList, getActiveMasterLabels, mergeWithCurrentOption, resolveCycleForDate } from '../lib/masterOptions';
import { formatIDR, formatNumber, toIDR } from '../lib/accountingEngine';
import { exportRowsToExcel, exportTableToPdf } from '../lib/excelPdf';
import {
  deletePayrollWithTransaction,
  makeId,
  recordWagePaymentWithTransaction,
  writeAuditLog,
} from '../services/firestoreService';
import { ConfirmModal, DataTable, Modal, SearchableSelect, StatCard, useToast } from '../components/ui/UiPrimitives';
import { MasterSyncStrip } from '../components/ui/MasterSyncStrip';
import { AttendanceRecord, PayrollPayment } from '../types/ims';

export function AttendancePayrollView() {
  const { userAccount, isOverviewReadOnly, attendance, payroll, masterData, production, accounts, cycles, settings, refreshAllData } = useApp();
  const { pushToast } = useToast();

  const canCreate = !isOverviewReadOnly && hasUserPermission(userAccount, 'payroll', 'create');
  const canEdit = !isOverviewReadOnly && hasUserPermission(userAccount, 'payroll', 'edit');
  const canDelete = !isOverviewReadOnly && hasUserPermission(userAccount, 'payroll', 'delete');
  const canExport = hasUserPermission(userAccount, 'payroll', 'export');

  const today = new Date().toISOString().slice(0, 10);
  const [tab, setTab] = useState<'recap' | 'attendance' | 'payments'>('recap');
  const [attModal, setAttModal] = useState(false);
  const [editingAtt, setEditingAtt] = useState<AttendanceRecord | null>(null);
  const [payModal, setPayModal] = useState(false);
  const [editingPay, setEditingPay] = useState<PayrollPayment | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AttendanceRecord | null>(null);
  const [deletePayTarget, setDeletePayTarget] = useState<PayrollPayment | null>(null);
  const [busy, setBusy] = useState(false);

  const workers = useMemo(
    () => masterData.filter((m) => m.group === 'Pekerja' && m.active !== false),
    [masterData]
  );

  // Attendance form
  const [date, setDate] = useState(today);
  const [workerName, setWorkerName] = useState('');
  const [workDays, setWorkDays] = useState<number>(1);
  const [harvestKg, setHarvestKg] = useState<number>(0);
  const [wageScheme, setWageScheme] = useState<'Harian' | 'Per KG'>('Harian');
  const [rate, setRate] = useState<number>(80000);
  const [kgForWage, setKgForWage] = useState<number>(0);
  const [cycleId, setCycleId] = useState(cycles[0]?.code || 'SIKLUS_1');
  const [notes, setNotes] = useState('');

  // Wage payment form
  const [payDate, setPayDate] = useState(today);
  const [payWorker, setPayWorker] = useState('');
  const [payAmount, setPayAmount] = useState<number>(0);
  const [payMonth, setPayMonth] = useState(today.slice(0, 7));
  const [payMethod, setPayMethod] = useState('Tunai');
  const [payCycleId, setPayCycleId] = useState(cycles[0]?.code || 'SIKLUS_1');
  const [payNotes, setPayNotes] = useState('');

  const activeAttCycles = useMemo(() => getActiveCyclesList(cycles, cycleId), [cycles, cycleId]);
  const activePayCycles = useMemo(() => getActiveCyclesList(cycles, payCycleId), [cycles, payCycleId]);
  const paymentMethodOptions = useMemo(
    () =>
      mergeWithCurrentOption(
        getActiveMasterLabels(masterData, 'Metode Pembayaran', ['Tunai', 'Transfer Bank', 'QRIS']),
        payMethod
      ),
    [masterData, payMethod]
  );
  // Auto harvest KG suggestion from production on selected date
  const prodOnDateKg = useMemo(
    () => production.filter((p) => p.date === date).reduce((s, p) => s + (Number(p.harvestKg) || 0), 0),
    [production, date]
  );

  const calculatedWage = useMemo(() => {
    if (wageScheme === 'Harian') return toIDR((Number(workDays) || 0) * toIDR(rate));
    return toIDR((Number(kgForWage) || 0) * toIDR(rate));
  }, [wageScheme, workDays, kgForWage, rate]);

  const workerRecap = useMemo(() => {
    const map = new Map<
      string,
      { workerName: string; workDays: number; totalKg: number; totalWage: number; paid: number; remaining: number }
    >();
    for (const a of attendance) {
      const prev = map.get(a.workerName) || {
        workerName: a.workerName,
        workDays: 0,
        totalKg: 0,
        totalWage: 0,
        paid: 0,
        remaining: 0,
      };
      prev.workDays += Number(a.workDays) || 0;
      prev.totalKg += Number(a.kgForWage || a.harvestKg || 0);
      prev.totalWage += toIDR(a.totalWage);
      map.set(a.workerName, prev);
    }
    for (const p of payroll) {
      const prev = map.get(p.workerName) || {
        workerName: p.workerName,
        workDays: 0,
        totalKg: 0,
        totalWage: 0,
        paid: 0,
        remaining: 0,
      };
      prev.paid += toIDR(p.amount);
      map.set(p.workerName, prev);
    }
    return Array.from(map.values()).map((r) => ({
      ...r,
      remaining: Math.max(0, r.totalWage - r.paid),
      status: r.totalWage === 0 ? 'Belum Ada Tagihan' : r.paid >= r.totalWage ? 'Lunas' : r.paid > 0 ? 'Sebagian' : 'Belum Dibayar',
    }));
  }, [attendance, payroll]);

  const payWorkerOptions = useMemo(() => {
    const names = new Set<string>();
    workers.forEach((w) => names.add(w.label));
    workerRecap.forEach((w) => names.add(w.workerName));
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'id'));
  }, [workers, workerRecap]);

  const totalEarned = workerRecap.reduce((s, w) => s + w.totalWage, 0);
  const totalPaid = workerRecap.reduce((s, w) => s + w.paid, 0);
  const totalUnpaid = Math.max(0, totalEarned - totalPaid);

  const openEditAtt = (a: AttendanceRecord) => {
    setEditingAtt(a);
    setDate(a.date);
    setWorkerName(a.workerName);
    setWorkDays(Number(a.workDays) || 0);
    setHarvestKg(Number(a.harvestKg) || 0);
    setWageScheme(a.wageScheme);
    setRate(toIDR(a.rate));
    setKgForWage(Number(a.kgForWage) || 0);
    setCycleId(a.cycleId || cycles[0]?.code || 'SIKLUS_1');
    setNotes(a.notes || '');
    setAttModal(true);
  };

  const openEditPay = (p: PayrollPayment) => {
    setEditingPay(p);
    setPayDate(p.date);
    setPayWorker(p.workerName);
    setPayAmount(toIDR(p.amount));
    setPayMonth(p.periodMonth || today.slice(0, 7));
    setPayMethod(p.paymentMethod || 'Tunai');
    setPayNotes(p.notes || '');
    setPayModal(true);
  };

  const handleSaveAttendance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    setBusy(true);
    try {
      const matchedWorker = workers.find((w) => w.label === workerName);
      const workerId = matchedWorker?.id || `w_${workerName.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
      if (editingAtt) {
        await updateDoc(tenantDoc(userAccount, 'attendance', editingAtt.id), {
          date,
          workerId,
          workerName,
          workDays: Number(workDays) || 0,
          harvestKg: Number(harvestKg) || 0,
          wageScheme,
          rate: toIDR(rate),
          kgForWage: Number(kgForWage) || 0,
          totalWage: calculatedWage,
          cycleId,
          notes,
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Edit Absensi',
          module: 'payroll',
          targetId: editingAtt.id,
          afterSummary: `${workerName} · ${date} · ${formatIDR(calculatedWage)}`,
          description: `Memperbarui absensi ${workerName} (${date}) upah ${formatIDR(calculatedWage)}.`,
        });
        pushToast('success', 'Data absensi diperbarui');
      } else {
        const id = makeId('att');
        await setDoc(tenantDoc(userAccount, 'attendance', id), {
          date,
          workerId,
          workerName,
          workDays: Number(workDays) || 0,
          harvestKg: Number(harvestKg) || 0,
          wageScheme,
          rate: toIDR(rate),
          kgForWage: Number(kgForWage) || 0,
          totalWage: calculatedWage,
          cycleId,
          notes,
          createdBy: userAccount.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Input Absensi',
          module: 'payroll',
          targetId: id,
          afterSummary: `${workerName} · ${date} · ${formatIDR(calculatedWage)}`,
          description: `Mencatat absensi ${workerName} (${wageScheme}) tanggal ${date} upah ${formatIDR(calculatedWage)}.`,
        });
        pushToast('success', 'Absensi & upah dicatat');
      }
      setAttModal(false);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan absensi', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handlePayWage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    if (toIDR(payAmount) <= 0) {
      pushToast('warning', 'Nominal pembayaran harus lebih dari Rp 0');
      return;
    }
    setBusy(true);
    try {
      const matched = workers.find((w) => w.label === payWorker);
      const workerId = matched?.id || `w_${payWorker.toLowerCase().replace(/[^a-z0-9]/g, '_')}`;
      if (editingPay) {
        await updateDoc(tenantDoc(userAccount, 'payroll', editingPay.id), {
          date: payDate,
          workerId,
          workerName: payWorker,
          amount: toIDR(payAmount),
          periodMonth: payMonth,
          paymentMethod: payMethod,
          notes: payNotes,
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Edit Pembayaran Upah',
          module: 'payroll',
          targetId: editingPay.id,
          afterSummary: `${payWorker} · ${formatIDR(payAmount)}`,
          description: `Memperbarui riwayat pembayaran upah ${payWorker}.`,
        });
        pushToast('success', 'Pembayaran upah diperbarui');
      } else {
        await recordWagePaymentWithTransaction(
          {
            date: payDate,
            workerId,
            workerName: payWorker,
            amount: toIDR(payAmount),
            periodMonth: payMonth,
            paymentMethod: payMethod,
            cycleId: payCycleId || cycles[0]?.code || 'SIKLUS_1',
            notes: payNotes,
          },
          userAccount,
          accounts
        );
        pushToast('success', 'Pembayaran upah tercatat', 'Transaksi OPEX Upah & Jurnal otomatis dibuat tanpa pencatatan ganda.');
      }
      setPayModal(false);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal memproses pembayaran upah', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAtt = async () => {
    if (!deleteTarget || !userAccount) return;
    setBusy(true);
    try {
      await deleteDoc(tenantDoc(userAccount, 'attendance', deleteTarget.id));
      await writeAuditLog({
        user: userAccount,
        actionType: 'Hapus Absensi',
        module: 'payroll',
        targetId: deleteTarget.id,
        description: `Menghapus absensi ${deleteTarget.workerName} (${deleteTarget.date}).`,
      });
      setDeleteTarget(null);
      pushToast('success', 'Data absensi dihapus');
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus absensi', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleDeletePay = async () => {
    if (!deletePayTarget || !userAccount) return;
    setBusy(true);
    try {
      await deletePayrollWithTransaction(deletePayTarget, userAccount);
      setDeletePayTarget(null);
      pushToast('success', 'Pembayaran upah & transaksi terkait dihapus');
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus pembayaran upah', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Operasional" compact />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Total Upah Dihasilkan" value={formatIDR(totalEarned)} tone="positive" />
        <StatCard label="Upah Sudah Dibayar" value={formatIDR(totalPaid)} subtext="Terhubung 1:1 dengan Transaksi OPEX" />
        <StatCard label="Sisa Upah Belum Dibayar" value={formatIDR(totalUnpaid)} tone={totalUnpaid > 0 ? 'gold' : 'neutral'} />
        <StatCard label="Tarif Panen Umum" value={`${formatIDR(settings.harvestWageRatePerKg)}/KG`} subtext="Diatur di Master Data / Pengaturan" />
      </div>

      <div className="ios-glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-[#EDF2EE]/80 dark:bg-[#122A21]/80">
          {(
            [
              { id: 'recap', label: 'Rekap Upah Pekerja' },
              { id: 'attendance', label: 'Log Absensi Harian' },
              { id: 'payments', label: 'Riwayat Pembayaran Upah' },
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
                    layoutId="att-tab-pill"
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
          {canExport && (
            <>
              <button
                type="button"
                onClick={() =>
                  exportRowsToExcel({
                    fileName: 'Rekap_Absensi_Upah_Tiramo.xlsx',
                    sheetName: 'Rekap Upah',
                    columns: [
                      { key: 'workerName', header: 'Nama Pekerja', width: 24 },
                      { key: 'workDays', header: 'Total Hari Kerja', width: 16, isNumber: true },
                      { key: 'totalKg', header: 'Total KG', width: 14, isNumber: true },
                      { key: 'totalWage', header: 'Total Upah', width: 18, isCurrency: true },
                      { key: 'paid', header: 'Sudah Dibayar', width: 18, isCurrency: true },
                      { key: 'remaining', header: 'Sisa Belum Dibayar', width: 18, isCurrency: true },
                      { key: 'status', header: 'Status', width: 16 },
                    ],
                    rows: workerRecap as unknown as Record<string, unknown>[],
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
                      title: 'Laporan Rekap Upah Pekerja',
                      periodLabel: 'Semua Periode',
                      settings,
                      user: userAccount,
                      headers: ['Pekerja', 'Hari Kerja', 'Total KG', 'Total Upah', 'Dibayar', 'Sisa', 'Status'],
                      rows: workerRecap.map((w) => [
                        w.workerName,
                        w.workDays,
                        formatNumber(w.totalKg, 1),
                        formatIDR(w.totalWage),
                        formatIDR(w.paid),
                        formatIDR(w.remaining),
                        w.status,
                      ]),
                      totalsLine: `Total Upah: ${formatIDR(totalEarned)} | Dibayar: ${formatIDR(totalPaid)} | Sisa: ${formatIDR(totalUnpaid)}`,
                      fileName: 'Laporan_Upah_Tiramo.pdf',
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
          {canCreate && (
            <>
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                transition={IOS_SPRING_SNAPPY}
                onClick={() => {
                  setEditingPay(null);
                  setPayDate(today);
                  setPayMonth(today.slice(0, 7));
                  setPayCycleId(resolveCycleForDate(today, cycles, cycles[0]?.code || 'SIKLUS_1'));
                  setPayMethod('Tunai');
                  setPayNotes('');
                  if (workerRecap.length > 0) {
                    setPayWorker(workerRecap[0].workerName);
                    setPayAmount(workerRecap[0].remaining || 0);
                  }
                  setPayModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#BB8A52] text-white text-xs font-semibold"
              >
                <Banknote className="w-4 h-4" />
                Bayar Upah
              </motion.button>
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                transition={IOS_SPRING_SNAPPY}
                onClick={() => {
                  setEditingAtt(null);
                  setDate(today);
                  setCycleId(resolveCycleForDate(today, cycles, cycles[0]?.code || 'SIKLUS_1'));
                  setWorkerName('');
                  setWorkDays(1);
                  setWageScheme('Harian');
                  setRate(80000);
                  setKgForWage(prodOnDateKg);
                  setHarvestKg(prodOnDateKg);
                  setNotes('');
                  setAttModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                Input Absensi
              </motion.button>
            </>
          )}
        </div>
      </div>

      {tab === 'recap' && (
        <DataTable
          data={workerRecap}
          searchPlaceholder="Cari nama pekerja..."
          searchFilter={(r, q) => r.workerName.toLowerCase().includes(q)}
          sortOptions={[
            { key: 'name', label: 'Nama Pekerja', getValue: (r) => r.workerName },
            { key: 'days', label: 'Hari Kerja', defaultDirection: 'desc', getValue: (r) => r.workDays },
            { key: 'kg', label: 'Total KG', defaultDirection: 'desc', getValue: (r) => r.totalKg },
            { key: 'tot', label: 'Total Upah', defaultDirection: 'desc', getValue: (r) => r.totalWage },
            { key: 'paid', label: 'Sudah Dibayar', defaultDirection: 'desc', getValue: (r) => r.paid },
            { key: 'rem', label: 'Sisa Belum Dibayar', defaultDirection: 'desc', getValue: (r) => r.remaining },
            { key: 'stat', label: 'Status Pembayaran', getValue: (r) => r.status },
          ]}
          columns={[
            { key: 'name', header: 'Nama Pekerja', sortValue: (r) => r.workerName, render: (r) => <span className="font-medium text-xs">{r.workerName}</span> },
            { key: 'days', header: 'Hari Kerja', align: 'right', sortValue: (r) => r.workDays, defaultSortDirection: 'desc', render: (r) => <span>{r.workDays}</span> },
            { key: 'kg', header: 'Total KG', align: 'right', sortValue: (r) => r.totalKg, defaultSortDirection: 'desc', render: (r) => <span>{formatNumber(r.totalKg, 1)} KG</span> },
            { key: 'tot', header: 'Total Upah', align: 'right', sortValue: (r) => r.totalWage, defaultSortDirection: 'desc', render: (r) => <span className="font-semibold">{formatIDR(r.totalWage)}</span> },
            { key: 'paid', header: 'Sudah Dibayar', align: 'right', sortValue: (r) => r.paid, defaultSortDirection: 'desc', render: (r) => <span className="text-[#6D9773]">{formatIDR(r.paid)}</span> },
            { key: 'rem', header: 'Sisa Belum Dibayar', align: 'right', sortValue: (r) => r.remaining, defaultSortDirection: 'desc', render: (r) => <span className="font-semibold text-[#BB8A52]">{formatIDR(r.remaining)}</span> },
            { key: 'stat', header: 'Status', sortValue: (r) => r.status, render: (r) => <span className="text-xs">{r.status}</span> },
          ]}
        />
      )}

      {tab === 'attendance' && (
        <DataTable
          data={attendance}
          searchPlaceholder="Cari nama pekerja atau tanggal..."
          searchFilter={(r, q) => [r.workerName, r.date, r.wageScheme].some((v) => String(v).toLowerCase().includes(q))}
          sortOptions={[
            { key: 'date', label: 'Tanggal Absensi', defaultDirection: 'desc', getValue: (r) => r.date },
            { key: 'name', label: 'Nama Pekerja', getValue: (r) => r.workerName },
            { key: 'scheme', label: 'Skema Upah', getValue: (r) => r.wageScheme },
            { key: 'days', label: 'Hari Kerja', defaultDirection: 'desc', getValue: (r) => Number(r.workDays) || 0 },
            { key: 'harvestKg', label: 'Hasil Panen (KG)', defaultDirection: 'desc', getValue: (r) => Number(r.harvestKg) || 0 },
            { key: 'kg', label: 'KG Dasar Upah', defaultDirection: 'desc', getValue: (r) => Number(r.kgForWage) || 0 },
            { key: 'rate', label: 'Tarif (Rp)', defaultDirection: 'desc', getValue: (r) => toIDR(r.rate) },
            { key: 'wage', label: 'Total Upah', defaultDirection: 'desc', getValue: (r) => toIDR(r.totalWage) },
            { key: 'cycleId', label: 'Siklus', getValue: (r) => r.cycleId || '' },
            { key: 'notes', label: 'Keterangan', getValue: (r) => r.notes || '' },
          ]}
          columns={[
            { key: 'date', header: 'Tanggal', sortValue: (r) => r.date, defaultSortDirection: 'desc', render: (r) => <span className="tabular-nums text-xs">{r.date}</span> },
            { key: 'name', header: 'Pekerja', sortValue: (r) => r.workerName, render: (r) => <span className="text-xs font-medium">{r.workerName}</span> },
            { key: 'scheme', header: 'Skema', sortValue: (r) => r.wageScheme, render: (r) => <span className="text-xs">{r.wageScheme}</span> },
            { key: 'days', header: 'Hari', align: 'right', sortValue: (r) => Number(r.workDays) || 0, defaultSortDirection: 'desc', render: (r) => <span>{r.workDays}</span> },
            { key: 'kg', header: 'KG Hitung', align: 'right', sortValue: (r) => Number(r.kgForWage) || 0, defaultSortDirection: 'desc', render: (r) => <span>{formatNumber(r.kgForWage || 0, 1)} KG</span> },
            { key: 'rate', header: 'Tarif', align: 'right', sortValue: (r) => toIDR(r.rate), defaultSortDirection: 'desc', render: (r) => <span>{formatIDR(r.rate)}</span> },
            { key: 'wage', header: 'Total Upah', align: 'right', sortValue: (r) => toIDR(r.totalWage), defaultSortDirection: 'desc', render: (r) => <span className="font-semibold">{formatIDR(r.totalWage)}</span> },
            ...(canEdit || canDelete
              ? [
                  {
                    key: 'del',
                    header: 'Aksi',
                    align: 'right' as const,
                    render: (r: AttendanceRecord) => (
                      <div className="inline-flex items-center gap-1">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEditAtt(r)}
                            title="Edit Absensi"
                            className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(r)}
                            title="Hapus Absensi"
                            className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}

      {tab === 'payments' && (
        <DataTable
          data={payroll}
          searchPlaceholder="Cari pekerja atau ID transaksi..."
          searchFilter={(r, q) => [r.workerName, r.transactionId, r.periodMonth].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))}
          sortOptions={[
            { key: 'date', label: 'Tanggal Bayar', defaultDirection: 'desc', getValue: (r) => r.date },
            { key: 'name', label: 'Nama Pekerja', getValue: (r) => r.workerName },
            { key: 'per', label: 'Periode Bulan', defaultDirection: 'desc', getValue: (r) => r.periodMonth || '' },
            { key: 'met', label: 'Metode Pembayaran', getValue: (r) => r.paymentMethod },
            { key: 'amt', label: 'Nominal Dibayar', defaultDirection: 'desc', getValue: (r) => toIDR(r.amount) },
            { key: 'trx', label: 'Ref. Transaksi', getValue: (r) => r.transactionId || '' },
            { key: 'notes', label: 'Catatan', getValue: (r) => r.notes || '' },
          ]}
          columns={[
            { key: 'date', header: 'Tanggal Bayar', sortValue: (r) => r.date, defaultSortDirection: 'desc', render: (r) => <span className="tabular-nums text-xs">{r.date}</span> },
            { key: 'name', header: 'Pekerja', sortValue: (r) => r.workerName, render: (r) => <span className="text-xs font-medium">{r.workerName}</span> },
            { key: 'per', header: 'Periode', sortValue: (r) => r.periodMonth || '', defaultSortDirection: 'desc', render: (r) => <span className="tabular-nums text-xs">{r.periodMonth || '-'}</span> },
            { key: 'met', header: 'Metode', sortValue: (r) => r.paymentMethod, render: (r) => <span className="text-xs">{r.paymentMethod}</span> },
            { key: 'amt', header: 'Nominal Dibayar', align: 'right', sortValue: (r) => toIDR(r.amount), defaultSortDirection: 'desc', render: (r) => <span className="font-semibold">{formatIDR(r.amount)}</span> },
            { key: 'trx', header: 'Ref. Transaksi', sortValue: (r) => r.transactionId || '', render: (r) => <span className="tabular-nums text-xs text-[#4A6357] dark:text-[#98B4A6]">{r.transactionId}</span> },
            ...(canEdit || canDelete
              ? [
                  {
                    key: 'actions',
                    header: 'Aksi',
                    align: 'right' as const,
                    render: (r: PayrollPayment) => (
                      <div className="inline-flex items-center gap-1">
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEditPay(r)}
                            title="Edit Pembayaran"
                            className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => setDeletePayTarget(r)}
                            title="Hapus Pembayaran"
                            className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}

      {/* Attendance Modal */}
      <Modal
        open={attModal}
        onClose={() => setAttModal(false)}
        title={editingAtt ? 'Edit Absensi & Upah Pekerja' : 'Input Absensi & Upah Pekerja'}
      >
        <form onSubmit={handleSaveAttendance} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal</label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setDate(nextDate);
                  if (!editingAtt) {
                    setCycleId((prev) => resolveCycleForDate(nextDate, cycles, prev));
                  }
                }}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Nama Pekerja</label>
              <input
                list="workers-list"
                required
                value={workerName}
                onChange={(e) => {
                  setWorkerName(e.target.value);
                  const w = workers.find((x) => x.label === e.target.value);
                  if (w?.numericValue) setRate(w.numericValue);
                  if (w?.value === 'Per KG') setWageScheme('Per KG');
                  else if (w?.value === 'Harian') setWageScheme('Harian');
                }}
                placeholder="Ketik atau pilih dari Master Data"
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
              <datalist id="workers-list">
                {workers.map((w) => (
                  <option key={w.id} value={w.label} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Skema Upah</label>
              <SearchableSelect
                ariaLabel="Skema upah"
                value={wageScheme}
                onChange={(v) => {
                  const sc = (v as 'Harian' | 'Per KG') || 'Harian';
                  setWageScheme(sc);
                  if (sc === 'Per KG') {
                    setRate(settings.harvestWageRatePerKg || 1500);
                    setKgForWage(prodOnDateKg || harvestKg);
                  } else {
                    setRate(80000);
                  }
                }}
                searchPlaceholder="Cari skema upah..."
                options={[
                  { value: 'Harian', label: 'Harian' },
                  { value: 'Per KG', label: 'Per KG (Upah Panen Umum)' },
                ]}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Hari Kerja</label>
              <input
                type="number"
                step="0.5"
                min="0"
                value={workDays}
                onChange={(e) => setWorkDays(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Tarif (Rp)</label>
              <input
                type="number"
                min="0"
                required
                value={rate}
                onChange={(e) => setRate(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Hasil Panen Tanggal Ini (KG)</label>
              <input
                type="number"
                step="0.1"
                value={harvestKg}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setHarvestKg(v);
                  if (wageScheme === 'Per KG') setKgForWage(v);
                }}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
              {prodOnDateKg > 0 && (
                <p className="text-[11px] text-[#6D9773] mt-1">Data produksi tanggal ini: {prodOnDateKg} KG</p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">KG Dasar Perhitungan Upah</label>
              <input
                type="number"
                step="0.1"
                value={kgForWage}
                onChange={(e) => setKgForWage(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Total Upah Otomatis</label>
              <div className="px-3 py-2 text-sm font-bold rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] tabular-nums">
                {formatIDR(calculatedWage)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Siklus</label>
              <SearchableSelect
                ariaLabel="Siklus absensi"
                value={cycleId}
                onChange={(v) => setCycleId(v)}
                searchPlaceholder="Cari siklus..."
                options={activeAttCycles.map((c) => ({
                  value: c.code,
                  label: c.label,
                  keywords: c.code,
                }))}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Keterangan</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setAttModal(false)} className="px-4 py-2 rounded-xl border text-sm">
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold"
            >
              {busy ? 'Menyimpan...' : 'Simpan Absensi'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Wage Payment Modal */}
      <Modal
        open={payModal}
        onClose={() => setPayModal(false)}
        title={editingPay ? 'Edit Pembayaran Upah Pekerja' : 'Pembayaran Upah Pekerja'}
        subtitle="Otomatis membuat Transaksi OPEX (Upah Pekerja) & Jurnal tanpa pencatatan ganda."
      >
        <form onSubmit={handlePayWage} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal Pembayaran</label>
              <input
                type="date"
                required
                value={payDate}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setPayDate(nextDate);
                  if (!editingPay) {
                    setPayCycleId((prev) => resolveCycleForDate(nextDate, cycles, prev));
                  }
                }}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Pekerja</label>
              <input
                list="pay-workers"
                required
                value={payWorker}
                onChange={(e) => {
                  setPayWorker(e.target.value);
                  const w = workerRecap.find((x) => x.workerName === e.target.value);
                  if (w) setPayAmount(w.remaining);
                }}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
              <datalist id="pay-workers">
                {payWorkerOptions.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Nominal Bayar (Rp)</label>
              <input
                type="number"
                min="1"
                required
                value={payAmount}
                onChange={(e) => setPayAmount(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Periode Bulan</label>
              <input
                type="month"
                value={payMonth}
                onChange={(e) => setPayMonth(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Metode</label>
              <SearchableSelect
                ariaLabel="Metode pembayaran upah"
                value={payMethod}
                onChange={(v) => setPayMethod(v)}
                searchPlaceholder="Cari metode..."
                options={paymentMethodOptions}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Siklus</label>
              <SearchableSelect
                ariaLabel="Siklus pembayaran upah"
                value={payCycleId}
                onChange={(v) => setPayCycleId(v)}
                searchPlaceholder="Cari siklus..."
                options={activePayCycles.map((c) => ({
                  value: c.code,
                  label: c.label,
                  keywords: c.code,
                }))}
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Catatan</label>
            <input
              type="text"
              value={payNotes}
              onChange={(e) => setPayNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setPayModal(false)} className="px-4 py-2 rounded-xl border text-sm">
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold"
            >
              {busy ? 'Memproses...' : 'Bayar & Catat Transaksi'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteAtt}
        title="Hapus Absensi?"
        message={`Absensi ${deleteTarget?.workerName} pada ${deleteTarget?.date} akan dihapus.`}
        confirmLabel="Hapus"
        danger
        loading={busy}
      />

      <ConfirmModal
        open={Boolean(deletePayTarget)}
        onClose={() => setDeletePayTarget(null)}
        onConfirm={handleDeletePay}
        title="Hapus Pembayaran Upah?"
        message={`Pembayaran upah ${deletePayTarget?.workerName} senilai ${formatIDR(deletePayTarget?.amount)} beserta transaksi OPEX & jurnalnya akan dihapus.`}
        confirmLabel="Hapus"
        danger
        loading={busy}
      />
    </div>
  );
}
