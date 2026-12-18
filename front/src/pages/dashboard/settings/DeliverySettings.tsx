import { useState, useEffect, useRef, useCallback } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Truck,
  X,
  Save,
  Phone,
  RefreshCw,
  Globe,
  ExternalLink,
  Unplug,
  Info,
  Trash2,
  Bot,
  Store,
  MapPin,
  type LucideIcon,
} from "lucide-react";
import { cn } from "../../../lib/cn.js";
import { toast } from "sonner";
import { Button } from "../../../components/ui/Button.js";
import { Badge } from "../../../components/ui/Badge.js";
import { Card } from "../../../components/ui/Card.js";
import { api } from "../../../lib/api.js";
import { Input } from "../../../components/ui/Input.js";
import { useAuth } from "../../../lib/auth.js";
import { useNotifications } from "../../../lib/notifications.js";
import { useTranslation } from 'react-i18next';
import { DELIVERY_PROVIDERS, getProviderMeta, DeliveryProviderKey } from '@ecomassistant/shared';
import { SettingsSection } from './components/SettingsSection.js';

export function DeliverySettings() {
  const { t } = useTranslation('settings');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [connectedProvider, setConnectedProvider] = useState<DeliveryProviderKey | null>(null);
  const [showConnectFor, setShowConnectFor] = useState<DeliveryProviderKey | null>(null);
  const [showDisconnectFor, setShowDisconnectFor] = useState<DeliveryProviderKey | null>(null);
  const [apiId, setApiId] = useState('');
  const [apiToken, setApiToken] = useState('');

  const PROVIDERS = DELIVERY_PROVIDERS;

  useEffect(() => {
    api.get<{ connected: boolean; provider: string | null }>('/delivery/status')
      .then((res) => setConnectedProvider(res.connected ? (res.provider as DeliveryProviderKey) : null))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const handleConnect = async () => {
    if (!showConnectFor) return;
    const meta = getProviderMeta(showConnectFor);
    if (!meta) return;
    if (meta.credentialField !== 'apiToken' && !apiId) return;
    if (!apiToken) return;
    setSaving(true);
    try {
      await api.post('/delivery/connect', { provider: showConnectFor, apiId, apiToken });
      setConnectedProvider(showConnectFor);
      setShowConnectFor(null);
      setApiId('');
      setApiToken('');
      toast.success(t('delivery.saved'));
    } catch (err: any) {
      toast.error(err?.message || t('delivery.saveError'));
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    setSaving(true);
    try {
      await api.post('/delivery/disconnect', {});
      setConnectedProvider(null);
      setShowDisconnectFor(null);
      setApiId('');
      setApiToken('');
    } catch {} finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <SettingsSection>
        <div>
          <h1 className="text-2xl font-bold text-on">{t('tabs.delivery')}</h1>
          <p className="mt-1 text-sm text-on-muted">{t('delivery.description')}</p>
        </div>
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-on-faint" />
        </div>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection>
      <div>
        <h1 className="text-2xl font-bold text-on">{t('tabs.delivery')}</h1>
        <p className="mt-1 text-sm text-on-muted">{t('delivery.description')}</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
        {PROVIDERS.map((p) => {
          const isConnected = p.available && connectedProvider === p.key;
          const isAvailable = p.available;

          return (
            <Card key={p.key} className="relative p-6 flex flex-col items-center gap-4 hover:shadow-md transition-shadow">
              <div className={`absolute top-3 right-3 px-2 py-0.5 rounded-full text-xs font-medium ${
                isConnected
                  ? 'bg-green-100 text-green-700'
                  : 'bg-gray-100 text-gray-500'
              }`}>
                {isConnected ? t('delivery.connected') : isAvailable ? t('delivery.disconnected') : t('delivery.comingSoon')}
              </div>

              {p.logo ? (
                <img src={p.logo} alt={p.name} className="h-16 w-48 object-contain mt-6" />
              ) : (
                <div className="h-16 w-16 mt-6 rounded-xl bg-surface-secondary flex items-center justify-center">
                  <Truck className="h-8 w-8 text-on-faint" />
                </div>
              )}

              <h3 className="text-lg font-semibold text-on text-center">{p.name}</h3>

              {isConnected ? (
                <Button variant="secondary" onClick={() => setShowDisconnectFor(p.key)}>
                  {t('delivery.disconnect')}
                </Button>
              ) : isAvailable ? (
                <Button onClick={() => { setShowConnectFor(p.key); setApiId(''); setApiToken(''); }}>
                  {t('delivery.connect')}
                </Button>
              ) : (
                <Button variant="secondary" disabled>
                  {t('delivery.comingSoon')}
                </Button>
              )}
            </Card>
          );
        })}
      </div>

      {showConnectFor && getProviderMeta(showConnectFor) && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center">
          <div className="fixed inset-0 bg-black/50" onClick={() => setShowConnectFor(null)} />
          <div className="relative z-10 w-full max-w-sm rounded-xl bg-surface p-6 shadow-xl border border-on">
            <button onClick={() => setShowConnectFor(null)} className="absolute top-4 right-4 text-on-faint hover:text-on">
              <X className="h-5 w-5" />
            </button>
            <h2 className="text-lg font-semibold text-on">{t('delivery.modalTitle', { provider: getProviderMeta(showConnectFor)!.name })}</h2>
            <div className="mt-4 space-y-3">
              {getProviderMeta(showConnectFor)!.credentialField !== 'apiToken' && (
                <Input
                  label={t('delivery.apiId')}
                  placeholder={t('delivery.apiIdPlaceholder')}
                  value={apiId}
                  onChange={(e) => setApiId(e.target.value)}
                />
              )}
              <Input
                label={t('delivery.apiToken')}
                type="password"
                autoComplete="new-password"
                placeholder={t('delivery.apiTokenPlaceholder')}
                value={apiToken}
                onChange={(e) => setApiToken(e.target.value)}
              />
            </div>
            <div className="mt-6 flex justify-end gap-3">
              <Button variant="secondary" onClick={() => setShowConnectFor(null)} disabled={saving}>
                {t('delivery.cancel')}
              </Button>
              <Button onClick={handleConnect} loading={saving} disabled={!apiToken}>
                {t('delivery.connect')}
              </Button>
            </div>
          </div>
        </div>
      )}

      {showDisconnectFor && getProviderMeta(showDisconnectFor) && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center">
          <div className="fixed inset-0 bg-black/50" onClick={() => setShowDisconnectFor(null)} />
          <div className="relative z-10 w-full max-w-sm rounded-xl bg-surface p-6 shadow-xl border border-on">
            <div className="flex items-center gap-3">
              <AlertTriangle className="h-6 w-6 text-amber-500 shrink-0" />
              <h2 className="text-lg font-semibold text-on">{t('delivery.disconnectTitle', { provider: getProviderMeta(showDisconnectFor)!.name })}</h2>
            </div>
            <p className="mt-2 text-sm text-on-muted">{t('delivery.disconnectDesc', { provider: getProviderMeta(showDisconnectFor)!.name })}</p>
            <div className="mt-6 flex justify-end gap-3">
              <Button variant="secondary" onClick={() => setShowDisconnectFor(null)} disabled={saving}>
                {t('delivery.cancel')}
              </Button>
              <Button variant="danger" onClick={handleDisconnect} loading={saving}>
                {t('delivery.confirm')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </SettingsSection>
  );
}
