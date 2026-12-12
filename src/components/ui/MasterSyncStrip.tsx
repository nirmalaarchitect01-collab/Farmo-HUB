import { Layers, Sliders } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { formatIDR } from '../../lib/accountingEngine';
import { MasterSyncSection } from '../../lib/masterIntegration';

export function MasterSyncStrip({
  section,
  compact = false,
}: {
  section: MasterSyncSection;
  compact?: boolean;
}) {
  const { masterIntegration, settings } = useApp();
  const customSubmenus = masterIntegration.customSubmenusForSection(section);
  const { activeCounts } = masterIntegration;

  const metricLine = (() => {
    switch (section) {
      case 'Ringkasan':
        return `${activeCounts.cycles} Siklus · ${activeCounts.customers} Pelanggan · ${activeCounts.products} Produk · ${activeCounts.investors} Investor · Suhu ${settings.tempMin}–${settings.tempMax}°C · RH ${settings.rhMin}–${settings.rhMax}%`;
      case 'Keuangan':
        return `${activeCounts.customers} Pelanggan · ${activeCounts.vendors} Vendor · ${activeCounts.owners} Pemilik · ${activeCounts.accounts} Akun COA · ${activeCounts.paymentMethods} Metode & ${activeCounts.paymentStatuses} Status Bayar`;
      case 'Operasional':
        return `${activeCounts.workers} Pekerja · ${activeCounts.cycles} Siklus · Suhu ${settings.tempMin}–${settings.tempMax}°C · RH ${settings.rhMin}–${settings.rhMax}% · Upah ${formatIDR(settings.harvestWageRatePerKg)}/KG · Ambang Baglog ${settings.baglogExcellentMin}/${settings.baglogGoodMin}/${settings.baglogFairMin}`;
      case 'Analisis':
        return `${activeCounts.products} Produk · ${activeCounts.cycles} Siklus · ${activeCounts.investors} Investor · Ambang Baglog ≥${settings.baglogExcellentMin} KG`;
      case 'Audit & Sistem':
        return `Cakupan Sinkronisasi Master Data: ${masterIntegration.syncCoveragePct}% · ${masterIntegration.operationalParamsReadyCount}/8 Parameter Operasional Aktif`;
    }
  })();

  return (
    <div
      className={`ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31] rounded-2xl ${
        compact ? 'px-4 py-3' : 'p-4'
      } space-y-2`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <Layers className="w-3.5 h-3.5 text-[#0C3B2E] dark:text-[#6D9773] shrink-0" />
          <span className="font-semibold text-[#10241C] dark:text-[#ECF3EE]">
            Sinkronisasi Master Data ({section})
          </span>
        </div>
        <span className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] tabular-nums">
          {metricLine}
        </span>
      </div>

      {customSubmenus.length > 0 && (
        <div className="pt-2 border-t border-[#DCE5DE]/70 dark:border-[#1E3D31]/70 flex flex-wrap gap-2">
          {customSubmenus.map(({ submenu, activeItems, usageCount }) => (
            <div
              key={submenu.id}
              className="px-2.5 py-1.5 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-[11px] space-y-0.5"
            >
              <div className="flex items-center gap-1.5 font-semibold text-[#0C3B2E] dark:text-[#9EC5A5]">
                <Sliders className="w-3 h-3 shrink-0" />
                <span>{submenu.label}</span>
                <span className="text-[10px] tabular-nums text-[#4A6357] dark:text-[#98B4A6]">
                  ({activeItems.length} item · {usageCount} ref)
                </span>
              </div>
              {activeItems.length > 0 && (
                <p className="text-[10px] text-[#4A6357] dark:text-[#98B4A6] truncate max-w-[260px]">
                  {activeItems
                    .slice(0, 5)
                    .map((i) => i.label)
                    .join(', ')}
                  {activeItems.length > 5 ? `, +${activeItems.length - 5} lagi` : ''}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
