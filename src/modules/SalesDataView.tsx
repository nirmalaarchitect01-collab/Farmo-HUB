import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { IOS_SPRING_SNAPPY } from '../lib/motion';
import { ArrowRightLeft, Download, Edit3, Plus, Trash2 } from 'lucide-react';
import { deleteDoc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { tenantDoc } from '../lib/tenantDb';
import { computeMushroomInventoryMetrics, formatIDR, formatNumber, toIDR } from '../lib/accountingEngine';
import { exportRowsToExcel, exportTableToPdf } from '../lib/excelPdf';
import {
  getActiveCyclesList,
  getActiveMasterItems,
  getActiveMasterLabels,
  getProductOwnerOptions,
  mergeWithCurrentOption,
  resolveCycleForDate,
} from '../lib/masterOptions';
import { hasUserPermission } from '../lib/rbac';
import {
  createCentralTransaction,
  deleteCentralTransaction,
  updateCentralTransaction,
  writeAuditLog,
} from '../services/firestoreService';
import { ConfirmModal, DataTable, Modal, SearchableSelect, StatCard, useToast } from '../components/ui/UiPrimitives';
import { MasterSyncStrip } from '../components/ui/MasterSyncStrip';
import { SaleRecord } from '../types/ims';

export function SalesDataView() {
  const {
    userAccount,
    isOverviewReadOnly,
    sales,
    production,
    transactions,
    accounts,
    masterData,
    customers,
    products,
    cycles,
    investors,
    settings,
    refreshAllData,
  } = useApp();
  const { pushToast } = useToast();

  const canCreate = !isOverviewReadOnly && hasUserPermission(userAccount, 'sales', 'create');
  const canEdit = !isOverviewReadOnly && hasUserPermission(userAccount, 'sales', 'edit');
  const canDelete = !isOverviewReadOnly && hasUserPermission(userAccount, 'sales', 'delete');
  const canExport = hasUserPermission(userAccount, 'sales', 'export');

  const today = new Date().toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [buyerTypeFilter, setBuyerTypeFilter] = useState('');
  const [methodFilter, setMethodFilter] = useState('');
  const [cycleFilter, setCycleFilter] = useState('');
  const [saleSchemeFilter, setSaleSchemeFilter] = useState('');
  const [recapMode, setRecapMode] = useState<'product' | 'owner' | 'buyerType' | 'customer' | 'month'>('product');

  const [formOpen, setFormOpen] = useState(false);
  const [editingSale, setEditingSale] = useState<SaleRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SaleRecord | null>(null);
  const [statusModalSale, setStatusModalSale] = useState<SaleRecord | null>(null);
  const [quickStatus, setQuickStatus] = useState<'Lunas' | 'Piutang' | 'Sebagian'>('Lunas');
  const [quickMethod, setQuickMethod] = useState('Tunai');
  const [quickPaid, setQuickPaid] = useState<number>(0);
  const [busy, setBusy] = useState(false);

  const [date, setDate] = useState(today);
  const [buyerType, setBuyerType] = useState('Pasar / Pengepul');
  const [productOwner, setProductOwner] = useState('Tiramo Farm');
  const [customerName, setCustomerName] = useState('');
  const [productName, setProductName] = useState('Jamur Tiram Putih Segar');
  const [volumeKg, setVolumeKg] = useState<number>(10);
  const [pricePerKg, setPricePerKg] = useState<number>(16000);
  const [paidAmount, setPaidAmount] = useState<number>(160000);
  const [paymentStatus, setPaymentStatus] = useState('Lunas');
  const [paymentMethod, setPaymentMethod] = useState('Tunai');
  const [saleType, setSaleType] = useState<'Reguler' | 'Titip Jual' | 'Gratis'>('Reguler');
  const [cycleId, setCycleId] = useState(cycles[0]?.code || 'SIKLUS_1');

  const filtered = useMemo(() => {
    return sales.filter((s) => {
      if (startDate && s.date < startDate) return false;
      if (endDate && s.date > endDate) return false;
      if (ownerFilter && s.productOwner !== ownerFilter) return false;
      if (statusFilter && s.paymentStatus !== statusFilter) return false;
      if (productFilter && s.productName !== productFilter) return false;
      if (buyerTypeFilter && (s.buyerType || 'Umum') !== buyerTypeFilter) return false;
      if (methodFilter && (s.paymentMethod || '') !== methodFilter) return false;
      if (cycleFilter && (s.cycleId || '') !== cycleFilter) return false;
      if (saleSchemeFilter) {
        const scheme = s.isFree ? 'Gratis' : s.isConsignment ? 'Titip Jual' : 'Reguler';
        if (scheme !== saleSchemeFilter) return false;
      }
      return true;
    });
  }, [
    sales,
    startDate,
    endDate,
    ownerFilter,
    statusFilter,
    productFilter,
    buyerTypeFilter,
    methodFilter,
    cycleFilter,
    saleSchemeFilter,
  ]);

  const totalFilteredKg = useMemo(
    () => filtered.reduce((a, s) => a + (Number(s.volumeKg) || 0), 0),
    [filtered]
  );
  const omzetTiramo = useMemo(
    () => filtered.filter((s) => !s.isFree && !s.isConsignment && s.productOwner === 'Tiramo Farm').reduce((a, s) => a + toIDR(s.total), 0),
    [filtered]
  );
  const paidSalesTiramo = useMemo(
    () =>
      filtered
        .filter(
          (s) =>
            !s.isFree &&
            !s.isConsignment &&
            s.productOwner === 'Tiramo Farm' &&
            s.paymentStatus === 'Lunas'
        )
        .reduce((a, s) => a + toIDR(s.total), 0),
    [filtered]
  );
  const titipJualTotal = useMemo(
    () => filtered.filter((s) => !s.isFree && (s.isConsignment || s.productOwner !== 'Tiramo Farm')).reduce((a, s) => a + toIDR(s.total), 0),
    [filtered]
  );
  const freeKgTotal = useMemo(
    () => filtered.filter((s) => s.isFree).reduce((a, s) => a + (Number(s.volumeKg) || 0), 0),
    [filtered]
  );
  const totalPiutangSales = useMemo(
    () =>
      filtered
        .filter((s) => !s.isFree && s.paymentStatus !== 'Lunas')
        .reduce((a, s) => a + Math.max(0, toIDR(s.total) - toIDR(s.paidAmount)), 0),
    [filtered]
  );
  const pelunasanPiutang = useMemo(
    () =>
      transactions
        .filter((t) => {
          if (t.trxType !== 'Penerimaan Piutang') return false;
          if ((t.category || '').toLowerCase().includes('kasbon')) return false;
          if (startDate && t.date < startDate) return false;
          if (endDate && t.date > endDate) return false;
          if (cycleFilter && (t.cycleId || '') !== cycleFilter) return false;
          return true;
        })
        .reduce((a, t) => a + toIDR(t.total), 0),
    [transactions, startDate, endDate, cycleFilter]
  );
  const cashSales = useMemo(
    () => filtered.filter((s) => !s.isFree && (s.paymentMethod || '').toLowerCase().includes('tunai')).reduce((a, s) => a + toIDR(s.total), 0),
    [filtered]
  );
  const transferSales = useMemo(
    () => filtered.filter((s) => !s.isFree && !(s.paymentMethod || '').toLowerCase().includes('tunai')).reduce((a, s) => a + toIDR(s.total), 0),
    [filtered]
  );
  const mushroomInventory = useMemo(() => {
    const scopeProd = cycleFilter ? production.filter((p) => p.cycleId === cycleFilter) : production;
    const scopeSales = cycleFilter
      ? sales.filter((s) => (s.cycleId || 'SIKLUS_1') === cycleFilter)
      : sales;
    return computeMushroomInventoryMetrics(scopeProd, scopeSales);
  }, [production, sales, cycleFilter]);

  const recapRows = useMemo(() => {
    const map = new Map<string, { label: string; count: number; kg: number; total: number }>();
    for (const s of filtered) {
      const key =
        recapMode === 'product'
          ? s.productName
          : recapMode === 'owner'
          ? s.productOwner
          : recapMode === 'buyerType'
          ? s.buyerType || 'Umum'
          : recapMode === 'customer'
          ? s.customerName
          : s.date.slice(0, 7);
      const prev = map.get(key) || { label: key, count: 0, kg: 0, total: 0 };
      prev.count += 1;
      prev.kg += Number(s.volumeKg) || 0;
      prev.total += toIDR(s.total);
      map.set(key, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [filtered, recapMode]);

  const activeCustomers = useMemo(() => getActiveMasterItems(customers, customerName), [customers, customerName]);
  const activeProducts = useMemo(() => getActiveMasterItems(products, productName), [products, productName]);
  const activeCycles = useMemo(() => getActiveCyclesList(cycles, cycleId), [cycles, cycleId]);

  const formOwnerOptions = useMemo(
    () => getProductOwnerOptions(masterData, investors, productOwner),
    [masterData, investors, productOwner]
  );
  const formBuyerTypeOptions = useMemo(
    () =>
      mergeWithCurrentOption(
        getActiveMasterLabels(masterData, 'Jenis Pembeli', [
          'Pasar / Pengepul',
          'Retail / Konsumen',
          'Reseller / Kemitraan',
        ]),
        buyerType
      ),
    [masterData, buyerType]
  );
  const formSaleSchemeOptions = useMemo(
    () =>
      mergeWithCurrentOption(
        getActiveMasterLabels(masterData, 'Jenis Penjualan', ['Reguler', 'Titip Jual', 'Gratis']),
        saleType
      ),
    [masterData, saleType]
  );
  const formStatusOptions = useMemo(
    () =>
      mergeWithCurrentOption(
        getActiveMasterLabels(masterData, 'Status Pembayaran', ['Lunas', 'Piutang', 'Sebagian', 'Gratis']),
        paymentStatus
      ),
    [masterData, paymentStatus]
  );
  const formMethodOptions = useMemo(
    () =>
      mergeWithCurrentOption(
        getActiveMasterLabels(masterData, 'Metode Pembayaran', ['Tunai', 'Transfer Bank', 'QRIS']),
        paymentMethod
      ),
    [masterData, paymentMethod]
  );
  const quickMethodOptions = useMemo(
    () =>
      mergeWithCurrentOption(
        getActiveMasterLabels(masterData, 'Metode Pembayaran', ['Tunai', 'Transfer Bank', 'QRIS']),
        quickMethod
      ),
    [masterData, quickMethod]
  );

  const owners = useMemo(
    () =>
      Array.from(
        new Set([
          ...getProductOwnerOptions(masterData, investors),
          ...sales.map((s) => s.productOwner).filter(Boolean),
        ])
      ).sort(),
    [sales, masterData, investors]
  );
  const productOptions = useMemo(
    () =>
      Array.from(
        new Set([
          ...products.filter((p) => p.active !== false).map((p) => p.label),
          ...sales.map((s) => s.productName).filter(Boolean),
        ])
      ).sort(),
    [sales, products]
  );
  const buyerTypeOptions = useMemo(
    () =>
      Array.from(
        new Set([
          ...getActiveMasterLabels(masterData, 'Jenis Pembeli', ['Pasar / Pengepul', 'Retail / Konsumen']),
          ...sales.map((s) => s.buyerType || 'Umum'),
        ])
      ).sort(),
    [sales, masterData]
  );
  const statusFilterOptions = useMemo(
    () =>
      Array.from(
        new Set([
          ...getActiveMasterLabels(masterData, 'Status Pembayaran', ['Lunas', 'Piutang', 'Sebagian', 'Gratis']),
          ...sales.map((s) => s.paymentStatus).filter(Boolean),
        ])
      ),
    [sales, masterData]
  );
  const saleSchemeFilterOptions = useMemo(
    () => getActiveMasterLabels(masterData, 'Jenis Penjualan', ['Reguler', 'Titip Jual', 'Gratis']),
    [masterData]
  );
  const methodOptions = useMemo(
    () =>
      Array.from(
        new Set([
          ...getActiveMasterLabels(masterData, 'Metode Pembayaran', ['Tunai', 'Transfer Bank', 'QRIS']),
          ...sales.map((s) => s.paymentMethod || '').filter(Boolean),
        ])
      ).sort(),
    [sales, masterData]
  );
  const hasActiveFilters = Boolean(
    startDate ||
      endDate ||
      ownerFilter ||
      statusFilter ||
      productFilter ||
      buyerTypeFilter ||
      methodFilter ||
      cycleFilter ||
      saleSchemeFilter
  );
  const activePeriodLabel =
    startDate || endDate
      ? `${startDate || 'Awal'} s.d. ${endDate || 'Sekarang'}`
      : 'Semua Data Terfilter';

  const applyDatePreset = (preset: 'today' | '7d' | 'thisMonth' | 'lastMonth' | 'all') => {
    const now = new Date();
    const fmt = (d: Date) => d.toISOString().slice(0, 10);
    if (preset === 'all') {
      setStartDate('');
      setEndDate('');
      return;
    }
    if (preset === 'today') {
      const t = fmt(now);
      setStartDate(t);
      setEndDate(t);
      return;
    }
    if (preset === '7d') {
      const start = new Date(now);
      start.setDate(now.getDate() - 6);
      setStartDate(fmt(start));
      setEndDate(fmt(now));
      return;
    }
    if (preset === 'thisMonth') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      setStartDate(fmt(start));
      setEndDate(fmt(now));
      return;
    }
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0);
    setStartDate(fmt(start));
    setEndDate(fmt(end));
  };

  const resetAllFilters = () => {
    setStartDate('');
    setEndDate('');
    setOwnerFilter('');
    setStatusFilter('');
    setProductFilter('');
    setBuyerTypeFilter('');
    setMethodFilter('');
    setCycleFilter('');
    setSaleSchemeFilter('');
  };

  const computedTotal = saleType === 'Gratis' ? 0 : toIDR((Number(volumeKg) || 0) * toIDR(pricePerKg));

  const openNewSale = () => {
    const firstProd = products.find((p) => p.active !== false) || products[0];
    const firstCycle = cycles.find((c) => c.active !== false) || cycles[0];
    const defaultBuyerType =
      getActiveMasterLabels(masterData, 'Jenis Pembeli', ['Pasar / Pengepul'])[0] || 'Pasar / Pengepul';
    const defaultMethod =
      getActiveMasterLabels(masterData, 'Metode Pembayaran', ['Tunai'])[0] || 'Tunai';
    setEditingSale(null);
    setDate(today);
    setBuyerType(defaultBuyerType);
    setProductOwner('Tiramo Farm');
    setCustomerName('');
    setProductName(firstProd?.label || 'Jamur Tiram Putih Segar');
    setVolumeKg(10);
    setPricePerKg(firstProd?.numericValue || 16000);
    setPaidAmount(10 * (firstProd?.numericValue || 16000));
    setPaymentStatus('Lunas');
    setPaymentMethod(defaultMethod);
    setSaleType('Reguler');
    setCycleId(resolveCycleForDate(today, cycles, firstCycle?.code || 'SIKLUS_1'));
    setFormOpen(true);
  };

  const openEditSale = (s: SaleRecord) => {
    setEditingSale(s);
    setDate(s.date);
    setBuyerType(s.buyerType || 'Pasar / Pengepul');
    setProductOwner(s.productOwner || 'Tiramo Farm');
    setCustomerName(s.customerName || '');
    setProductName(s.productName || 'Jamur Tiram Putih Segar');
    setVolumeKg(Number(s.volumeKg) || 0);
    setPricePerKg(toIDR(s.pricePerKg));
    setPaidAmount(toIDR(s.paidAmount));
    setPaymentStatus(s.paymentStatus || 'Lunas');
    setPaymentMethod(s.paymentMethod || 'Tunai');
    setSaleType(s.isFree ? 'Gratis' : s.isConsignment ? 'Titip Jual' : 'Reguler');
    setCycleId(s.cycleId || cycles[0]?.code || 'SIKLUS_1');
    setFormOpen(true);
  };

  const handleSaveSale = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount) return;
    if (computedTotal <= 0 && saleType !== 'Gratis') {
      pushToast('warning', 'Nominal penjualan harus lebih dari Rp 0.');
      return;
    }
    setBusy(true);
    try {
      const effectiveStatus = saleType === 'Gratis' ? 'Gratis' : paymentStatus;
      const effectivePaid =
        saleType === 'Gratis' ? 0 : effectiveStatus === 'Lunas' ? computedTotal : toIDR(paidAmount);

      if (editingSale) {
        const linkedTrx = editingSale.transactionId
          ? transactions.find((t) => t.id === editingSale.transactionId)
          : undefined;
        let syncedInvoices = 0;
        if (linkedTrx) {
          const res = await updateCentralTransaction(
            linkedTrx,
            {
              date,
              trxType: 'Penjualan',
              category: saleType,
              ownerName: productOwner,
              counterparty: customerName,
              buyerType,
              saleType,
              description: `Penjualan ${productName} - ${customerName || 'Umum'}`,
              item: productName,
              quantity: Number(volumeKg) || 0,
              unit: 'KG',
              unitPrice: toIDR(pricePerKg),
              total: computedTotal,
              paidAmount: effectivePaid,
              paymentStatus: effectiveStatus,
              paymentMethod,
              cycleId,
            },
            userAccount,
            accounts
          );
          syncedInvoices = res.syncedInvoices;
        } else {
          const isFree = saleType === 'Gratis';
          const isConsignment = productOwner !== 'Tiramo Farm' || saleType === 'Titip Jual';
          await updateDoc(tenantDoc(userAccount, 'sales', editingSale.id), {
            date,
            buyerType,
            productOwner,
            customerName: customerName || 'Pelanggan Umum',
            productName,
            volumeKg: Number(volumeKg) || 0,
            pricePerKg: toIDR(pricePerKg),
            total: computedTotal,
            paidAmount: effectivePaid,
            paymentStatus: effectiveStatus,
            paymentMethod,
            isTiramoRevenue: !isFree && !isConsignment,
            isConsignment,
            isFree,
            cycleId,
            updatedAt: serverTimestamp(),
          });
          await writeAuditLog({
            user: userAccount,
            actionType: 'Edit Penjualan',
            module: 'sales',
            targetId: editingSale.id,
            afterSummary: `${customerName} · ${formatIDR(computedTotal)}`,
            description: `Memperbarui catatan penjualan ${productName} (${customerName}).`,
          });
        }
        pushToast(
          'success',
          'Data penjualan diperbarui',
          syncedInvoices > 0
            ? `Transaksi, jurnal & ${syncedInvoices} invoice terkait ikut disinkronkan.`
            : 'Transaksi, jurnal & dashboard disinkronkan.'
        );
      } else {
        await createCentralTransaction(
          {
            date,
            trxType: 'Penjualan',
            category: saleType,
            ownerName: productOwner,
            counterparty: customerName || 'Pelanggan Umum',
            buyerType,
            saleType,
            description: `Penjualan ${productName} - ${customerName || 'Umum'}`,
            item: productName,
            quantity: Number(volumeKg) || 0,
            unit: 'KG',
            unitPrice: toIDR(pricePerKg),
            total: computedTotal,
            paidAmount: effectivePaid,
            paymentStatus: effectiveStatus,
            paymentMethod,
            cycleId,
          },
          userAccount,
          accounts
        );
        pushToast('success', 'Penjualan baru & jurnal otomatis tersimpan');
      }
      setFormOpen(false);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan penjualan', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteSale = async () => {
    if (!deleteTarget || !userAccount) return;
    setBusy(true);
    try {
      const linkedTrx = deleteTarget.transactionId
        ? transactions.find((t) => t.id === deleteTarget.transactionId)
        : undefined;
      if (linkedTrx) {
        await deleteCentralTransaction(linkedTrx, userAccount);
      } else {
        await deleteDoc(tenantDoc(userAccount, 'sales', deleteTarget.id));
        await writeAuditLog({
          user: userAccount,
          actionType: 'Hapus Penjualan',
          module: 'sales',
          targetId: deleteTarget.id,
          description: `Menghapus data penjualan ${deleteTarget.customerName} (${deleteTarget.date}).`,
        });
      }
      setDeleteTarget(null);
      pushToast('success', 'Data penjualan dihapus');
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menghapus penjualan', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const openQuickSaleStatusModal = (s: SaleRecord) => {
    setStatusModalSale(s);
    const cur = s.paymentStatus === 'Lunas' ? 'Lunas' : s.paymentStatus === 'Sebagian' ? 'Sebagian' : 'Piutang';
    setQuickStatus(cur);
    setQuickMethod(s.paymentMethod || 'Tunai');
    setQuickPaid(
      cur === 'Lunas'
        ? toIDR(s.total)
        : cur === 'Sebagian'
        ? toIDR(s.paidAmount) || Math.round(toIDR(s.total) / 2)
        : Math.round(toIDR(s.total) / 2)
    );
  };

  const handleSaveQuickSaleStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusModalSale || !userAccount) return;
    const totalVal = toIDR(statusModalSale.total);
    if (quickStatus === 'Sebagian' && (toIDR(quickPaid) <= 0 || toIDR(quickPaid) >= totalVal)) {
      pushToast('warning', 'Nominal pembayaran sebagian tidak valid', 'Harus lebih dari Rp 0 dan kurang dari total penjualan.');
      return;
    }
    setBusy(true);
    try {
      const effectivePaid =
        quickStatus === 'Lunas' ? totalVal : quickStatus === 'Piutang' ? 0 : toIDR(quickPaid);
      const linkedTrx = statusModalSale.transactionId
        ? transactions.find((t) => t.id === statusModalSale.transactionId)
        : undefined;
      let syncedInvoices = 0;

      if (linkedTrx) {
        const res = await updateCentralTransaction(
          linkedTrx,
          {
            date: statusModalSale.date,
            trxType: 'Penjualan',
            category: statusModalSale.isConsignment ? 'Titip Jual' : 'Reguler',
            ownerName: statusModalSale.productOwner,
            counterparty: statusModalSale.customerName,
            buyerType: statusModalSale.buyerType,
            saleType: statusModalSale.isConsignment ? 'Titip Jual' : 'Reguler',
            description: `Penjualan ${statusModalSale.productName} - ${statusModalSale.customerName || 'Umum'}`,
            item: statusModalSale.productName,
            quantity: Number(statusModalSale.volumeKg) || 0,
            unit: 'KG',
            unitPrice: toIDR(statusModalSale.pricePerKg),
            total: totalVal,
            paidAmount: effectivePaid,
            paymentStatus: quickStatus,
            paymentMethod: quickMethod,
            cycleId: statusModalSale.cycleId || 'SIKLUS_1',
          },
          userAccount,
          accounts
        );
        syncedInvoices = res.syncedInvoices;
      } else {
        await updateDoc(tenantDoc(userAccount, 'sales', statusModalSale.id), {
          paymentStatus: quickStatus,
          paidAmount: effectivePaid,
          paymentMethod: quickMethod,
          updatedAt: serverTimestamp(),
        });
        await writeAuditLog({
          user: userAccount,
          actionType: 'Ubah Status Penjualan',
          module: 'sales',
          targetId: statusModalSale.id,
          description: `Mengubah status penjualan ${statusModalSale.customerName} menjadi ${quickStatus}.`,
        });
      }

      pushToast(
        'success',
        'Status Penjualan Diperbarui',
        `${statusModalSale.customerName} (${quickStatus})${
          syncedInvoices > 0 ? ` · Transaksi, jurnal, dashboard & ${syncedInvoices} invoice disinkronkan.` : ' · Transaksi, jurnal & dashboard disinkronkan.'
        }`
      );
      setStatusModalSale(null);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal mengubah status penjualan', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <MasterSyncStrip section="Keuangan" compact />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <StatCard label="Omzet Tiramo Farm" value={formatIDR(omzetTiramo)} tone="positive" subtext="Tidak termasuk Titip Jual & Gratis" />
        <StatCard label="Total Lunas Penjualan (Tiramo)" value={formatIDR(paidSalesTiramo)} tone="positive" subtext="Terhubung ke Invoice & Dashboard" />
        <StatCard label="Penjualan Titip Jual" value={formatIDR(titipJualTotal)} tone="gold" subtext="Masuk Utang Titip Jual" />
        <StatCard label="Sisa Piutang Penjualan" value={formatIDR(Math.max(0, totalPiutangSales - pelunasanPiutang))} subtext={`Pelunasan: ${formatIDR(pelunasanPiutang)}`} />
        <StatCard label="Tunai / Transfer / Gratis" value={`${formatIDR(cashSales)}`} subtext={`Transfer: ${formatIDR(transferSales)} · Gratis: ${formatNumber(freeKgTotal, 1)} KG`} />
      </div>

      {/* Date Range & Multi-Filter Panel */}
      <div className="ios-glass-card rounded-2xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Rentang Tanggal & Filter Penjualan</h3>
            <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
              Menampilkan <span className="font-semibold text-[#10241C] dark:text-[#ECF3EE]">{filtered.length}</span> dari {sales.length} data penjualan · Total volume{' '}
              <span className="tabular-nums font-semibold">{formatNumber(totalFilteredKg, 2)} KG</span> · Stok Jamur Tersedia (Sinkron Panen):{' '}
              <span className="tabular-nums font-semibold text-[#0C3B2E] dark:text-[#6D9773]">
                {formatNumber(mushroomInventory.availableStockKg, 2)} KG
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'today', label: 'Hari Ini' },
                { id: '7d', label: '7 Hari' },
                { id: 'thisMonth', label: 'Bulan Ini' },
                { id: 'lastMonth', label: 'Bulan Lalu' },
                { id: 'all', label: 'Semua Tanggal' },
              ] as const
            ).map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyDatePreset(preset.id)}
                className="px-2.5 py-1 rounded-lg border border-[#DCE5DE] dark:border-[#1E3D31] bg-[#F6F8F6] dark:bg-[#122A21] text-[11px] font-medium hover:border-[#0C3B2E] dark:hover:border-[#6D9773]"
              >
                {preset.label}
              </button>
            ))}
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="px-2.5 py-1 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-300 text-[11px] font-semibold"
              >
                Reset Filter
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">
              Dari Tanggal
            </label>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">
              Sampai Tanggal
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">
              Pemilik Produk
            </label>
            <SearchableSelect
              value={ownerFilter}
              onChange={setOwnerFilter}
              options={[{ value: '', label: 'Semua Pemilik' }, ...owners.map((o) => ({ value: o, label: o }))]}
              ariaLabel="Filter Pemilik Produk"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">
              Produk
            </label>
            <SearchableSelect
              value={productFilter}
              onChange={setProductFilter}
              options={[{ value: '', label: 'Semua Produk' }, ...productOptions.map((p) => ({ value: p, label: p }))]}
              ariaLabel="Filter Produk"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">
              Status Pembayaran
            </label>
            <SearchableSelect
              value={statusFilter}
              onChange={setStatusFilter}
              options={[{ value: '', label: 'Semua Status' }, ...statusFilterOptions.map((s) => ({ value: s, label: s }))]}
              ariaLabel="Filter Status Pembayaran"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">
              Skema Penjualan
            </label>
            <SearchableSelect
              value={saleSchemeFilter}
              onChange={setSaleSchemeFilter}
              options={[{ value: '', label: 'Semua Skema' }, ...saleSchemeFilterOptions.map((sc) => ({ value: sc, label: sc }))]}
              ariaLabel="Filter Skema Penjualan"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">
              Jenis Pembeli
            </label>
            <SearchableSelect
              value={buyerTypeFilter}
              onChange={setBuyerTypeFilter}
              options={[{ value: '', label: 'Semua Jenis Pembeli' }, ...buyerTypeOptions.map((b) => ({ value: b, label: b }))]}
              ariaLabel="Filter Jenis Pembeli"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">
              Metode Pembayaran
            </label>
            <SearchableSelect
              value={methodFilter}
              onChange={setMethodFilter}
              options={[{ value: '', label: 'Semua Metode' }, ...methodOptions.map((m) => ({ value: m, label: m }))]}
              ariaLabel="Filter Metode Pembayaran"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] mb-1">
              Siklus Produksi
            </label>
            <SearchableSelect
              value={cycleFilter}
              onChange={setCycleFilter}
              options={[{ value: '', label: 'Semua Siklus' }, ...cycles.map((c) => ({ value: c.code, label: c.label }))]}
              ariaLabel="Filter Siklus Produksi"
            />
          </div>
        </div>
      </div>

      {/* Recap Panel */}
      <div className="ios-glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold">Rekap Penjualan</h3>
          <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-[#EDF2EE]/80 dark:bg-[#122A21]/80">
            {(
              [
                { id: 'product', label: 'Per Produk' },
                { id: 'owner', label: 'Per Pemilik' },
                { id: 'buyerType', label: 'Jenis Pembeli' },
                { id: 'customer', label: 'Per Pelanggan' },
                { id: 'month', label: 'Per Bulan' },
              ] as const
            ).map((tab) => {
              const active = recapMode === tab.id;
              return (
                <motion.button
                  key={tab.id}
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  transition={IOS_SPRING_SNAPPY}
                  onClick={() => setRecapMode(tab.id)}
                  className={`relative px-3 py-1.5 rounded-lg text-xs font-medium ${
                    active ? 'text-[#0C3B2E] dark:text-[#6D9773]' : 'text-[#4A6357] dark:text-[#98B4A6]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="sales-recap-tab-pill"
                      transition={IOS_SPRING_SNAPPY}
                      className="absolute inset-0 rounded-lg bg-white dark:bg-[#0D1F18] shadow-xs"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </motion.button>
              );
            })}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
              <tr>
                <th className="px-3 py-2 text-left">Kelompok</th>
                <th className="px-3 py-2 text-right">Transaksi</th>
                <th className="px-3 py-2 text-right">Volume (KG)</th>
                <th className="px-3 py-2 text-right">Nilai Penjualan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
              {recapRows.map((r) => (
                <tr key={r.label}>
                  <td className="px-3 py-2 font-medium">{r.label}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r.count}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatNumber(r.kg, 2)} KG</td>
                  <td className="px-3 py-2 text-right tabular-nums font-semibold">{formatIDR(r.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Data Table */}
      <DataTable
        data={filtered}
        searchPlaceholder="Cari pelanggan, produk, pemilik, no. transaksi..."
        searchFilter={(r, q) =>
          [r.customerName, r.productName, r.productOwner, r.buyerType, r.trxNumber, r.paymentMethod]
            .filter(Boolean)
            .some((v) => String(v).toLowerCase().includes(q))
        }
        headerExtra={
          <div className="flex flex-wrap items-center gap-2">
            {canExport && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel({
                      fileName: 'Data_Penjualan_Tiramo.xlsx',
                      sheetName: 'Penjualan',
                      columns: [
                        { key: 'trxNumber', header: 'No Transaksi', width: 18 },
                        { key: 'date', header: 'Tanggal', width: 14 },
                        { key: 'buyerType', header: 'Jenis Pembeli', width: 18 },
                        { key: 'productOwner', header: 'Pemilik Produk', width: 18 },
                        { key: 'customerName', header: 'Pelanggan', width: 22 },
                        { key: 'productName', header: 'Produk', width: 24 },
                        { key: 'volumeKg', header: 'Volume KG', width: 12, isNumber: true },
                        { key: 'pricePerKg', header: 'Harga/KG', width: 15, isCurrency: true },
                        { key: 'total', header: 'Total', width: 18, isCurrency: true },
                        { key: 'paymentStatus', header: 'Status', width: 12 },
                        { key: 'paymentMethod', header: 'Metode', width: 14 },
                      ],
                      rows: filtered as unknown as Record<string, unknown>[],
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
                        title: 'Laporan Data Penjualan',
                        periodLabel: activePeriodLabel,
                        settings,
                        user: userAccount,
                        headers: ['No', 'Tanggal', 'Pemilik', 'Pelanggan', 'Produk', 'KG', 'Total', 'Status'],
                        rows: filtered.map((s, idx) => [
                          idx + 1,
                          s.date,
                          s.productOwner,
                          s.customerName,
                          s.productName,
                          formatNumber(s.volumeKg, 2),
                          formatIDR(s.total),
                          s.paymentStatus,
                        ]),
                        totalsLine: `Omzet Tiramo: ${formatIDR(omzetTiramo)} · Titip Jual: ${formatIDR(titipJualTotal)} · Total Volume: ${formatNumber(totalFilteredKg, 2)} KG`,
                        fileName: 'Data_Penjualan_Tiramo.pdf',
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
              <button
                type="button"
                onClick={openNewSale}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                Tambah Penjualan
              </button>
            )}
          </div>
        }
        sortOptions={[
          { key: 'date', label: 'Tanggal', getValue: (r) => r.date, defaultDirection: 'desc' },
          { key: 'trxNumber', label: 'No. Transaksi', getValue: (r) => r.trxNumber || '' },
          { key: 'buyer', label: 'Jenis Pembeli', getValue: (r) => r.buyerType || '' },
          { key: 'owner', label: 'Pemilik Produk', getValue: (r) => r.productOwner },
          { key: 'cust', label: 'Pelanggan', getValue: (r) => r.customerName },
          { key: 'prod', label: 'Produk', getValue: (r) => r.productName },
          { key: 'saleType', label: 'Jenis Penjualan', getValue: (r) => (r.isFree ? 'Gratis' : r.isConsignment ? 'Titip Jual' : 'Reguler') },
          { key: 'isTiramoRevenue', label: 'Masuk Omzet Tiramo', getValue: (r) => Boolean(!r.isFree && !r.isConsignment && r.productOwner === 'Tiramo Farm'), defaultDirection: 'desc' },
          { key: 'kg', label: 'Volume (KG)', getValue: (r) => Number(r.volumeKg) || 0, defaultDirection: 'desc' },
          { key: 'price', label: 'Harga / KG', getValue: (r) => toIDR(r.pricePerKg), defaultDirection: 'desc' },
          { key: 'total', label: 'Total Nilai', getValue: (r) => toIDR(r.total), defaultDirection: 'desc' },
          { key: 'paidAmount', label: 'Nominal Dibayar', getValue: (r) => toIDR(r.paidAmount), defaultDirection: 'desc' },
          { key: 'stat', label: 'Status Pembayaran', getValue: (r) => r.paymentStatus },
          { key: 'paymentMethod', label: 'Metode Pembayaran', getValue: (r) => r.paymentMethod || '' },
          { key: 'cycleId', label: 'Siklus Produksi', getValue: (r) => r.cycleId || '' },
        ]}
        columns={[
          { key: 'no', header: 'No', render: (_, idx) => <span className="tabular-nums text-xs">{idx + 1}</span> },
          { key: 'date', header: 'Tanggal', sortValue: (r) => r.date, defaultSortDirection: 'desc', render: (r) => <span className="tabular-nums text-xs">{r.date}</span> },
          { key: 'buyer', header: 'Jenis Pembeli', sortValue: (r) => r.buyerType || '', render: (r) => <span className="text-xs">{r.buyerType || '-'}</span> },
          { key: 'owner', header: 'Pemilik Produk', sortValue: (r) => r.productOwner, render: (r) => <span className="text-xs font-medium">{r.productOwner}</span> },
          { key: 'cust', header: 'Pelanggan', sortValue: (r) => r.customerName, render: (r) => <span className="text-xs">{r.customerName}</span> },
          { key: 'prod', header: 'Produk', sortValue: (r) => r.productName, render: (r) => <span className="text-xs">{r.productName}</span> },
          { key: 'kg', header: 'Volume KG', align: 'right', sortValue: (r) => Number(r.volumeKg) || 0, defaultSortDirection: 'desc', render: (r) => <span>{formatNumber(r.volumeKg, 2)} KG</span> },
          { key: 'price', header: 'Harga/KG', align: 'right', sortValue: (r) => toIDR(r.pricePerKg), defaultSortDirection: 'desc', render: (r) => <span>{formatIDR(r.pricePerKg)}</span> },
          { key: 'total', header: 'Total', align: 'right', sortValue: (r) => toIDR(r.total), defaultSortDirection: 'desc', render: (r) => <span className="font-semibold">{formatIDR(r.total)}</span> },
          {
            key: 'stat',
            header: 'Status · Metode',
            sortValue: (r) => `${r.paymentStatus} ${r.paymentMethod}`,
            render: (r) => {
              const badgeCls =
                r.paymentStatus === 'Lunas'
                  ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  : r.paymentStatus === 'Sebagian'
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
                  : 'bg-[#BB8A52]/15 text-[#8A5F2E] dark:text-[#E7C08E] border-[#BB8A52]/30';
              return canEdit && !r.isFree ? (
                <button
                  type="button"
                  onClick={() => openQuickSaleStatusModal(r)}
                  title="Ubah status pembayaran & sinkronkan transaksi/invoice/dashboard"
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold hover:opacity-85 ${badgeCls}`}
                >
                  {r.paymentStatus} · {r.paymentMethod}
                  <ArrowRightLeft className="w-3 h-3 opacity-75" />
                </button>
              ) : (
                <span className="text-xs">{r.paymentStatus} · {r.paymentMethod}</span>
              );
            },
          },
          ...(canEdit || canDelete
            ? [
                {
                  key: 'actions',
                  header: 'Aksi',
                  align: 'right' as const,
                  render: (r: SaleRecord) => (
                    <div className="inline-flex items-center gap-1">
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openEditSale(r)}
                          title="Edit"
                          className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(r)}
                          title="Hapus"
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

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editingSale ? 'Edit Data Penjualan' : 'Tambah Data Penjualan'}
        subtitle="Tersinkron langsung ke Transaksi Pusat & Jurnal Double-Entry."
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSaveSale} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Tanggal</label>
              <input
                type="date"
                required
                value={date}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setDate(nextDate);
                  if (!editingSale) {
                    setCycleId((prev) => resolveCycleForDate(nextDate, cycles, prev));
                  }
                }}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Skema Penjualan</label>
              <SearchableSelect
                value={saleType}
                onChange={(val) => setSaleType(val as 'Reguler' | 'Titip Jual' | 'Gratis')}
                options={formSaleSchemeOptions}
                ariaLabel="Skema Penjualan"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Siklus</label>
              <SearchableSelect
                value={cycleId}
                onChange={setCycleId}
                options={activeCycles.map((c) => ({ value: c.code, label: c.label }))}
                ariaLabel="Siklus Penjualan"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Pelanggan</label>
              <input
                list="sales-customers-list"
                required
                value={customerName}
                onChange={(e) => {
                  const val = e.target.value;
                  setCustomerName(val);
                  const matched = customers.find(
                    (c) => c.label.trim().toLowerCase() === val.trim().toLowerCase()
                  );
                  const matchedBuyerType =
                    typeof matched?.extra?.buyerType === 'string' ? matched.extra.buyerType : '';
                  if (matchedBuyerType) {
                    setBuyerType(matchedBuyerType);
                  }
                }}
                placeholder="Nama pelanggan"
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
              <datalist id="sales-customers-list">
                {activeCustomers.map((c) => (
                  <option key={c.id} value={c.label} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Jenis Pembeli</label>
              <SearchableSelect
                value={buyerType}
                onChange={setBuyerType}
                options={formBuyerTypeOptions}
                ariaLabel="Jenis Pembeli"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Pemilik Produk</label>
              <input
                list="sales-owners-list"
                value={productOwner}
                onChange={(e) => setProductOwner(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
              <datalist id="sales-owners-list">
                {formOwnerOptions.map((owner) => (
                  <option key={owner} value={owner} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium mb-1">Produk</label>
              <input
                list="sales-products-list"
                required
                value={productName}
                onChange={(e) => {
                  setProductName(e.target.value);
                  const found = activeProducts.find((p) => p.label === e.target.value);
                  if (found?.numericValue) setPricePerKg(found.numericValue);
                }}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
              <datalist id="sales-products-list">
                {activeProducts.map((p) => (
                  <option key={p.id} value={p.label} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Volume (KG)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={volumeKg}
                onChange={(e) => setVolumeKg(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Harga / KG (Rp)</label>
              <input
                type="number"
                min="0"
                required
                value={pricePerKg}
                onChange={(e) => setPricePerKg(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Status Pembayaran</label>
              <SearchableSelect
                value={paymentStatus}
                onChange={setPaymentStatus}
                options={formStatusOptions}
                ariaLabel="Status Pembayaran"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Metode Pembayaran</label>
              <SearchableSelect
                value={paymentMethod}
                onChange={setPaymentMethod}
                options={formMethodOptions}
                ariaLabel="Metode Pembayaran"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Total Otomatis</label>
              <div className="px-3 py-2 text-sm font-bold rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] tabular-nums">
                {formatIDR(computedTotal)}
              </div>
            </div>
          </div>

          {paymentStatus === 'Sebagian' && saleType !== 'Gratis' && (
            <div>
              <label className="block text-xs font-medium mb-1">Nominal Dibayar (Rp)</label>
              <input
                type="number"
                min="0"
                max={computedTotal}
                value={paidAmount}
                onChange={(e) => setPaidAmount(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
              />
            </div>
          )}

          <div className="p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs text-[#4A6357] dark:text-[#98B4A6] flex flex-wrap items-center justify-between gap-2">
            <span>
              Stok Jamur Tersedia (Panen {formatNumber(mushroomInventory.totalHarvestKg, 2)} KG − Terjual {formatNumber(mushroomInventory.totalSoldTiramoKg, 2)} KG):
            </span>
            <span className="font-bold tabular-nums text-[#0C3B2E] dark:text-[#6D9773]">
              {formatNumber(mushroomInventory.availableStockKg, 2)} KG
            </span>
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-sm"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold disabled:opacity-50"
            >
              {busy ? 'Menyimpan...' : editingSale ? 'Simpan Perubahan' : 'Simpan Penjualan'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteSale}
        title="Hapus Data Penjualan?"
        message={`Data penjualan ${deleteTarget?.customerName} (${deleteTarget?.productName}) senilai ${formatIDR(deleteTarget?.total)} beserta transaksi terkait akan dihapus.`}
        confirmLabel="Hapus"
        danger
        loading={busy}
      />
      <Modal
        open={Boolean(statusModalSale)}
        onClose={() => setStatusModalSale(null)}
        title="Ubah Status Pembayaran Penjualan"
        subtitle="Otomatis menyinkronkan Transaksi Pusat, Invoice terkait, Jurnal & Dashboard."
        maxWidthClass="max-w-md"
      >
        {statusModalSale && (
          <form onSubmit={handleSaveQuickSaleStatus} className="space-y-4">
            <div className="rounded-xl p-3.5 bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold">{statusModalSale.customerName}</span>
                <span className="font-semibold text-[#0C3B2E] dark:text-[#6D9773]">
                  {formatIDR(statusModalSale.total)}
                </span>
              </div>
              <p className="text-[#4A6357] dark:text-[#98B4A6]">
                {statusModalSale.productName} · {statusModalSale.date} ({statusModalSale.productOwner})
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {(['Lunas', 'Piutang', 'Sebagian'] as const).map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => {
                    setQuickStatus(opt);
                    if (opt === 'Sebagian' && (quickPaid <= 0 || quickPaid >= toIDR(statusModalSale.total))) {
                      setQuickPaid(Math.round(toIDR(statusModalSale.total) / 2));
                    }
                  }}
                  className={`py-2 px-3 rounded-xl border text-xs font-semibold ${
                    quickStatus === opt
                      ? 'bg-[#0C3B2E] text-white border-[#0C3B2E] dark:bg-[#6D9773] dark:text-[#07130F] dark:border-[#6D9773]'
                      : 'bg-[#F6F8F6] dark:bg-[#122A21] border-[#DCE5DE] dark:border-[#1E3D31]'
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>

            <div>
              <label className="block text-xs font-medium mb-1">Metode Pembayaran</label>
              <SearchableSelect
                value={quickMethod}
                onChange={setQuickMethod}
                options={quickMethodOptions}
                ariaLabel="Ubah Metode Pembayaran"
              />
            </div>

            {quickStatus === 'Sebagian' && (
              <div>
                <label className="block text-xs font-medium mb-1">Nominal Dibayar (Rp)</label>
                <input
                  type="number"
                  min="1"
                  max={Math.max(1, toIDR(statusModalSale.total) - 1)}
                  required
                  value={quickPaid}
                  onChange={(e) => setQuickPaid(toIDR(e.target.value))}
                  className="w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums"
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStatusModalSale(null)}
                className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-sm"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold disabled:opacity-50"
              >
                {busy ? 'Menyimpan...' : 'Simpan & Sinkronkan'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
