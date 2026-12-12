import { useState } from 'react';
import { CheckCircle2, Download, PlusSquare, Share, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { Modal } from '../ui/UiPrimitives';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'sidebar' | 'card';
}

export function PWAInstallButton({ variant = 'compact' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const iosGuideModal = (
    <Modal
      open={showIOSGuide}
      onClose={() => setShowIOSGuide(false)}
      title="Instal FARMO HUB di iPhone / iPad"
      subtitle="Tambahkan ke layar utama agar dapat dibuka seperti aplikasi native."
      maxWidthClass="max-w-md"
    >
      <div className="p-6 space-y-4 text-sm text-[#10241C] dark:text-[#ECF3EE]">
        <ol className="space-y-3">
          <li className="flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
              1
            </span>
            <div>
              <p className="font-semibold flex items-center gap-1.5">
                Ketuk tombol Bagikan (Share)
                <Share className="w-4 h-4 text-[#0C3B2E] dark:text-[#6D9773]" />
              </p>
              <p className="text-xs text-[#4A6357] dark:text-[#98B4A6] mt-0.5">
                Terletak di bilah menu bawah (iPhone) atau bilah atas (iPad) pada browser Safari.
              </p>
            </div>
          </li>
          <li className="flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
              2
            </span>
            <div>
              <p className="font-semibold flex items-center gap-1.5">
                Pilih &ldquo;Tambahkan ke Layar Utama&rdquo;
                <PlusSquare className="w-4 h-4 text-[#0C3B2E] dark:text-[#6D9773]" />
              </p>
              <p className="text-xs text-[#4A6357] dark:text-[#98B4A6] mt-0.5">
                Gulir daftar tindakan ke bawah hingga menemukan opsi Add to Home Screen.
              </p>
            </div>
          </li>
          <li className="flex items-start gap-3">
            <span className="w-6 h-6 rounded-full bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
              3
            </span>
            <div>
              <p className="font-semibold">Ketuk &ldquo;Tambah&rdquo; (Add)</p>
              <p className="text-xs text-[#4A6357] dark:text-[#98B4A6] mt-0.5">
                Ikon FARMO HUB akan langsung muncul di layar utama perangkat Anda.
              </p>
            </div>
          </li>
        </ol>

        <button
          type="button"
          onClick={() => setShowIOSGuide(false)}
          className="w-full py-2.5 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold hover:opacity-90 transition-opacity"
        >
          Mengerti
        </button>
      </div>
    </Modal>
  );

  if (variant === 'card') {
    return (
      <>
        <div className="pt-4 border-t border-[#DCE5DE] dark:border-[#1E3D31] flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <div className="w-10 h-10 rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] text-[#0C3B2E] dark:text-[#6D9773] flex items-center justify-center shrink-0">
              <Smartphone className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#10241C] dark:text-[#ECF3EE]">
                Aplikasi Mobile &amp; Desktop (PWA)
              </p>
              {isInstalled ? (
                <p className="text-[11px] text-[#6D9773] font-medium mt-0.5 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>FARMO HUB sudah berjalan sebagai aplikasi terinstal.</span>
                </p>
              ) : isInstallable ? (
                <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] mt-0.5">
                  Perangkat Anda siap menginstal FARMO HUB ke layar utama untuk akses cepat tanpa bilah browser.
                </p>
              ) : isIOS ? (
                <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] mt-0.5">
                  Di Safari iPhone/iPad, gunakan tombol Bagikan lalu pilih Tambahkan ke Layar Utama.
                </p>
              ) : (
                <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] mt-0.5">
                  Untuk menginstal di HP Android/Chrome, buka menu browser (⋮) lalu pilih &ldquo;Tambahkan ke layar utama&rdquo; atau &ldquo;Instal aplikasi&rdquo;.
                </p>
              )}
            </div>
          </div>

          {!isInstalled && isInstallable && (
            <button
              type="button"
              onClick={install}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#BB8A52] text-white text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Instal Aplikasi</span>
            </button>
          )}

          {!isInstalled && !isInstallable && isIOS && (
            <button
              type="button"
              onClick={() => setShowIOSGuide(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-semibold hover:bg-[#EDF2EE] dark:hover:bg-[#122A21] transition-colors whitespace-nowrap"
            >
              <Share className="w-3.5 h-3.5" />
              <span>Panduan Instal iOS</span>
            </button>
          )}
        </div>
        {iosGuideModal}
      </>
    );
  }

  if (isInstalled) {
    return null;
  }

  if (variant === 'sidebar') {
    if (isInstallable) {
      return (
        <button
          type="button"
          onClick={install}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-[#BB8A52] hover:bg-[#BB8A52]/90 text-xs font-semibold text-white transition-colors"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Instal Aplikasi</span>
        </button>
      );
    }
    if (isIOS) {
      return (
        <>
          <button
            type="button"
            onClick={() => setShowIOSGuide(true)}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-[#BB8A52]/90 hover:bg-[#BB8A52] text-xs font-semibold text-white transition-colors"
          >
            <Share className="w-3.5 h-3.5 shrink-0" />
            <span>Instal di iPhone / iPad</span>
          </button>
          {iosGuideModal}
        </>
      );
    }
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        title="Instal FARMO HUB ke perangkat"
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#BB8A52] text-white text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden sm:inline">Instal Aplikasi</span>
        <span className="sm:hidden">Instal</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          title="Panduan instalasi di iOS Safari"
          className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-semibold text-[#10241C] dark:text-[#ECF3EE] hover:bg-[#EDF2EE] dark:hover:bg-[#122A21] transition-colors whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">Instal iOS</span>
          <span className="sm:hidden">iOS</span>
        </button>
        {iosGuideModal}
      </>
    );
  }

  return null;
}
