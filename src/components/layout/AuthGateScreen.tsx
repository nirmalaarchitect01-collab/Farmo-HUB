import { useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  MailCheck,
  Phone,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useApp } from '../../context/AppContext';
import {
  formatLoginIdentityDisplay,
  LoginLookupType,
  normalizePartnerCode,
} from '../../lib/authIdentifiers';
import { firebaseProjectId, parseFirebaseAuthError } from '../../lib/firebase';
import { IOS_SPRING_HERO, IOS_SPRING_SNAPPY } from '../../lib/motion';
import { ALL_MODULES } from '../../lib/rbac';
import { isIsolatedTenant } from '../../lib/tenantDb';
import { useToast } from '../ui/UiPrimitives';
import { AppLogoMark } from './AppLogoMark';
import { FarmoCompanyProfileCard } from './FarmoCompanyProfileCard';
import { GoogleSignInButton } from './GoogleSignInButton';
import { PWAInstallButton } from './PWAInstallButton';

export function AuthGateScreen({
  appLogoUrl,
  appFarmName,
}: {
  appLogoUrl?: string;
  appFarmName?: string;
}) {
  const {
    authState,
    firebaseUser,
    userAccount,
    pendingInvite,
    lookupMismatchMessage,
    inactiveReason,
    loginWithGoogle,
    loginWithEmailPassword,
    sendPasswordReset,
    loginWithIdentifierDirect,
    clearPendingLoginLookup,
    claimInviteByIdentifier,
    logoutUser,
    claimSuperAdminNow,
    confirmInviteNow,
    declineInviteNow,
    retryAuthConnection,
    themeMode,
    setThemeMode,
  } = useApp();
  const { pushToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [unauthorizedHost, setUnauthorizedHost] = useState<string | null>(null);
  const [copiedHost, setCopiedHost] = useState(false);

  // Multi-option login state
  const [loginMethod, setLoginMethod] = useState<
    'emailPassword' | 'google' | 'phone' | 'partnerCode'
  >('emailPassword');
  const [emailOrUsername, setEmailOrUsername] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordInfo, setPasswordInfo] = useState<string | null>(null);
  const [emailAuthGuide, setEmailAuthGuide] = useState(false);

  const [identifierInput, setIdentifierInput] = useState('');
  const [verifyingLookup, setVerifyingLookup] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [anonAuthGuide, setAnonAuthGuide] = useState(false);

  // Embedded activation state on 'uninvited' card
  const [claimMethod, setClaimMethod] = useState<LoginLookupType>('partnerCode');
  const [claimInput, setClaimInput] = useState('');
  const [claimingInvite, setClaimingInvite] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);

  const handleLogin = async () => {
    setBusy(true);
    setUnauthorizedHost(null);
    try {
      await loginWithGoogle();
    } catch (err) {
      const parsed = parseFirebaseAuthError(err);
      if (parsed.isUnauthorizedDomain) {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        setUnauthorizedHost(host || 'domain-deployment');
      }
      pushToast('error', 'Gagal Login Google', parsed.message);
    } finally {
      setBusy(false);
    }
  };

  const handleEmailPasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setPasswordInfo(null);
    setEmailAuthGuide(false);
    setPasswordBusy(true);
    try {
      await loginWithEmailPassword(emailOrUsername, passwordInput);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal masuk dengan Email / Username dan Password.';
      if (msg.startsWith('EMAIL_AUTH_DISABLED::')) {
        setEmailAuthGuide(true);
        setPasswordError(msg.replace('EMAIL_AUTH_DISABLED::', ''));
      } else {
        setPasswordError(msg);
      }
    } finally {
      setPasswordBusy(false);
    }
  };

  const handleForgotPassword = async () => {
    setPasswordError(null);
    setPasswordInfo(null);
    setEmailAuthGuide(false);
    setResetBusy(true);
    try {
      const res = await sendPasswordReset(emailOrUsername);
      const infoText = `Tautan reset password telah dikirim ke ${res.sentTo}. Periksa Inbox atau folder Spam.`;
      setPasswordInfo(infoText);
      pushToast('success', 'Email Reset Terkirim', infoText);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengirim tautan reset password.';
      if (msg.startsWith('EMAIL_AUTH_DISABLED::')) {
        setEmailAuthGuide(true);
        setPasswordError(msg.replace('EMAIL_AUTH_DISABLED::', ''));
      } else {
        setPasswordError(msg);
      }
    } finally {
      setResetBusy(false);
    }
  };

  const handleDirectIdentifierLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loginMethod === 'google' || loginMethod === 'emailPassword') return;
    setLookupError(null);
    setAnonAuthGuide(false);
    setVerifyingLookup(true);
    try {
      await loginWithIdentifierDirect(loginMethod, identifierInput);
      pushToast('success', 'Berhasil Masuk', 'Akses langsung terverifikasi. Selamat datang di FARMO HUB.');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal masuk dengan Nomor HP / Kode Mitra.';
      if (msg.startsWith('DIRECT_ANON_DISABLED::')) {
        setAnonAuthGuide(true);
        setLookupError(msg.replace('DIRECT_ANON_DISABLED::', ''));
      } else {
        setLookupError(msg);
      }
    } finally {
      setVerifyingLookup(false);
    }
  };

  const handleSwitchLoginMethod = (
    next: 'emailPassword' | 'google' | 'phone' | 'partnerCode'
  ) => {
    setLoginMethod(next);
    setLookupError(null);
    setPasswordError(null);
    setPasswordInfo(null);
    setAnonAuthGuide(false);
    setEmailAuthGuide(false);
    if (next === 'google' || next === 'emailPassword') {
      clearPendingLoginLookup();
    }
  };

  const handleClaimByIdentifier = async (e: React.FormEvent) => {
    e.preventDefault();
    setClaimError(null);
    setClaimingInvite(true);
    try {
      await claimInviteByIdentifier(claimMethod, claimInput);
      pushToast('success', 'Akses Ditemukan', 'Silakan konfirmasi persetujuan akses akun Anda.');
    } catch (err) {
      setClaimError(
        err instanceof Error ? err.message : 'Gagal menautkan Nomor HP / Kode Mitra ke akun Anda.'
      );
    } finally {
      setClaimingInvite(false);
    }
  };

  const handleCopyHost = async () => {
    if (!unauthorizedHost) return;
    try {
      await navigator.clipboard.writeText(unauthorizedHost);
      setCopiedHost(true);
      pushToast('success', 'Domain disalin', `${unauthorizedHost} siap ditempel di Firebase Console.`);
      setTimeout(() => setCopiedHost(false), 2500);
    } catch {
      pushToast('info', 'Salin manual domain berikut:', unauthorizedHost);
    }
  };

  const handleClaim = async () => {
    setBusy(true);
    try {
      await claimSuperAdminNow();
      pushToast('success', 'Aktivasi Super Admin Berhasil', 'Sistem FARMO HUB siap digunakan.');
    } catch (err) {
      pushToast(
        'error',
        'Klaim Super Admin Ditolak',
        err instanceof Error ? err.message : 'Super Admin mungkin sudah diklaim pengguna lain.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmInvite = async () => {
    setBusy(true);
    try {
      await confirmInviteNow();
      pushToast('success', 'Persetujuan Diterima', 'Akun anggota Anda kini aktif.');
    } catch (err) {
      pushToast(
        'error',
        'Aktivasi Undangan Gagal',
        err instanceof Error ? err.message : 'Gagal menyetujui undangan akses.'
      );
    } finally {
      setBusy(false);
    }
  };

  if (authState === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F8F6] dark:bg-[#07130F] p-6">
        <div className="flex flex-col items-center gap-4 text-center">
          <AppLogoMark logoUrl={appLogoUrl} size="lg" />
          <p className="text-sm font-medium text-[#4A6357] dark:text-[#98B4A6]">
            Memverifikasi sesi dan konfigurasi sistem...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F6F8F6] dark:bg-[#07130F] flex flex-col justify-between p-4 sm:p-8">
      <div className="max-w-5xl w-full mx-auto flex items-center justify-between">
        <div className="flex items-center gap-3">
          <AppLogoMark logoUrl={appLogoUrl} size="md" />
          <div>
            <p className="text-base font-bold tracking-tight text-[#10241C] dark:text-[#ECF3EE]">
              FARMO HUB
            </p>
            <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">
              {appFarmName || 'Integrated Mushroom Management System'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <PWAInstallButton variant="compact" />
          <div className="flex items-center gap-1 p-1 rounded-xl ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31]">
            {(['light', 'dark', 'system'] as const).map((m) => {
              const active = themeMode === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => setThemeMode(m)}
                  className={`relative px-2.5 py-1 rounded-lg text-xs font-medium whitespace-nowrap ${
                    active
                      ? 'text-white dark:text-[#07130F]'
                      : 'text-[#4A6357] dark:text-[#98B4A6] hover:text-[#10241C] dark:hover:text-white'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="auth-theme-pill"
                      transition={IOS_SPRING_SNAPPY}
                      className="absolute inset-0 rounded-lg bg-[#0C3B2E] dark:bg-[#6D9773]"
                    />
                  )}
                  <span className="relative z-10">
                    {m === 'light' ? 'Terang' : m === 'dark' ? 'Gelap' : 'Perangkat'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="max-w-5xl w-full mx-auto my-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={IOS_SPRING_HERO}
          className="lg:col-span-7"
        >
          <FarmoCompanyProfileCard />
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...IOS_SPRING_HERO, delay: 0.05 }}
          className="lg:col-span-5 ios-glass-sheet rounded-3xl p-7 sm:p-8 flex flex-col justify-center gap-6"
        >
          <AnimatePresence mode="wait">
            <motion.div
              key={authState}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={IOS_SPRING_SNAPPY}
              className="flex flex-col gap-5"
            >
          {authState === 'signed_out' && (
            <>
              <div className="space-y-1.5">
                <h2 className="text-xl font-bold text-[#10241C] dark:text-[#ECF3EE]">
                  Masuk ke FARMO HUB
                </h2>
                <p className="text-sm text-[#4A6357] dark:text-[#98B4A6]">
                  Pilih metode masuk yang telah didaftarkan oleh Super Admin.
                </p>
              </div>

              {/* iOS Segmented Tab Switcher */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded-2xl ios-glass-card border border-[#DCE5DE] dark:border-[#1E3D31]">
                {(
                  [
                    { id: 'emailPassword', label: 'Email / Pass' },
                    { id: 'google', label: 'Google' },
                    { id: 'phone', label: 'Nomor HP' },
                    { id: 'partnerCode', label: 'Kode Mitra' },
                  ] as const
                ).map((tab) => {
                  const active = loginMethod === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => handleSwitchLoginMethod(tab.id)}
                      className={`relative py-2 px-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap ${
                        active
                          ? 'text-white dark:text-[#07130F]'
                          : 'text-[#4A6357] dark:text-[#98B4A6] hover:text-[#10241C] dark:hover:text-white'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="auth-login-method"
                          transition={IOS_SPRING_SNAPPY}
                          className="absolute inset-0 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] shadow-sm"
                        />
                      )}
                      <span className="relative z-10">{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {lookupMismatchMessage && (
                <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{lookupMismatchMessage}</span>
                </div>
              )}

              <AnimatePresence mode="wait">
                {loginMethod === 'emailPassword' ? (
                  <motion.form
                    key="login-tab-email-password"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={IOS_SPRING_SNAPPY}
                    onSubmit={handleEmailPasswordLogin}
                    className="space-y-3"
                  >
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-semibold mb-1.5 text-[#10241C] dark:text-[#ECF3EE]">
                        <Mail className="w-3.5 h-3.5 text-[#6D9773]" />
                        Email atau Username
                      </label>
                      <input
                        type="text"
                        required
                        autoComplete="username"
                        value={emailOrUsername}
                        onChange={(e) => {
                          setPasswordError(null);
                          setPasswordInfo(null);
                          setEmailAuthGuide(false);
                          setEmailOrUsername(e.target.value);
                        }}
                        placeholder="nama@email.com atau username"
                        className="w-full px-3.5 py-2.5 rounded-xl bg-white/85 dark:bg-[#0D1F18]/90 border border-[#DCE5DE] dark:border-[#1E3D31] text-sm focus:outline-none focus:ring-2 focus:ring-[#6D9773]/40"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="flex items-center gap-1.5 text-xs font-semibold text-[#10241C] dark:text-[#ECF3EE]">
                          <Lock className="w-3.5 h-3.5 text-[#6D9773]" />
                          Password
                        </label>
                        <button
                          type="button"
                          disabled={resetBusy || !emailOrUsername.trim()}
                          onClick={handleForgotPassword}
                          className="text-[11px] font-semibold text-[#0C3B2E] dark:text-[#6D9773] hover:underline disabled:opacity-50"
                        >
                          {resetBusy ? 'Mengirim...' : 'Lupa password?'}
                        </button>
                      </div>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          autoComplete="current-password"
                          value={passwordInput}
                          onChange={(e) => {
                            setPasswordError(null);
                            setPasswordInfo(null);
                            setEmailAuthGuide(false);
                            setPasswordInput(e.target.value);
                          }}
                          placeholder="Minimal 6 karakter"
                          className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-white/85 dark:bg-[#0D1F18]/90 border border-[#DCE5DE] dark:border-[#1E3D31] text-sm focus:outline-none focus:ring-2 focus:ring-[#6D9773]/40"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((prev) => !prev)}
                          aria-label={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-[#4A6357] dark:text-[#98B4A6] hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    {passwordError && (
                      <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{passwordError}</span>
                      </div>
                    )}
                    {passwordInfo && (
                      <div className="p-2.5 rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] border border-[#6D9773]/40 text-xs text-[#0C3B2E] dark:text-[#84B38B] flex items-start gap-2">
                        <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{passwordInfo}</span>
                      </div>
                    )}
                    {emailAuthGuide && (
                      <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 space-y-2 text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                        <p className="font-semibold text-amber-800 dark:text-amber-300">
                          Aktifkan Provider Email/Password (1 Kali)
                        </p>
                        <ol className="list-decimal list-inside space-y-0.5">
                          <li>Buka Firebase Console → Authentication → Sign-in method</li>
                          <li>Klik Add new provider → pilih Email/Password → Enable → Save</li>
                          <li>Kembali ke halaman ini lalu klik Masuk Tanpa Google</li>
                        </ol>
                        <a
                          href={`https://console.firebase.google.com/project/${firebaseProjectId}/authentication/providers`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center gap-1.5 w-full py-2 px-3 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] font-semibold hover:opacity-90"
                        >
                          <span>Buka Sign-in Method Firebase Console</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    )}
                    <button
                      type="submit"
                      disabled={passwordBusy || !emailOrUsername.trim() || passwordInput.length < 6}
                      className="w-full py-2.5 px-4 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-50"
                    >
                      {passwordBusy ? 'Memverifikasi Akun...' : 'Masuk Tanpa Google'}
                    </button>
                    <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] text-center">
                      Gunakan Email atau Username beserta Password yang diberikan oleh Super Admin.
                    </p>
                  </motion.form>
                ) : loginMethod === 'google' ? (
                  <motion.div
                    key="login-tab-google"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={IOS_SPRING_SNAPPY}
                    className="space-y-3"
                  >
                    <GoogleSignInButton
                      onClick={handleLogin}
                      disabled={busy}
                      label={busy ? 'Menghubungkan...' : 'Sign in with Google'}
                      className="w-full"
                    />
                    <p className="text-[11px] text-center text-[#4A6357] dark:text-[#98B4A6]">
                      Tanpa akun Google? Pilih tab{' '}
                      <span className="font-semibold text-[#10241C] dark:text-[#ECF3EE]">Email / Pass</span>,{' '}
                      <span className="font-semibold text-[#10241C] dark:text-[#ECF3EE]">Nomor HP</span>, atau{' '}
                      <span className="font-semibold text-[#10241C] dark:text-[#ECF3EE]">Kode Mitra</span>.
                    </p>
                  </motion.div>
                ) : (
                  <motion.form
                    key={`login-tab-${loginMethod}`}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={IOS_SPRING_SNAPPY}
                    onSubmit={handleDirectIdentifierLogin}
                    className="space-y-3"
                  >
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-semibold mb-1.5 text-[#10241C] dark:text-[#ECF3EE]">
                        {loginMethod === 'phone' ? (
                          <>
                            <Phone className="w-3.5 h-3.5 text-[#6D9773]" />
                            Nomor HP Terdaftar
                          </>
                        ) : (
                          <>
                            <KeyRound className="w-3.5 h-3.5 text-[#6D9773]" />
                            Kode Mitra Terdaftar
                          </>
                        )}
                      </label>
                      <input
                        type={loginMethod === 'phone' ? 'tel' : 'text'}
                        required
                        value={identifierInput}
                        onChange={(e) => {
                          setLookupError(null);
                          setAnonAuthGuide(false);
                          setIdentifierInput(
                            loginMethod === 'partnerCode'
                              ? normalizePartnerCode(e.target.value)
                              : e.target.value
                          );
                        }}
                        placeholder={
                          loginMethod === 'phone' ? 'Contoh: 081234567890' : 'Contoh: MTR-BDG-8X4A'
                        }
                        className={`w-full px-3.5 py-2.5 rounded-xl bg-white/85 dark:bg-[#0D1F18]/90 border border-[#DCE5DE] dark:border-[#1E3D31] text-sm focus:outline-none focus:ring-2 focus:ring-[#6D9773]/40 ${
                          loginMethod === 'partnerCode' ? 'tabular-nums uppercase tracking-wide' : ''
                        }`}
                      />
                    </div>
                    {lookupError && (
                      <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{lookupError}</span>
                      </div>
                    )}
                    {anonAuthGuide && (
                      <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 space-y-2 text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                        <p className="font-semibold text-amber-800 dark:text-amber-300">
                          Aktifkan Provider Anonymous Authentication (1 Kali)
                        </p>
                        <ol className="list-decimal list-inside space-y-0.5">
                          <li>Buka Firebase Console → Authentication → Sign-in method</li>
                          <li>Klik Add new provider → pilih Anonymous → Enable → Save</li>
                          <li>Kembali ke halaman ini lalu tekan tombol Masuk Langsung</li>
                        </ol>
                        <a
                          href={`https://console.firebase.google.com/project/${firebaseProjectId}/authentication/providers`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center gap-1.5 w-full py-2 px-3 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] font-semibold hover:opacity-90"
                        >
                          <span>Buka Sign-in Method Firebase Console</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    )}
                    <button
                      type="submit"
                      disabled={verifyingLookup || !identifierInput.trim()}
                      className="w-full py-2.5 px-4 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold hover:opacity-90 transition-opacity disabled:opacity-50"
                    >
                      {verifyingLookup ? 'Memverifikasi & Masuk...' : 'Masuk Langsung Tanpa Google'}
                    </button>
                    <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6] text-center">
                      Nomor HP atau Kode Mitra yang sudah didaftarkan Super Admin langsung masuk ke sistem tanpa pop-up Google.
                    </p>
                  </motion.form>
                )}
              </AnimatePresence>

              {unauthorizedHost && (
                <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 space-y-2.5 text-xs">
                  <div className="flex items-start gap-2 text-amber-800 dark:text-amber-300 font-semibold">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>Domain Deployment Belum Diizinkan Firebase</span>
                  </div>
                  <p className="text-[#4A6357] dark:text-[#98B4A6] leading-relaxed">
                    Firebase menolak login pop-up karena domain Vercel/hosting berikut belum terdaftar di daftar{' '}
                    <span className="font-semibold text-[#10241C] dark:text-white">Authorized domains</span>:
                  </p>
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-[#07130F] border border-amber-200 dark:border-amber-800/60">
                    <code className="tabular-nums text-[11px] font-semibold text-[#10241C] dark:text-[#ECF3EE] truncate">
                      {unauthorizedHost}
                    </code>
                    <button
                      type="button"
                      onClick={handleCopyHost}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#EDF2EE] dark:bg-[#122A21] text-[11px] font-semibold text-[#0C3B2E] dark:text-[#6D9773] shrink-0"
                    >
                      {copiedHost ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedHost ? 'Tersalin' : 'Salin'}</span>
                    </button>
                  </div>
                  <ol className="list-decimal list-inside space-y-1 text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                    <li>
                      Buka Firebase Console →{' '}
                      <span className="font-medium text-[#10241C] dark:text-white">
                        Authentication → Settings → Authorized domains
                      </span>
                    </li>
                    <li>Klik Add domain lalu tempel domain di atas</li>
                  </ol>
                  <a
                    href={`https://console.firebase.google.com/project/${firebaseProjectId}/authentication/settings`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 w-full py-2 px-3 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] font-semibold text-xs hover:opacity-90 transition-opacity"
                  >
                    <span>Buka Pengaturan Authorized Domains</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              )}
            </>
          )}

          {authState === 'connection_error' && (
            <>
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#BB8A52]">
                  <AlertCircle className="w-4 h-4" />
                  <span>Koneksi Database Terganggu</span>
                </div>
                <h2 className="text-xl font-bold text-[#10241C] dark:text-[#ECF3EE]">
                  Gagal Terhubung ke Cloud Firestore
                </h2>
                <p className="text-sm text-[#4A6357] dark:text-[#98B4A6]">
                  Koneksi internet perangkat Anda sedang tidak stabil atau terblokir sementara. Pastikan internet aktif lalu coba hubungkan ulang.
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await retryAuthConnection();
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <RefreshCw className="w-4 h-4" />
                  {busy ? 'Menghubungkan...' : 'Coba Hubungkan Ulang'}
                </button>
                <button
                  type="button"
                  onClick={logoutUser}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-sm font-medium text-[#4A6357] dark:text-[#98B4A6] whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-4 h-4" />
                  Keluar
                </button>
              </div>
            </>
          )}

          {authState === 'needs_bootstrap' && firebaseUser && (
            <>
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#BB8A52]">
                  <ShieldCheck className="w-4 h-4" />
                  <span>Aktivasi Awal Sistem</span>
                </div>
                <h2 className="text-xl font-bold text-[#10241C] dark:text-[#ECF3EE]">
                  Klaim Kepemilikan Super Admin
                </h2>
                <p className="text-sm text-[#4A6357] dark:text-[#98B4A6]">
                  Sistem belum memiliki Super Admin. Akun pertama yang mengklaim akan ditetapkan secara permanen dan atomik sebagai pemilik sistem.
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-sm space-y-1">
                <p className="font-semibold text-[#10241C] dark:text-[#ECF3EE]">
                  {firebaseUser.displayName || 'Pengguna Google'}
                </p>
                <p className="text-xs text-[#4A6357] dark:text-[#98B4A6]">{firebaseUser.email}</p>
              </div>
              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={handleClaim}
                  disabled={busy}
                  className="w-full py-3 rounded-2xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] font-semibold text-sm hover:opacity-90 transition-opacity disabled:opacity-50"
                >
                  {busy ? 'Mengaktifkan Sistem...' : 'Klaim sebagai Super Admin'}
                </button>
                <button
                  type="button"
                  onClick={logoutUser}
                  className="w-full py-2.5 rounded-2xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                >
                  Ganti Akun Google
                </button>
              </div>
            </>
          )}

          {authState === 'pending_approval' && firebaseUser && pendingInvite && (
            <>
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#0C3B2E] dark:text-[#6D9773]">
                  <MailCheck className="w-4 h-4" />
                  <span>Konfirmasi Persetujuan Undangan</span>
                </div>
                <h2 className="text-xl font-bold text-[#10241C] dark:text-[#ECF3EE]">
                  Setujui Akses Sebagai {pendingInvite.role}
                </h2>
                <p className="text-sm text-[#4A6357] dark:text-[#98B4A6]">
                  Pengelola/Admin telah mendaftarkan akses Anda ({pendingInvite.email || firebaseUser.email}) sebagai{' '}
                  <span className="font-semibold text-[#BB8A52]">{pendingInvite.role}</span>.{' '}
                  {isIsolatedTenant(pendingInvite)
                    ? `Anda mendapatkan pencatatan mandiri terisolasi untuk workspace "${pendingInvite.workspaceName || pendingInvite.displayName}" tanpa terhubung dengan data mitra lainnya.`
                    : 'Anda hanya dapat mengakses fitur yang diizinkan untuk role tersebut.'}
                </p>
              </div>
              <div className="p-4 rounded-2xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] space-y-2">
                {(pendingInvite.phoneNumber || pendingInvite.partnerCode) && (
                  <div className="flex flex-wrap items-center gap-1.5 pb-1">
                    {pendingInvite.phoneNumber && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] text-[11px] font-medium">
                        <Phone className="w-3 h-3 text-[#6D9773]" />
                        {pendingInvite.phoneNumber}
                      </span>
                    )}
                    {pendingInvite.partnerCode && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums text-[11px] font-bold text-[#0C3B2E] dark:text-[#84B38B]">
                        <KeyRound className="w-3 h-3" />
                        {pendingInvite.partnerCode}
                      </span>
                    )}
                  </div>
                )}
                {isIsolatedTenant(pendingInvite) && (
                  <p className="text-xs font-semibold text-[#BB8A52]">
                    Workspace Mitra: {pendingInvite.workspaceName || pendingInvite.displayName}
                  </p>
                )}
                <p className="text-xs font-semibold text-[#10241C] dark:text-[#ECF3EE]">
                  Modul yang Diizinkan ({ALL_MODULES.filter((m) => pendingInvite.permissions?.[m.key]?.view).length}):
                </p>
                <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                  {ALL_MODULES.filter((m) => pendingInvite.permissions?.[m.key]?.view).map((m) => (
                    <span
                      key={m.key}
                      className="px-2 py-0.5 rounded-lg bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] text-[11px] font-medium text-[#0C3B2E] dark:text-[#6D9773]"
                    >
                      {m.label}
                    </span>
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={handleConfirmInvite}
                  disabled={busy}
                  className="w-full py-3 rounded-2xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] font-semibold text-sm hover:opacity-90 transition-opacity disabled:opacity-50"
                >
                  {busy ? 'Mengaktifkan Akun...' : 'Konfirmasi & Setujui Akses'}
                </button>
                <button
                  type="button"
                  onClick={declineInviteNow}
                  disabled={busy}
                  className="w-full py-2.5 rounded-2xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium text-[#4A6357] dark:text-[#98B4A6] hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
                >
                  Tolak & Keluar
                </button>
              </div>
            </>
          )}

          {authState === 'uninvited' && firebaseUser && (
            <>
              <div className="space-y-2">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#BB8A52]">
                  <Lock className="w-4 h-4" />
                  <span>Akses Terbatas</span>
                </div>
                <h2 className="text-xl font-bold text-[#10241C] dark:text-[#ECF3EE]">
                  Akun Belum Terdaftar
                </h2>
                <p className="text-sm text-[#4A6357] dark:text-[#98B4A6]">
                  Akun <span className="font-medium text-[#10241C] dark:text-white">{formatLoginIdentityDisplay(firebaseUser.email)}</span> belum tertaut ke undangan aktif. Jika Anda memiliki Nomor HP atau Kode Mitra dari Super Admin, aktivasi di bawah:
                </p>
              </div>

              {lookupMismatchMessage && (
                <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{lookupMismatchMessage}</span>
                </div>
              )}

              <form
                onSubmit={handleClaimByIdentifier}
                className="p-3.5 rounded-2xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#10241C] dark:text-[#ECF3EE]">
                    Aktivasi via Nomor HP / Kode Mitra
                  </p>
                  <div className="inline-flex rounded-lg bg-white dark:bg-[#0D1F18] p-0.5 border border-[#DCE5DE] dark:border-[#1E3D31] text-[11px]">
                    <button
                      type="button"
                      onClick={() => {
                        setClaimMethod('partnerCode');
                        setClaimError(null);
                      }}
                      className={`px-2 py-0.5 rounded-md font-semibold ${
                        claimMethod === 'partnerCode'
                          ? 'bg-[#0C3B2E] text-white dark:bg-[#6D9773] dark:text-[#07130F]'
                          : 'text-[#4A6357] dark:text-[#98B4A6]'
                      }`}
                    >
                      Kode Mitra
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setClaimMethod('phone');
                        setClaimError(null);
                      }}
                      className={`px-2 py-0.5 rounded-md font-semibold ${
                        claimMethod === 'phone'
                          ? 'bg-[#0C3B2E] text-white dark:bg-[#6D9773] dark:text-[#07130F]'
                          : 'text-[#4A6357] dark:text-[#98B4A6]'
                      }`}
                    >
                      Nomor HP
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type={claimMethod === 'phone' ? 'tel' : 'text'}
                    required
                    value={claimInput}
                    onChange={(e) => {
                      setClaimError(null);
                      setClaimInput(
                        claimMethod === 'partnerCode'
                          ? normalizePartnerCode(e.target.value)
                          : e.target.value
                      );
                    }}
                    placeholder={
                      claimMethod === 'phone' ? '081234567890' : 'MTR-BDG-8X4A'
                    }
                    className={`flex-1 min-w-0 px-3 py-2 rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs ${
                      claimMethod === 'partnerCode' ? 'tabular-nums uppercase' : ''
                    }`}
                  />
                  <button
                    type="submit"
                    disabled={claimingInvite || !claimInput.trim()}
                    className="px-3 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    {claimingInvite ? 'Memproses...' : 'Aktifkan'}
                  </button>
                </div>
                {claimError && (
                  <p className="text-[11px] text-red-600 dark:text-red-400">{claimError}</p>
                )}
              </form>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-sm font-medium"
                >
                  <RefreshCw className="w-4 h-4" />
                  Cek Ulang
                </button>
                <button
                  type="button"
                  onClick={logoutUser}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-sm font-medium text-[#4A6357] dark:text-[#98B4A6]"
                >
                  <LogOut className="w-4 h-4" />
                  Keluar
                </button>
              </div>
            </>
          )}

          {authState === 'inactive' && firebaseUser && (
            <>
              <div className="space-y-2.5">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-red-600 dark:text-red-400">
                  <AlertCircle className="w-4 h-4" />
                  <span>Akun Dinonaktifkan</span>
                </div>
                <h2 className="text-xl font-bold text-[#10241C] dark:text-[#ECF3EE]">
                  Akses Ditangguhkan
                </h2>
                <p className="text-sm text-[#4A6357] dark:text-[#98B4A6]">
                  {inactiveReason ||
                    `Akun ${formatLoginIdentityDisplay(firebaseUser.email, userAccount?.username)} berstatus nonaktif. Silakan hubungi Super Admin untuk mengaktifkan kembali akses Anda.`}
                </p>
                {(userAccount?.subscriptionStartDate || userAccount?.subscriptionEndDate) && (
                  <div className="p-3 rounded-xl bg-[#EDF2EE] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs space-y-1 text-[#4A6357] dark:text-[#98B4A6]">
                    <p className="font-semibold text-[#10241C] dark:text-[#ECF3EE]">
                      Informasi Periode Langganan
                    </p>
                    <p className="tabular-nums">
                      Mulai: {userAccount.subscriptionStartDate || '-'} · Berakhir:{' '}
                      {userAccount.subscriptionEndDate || 'Tanpa batas'}
                    </p>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={logoutUser}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-sm font-medium text-[#10241C] dark:text-[#ECF3EE]"
              >
                <LogOut className="w-4 h-4" />
                Keluar
              </button>
            </>
          )}
            </motion.div>
          </AnimatePresence>
        </motion.div>
      </div>

      <footer className="max-w-5xl w-full mx-auto text-center text-xs text-[#4A6357] dark:text-[#98B4A6]">
        FARMO HUB · Tiramo Farm Integrated Management System
      </footer>
    </div>
  );
}
