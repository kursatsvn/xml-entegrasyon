'use client';

import React, { useState } from 'react';
import {
  MarketplaceAccount,
  OperationLog,
  Tenant,
  UserProfile
} from '@/types/sopyo';
import {
  Plug,
  Settings,
  Activity,
  ShieldCheck,
  CheckCircle2,
  Loader2,
  Save,
  Users,
  Building2,
  ArrowRightLeft,
  UserPlus,
  Power,
  Edit3,
  X
} from 'lucide-react';
import GeneralSettingsPanel from '@/components/views/GeneralSettingsPanel';
import { apiPost } from '@/lib/api-client';
import { formatTrDateTime } from '@/lib/date-format';
import { useOperation } from '@/components/ui/OperationFeedbackContext';
import { useIsFormDirty, useUnsavedChanges } from '@/hooks/useUnsavedChanges';

interface SettingsAndAdminViewProps {
  initialTab?: 'integrations' | 'settings' | 'operations' | 'admin';
  marketplaceAccounts: MarketplaceAccount[];
  tenant: Tenant;
  operationLogs: OperationLog[];
  isSuperAdmin: boolean;
  allTenants: Tenant[];
  allUsers: Omit<UserProfile, 'password'>[];
  onRefresh: () => Promise<void>;
  notify: (msg: string, type?: 'success' | 'error') => void;
}

export default function SettingsAndAdminView({
  initialTab = 'integrations',
  marketplaceAccounts,
  tenant,
  operationLogs,
  isSuperAdmin,
  allTenants,
  allUsers,
  onRefresh,
  notify
}: SettingsAndAdminViewProps) {
  const { runOperation, confirmDialog, guardNavigation, clearAllDirtySources } = useOperation();
  const [tab, setTab] = useState<'integrations' | 'settings' | 'operations' | 'admin'>(initialTab);
  const [loading, setLoading] = useState(false);

  // Süper Admin: Yeni Müşteri & Mağaza Oluşturma / Düzenleme State'leri
  const [showCreateTenantForm, setShowCreateTenantForm] = useState(false);
  const [newStoreName, setNewStoreName] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newPlan, setNewPlan] = useState<Tenant['plan']>('professional');
  const [newMaxXml, setNewMaxXml] = useState<number>(5);
  const [newMaxProducts, setNewMaxProducts] = useState<number>(25000);
  const [newLicenseDate, setNewLicenseDate] = useState<string>('2027-12-31');
  const [editingTenantId, setEditingTenantId] = useState<string | null>(null);
  const [editPlan, setEditPlan] = useState<Tenant['plan']>('professional');
  const [editMaxXml, setEditMaxXml] = useState<number>(5);
  const [editMaxProducts, setEditMaxProducts] = useState<number>(25000);
  const [editLicenseDate, setEditLicenseDate] = useState<string>('2027-12-31');

  const tyExisting = marketplaceAccounts.find((m) => m.marketplace === 'trendyol') || {
    id: 'mkt-ty',
    tenantId: tenant.id,
    marketplace: 'trendyol' as const,
    storeName: tenant.name,
    supplierOrMerchantId: '',
    apiKey: '',
    apiSecret: '',
    isActive: true,
    autoConfirmOrders: true,
    shipmentProviderId: '7',
    shipmentProviderName: 'Aras Kargo Marketplace',
    shipmentAddressId: '',
    shipmentAddressText: '',
    returningAddressId: '',
    returningAddressText: '',
    dispatchTimeHours: 24,
    hbOrderPullStatus: 'packageable' as const,
    stockCodeType: 'modelCode' as const,
    descriptionPrefixHtml: '',
    descriptionSuffixHtml: '',
    connectionStatus: 'disconnected' as const
  };

  const hbExisting = marketplaceAccounts.find((m) => m.marketplace === 'hepsiburada') || {
    id: 'mkt-hb',
    tenantId: tenant.id,
    marketplace: 'hepsiburada' as const,
    storeName: tenant.name,
    supplierOrMerchantId: '',
    apiKey: '',
    apiSecret: '',
    isActive: true,
    autoConfirmOrders: true,
    shipmentProviderId: 'aras',
    shipmentProviderName: 'Aras Kargo',
    shipmentAddressId: '',
    shipmentAddressText: '',
    returningAddressId: '',
    returningAddressText: '',
    dispatchTimeHours: 24,
    hbOrderPullStatus: 'packageable' as const,
    stockCodeType: 'supplierStockCode' as const,
    descriptionPrefixHtml: '',
    descriptionSuffixHtml: '',
    connectionStatus: 'disconnected' as const
  };

  const [tyForm, setTyForm] = useState<MarketplaceAccount>(tyExisting);
  const [hbForm, setHbForm] = useState<MarketplaceAccount>(hbExisting);
  const [tenantForm, setTenantForm] = useState<Tenant>(tenant);

  React.useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  React.useEffect(() => {
    setTenantForm(tenant);
  }, [tenant]);

  React.useEffect(() => {
    const nextTy = marketplaceAccounts.find((m) => m.marketplace === 'trendyol') || {
      id: 'mkt-ty',
      tenantId: tenant.id,
      marketplace: 'trendyol' as const,
      storeName: tenant.name,
      supplierOrMerchantId: '',
      apiKey: '',
      apiSecret: '',
      isActive: true,
      autoConfirmOrders: true,
      shipmentProviderId: '7',
      shipmentProviderName: 'Aras Kargo Marketplace',
      shipmentAddressId: '',
      shipmentAddressText: '',
      returningAddressId: '',
      returningAddressText: '',
      dispatchTimeHours: 24,
      hbOrderPullStatus: 'packageable' as const,
      stockCodeType: 'modelCode' as const,
      descriptionPrefixHtml: '',
      descriptionSuffixHtml: '',
      connectionStatus: 'disconnected' as const
    };
    const nextHb = marketplaceAccounts.find((m) => m.marketplace === 'hepsiburada') || {
      id: 'mkt-hb',
      tenantId: tenant.id,
      marketplace: 'hepsiburada' as const,
      storeName: tenant.name,
      supplierOrMerchantId: '',
      apiKey: '',
      apiSecret: '',
      isActive: true,
      autoConfirmOrders: true,
      shipmentProviderId: 'aras',
      shipmentProviderName: 'Aras Kargo',
      shipmentAddressId: '',
      shipmentAddressText: '',
      returningAddressId: '',
      returningAddressText: '',
      dispatchTimeHours: 24,
      hbOrderPullStatus: 'packageable' as const,
      stockCodeType: 'supplierStockCode' as const,
      descriptionPrefixHtml: '',
      descriptionSuffixHtml: '',
      connectionStatus: 'disconnected' as const
    };
    setTyForm(nextTy);
    setHbForm(nextHb);
  }, [tenant.id, tenant.name, marketplaceAccounts]);

  const isTyDirty = useIsFormDirty(tyForm, tyExisting, tab === 'integrations');
  const isHbDirty = useIsFormDirty(hbForm, hbExisting, tab === 'integrations');
  const isTenantDirty = useIsFormDirty(tenantForm, tenant, tab === 'settings');
  useUnsavedChanges('settings-and-integrations', isTyDirty || isHbDirty || isTenantDirty);

  const handleSaveMarketplace = async (account: MarketplaceAccount) => {
    if (loading) return;
    const channelLabel = account.marketplace === 'trendyol' ? 'Trendyol' : 'Hepsiburada';
    await runOperation(
      {
        title: `${channelLabel} API Ayarları Kaydediliyor ve Test Ediliyor`,
        description: `Canlı ${channelLabel} API sunucusuna kimlik doğrulama ve bağlantı testi yapılıyor...`,
        mode: 'blocking'
      },
      async ({ setStage }) => {
        setLoading(true);
        try {
          const res = await apiPost('/api/state', {
            action: 'save_marketplace_account',
            account
          });
          if (res.ok) {
            setStage('Güncel mağaza bağlantı durumu yükleniyor...');
            clearAllDirtySources();
            await onRefresh();
          }
          notify(res.message, res.ok ? 'success' : 'error');
        } finally {
          setLoading(false);
        }
      }
    );
  };

  const handleSaveTenantSettings = async () => {
    if (loading) return;
    await runOperation(
      {
        title: 'Genel Mağaza Ayarları Kaydediliyor',
        description:
          'Firma bilgileri, fatura maskeleme, kargo etiketi ve ürün listesi ayarlarınız kaydediliyor...',
        mode: 'blocking'
      },
      async ({ setStage }) => {
        setLoading(true);
        try {
          const res = await apiPost('/api/state', {
            action: 'update_tenant_settings',
            settings: tenantForm
          });
          if (res.ok) {
            setStage('Güncel mağaza ayarları panele yükleniyor...');
            clearAllDirtySources();
            await onRefresh();
            notify(res.message, 'success');
          } else {
            notify(res.message || 'Genel ayarlar kaydedilemedi.', 'error');
          }
        } finally {
          setLoading(false);
        }
      }
    );
  };

  const handleCreateTenant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    await runOperation(
      {
        title: 'Yeni Müşteri & Mağaza Oluşturuluyor',
        description: `"${newStoreName}" mağazası ve yönetici oturumu güvenli şekilde tanımlanıyor...`,
        mode: 'blocking'
      },
      async () => {
        setLoading(true);
        try {
          const res = await apiPost('/api/state', {
            action: 'admin_create_tenant',
            storeName: newStoreName.trim(),
            fullName: newFullName.trim(),
            email: newEmail.trim().toLowerCase(),
            phone: newPhone.trim(),
            password: newPassword,
            plan: newPlan,
            maxXmlSources: newMaxXml,
            maxProducts: newMaxProducts,
            licenseExpiresAt: `${newLicenseDate}T23:59:59Z`
          });
          if (res.ok) {
            notify(res.message || 'Yeni mağaza oluşturuldu.', 'success');
            setShowCreateTenantForm(false);
            setNewStoreName('');
            setNewFullName('');
            setNewEmail('');
            setNewPhone('');
            setNewPassword('');
            await onRefresh();
          } else {
            notify(res.message || 'Mağaza oluşturulamadı.', 'error');
          }
        } finally {
          setLoading(false);
        }
      }
    );
  };

  const handleToggleTenantActive = async (target: Tenant) => {
    if (loading || target.id === tenant.id) return;
    const nextActive = !target.isActive;
    const ok = await confirmDialog({
      title: nextActive ? 'Mağazayı Aktifleştir' : 'Mağazayı Askıya Al',
      message: nextActive
        ? `"${target.name}" mağazasını yeniden aktif hale getirmek istiyor musunuz?`
        : `"${target.name}" mağazasını askıya almak istiyor musunuz? Askıya alınan mağazanın kullanıcıları giriş yapamaz ve otomatik 3 saatlik XML senkronizasyonu durur.`,
      confirmText: nextActive ? 'Aktifleştir' : 'Askıya Al',
      variant: nextActive ? 'primary' : 'danger'
    });
    if (!ok) return;

    await runOperation(
      {
        title: 'Mağaza Durumu Güncelleniyor',
        description: `"${target.name}" için erişim ve cron durumu güncelleniyor...`,
        mode: 'blocking'
      },
      async () => {
        setLoading(true);
        try {
          const res = await apiPost('/api/state', {
            action: 'admin_update_tenant',
            targetTenantId: target.id,
            updates: { isActive: nextActive }
          });
          if (res.ok) {
            notify(
              nextActive
                ? `"${target.name}" aktifleştirildi.`
                : `"${target.name}" askıya alındı.`,
              'success'
            );
            await onRefresh();
          } else {
            notify(res.message || 'Güncelleme başarısız.', 'error');
          }
        } finally {
          setLoading(false);
        }
      }
    );
  };

  const handleStartEditTenant = (target: Tenant) => {
    setEditingTenantId(target.id);
    setEditPlan(target.plan);
    setEditMaxXml(target.maxXmlSources);
    setEditMaxProducts(target.maxProducts);
    setEditLicenseDate((target.licenseExpiresAt || '2027-12-31').slice(0, 10));
  };

  const handleSaveTenantLimits = async (targetId: string) => {
    if (loading) return;
    await runOperation(
      {
        title: 'Mağaza Limitleri Güncelleniyor',
        description: 'Paket, ürün/XML limitleri ve lisans bitiş tarihi kaydediliyor...',
        mode: 'blocking'
      },
      async () => {
        setLoading(true);
        try {
          const res = await apiPost('/api/state', {
            action: 'admin_update_tenant',
            targetTenantId: targetId,
            updates: {
              plan: editPlan,
              maxXmlSources: editMaxXml,
              maxProducts: editMaxProducts,
              licenseExpiresAt: `${editLicenseDate}T23:59:59Z`
            }
          });
          if (res.ok) {
            notify(res.message || 'Mağaza limitleri güncellendi.', 'success');
            setEditingTenantId(null);
            await onRefresh();
          } else {
            notify(res.message || 'Güncelleme başarısız.', 'error');
          }
        } finally {
          setLoading(false);
        }
      }
    );
  };

  const handleSwitchTenant = async (targetTenantId: string) => {
    if (loading) return;
    guardNavigation(() => {
      void runOperation(
        {
          title: 'Aktif Mağaza Değiştiriliyor',
          description: 'Seçilen mağaza oturumu ve katalog verileri yükleniyor...',
          mode: 'blocking'
        },
        async ({ setStage }) => {
          setLoading(true);
          try {
            const res = await apiPost('/api/auth', {
              action: 'switch_tenant',
              targetTenantId
            });
            if (res.ok) {
              setStage('Yeni mağaza verileri yükleniyor...');
              await onRefresh();
              notify(res.message || 'Aktif mağaza değiştirildi.', 'success');
            } else {
              notify(res.message || 'Mağaza değiştirilemedi.', 'error');
            }
          } finally {
            setLoading(false);
          }
        }
      );
    });
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Üst Sekmeler */}
      <div className="bg-white rounded-xl border border-slate-200 p-2.5 sm:p-4 shadow-sm">
        <div className="flex overflow-x-auto no-scrollbar items-center gap-2 pb-0.5">
          <button
            onClick={() => guardNavigation(() => setTab('integrations'))}
            className={`shrink-0 whitespace-nowrap min-h-[40px] px-3.5 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
              tab === 'integrations'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Plug className="w-4 h-4 shrink-0" />
            Pazaryeri API Entegrasyonları
          </button>
          <button
            onClick={() => guardNavigation(() => setTab('settings'))}
            className={`shrink-0 whitespace-nowrap min-h-[40px] px-3.5 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
              tab === 'settings'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Settings className="w-4 h-4 shrink-0" />
            Genel Ayarlar &amp; Gizli Paketleme
          </button>
          <button
            onClick={() => guardNavigation(() => setTab('operations'))}
            className={`shrink-0 whitespace-nowrap min-h-[40px] px-3.5 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
              tab === 'operations'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <Activity className="w-4 h-4 shrink-0" />
            İşlem Merkezi ({operationLogs.length})
          </button>
          {isSuperAdmin && (
            <button
              onClick={() => guardNavigation(() => setTab('admin'))}
              className={`shrink-0 whitespace-nowrap min-h-[40px] px-3.5 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-semibold flex items-center gap-2 transition cursor-pointer ${
                tab === 'admin'
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'bg-purple-50 text-purple-800 hover:bg-purple-100 border border-purple-200'
              }`}
            >
              <ShieldCheck className="w-4 h-4 shrink-0" />
              Süper Admin
            </button>
          )}
        </div>
      </div>

      {/* 1. PAZARYERİ API ENTEGRASYONLARI */}
      {tab === 'integrations' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
          {/* TRENDYOL KARTI */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 sm:p-5 bg-gradient-to-r from-orange-500 to-orange-600 text-white flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-extrabold">Trendyol Mağaza API Ayarları</h3>
                <p className="text-xs text-orange-100 mt-0.5">
                  Ürün gönderimi, fiyat/stok eşitleme ve otomatik sipariş çekme
                </p>
              </div>
              <span className="shrink-0 px-2.5 sm:px-3 py-1 rounded-full bg-white/20 text-white text-xs font-bold flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />{' '}
                {tyForm.connectionStatus === 'connected'
                  ? 'Bağlı'
                  : tyForm.connectionStatus === 'error'
                  ? 'Hatalı'
                  : 'Bağlı Değil'}
              </span>
            </div>

            <div className="p-4 sm:p-6 space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Mağaza Adı</label>
                  <input
                    type="text"
                    value={tyForm.storeName}
                    onChange={(e) => setTyForm({ ...tyForm, storeName: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Satıcı ID (Supplier ID)
                  </label>
                  <input
                    type="text"
                    value={tyForm.supplierOrMerchantId}
                    onChange={(e) =>
                      setTyForm({ ...tyForm, supplierOrMerchantId: e.target.value })
                    }
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">API Key</label>
                  <input
                    type="text"
                    value={tyForm.apiKey}
                    onChange={(e) => setTyForm({ ...tyForm, apiKey: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">API Secret</label>
                  <input
                    type="password"
                    value={tyForm.apiSecret}
                    onChange={(e) => setTyForm({ ...tyForm, apiSecret: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Kargo Firması
                  </label>
                  <input
                    type="text"
                    value={tyForm.shipmentProviderName}
                    onChange={(e) =>
                      setTyForm({ ...tyForm, shipmentProviderName: e.target.value })
                    }
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Sevkiyat Adres ID
                  </label>
                  <input
                    type="text"
                    value={tyForm.shipmentAddressId}
                    onChange={(e) => setTyForm({ ...tyForm, shipmentAddressId: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    İade Adres ID
                  </label>
                  <input
                    type="text"
                    value={tyForm.returningAddressId}
                    onChange={(e) => setTyForm({ ...tyForm, returningAddressId: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  onClick={() => handleSaveMarketplace(tyForm)}
                  disabled={loading}
                  className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-lg bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                >
                  {loading ? (
                    <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4 shrink-0" />
                  )}
                  {loading ? 'Test Ediliyor...' : 'Trendyol Ayarlarını Kaydet & Test Et'}
                </button>
              </div>
            </div>
          </div>

          {/* HEPSİBURADA KARTI */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 sm:p-5 bg-gradient-to-r from-amber-600 to-amber-700 text-white flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-extrabold">Hepsiburada Mağaza API Ayarları</h3>
                <p className="text-xs text-amber-100 mt-0.5">
                  Merchant ID, Servis Anahtarı ve Katalog/Sipariş entegrasyonu
                </p>
              </div>
              <span className="shrink-0 px-2.5 sm:px-3 py-1 rounded-full bg-white/20 text-white text-xs font-bold flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />{' '}
                {hbForm.connectionStatus === 'connected'
                  ? 'Bağlı'
                  : hbForm.connectionStatus === 'error'
                  ? 'Hatalı'
                  : 'Bağlı Değil'}
              </span>
            </div>

            <div className="p-4 sm:p-6 space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Mağaza Adı</label>
                  <input
                    type="text"
                    value={hbForm.storeName}
                    onChange={(e) => setHbForm({ ...hbForm, storeName: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Merchant ID (Mağaza Kodu)
                  </label>
                  <input
                    type="text"
                    value={hbForm.supplierOrMerchantId}
                    onChange={(e) =>
                      setHbForm({ ...hbForm, supplierOrMerchantId: e.target.value })
                    }
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Entegratör Kullanıcı Adı (User-Agent)
                  </label>
                  <input
                    type="text"
                    value={hbForm.apiKey}
                    onChange={(e) => setHbForm({ ...hbForm, apiKey: e.target.value })}
                    placeholder="Örn: kodanka_dev"
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono text-xs bg-white text-slate-900"
                  />
                  <span className="text-[11px] text-slate-500 mt-0.5 block">
                    Hepsiburada panelindeki `_dev` uzantılı entegratör adı (`User-Agent`).
                  </span>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Servis Anahtarı (Service Key)
                  </label>
                  <input
                    type="password"
                    value={hbForm.apiSecret}
                    onChange={(e) => setHbForm({ ...hbForm, apiSecret: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 font-mono text-xs bg-white text-slate-900"
                  />
                  <span className="text-[11px] text-slate-500 mt-0.5 block">
                    Basic Auth otomatik `Merchant ID : Servis Anahtarı` ile gönderilir.
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    API Ortamı
                  </label>
                  <select
                    value={hbForm.environment || 'production'}
                    onChange={(e) =>
                      setHbForm({ ...hbForm, environment: e.target.value as 'production' | 'sit' })
                    }
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-xs font-semibold"
                  >
                    <option value="production">Canlı Mağaza (Production)</option>
                    <option value="sit">Test Ortamı (SIT)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Varsayılan Sevk Süresi (Saat)
                  </label>
                  <input
                    type="number"
                    value={hbForm.dispatchTimeHours}
                    onChange={(e) =>
                      setHbForm({ ...hbForm, dispatchTimeHours: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Sipariş Çekme Durumu
                  </label>
                  <select
                    value={hbForm.hbOrderPullStatus}
                    onChange={(e) =>
                      setHbForm({ ...hbForm, hbOrderPullStatus: e.target.value as any })
                    }
                    className="w-full px-3 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-xs font-semibold"
                  >
                    <option value="packageable">Paketlenebilir Siparişler</option>
                    <option value="ready_to_ship">Gönderime Hazır Siparişler</option>
                  </select>
                </div>
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  onClick={() => handleSaveMarketplace(hbForm)}
                  disabled={loading}
                  className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                >
                  {loading ? (
                    <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4 shrink-0" />
                  )}
                  {loading ? 'Test Ediliyor...' : 'Hepsiburada Ayarlarını Kaydet & Test Et'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. GENEL AYARLAR (Sopyo /settings/company/edit 9 Sekme & 65 Alan) */}
      {tab === 'settings' && (
        <GeneralSettingsPanel
          tenantForm={tenantForm}
          setTenantForm={setTenantForm}
          onSave={handleSaveTenantSettings}
          loading={loading}
          notify={notify}
        />
      )}

      {/* 3. İŞLEM MERKEZİ */}
      {tab === 'operations' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 bg-slate-50 border-b border-slate-200 font-bold text-slate-800 text-sm">
            İşlem Merkezi & Senkronizasyon Logları (`/operations`)
          </div>
          <div className="divide-y divide-slate-200">
            {operationLogs.map((op) => (
              <div
                key={op.id}
                className="p-4 hover:bg-slate-50 flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                      {op.channel}
                    </span>
                    <span className="font-bold text-slate-900 text-sm break-words">{op.summary}</span>
                  </div>
                  <div className="text-xs text-slate-600 break-words">{op.details}</div>
                </div>
                <div className="text-[11px] sm:text-xs text-slate-400 shrink-0">
                  {formatTrDateTime(op.createdAt)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. SÜPER ADMİN (ÇOKLU KULLANICI & MAĞAZA YÖNETİMİ) */}
      {tab === 'admin' && isSuperAdmin && (
        <div className="space-y-6">
          <div className="bg-purple-900 text-white rounded-2xl p-6 shadow-sm flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-lg font-extrabold flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-purple-300" />
                SaaS Çoklu Mağaza & Müşteri Yönetimi (Süper Admin)
              </h3>
              <p className="text-xs text-purple-200 mt-1">
                Açık kayıt kapalıdır. Tüm yeni müşteri mağazaları ve yönetici hesapları yalnızca bu
                panelden oluşturulur; her mağaza kendi izole veritabanı alanında çalışır.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreateTenantForm((v) => !v)}
              className="px-4 py-2.5 rounded-xl bg-white text-purple-900 hover:bg-purple-50 font-bold text-xs flex items-center gap-2 shadow cursor-pointer"
            >
              {showCreateTenantForm ? <X className="w-4 h-4" /> : <UserPlus className="w-4 h-4" />}
              {showCreateTenantForm ? 'Formu Kapat' : 'Yeni Müşteri & Mağaza Oluştur'}
            </button>
          </div>

          {showCreateTenantForm && (
            <form
              onSubmit={handleCreateTenant}
              className="bg-white rounded-2xl border-2 border-purple-200 shadow-sm p-5 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-purple-600" />
                  Yeni Müşteri Mağazası & Yönetici Hesabı
                </h4>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Mağaza / Firma Adı *
                  </label>
                  <input
                    type="text"
                    required
                    value={newStoreName}
                    onChange={(e) => setNewStoreName(e.target.value)}
                    placeholder="Örn: ModaButik A.Ş."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Yetkili Ad Soyad *
                  </label>
                  <input
                    type="text"
                    required
                    value={newFullName}
                    onChange={(e) => setNewFullName(e.target.value)}
                    placeholder="Ad Soyad"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Giriş E-Posta Adresi *
                  </label>
                  <input
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="musteri@firma.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Telefon</label>
                  <input
                    type="tel"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="05XX XXX XX XX"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Geçici Giriş Şifresi * (en az 6 karakter)
                  </label>
                  <input
                    type="text"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Güçlü bir geçici şifre girin"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Lisans Bitiş Tarihi
                  </label>
                  <input
                    type="date"
                    value={newLicenseDate}
                    onChange={(e) => setNewLicenseDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">Paket</label>
                  <select
                    value={newPlan}
                    onChange={(e) => setNewPlan(e.target.value as Tenant['plan'])}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="free">Free / Standart</option>
                    <option value="professional">Professional</option>
                    <option value="enterprise">Enterprise</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Maks. XML Kaynağı
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={newMaxXml}
                    onChange={(e) => setNewMaxXml(Number(e.target.value) || 5)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    Maks. Ürün Limiti
                  </label>
                  <input
                    type="number"
                    min={100}
                    max={500000}
                    value={newMaxProducts}
                    onChange={(e) => setNewMaxProducts(Number(e.target.value) || 25000)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateTenantForm(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  İptal
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="px-5 py-2 rounded-lg bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 cursor-pointer"
                >
                  {loading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  Müşteriyi Oluştur
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Kayıtlı Mağazalar */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 bg-slate-50 border-b border-slate-200 font-bold text-slate-900 text-sm flex items-center gap-2">
                <Building2 className="w-4 h-4 text-purple-600" />
                Kayıtlı Mağazalar ({allTenants.length})
              </div>
              <div className="divide-y divide-slate-200">
                {allTenants.map((t) => (
                  <div key={t.id} className="p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 text-sm flex flex-wrap items-center gap-2">
                          {t.name}
                          {t.id === tenant.id && (
                            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[11px] font-bold">
                              Aktif Görüntülenen
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                              t.isActive
                                ? 'bg-blue-50 text-blue-700'
                                : 'bg-red-100 text-red-700'
                            }`}
                          >
                            {t.isActive ? 'Aktif' : 'Askıda'}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          Paket: {t.plan.toUpperCase()} | Limit: {t.maxXmlSources} XML /{' '}
                          {t.maxProducts.toLocaleString('tr-TR')} Ürün | Lisans:{' '}
                          {(t.licenseExpiresAt || '').slice(0, 10)}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleStartEditTenant(t)}
                          disabled={loading}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Limit
                        </button>
                        {t.id !== tenant.id && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleToggleTenantActive(t)}
                              disabled={loading}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer ${
                                t.isActive
                                  ? 'bg-red-50 hover:bg-red-100 text-red-700 border border-red-200'
                                  : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200'
                              }`}
                            >
                              <Power className="w-3.5 h-3.5" />
                              {t.isActive ? 'Askıya Al' : 'Aktifleştir'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSwitchTenant(t.id)}
                              disabled={loading}
                              className="px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                            >
                              {loading ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <ArrowRightLeft className="w-3.5 h-3.5" />
                              )}
                              Mağazaya Geç
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {editingTenantId === t.id && (
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Paket
                          </label>
                          <select
                            value={editPlan}
                            onChange={(e) => setEditPlan(e.target.value as Tenant['plan'])}
                            className="w-full px-2 py-1.5 rounded border border-slate-300 text-xs bg-white"
                          >
                            <option value="free">Free / Standart</option>
                            <option value="professional">Professional</option>
                            <option value="enterprise">Enterprise</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Maks. XML
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={editMaxXml}
                            onChange={(e) => setEditMaxXml(Number(e.target.value) || 1)}
                            className="w-full px-2 py-1.5 rounded border border-slate-300 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Maks. Ürün
                          </label>
                          <input
                            type="number"
                            min={100}
                            max={500000}
                            value={editMaxProducts}
                            onChange={(e) => setEditMaxProducts(Number(e.target.value) || 1000)}
                            className="w-full px-2 py-1.5 rounded border border-slate-300 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Lisans Bitiş
                          </label>
                          <input
                            type="date"
                            value={editLicenseDate}
                            onChange={(e) => setEditLicenseDate(e.target.value)}
                            className="w-full px-2 py-1.5 rounded border border-slate-300 text-xs"
                          />
                        </div>
                        <div className="col-span-2 sm:col-span-4 flex justify-end gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setEditingTenantId(null)}
                            className="px-3 py-1 rounded border border-slate-300 text-xs font-semibold text-slate-600 cursor-pointer"
                          >
                            Vazgeç
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveTenantLimits(t.id)}
                            disabled={loading}
                            className="px-3 py-1 rounded bg-purple-600 text-white text-xs font-bold cursor-pointer"
                          >
                            Kaydet
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Kayıtlı Kullanıcılar */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 bg-slate-50 border-b border-slate-200 font-bold text-slate-900 text-sm flex items-center gap-2">
                <Users className="w-4 h-4 text-blue-600" />
                Kayıtlı Kullanıcılar ({allUsers.length})
              </div>
              <div className="divide-y divide-slate-200">
                {allUsers.map((u) => (
                  <div key={u.id} className="p-4 flex items-center justify-between">
                    <div>
                      <div className="font-bold text-slate-900 text-sm">{u.fullName}</div>
                      <div className="text-xs text-slate-500">
                        {u.email} {u.phone ? `• ${u.phone}` : ''}
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-bold uppercase">
                      {u.role}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
