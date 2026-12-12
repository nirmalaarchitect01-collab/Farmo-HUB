import { Activity, PieChart, Sprout, Wallet } from 'lucide-react';
import { KumbungFarmerIllustration } from './KumbungFarmerIllustration';

const PILLARS = [
  {
    icon: Sprout,
    title: 'Production Management',
    description: 'Monitoring produksi dan baglog',
  },
  {
    icon: Wallet,
    title: 'Financial Management',
    description: 'Transaksi, OPEX, CAPEX dan laporan',
  },
  {
    icon: PieChart,
    title: 'Investor Management',
    description: 'Modal dan profit sharing',
  },
  {
    icon: Activity,
    title: 'Operational Monitoring',
    description: 'Monitoring suhu, RH dan pekerja',
  },
] as const;

export function FarmoCompanyProfileCard({ compact = false }: { compact?: boolean }) {
  return (
    <div className="rounded-3xl overflow-hidden bg-[#0C3B2E] text-white shadow-xl border border-[#1E4F3E]/70 flex flex-col justify-between h-full">
      {/* Top Animated Scene + Deep Forest Headline */}
      <div className={compact ? 'p-4 space-y-3.5' : 'p-6 sm:p-7 space-y-5'}>
        <KumbungFarmerIllustration />

        <div className="space-y-2.5">
          <h1
            className={`font-display font-bold tracking-tight leading-snug text-white text-balance ${
              compact ? 'text-lg sm:text-xl' : 'text-xl sm:text-[26px]'
            }`}
          >
            Smart Farming. Better Management. Sustainable Growth.
          </h1>
          <p
            className={`text-[#D8E7DC] leading-relaxed ${
              compact ? 'text-xs' : 'text-xs sm:text-sm'
            }`}
          >
            Satu platform untuk mengelola seluruh ekosistem bisnis jamur, mulai dari produksi, operasional, keuangan, hingga manajemen investasi dalam satu sistem yang terintegrasi.
          </p>
        </div>
      </div>

      {/* Sage Green Ecosystem Band */}
      <div
        className={`bg-[#5E8665] text-white ${
          compact ? 'px-4 py-4 space-y-3.5' : 'px-6 sm:px-7 py-6 space-y-5'
        }`}
      >
        <p className="text-xs sm:text-sm font-bold tracking-[0.04em] text-white">
          ONE ECOSYSTEM. COMPLETE CONTROL.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
          {PILLARS.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.title} className="space-y-1">
                <div className="flex items-center gap-2">
                  <Icon className="w-4 h-4 text-white/95 shrink-0" />
                  <h2 className="text-xs sm:text-[13px] font-bold text-white leading-snug">
                    {item.title}
                  </h2>
                </div>
                <p className="text-[11px] sm:text-xs text-white/90 leading-snug">
                  {item.description}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
