import React, { Component, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Info,
  Maximize2,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import { AnimatePresence, motion, useDragControls, type PanInfo } from 'motion/react';
import {
  desktopModalVariants,
  IOS_SPRING_BOUNCE,
  IOS_SPRING_HERO,
  IOS_SPRING_SHEET,
  IOS_SPRING_SNAPPY,
  mobileSheetVariants,
  modalBackdropVariants,
} from '../../lib/motion';
import { SortablePrimitive, SortDirection, SortOption, sortRowsByOption } from '../../lib/sorting';

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isMobile;
}

// --- ErrorBoundary ---
interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || 'Terjadi kesalahan sistem.' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F3F6F4] dark:bg-[#06110D] p-6">
          <div className="max-w-lg w-full ios-glass-sheet rounded-3xl p-6 space-y-4">
            <div className="flex items-center gap-3 text-[#BB8A52]">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h2 className="text-lg font-semibold text-[#10241C] dark:text-[#ECF3EE]">
                Terjadi Kendala Aplikasi
              </h2>
            </div>
            <p className="text-sm text-[#435C50] dark:text-[#A1BDB0] break-words">
              {this.state.message}
            </p>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-xl bg-[#0C3B2E] text-white text-sm font-medium hover:bg-[#0C3B2E]/90"
            >
              Muat Ulang Halaman
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// --- Dynamic Island Morphing Toast System ---
export type ToastKind = 'success' | 'error' | 'info' | 'warning';

interface ToastItem {
  id: string;
  kind: ToastKind;
  title: string;
  description?: string;
}

interface ToastContextValue {
  pushToast: (kind: ToastKind, title: string, description?: string) => void;
}

const ToastContext = createContext<ToastContextValue>({
  pushToast: () => {},
});

export function useToast() {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const pushToast = useCallback((kind: ToastKind, title: string, description?: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, kind, title, description }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4600);
  }, []);

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    setExpandedId((curr) => (curr === id ? null : curr));
  };

  return (
    <ToastContext.Provider value={{ pushToast }}>
      {children}
      <div
        className="fixed top-3 left-1/2 -translate-x-1/2 z-[95] flex flex-col items-center gap-2 max-w-[min(92vw,420px)] w-full pointer-events-none no-print"
        aria-live="polite"
      >
        <AnimatePresence mode="popLayout">
          {toasts.map((t) => {
            const hasDesc = Boolean(t.description);
            const isExpanded = expandedId === t.id || hasDesc;
            return (
              <motion.div
                key={t.id}
                layout
                initial={{ opacity: 0, y: -22, scale: 0.72 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -18, scale: 0.82 }}
                transition={IOS_SPRING_BOUNCE}
                drag="y"
                dragConstraints={{ top: -90, bottom: 12 }}
                dragElastic={{ top: 0.35, bottom: 0.15 }}
                onDragEnd={(_, info) => {
                  if (info.offset.y < -28 || info.velocity.y < -240) {
                    removeToast(t.id);
                  }
                }}
                onClick={() => {
                  if (hasDesc) {
                    setExpandedId((curr) => (curr === t.id ? null : t.id));
                  }
                }}
                className={`pointer-events-auto ios-glass-island text-white flex items-start gap-2.5 px-3.5 py-2.5 shadow-2xl cursor-pointer select-none ${
                  isExpanded ? 'rounded-[22px] w-full' : 'rounded-full w-auto max-w-full'
                }`}
              >
                <motion.div layout="position" className="shrink-0 mt-0.5">
                  {t.kind === 'success' && <CheckCircle2 className="w-4 h-4 text-[#8CD097]" />}
                  {t.kind === 'error' && <XCircle className="w-4 h-4 text-red-400" />}
                  {t.kind === 'warning' && <AlertTriangle className="w-4 h-4 text-[#E6B16A]" />}
                  {t.kind === 'info' && <Info className="w-4 h-4 text-[#9AD4A6]" />}
                </motion.div>
                <motion.div layout="position" className="flex-1 min-w-0">
                  <p className="text-xs sm:text-[13px] font-semibold leading-snug text-white truncate">
                    {t.title}
                  </p>
                  <AnimatePresence initial={false}>
                    {t.description && isExpanded && (
                      <motion.p
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={IOS_SPRING_SNAPPY}
                        className="text-[11px] text-white/80 mt-0.5 break-words leading-relaxed"
                      >
                        {t.description}
                      </motion.p>
                    )}
                  </AnimatePresence>
                </motion.div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeToast(t.id);
                  }}
                  className="text-white/65 hover:text-white p-1 -mr-1 rounded-full hover:bg-white/10 shrink-0"
                  aria-label="Tutup notifikasi"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

// --- Glassmorphic Spring Modal / Swipeable iOS Bottom Sheet ---
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidthClass = 'max-w-2xl',
  layoutId,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
  layoutId?: string;
}) {
  const isMobile = useIsMobileViewport();
  const dragControls = useDragControls();

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, onClose]);

  const handleSheetDragEnd = (_: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (isMobile && (info.offset.y > 105 || info.velocity.y > 420)) {
      onClose();
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="modal-overlay"
          variants={modalBackdropVariants}
          initial="hidden"
          animate="visible"
          exit="exit"
          onClick={onClose}
          className={`fixed inset-0 z-50 flex ${
            isMobile ? 'items-end justify-center p-0' : 'items-center justify-center p-4'
          } bg-black/40 dark:bg-black/60 backdrop-blur-[10px] overflow-y-auto no-print`}
        >
          <motion.div
            key="modal-surface"
            layoutId={layoutId}
            variants={layoutId ? undefined : isMobile ? mobileSheetVariants : desktopModalVariants}
            initial={layoutId ? undefined : 'hidden'}
            animate={layoutId ? { opacity: 1 } : 'visible'}
            exit={layoutId ? { opacity: 0, scale: 0.96 } : 'exit'}
            transition={layoutId ? IOS_SPRING_HERO : IOS_SPRING_SHEET}
            drag="y"
            dragControls={dragControls}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: isMobile ? 0 : 0 }}
            dragElastic={isMobile ? { top: 0.12, bottom: 0.48 } : { top: 0.15, bottom: 0.15 }}
            onDragEnd={handleSheetDragEnd}
            onClick={(e) => e.stopPropagation()}
            className={`w-full ${
              isMobile
                ? 'rounded-t-[28px] rounded-b-none max-h-[92vh] flex flex-col'
                : `${maxWidthClass} rounded-[24px] my-auto`
            } ios-glass-sheet overflow-hidden text-[#10241C] dark:text-[#ECF3EE]`}
          >
            {/* iOS Grabber Handle & Draggable Header */}
            <div
              onPointerDown={(e) => dragControls.start(e)}
              className="select-none touch-none cursor-grab active:cursor-grabbing border-b border-[#DCE5DE]/70 dark:border-[#1E3D31]/80"
            >
              {isMobile && (
                <div className="pt-2.5 pb-0.5 flex justify-center">
                  <span className="w-10 h-1.5 rounded-full bg-[#435C50]/30 dark:bg-white/25" />
                </div>
              )}
              <div className="flex items-start justify-between gap-4 px-5 sm:px-6 py-3.5 sm:py-4">
                <div className="min-w-0">
                  <h3 className="text-base sm:text-lg font-semibold text-[#10241C] dark:text-[#ECF3EE] truncate">
                    {title}
                  </h3>
                  {subtitle && (
                    <p className="text-xs text-[#435C50] dark:text-[#A1BDB0] mt-0.5 line-clamp-2">
                      {subtitle}
                    </p>
                  )}
                </div>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.92 }}
                  transition={IOS_SPRING_SNAPPY}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={onClose}
                  className="p-2 rounded-full bg-[#EDF2EE]/80 dark:bg-[#122A21]/80 text-[#435C50] dark:text-[#A1BDB0] hover:text-[#10241C] dark:hover:text-white shrink-0"
                  aria-label="Tutup modal"
                >
                  {isMobile ? <ChevronDown className="w-4 h-4" /> : <X className="w-4 h-4" />}
                </motion.button>
              </div>
            </div>
            <div
              className={`p-5 sm:p-6 overflow-y-auto ios-elastic-scroll ${
                isMobile ? 'max-h-[78vh] pb-8' : 'max-h-[80vh]'
              }`}
            >
              {children}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// --- Confirm Modal ---
export function ConfirmModal({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Konfirmasi',
  danger = false,
  loading = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} maxWidthClass="max-w-md">
      <div className="space-y-5">
        <p className="text-sm text-[#435C50] dark:text-[#A1BDB0] leading-relaxed">{message}</p>
        <div className="flex items-center justify-end gap-3">
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            transition={IOS_SPRING_SNAPPY}
            onClick={onClose}
            disabled={loading}
            className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-sm font-medium text-[#10241C] dark:text-[#ECF3EE] hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
          >
            Batal
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.96 }}
            transition={IOS_SPRING_SNAPPY}
            onClick={onConfirm}
            disabled={loading}
            className={`px-4 py-2 rounded-xl text-sm font-medium text-white disabled:opacity-50 ${
              danger
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-[#0C3B2E] hover:bg-[#0C3B2E]/90 dark:bg-[#6D9773] dark:text-[#07130F] dark:hover:bg-[#6D9773]/90'
            }`}
          >
            {loading ? 'Memproses...' : confirmLabel}
          </motion.button>
        </div>
      </div>
    </Modal>
  );
}

// --- Stat Card (Single Elevation, Optional Hero Shared-Element Drill-Down) ---
export function StatCard({
  label,
  value,
  subtext,
  tone = 'neutral',
  layoutId,
  onClick,
}: {
  label: string;
  value: string;
  subtext?: string;
  tone?: 'neutral' | 'positive' | 'warning' | 'gold';
  layoutId?: string;
  onClick?: () => void;
}) {
  const toneText =
    tone === 'positive'
      ? 'text-[#0C3B2E] dark:text-[#84B38B]'
      : tone === 'warning'
      ? 'text-red-700 dark:text-red-400'
      : tone === 'gold'
      ? 'text-[#BB8A52]'
      : 'text-[#10241C] dark:text-[#ECF3EE]';

  if (onClick) {
    return (
      <motion.button
        type="button"
        layoutId={layoutId}
        onClick={onClick}
        whileHover={{ y: -2 }}
        whileTap={{ scale: 0.96 }}
        transition={IOS_SPRING_HERO}
        className="group text-left w-full ios-glass-card border border-[#DCE5DE]/90 dark:border-[#1E3D31]/90 rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-2 cursor-pointer hover:border-[#6D9773]/60 dark:hover:border-[#6D9773]/50"
      >
        <div className="flex items-center justify-between gap-2 w-full">
          <p className="text-xs font-medium text-[#435C50] dark:text-[#A1BDB0] truncate">{label}</p>
          <Maximize2 className="w-3.5 h-3.5 text-[#435C50]/45 dark:text-[#A1BDB0]/45 group-hover:text-[#0C3B2E] dark:group-hover:text-[#6D9773] shrink-0 transition-colors" />
        </div>
        <p className={`text-lg sm:text-xl font-bold tabular-nums tracking-tight ${toneText}`}>
          {value}
        </p>
        {subtext && (
          <p className="text-xs text-[#435C50] dark:text-[#A1BDB0] truncate w-full">{subtext}</p>
        )}
      </motion.button>
    );
  }

  return (
    <motion.div
      layoutId={layoutId}
      transition={IOS_SPRING_SNAPPY}
      className="ios-glass-card border border-[#DCE5DE]/90 dark:border-[#1E3D31]/90 rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-2"
    >
      <p className="text-xs font-medium text-[#435C50] dark:text-[#A1BDB0] truncate">{label}</p>
      <p className={`text-lg sm:text-xl font-bold tabular-nums tracking-tight ${toneText}`}>
        {value}
      </p>
      {subtext && (
        <p className="text-xs text-[#435C50] dark:text-[#A1BDB0] truncate">{subtext}</p>
      )}
    </motion.div>
  );
}

// --- Empty State & Skeleton ---
export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={IOS_SPRING_SNAPPY}
      className="ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31] rounded-2xl p-10 text-center space-y-3"
    >
      <p className="text-base font-semibold text-[#10241C] dark:text-[#ECF3EE]">{title}</p>
      <p className="text-sm text-[#435C50] dark:text-[#A1BDB0] max-w-md mx-auto">{description}</p>
      {actionLabel && onAction && (
        <motion.button
          type="button"
          whileTap={{ scale: 0.96 }}
          transition={IOS_SPRING_SNAPPY}
          onClick={onAction}
          className="mt-2 inline-flex items-center px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-medium hover:opacity-90"
        >
          {actionLabel}
        </motion.button>
      )}
    </motion.div>
  );
}

export function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31] rounded-2xl p-4 space-y-3 animate-pulse">
      <div className="h-9 bg-[#EDF2EE] dark:bg-[#122A21] rounded-xl w-64" />
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="h-10 bg-[#EDF2EE] dark:bg-[#122A21] rounded-xl w-full" />
      ))}
    </div>
  );
}

// --- iOS-Styled Searchable Dropdown (Replaces native <select> everywhere) ---
export interface SearchableSelectOption {
  value: string;
  label: string;
  subtext?: string;
  keywords?: string;
  disabled?: boolean;
}

export function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = 'Pilih item...',
  searchPlaceholder = 'Cari opsi...',
  disabled = false,
  ariaLabel,
  className = '',
  menuMaxWidth = 340,
  emptyMessage = 'Opsi tidak ditemukan.',
}: {
  value: string;
  onChange: (nextValue: string) => void;
  options: (SearchableSelectOption | string)[];
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  menuMaxWidth?: number;
  emptyMessage?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    width: number;
    openUpward: boolean;
  }>({ top: 0, left: 0, width: 220, openUpward: false });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const normalizedOptions = useMemo<SearchableSelectOption[]>(
    () =>
      options.map((opt) =>
        typeof opt === 'string' ? { value: opt, label: opt } : opt
      ),
    [options]
  );

  const selectedOption = useMemo(
    () => normalizedOptions.find((o) => o.value === value),
    [normalizedOptions, value]
  );

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return normalizedOptions;
    return normalizedOptions.filter((o) => {
      const haystack = `${o.label} ${o.value} ${o.subtext || ''} ${o.keywords || ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [normalizedOptions, query]);

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    const openUpward = spaceBelow < 240 && spaceAbove > spaceBelow;
    const width = Math.min(Math.max(rect.width, 200), Math.max(menuMaxWidth, rect.width), window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
    const top = openUpward ? Math.max(12, rect.top - 6) : Math.min(window.innerHeight - 12, rect.bottom + 6);
    setCoords({ top, left, width, openUpward });
  }, [menuMaxWidth]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    setQuery('');
    const currentIdx = normalizedOptions.findIndex((o) => o.value === value);
    setHighlightIdx(currentIdx >= 0 ? currentIdx : 0);
    const t = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 20);
    const onScrollOrResize = () => updatePosition();
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('touchstart', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      clearTimeout(t);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('touchstart', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, updatePosition, normalizedOptions, value]);

  const handleSelectOption = (opt: SearchableSelectOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(filteredOptions.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filteredOptions[highlightIdx] || filteredOptions[0];
      if (target && !target.disabled) handleSelectOption(target);
    }
  };

  const defaultButtonStyle =
    className ||
    'w-full px-3 py-2 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-[#10241C] dark:text-[#ECF3EE]';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => {
          if (!disabled) setOpen((prev) => !prev);
        }}
        className={`${defaultButtonStyle} inline-flex items-center justify-between gap-2 text-left transition-colors focus:outline-none focus:ring-2 focus:ring-[#6D9773]/60 disabled:opacity-55 disabled:cursor-not-allowed`}
      >
        <span className={`truncate ${selectedOption ? '' : 'text-[#4A6357] dark:text-[#98B4A6]'}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#4A6357] dark:text-[#98B4A6] shrink-0 transition-transform duration-200 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            <motion.div
              ref={menuRef}
              role="listbox"
              initial={{ opacity: 0, scale: 0.96, y: coords.openUpward ? 6 : -6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={IOS_SPRING_SNAPPY}
              style={{
                position: 'fixed',
                left: coords.left,
                top: coords.openUpward ? undefined : coords.top,
                bottom: coords.openUpward ? window.innerHeight - coords.top : undefined,
                width: coords.width,
                zIndex: 130,
              }}
              className="ios-glass-sheet rounded-2xl border border-[#DCE5DE] dark:border-[#1E3D31] shadow-2xl overflow-hidden flex flex-col max-h-[300px]"
            >
              <div className="p-2 border-b border-[#DCE5DE]/80 dark:border-[#1E3D31]/80 flex items-center gap-2 bg-white/80 dark:bg-[#0D1F18]/90">
                <Search className="w-3.5 h-3.5 text-[#4A6357] dark:text-[#98B4A6] shrink-0 ml-1" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setHighlightIdx(0);
                  }}
                  onKeyDown={handleInputKeyDown}
                  placeholder={searchPlaceholder}
                  className="w-full bg-transparent text-xs text-[#10241C] dark:text-[#ECF3EE] placeholder:text-[#6B8579] focus:outline-none py-1"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    className="p-0.5 rounded-full hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                    aria-label="Bersihkan pencarian dropdown"
                  >
                    <X className="w-3 h-3 text-[#4A6357] dark:text-[#98B4A6]" />
                  </button>
                )}
              </div>
              <div className="overflow-y-auto ios-elastic-scroll p-1.5 space-y-0.5 max-h-[244px] bg-white/95 dark:bg-[#0B1D16]/95">
                {filteredOptions.length === 0 ? (
                  <p className="px-3 py-4 text-center text-xs text-[#4A6357] dark:text-[#98B4A6]">
                    {emptyMessage}
                  </p>
                ) : (
                  filteredOptions.map((opt, idx) => {
                    const isSelected = opt.value === value;
                    const isHighlighted = idx === highlightIdx;
                    return (
                      <button
                        key={`${opt.value}-${idx}`}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        disabled={opt.disabled}
                        onMouseEnter={() => setHighlightIdx(idx)}
                        onClick={() => handleSelectOption(opt)}
                        className={`w-full text-left px-2.5 py-2 rounded-xl text-xs flex items-center justify-between gap-2 transition-colors ${
                          opt.disabled
                            ? 'opacity-45 cursor-not-allowed'
                            : isSelected
                              ? 'bg-[#0C3B2E] text-white dark:bg-[#6D9773] dark:text-[#07130F] font-semibold'
                              : isHighlighted
                                ? 'bg-[#EDF2EE] dark:bg-[#122A21] text-[#10241C] dark:text-[#ECF3EE]'
                                : 'text-[#10241C] dark:text-[#ECF3EE] hover:bg-[#EDF2EE]/80 dark:hover:bg-[#122A21]/80'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate leading-snug">{opt.label}</p>
                          {opt.subtext && (
                            <p
                              className={`text-[10px] truncate mt-0.5 ${
                                isSelected
                                  ? 'text-white/80 dark:text-[#07130F]/80'
                                  : 'text-[#4A6357] dark:text-[#98B4A6]'
                              }`}
                            >
                              {opt.subtext}
                            </p>
                          )}
                        </div>
                        {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })
                )}
              </div>
            </motion.div>
          </AnimatePresence>,
          document.body
        )}
    </>
  );
}

// --- Reusable Sort Bar for custom / summary tables ---
export function TableSortBar<T>({
  sortOptions,
  sortKey,
  sortDirection,
  onChangeSort,
}: {
  sortOptions: SortOption<T>[];
  sortKey: string;
  sortDirection: SortDirection;
  onChangeSort: (nextKey: string, nextDir: SortDirection) => void;
}) {
  if (sortOptions.length === 0) return null;

  const selectOptions: SearchableSelectOption[] = [
    { value: '', label: 'Urutan Default' },
    ...sortOptions.map((opt) => ({
      value: opt.key,
      label: `Urutkan: ${opt.label}`,
      keywords: opt.label,
    })),
  ];

  return (
    <div className="inline-flex items-center gap-1.5 flex-wrap">
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-[#F6F8F6]/85 dark:bg-[#122A21]/85 border border-[#DCE5DE] dark:border-[#1E3D31]">
        <ArrowUpDown className="w-3.5 h-3.5 text-[#435C50] dark:text-[#A1BDB0] shrink-0" />
        <SearchableSelect
          ariaLabel="Urutkan berdasarkan item"
          value={sortKey}
          options={selectOptions}
          searchPlaceholder="Cari kolom urutan..."
          onChange={(nextKey) => {
            if (!nextKey) {
              onChangeSort('', 'asc');
              return;
            }
            const opt = sortOptions.find((o) => o.key === nextKey);
            onChangeSort(nextKey, opt?.defaultDirection || 'asc');
          }}
          className="bg-transparent text-xs font-medium text-[#10241C] dark:text-[#ECF3EE] py-0.5 min-w-[140px]"
        />
      </div>
      <AnimatePresence>
        {sortKey && (
          <motion.button
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.85 }}
            whileTap={{ scale: 0.94 }}
            transition={IOS_SPRING_SNAPPY}
            type="button"
            onClick={() => onChangeSort(sortKey, sortDirection === 'asc' ? 'desc' : 'asc')}
            title={
              sortDirection === 'asc'
                ? 'Urutan Naik (A–Z / Kecil–Besar). Klik untuk ubah ke Turun.'
                : 'Urutan Turun (Z–A / Besar–Kecil). Klik untuk ubah ke Naik.'
            }
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium text-[#0C3B2E] dark:text-[#9EC5A5] hover:bg-[#DCE5DE]/60 dark:hover:bg-[#1E3D31] whitespace-nowrap shrink-0"
          >
            {sortDirection === 'asc' ? (
              <>
                <ArrowUp className="w-3.5 h-3.5 shrink-0" />
                <span>Naik</span>
              </>
            ) : (
              <>
                <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                <span>Turun</span>
              </>
            )}
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}

// --- DataTable with Morphing Search, Multi-Field Sorting & Pagination ---
export interface DataColumn<T> {
  key: string;
  header: string;
  align?: 'left' | 'right' | 'center';
  render: (row: T, index: number) => React.ReactNode;
  sortValue?: (row: T) => SortablePrimitive;
  sortLabel?: string;
  defaultSortDirection?: SortDirection;
}

export function DataTable<T>({
  data,
  columns,
  searchPlaceholder = 'Cari data...',
  searchFilter,
  pageSizeDefault = 10,
  emptyTitle = 'Belum ada data',
  emptyDescription = 'Tambahkan data baru atau impor dari Excel untuk mulai mencatat.',
  headerExtra,
  sortOptions,
  defaultSortKey = '',
  defaultSortDirection = 'asc',
}: {
  data: T[];
  columns: DataColumn<T>[];
  searchPlaceholder?: string;
  searchFilter?: (row: T, query: string) => boolean;
  pageSizeDefault?: number;
  emptyTitle?: string;
  emptyDescription?: string;
  headerExtra?: React.ReactNode;
  sortOptions?: SortOption<T>[];
  defaultSortKey?: string;
  defaultSortDirection?: SortDirection;
}) {
  const [queryText, setQueryText] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(pageSizeDefault);
  const [sortKey, setSortKey] = useState(defaultSortKey);
  const [sortDirection, setSortDirection] = useState<SortDirection>(defaultSortDirection);

  const effectiveSortOptions = useMemo<SortOption<T>[]>(() => {
    const map = new Map<string, SortOption<T>>();
    if (sortOptions) {
      for (const opt of sortOptions) {
        map.set(opt.key, opt);
      }
    }
    for (const col of columns) {
      if (col.sortValue && !map.has(col.key)) {
        map.set(col.key, {
          key: col.key,
          label: col.sortLabel || col.header,
          getValue: col.sortValue,
          defaultDirection: col.defaultSortDirection,
        });
      }
    }
    return Array.from(map.values());
  }, [sortOptions, columns]);

  const sortOptionMap = useMemo(() => {
    const map = new Map<string, SortOption<T>>();
    effectiveSortOptions.forEach((opt) => map.set(opt.key, opt));
    return map;
  }, [effectiveSortOptions]);

  const filtered = useMemo(
    () =>
      queryText.trim() && searchFilter
        ? data.filter((r) => searchFilter(r, queryText.trim().toLowerCase()))
        : data,
    [data, queryText, searchFilter]
  );

  const sortedData = useMemo(() => {
    const activeOpt = sortKey ? sortOptionMap.get(sortKey) : undefined;
    return sortRowsByOption(filtered, activeOpt, sortDirection);
  }, [filtered, sortKey, sortDirection, sortOptionMap]);

  const totalPages = Math.max(1, Math.ceil(sortedData.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const slice = sortedData.slice((safePage - 1) * pageSize, safePage * pageSize);

  const handleHeaderSort = (col: DataColumn<T>) => {
    const opt = sortOptionMap.get(col.key);
    if (!opt) return;
    if (sortKey !== col.key) {
      setSortKey(col.key);
      setSortDirection(col.defaultSortDirection || opt.defaultDirection || 'asc');
      setPage(1);
      return;
    }
    const initialDir = col.defaultSortDirection || opt.defaultDirection || 'asc';
    if (sortDirection === initialDir) {
      setSortDirection(initialDir === 'asc' ? 'desc' : 'asc');
      setPage(1);
      return;
    }
    setSortKey('');
    setSortDirection('asc');
    setPage(1);
  };

  return (
    <div className="ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31] rounded-2xl overflow-hidden">
      <div className="p-4 border-b border-[#DCE5DE]/80 dark:border-[#1E3D31]/80 flex flex-wrap items-center justify-between gap-3">
        {searchFilter ? (
          <motion.div
            layout
            transition={IOS_SPRING_SNAPPY}
            className={`relative flex-1 min-w-[200px] ${
              searchFocused || queryText ? 'max-w-md' : 'max-w-xs'
            }`}
          >
            <Search className="w-4 h-4 text-[#435C50] dark:text-[#A1BDB0] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={queryText}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              onChange={(e) => {
                setQueryText(e.target.value);
                setPage(1);
              }}
              placeholder={searchPlaceholder}
              className="w-full pl-9 pr-8 py-2 text-sm rounded-full bg-[#F6F8F6]/90 dark:bg-[#122A21]/90 border border-[#DCE5DE] dark:border-[#1E3D31] text-[#10241C] dark:text-[#ECF3EE] focus:outline-none focus:ring-2 focus:ring-[#6D9773] transition-shadow"
            />
            <AnimatePresence>
              {queryText && (
                <motion.button
                  initial={{ opacity: 0, scale: 0.7 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.7 }}
                  transition={IOS_SPRING_SNAPPY}
                  type="button"
                  onClick={() => {
                    setQueryText('');
                    setPage(1);
                  }}
                  aria-label="Hapus pencarian"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full bg-[#DCE5DE]/70 dark:bg-[#1E3D31] text-[#435C50] dark:text-[#A1BDB0] hover:text-[#10241C] dark:hover:text-white"
                >
                  <X className="w-3 h-3" />
                </motion.button>
              )}
            </AnimatePresence>
          </motion.div>
        ) : (
          <div />
        )}
        <div className="flex flex-wrap items-center gap-2">
          <TableSortBar
            sortOptions={effectiveSortOptions}
            sortKey={sortKey}
            sortDirection={sortDirection}
            onChangeSort={(nextKey, nextDir) => {
              setSortKey(nextKey);
              setSortDirection(nextDir);
              setPage(1);
            }}
          />
          {headerExtra}
        </div>
      </div>

      {sortedData.length === 0 ? (
        <div className="p-8 text-center">
          <p className="text-sm font-semibold text-[#10241C] dark:text-[#ECF3EE]">{emptyTitle}</p>
          <p className="text-xs text-[#435C50] dark:text-[#A1BDB0] mt-1">{emptyDescription}</p>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto ios-elastic-scroll">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#EDF2EE]/80 dark:bg-[#122A21]/85 text-xs font-semibold text-[#435C50] dark:text-[#A1BDB0]">
                <tr>
                  {columns.map((col) => {
                    const isSortable = sortOptionMap.has(col.key);
                    const isActive = sortKey === col.key;
                    const ariaSort: 'ascending' | 'descending' | 'none' | undefined = isSortable
                      ? isActive
                        ? sortDirection === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : 'none'
                      : undefined;
                    return (
                      <th
                        key={col.key}
                        aria-sort={ariaSort}
                        className={`px-4 py-3 whitespace-nowrap ${
                          col.align === 'right'
                            ? 'text-right'
                            : col.align === 'center'
                            ? 'text-center'
                            : 'text-left'
                        }`}
                      >
                        {isSortable ? (
                          <button
                            type="button"
                            onClick={() => handleHeaderSort(col)}
                            className={`inline-flex items-center gap-1 hover:text-[#10241C] dark:hover:text-[#ECF3EE] whitespace-nowrap ${
                              col.align === 'right'
                                ? 'flex-row-reverse'
                                : col.align === 'center'
                                ? 'justify-center'
                                : ''
                            } ${isActive ? 'text-[#0C3B2E] dark:text-[#9EC5A5] font-bold' : ''}`}
                          >
                            <span>{col.header}</span>
                            {isActive ? (
                              sortDirection === 'asc' ? (
                                <ArrowUp className="w-3.5 h-3.5 shrink-0" />
                              ) : (
                                <ArrowDown className="w-3.5 h-3.5 shrink-0" />
                              )
                            ) : (
                              <ArrowUpDown className="w-3 h-3 opacity-45 shrink-0" />
                            )}
                          </button>
                        ) : (
                          col.header
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5DE]/70 dark:divide-[#1E3D31]/70">
                {slice.map((row, idx) => (
                  <tr
                    key={idx}
                    className="hover:bg-[#F6F8F6]/90 dark:hover:bg-[#122A21]/65 transition-colors"
                  >
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        className={`px-4 py-2.5 whitespace-nowrap text-[#10241C] dark:text-[#ECF3EE] ${
                          col.align === 'right'
                            ? 'text-right tabular-nums'
                            : col.align === 'center'
                            ? 'text-center'
                            : 'text-left'
                        }`}
                      >
                        {col.render(row, (safePage - 1) * pageSize + idx)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="px-4 py-3 border-t border-[#DCE5DE]/80 dark:border-[#1E3D31]/80 flex flex-wrap items-center justify-between gap-3 text-xs text-[#435C50] dark:text-[#A1BDB0]">
            <div className="flex items-center gap-2">
              <span className="tabular-nums">
                Menampilkan {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, sortedData.length)} dari{' '}
                {sortedData.length} baris
              </span>
              <SearchableSelect
                ariaLabel="Jumlah baris per halaman"
                value={String(pageSize)}
                searchPlaceholder="Cari jumlah baris..."
                options={[10, 25, 50, 100].map((n) => ({
                  value: String(n),
                  label: `${n} / hal`,
                }))}
                onChange={(val) => {
                  setPageSize(Number(val) || 10);
                  setPage(1);
                }}
                className="px-2.5 py-1 rounded-lg bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-[#10241C] dark:text-[#ECF3EE] text-xs"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <motion.button
                type="button"
                whileTap={{ scale: 0.92 }}
                transition={IOS_SPRING_SNAPPY}
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="p-1.5 rounded-lg border border-[#DCE5DE] dark:border-[#1E3D31] disabled:opacity-40 hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                aria-label="Halaman sebelumnya"
              >
                <ChevronLeft className="w-4 h-4" />
              </motion.button>
              <span className="px-2 tabular-nums">
                {safePage} / {totalPages}
              </span>
              <motion.button
                type="button"
                whileTap={{ scale: 0.92 }}
                transition={IOS_SPRING_SNAPPY}
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="p-1.5 rounded-lg border border-[#DCE5DE] dark:border-[#1E3D31] disabled:opacity-40 hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                aria-label="Halaman berikutnya"
              >
                <ChevronRight className="w-4 h-4" />
              </motion.button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
