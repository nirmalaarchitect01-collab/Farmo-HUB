import { useMemo, useState } from 'react';
import {
  CalendarRange,
  CheckCircle2,
  Download,
  Edit2,
  Plus,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Users,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  addDoc,
  deleteDoc,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { tenantCollection, tenantDoc } from '../lib/tenantDb';
import { computeProfitSharing, formatIDR, formatNumber, toIDR } from '../lib/accountingEngine';
import { exportRowsToExcel, exportTableToPdf } from '../lib/excelPdf';
import { IOS_SPRING_SNAPPY } from '../lib/motion';
import {
  computeCycleDaysCount,
  getCycleCutoffDefaults,
  getCycleDateBounds,
  getSharePercentages,
  isDateWithinRange,
} from '../lib/masterOptions';
import { hasUserPermission } from '../lib/rbac';
import {
  finalizeProfitSharingSnapshot,
  makeDocNumber,
  updateProfitSharingSnapshot,
  writeAuditLog,
} from '../services/firestoreService';
import { SortDirection, SortOption, sortRowsByOption } from '../lib/sorting';
import {
  InvestorCapitalLog,
  InvestorDistributionItem,
  InvestorRecord,
  ProfitSharingSnapshot,
} from '../types/ims';
import { MasterSyncStrip } from '../components/ui/MasterSyncStrip';
import { ConfirmModal, DataTable, Modal, SearchableSelect, StatCard, TableSortBar, useToast } from '../components/ui/UiPrimitives';
import { SpringSwitch } from '../components/ui/MotionPrimitives';

interface InvestorFormState {
  id?: string;
  name: string;
  email: string;
  agreedCapital: string;
  actualCapital: string;
  ownershipPct: string;
  baglogCount: string;
  opexWeightPct: string;
  capexWeightPct: string;
  effectiveDate: string;
  active: boolean;
}

const emptyInvestorForm = (): InvestorFormState => ({
  name: '',
  email: '',
  agreedCapital: '0',
  actualCapital: '0',
  ownershipPct: '0',
  baglogCount: '0',
  opexWeightPct: '0',
  capexWeightPct: '0',
  effectiveDate: new Date().toISOString().slice(0, 10),
  active: true,
});

export function ProfitSharingView() {
  const {
    userAccount,
    investors,
    investorCapital,
    profitSharingSnapshots,
    sales,
    opex,
    capex,
    cycles,
    settings,
    refreshAllData,
    isOverviewReadOnly,
  } = useApp();
  const { pushToast } = useToast();

  const isSuperAdmin = userAccount?.role === 'Super Admin';
  const canCreate = (isSuperAdmin || hasUserPermission(userAccount, 'profitSharing', 'create')) && !isOverviewReadOnly;
  const canEdit = (isSuperAdmin || hasUserPermission(userAccount, 'profitSharing', 'edit')) && !isOverviewReadOnly;
  const canDelete = (isSuperAdmin || hasUserPermission(userAccount, 'profitSharing', 'delete')) && !isOverviewReadOnly;
  const canApprove = hasUserPermission(userAccount, 'profitSharing', 'approve') && !isOverviewReadOnly;
  const canExport = hasUserPermission(userAccount, 'profitSharing', 'export');
  const sharePercentages = useMemo(() => getSharePercentages(settings), [settings]);

  const [selectedCycleId, setSelectedCycleId] = useState<string>('');
  const [startDate, setStartDate] = useState<string>('');
  const [cutoffDate, setCutoffDate] = useState<string>('');
  const [cycleMonths, setCycleMonths] = useState<string>('3');
  const [includeOpex, setIncludeOpex] = useState<boolean>(true);
  const [includeCapex, setIncludeCapex] = useState<boolean>(true);
  const [includeZakat, setIncludeZakat] = useState<boolean>(true);
  const [agreedOverrideInput, setAgreedOverrideInput] = useState<string>('');
  const [snapshotNotes, setSnapshotNotes] = useState<string>('');
  const [saving, setSaving] = useState(false);

  const [invModalOpen, setInvModalOpen] = useState(false);
  const [invForm, setInvForm] = useState<InvestorFormState>(emptyInvestorForm());
  const [deleteTarget, setDeleteTarget] = useState<InvestorRecord | null>(null);

  const [capModalOpen, setCapModalOpen] = useState(false);
  const [editingCap, setEditingCap] = useState<InvestorCapitalLog | null>(null);
  const [deleteCapTarget, setDeleteCapTarget] = useState<InvestorCapitalLog | null>(null);
  const [capForm, setCapForm] = useState({
    investorId: '',
    date: new Date().toISOString().slice(0, 10),
    changeType: 'Tambah Modal',
    amount: '',
    notes: '',
  });

  const [confirmFinalizeOpen, setConfirmFinalizeOpen] = useState(false);
  const [selectedSnapshot, setSelectedSnapshot] = useState<ProfitSharingSnapshot | null>(null);

  interface EditSnapshotFormState {
    cycleId: string;
    cycleName: string;
    startDate: string;
    cutoffDate: string;
    cycleMonths: string;
    includeOpex: boolean;
    includeCapex: boolean;
    includeZakat: boolean;
    agreedNetProfit: string;
    revenueTiramo: number;
    rawOpexCycle: number;
    rawCapexCycle: number;
    opexCycle: number;
    capexCycle: number;
    zakatRate: number;
    investorSharePct: number;
    managementSharePct: number;
    totalCost: number;
    netProfit: number;
    zakatAmount: number;
    profitAfterZakat: number;
    investorShare: number;
    managementShare: number;
    investorDistributions: InvestorDistributionItem[];
    notes: string;
  }
  const [editingSnapshot, setEditingSnapshot] = useState<ProfitSharingSnapshot | null>(null);
  const [editSnapForm, setEditSnapForm] = useState<EditSnapshotFormState | null>(null);

  const activeCycle = cycles.find((c) => c.code === selectedCycleId);
  const effectiveCycleMonths = Math.max(
    1,
    Number(cycleMonths) || Number(activeCycle?.numericValue) || 3
  );
  const cycleDaysCount = computeCycleDaysCount(startDate, cutoffDate);
  const isInvalidDateRange = Boolean(startDate && cutoffDate && cutoffDate < startDate);

  const activeCycleDefaults = useMemo(() => {
    if (!activeCycle) return null;
    const bounds = getCycleDateBounds(activeCycle);
    const toggles = getCycleCutoffDefaults(activeCycle);
    return {
      ...bounds,
      ...toggles,
      months: String(activeCycle.numericValue || 3),
    };
  }, [activeCycle]);

  const differsFromCycleDefaults = Boolean(
    activeCycleDefaults &&
      (startDate !== activeCycleDefaults.startDate ||
        cutoffDate !== activeCycleDefaults.cutoffDate ||
        includeOpex !== activeCycleDefaults.includeOpex ||
        includeCapex !== activeCycleDefaults.includeCapex ||
        includeZakat !== activeCycleDefaults.includeZakat ||
        cycleMonths !== activeCycleDefaults.months)
  );

  const handleCycleChange = (val: string) => {
    setSelectedCycleId(val);
    if (!val) {
      setStartDate('');
      setCutoffDate('');
      setIncludeOpex(true);
      setIncludeCapex(true);
      setIncludeZakat(true);
      return;
    }
    const found = cycles.find((c) => c.code === val);
    if (found?.numericValue) setCycleMonths(String(found.numericValue));
    const bounds = getCycleDateBounds(found);
    setStartDate(bounds.startDate);
    setCutoffDate(bounds.cutoffDate);
    const defaults = getCycleCutoffDefaults(found);
    setIncludeOpex(defaults.includeOpex);
    setIncludeCapex(defaults.includeCapex);
    setIncludeZakat(defaults.includeZakat);
  };

  const resetToCycleDefaults = () => {
    if (!activeCycleDefaults) return;
    setStartDate(activeCycleDefaults.startDate);
    setCutoffDate(activeCycleDefaults.cutoffDate);
    setIncludeOpex(activeCycleDefaults.includeOpex);
    setIncludeCapex(activeCycleDefaults.includeCapex);
    setIncludeZakat(activeCycleDefaults.includeZakat);
    setCycleMonths(activeCycleDefaults.months);
  };

  const filteredSales = useMemo(
    () =>
      sales.filter(
        (s) =>
          (!selectedCycleId || s.cycleId === selectedCycleId) &&
          isDateWithinRange(s.date, startDate, cutoffDate)
      ),
    [sales, selectedCycleId, startDate, cutoffDate]
  );
  const filteredOpex = useMemo(
    () =>
      opex.filter(
        (o) =>
          (!selectedCycleId || o.cycleId === selectedCycleId) &&
          isDateWithinRange(o.date, startDate, cutoffDate)
      ),
    [opex, selectedCycleId, startDate, cutoffDate]
  );
  const filteredCapex = useMemo(
    () =>
      capex.filter(
        (c) =>
          (!selectedCycleId || c.cycleId === selectedCycleId) &&
          isDateWithinRange(c.date, startDate, cutoffDate)
      ),
    [capex, selectedCycleId, startDate, cutoffDate]
  );

  const revenueTiramo = useMemo(
    () =>
      filteredSales
        .filter((s) => !s.isFree && !s.isConsignment && s.productOwner === 'Tiramo Farm')
        .reduce((sum, s) => sum + toIDR(s.total), 0),
    [filteredSales]
  );

  const parsedOverride =
    agreedOverrideInput.trim() !== '' && Number.isFinite(Number(agreedOverrideInput))
      ? toIDR(agreedOverrideInput)
      : null;

  const liveCalc = useMemo(
    () =>
      computeProfitSharing({
        revenueTiramo,
        opexList: filteredOpex,
        capexList: filteredCapex,
        cycleMonths: effectiveCycleMonths,
        investors,
        settings,
        agreedNetProfitOverride: parsedOverride,
        includeOpex,
        includeCapex,
        includeZakat,
      }),
    [
      revenueTiramo,
      filteredOpex,
      filteredCapex,
      effectiveCycleMonths,
      investors,
      settings,
      parsedOverride,
      includeOpex,
      includeCapex,
      includeZakat,
    ]
  );

  const totalAgreedCapital = useMemo(
    () => investors.filter((i) => i.active).reduce((s, i) => s + toIDR(i.agreedCapital), 0),
    [investors]
  );
  const totalActualCapital = useMemo(
    () => investors.filter((i) => i.active).reduce((s, i) => s + toIDR(i.actualCapital), 0),
    [investors]
  );

  const [distSortKey, setDistSortKey] = useState('');
  const [distSortDir, setDistSortDir] = useState<SortDirection>('desc');
  const [snapSortKey, setSnapSortKey] = useState('');
  const [snapSortDir, setSnapSortDir] = useState<SortDirection>('desc');
  const [capSortKey, setCapSortKey] = useState('');
  const [capSortDir, setCapSortDir] = useState<SortDirection>('desc');

  const distSortOptions = useMemo<SortOption<(typeof liveCalc.distributions)[number]>[]>(
    () => [
      { key: 'investorName', label: 'Nama Investor', getValue: (r) => r.investorName },
      { key: 'ownershipPct', label: 'Kepemilikan (%)', defaultDirection: 'desc', getValue: (r) => r.ownershipPct },
      { key: 'agreedCapital', label: 'Modal Disepakati', defaultDirection: 'desc', getValue: (r) => r.agreedCapital },
      { key: 'actualCapital', label: 'Modal Aktual', defaultDirection: 'desc', getValue: (r) => r.actualCapital },
      { key: 'opexAllocated', label: 'Alokasi OPEX', defaultDirection: 'desc', getValue: (r) => r.opexAllocated },
      { key: 'capexAllocated', label: 'Alokasi CAPEX', defaultDirection: 'desc', getValue: (r) => r.capexAllocated },
      { key: 'profitShare', label: 'Bagian Profit', defaultDirection: 'desc', getValue: (r) => r.profitShare },
      { key: 'monthlyProfitShare', label: 'Profit / Bulan', defaultDirection: 'desc', getValue: (r) => r.monthlyProfitShare },
      { key: 'roiPct', label: 'ROI (%)', defaultDirection: 'desc', getValue: (r) => r.roiPct },
    ],
    []
  );

  const sortedDistributions = useMemo(
    () =>
      sortRowsByOption(
        liveCalc.distributions,
        distSortOptions.find((o) => o.key === distSortKey),
        distSortDir
      ),
    [liveCalc.distributions, distSortOptions, distSortKey, distSortDir]
  );

  const snapSortOptions = useMemo<SortOption<ProfitSharingSnapshot>[]>(
    () => [
      { key: 'cycleName', label: 'Periode / Siklus', getValue: (r) => r.cycleName },
      { key: 'revenueTiramo', label: 'Omzet Tiramo', defaultDirection: 'desc', getValue: (r) => toIDR(r.revenueTiramo) },
      { key: 'totalCost', label: 'Total Biaya', defaultDirection: 'desc', getValue: (r) => toIDR(r.totalCost) },
      { key: 'zakatAmount', label: 'Zakat', defaultDirection: 'desc', getValue: (r) => toIDR(r.zakatAmount) },
      { key: 'profitAfterZakat', label: 'Laba Setelah Zakat', defaultDirection: 'desc', getValue: (r) => toIDR(r.profitAfterZakat) },
    ],
    []
  );

  const sortedSnapshots = useMemo(
    () =>
      sortRowsByOption(
        profitSharingSnapshots,
        snapSortOptions.find((o) => o.key === snapSortKey),
        snapSortDir
      ),
    [profitSharingSnapshots, snapSortOptions, snapSortKey, snapSortDir]
  );

  const capSortOptions = useMemo<SortOption<InvestorCapitalLog>[]>(
    () => [
      { key: 'date', label: 'Tanggal', defaultDirection: 'desc', getValue: (r) => r.date },
      { key: 'investorName', label: 'Investor', getValue: (r) => r.investorName },
      { key: 'changeType', label: 'Jenis Perubahan', getValue: (r) => r.changeType },
      { key: 'amount', label: 'Nominal', defaultDirection: 'desc', getValue: (r) => toIDR(r.amount) },
      { key: 'notes', label: 'Catatan', getValue: (r) => r.notes || '' },
    ],
    []
  );

  const sortedCapitalLogs = useMemo(
    () =>
      sortRowsByOption(
        investorCapital,
        capSortOptions.find((o) => o.key === capSortKey),
        capSortDir
      ),
    [investorCapital, capSortOptions, capSortKey, capSortDir]
  );

  const hasRawFinancialAccess =
    hasUserPermission(userAccount, 'sales', 'view') &&
    hasUserPermission(userAccount, 'opex', 'view');

  const openAddInvestor = () => {
    setInvForm(emptyInvestorForm());
    setInvModalOpen(true);
  };

  const openEditInvestor = (inv: InvestorRecord) => {
    setInvForm({
      id: inv.id,
      name: inv.name,
      email: inv.email || '',
      agreedCapital: String(inv.agreedCapital),
      actualCapital: String(inv.actualCapital),
      ownershipPct: String(inv.ownershipPct),
      baglogCount: String(inv.baglogCount),
      opexWeightPct: String(inv.opexWeightPct),
      capexWeightPct: String(inv.capexWeightPct),
      effectiveDate: inv.effectiveDate || new Date().toISOString().slice(0, 10),
      active: inv.active,
    });
    setInvModalOpen(true);
  };

  const handleSaveInvestor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    if (invForm.id ? !canEdit : !canCreate) return;
    if (!invForm.name.trim()) {
      pushToast('warning', 'Nama investor wajib diisi.');
      return;
    }
    setSaving(true);
    try {
      const agreed = toIDR(invForm.agreedCapital);
      const actual = toIDR(invForm.actualCapital);
      const payload = {
        name: invForm.name.trim(),
        email: invForm.email.trim().toLowerCase(),
        agreedCapital: agreed,
        actualCapital: actual,
        ownershipPct: Number(invForm.ownershipPct) || 0,
        baglogCount: Math.max(0, Math.round(Number(invForm.baglogCount) || 0)),
        opexWeightPct: Number(invForm.opexWeightPct) || 0,
        capexWeightPct: Number(invForm.capexWeightPct) || 0,
        effectiveDate: invForm.effectiveDate,
        active: invForm.active,
      };

      if (invForm.id) {
        await updateDoc(tenantDoc(userAccount, 'investors', invForm.id), {
          ...payload,
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Edit Investor',
          module: 'profitSharing',
          targetId: invForm.id,
          afterSummary: `${payload.name} · Modal Aktual ${formatIDR(actual)}`,
          description: `Memperbarui profil & bobot investor ${payload.name}.`,
        });
        pushToast('success', 'Data investor diperbarui.');
      } else {
        const ref = await addDoc(tenantCollection(userAccount, 'investors'), {
          ...payload,
          createdBy: userAccount.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Tambah Investor',
          module: 'profitSharing',
          targetId: ref.id,
          afterSummary: `${payload.name} · Modal ${formatIDR(agreed)}`,
          description: `Menambahkan investor baru: ${payload.name}.`,
        });
        pushToast('success', 'Investor baru berhasil ditambahkan.');
      }
      setInvModalOpen(false);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan data investor', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteInvestor = async () => {
    if (!deleteTarget || !userAccount || !canDelete) return;
    setSaving(true);
    try {
      await deleteDoc(tenantDoc(userAccount, 'investors', deleteTarget.id));
      await writeAuditLog({
        user: userAccount,
        actionType: 'Hapus Investor',
        module: 'profitSharing',
        targetId: deleteTarget.id,
        beforeSummary: `${deleteTarget.name} · ${formatIDR(deleteTarget.actualCapital)}`,
        description: `Menghapus investor ${deleteTarget.name}.`,
      });
      pushToast('success', 'Investor dihapus.');
      setDeleteTarget(null);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus investor', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const openEditCapLog = (log: InvestorCapitalLog) => {
    setEditingCap(log);
    setCapForm({
      investorId: log.investorId,
      date: log.date,
      changeType: log.changeType,
      amount: String(log.amount),
      notes: log.notes || '',
    });
    setCapModalOpen(true);
  };

  const handleSaveCapitalLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    if (editingCap ? !canEdit : !canCreate) return;
    const inv = investors.find((i) => i.id === capForm.investorId);
    if (!inv) {
      pushToast('warning', 'Pilih investor terlebih dahulu.');
      return;
    }
    const amt = toIDR(capForm.amount);
    if (amt <= 0) {
      pushToast('warning', 'Nominal perubahan modal harus lebih besar dari 0.');
      return;
    }
    setSaving(true);
    try {
      if (editingCap) {
        await updateDoc(tenantDoc(userAccount, 'investorCapital', editingCap.id), {
          investorId: inv.id,
          investorName: inv.name,
          date: capForm.date,
          changeType: capForm.changeType,
          amount: amt,
          notes: capForm.notes.trim(),
        });
        if (canEdit) {
          const oldSigned = editingCap.changeType === 'Penarikan Modal' ? -toIDR(editingCap.amount) : toIDR(editingCap.amount);
          const newSigned = capForm.changeType === 'Penarikan Modal' ? -amt : amt;
          const diff = newSigned - oldSigned;
          if (diff !== 0) {
            await updateDoc(tenantDoc(userAccount, 'investors', inv.id), {
              actualCapital: Math.max(0, toIDR(inv.actualCapital) + diff),
              updatedAt: serverTimestamp(),
            });
          }
        }
        await writeAuditLog({
          user: userAccount,
          actionType: 'Edit Log Perubahan Modal',
          module: 'profitSharing',
          targetId: editingCap.id,
          afterSummary: `${inv.name} · ${capForm.changeType} · ${formatIDR(amt)}`,
          description: `Memperbarui log modal ${inv.name} menjadi ${formatIDR(amt)}.`,
        });
        pushToast('success', 'Log perubahan modal diperbarui.');
      } else {
        const logRef = await addDoc(tenantCollection(userAccount, 'investorCapital'), {
          investorId: inv.id,
          investorName: inv.name,
          date: capForm.date,
          changeType: capForm.changeType,
          amount: amt,
          notes: capForm.notes.trim(),
          createdBy: userAccount.uid,
          createdAt: serverTimestamp(),
        });

        if (canEdit) {
          const delta = capForm.changeType === 'Penarikan Modal' ? -amt : amt;
          await updateDoc(tenantDoc(userAccount, 'investors', inv.id), {
            actualCapital: Math.max(0, toIDR(inv.actualCapital) + delta),
            updatedAt: serverTimestamp(),
          });
        }

        await writeAuditLog({
          user: userAccount,
          actionType: 'Log Perubahan Modal',
          module: 'profitSharing',
          targetId: logRef.id,
          afterSummary: `${inv.name} · ${capForm.changeType} · ${formatIDR(amt)}`,
          description: `Mencatat ${capForm.changeType} untuk investor ${inv.name} sebesar ${formatIDR(amt)}.`,
        });
        pushToast('success', 'Log perubahan modal investor tersimpan.');
      }
      setCapModalOpen(false);
      setEditingCap(null);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan log perubahan modal', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCapLog = async () => {
    if (!deleteCapTarget || !userAccount || !canDelete) return;
    setSaving(true);
    try {
      await deleteDoc(tenantDoc(userAccount, 'investorCapital', deleteCapTarget.id));
      await writeAuditLog({
        user: userAccount,
        actionType: 'Hapus Log Perubahan Modal',
        module: 'profitSharing',
        targetId: deleteCapTarget.id,
        description: `Menghapus log perubahan modal ${deleteCapTarget.investorName} (${deleteCapTarget.date}).`,
      });
      setDeleteCapTarget(null);
      pushToast('success', 'Log perubahan modal dihapus.');
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus log perubahan modal', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleFinalizeSnapshot = async () => {
    if (!userAccount || !canApprove) return;
    if (isInvalidDateRange) {
      pushToast('warning', 'Tanggal Cutoff harus lebih besar atau sama dengan Tanggal Start.');
      return;
    }
    setSaving(true);
    try {
      const cycleName = activeCycle?.label || `Semua Siklus (${makeDocNumber('PRD')})`;
      await finalizeProfitSharingSnapshot(
        {
          cycleId: selectedCycleId || 'ALL',
          cycleName,
          ...(startDate ? { startDate } : {}),
          ...(cutoffDate ? { cutoffDate } : {}),
          cycleMonths: effectiveCycleMonths,
          includeOpex,
          includeCapex,
          includeZakat,
          investorSharePct: sharePercentages.investorSharePct,
          managementSharePct: sharePercentages.managementSharePct,
          anjarSharePct: sharePercentages.investorSharePct,
          mulkanSharePct: sharePercentages.managementSharePct,
          finalizedBy: userAccount.uid,
          revenueTiramo: liveCalc.revenueTiramo,
          opexCycle: liveCalc.opexCycle,
          capexCycle: liveCalc.capexCycle,
          totalCost: liveCalc.totalCost,
          netProfit: liveCalc.netProfit,
          ...(parsedOverride !== null ? { agreedNetProfit: parsedOverride } : {}),
          zakatRate: settings.zakatRate,
          zakatAmount: liveCalc.zakatAmount,
          profitAfterZakat: liveCalc.profitAfterZakat,
          investorShare: liveCalc.investorShare,
          managementShare: liveCalc.managementShare,
          anjarShare: liveCalc.anjarShare,
          mulkanShare: liveCalc.mulkanShare,
          investorDistributions: liveCalc.distributions,
          notes: snapshotNotes.trim(),
        },
        userAccount
      );
      pushToast('success', 'Pengesahan periode Profit Sharing berhasil disimpan sebagai snapshot permanen.');
      setConfirmFinalizeOpen(false);
      setSnapshotNotes('');
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal mengesahkan periode', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const recalcEditSnapshotForm = (draft: EditSnapshotFormState): EditSnapshotFormState => {
    const months = Math.max(1, Number(draft.cycleMonths) || 1);
    const opexCycle = draft.includeOpex ? toIDR(draft.rawOpexCycle) : 0;
    const capexCycle = draft.includeCapex ? toIDR(draft.rawCapexCycle) : 0;
    const totalCost = opexCycle + capexCycle;
    const netProfit = toIDR(draft.revenueTiramo) - totalCost;
    const hasAgreed =
      draft.agreedNetProfit.trim() !== '' && Number.isFinite(Number(draft.agreedNetProfit));
    const effectiveNetProfit = hasAgreed ? toIDR(draft.agreedNetProfit) : netProfit;
    const zakatAmount =
      draft.includeZakat && effectiveNetProfit > 0
        ? Math.round(effectiveNetProfit * (draft.zakatRate / 100))
        : 0;
    const profitAfterZakat = effectiveNetProfit - zakatAmount;
    const investorShare =
      profitAfterZakat > 0 ? Math.round(profitAfterZakat * (draft.investorSharePct / 100)) : 0;
    const managementShare =
      profitAfterZakat > 0 ? Math.round(profitAfterZakat * (draft.managementSharePct / 100)) : 0;
    const investorPool = profitAfterZakat - investorShare - managementShare;

    const existingDists = draft.investorDistributions;
    const totalPct = existingDists.reduce((sum, d) => sum + (Number(d.ownershipPct) || 0), 0);
    let distributedPool = 0;

    const nextDists = existingDists.map((d, idx) => {
      const shareRatio =
        totalPct > 0
          ? (Number(d.ownershipPct) || 0) / totalPct
          : existingDists.length > 0
          ? 1 / existingDists.length
          : 0;
      const profitShare =
        idx === existingDists.length - 1
          ? investorPool - distributedPool
          : Math.round(investorPool * shareRatio);
      distributedPool += profitShare;
      const monthlyProfitShare = Math.round(profitShare / months);
      const actualCap = toIDR(d.actualCapital);
      const roiPct = actualCap > 0 ? (profitShare / actualCap) * 100 : 0;
      return {
        ...d,
        opexAllocated: draft.includeOpex ? toIDR(d.opexAllocated) : 0,
        capexAllocated: draft.includeCapex ? toIDR(d.capexAllocated) : 0,
        profitShare,
        monthlyProfitShare,
        roiPct,
      };
    });

    return {
      ...draft,
      opexCycle,
      capexCycle,
      totalCost,
      netProfit,
      zakatAmount,
      profitAfterZakat,
      investorShare,
      managementShare,
      investorDistributions: nextDists,
    };
  };

  const openEditSnapshot = (snap: ProfitSharingSnapshot) => {
    const matchedCycle = cycles.find((c) => c.code === snap.cycleId);
    const bounds = getCycleDateBounds(matchedCycle);
    const snapStartDate = snap.startDate || bounds.startDate;
    const snapCutoffDate = snap.cutoffDate || bounds.cutoffDate;
    const months = Number(snap.cycleMonths || matchedCycle?.numericValue || 3);
    const incOpex = snap.includeOpex !== false;
    const incCapex = snap.includeCapex !== false;
    const incZakat = snap.includeZakat !== false;

    const cycleOpex = opex.filter(
      (o) =>
        (snap.cycleId === 'ALL' || !snap.cycleId || o.cycleId === snap.cycleId) &&
        isDateWithinRange(o.date, snapStartDate, snapCutoffDate)
    );
    const cycleCapex = capex.filter(
      (c) =>
        (snap.cycleId === 'ALL' || !snap.cycleId || c.cycleId === snap.cycleId) &&
        isDateWithinRange(c.date, snapStartDate, snapCutoffDate)
    );
    const fallbackRawOpex = cycleOpex.reduce((s, o) => s + toIDR(o.total), 0);
    const fallbackRawCapex = toIDR(
      cycleCapex.reduce((s, c) => s + toIDR(c.monthlyDepreciation), 0) * Math.max(1, months)
    );

    const rawOpexCycle = toIDR(snap.opexCycle) > 0 ? toIDR(snap.opexCycle) : fallbackRawOpex;
    const rawCapexCycle = toIDR(snap.capexCycle) > 0 ? toIDR(snap.capexCycle) : fallbackRawCapex;

    setEditingSnapshot(snap);
    setEditSnapForm({
      cycleId: snap.cycleId || 'ALL',
      cycleName: snap.cycleName,
      startDate: snapStartDate,
      cutoffDate: snapCutoffDate,
      cycleMonths: String(months),
      includeOpex: incOpex,
      includeCapex: incCapex,
      includeZakat: incZakat,
      agreedNetProfit:
        snap.agreedNetProfit !== undefined && snap.agreedNetProfit !== null
          ? String(snap.agreedNetProfit)
          : '',
      revenueTiramo: toIDR(snap.revenueTiramo),
      rawOpexCycle,
      rawCapexCycle,
      opexCycle: toIDR(snap.opexCycle),
      capexCycle: toIDR(snap.capexCycle),
      zakatRate: Number(snap.zakatRate ?? settings.zakatRate) || 0,
      investorSharePct: Number(snap.investorSharePct ?? snap.anjarSharePct ?? sharePercentages.investorSharePct) || 0,
      managementSharePct: Number(snap.managementSharePct ?? snap.mulkanSharePct ?? sharePercentages.managementSharePct) || 0,
      totalCost: toIDR(snap.totalCost),
      netProfit: toIDR(snap.netProfit),
      zakatAmount: toIDR(snap.zakatAmount),
      profitAfterZakat: toIDR(snap.profitAfterZakat),
      investorShare: toIDR(snap.investorShare ?? snap.anjarShare),
      managementShare: toIDR(snap.managementShare ?? snap.mulkanShare),
      investorDistributions: (snap.investorDistributions || []).map((d) => ({ ...d })),
      notes: snap.notes || '',
    });
  };

  const handleRecalculateSnapshotFromCycle = () => {
    if (!editSnapForm) return;
    const cId = editSnapForm.cycleId === 'ALL' ? '' : editSnapForm.cycleId;
    const sDate = editSnapForm.startDate;
    const cDate = editSnapForm.cutoffDate;
    if (sDate && cDate && cDate < sDate) {
      pushToast('warning', 'Tanggal Cutoff harus lebih besar atau sama dengan Tanggal Start.');
      return;
    }

    const cycleSales = sales.filter(
      (s) => (!cId || s.cycleId === cId) && isDateWithinRange(s.date, sDate, cDate)
    );
    const cycleOpex = opex.filter(
      (o) => (!cId || o.cycleId === cId) && isDateWithinRange(o.date, sDate, cDate)
    );
    const cycleCapex = capex.filter(
      (c) => (!cId || c.cycleId === cId) && isDateWithinRange(c.date, sDate, cDate)
    );
    const revTiramo = cycleSales
      .filter((s) => !s.isFree && !s.isConsignment && s.productOwner === 'Tiramo Farm')
      .reduce((sum, s) => sum + toIDR(s.total), 0);

    const months = Math.max(1, Number(editSnapForm.cycleMonths) || 3);
    const hasOverride =
      editSnapForm.agreedNetProfit.trim() !== '' &&
      Number.isFinite(Number(editSnapForm.agreedNetProfit));
    const overrideVal = hasOverride ? toIDR(editSnapForm.agreedNetProfit) : null;

    const calc = computeProfitSharing({
      revenueTiramo: revTiramo,
      opexList: cycleOpex,
      capexList: cycleCapex,
      cycleMonths: months,
      investors,
      settings: {
        ...settings,
        zakatRate: editSnapForm.zakatRate,
        investorSharePct: editSnapForm.investorSharePct,
        managementSharePct: editSnapForm.managementSharePct,
        anjarSharePct: editSnapForm.investorSharePct,
        mulkanSharePct: editSnapForm.managementSharePct,
      },
      agreedNetProfitOverride: overrideVal,
      includeOpex: editSnapForm.includeOpex,
      includeCapex: editSnapForm.includeCapex,
      includeZakat: editSnapForm.includeZakat,
    });

    setEditSnapForm({
      ...editSnapForm,
      revenueTiramo: calc.revenueTiramo,
      rawOpexCycle: calc.rawOpexCycle,
      rawCapexCycle: calc.rawCapexCycle,
      opexCycle: calc.opexCycle,
      capexCycle: calc.capexCycle,
      totalCost: calc.totalCost,
      netProfit: calc.netProfit,
      zakatAmount: calc.zakatAmount,
      profitAfterZakat: calc.profitAfterZakat,
      investorShare: calc.investorShare,
      managementShare: calc.managementShare,
      investorDistributions: calc.distributions,
    });
    pushToast('info', 'Angka snapshot dihitung ulang otomatis dari data siklus & tanggal terbaru.');
  };

  const handleSaveEditedSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount || !editingSnapshot || !editSnapForm || (!canEdit && !canApprove)) return;
    if (
      editSnapForm.startDate &&
      editSnapForm.cutoffDate &&
      editSnapForm.cutoffDate < editSnapForm.startDate
    ) {
      pushToast('warning', 'Tanggal Cutoff harus lebih besar atau sama dengan Tanggal Start.');
      return;
    }
    if (!editSnapForm.cycleName.trim()) {
      pushToast('warning', 'Nama periode / siklus tidak boleh kosong.');
      return;
    }

    setSaving(true);
    try {
      const hasAgreed =
        editSnapForm.agreedNetProfit.trim() !== '' &&
        Number.isFinite(Number(editSnapForm.agreedNetProfit));
      const months = Math.max(1, Number(editSnapForm.cycleMonths) || 1);

      await updateProfitSharingSnapshot(
        editingSnapshot.id,
        {
          cycleId: editSnapForm.cycleId || 'ALL',
          cycleName: editSnapForm.cycleName.trim(),
          startDate: editSnapForm.startDate || undefined,
          cutoffDate: editSnapForm.cutoffDate || undefined,
          cycleMonths: months,
          includeOpex: editSnapForm.includeOpex,
          includeCapex: editSnapForm.includeCapex,
          includeZakat: editSnapForm.includeZakat,
          investorSharePct: editSnapForm.investorSharePct,
          managementSharePct: editSnapForm.managementSharePct,
          anjarSharePct: editSnapForm.investorSharePct,
          mulkanSharePct: editSnapForm.managementSharePct,
          revenueTiramo: editSnapForm.revenueTiramo,
          opexCycle: editSnapForm.opexCycle,
          capexCycle: editSnapForm.capexCycle,
          totalCost: editSnapForm.totalCost,
          netProfit: editSnapForm.netProfit,
          agreedNetProfit: hasAgreed ? toIDR(editSnapForm.agreedNetProfit) : null,
          zakatRate: editSnapForm.zakatRate,
          zakatAmount: editSnapForm.zakatAmount,
          profitAfterZakat: editSnapForm.profitAfterZakat,
          investorShare: editSnapForm.investorShare,
          managementShare: editSnapForm.managementShare,
          anjarShare: editSnapForm.investorShare,
          mulkanShare: editSnapForm.managementShare,
          investorDistributions: editSnapForm.investorDistributions,
          notes: editSnapForm.notes.trim(),
        },
        editingSnapshot,
        userAccount
      );
      pushToast('success', 'Snapshot pengesahan Profit Sharing berhasil diperbarui.');
      setEditingSnapshot(null);
      setEditSnapForm(null);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal memperbarui snapshot', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const marginPct =
    liveCalc.revenueTiramo > 0 ? (liveCalc.effectiveNetProfit / liveCalc.revenueTiramo) * 100 : 0;

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Keuangan" compact />
      {/* KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total Investor Aktif"
          value={`${investors.filter((i) => i.active).length}`}
          subtext={`Modal Disepakati: ${formatIDR(totalAgreedCapital)}`}
        />
        <StatCard
          label="Total Modal Aktual Masuk"
          value={formatIDR(totalActualCapital)}
          subtext={
            totalAgreedCapital > 0
              ? `Realisasi ${formatNumber((totalActualCapital / totalAgreedCapital) * 100, 1)}%`
              : undefined
          }
          tone="positive"
        />
        <StatCard
          label="Laba Bersih (Kalkulasi Live)"
          value={hasRawFinancialAccess ? formatIDR(liveCalc.effectiveNetProfit) : 'Lihat Snapshot'}
          subtext={
            hasRawFinancialAccess
              ? `Margin ${formatNumber(marginPct, 1)}% · Zakat ${settings.zakatRate}%`
              : 'Menggunakan snapshot disahkan'
          }
          tone={liveCalc.effectiveNetProfit >= 0 ? 'positive' : 'warning'}
        />
        <StatCard
          label="Laba Setelah Zakat (Pool)"
          value={
            hasRawFinancialAccess
              ? formatIDR(liveCalc.profitAfterZakat)
              : profitSharingSnapshots[0]
              ? formatIDR(profitSharingSnapshots[0].profitAfterZakat)
              : formatIDR(0)
          }
          subtext={`Snapshot Disahkan: ${profitSharingSnapshots.length} periode`}
          tone="gold"
        />
      </div>

      {/* Live Profit Sharing Workbench (Finance / Admin / Super Admin) */}
      {hasRawFinancialAccess && (
        <div className="ios-glass-card rounded-2xl p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-bold">Kalkulasi Profit Sharing Siklus (Live)</h2>
              <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
                Dihitung otomatis sesuai siklus, periode Start–Cutoff, dan ceklis komponen Cut Off (OPEX, CAPEX, Zakat).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="min-w-[170px]">
                <SearchableSelect
                  ariaLabel="Pilih siklus profit sharing"
                  value={selectedCycleId}
                  onChange={(val) => handleCycleChange(val)}
                  searchPlaceholder="Cari siklus..."
                  options={[
                    { value: '', label: 'Semua Siklus' },
                    ...cycles.map((c) => ({ value: c.code, label: c.label })),
                  ]}
                  className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-[#4A6357] dark:text-[#98B4A6]">Durasi (Bln):</span>
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={cycleMonths}
                  onChange={(e) => setCycleMonths(e.target.value)}
                  className="w-16 px-2 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
                />
              </div>
              {canExport && (
                <>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    transition={IOS_SPRING_SNAPPY}
                    onClick={() =>
                      exportRowsToExcel({
                        fileName: `Profit_Sharing_${selectedCycleId || 'Semua'}.xlsx`,
                        sheetName: 'Profit Sharing',
                        columns: [
                          { key: 'investorName', header: 'Nama Investor', width: 24 },
                          { key: 'ownershipPct', header: 'Kepemilikan (%)', width: 14, isNumber: true },
                          { key: 'agreedCapital', header: 'Modal Disepakati', width: 18, isCurrency: true },
                          { key: 'actualCapital', header: 'Modal Aktual', width: 18, isCurrency: true },
                          { key: 'opexAllocated', header: 'Beban OPEX', width: 18, isCurrency: true },
                          { key: 'capexAllocated', header: 'Beban CAPEX', width: 18, isCurrency: true },
                          { key: 'profitShare', header: 'Pembagian Profit', width: 18, isCurrency: true },
                          { key: 'monthlyProfitShare', header: 'Profit / Bulan', width: 16, isCurrency: true },
                          { key: 'roiPct', header: 'ROI (%)', width: 12, isNumber: true },
                        ],
                        rows: liveCalc.distributions as unknown as Record<string, unknown>[],
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Excel
                  </motion.button>
                  {userAccount && (
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      transition={IOS_SPRING_SNAPPY}
                      onClick={() =>
                        exportTableToPdf({
                          title: 'Laporan Profit Sharing Pemodal',
                          periodLabel: `${activeCycle?.label || 'Semua Siklus'}${
                            startDate || cutoffDate ? ` (${startDate || '...'} s/d ${cutoffDate || '...'})` : ''
                          } · OPEX:${includeOpex ? 'Ya' : 'Tidak'} CAPEX:${includeCapex ? 'Ya' : 'Tidak'} Zakat:${includeZakat ? 'Ya' : 'Tidak'}`,
                          settings,
                          user: userAccount,
                          headers: [
                            'Investor',
                            'Porsi %',
                            'Modal Aktual',
                            'OPEX',
                            'CAPEX',
                            'Profit Siklus',
                            'Profit/Bln',
                            'ROI %',
                          ],
                          rows: liveCalc.distributions.map((d) => [
                            d.investorName,
                            `${formatNumber(d.ownershipPct, 2)}%`,
                            formatIDR(d.actualCapital),
                            formatIDR(d.opexAllocated),
                            formatIDR(d.capexAllocated),
                            formatIDR(d.profitShare),
                            formatIDR(d.monthlyProfitShare),
                            `${formatNumber(d.roiPct, 2)}%`,
                          ]),
                          totalsLine: `Omzet Tiramo: ${formatIDR(liveCalc.revenueTiramo)} · Laba Setelah Zakat: ${formatIDR(liveCalc.profitAfterZakat)}`,
                          fileName: 'Laporan_Profit_Sharing.pdf',
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
                    >
                      <Download className="w-3.5 h-3.5" />
                      PDF
                    </motion.button>
                  )}
                </>
              )}
              {canApprove && (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  transition={IOS_SPRING_SNAPPY}
                  onClick={() => setConfirmFinalizeOpen(true)}
                  disabled={isInvalidDateRange}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Sahkan Periode
                </motion.button>
              )}
            </div>
          </div>

          {/* Start & Cutoff Period + OPEX / CAPEX / Zakat Cut Off Checklist */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-5 rounded-2xl p-3.5 bg-[#F6F8F6]/90 dark:bg-[#122A21]/85 border border-[#DCE5DE]/80 dark:border-[#1E3D31]/80 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0C3B2E] dark:text-[#84B38B]">
                  <CalendarRange className="w-3.5 h-3.5" />
                  Periode Start &amp; Cutoff Siklus
                </span>
                <div className="flex items-center gap-2">
                  {cycleDaysCount > 0 && !isInvalidDateRange && (
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#0C3B2E]/10 dark:bg-[#6D9773]/20 text-[#0C3B2E] dark:text-[#9FD0A6] tabular-nums">
                      {cycleDaysCount} Hari
                    </span>
                  )}
                  {differsFromCycleDefaults && (
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.95 }}
                      transition={IOS_SPRING_SNAPPY}
                      onClick={resetToCycleDefaults}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#BB8A52] hover:underline"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset Siklus
                    </motion.button>
                  )}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[#4A6357] dark:text-[#98B4A6] mb-1">
                    Tanggal Start
                  </label>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#4A6357] dark:text-[#98B4A6] mb-1">
                    Tanggal Cutoff
                  </label>
                  <input
                    type="date"
                    value={cutoffDate}
                    onChange={(e) => setCutoffDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31]"
                  />
                </div>
              </div>
              {isInvalidDateRange && (
                <p className="text-[11px] font-medium text-red-600 dark:text-red-400">
                  Tanggal Cutoff tidak boleh lebih awal dari Tanggal Start.
                </p>
              )}
            </div>

            <div className="lg:col-span-7 rounded-2xl p-3.5 bg-[#F6F8F6]/90 dark:bg-[#122A21]/85 border border-[#DCE5DE]/80 dark:border-[#1E3D31]/80 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0C3B2E] dark:text-[#84B38B]">
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Ceklis Komponen Cut Off / Profit Sharing
                </span>
                <span className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                  Otomatis tersinkronisasi ke simulasi &amp; pengesahan
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div
                  className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border transition-colors ${
                    includeOpex
                      ? 'bg-white dark:bg-[#0D1F18] border-[#0C3B2E]/25 dark:border-[#6D9773]/30'
                      : 'bg-white/50 dark:bg-[#0D1F18]/45 border-[#DCE5DE]/60 dark:border-[#1E3D31]/60 opacity-75'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">Hitung OPEX</p>
                    <p className="text-[10px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums truncate">
                      {includeOpex
                        ? formatIDR(liveCalc.opexCycle)
                        : `Dikecualikan (${formatIDR(liveCalc.rawOpexCycle)})`}
                    </p>
                  </div>
                  <SpringSwitch
                    checked={includeOpex}
                    onChange={setIncludeOpex}
                    ariaLabel="Ikutsertakan OPEX dalam cut off"
                  />
                </div>

                <div
                  className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border transition-colors ${
                    includeCapex
                      ? 'bg-white dark:bg-[#0D1F18] border-[#0C3B2E]/25 dark:border-[#6D9773]/30'
                      : 'bg-white/50 dark:bg-[#0D1F18]/45 border-[#DCE5DE]/60 dark:border-[#1E3D31]/60 opacity-75'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">Hitung CAPEX</p>
                    <p className="text-[10px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums truncate">
                      {includeCapex
                        ? formatIDR(liveCalc.capexCycle)
                        : `Dikecualikan (${formatIDR(liveCalc.rawCapexCycle)})`}
                    </p>
                  </div>
                  <SpringSwitch
                    checked={includeCapex}
                    onChange={setIncludeCapex}
                    ariaLabel="Ikutsertakan penyusutan CAPEX dalam cut off"
                  />
                </div>

                <div
                  className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border transition-colors ${
                    includeZakat
                      ? 'bg-white dark:bg-[#0D1F18] border-[#0C3B2E]/25 dark:border-[#6D9773]/30'
                      : 'bg-white/50 dark:bg-[#0D1F18]/45 border-[#DCE5DE]/60 dark:border-[#1E3D31]/60 opacity-75'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">
                      Hitung Zakat ({settings.zakatRate}%)
                    </p>
                    <p className="text-[10px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums truncate">
                      {includeZakat ? formatIDR(liveCalc.zakatAmount) : 'Rp 0 (Dikecualikan)'}
                    </p>
                  </div>
                  <SpringSwitch
                    checked={includeZakat}
                    onChange={setIncludeZakat}
                    ariaLabel="Ikutsertakan Zakat dalam cut off"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Calculation Breakdown Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21]">
              <p className="text-[#4A6357] dark:text-[#98B4A6]">Omzet Tiramo</p>
              <p className="font-bold tabular-nums mt-1">{formatIDR(liveCalc.revenueTiramo)}</p>
            </div>
            <div
              className={`p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] transition-opacity ${
                !includeOpex ? 'opacity-55' : ''
              }`}
            >
              <p className="text-[#4A6357] dark:text-[#98B4A6]">
                OPEX Siklus {!includeOpex && '(Off)'}
              </p>
              <p className="font-bold tabular-nums mt-1">{formatIDR(liveCalc.opexCycle)}</p>
            </div>
            <div
              className={`p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] transition-opacity ${
                !includeCapex ? 'opacity-55' : ''
              }`}
            >
              <p className="text-[#4A6357] dark:text-[#98B4A6]">
                Penyusutan CAPEX {!includeCapex && '(Off)'}
              </p>
              <p className="font-bold tabular-nums mt-1">{formatIDR(liveCalc.capexCycle)}</p>
            </div>
            <div className="p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21]">
              <p className="text-[#4A6357] dark:text-[#98B4A6]">Total Biaya</p>
              <p className="font-bold tabular-nums mt-1">{formatIDR(liveCalc.totalCost)}</p>
            </div>
            <div
              className={`p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] transition-opacity ${
                !includeZakat ? 'opacity-55' : ''
              }`}
            >
              <p className="text-[#4A6357] dark:text-[#98B4A6]">
                Zakat ({settings.zakatRate}%) {!includeZakat && '(Off)'}
              </p>
              <p className="font-bold tabular-nums mt-1">{formatIDR(liveCalc.zakatAmount)}</p>
            </div>
            <div className="p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21]">
              <p className="text-[#4A6357] dark:text-[#98B4A6]">Porsi Investor ({sharePercentages.investorSharePct}%)</p>
              <p className="font-bold tabular-nums mt-1">{formatIDR(liveCalc.investorShare ?? liveCalc.anjarShare)}</p>
            </div>
            <div className="p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21]">
              <p className="text-[#4A6357] dark:text-[#98B4A6]">Porsi Management ({sharePercentages.managementSharePct}%)</p>
              <p className="font-bold tabular-nums mt-1">{formatIDR(liveCalc.managementShare ?? liveCalc.mulkanShare)}</p>
            </div>
            <div className="p-3 rounded-xl bg-[#EDF2EE] dark:bg-[#18382B]">
              <p className="text-[#0C3B2E] dark:text-[#84B38B] font-medium">Pool Pemodal</p>
              <p className="font-bold tabular-nums mt-1 text-[#0C3B2E] dark:text-[#ECF3EE]">
                {formatIDR(liveCalc.investorPool)}
              </p>
            </div>
          </div>

          {canApprove && (
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <label className="text-xs font-medium text-[#4A6357] dark:text-[#98B4A6]">
                Override Laba Bersih Disepakati (Opsional, kosongkan untuk otomatis):
              </label>
              <input
                type="number"
                value={agreedOverrideInput}
                onChange={(e) => setAgreedOverrideInput(e.target.value)}
                placeholder={String(liveCalc.netProfit)}
                className="w-52 px-3 py-1.5 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
          )}

          {/* Distribution Table */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-[#4A6357] dark:text-[#98B4A6]">
              Distribusi Profit &amp; Beban per Investor
            </h3>
            <TableSortBar
              sortOptions={distSortOptions}
              sortKey={distSortKey}
              sortDirection={distSortDir}
              onChangeSort={(k, d) => {
                setDistSortKey(k);
                setDistSortDir(d);
              }}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
                <tr>
                  <th className="px-3 py-2.5 text-left">Investor</th>
                  <th className="px-3 py-2.5 text-right">Kepemilikan</th>
                  <th className="px-3 py-2.5 text-right">Modal Disepakati</th>
                  <th className="px-3 py-2.5 text-right">Modal Aktual</th>
                  <th className="px-3 py-2.5 text-right">Alokasi OPEX</th>
                  <th className="px-3 py-2.5 text-right">Alokasi CAPEX</th>
                  <th className="px-3 py-2.5 text-right">Bagian Profit</th>
                  <th className="px-3 py-2.5 text-right">Profit / Bulan</th>
                  <th className="px-3 py-2.5 text-right">ROI (%)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
                {sortedDistributions.map((d) => (
                  <tr key={d.investorId}>
                    <td className="px-3 py-2.5 font-semibold">{d.investorName}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(d.ownershipPct, 2)}%</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatIDR(d.agreedCapital)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatIDR(d.actualCapital)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatIDR(d.opexAllocated)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatIDR(d.capexAllocated)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-bold text-[#0C3B2E] dark:text-[#84B38B]">
                      {formatIDR(d.profitShare)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{formatIDR(d.monthlyProfitShare)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums font-semibold">
                      {formatNumber(d.roiPct, 2)}%
                    </td>
                  </tr>
                ))}
                {sortedDistributions.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-3 py-6 text-center text-[#4A6357] dark:text-[#98B4A6]">
                      Belum ada investor aktif terdaftar.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Master Investor Management */}
      <DataTable
        data={investors}
        searchPlaceholder="Cari nama atau email investor..."
        searchFilter={(r, q) =>
          [r.name, r.email].filter(Boolean).some((v) => String(v).toLowerCase().includes(q))
        }
        sortOptions={[
          { key: 'name', label: 'Nama Investor', getValue: (r) => r.name },
          { key: 'email', label: 'Email Google', getValue: (r) => r.email || '' },
          { key: 'agreed', label: 'Modal Disepakati', defaultDirection: 'desc', getValue: (r) => toIDR(r.agreedCapital) },
          { key: 'actual', label: 'Modal Aktual Masuk', defaultDirection: 'desc', getValue: (r) => toIDR(r.actualCapital) },
          { key: 'baglog', label: 'Jumlah Baglog', defaultDirection: 'desc', getValue: (r) => Number(r.baglogCount) || 0 },
          { key: 'ownershipPct', label: 'Persentase Kepemilikan (%)', defaultDirection: 'desc', getValue: (r) => Number(r.ownershipPct) || 0 },
          { key: 'weights', label: 'Bobot OPEX (%)', defaultDirection: 'desc', getValue: (r) => Number(r.opexWeightPct) || 0 },
          { key: 'capexWeightPct', label: 'Bobot CAPEX (%)', defaultDirection: 'desc', getValue: (r) => Number(r.capexWeightPct) || 0 },
          { key: 'effectiveDate', label: 'Tanggal Efektif', defaultDirection: 'desc', getValue: (r) => r.effectiveDate || '' },
          { key: 'status', label: 'Status Aktif', defaultDirection: 'desc', getValue: (r) => Boolean(r.active) },
        ]}
        headerExtra={
          <div className="flex flex-wrap items-center gap-2">
            {canCreate && (
              <button
                type="button"
                onClick={() => {
                  setEditingCap(null);
                  setCapForm({
                    investorId: investors[0]?.id || '',
                    date: new Date().toISOString().slice(0, 10),
                    changeType: 'Tambah Modal',
                    amount: '',
                    notes: '',
                  });
                  setCapModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                Catat Perubahan Modal
              </button>
            )}
            {canCreate && (
              <button
                type="button"
                onClick={openAddInvestor}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold"
              >
                <Users className="w-3.5 h-3.5" />
                Tambah Investor
              </button>
            )}
          </div>
        }
        columns={[
          { key: 'name', header: 'Investor', sortValue: (r) => r.name, render: (r) => <span className="font-semibold text-xs">{r.name}</span> },
          { key: 'email', header: 'Email', sortValue: (r) => r.email || '', render: (r) => <span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">{r.email || '-'}</span> },
          { key: 'agreed', header: 'Modal Disepakati', align: 'right', sortValue: (r) => toIDR(r.agreedCapital), defaultSortDirection: 'desc', render: (r) => <span className="text-xs">{formatIDR(r.agreedCapital)}</span> },
          { key: 'actual', header: 'Modal Aktual', align: 'right', sortValue: (r) => toIDR(r.actualCapital), defaultSortDirection: 'desc', render: (r) => <span className="text-xs font-semibold">{formatIDR(r.actualCapital)}</span> },
          { key: 'baglog', header: 'Baglog', align: 'right', sortValue: (r) => Number(r.baglogCount) || 0, defaultSortDirection: 'desc', render: (r) => <span className="text-xs">{formatNumber(r.baglogCount, 0)}</span> },
          { key: 'weights', header: 'Bobot OPEX / CAPEX', align: 'right', sortValue: (r) => Number(r.opexWeightPct) || 0, defaultSortDirection: 'desc', render: (r) => <span className="text-xs">{r.opexWeightPct}% / {r.capexWeightPct}%</span> },
          {
            key: 'status',
            header: 'Status',
            sortValue: (r) => Boolean(r.active),
            defaultSortDirection: 'desc',
            render: (r) => (
              <span className={`text-xs font-medium ${r.active ? 'text-[#0C3B2E] dark:text-[#84B38B]' : 'text-[#BB8A52]'}`}>
                {r.active ? 'Aktif' : 'Nonaktif'}
              </span>
            ),
          },
          ...(canEdit || canDelete
            ? [
                {
                  key: 'actions',
                  header: 'Aksi',
                  align: 'right' as const,
                  render: (r: InvestorRecord) => (
                    <div className="flex items-center justify-end gap-1">
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openEditInvestor(r)}
                          className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                          aria-label="Edit investor"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(r)}
                          className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                          aria-label="Hapus investor"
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

      {/* Finalized Historical Snapshots */}
      <div className="ios-glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold">Riwayat Pengesahan Profit Sharing (Snapshot Permanen)</h3>
            <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
              Dilengkapi riwayat periode Start–Cutoff, ceklis Cut Off, serta fitur edit &amp; hitung ulang teraudit.
            </p>
          </div>
          {profitSharingSnapshots.length > 0 && (
            <TableSortBar
              sortOptions={snapSortOptions}
              sortKey={snapSortKey}
              sortDirection={snapSortDir}
              onChangeSort={(k, d) => {
                setSnapSortKey(k);
                setSnapSortDir(d);
              }}
            />
          )}
        </div>
        {sortedSnapshots.length === 0 ? (
          <p className="text-xs text-[#4A6357] dark:text-[#98B4A6] py-4 text-center">
            Belum ada periode Profit Sharing yang disahkan.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
                <tr>
                  <th className="px-3 py-2 text-left">Periode / Siklus</th>
                  <th className="px-3 py-2 text-left">Start – Cutoff &amp; Ceklis</th>
                  <th className="px-3 py-2 text-right">Omzet Tiramo</th>
                  <th className="px-3 py-2 text-right">Total Biaya</th>
                  <th className="px-3 py-2 text-right">Zakat</th>
                  <th className="px-3 py-2 text-right">Laba Setelah Zakat</th>
                  <th className="px-3 py-2 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
                {sortedSnapshots.map((s) => {
                  const sOpex = s.includeOpex !== false;
                  const sCapex = s.includeCapex !== false;
                  const sZakat = s.includeZakat !== false;
                  return (
                    <tr key={s.id}>
                      <td className="px-3 py-2.5">
                        <p className="font-semibold">{s.cycleName}</p>
                        {s.cycleMonths && (
                          <p className="text-[10px] text-[#4A6357] dark:text-[#98B4A6]">
                            Durasi {s.cycleMonths} bln
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        {s.startDate || s.cutoffDate ? (
                          <p className="text-[11px] tabular-nums text-[#10241C] dark:text-[#ECF3EE]">
                            {s.startDate || '...'} s/d {s.cutoffDate || '...'}
                          </p>
                        ) : (
                          <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">Semua Tanggal</p>
                        )}
                        <div className="flex flex-wrap gap-1 mt-1">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                              sOpex
                                ? 'bg-[#0C3B2E]/10 dark:bg-[#6D9773]/20 text-[#0C3B2E] dark:text-[#9FD0A6]'
                                : 'bg-black/5 dark:bg-white/5 text-[#6E8579] line-through'
                            }`}
                          >
                            OPEX
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                              sCapex
                                ? 'bg-[#0C3B2E]/10 dark:bg-[#6D9773]/20 text-[#0C3B2E] dark:text-[#9FD0A6]'
                                : 'bg-black/5 dark:bg-white/5 text-[#6E8579] line-through'
                            }`}
                          >
                            CAPEX
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                              sZakat
                                ? 'bg-[#BB8A52]/15 text-[#9A6E3B] dark:text-[#E2B783]'
                                : 'bg-black/5 dark:bg-white/5 text-[#6E8579] line-through'
                            }`}
                          >
                            Zakat
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatIDR(s.revenueTiramo)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatIDR(s.totalCost)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{formatIDR(s.zakatAmount)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-bold text-[#0C3B2E] dark:text-[#84B38B]">
                        {formatIDR(s.profitAfterZakat)}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <motion.button
                            type="button"
                            layoutId={
                              selectedSnapshot?.id === s.id ? undefined : `snapshot-detail-${s.id}`
                            }
                            whileTap={{ scale: 0.96 }}
                            transition={IOS_SPRING_SNAPPY}
                            onClick={() => setSelectedSnapshot(s)}
                            className="px-2.5 py-1 rounded-lg bg-[#EDF2EE] dark:bg-[#122A21] text-xs font-semibold text-[#0C3B2E] dark:text-[#84B38B] hover:opacity-90"
                          >
                            Lihat Rincian
                          </motion.button>
                          {(canEdit || canApprove) && (
                            <motion.button
                              type="button"
                              layoutId={
                                editingSnapshot?.id === s.id ? undefined : `snapshot-edit-${s.id}`
                              }
                              whileTap={{ scale: 0.96 }}
                              transition={IOS_SPRING_SNAPPY}
                              onClick={() => openEditSnapshot(s)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#BB8A52]/15 text-[#8D6130] dark:text-[#E2B783] text-xs font-semibold hover:bg-[#BB8A52]/25"
                            >
                              <Edit2 className="w-3 h-3" />
                              Edit
                            </motion.button>
                          )}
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

      {/* Capital Change History */}
      {investorCapital.length > 0 && (
        <div className="ios-glass-card rounded-2xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold">Histori Perubahan Modal Pemodal</h3>
            <TableSortBar
              sortOptions={capSortOptions}
              sortKey={capSortKey}
              sortDirection={capSortDir}
              onChangeSort={(k, d) => {
                setCapSortKey(k);
                setCapSortDir(d);
              }}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
                <tr>
                  <th className="px-3 py-2 text-left">Tanggal</th>
                  <th className="px-3 py-2 text-left">Investor</th>
                  <th className="px-3 py-2 text-left">Jenis Perubahan</th>
                  <th className="px-3 py-2 text-right">Nominal</th>
                  <th className="px-3 py-2 text-left">Catatan</th>
                  {(canEdit || canDelete) && <th className="px-3 py-2 text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
                {sortedCapitalLogs.map((c) => (
                  <tr key={c.id}>
                    <td className="px-3 py-2 tabular-nums">{c.date}</td>
                    <td className="px-3 py-2 font-medium">{c.investorName}</td>
                    <td className="px-3 py-2">{c.changeType}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold">{formatIDR(c.amount)}</td>
                    <td className="px-3 py-2 text-[#4A6357] dark:text-[#98B4A6]">{c.notes || '-'}</td>
                    {(canEdit || canDelete) && (
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-1">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openEditCapLog(c)}
                              className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                              aria-label="Edit log modal"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setDeleteCapTarget(c)}
                              className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                              aria-label="Hapus log modal"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Investor CRUD Modal */}
      <Modal
        open={invModalOpen}
        onClose={() => setInvModalOpen(false)}
        title={invForm.id ? 'Edit Data Investor' : 'Tambah Investor Baru'}
        subtitle="Investor bersifat dinamis tanpa batas jumlah dan langsung memengaruhi bobot alokasi."
      >
        <form onSubmit={handleSaveInvestor} className="space-y-4 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Nama Investor *</label>
              <input
                type="text"
                required
                value={invForm.name}
                onChange={(e) => setInvForm({ ...invForm, name: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Email Google (Opsional)</label>
              <input
                type="email"
                value={invForm.email}
                onChange={(e) => setInvForm({ ...invForm, email: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Modal Disepakati (Rp)</label>
              <input
                type="number"
                min={0}
                value={invForm.agreedCapital}
                onChange={(e) => setInvForm({ ...invForm, agreedCapital: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Modal Aktual Masuk (Rp)</label>
              <input
                type="number"
                min={0}
                value={invForm.actualCapital}
                onChange={(e) => setInvForm({ ...invForm, actualCapital: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Jumlah Baglog</label>
              <input
                type="number"
                min={0}
                value={invForm.baglogCount}
                onChange={(e) => setInvForm({ ...invForm, baglogCount: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Persentase Kepemilikan (%)</label>
              <input
                type="number"
                step="0.01"
                min={0}
                max={100}
                value={invForm.ownershipPct}
                onChange={(e) => setInvForm({ ...invForm, ownershipPct: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Bobot OPEX (%)</label>
              <input
                type="number"
                step="0.01"
                min={0}
                max={100}
                value={invForm.opexWeightPct}
                onChange={(e) => setInvForm({ ...invForm, opexWeightPct: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Bobot CAPEX (%)</label>
              <input
                type="number"
                step="0.01"
                min={0}
                max={100}
                value={invForm.capexWeightPct}
                onChange={(e) => setInvForm({ ...invForm, capexWeightPct: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal Efektif</label>
              <input
                type="date"
                required
                value={invForm.effectiveDate}
                onChange={(e) => setInvForm({ ...invForm, effectiveDate: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div className="flex items-center gap-2 pt-5">
              <input
                id="inv_active"
                type="checkbox"
                checked={invForm.active}
                onChange={(e) => setInvForm({ ...invForm, active: e.target.checked })}
                className="w-4 h-4 accent-[#0C3B2E]"
              />
              <label htmlFor="inv_active" className="text-xs font-medium">
                Investor Aktif dalam Pembagian Profit
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setInvModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : 'Simpan Investor'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Capital Log Modal */}
      <Modal
        open={capModalOpen}
        onClose={() => {
          setCapModalOpen(false);
          setEditingCap(null);
        }}
        title={editingCap ? 'Edit Log Perubahan Modal' : 'Catat Log Perubahan Modal Pemodal'}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveCapitalLog} className="space-y-4 text-sm">
          <div>
            <label className="block text-xs font-medium mb-1">Investor *</label>
            <SearchableSelect
              ariaLabel="Investor perubahan modal"
              value={capForm.investorId}
              onChange={(val) => setCapForm({ ...capForm, investorId: val })}
              searchPlaceholder="Cari investor..."
              options={investors.map((i) => ({ value: i.id, label: i.name }))}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal</label>
              <input
                type="date"
                required
                value={capForm.date}
                onChange={(e) => setCapForm({ ...capForm, date: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Jenis Perubahan</label>
              <SearchableSelect
                ariaLabel="Jenis perubahan modal"
                value={capForm.changeType}
                onChange={(val) => setCapForm({ ...capForm, changeType: val })}
                searchPlaceholder="Cari jenis perubahan..."
                options={[
                  { value: 'Setoran Awal', label: 'Setoran Awal' },
                  { value: 'Tambah Modal', label: 'Tambah Modal' },
                  { value: 'Penarikan Modal', label: 'Penarikan Modal' },
                  { value: 'Penyesuaian Kesepakatan', label: 'Penyesuaian Kesepakatan' },
                ]}
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Nominal (Rp)</label>
            <input
              type="number"
              min={1}
              required
              value={capForm.amount}
              onChange={(e) => setCapForm({ ...capForm, amount: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Catatan</label>
            <input
              type="text"
              value={capForm.notes}
              onChange={(e) => setCapForm({ ...capForm, notes: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCapModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : 'Simpan Log'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Finalize Snapshot Confirmation Modal */}
      <Modal
        open={confirmFinalizeOpen}
        onClose={() => setConfirmFinalizeOpen(false)}
        title="Pengesahan Periode Profit Sharing"
        subtitle="Menyimpan hasil cut off siklus, periode Start–Cutoff, dan komposisi biaya ke riwayat pengesahan."
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4 text-xs">
          <div className="p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] space-y-2">
            <div className="flex justify-between">
              <span>Periode / Siklus</span>
              <span className="font-semibold">{activeCycle?.label || 'Semua Siklus'}</span>
            </div>
            {(startDate || cutoffDate) && (
              <div className="flex justify-between">
                <span>Rentang Tanggal (Start – Cutoff)</span>
                <span className="tabular-nums font-semibold">
                  {startDate || '...'} s/d {cutoffDate || '...'}
                </span>
              </div>
            )}
            <div className="flex justify-between">
              <span>Komponen Cut Off Aktif</span>
              <span className="font-semibold">
                OPEX ({includeOpex ? 'Ya' : 'Tidak'}) · CAPEX ({includeCapex ? 'Ya' : 'Tidak'}) · Zakat ({includeZakat ? 'Ya' : 'Tidak'})
              </span>
            </div>
            <div className="flex justify-between">
              <span>Omzet Tiramo</span>
              <span className="font-semibold tabular-nums">{formatIDR(liveCalc.revenueTiramo)}</span>
            </div>
            <div className="flex justify-between">
              <span>Total Biaya (OPEX + CAPEX)</span>
              <span className="font-semibold tabular-nums">{formatIDR(liveCalc.totalCost)}</span>
            </div>
            <div className="flex justify-between">
              <span>Zakat ({settings.zakatRate}%)</span>
              <span className="font-semibold tabular-nums">{formatIDR(liveCalc.zakatAmount)}</span>
            </div>
            <div className="flex justify-between border-t border-[#DCE5DE] dark:border-[#1E3D31] pt-2">
              <span className="font-bold">Laba Setelah Zakat</span>
              <span className="font-bold tabular-nums text-[#0C3B2E] dark:text-[#84B38B]">
                {formatIDR(liveCalc.profitAfterZakat)}
              </span>
            </div>
          </div>
          <div>
            <label className="block font-medium mb-1">Catatan Pengesahan (Opsional)</label>
            <input
              type="text"
              value={snapshotNotes}
              onChange={(e) => setSnapshotNotes(e.target.value)}
              placeholder="Contoh: Disepakati rapat pemodal tanggal 25"
              className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              transition={IOS_SPRING_SNAPPY}
              onClick={() => setConfirmFinalizeOpen(false)}
              className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] font-medium"
            >
              Batal
            </motion.button>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              transition={IOS_SPRING_SNAPPY}
              onClick={handleFinalizeSnapshot}
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] font-semibold disabled:opacity-50"
            >
              {saving ? 'Mengesahkan...' : 'Konfirmasi & Sahkan'}
            </motion.button>
          </div>
        </div>
      </Modal>

      {/* Snapshot Detail Modal (Hero Transition) */}
      <Modal
        open={Boolean(selectedSnapshot)}
        onClose={() => setSelectedSnapshot(null)}
        title={`Rincian Snapshot: ${selectedSnapshot?.cycleName || ''}`}
        subtitle={
          selectedSnapshot?.startDate || selectedSnapshot?.cutoffDate
            ? `Periode ${selectedSnapshot.startDate || '...'} s/d ${selectedSnapshot.cutoffDate || '...'}`
            : undefined
        }
        layoutId={selectedSnapshot ? `snapshot-detail-${selectedSnapshot.id}` : undefined}
      >
        {selectedSnapshot && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#EDF2EE]/75 dark:bg-[#122A21]">
              <div className="flex flex-wrap gap-1.5">
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-white/80 dark:bg-[#0D1F18]">
                  OPEX: {selectedSnapshot.includeOpex !== false ? 'Ikut' : 'Dikecualikan'}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-white/80 dark:bg-[#0D1F18]">
                  CAPEX: {selectedSnapshot.includeCapex !== false ? 'Ikut' : 'Dikecualikan'}
                </span>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-white/80 dark:bg-[#0D1F18]">
                  Zakat: {selectedSnapshot.includeZakat !== false ? `${selectedSnapshot.zakatRate}%` : 'Dikecualikan'}
                </span>
              </div>
              {(canEdit || canApprove) && (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  transition={IOS_SPRING_SNAPPY}
                  onClick={() => {
                    const snap = selectedSnapshot;
                    setSelectedSnapshot(null);
                    openEditSnapshot(snap);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#BB8A52] text-white font-semibold"
                >
                  <Edit2 className="w-3 h-3" />
                  Edit Snapshot
                </motion.button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21]">
                <p className="text-[#4A6357] dark:text-[#98B4A6]">Omzet Tiramo</p>
                <p className="font-bold tabular-nums mt-0.5">{formatIDR(selectedSnapshot.revenueTiramo)}</p>
              </div>
              <div className="p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21]">
                <p className="text-[#4A6357] dark:text-[#98B4A6]">Total Biaya (OPEX + CAPEX)</p>
                <p className="font-bold tabular-nums mt-0.5">{formatIDR(selectedSnapshot.totalCost)}</p>
                <p className="text-[10px] text-[#4A6357] dark:text-[#98B4A6] mt-0.5">
                  OPEX {formatIDR(selectedSnapshot.opexCycle)} · CAPEX {formatIDR(selectedSnapshot.capexCycle)}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21]">
                <p className="text-[#4A6357] dark:text-[#98B4A6]">Laba Setelah Zakat</p>
                <p className="font-bold tabular-nums mt-0.5 text-[#0C3B2E] dark:text-[#84B38B]">
                  {formatIDR(selectedSnapshot.profitAfterZakat)}
                </p>
                <p className="text-[10px] text-[#4A6357] dark:text-[#98B4A6] mt-0.5">
                  Porsi Investor {formatIDR(selectedSnapshot.investorShare ?? selectedSnapshot.anjarShare)} · Porsi Management {formatIDR(selectedSnapshot.managementShare ?? selectedSnapshot.mulkanShare)}
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#EDF2EE] dark:bg-[#122A21]">
                  <tr>
                    <th className="px-3 py-2 text-left">Investor</th>
                    <th className="px-3 py-2 text-right">Porsi %</th>
                    <th className="px-3 py-2 text-right">Bagian Profit</th>
                    <th className="px-3 py-2 text-right">Profit / Bln</th>
                    <th className="px-3 py-2 text-right">ROI %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
                  {selectedSnapshot.investorDistributions.map((d) => (
                    <tr key={d.investorId}>
                      <td className="px-3 py-2 font-semibold">{d.investorName}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatNumber(d.ownershipPct, 2)}%</td>
                      <td className="px-3 py-2 text-right tabular-nums font-bold">{formatIDR(d.profitShare)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatIDR(d.monthlyProfitShare)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatNumber(d.roiPct, 2)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {selectedSnapshot.notes && (
              <p className="text-[#4A6357] dark:text-[#98B4A6]">Catatan: {selectedSnapshot.notes}</p>
            )}
          </div>
        )}
      </Modal>

      {/* Edit Snapshot Modal (Hero Transition + Live Auto-Recalculation) */}
      <Modal
        open={Boolean(editingSnapshot && editSnapForm)}
        onClose={() => {
          setEditingSnapshot(null);
          setEditSnapForm(null);
        }}
        title={`Edit Riwayat Pengesahan: ${editingSnapshot?.cycleName || ''}`}
        subtitle="Sesuaikan siklus, Start–Cutoff, ceklis OPEX/CAPEX/Zakat, atau hitung ulang otomatis dari data terkini."
        maxWidthClass="max-w-3xl"
        layoutId={editingSnapshot ? `snapshot-edit-${editingSnapshot.id}` : undefined}
      >
        {editingSnapshot && editSnapForm && (
          <form onSubmit={handleSaveEditedSnapshot} className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block font-medium mb-1">Siklus Terkait</label>
                <SearchableSelect
                  ariaLabel="Siklus terkait snapshot"
                  value={editSnapForm.cycleId}
                  onChange={(cId) => {
                    const found = cycles.find((c) => c.code === cId);
                    const bounds = getCycleDateBounds(found);
                    const defaults = getCycleCutoffDefaults(found);
                    setEditSnapForm((prev) =>
                      prev
                        ? recalcEditSnapshotForm({
                            ...prev,
                            cycleId: cId,
                            cycleName: found?.label || (cId === 'ALL' ? 'Semua Siklus' : prev.cycleName),
                            startDate: bounds.startDate || prev.startDate,
                            cutoffDate: bounds.cutoffDate || prev.cutoffDate,
                            cycleMonths: found?.numericValue ? String(found.numericValue) : prev.cycleMonths,
                            includeOpex: cId !== 'ALL' ? defaults.includeOpex : prev.includeOpex,
                            includeCapex: cId !== 'ALL' ? defaults.includeCapex : prev.includeCapex,
                            includeZakat: cId !== 'ALL' ? defaults.includeZakat : prev.includeZakat,
                          })
                        : prev
                    );
                  }}
                  searchPlaceholder="Cari siklus..."
                  options={[
                    { value: 'ALL', label: 'Semua Siklus' },
                    ...cycles.map((c) => ({ value: c.code, label: c.label })),
                  ]}
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Label Periode *</label>
                <input
                  type="text"
                  required
                  value={editSnapForm.cycleName}
                  onChange={(e) =>
                    setEditSnapForm((prev) => (prev ? { ...prev, cycleName: e.target.value } : prev))
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Tanggal Start</label>
                <input
                  type="date"
                  value={editSnapForm.startDate}
                  onChange={(e) =>
                    setEditSnapForm((prev) => (prev ? { ...prev, startDate: e.target.value } : prev))
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Tanggal Cutoff</label>
                <input
                  type="date"
                  value={editSnapForm.cutoffDate}
                  onChange={(e) =>
                    setEditSnapForm((prev) => (prev ? { ...prev, cutoffDate: e.target.value } : prev))
                  }
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-3 rounded-2xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
              <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-white dark:bg-[#0D1F18]">
                <div>
                  <p className="font-semibold">Ikutsertakan OPEX</p>
                  <p className="text-[10px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums">
                    {editSnapForm.includeOpex ? formatIDR(editSnapForm.opexCycle) : 'Rp 0 (Off)'}
                  </p>
                </div>
                <SpringSwitch
                  checked={editSnapForm.includeOpex}
                  onChange={(val) =>
                    setEditSnapForm((prev) =>
                      prev ? recalcEditSnapshotForm({ ...prev, includeOpex: val }) : prev
                    )
                  }
                  ariaLabel="Toggle OPEX di snapshot"
                />
              </div>
              <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-white dark:bg-[#0D1F18]">
                <div>
                  <p className="font-semibold">Ikutsertakan CAPEX</p>
                  <p className="text-[10px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums">
                    {editSnapForm.includeCapex ? formatIDR(editSnapForm.capexCycle) : 'Rp 0 (Off)'}
                  </p>
                </div>
                <SpringSwitch
                  checked={editSnapForm.includeCapex}
                  onChange={(val) =>
                    setEditSnapForm((prev) =>
                      prev ? recalcEditSnapshotForm({ ...prev, includeCapex: val }) : prev
                    )
                  }
                  ariaLabel="Toggle CAPEX di snapshot"
                />
              </div>
              <div className="flex items-center justify-between gap-2 p-2 rounded-xl bg-white dark:bg-[#0D1F18]">
                <div>
                  <p className="font-semibold">Ikutsertakan Zakat ({editSnapForm.zakatRate}%)</p>
                  <p className="text-[10px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums">
                    {editSnapForm.includeZakat ? formatIDR(editSnapForm.zakatAmount) : 'Rp 0 (Off)'}
                  </p>
                </div>
                <SpringSwitch
                  checked={editSnapForm.includeZakat}
                  onChange={(val) =>
                    setEditSnapForm((prev) =>
                      prev ? recalcEditSnapshotForm({ ...prev, includeZakat: val }) : prev
                    )
                  }
                  ariaLabel="Toggle Zakat di snapshot"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block font-medium mb-1">Durasi Siklus (Bulan)</label>
                <input
                  type="number"
                  min={1}
                  max={24}
                  value={editSnapForm.cycleMonths}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEditSnapForm((prev) =>
                      prev ? recalcEditSnapshotForm({ ...prev, cycleMonths: val }) : prev
                    );
                  }}
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
                />
              </div>
              <div>
                <label className="block font-medium mb-1">Override Laba Disepakati (Opsional)</label>
                <input
                  type="number"
                  value={editSnapForm.agreedNetProfit}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEditSnapForm((prev) =>
                      prev ? recalcEditSnapshotForm({ ...prev, agreedNetProfit: val }) : prev
                    );
                  }}
                  placeholder={String(editSnapForm.netProfit)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
                />
              </div>
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                transition={IOS_SPRING_SNAPPY}
                onClick={handleRecalculateSnapshotFromCycle}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#EDF2EE] dark:bg-[#18382B] text-[#0C3B2E] dark:text-[#9FD0A6] font-semibold border border-[#0C3B2E]/20 dark:border-[#6D9773]/30"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Hitung Ulang Otomatis dari Data Siklus
              </motion.button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21]">
              <div>
                <p className="text-[#4A6357] dark:text-[#98B4A6]">Omzet Tiramo</p>
                <p className="font-bold tabular-nums">{formatIDR(editSnapForm.revenueTiramo)}</p>
              </div>
              <div>
                <p className="text-[#4A6357] dark:text-[#98B4A6]">Total Biaya</p>
                <p className="font-bold tabular-nums">{formatIDR(editSnapForm.totalCost)}</p>
              </div>
              <div>
                <p className="text-[#4A6357] dark:text-[#98B4A6]">Zakat</p>
                <p className="font-bold tabular-nums">{formatIDR(editSnapForm.zakatAmount)}</p>
              </div>
              <div>
                <p className="text-[#4A6357] dark:text-[#98B4A6]">Laba Setelah Zakat</p>
                <p className="font-bold tabular-nums text-[#0C3B2E] dark:text-[#84B38B]">
                  {formatIDR(editSnapForm.profitAfterZakat)}
                </p>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31]">
              <table className="w-full text-xs">
                <thead className="bg-[#EDF2EE] dark:bg-[#122A21]">
                  <tr>
                    <th className="px-3 py-2 text-left">Investor</th>
                    <th className="px-3 py-2 text-right">Porsi %</th>
                    <th className="px-3 py-2 text-right">Bagian Profit</th>
                    <th className="px-3 py-2 text-right">Profit / Bln</th>
                    <th className="px-3 py-2 text-right">ROI %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
                  {editSnapForm.investorDistributions.map((d) => (
                    <tr key={d.investorId}>
                      <td className="px-3 py-2 font-semibold">{d.investorName}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatNumber(d.ownershipPct, 2)}%</td>
                      <td className="px-3 py-2 text-right tabular-nums font-bold">{formatIDR(d.profitShare)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatIDR(d.monthlyProfitShare)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatNumber(d.roiPct, 2)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <label className="block font-medium mb-1">Catatan Koreksi / Pengesahan</label>
              <input
                type="text"
                value={editSnapForm.notes}
                onChange={(e) =>
                  setEditSnapForm((prev) => (prev ? { ...prev, notes: e.target.value } : prev))
                }
                placeholder="Catatan revisi atau berita acara rapat"
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                transition={IOS_SPRING_SNAPPY}
                onClick={() => {
                  setEditingSnapshot(null);
                  setEditSnapForm(null);
                }}
                className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] font-medium"
              >
                Batal
              </motion.button>
              <motion.button
                type="submit"
                whileTap={{ scale: 0.96 }}
                transition={IOS_SPRING_SNAPPY}
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] font-semibold disabled:opacity-50"
              >
                {saving ? 'Menyimpan Perubahan...' : 'Simpan Perubahan Snapshot'}
              </motion.button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteInvestor}
        title="Hapus Investor"
        message={`Hapus investor "${deleteTarget?.name}" dari daftar pemodal aktif?`}
        confirmLabel="Hapus"
        danger
        loading={saving}
      />

      <ConfirmModal
        open={Boolean(deleteCapTarget)}
        onClose={() => setDeleteCapTarget(null)}
        onConfirm={handleDeleteCapLog}
        title="Hapus Log Perubahan Modal?"
        message={`Log perubahan modal ${deleteCapTarget?.investorName} senilai ${formatIDR(deleteCapTarget?.amount)} akan dihapus.`}
        confirmLabel="Hapus"
        danger
        loading={saving}
      />
    </div>
  );
}
