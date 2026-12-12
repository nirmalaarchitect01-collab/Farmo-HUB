import { useMemo, useState } from 'react';
import {
  Briefcase,
  Building2,
  CheckCircle2,
  CreditCard,
  Edit2,
  Layers,
  Package,
  Plus,
  Power,
  RefreshCw,
  Save,
  Sliders,
  SlidersHorizontal,
  Thermometer,
  Trash2,
  UserCheck,
  UserCog,
  Users,
  Wallet,
} from 'lucide-react';
import { motion } from 'motion/react';
import { addDoc, deleteDoc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { tenantCollection, tenantDoc, tenantPath } from '../lib/tenantDb';
import { formatIDR, formatNumber, toIDR } from '../lib/accountingEngine';
import {
  CUSTOM_SUBMENU_GROUP,
  OPERATIONAL_PARAM_DEFS,
  OPERATIONAL_PARAM_GROUP,
  OperationalParamDef,
  SYSTEM_SYNC_SECTIONS,
  computeCycleDaysCount,
  getCycleCutoffDefaults,
  getCycleDateBounds,
} from '../lib/masterOptions';
import { IOS_SPRING_SNAPPY } from '../lib/motion';
import { hasUserPermission } from '../lib/rbac';
import {
  MasterSyncCategory,
  sanitizeAppSettingsPayload,
  syncMasterDataLabelReferences,
  writeAuditLog,
} from '../services/firestoreService';
import { SortOption } from '../lib/sorting';
import { AccountRecord, InvestorRecord, MasterDataItem } from '../types/ims';
import { ConfirmModal, DataTable, Modal, SearchableSelect, StatCard, useToast } from '../components/ui/UiPrimitives';
import { SpringSwitch } from '../components/ui/MotionPrimitives';

type BuiltinMasterTab =
  | 'customers'
  | 'vendors'
  | 'workers'
  | 'owners'
  | 'productionCycles'
  | 'investors'
  | 'products'
  | 'paymentStatuses'
  | 'paymentMethods'
  | 'accounts'
  | 'operationalParams'
  | 'otherParams';

type MasterTab = BuiltinMasterTab | `custom_${string}`;

const OTHER_PARAM_GROUPS = [
  'Jenis Transaksi',
  'Kategori OPEX',
  'Kategori CAPEX',
  'Jenis Penjualan',
  'Jenis Pembeli',
];

const getExtraStr = (item: MasterDataItem, key: string): string =>
  typeof item.extra?.[key] === 'string' ? (item.extra[key] as string) : '';

export function MasterDataView() {
  const {
    userAccount,
    settings,
    masterData,
    masterIntegration,
    cycles,
    products,
    customers,
    vendors,
    accounts,
    investors,
    investorCapital,
    sales,
    transactions,
    invoices,
    opex,
    production,
    attendance,
    payroll,
    refreshAllData,
    isOverviewReadOnly,
  } = useApp();
  const { pushToast } = useToast();

  const canCreate = hasUserPermission(userAccount, 'masterData', 'create') && !isOverviewReadOnly;
  const canEdit = hasUserPermission(userAccount, 'masterData', 'edit') && !isOverviewReadOnly;
  const canDelete = hasUserPermission(userAccount, 'masterData', 'delete') && !isOverviewReadOnly;

  const canCreateInvestor =
    (hasUserPermission(userAccount, 'masterData', 'create') ||
      hasUserPermission(userAccount, 'profitSharing', 'create')) &&
    !isOverviewReadOnly;
  const canEditInvestor =
    (hasUserPermission(userAccount, 'masterData', 'edit') ||
      hasUserPermission(userAccount, 'profitSharing', 'edit')) &&
    !isOverviewReadOnly;
  const canDeleteInvestor =
    (hasUserPermission(userAccount, 'masterData', 'delete') ||
      hasUserPermission(userAccount, 'profitSharing', 'delete')) &&
    !isOverviewReadOnly;

  const [tab, setTab] = useState<MasterTab>('customers');
  const [groupFilter, setGroupFilter] = useState<string>('');
  const [saving, setSaving] = useState(false);

  // Operational Parameters inline draft values
  const [opParamDrafts, setOpParamDrafts] = useState<Record<string, string>>({});

  // Custom Sub-Menu Modal State
  const [submenuModalOpen, setSubmenuModalOpen] = useState(false);
  const [submenuForm, setSubmenuForm] = useState({
    id: '',
    code: '',
    label: '',
    description: '',
    prevItemGroup: '',
    linkedSections: ['Ringkasan', 'Keuangan', 'Operasional', 'Analisis', 'Audit & Sistem'] as string[],
    active: true,
  });
  const [deleteSubmenuTarget, setDeleteSubmenuTarget] = useState<{
    id: string;
    label: string;
    itemGroup: string;
    itemCount: number;
  } | null>(null);

  // Standard MasterData / Collection Item Modal
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [itemForm, setItemForm] = useState({
    id: '',
    group: 'Pelanggan',
    code: '',
    label: '',
    value: '',
    numericValue: '0',
    extraPhone: '',
    extraEmail: '',
    extraAddress: '',
    extraBuyerType: '',
    extraCategory: '',
    extraDefaultCycle: '',
    extraStartDate: '',
    extraCutoffDate: '',
    extraIncludeOpex: true,
    extraIncludeCapex: true,
    extraIncludeZakat: true,
    active: true,
    prevLabel: '',
    prevCode: '',
  });

  // Investor Modal
  const [invModalOpen, setInvModalOpen] = useState(false);
  const [invForm, setInvForm] = useState({
    id: '',
    prevName: '',
    name: '',
    email: '',
    agreedCapital: '0',
    actualCapital: '0',
    baglogCount: '0',
    ownershipPct: '0',
    opexWeightPct: '0',
    capexWeightPct: '0',
    effectiveDate: new Date().toISOString().slice(0, 10),
    active: true,
  });

  // COA Account Modal
  const [accModalOpen, setAccModalOpen] = useState(false);
  const [accForm, setAccForm] = useState<{
    id: string;
    code: string;
    name: string;
    type: AccountRecord['type'];
    normalBalance: AccountRecord['normalBalance'];
    active: boolean;
  }>({
    id: '',
    code: '',
    name: '',
    type: 'Beban',
    normalBalance: 'Debit',
    active: true,
  });

  const [deleteTarget, setDeleteTarget] = useState<{ col: string; id: string; label: string } | null>(null);

  // Derived segmented collections from masterData
  const workersList = useMemo(() => masterData.filter((m) => m.group === 'Pekerja'), [masterData]);
  const ownersList = useMemo(() => masterData.filter((m) => m.group === 'Pemilik Produk'), [masterData]);
  const paymentStatusesList = useMemo(
    () => masterData.filter((m) => m.group === 'Status Pembayaran'),
    [masterData]
  );
  const paymentMethodsList = useMemo(
    () => masterData.filter((m) => m.group === 'Metode Pembayaran'),
    [masterData]
  );
  const opParamsList = useMemo(
    () => masterData.filter((m) => m.group === OPERATIONAL_PARAM_GROUP),
    [masterData]
  );
  const customSubmenus = masterIntegration.allCustomSubmenus;
  const activeCustomSubmenu = useMemo(
    () =>
      tab.startsWith('custom_')
        ? customSubmenus.find((c) => `custom_${c.submenu.id}` === tab) || null
        : null,
    [tab, customSubmenus]
  );
  const otherParamsList = useMemo(() => {
    const base = masterData.filter((m) => OTHER_PARAM_GROUPS.includes(m.group));
    return groupFilter ? base.filter((m) => m.group === groupFilter) : base;
  }, [masterData, groupFilter]);

  const buyerTypeOptions = useMemo(() => {
    const configured = masterData
      .filter((m) => m.group === 'Jenis Pembeli' && m.active !== false)
      .map((m) => m.label);
    return configured.length > 0 ? configured : ['Umum / Eceran', 'Reseller / Agen', 'Restoran / Katering'];
  }, [masterData]);

  const vendorCategoryOptions = useMemo(() => {
    const opexCats = masterData
      .filter((m) => (m.group === 'Kategori OPEX' || m.group === 'Kategori CAPEX') && m.active !== false)
      .map((m) => m.label);
    return Array.from(new Set(opexCats));
  }, [masterData]);

  // Usage & Integration Metrics Map (for live cross-module visibility)
  const usageMetrics = useMemo(() => {
    const customerStats = new Map<string, { count: number; total: number }>();
    for (const s of sales) {
      const k = s.customerName.trim().toLowerCase();
      const prev = customerStats.get(k) || { count: 0, total: 0 };
      prev.count += 1;
      prev.total += toIDR(s.total);
      customerStats.set(k, prev);
    }
    for (const inv of invoices) {
      const k = inv.customerName.trim().toLowerCase();
      const prev = customerStats.get(k) || { count: 0, total: 0 };
      prev.count += 1;
      customerStats.set(k, prev);
    }

    const vendorStats = new Map<string, { count: number; total: number }>();
    for (const t of transactions) {
      if ((t.trxType === 'OPEX' || t.trxType === 'CAPEX' || t.trxType === 'Pembayaran Utang') && t.counterparty) {
        const k = t.counterparty.trim().toLowerCase();
        const prev = vendorStats.get(k) || { count: 0, total: 0 };
        prev.count += 1;
        prev.total += toIDR(t.total);
        vendorStats.set(k, prev);
      }
    }

    const workerStats = new Map<string, { attCount: number; paidTotal: number }>();
    for (const a of attendance) {
      const k = a.workerName.trim().toLowerCase();
      const prev = workerStats.get(k) || { attCount: 0, paidTotal: 0 };
      prev.attCount += 1;
      workerStats.set(k, prev);
    }
    for (const p of payroll) {
      const k = p.workerName.trim().toLowerCase();
      const prev = workerStats.get(k) || { attCount: 0, paidTotal: 0 };
      prev.paidTotal += toIDR(p.amount);
      workerStats.set(k, prev);
    }

    const ownerStats = new Map<string, { salesCount: number; opexCount: number; total: number }>();
    for (const s of sales) {
      const k = s.productOwner.trim().toLowerCase();
      const prev = ownerStats.get(k) || { salesCount: 0, opexCount: 0, total: 0 };
      prev.salesCount += 1;
      prev.total += toIDR(s.total);
      ownerStats.set(k, prev);
    }
    for (const o of opex) {
      if (!o.ownerBearer) continue;
      const k = o.ownerBearer.trim().toLowerCase();
      const prev = ownerStats.get(k) || { salesCount: 0, opexCount: 0, total: 0 };
      prev.opexCount += 1;
      ownerStats.set(k, prev);
    }

    const cycleStats = new Map<string, { harvestKg: number; trxCount: number }>();
    for (const p of production) {
      const prev = cycleStats.get(p.cycleId) || { harvestKg: 0, trxCount: 0 };
      prev.harvestKg += Number(p.harvestKg) || 0;
      cycleStats.set(p.cycleId, prev);
    }
    for (const t of transactions) {
      const prev = cycleStats.get(t.cycleId) || { harvestKg: 0, trxCount: 0 };
      prev.trxCount += 1;
      cycleStats.set(t.cycleId, prev);
    }

    const productStats = new Map<string, { kg: number; total: number }>();
    for (const s of sales) {
      const k = s.productName.trim().toLowerCase();
      const prev = productStats.get(k) || { kg: 0, total: 0 };
      prev.kg += Number(s.volumeKg) || 0;
      prev.total += toIDR(s.total);
      productStats.set(k, prev);
    }

    const statusStats = new Map<string, number>();
    for (const t of transactions) {
      const k = (t.paymentStatus || '').trim().toLowerCase();
      statusStats.set(k, (statusStats.get(k) || 0) + 1);
    }
    for (const inv of invoices) {
      const k = (inv.status || '').trim().toLowerCase();
      statusStats.set(k, (statusStats.get(k) || 0) + 1);
    }

    const methodStats = new Map<string, number>();
    for (const t of transactions) {
      const k = (t.paymentMethod || '').trim().toLowerCase();
      methodStats.set(k, (methodStats.get(k) || 0) + 1);
    }
    for (const inv of invoices) {
      if (!inv.paymentMethod) continue;
      const k = inv.paymentMethod.trim().toLowerCase();
      methodStats.set(k, (methodStats.get(k) || 0) + 1);
    }

    const investorStats = new Map<string, { capitalLogs: number; linkedSales: number }>();
    for (const cap of investorCapital) {
      const prev = investorStats.get(cap.investorId) || { capitalLogs: 0, linkedSales: 0 };
      prev.capitalLogs += 1;
      investorStats.set(cap.investorId, prev);
    }
    for (const inv of investors) {
      const prev = investorStats.get(inv.id) || { capitalLogs: 0, linkedSales: 0 };
      const k = inv.name.trim().toLowerCase();
      prev.linkedSales = sales.filter((s) => s.productOwner.trim().toLowerCase() === k).length;
      investorStats.set(inv.id, prev);
    }

    return {
      customerStats,
      vendorStats,
      workerStats,
      ownerStats,
      cycleStats,
      productStats,
      statusStats,
      methodStats,
      investorStats,
    };
  }, [sales, invoices, transactions, attendance, payroll, opex, production, investorCapital, investors]);

  const activeList = useMemo(() => {
    if (activeCustomSubmenu) {
      return activeCustomSubmenu.items;
    }
    switch (tab) {
      case 'customers':
        return customers;
      case 'vendors':
        return vendors;
      case 'workers':
        return workersList;
      case 'owners':
        return ownersList;
      case 'productionCycles':
        return cycles;
      case 'products':
        return products;
      case 'paymentStatuses':
        return paymentStatusesList;
      case 'paymentMethods':
        return paymentMethodsList;
      case 'otherParams':
        return otherParamsList;
      default:
        return [];
    }
  }, [
    tab,
    activeCustomSubmenu,
    customers,
    vendors,
    workersList,
    ownersList,
    cycles,
    products,
    paymentStatusesList,
    paymentMethodsList,
    otherParamsList,
  ]);

  const targetCollection = useMemo(() => {
    if (tab === 'productionCycles') return 'productionCycles';
    if (tab === 'products') return 'products';
    if (tab === 'customers') return 'customers';
    if (tab === 'vendors') return 'vendors';
    if (tab === 'investors') return 'investors';
    if (tab === 'accounts') return 'accounts';
    return 'masterData';
  }, [tab]);

  const defaultGroupForTab = (): string => {
    if (activeCustomSubmenu) return activeCustomSubmenu.submenu.itemGroup;
    switch (tab) {
      case 'customers':
        return 'Pelanggan';
      case 'vendors':
        return 'Vendor';
      case 'workers':
        return 'Pekerja';
      case 'owners':
        return 'Pemilik Produk';
      case 'productionCycles':
        return 'Siklus Produksi';
      case 'products':
        return 'Produk';
      case 'paymentStatuses':
        return 'Status Pembayaran';
      case 'paymentMethods':
        return 'Metode Pembayaran';
      default:
        return groupFilter || 'Kategori OPEX';
    }
  };

  const syncCategoryForItem = (itemGroup: string): MasterSyncCategory | null => {
    if (tab === 'customers' || itemGroup === 'Pelanggan') return 'Pelanggan';
    if (tab === 'vendors' || itemGroup === 'Vendor') return 'Vendor';
    if (tab === 'products' || itemGroup === 'Produk') return 'Produk';
    if (tab === 'productionCycles' || itemGroup === 'Siklus Produksi') return 'Siklus Produksi';
    if (
      itemGroup === 'Pekerja' ||
      itemGroup === 'Pemilik Produk' ||
      itemGroup === 'Status Pembayaran' ||
      itemGroup === 'Metode Pembayaran' ||
      itemGroup === 'Kategori OPEX' ||
      itemGroup === 'Kategori CAPEX' ||
      itemGroup === 'Jenis Penjualan' ||
      itemGroup === 'Jenis Pembeli'
    ) {
      return itemGroup;
    }
    return null;
  };

  const makeDefaultCode = (grp: string) => {
    const prefixMap: Record<string, string> = {
      Pelanggan: 'PEL',
      Vendor: 'VND',
      Pekerja: 'PKJ',
      'Pemilik Produk': 'OWN',
      'Siklus Produksi': 'SIKLUS',
      Produk: 'PRD',
      'Status Pembayaran': 'STAT',
      'Metode Pembayaran': 'PAY',
      'Kategori OPEX': 'OPEX',
      'Kategori CAPEX': 'CAPEX',
      'Jenis Penjualan': 'SALE',
      'Jenis Pembeli': 'BUY',
      'Jenis Transaksi': 'TRX',
    };
    const prefix = prefixMap[grp] || 'MD';
    return `${prefix}_${Math.floor(100 + Math.random() * 900)}`;
  };

  const openAddItem = () => {
    const grp = defaultGroupForTab();
    setItemForm({
      id: '',
      group: grp,
      code: grp === 'Siklus Produksi' ? `SIKLUS_${cycles.length + 1}` : makeDefaultCode(grp),
      label: '',
      value:
        grp === 'Pekerja'
          ? 'Harian'
          : grp === 'Produk'
            ? 'KG'
            : grp === 'Metode Pembayaran'
              ? '1102 - Bank Tiramo'
              : grp === 'Pemilik Produk'
                ? 'Mitra Titip Jual'
                : '',
      numericValue: grp === 'Siklus Produksi' ? '3' : '0',
      extraPhone: '',
      extraEmail: '',
      extraAddress: '',
      extraBuyerType: buyerTypeOptions[0] || '',
      extraCategory: vendorCategoryOptions[0] || '',
      extraDefaultCycle: cycles[0]?.code || 'SIKLUS_1',
      extraStartDate: '',
      extraCutoffDate: '',
      extraIncludeOpex: true,
      extraIncludeCapex: true,
      extraIncludeZakat: true,
      active: true,
      prevLabel: '',
      prevCode: '',
    });
    setItemModalOpen(true);
  };

  const openEditItem = (item: MasterDataItem) => {
    const cycleBounds = getCycleDateBounds(item);
    const cutoffDefs = getCycleCutoffDefaults(item);
    setItemForm({
      id: item.id,
      group: item.group,
      code: item.code,
      label: item.label,
      value: item.value || '',
      numericValue: String(item.numericValue ?? 0),
      extraPhone: getExtraStr(item, 'phone'),
      extraEmail: getExtraStr(item, 'email'),
      extraAddress: getExtraStr(item, 'address'),
      extraBuyerType: getExtraStr(item, 'buyerType'),
      extraCategory: getExtraStr(item, 'category'),
      extraDefaultCycle: getExtraStr(item, 'defaultCycle'),
      extraStartDate: cycleBounds.startDate,
      extraCutoffDate: cycleBounds.cutoffDate,
      extraIncludeOpex: cutoffDefs.includeOpex,
      extraIncludeCapex: cutoffDefs.includeCapex,
      extraIncludeZakat: cutoffDefs.includeZakat,
      active: item.active !== false,
      prevLabel: item.label,
      prevCode: item.code,
    });
    setItemModalOpen(true);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    const cleanCode = itemForm.code.trim();
    const cleanLabel = itemForm.label.trim();
    if (!cleanCode || !cleanLabel) {
      pushToast('warning', 'Kode dan nama/label wajib diisi.');
      return;
    }

    if (
      itemForm.group.trim() === 'Siklus Produksi' &&
      itemForm.extraStartDate &&
      itemForm.extraCutoffDate &&
      itemForm.extraCutoffDate < itemForm.extraStartDate
    ) {
      pushToast('warning', 'Tanggal Cutoff harus sama atau setelah Tanggal Start Siklus.');
      return;
    }

    setSaving(true);
    try {
      const col = targetCollection;
      const extra: Record<string, string | boolean> = {};
      if (itemForm.extraPhone.trim()) extra.phone = itemForm.extraPhone.trim();
      if (itemForm.extraEmail.trim()) extra.email = itemForm.extraEmail.trim();
      if (itemForm.extraAddress.trim()) extra.address = itemForm.extraAddress.trim();
      if (itemForm.extraBuyerType.trim()) extra.buyerType = itemForm.extraBuyerType.trim();
      if (itemForm.extraCategory.trim()) extra.category = itemForm.extraCategory.trim();
      if (itemForm.extraDefaultCycle.trim()) extra.defaultCycle = itemForm.extraDefaultCycle.trim();
      if (itemForm.group.trim() === 'Siklus Produksi') {
        if (itemForm.extraStartDate.trim()) extra.startDate = itemForm.extraStartDate.trim();
        if (itemForm.extraCutoffDate.trim()) extra.cutoffDate = itemForm.extraCutoffDate.trim();
        extra.includeOpex = itemForm.extraIncludeOpex;
        extra.includeCapex = itemForm.extraIncludeCapex;
        extra.includeZakat = itemForm.extraIncludeZakat;
      }

      const payload: Record<string, unknown> = {
        group: itemForm.group.trim(),
        code: cleanCode,
        label: cleanLabel,
        value: itemForm.value.trim(),
        numericValue: Number(itemForm.numericValue) || 0,
        active: itemForm.active,
        ...(Object.keys(extra).length > 0 ? { extra } : {}),
      };

      if (itemForm.id) {
        await updateDoc(tenantDoc(userAccount, col, itemForm.id), {
          ...payload,
          updatedAt: serverTimestamp(),
        });

        let syncMsg = '';
        const syncCat = syncCategoryForItem(itemForm.group.trim());
        if (syncCat) {
          const syncRes = await syncMasterDataLabelReferences({
            category: syncCat,
            itemId: itemForm.id,
            oldLabel: itemForm.prevLabel,
            newLabel: cleanLabel,
            oldCode: itemForm.prevCode,
            newCode: cleanCode,
            actor: userAccount,
          });
          if (syncRes.updatedCount > 0) {
            syncMsg = ` & menyinkronkan ${syncRes.updatedCount} data terkait`;
          }
        }

        await writeAuditLog({
          user: userAccount,
          actionType: 'Edit Master Data',
          module: 'masterData',
          targetId: itemForm.id,
          beforeSummary: `${itemForm.prevLabel} (${itemForm.prevCode})`,
          afterSummary: `${cleanLabel} (${cleanCode})`,
          description: `Memperbarui ${itemForm.group}: ${cleanLabel}${syncMsg}.`,
        });
        pushToast('success', `${cleanLabel} berhasil diperbarui${syncMsg}.`);
      } else {
        const ref = await addDoc(tenantCollection(userAccount, col), {
          ...payload,
          createdBy: userAccount.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Tambah Master Data',
          module: 'masterData',
          targetId: ref.id,
          afterSummary: `${itemForm.group}: ${cleanLabel} (${cleanCode})`,
          description: `Menambahkan ${itemForm.group} baru: ${cleanLabel}.`,
        });
        pushToast('success', `${cleanLabel} berhasil ditambahkan & siap dipakai di seluruh fitur.`);
      }
      setItemModalOpen(false);
      await refreshAllData();
    } catch (err: unknown) {
      pushToast('error', 'Gagal menyimpan master data', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  // Investors CRUD + Auto-Sync
  const investorSummary = useMemo(() => {
    const active = investors.filter((i) => i.active);
    return {
      count: active.length,
      totalAgreed: active.reduce((s, i) => s + toIDR(i.agreedCapital), 0),
      totalActual: active.reduce((s, i) => s + toIDR(i.actualCapital), 0),
      totalBaglog: active.reduce((s, i) => s + (Number(i.baglogCount) || 0), 0),
      totalOwnershipPct: active.reduce((s, i) => s + (Number(i.ownershipPct) || 0), 0),
    };
  }, [investors]);

  const openAddInvestor = () => {
    setInvForm({
      id: '',
      prevName: '',
      name: '',
      email: '',
      agreedCapital: '0',
      actualCapital: '0',
      baglogCount: '0',
      ownershipPct: '0',
      opexWeightPct: '0',
      capexWeightPct: '0',
      effectiveDate: new Date().toISOString().slice(0, 10),
      active: true,
    });
    setInvModalOpen(true);
  };

  const openEditInvestor = (inv: InvestorRecord) => {
    setInvForm({
      id: inv.id,
      prevName: inv.name,
      name: inv.name,
      email: inv.email || '',
      agreedCapital: String(inv.agreedCapital),
      actualCapital: String(inv.actualCapital),
      baglogCount: String(inv.baglogCount),
      ownershipPct: String(inv.ownershipPct),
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
    const cleanName = invForm.name.trim();
    if (!cleanName) {
      pushToast('warning', 'Nama pemodal / investor wajib diisi.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: cleanName,
        ...(invForm.email.trim() ? { email: invForm.email.trim() } : { email: '' }),
        agreedCapital: toIDR(invForm.agreedCapital),
        actualCapital: toIDR(invForm.actualCapital),
        baglogCount: Number(invForm.baglogCount) || 0,
        ownershipPct: Number(invForm.ownershipPct) || 0,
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
        const syncRes = await syncMasterDataLabelReferences({
          category: 'Investor',
          itemId: invForm.id,
          oldLabel: invForm.prevName,
          newLabel: cleanName,
          actor: userAccount,
        });
        const syncMsg =
          syncRes.updatedCount > 0 ? ` & menyinkronkan ${syncRes.updatedCount} histori terkait` : '';
        await writeAuditLog({
          user: userAccount,
          actionType: 'Edit Investor',
          module: 'masterData',
          targetId: invForm.id,
          beforeSummary: invForm.prevName,
          afterSummary: `${cleanName} (${payload.ownershipPct}%)`,
          description: `Memperbarui data pemodal ${cleanName} dari Master Data${syncMsg}.`,
        });
        pushToast('success', `Data investor ${cleanName} diperbarui${syncMsg}.`);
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
          module: 'masterData',
          targetId: ref.id,
          afterSummary: `${cleanName} · Modal ${formatIDR(payload.actualCapital)} (${payload.ownershipPct}%)`,
          description: `Menambahkan pemodal baru ${cleanName} melalui Master Data.`,
        });
        pushToast('success', `Pemodal ${cleanName} ditambahkan & terhubung ke Profit Sharing.`);
      }
      setInvModalOpen(false);
      await refreshAllData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, tenantPath(userAccount, 'investors'));
    } finally {
      setSaving(false);
    }
  };

  const handleNormalizeOwnershipFromCapital = async () => {
    if (!userAccount || !canEditInvestor) return;
    const active = investors.filter((i) => i.active);
    const totalCap = active.reduce((s, i) => s + Math.max(0, toIDR(i.actualCapital)), 0);
    const totalBaglog = active.reduce((s, i) => s + Math.max(0, Number(i.baglogCount) || 0), 0);
    if (active.length === 0 || (totalCap === 0 && totalBaglog === 0)) {
      pushToast('warning', 'Pastikan investor aktif memiliki Modal Aktual atau Jumlah Baglog > 0.');
      return;
    }
    setSaving(true);
    try {
      const batch = writeBatch(db);
      active.forEach((inv) => {
        const pctCap =
          totalCap > 0
            ? Number(((Math.max(0, toIDR(inv.actualCapital)) / totalCap) * 100).toFixed(2))
            : Number((100 / active.length).toFixed(2));
        const pctBaglog =
          totalBaglog > 0
            ? Number(((Math.max(0, Number(inv.baglogCount) || 0) / totalBaglog) * 100).toFixed(2))
            : pctCap;
        batch.update(tenantDoc(userAccount, 'investors', inv.id), {
          ownershipPct: pctCap,
          opexWeightPct: pctBaglog,
          capexWeightPct: pctCap,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      await writeAuditLog({
        user: userAccount,
        actionType: 'Sinkronisasi Porsi Investor',
        module: 'masterData',
        description: `Menyelaraskan porsi kepemilikan %, bobot OPEX (Baglog), & bobot CAPEX otomatis untuk ${active.length} pemodal aktif.`,
      });
      pushToast('success', 'Porsi kepemilikan & bobot biaya investor berhasil diselaraskan otomatis.');
      await refreshAllData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, tenantPath(userAccount, 'investors'));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (col: string, id: string, currentActive: boolean, label: string) => {
    const allowed = col === 'investors' ? canEditInvestor : canEdit;
    if (!userAccount || !allowed) return;
    setSaving(true);
    try {
      await updateDoc(tenantDoc(userAccount, col, id), {
        active: !currentActive,
        updatedAt: serverTimestamp(),
      });
      pushToast('info', `${label} ${!currentActive ? 'diaktifkan' : 'dinonaktifkan'}.`);
      await refreshAllData();
    } catch (err: unknown) {
      pushToast('error', 'Gagal ubah status', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const openAddAccount = () => {
    setAccForm({
      id: '',
      code: '',
      name: '',
      type: 'Beban',
      normalBalance: 'Debit',
      active: true,
    });
    setAccModalOpen(true);
  };

  const openEditAccount = (acc: AccountRecord) => {
    setAccForm({
      id: acc.id,
      code: acc.code,
      name: acc.name,
      type: acc.type,
      normalBalance: acc.normalBalance,
      active: acc.active,
    });
    setAccModalOpen(true);
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    setSaving(true);
    try {
      const payload = {
        code: accForm.code.trim(),
        name: accForm.name.trim(),
        type: accForm.type,
        normalBalance: accForm.normalBalance,
        active: accForm.active,
      };
      if (accForm.id) {
        await updateDoc(tenantDoc(userAccount, 'accounts', accForm.id), { ...payload, updatedAt: serverTimestamp() });
        pushToast('success', `Akun ${payload.code} - ${payload.name} diperbarui.`);
      } else {
        await addDoc(tenantCollection(userAccount, 'accounts'), {
          ...payload,
          createdBy: userAccount.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        pushToast('success', `Akun ${payload.code} - ${payload.name} ditambahkan.`);
      }
      setAccModalOpen(false);
      await refreshAllData();
    } catch (err: unknown) {
      pushToast('error', 'Gagal menyimpan rekening', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget || !userAccount) return;
    setSaving(true);
    try {
      await deleteDoc(tenantDoc(userAccount, deleteTarget.col, deleteTarget.id));
      await writeAuditLog({
        user: userAccount,
        actionType: 'Hapus Master Data',
        module: 'masterData',
        targetId: deleteTarget.id,
        beforeSummary: `${deleteTarget.col}: ${deleteTarget.label}`,
        description: `Menghapus permanen master data ${deleteTarget.label}.`,
      });
      pushToast('success', `${deleteTarget.label} dihapus.`);
      setDeleteTarget(null);
      await refreshAllData();
    } catch (err: unknown) {
      pushToast('error', 'Gagal menghapus master data', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveOperationalParam = async (def: OperationalParamDef, rawValue: string) => {
    if (!userAccount || !canEdit) return;
    const parsedNum = Number(rawValue);
    if (!Number.isFinite(parsedNum) || parsedNum < 0) {
      pushToast('warning', `Nilai "${def.label}" harus berupa angka valid.`);
      return;
    }
    const cleanVal = def.settingKey === 'harvestWageRatePerKg' ? toIDR(parsedNum) : Number(parsedNum);
    setSaving(true);
    try {
      const existing = opParamsList.find(
        (m) => m.code === def.code || m.extra?.settingKey === def.settingKey
      );
      if (existing) {
        await updateDoc(tenantDoc(userAccount, 'masterData', existing.id), {
          label: def.label,
          value: def.unit,
          numericValue: cleanVal,
          active: true,
          extra: { settingKey: def.settingKey, syncedModules: def.syncedModules },
          updatedAt: serverTimestamp(),
        });
      } else {
        await addDoc(tenantCollection(userAccount, 'masterData'), {
          group: OPERATIONAL_PARAM_GROUP,
          code: def.code,
          label: def.label,
          value: def.unit,
          numericValue: cleanVal,
          active: true,
          extra: { settingKey: def.settingKey, syncedModules: def.syncedModules },
          createdBy: userAccount.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // Auto-sync value into appSettings/default so all modules reading settings immediately reflect it
      await setDoc(
        tenantDoc(userAccount, 'appSettings', 'default'),
        sanitizeAppSettingsPayload(
          {
            ...settings,
            [def.settingKey]: cleanVal,
          },
          userAccount.uid
        ),
        { merge: true }
      );

      await writeAuditLog({
        user: userAccount,
        actionType: 'Perbarui Parameter Operasional',
        module: 'masterData',
        targetId: existing?.id || def.code,
        afterSummary: `${def.label} = ${cleanVal} ${def.unit}`,
        description: `Mengubah parameter operasional ${def.label} menjadi ${cleanVal} ${def.unit} (tersinkron ke ${def.syncedModules}).`,
      });
      pushToast('success', `${def.label} tersimpan & tersinkron ke seluruh sistem.`);
      await refreshAllData();
    } catch (err: unknown) {
      pushToast('error', 'Gagal menyimpan parameter operasional', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAllOperationalParams = async () => {
    if (!userAccount || !canEdit) return;
    setSaving(true);
    try {
      const batch = writeBatch(db);
      const nextSettingsDraft = { ...settings } as typeof settings & Record<string, unknown>;
      for (const def of OPERATIONAL_PARAM_DEFS) {
        const draftRaw = opParamDrafts[def.code];
        const currentVal =
          draftRaw !== undefined
            ? Number(draftRaw)
            : Number(
                opParamsList.find((m) => m.code === def.code)?.numericValue ??
                  settings[def.settingKey] ??
                  def.defaultValue
              );
        const cleanVal = def.settingKey === 'harvestWageRatePerKg' ? toIDR(currentVal) : Number(currentVal);
        nextSettingsDraft[def.settingKey] = cleanVal;

        const existing = opParamsList.find(
          (m) => m.code === def.code || m.extra?.settingKey === def.settingKey
        );
        if (existing) {
          batch.update(tenantDoc(userAccount, 'masterData', existing.id), {
            label: def.label,
            value: def.unit,
            numericValue: cleanVal,
            active: true,
            extra: { settingKey: def.settingKey, syncedModules: def.syncedModules },
            updatedAt: serverTimestamp(),
          });
        } else {
          const newRef = tenantDoc(userAccount, 'masterData', `op_${def.code.toLowerCase()}`);
          batch.set(newRef, {
            group: OPERATIONAL_PARAM_GROUP,
            code: def.code,
            label: def.label,
            value: def.unit,
            numericValue: cleanVal,
            active: true,
            extra: { settingKey: def.settingKey, syncedModules: def.syncedModules },
            createdBy: userAccount.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }
      batch.set(
        tenantDoc(userAccount, 'appSettings', 'default'),
        sanitizeAppSettingsPayload(nextSettingsDraft, userAccount.uid),
        { merge: true }
      );
      await batch.commit();
      await writeAuditLog({
        user: userAccount,
        actionType: 'Sinkronisasi Parameter Operasional',
        module: 'masterData',
        description: 'Menyimpan dan menyinkronkan seluruh Parameter Operasional (Suhu, RH, Upah, Ambang Baglog) ke Pengaturan & Modul terkait.',
      });
      setOpParamDrafts({});
      pushToast('success', 'Seluruh Parameter Operasional tersimpan & disinkronkan ke seluruh sistem.');
      await refreshAllData();
    } catch (err: unknown) {
      pushToast('error', 'Gagal menyimpan parameter operasional', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  // Custom Sub-Menu CRUD Handlers
  const openAddSubmenu = () => {
    setSubmenuForm({
      id: '',
      code: `SUB_${Math.floor(100 + Math.random() * 900)}`,
      label: '',
      description: '',
      prevItemGroup: '',
      linkedSections: [...SYSTEM_SYNC_SECTIONS],
      active: true,
    });
    setSubmenuModalOpen(true);
  };

  const openEditSubmenu = (sm: typeof customSubmenus[number]['submenu']) => {
    setSubmenuForm({
      id: sm.id,
      code: sm.code,
      label: sm.label,
      description: sm.description,
      prevItemGroup: sm.itemGroup,
      linkedSections: sm.linkedSections.length > 0 ? sm.linkedSections : [...SYSTEM_SYNC_SECTIONS],
      active: sm.active,
    });
    setSubmenuModalOpen(true);
  };

  const handleSaveSubmenu = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    const cleanCode = submenuForm.code.trim().toUpperCase();
    const cleanLabel = submenuForm.label.trim();
    if (!cleanCode || !cleanLabel) {
      pushToast('warning', 'Kode dan nama sub-menu wajib diisi.');
      return;
    }
    if (submenuForm.linkedSections.length === 0) {
      pushToast('warning', 'Pilih minimal 1 sektor sistem untuk sinkronisasi otomatis.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        group: CUSTOM_SUBMENU_GROUP,
        code: cleanCode,
        label: cleanLabel,
        value: submenuForm.description.trim() || `Sub-menu kustom ${cleanLabel}`,
        numericValue: 0,
        active: submenuForm.active,
        extra: {
          itemGroup: cleanLabel,
          linkedSections: submenuForm.linkedSections,
          description: submenuForm.description.trim() || `Sub-menu kustom ${cleanLabel}`,
        },
      };

      if (submenuForm.id) {
        const batch = writeBatch(db);
        batch.update(tenantDoc(userAccount, 'masterData', submenuForm.id), {
          ...payload,
          updatedAt: serverTimestamp(),
        });
        if (submenuForm.prevItemGroup && submenuForm.prevItemGroup !== cleanLabel) {
          masterData
            .filter((m) => m.group === submenuForm.prevItemGroup)
            .forEach((child) => {
              batch.update(tenantDoc(userAccount, 'masterData', child.id), {
                group: cleanLabel,
                updatedAt: serverTimestamp(),
              });
            });
        }
        await batch.commit();
        await writeAuditLog({
          user: userAccount,
          actionType: 'Edit Sub-Menu Master Data',
          module: 'masterData',
          targetId: submenuForm.id,
          beforeSummary: submenuForm.prevItemGroup,
          afterSummary: `${cleanLabel} (${submenuForm.linkedSections.join(', ')})`,
          description: `Memperbarui sub-menu Master Data kustom: ${cleanLabel}.`,
        });
        pushToast('success', `Sub-menu "${cleanLabel}" diperbarui & disinkronkan.`);
      } else {
        const ref = await addDoc(tenantCollection(userAccount, 'masterData'), {
          ...payload,
          createdBy: userAccount.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Tambah Sub-Menu Master Data',
          module: 'masterData',
          targetId: ref.id,
          afterSummary: `${cleanLabel} (${submenuForm.linkedSections.join(', ')})`,
          description: `Menambahkan sub-menu Master Data kustom baru: ${cleanLabel}.`,
        });
        setTab(`custom_${ref.id}`);
        pushToast('success', `Sub-menu "${cleanLabel}" ditambahkan & otomatis terintegrasi.`);
      }
      setSubmenuModalOpen(false);
      await refreshAllData();
    } catch (err: unknown) {
      pushToast('error', 'Gagal menyimpan sub-menu master data', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeleteSubmenu = async () => {
    if (!userAccount || !deleteSubmenuTarget || !canDelete) return;
    setSaving(true);
    try {
      const batch = writeBatch(db);
      batch.delete(tenantDoc(userAccount, 'masterData', deleteSubmenuTarget.id));
      masterData
        .filter((m) => m.group === deleteSubmenuTarget.itemGroup && m.group !== CUSTOM_SUBMENU_GROUP)
        .forEach((child) => {
          batch.delete(tenantDoc(userAccount, 'masterData', child.id));
        });
      await batch.commit();
      await writeAuditLog({
        user: userAccount,
        actionType: 'Hapus Sub-Menu Master Data',
        module: 'masterData',
        targetId: deleteSubmenuTarget.id,
        beforeSummary: `${deleteSubmenuTarget.label} (${deleteSubmenuTarget.itemCount} item)`,
        description: `Menghapus sub-menu Master Data kustom "${deleteSubmenuTarget.label}" beserta ${deleteSubmenuTarget.itemCount} item di dalamnya.`,
      });
      if (tab === `custom_${deleteSubmenuTarget.id}`) {
        setTab('customers');
      }
      setDeleteSubmenuTarget(null);
      pushToast('success', `Sub-menu "${deleteSubmenuTarget.label}" berhasil dihapus.`);
      await refreshAllData();
    } catch (err: unknown) {
      pushToast('error', 'Gagal menghapus sub-menu', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const builtInTabs: {
    id: MasterTab;
    label: string;
    count: number;
    icon: React.ComponentType<{ className?: string }>;
    syncTarget: string;
    isCustom?: boolean;
  }[] = [
    {
      id: 'customers',
      label: 'Data Pelanggan',
      count: customers.length,
      icon: Users,
      syncTarget: 'Penjualan, Transaksi & Invoice',
    },
    {
      id: 'vendors',
      label: 'Data Vendor',
      count: vendors.length,
      icon: Building2,
      syncTarget: 'OPEX, CAPEX & Transaksi Utang',
    },
    {
      id: 'workers',
      label: 'Data Pekerja',
      count: workersList.length,
      icon: UserCog,
      syncTarget: 'Absensi, Skema Upah & Payroll',
    },
    {
      id: 'owners',
      label: 'Data Pemilik',
      count: ownersList.length,
      icon: UserCheck,
      syncTarget: 'Kepemilikan Penjualan & Beban OPEX',
    },
    {
      id: 'productionCycles',
      label: 'Siklus Produksi',
      count: cycles.length,
      icon: Layers,
      syncTarget: 'Dashboard, Panen, Keuangan & Profit Sharing',
    },
    {
      id: 'investors',
      label: 'Pemodal / Investor',
      count: investors.length,
      icon: Briefcase,
      syncTarget: 'Profit Sharing, Modal, OPEX & CAPEX',
    },
    {
      id: 'products',
      label: 'Daftar Produk',
      count: products.length,
      icon: Package,
      syncTarget: 'Penjualan, Transaksi & Item Invoice',
    },
    {
      id: 'paymentStatuses',
      label: 'Status Pembayaran',
      count: paymentStatusesList.length,
      icon: CheckCircle2,
      syncTarget: 'Status Penjualan, Transaksi & Invoice',
    },
    {
      id: 'paymentMethods',
      label: 'Metode Pembayaran',
      count: paymentMethodsList.length,
      icon: CreditCard,
      syncTarget: 'Kas/Bank Jurnal, Penjualan, OPEX, CAPEX & Payroll',
    },
    {
      id: 'operationalParams',
      label: 'Parameter Operasional',
      count: OPERATIONAL_PARAM_DEFS.length,
      icon: Thermometer,
      syncTarget: 'Ringkasan, Monitoring Suhu/RH, Produksi & Baglog, Absensi & Audit',
    },
    {
      id: 'accounts',
      label: 'Kode Rekening (COA)',
      count: accounts.length,
      icon: Wallet,
      syncTarget: 'Jurnal Umum Double-Entry & Neraca Saldo',
    },
    {
      id: 'otherParams',
      label: 'Parameter Lainnya',
      count: masterData.filter((m) => OTHER_PARAM_GROUPS.includes(m.group)).length,
      icon: SlidersHorizontal,
      syncTarget: 'Kategori OPEX/CAPEX, Jenis Pembeli & Penjualan',
    },
  ];

  const customTabs = customSubmenus.map((entry) => ({
    id: `custom_${entry.submenu.id}` as MasterTab,
    label: entry.submenu.label,
    count: entry.items.length,
    icon: Sliders,
    syncTarget: entry.submenu.linkedSections.join(', '),
    isCustom: true,
  }));

  const tabs = [...builtInTabs, ...customTabs];
  const activeTabInfo = tabs.find((t) => t.id === tab) || builtInTabs[0];

  const masterSortOptions = useMemo<SortOption<MasterDataItem>[]>(() => {
    const syncOrderMetric: SortOption<MasterDataItem> = {
      key: 'linked',
      label:
        tab === 'customers' || tab === 'vendors' || tab === 'products'
          ? 'Nilai Transaksi Tersinkron'
          : tab === 'workers'
            ? 'Total Upah Dibayar'
            : tab === 'productionCycles'
              ? 'Total Panen (KG)'
              : 'Jumlah Keterkaitan',
      defaultDirection: 'desc',
      getValue: (r) => {
        const k = r.label.trim().toLowerCase();
        if (tab === 'customers') return usageMetrics.customerStats.get(k)?.total || 0;
        if (tab === 'vendors') return usageMetrics.vendorStats.get(k)?.total || 0;
        if (tab === 'workers') return usageMetrics.workerStats.get(k)?.paidTotal || 0;
        if (tab === 'owners') return usageMetrics.ownerStats.get(k)?.total || 0;
        if (tab === 'productionCycles') return usageMetrics.cycleStats.get(r.code)?.harvestKg || 0;
        if (tab === 'products') return usageMetrics.productStats.get(k)?.total || 0;
        if (tab === 'paymentStatuses') return usageMetrics.statusStats.get(k) || 0;
        if (tab === 'paymentMethods') return usageMetrics.methodStats.get(k) || 0;
        return 0;
      },
    };

    const statusOpt: SortOption<MasterDataItem> = {
      key: 'active',
      label: 'Status Aktif',
      defaultDirection: 'desc',
      getValue: (r) => r.active !== false,
    };

    switch (tab) {
      case 'customers':
        return [
          { key: 'code', label: 'Kode Pelanggan', getValue: (r) => r.code },
          { key: 'label', label: 'Nama Pelanggan', getValue: (r) => r.label },
          { key: 'value', label: 'Nomor WhatsApp / Kontak', getValue: (r) => r.value || '' },
          { key: 'buyerType', label: 'Jenis Pembeli Default', getValue: (r) => getExtraStr(r, 'buyerType') },
          { key: 'email', label: 'Email Pelanggan', getValue: (r) => getExtraStr(r, 'email') },
          { key: 'address', label: 'Alamat Pelanggan', getValue: (r) => getExtraStr(r, 'address') },
          syncOrderMetric,
          statusOpt,
        ];
      case 'vendors':
        return [
          { key: 'code', label: 'Kode Vendor', getValue: (r) => r.code },
          { key: 'label', label: 'Nama Vendor', getValue: (r) => r.label },
          { key: 'value', label: 'Kontak / WhatsApp Vendor', getValue: (r) => r.value || '' },
          { key: 'category', label: 'Kategori Pembelian Utama', getValue: (r) => getExtraStr(r, 'category') },
          { key: 'address', label: 'Alamat / Lokasi Vendor', getValue: (r) => getExtraStr(r, 'address') },
          syncOrderMetric,
          statusOpt,
        ];
      case 'workers':
        return [
          { key: 'code', label: 'Kode Pekerja', getValue: (r) => r.code },
          { key: 'label', label: 'Nama Pekerja', getValue: (r) => r.label },
          { key: 'value', label: 'Skema Upah Default', getValue: (r) => r.value || 'Harian' },
          { key: 'numericValue', label: 'Tarif Default (Rp)', defaultDirection: 'desc', getValue: (r) => Number(r.numericValue) || 0 },
          { key: 'phone', label: 'No. WhatsApp', getValue: (r) => getExtraStr(r, 'phone') },
          syncOrderMetric,
          statusOpt,
        ];
      case 'owners':
        return [
          { key: 'code', label: 'Kode Pemilik', getValue: (r) => r.code },
          { key: 'label', label: 'Nama Pemilik', getValue: (r) => r.label },
          { key: 'value', label: 'Sifat / Skema Kepemilikan', getValue: (r) => r.value || '' },
          { key: 'phone', label: 'Kontak Pemilik', getValue: (r) => getExtraStr(r, 'phone') },
          syncOrderMetric,
          statusOpt,
        ];
      case 'productionCycles':
        return [
          { key: 'code', label: 'Kode Siklus', getValue: (r) => r.code },
          { key: 'label', label: 'Nama Siklus', getValue: (r) => r.label },
          { key: 'startDate', label: 'Tanggal Start Siklus', getValue: (r) => getCycleDateBounds(r).startDate },
          { key: 'cutoffDate', label: 'Tanggal Cutoff Siklus', getValue: (r) => getCycleDateBounds(r).cutoffDate },
          { key: 'value', label: 'Durasi Siklus (Bulan)', defaultDirection: 'desc', getValue: (r) => Number(r.numericValue) || Number(r.value) || 0 },
          { key: 'periodNote', label: 'Catatan Periode / Kumbung', getValue: (r) => r.value || '' },
          syncOrderMetric,
          statusOpt,
        ];
      case 'products':
        return [
          { key: 'code', label: 'Kode Produk', getValue: (r) => r.code },
          { key: 'label', label: 'Nama Produk', getValue: (r) => r.label },
          { key: 'unit', label: 'Satuan', getValue: (r) => r.value || 'KG' },
          { key: 'value', label: 'Harga Standar (Rp)', defaultDirection: 'desc', getValue: (r) => Number(r.numericValue) || 0 },
          { key: 'defaultCycle', label: 'Siklus Default', getValue: (r) => getExtraStr(r, 'defaultCycle') },
          syncOrderMetric,
          statusOpt,
        ];
      case 'paymentStatuses':
        return [
          { key: 'code', label: 'Kode Status', getValue: (r) => r.code },
          { key: 'label', label: 'Nama Status Pembayaran', getValue: (r) => r.label },
          { key: 'value', label: 'Keterangan / Nilai Tambahan', getValue: (r) => r.value || '' },
          syncOrderMetric,
          statusOpt,
        ];
      case 'paymentMethods':
        return [
          { key: 'code', label: 'Kode Metode', getValue: (r) => r.code },
          { key: 'label', label: 'Nama Metode Pembayaran', getValue: (r) => r.label },
          { key: 'value', label: 'Akun Kas / Bank Terkait', getValue: (r) => r.value || '' },
          syncOrderMetric,
          statusOpt,
        ];
      default:
        return [
          { key: 'group', label: 'Grup Parameter', getValue: (r) => r.group },
          { key: 'code', label: 'Kode', getValue: (r) => r.code },
          { key: 'label', label: 'Nama / Label', getValue: (r) => r.label },
          { key: 'value', label: 'Keterangan / Nilai Tambahan', getValue: (r) => r.value || '' },
          statusOpt,
        ];
    }
  }, [tab, usageMetrics]);

  return (
    <div className="space-y-6">
      {/* Live 5-Section System Integration Overview */}
      <div className="ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31] rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#10241C] dark:text-[#ECF3EE]">
              Sub-Menu Master Data Terintegrasi
            </h2>
            <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
              Perubahan data otomatis tersinkronisasi ke{' '}
              <span className="font-semibold text-[#0C3B2E] dark:text-[#6D9773]">
                {activeTabInfo.syncTarget}
              </span>
              .
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-1 rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] text-[11px] font-semibold text-[#0C3B2E] dark:text-[#9EC5A5] tabular-nums">
              Cakupan Sinkronisasi: {masterIntegration.syncCoveragePct}%
            </span>
            {canCreate && (
              <button
                type="button"
                onClick={openAddSubmenu}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#0C3B2E]/30 dark:border-[#6D9773]/40 bg-[#F6F8F6] dark:bg-[#122A21] text-[#0C3B2E] dark:text-[#9EC5A5] text-xs font-semibold hover:bg-[#EDF2EE] dark:hover:bg-[#19382C]"
              >
                <Plus className="w-3.5 h-3.5" />
                Sub-Menu Baru
              </button>
            )}
            {tab === 'otherParams' && (
              <div className="min-w-[210px]">
                <SearchableSelect
                  ariaLabel="Filter grup parameter"
                  value={groupFilter}
                  onChange={(val) => setGroupFilter(val)}
                  searchPlaceholder="Cari grup parameter..."
                  options={[
                    { value: '', label: `Semua Grup Parameter (${otherParamsList.length})` },
                    ...OTHER_PARAM_GROUPS.map((g) => ({ value: g, label: g })),
                  ]}
                  className="w-full px-3 py-1.5 rounded-xl text-xs bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px]">
          {SYSTEM_SYNC_SECTIONS.map((sec) => {
            const customCnt = masterIntegration.customSubmenusForSection(sec).length;
            return (
              <div
                key={sec}
                className="px-2.5 py-1.5 rounded-xl bg-[#F6F8F6]/80 dark:bg-[#122A21]/80 border border-[#DCE5DE]/70 dark:border-[#1E3D31] flex items-center justify-between gap-1"
              >
                <span className="font-semibold text-[#10241C] dark:text-[#ECF3EE] truncate">{sec}</span>
                <span className="text-[10px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums shrink-0">
                  {customCnt > 0 ? `+${customCnt} kustom` : 'Aktif'}
                </span>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {tabs.map((t) => {
            const Icon = t.icon;
            const selected = tab === t.id;
            return (
              <motion.button
                key={t.id}
                type="button"
                whileTap={{ scale: 0.96 }}
                transition={IOS_SPRING_SNAPPY}
                onClick={() => {
                  setTab(t.id);
                  setGroupFilter('');
                }}
                className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                  selected
                    ? 'text-white dark:text-[#07130F] border-[#0C3B2E] dark:border-[#6D9773]'
                    : 'bg-[#F6F8F6]/80 dark:bg-[#122A21]/80 text-[#4A6357] dark:text-[#98B4A6] border-[#DCE5DE] dark:border-[#1E3D31] hover:border-[#0C3B2E]/40'
                }`}
              >
                {selected && (
                  <motion.span
                    layoutId="master-tab-pill"
                    transition={IOS_SPRING_SNAPPY}
                    className="absolute inset-0 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773]"
                  />
                )}
                <Icon className="relative z-10 w-3.5 h-3.5 shrink-0" />
                <span className="relative z-10">{t.label}</span>
                <span
                  className={`relative z-10 px-1.5 py-0.5 rounded-md text-[10px] font-semibold tabular-nums ${
                    selected
                      ? 'bg-white/20 text-white dark:bg-[#07130F]/15 dark:text-[#07130F]'
                      : 'bg-[#E3ECE5] dark:bg-[#1A352A] text-[#10241C] dark:text-[#ECF3EE]'
                  }`}
                >
                  {t.count}
                </span>
              </motion.button>
            );
          })}
        </div>
      </div>

      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
          Menampilkan <span className="font-semibold text-[#10241C] dark:text-[#ECF3EE]">{activeTabInfo.label}</span>{' '}
          ({activeTabInfo.count} entri)
          {activeCustomSubmenu && (
            <span className="ml-2 px-2 py-0.5 rounded-md bg-[#EDF2EE] dark:bg-[#122A21] text-[11px] font-medium text-[#0C3B2E] dark:text-[#9EC5A5]">
              {activeCustomSubmenu.usageCount} data terdeteksi menggunakan sub-menu ini
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {activeCustomSubmenu && (
            <>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => openEditSubmenu(activeCustomSubmenu.submenu)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                >
                  <Edit2 className="w-3.5 h-3.5" />
                  Edit Sub-Menu
                </button>
              )}
              {canDelete && (
                <button
                  type="button"
                  onClick={() =>
                    setDeleteSubmenuTarget({
                      id: activeCustomSubmenu.submenu.id,
                      label: activeCustomSubmenu.submenu.label,
                      itemGroup: activeCustomSubmenu.submenu.itemGroup,
                      itemCount: activeCustomSubmenu.items.length,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#B42318]/40 text-[#B42318] text-xs font-medium hover:bg-[#B42318]/10"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Hapus Sub-Menu
                </button>
              )}
            </>
          )}

          {tab === 'investors' && canEditInvestor && (
            <button
              type="button"
              disabled={saving}
              onClick={handleNormalizeOwnershipFromCapital}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium whitespace-nowrap shrink-0 hover:bg-[#EDF2EE] dark:hover:bg-[#122A21] disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Sinkronkan Porsi % Otomatis
            </button>
          )}

          {tab === 'operationalParams' && canEdit && (
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveAllOperationalParams}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Menyimpan...' : 'Simpan & Sinkronkan Semua Parameter'}
            </button>
          )}

          {tab === 'accounts' && canCreate && (
            <button
              type="button"
              onClick={openAddAccount}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Rekening COA
            </button>
          )}

          {tab === 'investors' && canCreateInvestor && (
            <button
              type="button"
              onClick={openAddInvestor}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Pemodal / Investor
            </button>
          )}

          {tab !== 'accounts' && tab !== 'investors' && tab !== 'operationalParams' && canCreate && (
            <button
              type="button"
              onClick={openAddItem}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah {activeTabInfo.label.replace(/^Data /, '')}
            </button>
          )}
        </div>
      </div>

      {/* Dedicated View: Parameter Operasional (Suhu, Kelembapan, Tarif Upah, Ambang Kualitas Baglog) */}
      {tab === 'operationalParams' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {OPERATIONAL_PARAM_DEFS.map((def) => {
              const matched = opParamsList.find(
                (m) => m.code === def.code || m.extra?.settingKey === def.settingKey
              );
              const syncedVal = Number(
                matched?.numericValue ?? settings[def.settingKey] ?? def.defaultValue
              );
              const draftVal = opParamDrafts[def.code] ?? String(syncedVal);
              const isDirty = Number(draftVal) !== syncedVal;
              return (
                <div
                  key={def.code}
                  className="ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31] rounded-2xl p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] tabular-nums px-2 py-0.5 rounded-md bg-[#EDF2EE] dark:bg-[#122A21] text-[#0C3B2E] dark:text-[#9EC5A5]">
                        {def.code}
                      </span>
                      <h3 className="text-sm font-bold text-[#10241C] dark:text-[#ECF3EE] mt-1">
                        {def.label}
                      </h3>
                      <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                        Terintegrasi: {def.syncedModules}
                      </p>
                    </div>
                    <span className="text-xs tabular-nums font-semibold text-[#0C3B2E] dark:text-[#9EC5A5] whitespace-nowrap">
                      {def.settingKey === 'harvestWageRatePerKg'
                        ? formatIDR(syncedVal)
                        : `${syncedVal} ${def.unit}`}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      step={def.step}
                      min="0"
                      disabled={!canEdit}
                      value={draftVal}
                      onChange={(e) =>
                        setOpParamDrafts((prev) => ({ ...prev, [def.code]: e.target.value }))
                      }
                      className="flex-1 px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-sm tabular-nums disabled:opacity-60"
                    />
                    <span className="text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] w-16 text-center">
                      {def.unit}
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        disabled={saving || !isDirty}
                        onClick={() => handleSaveOperationalParam(def, draftVal)}
                        className="px-3.5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                      >
                        Simpan
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : tab === 'investors' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              label="Investor Aktif"
              value={`${investorSummary.count} Pemodal`}
              subtext={`Total terdaftar ${investors.length} pemodal`}
            />
            <StatCard
              label="Modal Disepakati"
              value={formatIDR(investorSummary.totalAgreed)}
              tone="neutral"
            />
            <StatCard
              label="Modal Aktual Disetor"
              value={formatIDR(investorSummary.totalActual)}
              tone="positive"
            />
            <StatCard
              label="Total Baglog & Porsi"
              value={`${formatNumber(investorSummary.totalBaglog, 0)} Baglog`}
              subtext={`Akumulasi Porsi: ${formatNumber(investorSummary.totalOwnershipPct, 2)}%`}
              tone="gold"
            />
          </div>

          <DataTable
            data={investors}
            searchPlaceholder="Cari nama atau email pemodal / investor..."
            searchFilter={(r, q) =>
              [r.name, r.email, r.effectiveDate].some((v) => (v || '').toLowerCase().includes(q))
            }
            sortOptions={[
              { key: 'name', label: 'Nama Pemodal / Investor', getValue: (r) => r.name },
              { key: 'email', label: 'Email', getValue: (r) => r.email || '' },
              { key: 'effectiveDate', label: 'Tanggal Efektif', defaultDirection: 'desc', getValue: (r) => r.effectiveDate || '' },
              { key: 'agreedCapital', label: 'Modal Disepakati', defaultDirection: 'desc', getValue: (r) => toIDR(r.agreedCapital) },
              { key: 'actualCapital', label: 'Modal Aktual Disetor', defaultDirection: 'desc', getValue: (r) => toIDR(r.actualCapital) },
              { key: 'baglogCount', label: 'Jumlah Baglog', defaultDirection: 'desc', getValue: (r) => Number(r.baglogCount) || 0 },
              { key: 'weights', label: 'Kepemilikan (%)', defaultDirection: 'desc', getValue: (r) => Number(r.ownershipPct) || 0 },
              { key: 'opexWeightPct', label: 'Bobot OPEX (%)', defaultDirection: 'desc', getValue: (r) => Number(r.opexWeightPct) || 0 },
              { key: 'capexWeightPct', label: 'Bobot CAPEX (%)', defaultDirection: 'desc', getValue: (r) => Number(r.capexWeightPct) || 0 },
              {
                key: 'linked',
                label: 'Mutasi & Penjualan Tersinkron',
                defaultDirection: 'desc',
                getValue: (r) => {
                  const st = usageMetrics.investorStats.get(r.id);
                  return (st?.capitalLogs || 0) + (st?.linkedSales || 0);
                },
              },
              { key: 'active', label: 'Status Investor', defaultDirection: 'desc', getValue: (r) => Boolean(r.active) },
            ]}
            columns={[
              {
                key: 'name',
                header: 'Pemodal / Investor',
                sortValue: (r) => r.name,
                render: (r) => (
                  <div>
                    <p className="font-semibold text-xs text-[#10241C] dark:text-[#ECF3EE]">{r.name}</p>
                    <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                      {r.email || 'Tanpa email'} · Efektif {r.effectiveDate}
                    </p>
                  </div>
                ),
              },
              {
                key: 'agreedCapital',
                header: 'Modal Disepakati',
                align: 'right',
                sortValue: (r) => toIDR(r.agreedCapital),
                defaultSortDirection: 'desc',
                render: (r) => <span className="text-xs tabular-nums">{formatIDR(r.agreedCapital)}</span>,
              },
              {
                key: 'actualCapital',
                header: 'Modal Aktual',
                align: 'right',
                sortValue: (r) => toIDR(r.actualCapital),
                defaultSortDirection: 'desc',
                render: (r) => (
                  <span className="text-xs font-semibold tabular-nums">
                    {formatIDR(r.actualCapital)}
                  </span>
                ),
              },
              {
                key: 'baglogCount',
                header: 'Baglog',
                align: 'right',
                sortValue: (r) => Number(r.baglogCount) || 0,
                defaultSortDirection: 'desc',
                render: (r) => <span className="text-xs tabular-nums">{formatNumber(r.baglogCount, 0)}</span>,
              },
              {
                key: 'weights',
                header: 'Porsi / OPEX / CAPEX',
                align: 'right',
                sortValue: (r) => Number(r.ownershipPct) || 0,
                defaultSortDirection: 'desc',
                render: (r) => (
                  <span className="text-xs tabular-nums">
                    {formatNumber(r.ownershipPct, 2)}% · {formatNumber(r.opexWeightPct, 2)}% ·{' '}
                    {formatNumber(r.capexWeightPct, 2)}%
                  </span>
                ),
              },
              {
                key: 'linked',
                header: 'Tersinkron',
                sortValue: (r) => {
                  const st = usageMetrics.investorStats.get(r.id);
                  return (st?.capitalLogs || 0) + (st?.linkedSales || 0);
                },
                defaultSortDirection: 'desc',
                render: (r) => {
                  const st = usageMetrics.investorStats.get(r.id);
                  return (
                    <span className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums">
                      {st?.capitalLogs || 0} mutasi · {st?.linkedSales || 0} penjualan
                    </span>
                  );
                },
              },
              {
                key: 'active',
                header: 'Status',
                sortValue: (r) => Boolean(r.active),
                defaultSortDirection: 'desc',
                render: (r) => (
                  <span
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                      r.active
                        ? 'bg-[#6D9773]/20 text-[#0C3B2E] dark:text-[#9EC5A5]'
                        : 'bg-gray-200 dark:bg-gray-800 text-gray-500'
                    }`}
                  >
                    {r.active ? 'Aktif' : 'Nonaktif'}
                  </span>
                ),
              },
              {
                key: 'actions',
                header: 'Aksi',
                render: (r) => (
                  <div className="flex items-center gap-1">
                    {canEditInvestor && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditInvestor(r)}
                          className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                          title="Edit Pemodal"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleActive('investors', r.id, r.active, r.name)}
                          className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                          title={r.active ? 'Nonaktifkan' : 'Aktifkan'}
                        >
                          <Power className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    {canDeleteInvestor && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget({ col: 'investors', id: r.id, label: r.name })}
                        className="p-1.5 rounded-lg hover:bg-[#B42318]/10 text-[#B42318]"
                        title="Hapus"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </div>
      ) : tab === 'accounts' ? (
        <DataTable
          data={accounts}
          searchPlaceholder="Cari kode atau nama rekening COA..."
          searchFilter={(r, q) =>
            [r.code, r.name, r.type].some((v) => v.toLowerCase().includes(q))
          }
          sortOptions={[
            { key: 'code', label: 'Kode Akun', getValue: (r) => r.code },
            { key: 'name', label: 'Nama Rekening', getValue: (r) => r.name },
            { key: 'type', label: 'Tipe Akun', getValue: (r) => r.type },
            { key: 'normalBalance', label: 'Saldo Normal', getValue: (r) => r.normalBalance },
            { key: 'active', label: 'Status Akun', defaultDirection: 'desc', getValue: (r) => Boolean(r.active) },
          ]}
          columns={[
            {
              key: 'code',
              header: 'Kode',
              sortValue: (r) => r.code,
              render: (r) => <span className="tabular-nums text-xs font-semibold">{r.code}</span>,
            },
            {
              key: 'name',
              header: 'Nama Rekening',
              sortValue: (r) => r.name,
              render: (r) => <span className="font-medium text-xs">{r.name}</span>,
            },
            {
              key: 'type',
              header: 'Tipe Akun',
              sortValue: (r) => r.type,
              render: (r) => (
                <span className="px-2 py-0.5 rounded-md text-[11px] bg-[#EDF2EE] dark:bg-[#122A21]">
                  {r.type}
                </span>
              ),
            },
            {
              key: 'normalBalance',
              header: 'Saldo Normal',
              sortValue: (r) => r.normalBalance,
              render: (r) => <span className="text-xs">{r.normalBalance}</span>,
            },
            {
              key: 'active',
              header: 'Status',
              sortValue: (r) => Boolean(r.active),
              defaultSortDirection: 'desc',
              render: (r) => (
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                    r.active
                      ? 'bg-[#6D9773]/20 text-[#0C3B2E] dark:text-[#9EC5A5]'
                      : 'bg-gray-200 dark:bg-gray-800 text-gray-500'
                  }`}
                >
                  {r.active ? 'Aktif' : 'Nonaktif'}
                </span>
              ),
            },
            {
              key: 'actions',
              header: 'Aksi',
              render: (r) => (
                <div className="flex items-center gap-1">
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditAccount(r)}
                        className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                        title="Edit"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleActive('accounts', r.id, r.active, r.name)}
                        className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                        title={r.active ? 'Nonaktifkan' : 'Aktifkan'}
                      >
                        <Power className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() =>
                        setDeleteTarget({ col: 'accounts', id: r.id, label: `${r.code} ${r.name}` })
                      }
                      className="p-1.5 rounded-lg hover:bg-[#B42318]/10 text-[#B42318]"
                      title="Hapus"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ),
            },
          ]}
        />
      ) : (
        <DataTable
          key={tab}
          data={activeList}
          searchPlaceholder={`Cari kode atau nama di ${activeTabInfo.label}...`}
          searchFilter={(r, q) =>
            [
              r.group,
              r.code,
              r.label,
              r.value || '',
              getExtraStr(r, 'address'),
              getExtraStr(r, 'email'),
              getExtraStr(r, 'buyerType'),
              getExtraStr(r, 'category'),
            ].some((v) => v.toLowerCase().includes(q))
          }
          sortOptions={masterSortOptions}
          columns={[
            ...(tab === 'otherParams'
              ? [
                  {
                    key: 'group',
                    header: 'Grup',
                    sortValue: (r: MasterDataItem) => r.group,
                    render: (r: MasterDataItem) => (
                      <span className="px-2 py-0.5 rounded-md text-[11px] bg-[#EDF2EE] dark:bg-[#122A21] font-medium">
                        {r.group}
                      </span>
                    ),
                  },
                ]
              : []),
            {
              key: 'code',
              header: 'Kode',
              sortValue: (r) => r.code,
              render: (r) => <span className="tabular-nums text-xs font-semibold">{r.code}</span>,
            },
            {
              key: 'label',
              sortValue: (r) => r.label,
              header:
                tab === 'customers'
                  ? 'Nama Pelanggan'
                  : tab === 'vendors'
                    ? 'Nama Vendor'
                    : tab === 'workers'
                      ? 'Nama Pekerja'
                      : tab === 'owners'
                        ? 'Nama Pemilik'
                        : tab === 'productionCycles'
                          ? 'Nama Siklus'
                          : tab === 'products'
                            ? 'Nama Produk'
                            : 'Nama / Label',
              render: (r) => {
                const buyerTypeVal = getExtraStr(r, 'buyerType');
                const addressVal = getExtraStr(r, 'address');
                const emailVal = getExtraStr(r, 'email');
                const categoryVal = getExtraStr(r, 'category');
                const phoneVal = getExtraStr(r, 'phone');
                const defaultCycleVal = getExtraStr(r, 'defaultCycle');
                return (
                  <div>
                    <p className="font-semibold text-xs text-[#10241C] dark:text-[#ECF3EE]">{r.label}</p>
                    {tab === 'customers' && (buyerTypeVal || addressVal || emailVal) && (
                      <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                        {[buyerTypeVal, emailVal, addressVal].filter(Boolean).join(' · ')}
                      </p>
                    )}
                    {tab === 'vendors' && (categoryVal || addressVal) && (
                      <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                        {[categoryVal, addressVal].filter(Boolean).join(' · ')}
                      </p>
                    )}
                    {tab === 'workers' && phoneVal && (
                      <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">WA: {phoneVal}</p>
                    )}
                    {tab === 'products' && defaultCycleVal && (
                      <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                        Siklus Default: {defaultCycleVal}
                      </p>
                    )}
                    {tab === 'productionCycles' && (() => {
                      const bounds = getCycleDateBounds(r);
                      const defs = getCycleCutoffDefaults(r);
                      const days = computeCycleDaysCount(bounds.startDate, bounds.cutoffDate);
                      return (
                        <div className="mt-1 space-y-1">
                          {(bounds.startDate || bounds.cutoffDate) && (
                            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums">
                              Periode: {bounds.startDate || '?'} s/d {bounds.cutoffDate || '?'}
                              {days > 0 ? ` (${days} hari)` : ''}
                            </p>
                          )}
                          <div className="flex flex-wrap gap-1">
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${defs.includeOpex ? 'bg-[#6D9773]/20 text-[#0C3B2E] dark:text-[#9EC5A5]' : 'bg-gray-200 dark:bg-gray-800 text-gray-500 line-through'}`}>
                              OPEX
                            </span>
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${defs.includeCapex ? 'bg-[#6D9773]/20 text-[#0C3B2E] dark:text-[#9EC5A5]' : 'bg-gray-200 dark:bg-gray-800 text-gray-500 line-through'}`}>
                              CAPEX
                            </span>
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${defs.includeZakat ? 'bg-[#BB8A52]/20 text-[#8F6532] dark:text-[#E1BA88]' : 'bg-gray-200 dark:bg-gray-800 text-gray-500 line-through'}`}>
                              Zakat
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                );
              },
            },
            {
              key: 'value',
              sortValue: (r) =>
                tab === 'workers' || tab === 'products'
                  ? Number(r.numericValue) || 0
                  : tab === 'productionCycles'
                    ? Number(r.numericValue) || Number(r.value) || 0
                    : r.value || '',
              defaultSortDirection:
                tab === 'workers' || tab === 'products' || tab === 'productionCycles' ? 'desc' : 'asc',
              header:
                tab === 'customers'
                  ? 'WhatsApp / Kontak'
                  : tab === 'vendors'
                    ? 'Kontak / WA'
                    : tab === 'workers'
                      ? 'Skema & Tarif'
                      : tab === 'products'
                        ? 'Satuan & Harga'
                        : tab === 'productionCycles'
                          ? 'Durasi & Periode'
                          : tab === 'paymentMethods'
                            ? 'Akun Kas Terkait'
                            : tab === 'owners'
                              ? 'Sifat / Skema'
                              : 'Detail / Keterangan',
              render: (r) => {
                if (tab === 'workers') {
                  return (
                    <span className="text-xs tabular-nums">
                      {r.value || 'Harian'} · {formatIDR(r.numericValue || 0)}
                    </span>
                  );
                }
                if (tab === 'products') {
                  return (
                    <span className="text-xs tabular-nums">
                      {r.value || 'KG'} · {formatIDR(r.numericValue || 0)}
                    </span>
                  );
                }
                if (tab === 'productionCycles') {
                  const bounds = getCycleDateBounds(r);
                  const days = computeCycleDaysCount(bounds.startDate, bounds.cutoffDate);
                  return (
                    <div className="space-y-0.5">
                      <span className="text-xs tabular-nums block">
                        {Number(r.numericValue) || Number(r.value) || 3} Bulan
                        {r.value && Number.isNaN(Number(r.value)) ? ` (${r.value})` : ''}
                      </span>
                      {(bounds.startDate || bounds.cutoffDate) && (
                        <span className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums block">
                          {bounds.startDate || '-'} → {bounds.cutoffDate || '-'}{days > 0 ? ` · ${days}h` : ''}
                        </span>
                      )}
                    </div>
                  );
                }
                return (
                  <span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
                    {r.value || '-'}
                  </span>
                );
              },
            },
            {
              key: 'linked',
              header: 'Tersinkron di Sistem',
              sortValue: (r) => masterSortOptions.find((o) => o.key === 'linked')?.getValue(r) ?? 0,
              defaultSortDirection: 'desc',
              render: (r) => {
                const k = r.label.trim().toLowerCase();
                if (tab === 'customers') {
                  const st = usageMetrics.customerStats.get(k);
                  return (
                    <span className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums">
                      {st?.count || 0} order/inv · {formatIDR(st?.total || 0)}
                    </span>
                  );
                }
                if (tab === 'vendors') {
                  const st = usageMetrics.vendorStats.get(k);
                  return (
                    <span className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums">
                      {st?.count || 0} trx · {formatIDR(st?.total || 0)}
                    </span>
                  );
                }
                if (tab === 'workers') {
                  const st = usageMetrics.workerStats.get(k);
                  return (
                    <span className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums">
                      {st?.attCount || 0} absensi · {formatIDR(st?.paidTotal || 0)}
                    </span>
                  );
                }
                if (tab === 'owners') {
                  const st = usageMetrics.ownerStats.get(k);
                  return (
                    <span className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums">
                      {st?.salesCount || 0} jual · {st?.opexCount || 0} OPEX
                    </span>
                  );
                }
                if (tab === 'productionCycles') {
                  const st = usageMetrics.cycleStats.get(r.code);
                  return (
                    <span className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums">
                      {formatNumber(st?.harvestKg || 0, 1)} KG · {st?.trxCount || 0} trx
                    </span>
                  );
                }
                if (tab === 'products') {
                  const st = usageMetrics.productStats.get(k);
                  return (
                    <span className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums">
                      {formatNumber(st?.kg || 0, 1)} {r.value || 'KG'} · {formatIDR(st?.total || 0)}
                    </span>
                  );
                }
                if (tab === 'paymentStatuses') {
                  const cnt = usageMetrics.statusStats.get(k) || 0;
                  return (
                    <span className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums">
                      {cnt} transaksi & invoice
                    </span>
                  );
                }
                if (tab === 'paymentMethods') {
                  const cnt = usageMetrics.methodStats.get(k) || 0;
                  return (
                    <span className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums">
                      {cnt} pembayaran tercatat
                    </span>
                  );
                }
                return <span className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">Aktif di formulir</span>;
              },
            },
            {
              key: 'active',
              header: 'Status',
              sortValue: (r) => r.active !== false,
              defaultSortDirection: 'desc',
              render: (r) => (
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${
                    r.active !== false
                      ? 'bg-[#6D9773]/20 text-[#0C3B2E] dark:text-[#9EC5A5]'
                      : 'bg-gray-200 dark:bg-gray-800 text-gray-500'
                  }`}
                >
                  {r.active !== false ? 'Aktif' : 'Nonaktif'}
                </span>
              ),
            },
            {
              key: 'actions',
              header: 'Aksi',
              render: (r) => (
                <div className="flex items-center gap-1">
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        onClick={() => openEditItem(r)}
                        className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                        title="Edit & Sinkronkan"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleToggleActive(targetCollection, r.id, r.active !== false, r.label)
                        }
                        className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                        title={r.active !== false ? 'Nonaktifkan' : 'Aktifkan'}
                      >
                        <Power className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => setDeleteTarget({ col: targetCollection, id: r.id, label: r.label })}
                      className="p-1.5 rounded-lg hover:bg-[#B42318]/10 text-[#B42318]"
                      title="Hapus"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}

      {/* Modal: Master Data / Customers / Vendors / Workers / Owners / Cycles / Products / Status / Method */}
      <Modal
        open={itemModalOpen}
        onClose={() => setItemModalOpen(false)}
        title={itemForm.id ? `Edit ${activeTabInfo.label}` : `Tambah ${activeTabInfo.label}`}
        subtitle="Saat nama/kode diubah, transaksi & fitur yang terkait ikut diperbarui otomatis."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveItem} className="space-y-4 text-sm">
          {tab === 'otherParams' && (
            <div>
              <label className="block text-xs font-medium mb-1">Grup Parameter</label>
              <SearchableSelect
                ariaLabel="Grup parameter"
                value={itemForm.group}
                onChange={(val) => setItemForm({ ...itemForm, group: val })}
                searchPlaceholder="Cari grup parameter..."
                options={OTHER_PARAM_GROUPS.map((g) => ({ value: g, label: g }))}
              />
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">
                {tab === 'productionCycles' ? 'Kode Siklus *' : 'Kode *'}
              </label>
              <input
                type="text"
                required
                value={itemForm.code}
                onChange={(e) => setItemForm({ ...itemForm, code: e.target.value })}
                placeholder={tab === 'productionCycles' ? 'SIKLUS_2' : 'KODE_01'}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                {tab === 'customers'
                  ? 'Nama Pelanggan *'
                  : tab === 'vendors'
                    ? 'Nama Vendor *'
                    : tab === 'workers'
                      ? 'Nama Pekerja *'
                      : tab === 'owners'
                        ? 'Nama Pemilik *'
                        : tab === 'productionCycles'
                          ? 'Nama Siklus *'
                          : tab === 'products'
                            ? 'Nama Produk *'
                            : 'Nama / Label *'}
              </label>
              <input
                type="text"
                required
                value={itemForm.label}
                onChange={(e) => setItemForm({ ...itemForm, label: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
          </div>

          {/* Contextual Fields per Sub-Menu */}
          {tab === 'customers' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Nomor WhatsApp / Kontak</label>
                  <input
                    type="text"
                    value={itemForm.value}
                    onChange={(e) => setItemForm({ ...itemForm, value: e.target.value })}
                    placeholder="0812..."
                    className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Jenis Pembeli Default</label>
                  <SearchableSelect
                    ariaLabel="Jenis pembeli default"
                    value={itemForm.extraBuyerType}
                    onChange={(val) => setItemForm({ ...itemForm, extraBuyerType: val })}
                    searchPlaceholder="Cari jenis pembeli..."
                    options={[
                      { value: '', label: '-- Opsional --' },
                      ...buyerTypeOptions.map((bt) => ({ value: bt, label: bt })),
                    ]}
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Email Pelanggan (Opsional)</label>
                  <input
                    type="email"
                    value={itemForm.extraEmail}
                    onChange={(e) => setItemForm({ ...itemForm, extraEmail: e.target.value })}
                    placeholder="pelanggan@contoh.com"
                    className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Alamat Pelanggan</label>
                  <input
                    type="text"
                    value={itemForm.extraAddress}
                    onChange={(e) => setItemForm({ ...itemForm, extraAddress: e.target.value })}
                    placeholder="Alamat pengiriman / penagihan"
                    className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                  />
                </div>
              </div>
            </div>
          )}

          {tab === 'vendors' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Kontak / WhatsApp Vendor</label>
                  <input
                    type="text"
                    value={itemForm.value}
                    onChange={(e) => setItemForm({ ...itemForm, value: e.target.value })}
                    placeholder="0812..."
                    className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Kategori Pembelian Utama</label>
                  <SearchableSelect
                    ariaLabel="Kategori pembelian utama"
                    value={itemForm.extraCategory}
                    onChange={(val) => setItemForm({ ...itemForm, extraCategory: val })}
                    searchPlaceholder="Cari kategori..."
                    options={[
                      { value: '', label: '-- Opsional --' },
                      ...vendorCategoryOptions.map((c) => ({ value: c, label: c })),
                    ]}
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Alamat / Lokasi Vendor</label>
                <input
                  type="text"
                  value={itemForm.extraAddress}
                  onChange={(e) => setItemForm({ ...itemForm, extraAddress: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
              </div>
            </div>
          )}

          {tab === 'workers' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Skema Upah Default</label>
                <SearchableSelect
                  ariaLabel="Skema upah default"
                  value={itemForm.value === 'Per KG' ? 'Per KG' : 'Harian'}
                  onChange={(val) => setItemForm({ ...itemForm, value: val })}
                  searchPlaceholder="Cari skema..."
                  options={[
                    { value: 'Harian', label: 'Harian' },
                    { value: 'Per KG', label: 'Per KG' },
                  ]}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Tarif Default (Rp)</label>
                <input
                  type="number"
                  min="0"
                  value={itemForm.numericValue}
                  onChange={(e) => setItemForm({ ...itemForm, numericValue: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">No. WhatsApp</label>
                <input
                  type="text"
                  value={itemForm.extraPhone}
                  onChange={(e) => setItemForm({ ...itemForm, extraPhone: e.target.value })}
                  placeholder="08..."
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
              </div>
            </div>
          )}

          {tab === 'owners' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Sifat / Skema Kepemilikan</label>
                <SearchableSelect
                  ariaLabel="Sifat kepemilikan"
                  value={itemForm.value || 'Mitra Titip Jual'}
                  onChange={(val) => setItemForm({ ...itemForm, value: val })}
                  searchPlaceholder="Cari skema..."
                  options={[
                    { value: 'Internal (Tiramo Farm)', label: 'Internal (Tiramo Farm)' },
                    { value: 'Mitra Titip Jual', label: 'Mitra Titip Jual' },
                    { value: 'Kumbung Mitra', label: 'Kumbung Mitra' },
                  ]}
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Kontak Pemilik</label>
                <input
                  type="text"
                  value={itemForm.extraPhone}
                  onChange={(e) => setItemForm({ ...itemForm, extraPhone: e.target.value })}
                  placeholder="0812..."
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
              </div>
            </div>
          )}

          {tab === 'productionCycles' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Tanggal Start Siklus</label>
                  <input
                    type="date"
                    value={itemForm.extraStartDate}
                    onChange={(e) => setItemForm({ ...itemForm, extraStartDate: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Tanggal Cutoff Siklus</label>
                  <input
                    type="date"
                    value={itemForm.extraCutoffDate}
                    min={itemForm.extraStartDate || undefined}
                    onChange={(e) => setItemForm({ ...itemForm, extraCutoffDate: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                  />
                </div>
              </div>

              {itemForm.extraStartDate && itemForm.extraCutoffDate && (
                <div className="px-3 py-2 rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] text-[11px] text-[#0C3B2E] dark:text-[#9EC5A5] flex items-center justify-between">
                  <span>Rentang Periode Aktif Siklus</span>
                  <span className="font-semibold tabular-nums">
                    {computeCycleDaysCount(itemForm.extraStartDate, itemForm.extraCutoffDate)} hari
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium mb-1">Durasi Siklus (Bulan) *</label>
                  <input
                    type="number"
                    min="1"
                    max="24"
                    required
                    value={itemForm.numericValue}
                    onChange={(e) => setItemForm({ ...itemForm, numericValue: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1">Catatan Periode / Kumbung</label>
                  <input
                    type="text"
                    value={itemForm.value}
                    onChange={(e) => setItemForm({ ...itemForm, value: e.target.value })}
                    placeholder="Misal: Jan - Mar 2026"
                    className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] space-y-2.5">
                <p className="text-xs font-semibold text-[#10241C] dark:text-[#ECF3EE]">
                  Default Ceklis Cut Off / Profit Sharing Siklus Ini
                </p>
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
                      Ikutsertakan Pengeluaran OPEX
                    </span>
                    <SpringSwitch
                      checked={itemForm.extraIncludeOpex}
                      onChange={(next) => setItemForm({ ...itemForm, extraIncludeOpex: next })}
                      ariaLabel="Default Ikutsertakan OPEX"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
                      Ikutsertakan Penyusutan CAPEX
                    </span>
                    <SpringSwitch
                      checked={itemForm.extraIncludeCapex}
                      onChange={(next) => setItemForm({ ...itemForm, extraIncludeCapex: next })}
                      ariaLabel="Default Ikutsertakan CAPEX"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
                      Ikutsertakan Potongan Zakat
                    </span>
                    <SpringSwitch
                      checked={itemForm.extraIncludeZakat}
                      onChange={(next) => setItemForm({ ...itemForm, extraIncludeZakat: next })}
                      ariaLabel="Default Ikutsertakan Zakat"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'products' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium mb-1">Satuan *</label>
                <input
                  type="text"
                  required
                  value={itemForm.value}
                  onChange={(e) => setItemForm({ ...itemForm, value: e.target.value })}
                  placeholder="KG / Pcs / Pack"
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Harga Standar (Rp)</label>
                <input
                  type="number"
                  min="0"
                  value={itemForm.numericValue}
                  onChange={(e) => setItemForm({ ...itemForm, numericValue: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Siklus Default</label>
                <SearchableSelect
                  ariaLabel="Siklus default produk"
                  value={itemForm.extraDefaultCycle}
                  onChange={(val) => setItemForm({ ...itemForm, extraDefaultCycle: val })}
                  searchPlaceholder="Cari siklus..."
                  options={[
                    { value: '', label: '-- Bebas --' },
                    ...cycles.map((c) => ({ value: c.code, label: c.label })),
                  ]}
                />
              </div>
            </div>
          )}

          {tab === 'paymentMethods' && (
            <div>
              <label className="block text-xs font-medium mb-1">Akun Kas / Bank Terkait di Jurnal Umum</label>
              <SearchableSelect
                ariaLabel="Akun kas atau bank terkait"
                value={itemForm.value || '1102 - Bank Tiramo'}
                onChange={(val) => setItemForm({ ...itemForm, value: val })}
                searchPlaceholder="Cari akun kas / bank..."
                options={[
                  { value: '1101 - Kas Tunai', label: '1101 - Kas Tunai' },
                  {
                    value: '1102 - Bank Tiramo',
                    label: '1102 - Bank Tiramo (Rekening / E-Wallet / QRIS)',
                  },
                ]}
              />
            </div>
          )}

          {(tab === 'paymentStatuses' || tab === 'otherParams' || Boolean(activeCustomSubmenu)) && (
            <div>
              <label className="block text-xs font-medium mb-1">Keterangan / Nilai Tambahan</label>
              <input
                type="text"
                value={itemForm.value}
                onChange={(e) => setItemForm({ ...itemForm, value: e.target.value })}
                placeholder="Opsional"
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
          )}

          <div className="flex items-center gap-2">
            <input
              id="md_active"
              type="checkbox"
              checked={itemForm.active}
              onChange={(e) => setItemForm({ ...itemForm, active: e.target.checked })}
              className="w-4 h-4 accent-[#0C3B2E]"
            />
            <label htmlFor="md_active" className="text-xs font-medium">
              Aktif (tampil pada pilihan formulir transaksi, penjualan, invoice & operasional)
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setItemModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : 'Simpan & Sinkronkan'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Pemodal / Investor */}
      <Modal
        open={invModalOpen}
        onClose={() => setInvModalOpen(false)}
        title={invForm.id ? 'Edit Data Pemodal / Investor' : 'Tambah Pemodal / Investor Baru'}
        subtitle="Terhubung langsung dengan Profit Sharing, Kepemilikan Produk, & Alokasi OPEX/CAPEX."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveInvestor} className="space-y-4 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Nama Pemodal / Investor *</label>
              <input
                type="text"
                required
                value={invForm.name}
                onChange={(e) => setInvForm({ ...invForm, name: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Email (Opsional)</label>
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
                min="0"
                required
                value={invForm.agreedCapital}
                onChange={(e) => setInvForm({ ...invForm, agreedCapital: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Modal Aktual Disetor (Rp)</label>
              <input
                type="number"
                min="0"
                required
                value={invForm.actualCapital}
                onChange={(e) => setInvForm({ ...invForm, actualCapital: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Jumlah Baglog</label>
              <input
                type="number"
                min="0"
                value={invForm.baglogCount}
                onChange={(e) => setInvForm({ ...invForm, baglogCount: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal Efektif *</label>
              <input
                type="date"
                required
                value={invForm.effectiveDate}
                onChange={(e) => setInvForm({ ...invForm, effectiveDate: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Kepemilikan (%)</label>
              <input
                type="number"
                step="0.01"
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
                value={invForm.capexWeightPct}
                onChange={(e) => setInvForm({ ...invForm, capexWeightPct: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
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
                Investor Aktif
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
              {saving ? 'Menyimpan...' : 'Simpan & Sinkronkan'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: COA Account */}
      <Modal
        open={accModalOpen}
        onClose={() => setAccModalOpen(false)}
        title={accForm.id ? 'Edit Rekening COA' : 'Tambah Rekening COA'}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveAccount} className="space-y-4 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Kode Akun *</label>
              <input
                type="text"
                required
                value={accForm.code}
                onChange={(e) => setAccForm({ ...accForm, code: e.target.value })}
                placeholder="5106"
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Tipe</label>
              <SearchableSelect
                ariaLabel="Tipe rekening COA"
                value={accForm.type}
                onChange={(val) =>
                  setAccForm({ ...accForm, type: val as AccountRecord['type'] })
                }
                searchPlaceholder="Cari tipe rekening..."
                options={(['Aset', 'Kewajiban', 'Ekuitas', 'Pendapatan', 'Beban'] as const).map((t) => ({
                  value: t,
                  label: t,
                }))}
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Nama Rekening *</label>
            <input
              type="text"
              required
              value={accForm.name}
              onChange={(e) => setAccForm({ ...accForm, name: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Saldo Normal</label>
              <SearchableSelect
                ariaLabel="Saldo normal COA"
                value={accForm.normalBalance}
                onChange={(val) =>
                  setAccForm({
                    ...accForm,
                    normalBalance: val as AccountRecord['normalBalance'],
                  })
                }
                searchPlaceholder="Cari saldo normal..."
                options={[
                  { value: 'Debit', label: 'Debit' },
                  { value: 'Kredit', label: 'Kredit' },
                ]}
              />
            </div>
            <div className="flex items-center gap-2 pt-5">
              <input
                id="acc_active"
                type="checkbox"
                checked={accForm.active}
                onChange={(e) => setAccForm({ ...accForm, active: e.target.checked })}
                className="w-4 h-4 accent-[#0C3B2E]"
              />
              <label htmlFor="acc_active" className="text-xs font-medium">
                Rekening Aktif
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAccModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : 'Simpan Akun'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteConfirm}
        title="Hapus Master Data"
        message={`Hapus permanen "${deleteTarget?.label}"? Untuk data yang sudah dipakai di transaksi/laporan, disarankan menonaktifkan statusnya saja agar histori tetap konsisten.`}
        confirmLabel="Hapus Permanen"
        danger
        loading={saving}
      />

      <ConfirmModal
        open={Boolean(deleteSubmenuTarget)}
        onClose={() => setDeleteSubmenuTarget(null)}
        onConfirm={handleConfirmDeleteSubmenu}
        title="Hapus Sub-Menu Master Data"
        message={`Hapus sub-menu "${deleteSubmenuTarget?.label}" beserta ${deleteSubmenuTarget?.itemCount || 0} item di dalamnya?`}
        confirmLabel="Hapus Sub-Menu"
        danger
        loading={saving}
      />

      {/* Modal: Kelola Sub-Menu Master Data Kustom */}
      <Modal
        open={submenuModalOpen}
        onClose={() => setSubmenuModalOpen(false)}
        title={submenuForm.id ? 'Edit Sub-Menu Master Data' : 'Tambah Sub-Menu Master Data Terintegrasi'}
        subtitle="Sub-menu baru otomatis tersedia di seluruh sektor sistem yang dipilih."
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveSubmenu} className="space-y-4 text-sm">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Kode Sub-Menu *</label>
              <input
                type="text"
                required
                value={submenuForm.code}
                onChange={(e) => setSubmenuForm({ ...submenuForm, code: e.target.value.toUpperCase() })}
                placeholder="SUB_KUMBUNG"
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Nama Sub-Menu *</label>
              <input
                type="text"
                required
                value={submenuForm.label}
                onChange={(e) => setSubmenuForm({ ...submenuForm, label: e.target.value })}
                placeholder="Misal: Daftar Kumbung / Armada"
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Keterangan / Fungsi Sub-Menu</label>
            <input
              type="text"
              value={submenuForm.description}
              onChange={(e) => setSubmenuForm({ ...submenuForm, description: e.target.value })}
              placeholder="Contoh: Lokasi unit kumbung budidaya & pengawasan suhu"
              className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-semibold">
              Integrasi Otomatis ke Sektor Sistem:
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {SYSTEM_SYNC_SECTIONS.map((sec) => {
                const checked = submenuForm.linkedSections.includes(sec);
                return (
                  <label
                    key={sec}
                    className={`flex items-center gap-2 p-2.5 rounded-xl border cursor-pointer text-xs ${
                      checked
                        ? 'bg-[#EDF2EE] dark:bg-[#122A21] border-[#0C3B2E]/40 dark:border-[#6D9773]/40 font-semibold'
                        : 'border-[#DCE5DE] dark:border-[#1E3D31]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setSubmenuForm((prev) => ({
                          ...prev,
                          linkedSections: e.target.checked
                            ? [...prev.linkedSections, sec]
                            : prev.linkedSections.filter((s) => s !== sec),
                        }))
                      }
                      className="w-4 h-4 accent-[#0C3B2E]"
                    />
                    <span>{sec}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              id="submenu_active"
              type="checkbox"
              checked={submenuForm.active}
              onChange={(e) => setSubmenuForm({ ...submenuForm, active: e.target.checked })}
              className="w-4 h-4 accent-[#0C3B2E]"
            />
            <label htmlFor="submenu_active" className="text-xs font-medium">
              Aktifkan sinkronisasi otomatis ke seluruh modul terkait
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSubmenuModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : 'Simpan Sub-Menu'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
