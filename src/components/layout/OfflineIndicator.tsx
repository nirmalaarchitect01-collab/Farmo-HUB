import { WifiOff } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { IOS_SPRING_BOUNCE } from '../../lib/motion';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  return (
    <AnimatePresence>
      {!isOnline && (
        <motion.div
          role="status"
          aria-live="polite"
          initial={{ opacity: 0, y: 18, scale: 0.88 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 16, scale: 0.9 }}
          transition={IOS_SPRING_BOUNCE}
          className="fixed bottom-16 lg:bottom-4 left-4 z-50 flex items-center gap-2 rounded-full bg-[#BB8A52]/92 backdrop-blur-xl border border-white/25 px-4 py-2 text-xs font-semibold text-white shadow-xl no-print"
        >
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>Mode Offline — Menampilkan data tersimpan</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
