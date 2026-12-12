import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  AlertTriangle,
  Cloud,
  Download,
  ExternalLink,
  FileJson,
  FileSpreadsheet,
  FolderOpen,
  HardDrive,
  Laptop,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  Sliders,
  Smartphone,
  Sun,
  Tablet,
  Trash2,
  Unlink,
  Upload,
} from 'lucide-react';
import { IOS_SPRING_HERO } from '../lib/motion';
import { addDoc, serverTimestamp } from 'firebase/firestore';
import { useApp } from '../context/AppContext';
import { formatIDR, toIDR } from '../lib/accountingEngine';
import { resizeAppLogoToDataUrl } from '../lib/branding';
import { exportRowsToExcel, parseExcelFile, ParsedExcelWorkbook } from '../lib/excelPdf';
import { getSharePercentages } from '../lib/masterOptions';
import { hasUserPermission } from '../lib/rbac';
import { tenantCollection } from '../lib/tenantDb';
import {
  createCentralTransaction,
  OPERATIONAL_COLLECTIONS_FOR_RESET,
  resetOperationalData,
  saveAppSettings,
  writeAuditLog,
} from '../services/firestoreService';
import { DriveBackupFile } from '../services/googleDriveService';
import { AppSettings, ThemeMode, ViewportPreview } from '../types/ims';
import { AppLogoMark } from '../components/layout/AppLogoMark';
import { EditProfileModal } from '../components/layout/EditProfileModal';
import { GoogleSignInButton } from '../components/layout/GoogleSignInButton';
import { PWAInstallButton } from '../components/layout/PWAInstallButton';
import { ConfirmModal, Modal, SearchableSelect, useToast } from '../components/ui/UiPrimitives';

type MigrationTarget =
  | 'skip'
  | 'transactions'
  | 'production'
  | 'climate'
  | 'investors';

export function AppSettingsView() {
  const {
    userAccount,
    settings,
    themeMode,
    setThemeMode,
    themeColors,
    viewportPreview,
    setViewportPreview,
    accounts,
    transactions,
    sales,
    production,
    climate,
    investors,
    refreshAllData,
    isOverviewReadOnly,
    driveConnected,
    driveEmail,
    driveConnecting,
    driveBusy,
    driveFolderUrl,
    driveFiles,
    connectGoogleDrive,
    disconnectGoogleDrive,
    refreshDriveFiles,
    saveJsonBackupToDrive,
    saveExcelBackupToDrive,
    restoreFromDriveFile,
    deleteFileFromDrive,
  } = useApp();
  const { pushToast } = useToast();

  const canEditSettings = hasUserPermission(userAccount, 'settings', 'edit');
  const isSuperAdmin = userAccount?.role === 'Super Admin';
  const effectiveCanEdit = canEditSettings && !isOverviewReadOnly;
  const effectiveSuperAdmin = isSuperAdmin && !isOverviewReadOnly;

  const [form, setForm] = useState<AppSettings>(() => {
    const shares = getSharePercentages(settings);
    return {
      ...settings,
      investorSharePct: shares.investorSharePct,
      managementSharePct: shares.managementSharePct,
    };
  });
  useEffect(() => {
    const shares = getSharePercentages(settings);
    setForm({
      ...settings,
      investorSharePct: shares.investorSharePct,
      managementSharePct: shares.managementSharePct,
    });
  }, [settings]);
  const [savingSettings, setSavingSettings] = useState(false);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [logoPreviewOpen, setLogoPreviewOpen] = useState(false);

  // Excel Workbook Migration State
  const [parsedWb, setParsedWb] = useState<ParsedExcelWorkbook | null>(null);
  const [sheetMapping, setSheetMapping] = useState<Record<string, MigrationTarget>>({});
  const [migrating, setMigrating] = useState(false);
  const [migrationReport, setMigrationReport] = useState<{ imported: number; skipped: number; details: string[] } | null>(null);

  // Reset Data State (Super Admin Only)
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [selectedResetGroups, setSelectedResetGroups] = useState<string[]>(
    OPERATIONAL_COLLECTIONS_FOR_RESET.map((g) => g.key)
  );
  const [resetStart, setResetStart] = useState('');
  const [resetEnd, setResetEnd] = useState('');
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetting, setResetting] = useState(false);

  // Personal Google Drive Confirm Modal Targets
  const [overwriteDriveTarget, setOverwriteDriveTarget] = useState<DriveBackupFile | null>(null);
  const [restoreDriveTarget, setRestoreDriveTarget] = useState<DriveBackupFile | null>(null);
  const [deleteDriveTarget, setDeleteDriveTarget] = useState<DriveBackupFile | null>(null);

  const formatDriveSize = (rawSize?: string) => {
    const bytes = Number(rawSize || 0);
    if (!Number.isFinite(bytes) || bytes <= 0) return '-';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  const handleConnectDrive = async () => {
    try {
      await connectGoogleDrive();
      pushToast('success', 'Google Drive pribadi berhasil terhubung untuk sesi ini.');
    } catch (err) {
      pushToast('error', 'Gagal menghubungkan Google Drive', err instanceof Error ? err.message : undefined);
    }
  };

  const handleDisconnectDrive = () => {
    disconnectGoogleDrive();
    pushToast('info', 'Koneksi Google Drive diputuskan dari sesi ini.');
  };

  const handleRefreshDrive = async () => {
    try {
      await refreshDriveFiles();
      pushToast('success', 'Daftar file Google Drive diperbarui.');
    } catch (err) {
      pushToast('error', 'Gagal memuat daftar file Drive', err instanceof Error ? err.message : undefined);
    }
  };

  const handleSaveNewJsonToDrive = async () => {
    try {
      const file = await saveJsonBackupToDrive();
      pushToast('success', `Cadangan JSON "${file.name}" tersimpan di Google Drive Anda.`);
    } catch (err) {
      pushToast('error', 'Gagal menyimpan cadangan JSON', err instanceof Error ? err.message : undefined);
    }
  };

  const handleSaveExcelToDrive = async () => {
    try {
      const file = await saveExcelBackupToDrive();
      pushToast('success', `Laporan Excel "${file.name}" tersimpan di Google Drive Anda.`);
    } catch (err) {
      pushToast('error', 'Gagal menyimpan laporan Excel ke Drive', err instanceof Error ? err.message : undefined);
    }
  };

  const handleConfirmOverwriteDrive = async () => {
    if (!overwriteDriveTarget) return;
    try {
      const file = await saveJsonBackupToDrive(overwriteDriveTarget.id);
      pushToast('success', `File "${file.name}" berhasil diperbarui dengan data terbaru.`);
      setOverwriteDriveTarget(null);
    } catch (err) {
      pushToast('error', 'Gagal menimpa file di Google Drive', err instanceof Error ? err.message : undefined);
    }
  };

  const handleConfirmRestoreDrive = async () => {
    if (!restoreDriveTarget) return;
    try {
      const result = await restoreFromDriveFile(restoreDriveTarget.id);
      pushToast(
        'success',
        `Pemulihan selesai (${result.restoredCount} data dipulihkan${
          result.skippedCount > 0 ? `, ${result.skippedCount} dilewati` : ''
        }).`
      );
      setRestoreDriveTarget(null);
    } catch (err) {
      pushToast('error', 'Gagal memulihkan data dari Google Drive', err instanceof Error ? err.message : undefined);
    }
  };

  const handleConfirmDeleteDrive = async () => {
    if (!deleteDriveTarget) return;
    try {
      await deleteFileFromDrive(deleteDriveTarget.id);
      pushToast('success', `File "${deleteDriveTarget.name}" dihapus dari Google Drive.`);
      setDeleteDriveTarget(null);
    } catch (err) {
      pushToast('error', 'Gagal menghapus file di Google Drive', err instanceof Error ? err.message : undefined);
    }
  };

  const handleUploadAppLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const resized = await resizeAppLogoToDataUrl(file);
      if (resized.length > 62000) {
        pushToast('warning', 'Ukuran logo hasil kompresi masih terlalu besar. Pilih gambar lain atau gunakan URL HTTPS.');
        return;
      }
      setForm((prev) => ({ ...prev, appLogoUrl: resized }));
      pushToast('info', 'Logo aplikasi siap disimpan. Klik "Simpan Pengaturan" untuk menerapkan.');
    } catch (err) {
      pushToast('error', 'Gagal memproses file logo', err instanceof Error ? err.message : undefined);
    }
    e.target.value = '';
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userAccount || !effectiveCanEdit) return;
    const shares = getSharePercentages(form);
    setSavingSettings(true);
    try {
      await saveAppSettings(
        {
          ...settings,
          ...form,
          appLogoUrl: (form.appLogoUrl || '').trim(),
          zakatRate: Number(form.zakatRate) || 0,
          investorSharePct: shares.investorSharePct,
          managementSharePct: shares.managementSharePct,
          anjarSharePct: shares.investorSharePct,
          mulkanSharePct: shares.managementSharePct,
          tempMin: Number(settings.tempMin) || 22,
          tempMax: Number(settings.tempMax) || 29,
          rhMin: Number(settings.rhMin) || 75,
          rhMax: Number(settings.rhMax) || 92,
          baglogExcellentMin: Number(settings.baglogExcellentMin) || 0.45,
          baglogGoodMin: Number(settings.baglogGoodMin) || 0.3,
          baglogFairMin: Number(settings.baglogFairMin) || 0.18,
          harvestWageRatePerKg: toIDR(settings.harvestWageRatePerKg),
          reportCutoffDay: Math.min(31, Math.max(1, Math.round(Number(form.reportCutoffDay) || 25))),
        },
        userAccount
      );
      pushToast('success', 'Pengaturan dan logo aplikasi berhasil disimpan.');
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan pengaturan', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingSettings(false);
    }
  };

  const guessTargetFromSheetName = (name: string): MigrationTarget => {
    const low = name.toLowerCase();
    if (low.includes('transaksi') || low.includes('keuangan') || low.includes('penjualan') || low.includes('opex') || low.includes('capex')) {
      return 'transactions';
    }
    if (low.includes('produksi') || low.includes('panen') || low.includes('baglog')) {
      return 'production';
    }
    if (low.includes('suhu') || low.includes('iklim') || low.includes('rh') || low.includes('kumbung')) {
      return 'climate';
    }
    if (low.includes('investor') || low.includes('pemodal') || low.includes('modal')) {
      return 'investors';
    }
    return 'skip';
  };

  const handleUploadWorkbook = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const wb = await parseExcelFile(file);
      setParsedWb(wb);
      const map: Record<string, MigrationTarget> = {};
      for (const sh of wb.sheets) {
        map[sh.name] = guessTargetFromSheetName(sh.name);
      }
      setSheetMapping(map);
      setMigrationReport(null);
      pushToast('info', `Workbook "${file.name}" terbaca (${wb.sheets.length} sheet).`);
    } catch (err) {
      pushToast('error', 'Gagal membaca workbook Excel', err instanceof Error ? err.message : undefined);
    }
    e.target.value = '';
  };

  const handleExecuteMigration = async () => {
    if (!userAccount || !effectiveSuperAdmin || !parsedWb) return;
    setMigrating(true);
    let imported = 0;
    let skipped = 0;
    const details: string[] = [];

    try {
      for (const sheet of parsedWb.sheets) {
        const target = sheetMapping[sheet.name] || 'skip';
        if (target === 'skip' || sheet.rows.length === 0) continue;

        let sheetOk = 0;
        let sheetSkip = 0;

        for (const r of sheet.rows) {
          const getCol = (candidates: string[]) => {
            for (const c of candidates) {
              const foundKey = Object.keys(r).find((k) => k.toLowerCase().includes(c));
              if (foundKey && r[foundKey] !== '' && r[foundKey] !== undefined) return r[foundKey];
            }
            return '';
          };

          if (target === 'transactions') {
            const date = String(getCol(['tanggal', 'date', 'tgl']) || new Date().toISOString().slice(0, 10)).slice(0, 10);
            const trxType = String(getCol(['jenis transaksi', 'trx', 'tipe', 'type']) || 'Penjualan');
            const category = String(getCol(['kategori', 'category']) || 'Reguler');
            const total = toIDR(Number(getCol(['total', 'nominal', 'jumlah rp', 'nilai'])) || 0);
            const desc = String(getCol(['deskripsi', 'keterangan', 'uraian', 'description']) || `${trxType} - ${category}`);

            // Duplicate check by date + trxType + total + description
            const isDup = transactions.some(
              (t) => t.date === date && t.trxType === trxType && toIDR(t.total) === total && t.description === desc
            );
            if (isDup || (total === 0 && !category.toLowerCase().includes('gratis'))) {
              sheetSkip++;
              continue;
            }
            await createCentralTransaction(
              {
                date,
                trxType,
                category,
                ownerName: String(getCol(['pemilik', 'owner']) || 'Tiramo Farm'),
                counterparty: String(getCol(['pihak', 'pelanggan', 'vendor', 'counterparty']) || 'Migrasi Excel'),
                description: desc,
                item: String(getCol(['item', 'produk']) || category),
                quantity: Number(getCol(['qty', 'volume', 'jumlah kg'])) || 1,
                unit: String(getCol(['satuan', 'unit']) || 'KG'),
                unitPrice: toIDR(Number(getCol(['harga', 'price'])) || total),
                total,
                paymentStatus: String(getCol(['status bayar', 'status']) || 'Lunas'),
                paymentMethod: String(getCol(['metode', 'method']) || 'Transfer Bank'),
                cycleId: String(getCol(['siklus', 'cycle']) || 'SIKLUS_1'),
              },
              userAccount,
              accounts
            );
            sheetOk++;
          } else if (target === 'production') {
            const date = String(getCol(['tanggal', 'date']) || new Date().toISOString().slice(0, 10)).slice(0, 10);
            const harvestKg = Number(getCol(['panen', 'harvest'])) || 0;
            if (harvestKg <= 0) {
              sheetSkip++;
              continue;
            }
            await addDoc(tenantCollection(userAccount, 'production'), {
              date,
              cycleId: String(getCol(['siklus', 'cycle']) || 'SIKLUS_1'),
              harvestKg,
              soldKg: Number(getCol(['terjual', 'sold'])) || 0,
              freeKg: Number(getCol(['gratis', 'free'])) || 0,
              baglogCount: Number(getCol(['baglog'])) || 0,
              notes: String(getCol(['catatan', 'notes']) || `Migrasi ${sheet.name}`),
              createdBy: userAccount.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            sheetOk++;
          } else if (target === 'climate') {
            const date = String(getCol(['tanggal', 'date']) || new Date().toISOString().slice(0, 10)).slice(0, 10);
            const t07 = Number(getCol(['suhu 07', 'temp 07', 't07', 'suhu'])) || 25;
            const r07 = Number(getCol(['rh 07', 'kelembapan 07', 'rh07', 'rh'])) || 85;
            const t12 = Number(getCol(['suhu 12', 'temp 12', 't12'])) || t07;
            const r12 = Number(getCol(['rh 12', 'kelembapan 12', 'rh12'])) || r07;
            const t15 = Number(getCol(['suhu 15', 'temp 15', 't15'])) || t07;
            const r15 = Number(getCol(['rh 15', 'kelembapan 15', 'rh15'])) || r07;
            const avgTemp = Number(((t07 + t12 + t15) / 3).toFixed(2));
            const avgRh = Number(((r07 + r12 + r15) / 3).toFixed(2));
            await addDoc(tenantCollection(userAccount, 'climateMonitoring'), {
              date,
              temp07: t07,
              rh07: r07,
              temp12: t12,
              rh12: r12,
              temp15: t15,
              rh15: r15,
              avgTemp,
              avgRh,
              tempStatus: avgTemp > settings.tempMax ? 'Terlalu Panas' : avgTemp < settings.tempMin ? 'Terlalu Dingin' : 'AMAN',
              rhStatus: avgRh > settings.rhMax ? 'Terlalu Lembap' : avgRh < settings.rhMin ? 'Terlalu Kering' : 'AMAN',
              warning: 'Migrasi Excel',
              cycleId: 'SIKLUS_1',
              createdBy: userAccount.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            sheetOk++;
          } else if (target === 'investors') {
            const name = String(getCol(['nama', 'investor']) || '').trim();
            if (!name || investors.some((i) => i.name.toLowerCase() === name.toLowerCase())) {
              sheetSkip++;
              continue;
            }
            await addDoc(tenantCollection(userAccount, 'investors'), {
              name,
              email: String(getCol(['email']) || '').toLowerCase(),
              agreedCapital: toIDR(Number(getCol(['disepakati', 'agreed'])) || 0),
              actualCapital: toIDR(Number(getCol(['aktual', 'modal'])) || 0),
              ownershipPct: Number(getCol(['kepemilikan', 'pct', '%'])) || 0,
              baglogCount: Number(getCol(['baglog'])) || 0,
              opexWeightPct: Number(getCol(['opex'])) || 0,
              capexWeightPct: Number(getCol(['capex'])) || 0,
              effectiveDate: new Date().toISOString().slice(0, 10),
              active: true,
              createdBy: userAccount.uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            sheetOk++;
          }
        }

        imported += sheetOk;
        skipped += sheetSkip;
        details.push(`${sheet.name} -> ${target}: ${sheetOk} masuk, ${sheetSkip} dilewati/duplikat`);
      }

      await addDoc(tenantCollection(userAccount, 'importJobs'), {
        jobType: 'MIGRATION',
        module: 'settings',
        fileName: parsedWb.fileName,
        rowCount: imported,
        status: 'Sukses',
        summary: details.join(' | ').slice(0, 490),
        createdBy: userAccount.uid,
        createdAt: serverTimestamp(),
      });

      await writeAuditLog({
        user: userAccount,
        actionType: 'Migrasi Workbook Excel',
        module: 'settings',
        afterSummary: `${parsedWb.fileName}: ${imported} baris diimpor, ${skipped} dilewati`,
        description: `Menjalankan wizard migrasi Excel dari file ${parsedWb.fileName}.`,
      });

      setMigrationReport({ imported, skipped, details });
      pushToast('success', `Migrasi selesai: ${imported} baris berhasil disimpan.`);
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Migrasi mengalami kendala', err instanceof Error ? err.message : undefined);
    } finally {
      setMigrating(false);
    }
  };

  const handleBackupBeforeReset = async () => {
    await exportRowsToExcel({
      fileName: `Backup_Tiramo_Farm_${new Date().toISOString().slice(0, 10)}.xlsx`,
      sheetName: 'Transaksi Backup',
      columns: [
        { key: 'trxNumber', header: 'No Transaksi', width: 20 },
        { key: 'date', header: 'Tanggal', width: 14 },
        { key: 'trxType', header: 'Jenis', width: 18 },
        { key: 'category', header: 'Kategori', width: 18 },
        { key: 'counterparty', header: 'Pihak', width: 22 },
        { key: 'total', header: 'Total', width: 18, isCurrency: true },
        { key: 'paymentStatus', header: 'Status', width: 14 },
        { key: 'cycleId', header: 'Siklus', width: 14 },
      ],
      rows: transactions as unknown as Record<string, unknown>[],
    });
    pushToast('success', 'Backup Excel transaksi berhasil diunduh.');
  };

  const handleResetOperational = async () => {
    if (!userAccount || !effectiveSuperAdmin) return;
    if (resetConfirmText.trim() !== 'RESET TIRAMO') {
      pushToast('warning', 'Ketik "RESET TIRAMO" persis untuk mengonfirmasi.');
      return;
    }
    const colsToClear = OPERATIONAL_COLLECTIONS_FOR_RESET.filter((g) =>
      selectedResetGroups.includes(g.key)
    ).flatMap((g) => g.collections);
    if (colsToClear.length === 0) {
      pushToast('warning', 'Pilih minimal satu modul data operasional.');
      return;
    }

    setResetting(true);
    try {
      const res = await resetOperationalData({
        collectionsToClear: colsToClear,
        periodStart: resetStart || undefined,
        periodEnd: resetEnd || undefined,
        actor: userAccount,
      });
      pushToast('success', `Reset selesai: ${res.deletedCount} dokumen operasional dihapus.`);
      setResetModalOpen(false);
      setResetConfirmText('');
      await refreshAllData();
    } catch (err) {
      pushToast('error', 'Gagal melakukan reset data', err instanceof Error ? err.message : undefined);
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Appearance & Viewport Settings */}
      <div className="ios-glass-card rounded-2xl p-5 space-y-5">
        <div>
          <h2 className="text-base font-bold">Tampilan & Responsivitas Perangkat</h2>
          <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
            Sesuaikan mode warna dan pratinjau ukuran layar untuk kenyamanan di berbagai perangkat.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <p className="text-xs font-semibold">Tema Tampilan</p>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'light', label: 'Light Mode', icon: Sun },
                  { id: 'dark', label: 'Dark Mode', icon: Moon },
                  { id: 'system', label: 'Default Perangkat', icon: Shield },
                ] as { id: ThemeMode; label: string; icon: typeof Sun }[]
              ).map((item) => {
                const Icon = item.icon;
                const active = themeMode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setThemeMode(item.id)}
                    className={`flex flex-col items-center gap-1.5 p-3 rounded-xl border text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] border-transparent'
                        : 'border-[#DCE5DE] dark:border-[#1E3D31] hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold">Pengaturan Ukuran Layar / Pratinjau</p>
            <div className="grid grid-cols-4 gap-2">
              {(
                [
                  { id: 'auto', label: 'Browser Penuh', icon: Monitor },
                  { id: 'desktop', label: 'Desktop', icon: Laptop },
                  { id: 'tablet', label: 'Tablet', icon: Tablet },
                  { id: 'mobile', label: 'Smartphone', icon: Smartphone },
                ] as { id: ViewportPreview; label: string; icon: typeof Monitor }[]
              ).map((vp) => {
                const VIcon = vp.icon;
                const active = viewportPreview === vp.id;
                return (
                  <button
                    key={vp.id}
                    type="button"
                    onClick={() => setViewportPreview(vp.id)}
                    className={`flex flex-col items-center gap-1.5 p-3 rounded-xl border text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] border-transparent'
                        : 'border-[#DCE5DE] dark:border-[#1E3D31] hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]'
                    }`}
                  >
                    <VIcon className="w-4 h-4" />
                    <span>{vp.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Personal Profile, Avatar & Theme Colors Quick Access */}
        <div className="pt-4 border-t border-[#DCE5DE] dark:border-[#1E3D31] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {userAccount?.photoURL ? (
              <img
                src={userAccount.photoURL}
                alt={userAccount.displayName}
                className="w-10 h-10 rounded-full object-cover border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-[#6D9773] text-white flex items-center justify-center font-bold text-sm">
                {userAccount?.displayName?.charAt(0) || 'U'}
              </div>
            )}
            <div>
              <p className="text-xs font-bold">{userAccount?.displayName || 'Profil Pengguna'}</p>
              <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                <span>Palet aktif:</span>
                <span className="inline-block w-3 h-3 rounded-full border border-black/10" style={{ backgroundColor: themeColors.primary }} />
                <span className="inline-block w-3 h-3 rounded-full border border-black/10" style={{ backgroundColor: themeColors.forest }} />
                <span className="inline-block w-3 h-3 rounded-full border border-black/10" style={{ backgroundColor: themeColors.gold }} />
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setProfileModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold"
          >
            <Palette className="w-3.5 h-3.5" />
            Edit Profil, Foto & Warna Tema
          </button>
        </div>

        <PWAInstallButton variant="card" />
      </div>

      {/* Farm Identity & Business Formula Parameters */}
      <form
        onSubmit={handleSaveSettings}
        className="ios-glass-card rounded-2xl p-5 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold">Profil Usaha & Parameter Rumus Bisnis</h2>
            <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
              Seluruh parameter persentase profit sharing, batas iklim kumbung, standar baglog, dan tarif upah bersifat dinamis.
            </p>
          </div>
          {effectiveCanEdit && (
            <button
              type="submit"
              disabled={savingSettings}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Save className="w-3.5 h-3.5" />
              {savingSettings ? 'Menyimpan...' : 'Simpan Pengaturan'}
            </button>
          )}
        </div>

        {/* Logo Aplikasi (Tampil saat loading awal website, halaman login, dan sidebar — bukan foto profil pengguna) */}
        <div className="p-4 rounded-2xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] flex flex-col sm:flex-row items-start sm:items-center gap-4">
          <motion.button
            type="button"
            layoutId={logoPreviewOpen ? undefined : 'settings-app-logo-hero'}
            whileTap={{ scale: 0.94 }}
            transition={IOS_SPRING_HERO}
            onClick={() => setLogoPreviewOpen(true)}
            title="Ketuk untuk perbesar logo aplikasi"
            className="rounded-2xl focus:outline-none focus:ring-2 focus:ring-[#6D9773] shrink-0"
          >
            <AppLogoMark
              logoUrl={form.appLogoUrl}
              alt="Pratinjau Logo Aplikasi"
              size="lg"
              className="border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </motion.button>
          <div className="flex-1 w-full space-y-2">
            <div>
              <p className="text-xs font-bold">Logo Aplikasi (FARMO HUB)</p>
              <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                Ditampilkan pada splash loading awal website, halaman login, dan bilah samping — terpisah dari foto profil pengguna.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {effectiveCanEdit && (
                <>
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    Unggah Logo Aplikasi
                    <input type="file" accept="image/*" onChange={handleUploadAppLogo} className="hidden" />
                  </label>
                  {form.appLogoUrl && (
                    <button
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, appLogoUrl: '' }))}
                      className="px-3 py-1.5 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium text-red-600 dark:text-red-400 whitespace-nowrap shrink-0"
                    >
                      Gunakan Logo Default
                    </button>
                  )}
                </>
              )}
            </div>
            <input
              type="url"
              disabled={!effectiveCanEdit}
              value={(form.appLogoUrl || '').startsWith('data:') ? '' : form.appLogoUrl || ''}
              onChange={(e) => setForm((prev) => ({ ...prev, appLogoUrl: e.target.value }))}
              placeholder="Atau tempel URL HTTPS gambar logo aplikasi (opsional)..."
              className="w-full px-3 py-1.5 text-xs rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] disabled:opacity-60"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
          <div>
            <label className="block font-medium mb-1">Nama Usaha</label>
            <input
              type="text"
              disabled={!effectiveCanEdit}
              value={form.farmName}
              onChange={(e) => setForm({ ...form, farmName: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">WhatsApp Usaha</label>
            <input
              type="text"
              disabled={!effectiveCanEdit}
              value={form.farmWhatsapp}
              onChange={(e) => setForm({ ...form, farmWhatsapp: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Informasi Rekening Pembayaran Invoice</label>
            <input
              type="text"
              disabled={!effectiveCanEdit}
              value={form.bankInfo}
              onChange={(e) => setForm({ ...form, bankInfo: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] disabled:opacity-60"
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <label className="block font-medium mb-1">Alamat Usaha</label>
            <input
              type="text"
              disabled={!effectiveCanEdit}
              value={form.farmAddress}
              onChange={(e) => setForm({ ...form, farmAddress: e.target.value })}
              className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] disabled:opacity-60"
            />
          </div>

          <div>
            <label className="block font-medium mb-1">Persentase Zakat (%)</label>
            <input
              type="number"
              step="0.1"
              disabled={!effectiveCanEdit}
              value={form.zakatRate}
              onChange={(e) => setForm({ ...form, zakatRate: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Porsi Investor (%)</label>
            <input
              type="number"
              step="0.1"
              disabled={!effectiveCanEdit}
              value={form.investorSharePct ?? form.anjarSharePct ?? 0}
              onChange={(e) => {
                const val = Number(e.target.value);
                setForm({ ...form, investorSharePct: val, anjarSharePct: val });
              }}
              className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">Porsi Management (%)</label>
            <input
              type="number"
              step="0.1"
              disabled={!effectiveCanEdit}
              value={form.managementSharePct ?? form.mulkanSharePct ?? 0}
              onChange={(e) => {
                const val = Number(e.target.value);
                setForm({ ...form, managementSharePct: val, mulkanSharePct: val });
              }}
              className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums disabled:opacity-60"
            />
          </div>

          <div>
            <label className="block font-medium mb-1">Tanggal Cutoff Laporan Bulanan</label>
            <input
              type="number"
              min={1}
              max={31}
              disabled={!effectiveCanEdit}
              value={form.reportCutoffDay}
              onChange={(e) => setForm({ ...form, reportCutoffDay: Number(e.target.value) })}
              className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums disabled:opacity-60"
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-2 p-3.5 rounded-2xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="font-bold flex items-center gap-1.5 text-[#0C3B2E] dark:text-[#9EC5A5]">
                <Sliders className="w-3.5 h-3.5" />
                Parameter Operasional Tersinkronisasi dari Master Data
              </p>
              <span className="px-2 py-0.5 rounded-md bg-[#6D9773]/20 text-[#0C3B2E] dark:text-[#9EC5A5] text-[10px] font-semibold">
                Kelola di Master Data → Parameter Operasional
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
              <div className="p-2 rounded-xl bg-white/80 dark:bg-[#0D1F18]/80 border border-[#DCE5DE]/70 dark:border-[#1E3D31]">
                <span className="text-[#4A6357] dark:text-[#98B4A6] block">Suhu Aman</span>
                <span className="font-bold tabular-nums">{settings.tempMin} – {settings.tempMax} °C</span>
              </div>
              <div className="p-2 rounded-xl bg-white/80 dark:bg-[#0D1F18]/80 border border-[#DCE5DE]/70 dark:border-[#1E3D31]">
                <span className="text-[#4A6357] dark:text-[#98B4A6] block">Kelembapan (RH)</span>
                <span className="font-bold tabular-nums">{settings.rhMin} – {settings.rhMax} %</span>
              </div>
              <div className="p-2 rounded-xl bg-white/80 dark:bg-[#0D1F18]/80 border border-[#DCE5DE]/70 dark:border-[#1E3D31]">
                <span className="text-[#4A6357] dark:text-[#98B4A6] block">Tarif Upah Panen</span>
                <span className="font-bold tabular-nums">{formatIDR(settings.harvestWageRatePerKg)}/KG</span>
              </div>
              <div className="p-2 rounded-xl bg-white/80 dark:bg-[#0D1F18]/80 border border-[#DCE5DE]/70 dark:border-[#1E3D31]">
                <span className="text-[#4A6357] dark:text-[#98B4A6] block">Ambang Baglog</span>
                <span className="font-bold tabular-nums">
                  {settings.baglogExcellentMin} / {settings.baglogGoodMin} / {settings.baglogFairMin}
                </span>
              </div>
            </div>
          </div>
        </div>
      </form>

      {/* Personal Google Drive Storage & Sync */}
      <div className="ios-glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-base font-bold flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-[#0C3B2E] dark:text-[#6D9773]" />
              Penyimpanan &amp; Cadangan Google Drive Pribadi
            </h2>
            <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
              Simpan cadangan penuh data workspace Anda (JSON &amp; Excel) ke folder khusus di Google Drive akun pribadi Anda, tanpa mengganggu sesi login utama.
            </p>
          </div>
          {driveConnected && !isOverviewReadOnly && (
            <button
              type="button"
              onClick={handleDisconnectDrive}
              disabled={driveBusy}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Unlink className="w-3.5 h-3.5" />
              Putuskan Koneksi Drive
            </button>
          )}
        </div>

        {isOverviewReadOnly ? (
          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300">
            Fitur Google Drive Pribadi dinonaktifkan selama Mode Overview Mitra (baca saja). Kembali ke workspace Anda untuk mencadangkan atau memulihkan data Drive.
          </div>
        ) : !driveConnected ? (
          <div className="p-4 rounded-2xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1 text-xs">
              <p className="font-semibold text-[#10241C] dark:text-[#ECF3EE] flex items-center gap-1.5">
                <Cloud className="w-4 h-4 text-[#6D9773]" />
                Hubungkan Google Drive Anda Kapan Saja
              </p>
              <p className="text-[#4A6357] dark:text-[#98B4A6]">
                Meskipun Anda masuk dengan Username, Email/Password, No. HP, atau Kode Mitra, Anda tetap dapat menghubungkan akun Google pribadi di sini untuk menyimpan file ke folder{' '}
                <strong>FARMO HUB - {settings.farmName}</strong>.
              </p>
            </div>
            <div className="shrink-0">
              <GoogleSignInButton
                onClick={handleConnectDrive}
                disabled={driveConnecting}
                label={driveConnecting ? 'Menghubungkan Drive...' : 'Hubungkan Google Drive'}
              />
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-[#EDF2EE] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <FolderOpen className="w-4 h-4 text-[#0C3B2E] dark:text-[#84B38B] shrink-0" />
                <div className="min-w-0">
                  <p className="font-bold text-[#10241C] dark:text-[#ECF3EE] truncate">
                    Terhubung: {driveEmail || 'Akun Google Drive Pribadi'}
                  </p>
                  <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] truncate">
                    Folder Khusus: FARMO HUB - {settings.farmName}
                  </p>
                </div>
              </div>
              {driveFolderUrl && (
                <a
                  href={driveFolderUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] font-semibold text-[#0C3B2E] dark:text-[#84B38B] hover:opacity-90 whitespace-nowrap"
                >
                  <span>Buka Folder di Drive</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleSaveNewJsonToDrive}
                disabled={driveBusy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold hover:opacity-90 disabled:opacity-50"
              >
                <FileJson className="w-3.5 h-3.5" />
                {driveBusy ? 'Memproses...' : 'Simpan Cadangan Data (JSON)'}
              </button>
              <button
                type="button"
                onClick={handleSaveExcelToDrive}
                disabled={driveBusy}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] bg-white dark:bg-[#0D1F18] text-xs font-semibold hover:bg-[#EDF2EE] dark:hover:bg-[#122A21] disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#6D9773]" />
                Simpan Laporan Excel (.xlsx)
              </button>
              <button
                type="button"
                onClick={handleRefreshDrive}
                disabled={driveBusy}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium hover:bg-[#EDF2EE] dark:hover:bg-[#122A21] disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${driveBusy ? 'animate-spin' : ''}`} />
                Muat Ulang
              </button>
            </div>

            {driveFiles.length === 0 ? (
              <p className="text-xs text-[#4A6357] dark:text-[#98B4A6] py-3 border-t border-[#DCE5DE] dark:border-[#1E3D31]">
                Belum ada file cadangan di folder Drive workspace ini. Klik &quot;Simpan Cadangan Data (JSON)&quot; atau &quot;Simpan Laporan Excel (.xlsx)&quot; untuk mulai mencadangkan.
              </p>
            ) : (
              <div className="overflow-x-auto border border-[#DCE5DE] dark:border-[#1E3D31] rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-[#EDF2EE] dark:bg-[#122A21] text-[#4A6357] dark:text-[#98B4A6]">
                    <tr>
                      <th className="px-3 py-2 text-left">Nama File</th>
                      <th className="px-3 py-2 text-left">Terakhir Diubah</th>
                      <th className="px-3 py-2 text-right">Ukuran</th>
                      <th className="px-3 py-2 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
                    {driveFiles.map((file) => {
                      const isJson =
                        file.mimeType === 'application/json' ||
                        file.name.toLowerCase().endsWith('.json');
                      return (
                        <tr key={file.id} className="hover:bg-[#F6F8F6] dark:hover:bg-[#122A21]/60">
                          <td className="px-3 py-2 font-medium">
                            <div className="flex items-center gap-2">
                              {isJson ? (
                                <FileJson className="w-3.5 h-3.5 text-[#0C3B2E] dark:text-[#6D9773] shrink-0" />
                              ) : (
                                <FileSpreadsheet className="w-3.5 h-3.5 text-[#BB8A52] shrink-0" />
                              )}
                              <span className="truncate max-w-[240px] sm:max-w-xs">{file.name}</span>
                            </div>
                          </td>
                          <td className="px-3 py-2 text-[#4A6357] dark:text-[#98B4A6] tabular-nums whitespace-nowrap">
                            {file.modifiedTime ? new Date(file.modifiedTime).toLocaleString('id-ID') : '-'}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-[#4A6357] dark:text-[#98B4A6]">
                            {formatDriveSize(file.size)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <div className="inline-flex items-center justify-end gap-1">
                              {file.webViewLink && (
                                <a
                                  href={file.webViewLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="p-1.5 rounded-lg hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                                  title="Buka File di Google Drive"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              )}
                              {isJson && (
                                <>
                                  <button
                                    type="button"
                                    disabled={driveBusy}
                                    onClick={() => setOverwriteDriveTarget(file)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-[#DCE5DE] dark:border-[#1E3D31] text-[11px] font-semibold hover:bg-[#EDF2EE] dark:hover:bg-[#122A21] disabled:opacity-50"
                                    title="Timpa file ini dengan snapshot data terbaru"
                                  >
                                    <Save className="w-3 h-3" />
                                    Timpa
                                  </button>
                                  <button
                                    type="button"
                                    disabled={driveBusy}
                                    onClick={() => setRestoreDriveTarget(file)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-[11px] font-semibold hover:opacity-90 disabled:opacity-50"
                                    title="Pulihkan snapshot JSON ini ke workspace Anda"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    Pulihkan
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                disabled={driveBusy}
                                onClick={() => setDeleteDriveTarget(file)}
                                className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 disabled:opacity-50"
                                title="Hapus file dari Google Drive"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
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
        )}
      </div>

      {/* Excel Workbook Migration Wizard (Super Admin) */}
      {effectiveSuperAdmin && (
        <div className="ios-glass-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-[#6D9773]" />
                Wizard Migrasi Workbook Excel (`TIRAMO FARM IMS.xlsx`)
              </h2>
              <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
                Unggah workbook Excel multi-sheet untuk memetakan sheet ke Firestore, mendeteksi duplikat, dan membuat jurnal otomatis.
              </p>
            </div>
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              Pilih File .xlsx
              <input type="file" accept=".xlsx" onChange={handleUploadWorkbook} className="hidden" />
            </label>
          </div>

          {parsedWb && (
            <div className="space-y-4">
              <p className="text-xs font-semibold">
                Pratinjau Workbook: {parsedWb.fileName} ({parsedWb.sheets.length} sheet)
              </p>
              <div className="overflow-x-auto border border-[#DCE5DE] dark:border-[#1E3D31] rounded-xl">
                <table className="w-full text-xs">
                  <thead className="bg-[#EDF2EE] dark:bg-[#122A21]">
                    <tr>
                      <th className="px-3 py-2 text-left">Nama Sheet</th>
                      <th className="px-3 py-2 text-right">Baris Terdeteksi</th>
                      <th className="px-3 py-2 text-left">Header Utama</th>
                      <th className="px-3 py-2 text-left">Target Modul IMS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE5DE] dark:divide-[#1E3D31]">
                    {parsedWb.sheets.map((sh) => (
                      <tr key={sh.name}>
                        <td className="px-3 py-2 font-semibold">{sh.name}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{sh.rows.length}</td>
                        <td className="px-3 py-2 text-[#4A6357] dark:text-[#98B4A6] truncate max-w-xs">
                          {sh.headers.slice(0, 6).join(', ')}
                        </td>
                        <td className="px-3 py-2">
                          <SearchableSelect
                            ariaLabel={`Target modul untuk sheet ${sh.name}`}
                            value={sheetMapping[sh.name] || 'skip'}
                            onChange={(val) =>
                              setSheetMapping((prev) => ({
                                ...prev,
                                [sh.name]: val as MigrationTarget,
                              }))
                            }
                            searchPlaceholder="Cari modul tujuan..."
                            options={[
                              { value: 'skip', label: 'Lewati Sheet' },
                              { value: 'transactions', label: 'Transaksi Keuangan (+ Jurnal)' },
                              { value: 'production', label: 'Produksi & Panen' },
                              { value: 'climate', label: 'Monitoring Suhu & RH' },
                              { value: 'investors', label: 'Data Investor' },
                            ]}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleExecuteMigration}
                  disabled={migrating}
                  className="px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50"
                >
                  {migrating ? 'Memigrasi ke Firestore...' : 'Konfirmasi & Jalankan Migrasi'}
                </button>
              </div>
            </div>
          )}

          {migrationReport && (
            <div className="p-4 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] text-xs space-y-1">
              <p className="font-bold">
                Ringkasan Migrasi: {migrationReport.imported} baris masuk · {migrationReport.skipped} dilewati
              </p>
              {migrationReport.details.map((d, idx) => (
                <p key={idx} className="text-[#4A6357] dark:text-[#98B4A6]">
                  • {d}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Super Admin Operational Reset Zone */}
      {effectiveSuperAdmin && (
        <div className="ios-glass-card border-red-300 dark:border-red-900/60 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-red-700 dark:text-red-400 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4" />
                Reset Data Operasional (Khusus Super Admin)
              </h2>
              <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
                Menghapus data operasional atau per periode tanpa menghapus akun pengguna, hak akses, master data, pengaturan, dan audit log.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleBackupBeforeReset}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
              >
                <Download className="w-3.5 h-3.5" />
                Unduh Backup Excel
              </button>
              <button
                type="button"
                onClick={() => setResetModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Reset Data Operasional
              </button>
            </div>
          </div>
          <div className="text-xs text-[#4A6357] dark:text-[#98B4A6] flex flex-wrap gap-4">
            <span>Transaksi: {transactions.length}</span>
            <span>Penjualan: {sales.length}</span>
            <span>Produksi: {production.length}</span>
            <span>Iklim: {climate.length}</span>
          </div>
        </div>
      )}

      <Modal
        open={resetModalOpen}
        onClose={() => setResetModalOpen(false)}
        title="Konfirmasi Reset Data Operasional"
        subtitle="Tindakan ini permanen. Disarankan mengunduh Backup Excel sebelum melanjutkan."
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4 text-xs">
          <div>
            <p className="font-semibold mb-2">Pilih Cakupan Modul:</p>
            <div className="space-y-1.5">
              {OPERATIONAL_COLLECTIONS_FOR_RESET.map((grp) => (
                <label key={grp.key} className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedResetGroups.includes(grp.key)}
                    onChange={(e) =>
                      setSelectedResetGroups((prev) =>
                        e.target.checked ? [...prev, grp.key] : prev.filter((k) => k !== grp.key)
                      )
                    }
                    className="w-4 h-4 accent-red-600"
                  />
                  <span>{grp.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium mb-1">Dari Tanggal (Opsional)</label>
              <input
                type="date"
                value={resetStart}
                onChange={(e) => setResetStart(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Sampai Tanggal (Opsional)</label>
              <input
                type="date"
                value={resetEnd}
                onChange={(e) => setResetEnd(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold mb-1 text-red-700 dark:text-red-400">
              Ketik "RESET TIRAMO" untuk mengonfirmasi:
            </label>
            <input
              type="text"
              value={resetConfirmText}
              onChange={(e) => setResetConfirmText(e.target.value)}
              placeholder="RESET TIRAMO"
              className="w-full px-3 py-2 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-red-300 dark:border-red-900 tabular-nums"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setResetModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] font-medium"
            >
              Batal
            </button>
            <button
              type="button"
              onClick={handleResetOperational}
              disabled={resetting || resetConfirmText.trim() !== 'RESET TIRAMO'}
              className="px-4 py-2 rounded-xl bg-red-600 text-white font-semibold disabled:opacity-40"
            >
              {resetting ? 'Menghapus...' : 'Eksekusi Reset Permanen'}
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        open={logoPreviewOpen}
        onClose={() => setLogoPreviewOpen(false)}
        title="Pratinjau Logo Aplikasi"
        subtitle="Logo yang ditampilkan saat loading awal, halaman login, dan bilah navigasi"
        maxWidthClass="max-w-sm"
        layoutId="settings-app-logo-hero"
      >
        <div className="flex flex-col items-center text-center space-y-4">
          <AppLogoMark
            logoUrl={form.appLogoUrl}
            alt="Logo Aplikasi FARMO HUB"
            size="xl"
            className="shadow-xl ring-1 ring-[#DCE5DE] dark:ring-[#1E3D31]"
          />
          <div className="space-y-1">
            <p className="text-sm font-bold text-[#10241C] dark:text-[#ECF3EE]">FARMO HUB</p>
            <p className="text-xs text-[#435C50] dark:text-[#A1BDB0]">
              Integrated Mushroom Management System
            </p>
          </div>
          <button
            type="button"
            onClick={() => setLogoPreviewOpen(false)}
            className="w-full py-2.5 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold"
          >
            Tutup Pratinjau
          </button>
        </div>
      </Modal>

      <EditProfileModal open={profileModalOpen} onClose={() => setProfileModalOpen(false)} />

      <ConfirmModal
        open={Boolean(overwriteDriveTarget)}
        onClose={() => setOverwriteDriveTarget(null)}
        onConfirm={handleConfirmOverwriteDrive}
        title="Perbarui File Cadangan Google Drive"
        message={`Timpa isi file "${overwriteDriveTarget?.name || ''}" di Google Drive Anda dengan snapshot data workspace terbaru saat ini?`}
        confirmLabel="Timpa & Simpan"
        loading={driveBusy}
      />

      <ConfirmModal
        open={Boolean(restoreDriveTarget)}
        onClose={() => setRestoreDriveTarget(null)}
        onConfirm={handleConfirmRestoreDrive}
        title="Pulihkan Data dari Google Drive"
        message={`Pulihkan data workspace dari cadangan "${restoreDriveTarget?.name || ''}" ke Firestore workspace Anda? Data yang sudah ada dengan ID sama akan diperbarui, sedangkan entri jurnal yang sudah dikunci tetap dipertahankan.`}
        confirmLabel="Pulihkan ke Workspace"
        loading={driveBusy}
      />

      <ConfirmModal
        open={Boolean(deleteDriveTarget)}
        onClose={() => setDeleteDriveTarget(null)}
        onConfirm={handleConfirmDeleteDrive}
        title="Hapus File Google Drive"
        message={`Hapus permanen file "${deleteDriveTarget?.name || ''}" dari Google Drive pribadi Anda?`}
        confirmLabel="Hapus File"
        danger
        loading={driveBusy}
      />
    </div>
  );
}
