import { AccountRecord, AppSettings, MasterDataItem } from '../types/ims';

export const DEFAULT_APP_SETTINGS: Omit<AppSettings, 'updatedBy' | 'updatedAt'> = {
  farmName: 'Tiramo Farm',
  farmAddress: 'Lokasi Budidaya Jamur Tiram — Indonesia',
  farmWhatsapp: '+62 812-0000-0000',
  bankInfo: 'BCA a.n. Tiramo Farm — Rek. 0000000000',
  appLogoUrl: '',
  zakatRate: 2.5,
  investorSharePct: 0,
  managementSharePct: 0,
  anjarSharePct: 0,
  mulkanSharePct: 0,
  tempMin: 22,
  tempMax: 29,
  rhMin: 75,
  rhMax: 92,
  baglogExcellentMin: 0.45,
  baglogGoodMin: 0.3,
  baglogFairMin: 0.18,
  harvestWageRatePerKg: 1500,
  reportCutoffDay: 25,
};

export const DEFAULT_ACCOUNTS: Omit<AccountRecord, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>[] = [
  { code: '1101', name: 'Kas Tunai', type: 'Aset', normalBalance: 'Debit', active: true },
  { code: '1102', name: 'Bank Tiramo', type: 'Aset', normalBalance: 'Debit', active: true },
  { code: '1200', name: 'Piutang Usaha', type: 'Aset', normalBalance: 'Debit', active: true },
  { code: '1300', name: 'Piutang Kasbon Pemilik', type: 'Aset', normalBalance: 'Debit', active: true },
  { code: '1500', name: 'Aset Tetap CAPEX', type: 'Aset', normalBalance: 'Debit', active: true },
  { code: '1590', name: 'Akumulasi Penyusutan Aset', type: 'Aset', normalBalance: 'Kredit', active: true },
  { code: '2100', name: 'Utang Usaha', type: 'Kewajiban', normalBalance: 'Kredit', active: true },
  { code: '2200', name: 'Utang Titip Jual', type: 'Kewajiban', normalBalance: 'Kredit', active: true },
  { code: '3100', name: 'Modal Investor', type: 'Ekuitas', normalBalance: 'Kredit', active: true },
  { code: '3200', name: 'Penyesuaian Saldo & Ekuitas', type: 'Ekuitas', normalBalance: 'Kredit', active: true },
  { code: '4100', name: 'Pendapatan Penjualan Jamur', type: 'Pendapatan', normalBalance: 'Kredit', active: true },
  { code: '5101', name: 'Beban Baglog', type: 'Beban', normalBalance: 'Debit', active: true },
  { code: '5102', name: 'Beban Upah Pekerja', type: 'Beban', normalBalance: 'Debit', active: true },
  { code: '5103', name: 'Beban Operasional Umum', type: 'Beban', normalBalance: 'Debit', active: true },
  { code: '5104', name: 'Beban Perawatan Kumbung', type: 'Beban', normalBalance: 'Debit', active: true },
  { code: '5105', name: 'Beban Pekerja Lainnya', type: 'Beban', normalBalance: 'Debit', active: true },
  { code: '5200', name: 'Beban Penyusutan CAPEX', type: 'Beban', normalBalance: 'Debit', active: true },
];

export const DEFAULT_MASTER_DATA: Omit<MasterDataItem, 'id' | 'createdBy' | 'createdAt' | 'updatedAt'>[] = [
  // Jenis Transaksi
  { group: 'Jenis Transaksi', code: 'TRX_PENJUALAN', label: 'Penjualan', active: true },
  { group: 'Jenis Transaksi', code: 'TRX_MODAL_IN', label: 'Penerimaan Modal', active: true },
  { group: 'Jenis Transaksi', code: 'TRX_OPEX', label: 'Pengeluaran OPEX', active: true },
  { group: 'Jenis Transaksi', code: 'TRX_CAPEX', label: 'Pengeluaran CAPEX', active: true },
  { group: 'Jenis Transaksi', code: 'TRX_BAYAR_UTANG', label: 'Pembayaran Utang', active: true },
  { group: 'Jenis Transaksi', code: 'TRX_TERIMA_PIUTANG', label: 'Penerimaan Piutang', active: true },
  { group: 'Jenis Transaksi', code: 'TRX_MODAL_OUT', label: 'Pengembalian Modal', active: true },
  { group: 'Jenis Transaksi', code: 'TRX_KASBON', label: 'Pemberian Kasbon', active: true },
  { group: 'Jenis Transaksi', code: 'TRX_REKON', label: 'Penyesuaian Rekonsiliasi', active: true },

  // Kategori OPEX
  { group: 'Kategori OPEX', code: 'OPEX_BAGLOG', label: 'Baglog', value: 'Bobot Baglog', active: true },
  { group: 'Kategori OPEX', code: 'OPEX_PEKERJA', label: 'Pekerja', value: 'Merata', active: true },
  { group: 'Kategori OPEX', code: 'OPEX_OPERASIONAL', label: 'Operasional', value: 'Merata', active: true },
  { group: 'Kategori OPEX', code: 'OPEX_PERAWATAN', label: 'Perawatan', value: 'Merata', active: true },
  { group: 'Kategori OPEX', code: 'OPEX_UPAH', label: 'Upah Pekerja', value: 'Merata', active: true },

  // Kategori CAPEX
  { group: 'Kategori CAPEX', code: 'CAPEX_PERALATAN', label: 'Peralatan', value: 'CAPEX Umum', numericValue: 36, active: true },
  { group: 'Kategori CAPEX', code: 'CAPEX_RENOVASI', label: 'Renovasi', value: 'CAPEX Umum', numericValue: 60, active: true },
  { group: 'Kategori CAPEX', code: 'CAPEX_RAK', label: 'Rak', value: 'CAPEX Rak', numericValue: 48, active: true },
  { group: 'Kategori CAPEX', code: 'CAPEX_PEKERJA', label: 'Pekerja', value: 'CAPEX Umum', numericValue: 24, active: true },
  { group: 'Kategori CAPEX', code: 'CAPEX_TANAH', label: 'Tanah', value: 'CAPEX Umum', numericValue: 60, active: true },

  // Jenis Penjualan & Pembeli
  { group: 'Jenis Penjualan', code: 'SALE_REGULER', label: 'Reguler', active: true },
  { group: 'Jenis Penjualan', code: 'SALE_TITIP', label: 'Titip Jual', active: true },
  { group: 'Jenis Penjualan', code: 'SALE_GRATIS', label: 'Gratis', active: true },

  { group: 'Jenis Pembeli', code: 'BUYER_PASAR', label: 'Pasar / Pengepul', active: true },
  { group: 'Jenis Pembeli', code: 'BUYER_RETAIL', label: 'Retail / Konsumen', active: true },
  { group: 'Jenis Pembeli', code: 'BUYER_RESELLER', label: 'Reseller / Kemitraan', active: true },
  { group: 'Jenis Pembeli', code: 'BUYER_KULINER', label: 'Resto / Kuliner', active: true },

  // Metode & Status Pembayaran
  { group: 'Metode Pembayaran', code: 'PAY_TUNAI', label: 'Tunai', active: true },
  { group: 'Metode Pembayaran', code: 'PAY_TRANSFER', label: 'Transfer Bank', active: true },
  { group: 'Metode Pembayaran', code: 'PAY_QRIS', label: 'QRIS', active: true },

  { group: 'Status Pembayaran', code: 'STAT_LUNAS', label: 'Lunas', active: true },
  { group: 'Status Pembayaran', code: 'STAT_PIUTANG', label: 'Piutang', active: true },
  { group: 'Status Pembayaran', code: 'STAT_SEBAGIAN', label: 'Sebagian', active: true },
  { group: 'Status Pembayaran', code: 'STAT_UTANG', label: 'Utang', active: true },
  { group: 'Status Pembayaran', code: 'STAT_GRATIS', label: 'Gratis', active: true },

  // Pemilik Produk / Pihak
  { group: 'Pemilik Produk', code: 'OWNER_TIRAMO', label: 'Tiramo Farm', active: true },
  { group: 'Pemilik Produk', code: 'OWNER_MITRA', label: 'Mitra Titip Jual', active: true },

  // Produk & Harga Standar
  { group: 'Produk', code: 'PRD_TIRAM_PUTIH', label: 'Jamur Tiram Putih Segar', value: 'KG', numericValue: 16000, active: true },
  { group: 'Produk', code: 'PRD_TIRAM_SUPER', label: 'Jamur Tiram Grade A', value: 'KG', numericValue: 18000, active: true },
  { group: 'Produk', code: 'PRD_BAGLOG_SIAP', label: 'Baglog Jamur Siap Tanam', value: 'Pcs', numericValue: 3000, active: true },

  // Siklus Produksi
  { group: 'Siklus Produksi', code: 'SIKLUS_1', label: 'Siklus 1', value: '3', numericValue: 3, active: true },
  { group: 'Siklus Produksi', code: 'SIKLUS_2', label: 'Siklus 2', value: '3', numericValue: 3, active: true },

  // Parameter Operasional (Suhu, RH, Tarif Upah, Ambang Kualitas Baglog)
  { group: 'Parameter Operasional', code: 'OP_TEMP_MIN', label: 'Suhu Aman Minimum (°C)', value: '°C', numericValue: 22, extra: { settingKey: 'tempMin' }, active: true },
  { group: 'Parameter Operasional', code: 'OP_TEMP_MAX', label: 'Suhu Aman Maksimum (°C)', value: '°C', numericValue: 29, extra: { settingKey: 'tempMax' }, active: true },
  { group: 'Parameter Operasional', code: 'OP_RH_MIN', label: 'Kelembapan Aman Minimum (%)', value: '%', numericValue: 75, extra: { settingKey: 'rhMin' }, active: true },
  { group: 'Parameter Operasional', code: 'OP_RH_MAX', label: 'Kelembapan Aman Maksimum (%)', value: '%', numericValue: 92, extra: { settingKey: 'rhMax' }, active: true },
  { group: 'Parameter Operasional', code: 'OP_WAGE_KG', label: 'Tarif Upah Panen Default (Rp / KG)', value: 'Rp/KG', numericValue: 1500, extra: { settingKey: 'harvestWageRatePerKg' }, active: true },
  { group: 'Parameter Operasional', code: 'OP_BAGLOG_EXC', label: 'Ambang Baglog Sangat Baik (KG/Baglog)', value: 'KG/Baglog', numericValue: 0.45, extra: { settingKey: 'baglogExcellentMin' }, active: true },
  { group: 'Parameter Operasional', code: 'OP_BAGLOG_GOOD', label: 'Ambang Baglog Baik (KG/Baglog)', value: 'KG/Baglog', numericValue: 0.3, extra: { settingKey: 'baglogGoodMin' }, active: true },
  { group: 'Parameter Operasional', code: 'OP_BAGLOG_FAIR', label: 'Ambang Baglog Cukup (KG/Baglog)', value: 'KG/Baglog', numericValue: 0.18, extra: { settingKey: 'baglogFairMin' }, active: true },
];
