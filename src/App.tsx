/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { AppProvider, useApp } from './context/AppContext';
import { AuthGateScreen } from './components/layout/AuthGateScreen';
import { AppShell } from './components/layout/AppShell';
import { OfflineIndicator } from './components/layout/OfflineIndicator';
import { SplashScreen } from './components/layout/SplashScreen';
import { EmptyState, ErrorBoundary, ToastProvider } from './components/ui/UiPrimitives';
import { fetchPublicBranding, getCachedAppBranding } from './lib/branding';
import { ALL_MODULES, canViewUsersModule, hasUserPermission } from './lib/rbac';
import { ModuleKey } from './types/ims';

import { DashboardView } from './modules/DashboardView';
import { StatisticsView } from './modules/StatisticsView';
import { TransactionsView } from './modules/TransactionsView';
import { InvoicesView } from './modules/InvoicesView';
import { ProductionBaglogView } from './modules/ProductionBaglogView';
import { AttendancePayrollView } from './modules/AttendancePayrollView';
import { ClimateMonitoringView } from './modules/ClimateMonitoringView';
import { SalesDataView } from './modules/SalesDataView';
import { GeneralJournalView } from './modules/GeneralJournalView';
import { OpexView } from './modules/OpexView';
import { CapexView } from './modules/CapexView';
import { SalesMonitorView } from './modules/SalesMonitorView';
import { ProfitSharingView } from './modules/ProfitSharingView';
import { ProfitSimulationView } from './modules/ProfitSimulationView';
import { GeminiAiView } from './modules/GeminiAiView';
import { ReconciliationAuditView } from './modules/ReconciliationAuditView';
import { MasterDataView } from './modules/MasterDataView';
import { ActivityHistoryView } from './modules/ActivityHistoryView';
import { UserManagementView } from './modules/UserManagementView';
import { AppSettingsView } from './modules/AppSettingsView';

function MainWorkspace() {
  const { authState, userAccount, settings, partnerOverview } = useApp();
  const [activeModule, setActiveModule] = useState<ModuleKey>('dashboard');

  const [publicLogoUrl, setPublicLogoUrl] = useState<string>(() => getCachedAppBranding().appLogoUrl);
  const [publicFarmName, setPublicFarmName] = useState<string>(() => getCachedAppBranding().farmName);
  const [splashMinDone, setSplashMinDone] = useState(false);
  const [splashExiting, setSplashExiting] = useState(false);
  const [splashHidden, setSplashHidden] = useState(false);

  useEffect(() => {
    if (partnerOverview?.tenantId) {
      setActiveModule('dashboard');
    }
  }, [partnerOverview?.tenantId]);

  useEffect(() => {
    let active = true;
    fetchPublicBranding().then((b) => {
      if (!active || !b) return;
      if (b.appLogoUrl !== undefined) setPublicLogoUrl(b.appLogoUrl || '');
      if (b.farmName) setPublicFarmName(b.farmName);
    });
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const minMs = prefersReduced ? 450 : 1250;
    const timer = window.setTimeout(() => {
      if (active) setSplashMinDone(true);
    }, minMs);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (authState === 'authenticated') {
      if (settings.appLogoUrl !== undefined) {
        setPublicLogoUrl(settings.appLogoUrl || '');
      }
      if (settings.farmName) {
        setPublicFarmName(settings.farmName);
      }
    }
  }, [authState, settings.appLogoUrl, settings.farmName]);

  useEffect(() => {
    if (!splashMinDone || authState === 'loading' || splashHidden) return;
    setSplashExiting(true);
    const hideTimer = window.setTimeout(() => {
      setSplashHidden(true);
    }, 340);
    return () => window.clearTimeout(hideTimer);
  }, [splashMinDone, authState, splashHidden]);

  const effectiveLogoUrl =
    authState === 'authenticated' && settings.appLogoUrl !== undefined
      ? settings.appLogoUrl
      : publicLogoUrl;

  const canAccessModule = (mod: ModuleKey) => {
    if (partnerOverview) return true;
    return mod === 'users' ? canViewUsersModule(userAccount) : hasUserPermission(userAccount, mod, 'view');
  };

  useEffect(() => {
    if (!userAccount) return;
    if (!canAccessModule(activeModule)) {
      const firstAllowed = ALL_MODULES.find((m) => canAccessModule(m.key));
      if (firstAllowed) {
        setActiveModule(firstAllowed.key);
      }
    }
  }, [userAccount, activeModule, partnerOverview]);

  const content =
    authState !== 'authenticated' || !userAccount ? (
      <AuthGateScreen appLogoUrl={effectiveLogoUrl} appFarmName={publicFarmName} />
    ) : (
      <AppShell activeModule={activeModule} onSelectModule={setActiveModule}>
        {(() => {
          if (!canAccessModule(activeModule)) {
            return (
              <EmptyState
                title="Akses Modul Dibatasi"
                description="Role atau izin akun Anda saat ini tidak memiliki akses untuk membuka modul ini."
                actionLabel="Kembali ke Dashboard"
                onAction={() => setActiveModule('dashboard')}
              />
            );
          }

          switch (activeModule) {
            case 'dashboard':
              return <DashboardView onNavigateModule={setActiveModule} />;
            case 'statistics':
              return <StatisticsView />;
            case 'transactions':
              return <TransactionsView />;
            case 'invoices':
              return <InvoicesView />;
            case 'production':
              return <ProductionBaglogView />;
            case 'payroll':
              return <AttendancePayrollView />;
            case 'climate':
              return <ClimateMonitoringView />;
            case 'sales':
              return <SalesDataView />;
            case 'journal':
              return <GeneralJournalView />;
            case 'opex':
              return <OpexView />;
            case 'capex':
              return <CapexView />;
            case 'salesMonitor':
              return <SalesMonitorView />;
            case 'profitSharing':
              return <ProfitSharingView />;
            case 'simulation':
              return <ProfitSimulationView />;
            case 'geminiAi':
              return <GeminiAiView />;
            case 'reconciliation':
              return <ReconciliationAuditView />;
            case 'masterData':
              return <MasterDataView />;
            case 'auditLogs':
              return <ActivityHistoryView />;
            case 'users':
              return <UserManagementView />;
            case 'settings':
              return <AppSettingsView />;
            default:
              return <DashboardView onNavigateModule={setActiveModule} />;
          }
        })()}
      </AppShell>
    );

  return (
    <>
      {content}
      <SplashScreen
        visible={!splashHidden}
        exiting={splashExiting}
        logoUrl={effectiveLogoUrl}
      />
    </>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <ToastProvider>
          <AppProvider>
            <MainWorkspace />
            <OfflineIndicator />
          </AppProvider>
        </ToastProvider>
      </ErrorBoundary>
    </MotionConfig>
  );
}
