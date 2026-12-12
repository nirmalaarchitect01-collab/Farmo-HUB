export type SubscriptionWindowState = 'unlimited' | 'upcoming' | 'active' | 'expired';

export interface SubscriptionEvaluation {
  hasSubscriptionWindow: boolean;
  state: SubscriptionWindowState;
  isAccessAllowed: boolean;
  startDate: string;
  endDate: string;
  daysRemaining: number | null;
  label: string;
  reason: string;
}

export function getLocalIsoDate(refDate: Date = new Date()): string {
  const year = refDate.getFullYear();
  const month = String(refDate.getMonth() + 1).padStart(2, '0');
  const day = String(refDate.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function normalizeSubscriptionDate(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return '';
  return trimmed;
}

export function addMonthsToIsoDate(baseIsoDate: string, months: number): string {
  const start = normalizeSubscriptionDate(baseIsoDate) || getLocalIsoDate();
  const [y, m, d] = start.split('-').map(Number);
  const dt = new Date(y, m - 1 + months, d);
  return getLocalIsoDate(dt);
}

function diffDaysBetweenIso(fromIso: string, toIso: string): number {
  const [y1, m1, d1] = fromIso.split('-').map(Number);
  const [y2, m2, d2] = toIso.split('-').map(Number);
  const utc1 = Date.UTC(y1, m1 - 1, d1);
  const utc2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((utc2 - utc1) / (1000 * 60 * 60 * 24));
}

export function evaluateSubscriptionPeriod(
  rawStartDate?: string | null,
  rawEndDate?: string | null,
  refDate: Date = new Date()
): SubscriptionEvaluation {
  const startDate = normalizeSubscriptionDate(rawStartDate);
  const endDate = normalizeSubscriptionDate(rawEndDate);
  const today = getLocalIsoDate(refDate);

  if (!startDate && !endDate) {
    return {
      hasSubscriptionWindow: false,
      state: 'unlimited',
      isAccessAllowed: true,
      startDate: '',
      endDate: '',
      daysRemaining: null,
      label: 'Tanpa Batas Waktu',
      reason: '',
    };
  }

  if (startDate && today < startDate) {
    const daysUntilStart = diffDaysBetweenIso(today, startDate);
    return {
      hasSubscriptionWindow: true,
      state: 'upcoming',
      isAccessAllowed: false,
      startDate,
      endDate,
      daysRemaining: null,
      label: `Mulai ${startDate}`,
      reason: `Masa berlangganan baru dimulai pada ${startDate} (${daysUntilStart} hari lagi).`,
    };
  }

  if (endDate && today > endDate) {
    return {
      hasSubscriptionWindow: true,
      state: 'expired',
      isAccessAllowed: false,
      startDate,
      endDate,
      daysRemaining: 0,
      label: `Berakhir ${endDate}`,
      reason: `Masa berlangganan berakhir pada ${endDate}. Hubungi Super Admin untuk perpanjangan.`,
    };
  }

  if (endDate) {
    const daysRemaining = Math.max(0, diffDaysBetweenIso(today, endDate));
    return {
      hasSubscriptionWindow: true,
      state: 'active',
      isAccessAllowed: true,
      startDate,
      endDate,
      daysRemaining,
      label: daysRemaining === 0 ? 'Berakhir Hari Ini' : `Aktif · Sisa ${daysRemaining} hari`,
      reason: '',
    };
  }

  return {
    hasSubscriptionWindow: true,
    state: 'active',
    isAccessAllowed: true,
    startDate,
    endDate: '',
    daysRemaining: null,
    label: `Aktif sejak ${startDate}`,
    reason: '',
  };
}
