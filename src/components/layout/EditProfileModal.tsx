import { useEffect, useState } from 'react';
import {
  Camera,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Moon,
  Palette,
  Phone,
  RotateCcw,
  Save,
  Shield,
  Sun,
  User,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { formatLoginIdentityDisplay } from '../../lib/authIdentifiers';
import { DEFAULT_THEME_COLORS, THEME_PRESETS } from '../../lib/theme';
import { ThemeColors, ThemeMode } from '../../types/ims';
import { Modal, useToast } from '../ui/UiPrimitives';

function resizeImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak didukung.'));
      img.onload = () => {
        const size = 128;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas tidak tersedia.'));
          return;
        }
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        resolve(dataUrl);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function EditProfileModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const {
    userAccount,
    firebaseUser,
    themeMode,
    themeColors,
    setThemeMode,
    setThemeColors,
    updateMyProfile,
    changeMyPassword,
  } = useApp();
  const { pushToast } = useToast();

  const [displayName, setDisplayName] = useState('');
  const [photoURL, setPhotoURL] = useState('');
  const [localThemeMode, setLocalThemeMode] = useState<ThemeMode>(themeMode);
  const [localColors, setLocalColors] = useState<ThemeColors>(themeColors);
  const [saving, setSaving] = useState(false);

  const [passwordSectionOpen, setPasswordSectionOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  const isPasswordAccount = Boolean(
    firebaseUser?.providerData?.some((p) => p.providerId === 'password') ||
      userAccount?.authMode === 'email_password'
  );

  useEffect(() => {
    if (open && userAccount) {
      setDisplayName(userAccount.displayName || '');
      setPhotoURL(userAccount.photoURL || '');
      setLocalThemeMode(userAccount.themeMode || themeMode);
      setLocalColors(userAccount.themeColors || themeColors);
      setPasswordSectionOpen(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    }
  }, [open, userAccount, themeMode, themeColors]);

  const handleUploadPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const resized = await resizeImageToDataUrl(file);
      if (resized.length > 60000) {
        pushToast('warning', 'Ukuran foto hasil kompresi masih melebihi batas. Pilih gambar lain.');
        return;
      }
      setPhotoURL(resized);
      pushToast('info', 'Foto profil siap disimpan.');
    } catch (err) {
      pushToast('error', 'Gagal memproses foto', err instanceof Error ? err.message : undefined);
    }
    e.target.value = '';
  };

  const handleSelectPreset = (presetId: string, colors: ThemeColors) => {
    const next = { ...colors, preset: presetId };
    setLocalColors(next);
    setThemeColors(next);
  };

  const handleCustomColorChange = (key: 'primary' | 'forest' | 'gold', value: string) => {
    const next = { ...localColors, preset: 'custom', [key]: value.toUpperCase() };
    setLocalColors(next);
    setThemeColors(next);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) {
      pushToast('warning', 'Nama tampilan wajib diisi.');
      return;
    }
    setSaving(true);
    try {
      await updateMyProfile({
        displayName: displayName.trim(),
        photoURL: photoURL.trim(),
        themeMode: localThemeMode,
        themeColors: localColors,
      });
      pushToast('success', 'Profil & tema pribadi berhasil disimpan ke cloud.');
      onClose();
    } catch (err) {
      pushToast('error', 'Gagal menyimpan profil', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleUpdatePassword = async () => {
    if (!currentPassword) {
      pushToast('warning', 'Masukkan password saat ini untuk verifikasi.');
      return;
    }
    if (newPassword.length < 6) {
      pushToast('warning', 'Password baru minimal 6 karakter.');
      return;
    }
    if (newPassword !== confirmPassword) {
      pushToast('warning', 'Konfirmasi password baru tidak cocok.');
      return;
    }
    setChangingPassword(true);
    try {
      await changeMyPassword(currentPassword, newPassword);
      pushToast('success', 'Password akun berhasil diperbarui.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordSectionOpen(false);
    } catch (err) {
      pushToast('error', 'Gagal mengganti password', err instanceof Error ? err.message : undefined);
    } finally {
      setChangingPassword(false);
    }
  };

  if (!userAccount) return null;

  const identityText = formatLoginIdentityDisplay(userAccount.email, userAccount.username);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Edit Profil & Tema Tampilan"
      subtitle={`${identityText} · Role: ${userAccount.role}`}
      maxWidthClass="max-w-xl"
    >
      <form onSubmit={handleSave} className="space-y-5 text-sm">
        {/* Foto Profil */}
        <div className="flex flex-col sm:flex-row items-center gap-4 p-4 rounded-2xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
          {photoURL ? (
            <img
              src={photoURL}
              alt={displayName || userAccount.displayName}
              referrerPolicy="no-referrer"
              className="w-16 h-16 rounded-2xl object-cover border border-[#DCE5DE] dark:border-[#1E3D31] shrink-0"
            />
          ) : (
            <div className="w-16 h-16 rounded-2xl bg-[#BB8A52] text-white flex items-center justify-center text-lg font-bold shrink-0">
              {(displayName || userAccount.displayName).slice(0, 2).toUpperCase()}
            </div>
          )}
          <div className="flex-1 w-full space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold cursor-pointer">
                <Camera className="w-3.5 h-3.5" />
                Unggah Foto
                <input type="file" accept="image/*" onChange={handleUploadPhoto} className="hidden" />
              </label>
              {firebaseUser?.photoURL && (
                <button
                  type="button"
                  onClick={() => setPhotoURL(firebaseUser.photoURL || '')}
                  className="px-3 py-1.5 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium hover:bg-white dark:hover:bg-[#0D1F18]"
                >
                  Pakai Foto Google
                </button>
              )}
              {photoURL && (
                <button
                  type="button"
                  onClick={() => setPhotoURL('')}
                  className="px-3 py-1.5 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium text-red-600 dark:text-red-400"
                >
                  Hapus Foto
                </button>
              )}
            </div>
            <input
              type="url"
              value={photoURL.startsWith('data:') ? '' : photoURL}
              onChange={(e) => setPhotoURL(e.target.value)}
              placeholder="Atau tempel URL foto HTTPS (opsional)..."
              className="w-full px-3 py-1.5 text-xs rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31]"
            />
          </div>
        </div>

        {/* Edit Nama */}
        <div>
          <label className="flex items-center gap-1.5 text-xs font-semibold mb-1.5">
            <User className="w-3.5 h-3.5 text-[#6D9773]" />
            Nama Tampilan
          </label>
          <input
            type="text"
            required
            maxLength={120}
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Masukkan nama tampilan Anda"
            className="w-full px-3.5 py-2.5 text-sm rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]"
          />
        </div>

        {(userAccount.username || userAccount.phoneNumber || userAccount.partnerCode) && (
          <div className="p-3.5 rounded-2xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] space-y-2">
            <p className="text-[11px] font-semibold text-[#4A6357] dark:text-[#98B4A6]">
              Opsi Identitas Login Terdaftar
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {userAccount.username && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-semibold text-[#0C3B2E] dark:text-[#84B38B]">
                  <User className="w-3.5 h-3.5" />
                  @{userAccount.username}
                </span>
              )}
              {userAccount.phoneNumber && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium">
                  <Phone className="w-3.5 h-3.5 text-[#6D9773]" />
                  {userAccount.phoneNumber}
                </span>
              )}
              {userAccount.partnerCode && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31] tabular-nums text-xs font-bold text-[#0C3B2E] dark:text-[#84B38B]">
                  <KeyRound className="w-3.5 h-3.5" />
                  {userAccount.partnerCode}
                </span>
              )}
            </div>
          </div>
        )}

        {isPasswordAccount && (
          <div className="p-3.5 rounded-2xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#0C3B2E] dark:text-[#6D9773]" />
                <div>
                  <p className="text-xs font-semibold">Keamanan Password Login</p>
                  <p className="text-[11px] text-[#4A6357] dark:text-[#98B4A6]">
                    Ubah password untuk login Email/Username tanpa Google.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPasswordSectionOpen((prev) => !prev)}
                className="px-3 py-1.5 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] bg-white dark:bg-[#0D1F18] text-xs font-semibold hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]"
              >
                {passwordSectionOpen ? 'Tutup' : 'Ganti Password'}
              </button>
            </div>
            {passwordSectionOpen && (
              <div className="space-y-2.5 pt-2 border-t border-[#DCE5DE] dark:border-[#1E3D31]">
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setShowPasswords((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4A6357] dark:text-[#98B4A6] hover:underline"
                  >
                    {showPasswords ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    {showPasswords ? 'Sembunyikan' : 'Tampilkan password'}
                  </button>
                </div>
                <input
                  type={showPasswords ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Password saat ini"
                  autoComplete="current-password"
                  className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31]"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type={showPasswords ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Password baru (min. 6 karakter)"
                    autoComplete="new-password"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31]"
                  />
                  <input
                    type={showPasswords ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Ulangi password baru"
                    autoComplete="new-password"
                    className="w-full px-3 py-2 text-xs rounded-xl bg-white dark:bg-[#0D1F18] border border-[#DCE5DE] dark:border-[#1E3D31]"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={changingPassword}
                    onClick={handleUpdatePassword}
                    className="px-3.5 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50"
                  >
                    {changingPassword ? 'Memperbarui...' : 'Simpan Password Baru'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Mode Terang / Gelap */}
        <div className="space-y-2">
          <label className="block text-xs font-semibold">Mode Tampilan</label>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'light', label: 'Light Mode', icon: Sun },
                { id: 'dark', label: 'Dark Mode', icon: Moon },
                { id: 'system', label: 'Perangkat', icon: Shield },
              ] as const
            ).map((m) => {
              const Icon = m.icon;
              const active = localThemeMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setLocalThemeMode(m.id);
                    setThemeMode(m.id);
                  }}
                  className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] border-transparent'
                      : 'border-[#DCE5DE] dark:border-[#1E3D31] hover:bg-[#EDF2EE] dark:hover:bg-[#122A21]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Palet Warna & Kustomisasi */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1.5 text-xs font-semibold">
              <Palette className="w-3.5 h-3.5 text-[#BB8A52]" />
              Warna & Tema Antarmuka
            </label>
            <button
              type="button"
              onClick={() => handleSelectPreset('tiramo-classic', DEFAULT_THEME_COLORS)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#4A6357] dark:text-[#98B4A6] hover:underline"
            >
              <RotateCcw className="w-3 h-3" />
              Reset Default
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {THEME_PRESETS.map((preset) => {
              const selected = localColors.preset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset.id, preset.colors)}
                  className={`p-2.5 rounded-xl border text-left flex items-center gap-3 transition-colors ${
                    selected
                      ? 'border-[#0C3B2E] dark:border-[#6D9773] bg-[#EDF2EE] dark:bg-[#122A21]'
                      : 'border-[#DCE5DE] dark:border-[#1E3D31] hover:bg-[#F6F8F6] dark:hover:bg-[#122A21]/60'
                  }`}
                >
                  <div className="flex items-center -space-x-1 shrink-0">
                    <span
                      className="w-5 h-5 rounded-full border border-white/60"
                      style={{ backgroundColor: preset.colors.primary }}
                    />
                    <span
                      className="w-5 h-5 rounded-full border border-white/60"
                      style={{ backgroundColor: preset.colors.forest }}
                    />
                    <span
                      className="w-5 h-5 rounded-full border border-white/60"
                      style={{ backgroundColor: preset.colors.gold }}
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">{preset.name}</p>
                    <p className="text-[10px] text-[#4A6357] dark:text-[#98B4A6] truncate">
                      {preset.description}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {/* 3 Custom Hex Color Pickers */}
          <div className="grid grid-cols-3 gap-3 p-3 rounded-xl bg-[#F6F8F6] dark:bg-[#122A21] border border-[#DCE5DE] dark:border-[#1E3D31]">
            <label className="flex flex-col gap-1 text-[11px] font-medium">
              <span>Utama (60%)</span>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={localColors.primary}
                  onChange={(e) => handleCustomColorChange('primary', e.target.value)}
                  className="w-8 h-8 rounded-lg border-0 bg-transparent cursor-pointer"
                />
                <span className="tabular-nums text-[11px]">{localColors.primary}</span>
              </div>
            </label>
            <label className="flex flex-col gap-1 text-[11px] font-medium">
              <span>Sidebar (30%)</span>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={localColors.forest}
                  onChange={(e) => handleCustomColorChange('forest', e.target.value)}
                  className="w-8 h-8 rounded-lg border-0 bg-transparent cursor-pointer"
                />
                <span className="tabular-nums text-[11px]">{localColors.forest}</span>
              </div>
            </label>
            <label className="flex flex-col gap-1 text-[11px] font-medium">
              <span>Aksen (10%)</span>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={localColors.gold}
                  onChange={(e) => handleCustomColorChange('gold', e.target.value)}
                  className="w-8 h-8 rounded-lg border-0 bg-transparent cursor-pointer"
                />
                <span className="tabular-nums text-[11px]">{localColors.gold}</span>
              </div>
            </label>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-[#DCE5DE] dark:border-[#1E3D31] text-xs font-medium"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0C3B2E] dark:bg-[#6D9773] text-white dark:text-[#07130F] text-xs font-semibold disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            {saving ? 'Menyimpan...' : 'Simpan Profil & Tema'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
