import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  BookOpen,
  Briefcase,
  Calculator,
  CalendarCheck,
  CheckSquare,
  Database,
  Eye,
  FileSpreadsheet,
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  Package,
  PieChart,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Smartphone,
  Sparkles,
  Sun,
  Moon,
  Laptop,
  Tablet,
  Thermometer,
  TrendingUp,
  UserCog,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useApp } from '../../context/AppContext';
import {
  IOS_SPRING_HERO,
  IOS_SPRING_SHEET,
  IOS_SPRING_SNAPPY,
  IOS_SPRING_TAB,
  modalBackdropVariants,
  pageTransitionVariants,
} from '../../lib/motion';
import { canViewUsersModule, hasUserPermission } from '../../lib/rbac';
import { isIsolatedTenant } from '../../lib/tenantDb';
import { ModuleKey } from '../../types/ims';
import { ElasticScrollArea } from '../ui/MotionPrimitives';
import { Modal } from '../ui/UiPrimitives';
import { AppLogoMark } from './AppLogoMark';
import { EditProfileModal } from './EditProfileModal';
import { FarmoCompanyProfileCard } from './FarmoCompanyProfileCard';
import { PWAInstallButton } from './PWAInstallButton';

interface MenuItem {
  key: ModuleKey;
  label: string;
  group: string;
  icon: React.ComponentType<{ className?: string }>;
}

const MENU_ITEMS: MenuItem[] = [
  { key: 'dashboard', label: 'Dashboard', group: 'Ringkasan', icon: LayoutDashboard },
  { key: 'statistics', label: 'Statistik', group: 'Ringkasan', icon: BarChart3 },
  { key: 'transactions', label: 'Transaksi', group: 'Keuangan', icon: FileSpreadsheet },
  { key: 'invoices', label: 'Invoice', group: 'Keuangan', icon: FileText },
  { key: 'production', label: 'Produksi & Baglog', group: 'Operasional', icon: Package },
  { key: 'payroll', label: 'Absensi & Upah', group: 'Operasional', icon: CalendarCheck },
  { key: 'climate', label: 'Monitoring Suhu & RH', group: 'Operasional', icon: Thermometer },
  { key: 'sales', label: 'Data Penjualan', group: 'Keuangan', icon: TrendingUp },
  { key: 'journal', label: 'Jurnal Umum', group: 'Keuangan', icon: BookOpen },
  { key: 'opex', label: 'OPEX', group: 'Keuangan', icon: Wallet },
  { key: 'capex', label: 'CAPEX', group: 'Keuangan', icon: Briefcase },
  { key: 'salesMonitor', label: 'Monitor Penjualan', group: 'Analisis', icon: Activity },
  { key: 'profitSharing', label: 'Profit Sharing', group: 'Analisis', icon: PieChart },
  { key: 'simulation', label: 'Simulasi Profit', group: 'Analisis', icon: Calculator },
  { key: 'geminiAi', label: 'Gemini AI Analis', group: 'Analisis', icon: Sparkles },
  { key: 'reconciliation', label: 'Rekonsiliasi & Audit', group: 'Audit & Sistem', icon: CheckSquare },
  { key: 'masterData', label: 'Master Data', group: 'Audit & Sistem', icon: Database },
  { key: 'auditLogs', label: 'Histori Aktivitas', group: 'Audit & Sistem', icon: History },
  { key: 'users', label: 'Manajemen Pengguna', group: 'Audit & Sistem', icon: Users },
  { key: 'settings', label: 'Pengaturan Aplikasi', group: 'Audit & Sistem', icon: Settings },
];

export function AppShell({
  activeModule,
  onSelectModule,
  children,
}: {
  activeModule: ModuleKey;
  onSelectModule: (mod: ModuleKey) => void;
  children: React.ReactNode;
}) {
  const {
    userAccount,
    logoutUser,
    refreshAllData,
    dataLoading,
    themeMode,
    setThemeMode,
    viewportPreview,
    setViewportPreview,
    settings,
    partnerOverview,
    exitPartnerOverview,
    subscriptionStatus,
  } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [brandPreviewOpen, setBrandPreviewOpen] = useState(false);
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);
  const [quickSearchQuery, setQuickSearchQuery] = useState('');
  const quickInputRef = useRef<HTMLInputElement>(null);

  const visibleItems = useMemo(
    () =>
      MENU_ITEMS.filter((it) => {
        if (partnerOverview) {
          return true;
        }
        return it.key === 'users'
          ? canViewUsersModule(userAccount)
          : hasUserPermission(userAccount, it.key, 'view');
      }),
    [userAccount, partnerOverview]
  );

  const quickSearchMatches = useMemo(() => {
    const q = quickSearchQuery.trim().toLowerCase();
    if (!q) return visibleItems.slice(0, 6);
    return visibleItems
      .filter((it) => it.label.toLowerCase().includes(q) || it.group.toLowerCase().includes(q))
      .slice(0, 7);
  }, [visibleItems, quickSearchQuery]);

  useEffect(() => {
    if (quickSearchOpen) {
      const t = window.setTimeout(() => quickInputRef.current?.focus(), 60);
      return () => window.clearTimeout(t);
    }
    setQuickSearchQuery('');
  }, [quickSearchOpen]);

  const currentTitle = MENU_ITEMS.find((m) => m.key === activeModule)?.label || 'Dashboard';
  const groups = ['Ringkasan', 'Keuangan', 'Operasional', 'Analisis', 'Audit & Sistem'];

  const viewportContainerClass =
    viewportPreview === 'mobile'
      ? 'max-w-[430px] mx-auto border-x border-[#DCE5DE] dark:border-[#1E3D31] shadow-lg'
      : viewportPreview === 'tablet'
      ? 'max-w-[820px] mx-auto border-x border-[#DCE5DE] dark:border-[#1E3D31] shadow-lg'
      : 'w-full';

  const renderNavContent = (isDrawer = false) => (
    <div className="flex flex-col h-full">
      <div className="px-5 py-5 border-b border-white/12 flex items-center justify-between gap-2">
        <motion.button
          type="button"
          layoutId={!isDrawer && !brandPreviewOpen ? 'shell-brand-hero' : undefined}
          whileTap={{ scale: 0.96 }}
          transition={IOS_SPRING_HERO}
          onClick={() => {
            setBrandPreviewOpen(true);
            setMobileOpen(false);
          }}
          className="flex items-center gap-3 min-w-0 text-left rounded-2xl p-1 -m-1 hover:bg-white/10"
          title="Lihat Identitas Aplikasi"
        >
          <AppLogoMark
            logoUrl={settings.appLogoUrl}
            alt="Logo Aplikasi FARMO HUB"
            size="sm"
            className="border-white/25"
          />
          <div className="min-w-0">
            <p className="text-sm font-bold text-white truncate">FARMO HUB</p>
            <p className="text-xs text-white/75 truncate">
              {partnerOverview
                ? `Overview · ${partnerOverview.workspaceName}`
                : isIsolatedTenant(userAccount)
                ? `Akun Mitra · ${settings.farmName}`
                : settings.farmName}
            </p>
            {isIsolatedTenant(userAccount) &&
              !partnerOverview &&
              subscriptionStatus.hasSubscriptionWindow && (
                <span
                  className={`inline-block mt-1 px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                    subscriptionStatus.isAccessAllowed
                      ? 'bg-[#6D9773]/25 text-[#D8EBDC]'
                      : 'bg-red-500/25 text-red-200'
                  }`}
                >
                  {subscriptionStatus.label}
                </span>
              )}
          </div>
        </motion.button>
        <motion.button
          type="button"
          whileTap={{ scale: 0.92 }}
          transition={IOS_SPRING_SNAPPY}
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-2 rounded-full bg-white/10 text-white/85 hover:text-white"
          aria-label="Tutup menu"
        >
          <X className="w-4 h-4" />
        </motion.button>
      </div>

      <ElasticScrollArea mode="container" className="flex-1 px-3 py-4" maxPull={38}>
        <div className="space-y-5">
          {groups.map((grp) => {
            const items = visibleItems.filter((it) => it.group === grp);
            if (items.length === 0) return null;
            return (
              <div key={grp} className="space-y-1">
                <p className="px-3 text-[11px] font-semibold text-white/55">{grp}</p>
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = activeModule === item.key;
                  return (
                    <motion.button
                      key={item.key}
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      transition={IOS_SPRING_SNAPPY}
                      onClick={() => {
                        onSelectModule(item.key);
                        setMobileOpen(false);
                      }}
                      className={`relative w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs sm:text-[13px] font-medium text-left ${
                        active ? 'text-[#07130F] font-semibold' : 'text-white/85 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId={isDrawer ? 'drawer-active-pill' : 'sidebar-active-pill'}
                          transition={IOS_SPRING_SNAPPY}
                          className="absolute inset-0 rounded-xl bg-[#6D9773] shadow-sm"
                        />
                      )}
                      <Icon className="w-4 h-4 shrink-0 relative z-10" />
                      <span className="truncate relative z-10">{item.label}</span>
                    </motion.button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </ElasticScrollArea>

      {userAccount && (
        <div className="p-4 border-t border-white/12 space-y-2.5">
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            transition={IOS_SPRING_SNAPPY}
            onClick={() => {
              setProfileOpen(true);
              setMobileOpen(false);
            }}
            className="w-full flex items-center gap-3 min-w-0 p-2 -mx-1 rounded-xl hover:bg-white/10 text-left"
            title="Edit Profil, Foto, & Tema Warna"
          >
            {userAccount.photoURL ? (
              <img
                src={userAccount.photoURL}
                alt={userAccount.displayName}
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-xl object-cover shrink-0 border border-white/25"
              />
            ) : (
              <div className="w-9 h-9 rounded-xl bg-[#BB8A52] text-white flex items-center justify-center text-xs font-bold shrink-0">
                {userAccount.displayName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-white truncate">{userAccount.displayName}</p>
              <p className="text-[11px] text-white/75 truncate">
                {userAccount.role} · Edit Profil
              </p>
            </div>
            <UserCog className="w-4 h-4 text-white/75 shrink-0" />
          </motion.button>
          <PWAInstallButton variant="sidebar" />
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            transition={IOS_SPRING_SNAPPY}
            onClick={logoutUser}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-white/12 hover:bg-white/18 text-xs font-medium text-white"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Keluar</span>
          </motion.button>
        </div>
      )}
    </div>
  );

  // Mobile bottom quick nav (4 primary items + menu button, compact <= 58px)
  const mobileQuickKeys: ModuleKey[] = ['dashboard', 'transactions', 'production', 'profitSharing'];
  const mobileQuickItems = visibleItems.filter((it) => mobileQuickKeys.includes(it.key)).slice(0, 4);

  return (
    <div className="min-h-screen flex bg-[#F3F6F4] dark:bg-[#06110D] text-[#10241C] dark:text-[#ECF3EE]">
      {/* Glassmorphic Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-[260px] lg:flex-col lg:fixed lg:inset-y-0 ios-glass-sidebar no-print z-30">
        {renderNavContent(false)}
      </aside>

      {/* Swipeable Elastic Mobile Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex no-print">
            <motion.div
              key="drawer-backdrop"
              variants={modalBackdropVariants}
              initial="hidden"
              animate="visible"
              exit="exit"
              className="fixed inset-0 bg-black/45 backdrop-blur-sm"
              onClick={() => setMobileOpen(false)}
            />
            <motion.aside
              key="drawer-panel"
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={IOS_SPRING_SHEET}
              drag="x"
              dragConstraints={{ left: -300, right: 0 }}
              dragElastic={{ left: 0.08, right: 0.2 }}
              onDragEnd={(_, info) => {
                if (info.offset.x < -75 || info.velocity.x < -380) {
                  setMobileOpen(false);
                }
              }}
              className="relative w-72 max-w-[85vw] ios-glass-sidebar h-full z-10 shadow-2xl"
            >
              {renderNavContent(true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-[260px] flex flex-col min-w-0">
        {/* Glassmorphic Sticky Top Bar */}
        <header className="sticky top-0 z-20 ios-glass-bar border-b border-[#DCE5DE]/70 dark:border-[#1E3D31]/80 px-4 sm:px-6 py-2.5 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <motion.button
              type="button"
              whileTap={{ scale: 0.92 }}
              transition={IOS_SPRING_SNAPPY}
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-[#DCE5DE]/80 dark:border-[#1E3D31] bg-white/60 dark:bg-[#122A21]/70 text-[#10241C] dark:text-[#ECF3EE]"
              aria-label="Buka menu navigasi"
            >
              <Menu className="w-5 h-5" />
            </motion.button>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-[#435C50] dark:text-[#A1BDB0]">
                <span className="truncate max-w-[140px] sm:max-w-none">{settings.farmName}</span>
                <span aria-hidden="true">/</span>
                <span className="truncate">{currentTitle}</span>
              </div>
              <h1 className="text-base sm:text-lg font-bold text-[#10241C] dark:text-[#ECF3EE] truncate">
                {currentTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Morphing Quick-Jump Search Island */}
            <div className="relative hidden md:block">
              <motion.div
                layout
                transition={IOS_SPRING_SHEET}
                className={`flex items-center rounded-full border border-[#DCE5DE]/90 dark:border-[#1E3D31] bg-white/80 dark:bg-[#122A21]/80 backdrop-blur-md overflow-hidden ${
                  quickSearchOpen ? 'w-60 px-3 py-1.5 shadow-lg' : 'w-auto'
                }`}
              >
                {quickSearchOpen ? (
                  <>
                    <Search className="w-3.5 h-3.5 text-[#435C50] dark:text-[#A1BDB0] shrink-0 mr-2" />
                    <input
                      ref={quickInputRef}
                      type="text"
                      value={quickSearchQuery}
                      onChange={(e) => setQuickSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setQuickSearchOpen(false);
                        if (e.key === 'Enter' && quickSearchMatches.length > 0) {
                          onSelectModule(quickSearchMatches[0].key);
                          setQuickSearchOpen(false);
                        }
                      }}
                      placeholder="Lompat ke modul..."
                      className="w-full bg-transparent text-xs text-[#10241C] dark:text-[#ECF3EE] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setQuickSearchOpen(false)}
                      aria-label="Tutup pencarian cepat"
                      className="p-0.5 rounded-full text-[#435C50] dark:text-[#A1BDB0] hover:text-[#10241C] dark:hover:text-white ml-1"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setQuickSearchOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#435C50] dark:text-[#A1BDB0] hover:text-[#10241C] dark:hover:text-white whitespace-nowrap"
                    title="Cari & pindah modul cepat"
                  >
                    <Search className="w-3.5 h-3.5 shrink-0" />
                    <span>Cari Menu</span>
                  </button>
                )}
              </motion.div>

              <AnimatePresence>
                {quickSearchOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.97 }}
                    transition={IOS_SPRING_SNAPPY}
                    className="absolute right-0 mt-2 w-64 rounded-2xl ios-glass-sheet p-1.5 z-40"
                  >
                    {quickSearchMatches.length === 0 ? (
                      <p className="px-3 py-2.5 text-xs text-[#435C50] dark:text-[#A1BDB0]">
                        Modul tidak ditemukan.
                      </p>
                    ) : (
                      quickSearchMatches.map((m) => {
                        const MIcon = m.icon;
                        return (
                          <button
                            key={m.key}
                            type="button"
                            onClick={() => {
                              onSelectModule(m.key);
                              setQuickSearchOpen(false);
                            }}
                            className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-left text-xs hover:bg-[#EDF2EE]/90 dark:hover:bg-[#122A21]/90"
                          >
                            <MIcon className="w-3.5 h-3.5 text-[#0C3B2E] dark:text-[#6D9773] shrink-0" />
                            <span className="font-medium truncate flex-1">{m.label}</span>
                            <span className="text-[10px] text-[#435C50] dark:text-[#A1BDB0]">{m.group}</span>
                          </button>
                        );
                      })
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Viewport Switcher (Desktop only, sliding pill) */}
            <div className="hidden xl:flex items-center gap-0.5 p-1 rounded-xl bg-[#EDF2EE]/80 dark:bg-[#122A21]/80 border border-[#DCE5DE]/60 dark:border-[#1E3D31]/60">
              {(
                [
                  { id: 'auto', icon: Monitor, title: 'Tampilan Otomatis' },
                  { id: 'desktop', icon: Laptop, title: 'Desktop' },
                  { id: 'tablet', icon: Tablet, title: 'Tablet' },
                  { id: 'mobile', icon: Smartphone, title: 'Smartphone' },
                ] as const
              ).map((vp) => {
                const VIcon = vp.icon;
                const active = viewportPreview === vp.id;
                return (
                  <button
                    key={vp.id}
                    type="button"
                    title={vp.title}
                    onClick={() => setViewportPreview(vp.id)}
                    className={`relative p-1.5 rounded-lg ${
                      active
                        ? 'text-[#0C3B2E] dark:text-[#6D9773]'
                        : 'text-[#435C50] dark:text-[#A1BDB0]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="viewport-seg-pill"
                        transition={IOS_SPRING_SNAPPY}
                        className="absolute inset-0 rounded-lg bg-white dark:bg-[#0D1F18] shadow-xs"
                      />
                    )}
                    <VIcon className="w-4 h-4 relative z-10" />
                  </button>
                );
              })}
            </div>

            {/* Theme Switcher (Sliding pill) */}
            <div className="flex items-center gap-0.5 p-1 rounded-xl bg-[#EDF2EE]/80 dark:bg-[#122A21]/80 border border-[#DCE5DE]/60 dark:border-[#1E3D31]/60">
              {(
                [
                  { id: 'light', icon: Sun, title: 'Light Mode' },
                  { id: 'dark', icon: Moon, title: 'Dark Mode' },
                  { id: 'system', icon: Shield, title: 'Default Perangkat' },
                ] as const
              ).map((th) => {
                const TIcon = th.icon;
                const active = themeMode === th.id;
                return (
                  <button
                    key={th.id}
                    type="button"
                    title={th.title}
                    onClick={() => setThemeMode(th.id)}
                    className={`relative p-1.5 rounded-lg ${
                      active
                        ? 'text-[#0C3B2E] dark:text-[#6D9773]'
                        : 'text-[#435C50] dark:text-[#A1BDB0]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="theme-seg-pill"
                        transition={IOS_SPRING_SNAPPY}
                        className="absolute inset-0 rounded-lg bg-white dark:bg-[#0D1F18] shadow-xs"
                      />
                    )}
                    <TIcon className="w-4 h-4 relative z-10" />
                  </button>
                );
              })}
            </div>

            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              transition={IOS_SPRING_SNAPPY}
              onClick={() => setProfileOpen(true)}
              title="Edit Profil, Foto, & Warna Tema"
              className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl border border-[#DCE5DE]/80 dark:border-[#1E3D31] bg-white/70 dark:bg-[#122A21]/70 hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
            >
              {userAccount?.photoURL ? (
                <img
                  src={userAccount.photoURL}
                  alt={userAccount.displayName}
                  referrerPolicy="no-referrer"
                  className="w-6 h-6 rounded-lg object-cover"
                />
              ) : (
                <div className="w-6 h-6 rounded-lg bg-[#BB8A52] text-white flex items-center justify-center text-[10px] font-bold">
                  {(userAccount?.displayName || 'U').slice(0, 2).toUpperCase()}
                </div>
              )}
              <span className="hidden xl:inline text-xs font-medium max-w-[110px] truncate">
                {userAccount?.displayName}
              </span>
            </motion.button>

            <PWAInstallButton variant="compact" />

            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              transition={IOS_SPRING_SNAPPY}
              onClick={refreshAllData}
              disabled={dataLoading}
              title="Sinkronkan ulang data Firestore"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${dataLoading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Segarkan</span>
            </motion.button>
          </div>
        </header>

        {partnerOverview && (
          <div className="sticky top-[57px] z-20 px-4 sm:px-6 py-2.5 bg-amber-50/95 dark:bg-amber-950/90 backdrop-blur-md border-b border-amber-300/70 dark:border-amber-800/70 flex flex-wrap items-center justify-between gap-2.5 no-print">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="inline-flex items-center justify-center w-7 h-7 rounded-xl bg-amber-600/15 text-amber-800 dark:text-amber-300 shrink-0">
                <Eye className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <p className="text-xs font-bold text-amber-950 dark:text-amber-200 truncate">
                  Mode Overview Mitra: {partnerOverview.workspaceName}{' '}
                  {partnerOverview.partnerCode ? `(${partnerOverview.partnerCode})` : ''}
                </p>
                <p className="text-[11px] text-amber-800 dark:text-amber-300/90 truncate">
                  Mode Baca Saja · Super Admin Tiramo Farm
                </p>
              </div>
            </div>
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              transition={IOS_SPRING_SNAPPY}
              onClick={async () => {
                await exitPartnerOverview();
                onSelectModule('users');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Kembali ke Tiramo Farm</span>
            </motion.button>
          </div>
        )}

        {/* Elastic Rubber-Band Main Viewport */}
        <main className={`flex-1 pb-20 lg:pb-8 ${viewportContainerClass}`}>
          <ElasticScrollArea mode="window" maxPull={46}>
            <AnimatePresence mode="wait">
              <motion.div
                key={activeModule}
                variants={pageTransitionVariants}
                initial="initial"
                animate="animate"
                exit="exit"
                className="max-w-[1440px] mx-auto p-4 sm:p-6 space-y-6"
              >
                {children}
              </motion.div>
            </AnimatePresence>
          </ElasticScrollArea>
        </main>

        {/* Glassmorphic Mobile Bottom Navigation (Compact <= 58px height) */}
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 ios-glass-bar border-t border-[#DCE5DE]/70 dark:border-[#1E3D31]/80 px-2 pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] flex items-center justify-around no-print">
          {mobileQuickItems.map((it) => {
            const Icon = it.icon;
            const active = activeModule === it.key;
            return (
              <motion.button
                key={it.key}
                type="button"
                whileTap={{ scale: 0.92 }}
                transition={IOS_SPRING_TAB}
                onClick={() => onSelectModule(it.key)}
                className={`relative flex flex-col items-center gap-0.5 px-3 py-1 rounded-2xl text-[10px] font-medium ${
                  active
                    ? 'text-[#0C3B2E] dark:text-[#84B38B] font-semibold'
                    : 'text-[#435C50] dark:text-[#A1BDB0]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="mobile-nav-pill"
                    transition={IOS_SPRING_TAB}
                    className="absolute inset-0 rounded-2xl bg-[#6D9773]/18 dark:bg-[#6D9773]/20"
                  />
                )}
                <Icon className="w-4 h-4 relative z-10" />
                <span className="truncate max-w-[68px] relative z-10">{it.label}</span>
              </motion.button>
            );
          })}
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            transition={IOS_SPRING_TAB}
            onClick={() => setMobileOpen(true)}
            className="flex flex-col items-center gap-0.5 px-3 py-1 rounded-2xl text-[10px] font-medium text-[#435C50] dark:text-[#A1BDB0]"
          >
            <Menu className="w-4 h-4" />
            <span>Lainnya</span>
          </motion.button>
        </nav>
      </div>

      {/* Hero Expanded Application Brand & Company Profile Preview Modal */}
      <Modal
        open={brandPreviewOpen}
        onClose={() => setBrandPreviewOpen(false)}
        title="FARMO HUB"
        subtitle="Integrated Mushroom Management System"
        maxWidthClass="max-w-xl"
        layoutId="shell-brand-hero"
      >
        <div className="space-y-4">
          <div className="flex items-center gap-3.5">
            <AppLogoMark
              logoUrl={settings.appLogoUrl}
              alt="Logo Aplikasi FARMO HUB"
              size="lg"
              className="shadow-md ring-1 ring-[#DCE5DE] dark:ring-[#1E3D31]"
            />
            <div className="min-w-0">
              <h4 className="text-base font-bold text-[#10241C] dark:text-[#ECF3EE] truncate">
                {settings.farmName}
              </h4>
              <p className="text-xs text-[#435C50] dark:text-[#A1BDB0]">
                {partnerOverview
                  ? `Overview Akun Mitra (${partnerOverview.workspaceName})`
                  : isIsolatedTenant(userAccount)
                  ? 'Akun Super Admin Mitra (Workspace Terisolasi)'
                  : 'Workspace Utama Tiramo Farm'}
              </p>
            </div>
          </div>

          <FarmoCompanyProfileCard compact />

          {hasUserPermission(userAccount, 'settings', 'view') && (
            <motion.button
              type="button"
              whileTap={{ scale: 0.96 }}
              transition={IOS_SPRING_SNAPPY}
              onClick={() => {
                setBrandPreviewOpen(false);
                onSelectModule('settings');
              }}
              className="w-full py-2.5 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold"
            >
              Buka Pengaturan Logo & Aplikasi
            </motion.button>
          )}
        </div>
      </Modal>

      <EditProfileModal open={profileOpen} onClose={() => setProfileOpen(false)} />
    </div>
  );
}
