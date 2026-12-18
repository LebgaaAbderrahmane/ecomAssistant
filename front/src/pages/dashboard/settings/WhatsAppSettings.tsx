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

export function WhatsAppSettings() {
  const { t } = useTranslation('settings');
  const { suppressDisconnectModal } = useNotifications();
  const [loading, setLoading] = useState(true);
  const [hasSession, setHasSession] = useState(false);
  const [connected, setConnected] = useState(false);
  const [phoneNumber, setPhoneNumber] = useState<string | null>(null);
  const [qrBase64, setQrBase64] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showConnectOptions, setShowConnectOptions] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [error, setError] = useState("");

  const fetchStatus = async () => {
    try {
      const data = await api.get<{ status: string; phoneNumber: string | null; hasSession: boolean }>("/whatsapp/session/status");
      setConnected(data.status === "connected");
      setPhoneNumber(data.phoneNumber);
      setHasSession(data.hasSession);
    } catch {
      setConnected(false);
      setHasSession(false);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
  }, []);

  const connectQR = async () => {
    setActionLoading(true);
    setError("");
    try {
      const res = await api.post<{ qrBase64?: string; connected?: boolean }>(
        "/whatsapp/session",
        {},
      );
      if (res.connected) {
        setConnected(true);
        setShowConnectOptions(false);
        toast.success(t('whatsapp.connected'));
        return;
      }
      setQrBase64(res.qrBase64 ?? null);

      const poll = setInterval(async () => {
        try {
          const data = await api.get<{ status: string; phoneNumber: string | null }>("/whatsapp/session/status");
          if (data.status === "connected") {
            clearInterval(poll);
            setQrBase64(null);
            setConnected(true);
            setPhoneNumber(data.phoneNumber);
            setShowConnectOptions(false);
            toast.success(t('whatsapp.connected'));
          }
        } catch { /* keep polling */ }
      }, 3000);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Erreur");
      toast.error(t('whatsapp.connectionError'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleDisconnect = async () => {
    setActionLoading(true);
    suppressDisconnectModal();
    try {
      await api.postWithoutBody("/whatsapp/session/disconnect");
      setConnected(false);
      setPhoneNumber(null);
      toast.success(t('whatsapp.sessionDeactivated'));
    } catch {
      toast.error(t('whatsapp.disconnectionError'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteSession = async () => {
    setActionLoading(true);
    setShowDeleteConfirm(false);
    suppressDisconnectModal();
    try {
      await api.delete("/whatsapp/session");
      setConnected(false);
      setHasSession(false);
      setPhoneNumber(null);
      setShowConnectOptions(true);
      toast.success(t('whatsapp.sessionDeleted'));
    } catch {
      toast.error(t('whatsapp.disconnectionError'));
    } finally {
      setActionLoading(false);
    }
  };

  const handleReconnect = async () => {
    setReconnecting(true);
    setError("");
    try {
      await api.postWithoutBody("/whatsapp/session/reconnect");

      const poll = setInterval(async () => {
        try {
          const data = await api.get<{ status: string; phoneNumber: string | null }>("/whatsapp/session/status");
          if (data.status === "connected") {
            clearInterval(poll);
            setConnected(true);
            setPhoneNumber(data.phoneNumber);
            setReconnecting(false);
            toast.success(t('whatsapp.connected'));
          }
        } catch { /* keep polling */ }
      }, 3000);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Erreur");
      toast.error(t('whatsapp.connectionError'));
      setReconnecting(false);
    }
  };

  if (loading)
    return (
      <SettingsSection>
        <div className="text-sm text-on-muted py-4">{t('loading', { ns: 'common' })}</div>
      </SettingsSection>
    );

  if (qrBase64) {
    return (
      <SettingsSection>
        <div>
          <h1 className="text-2xl font-bold text-on">{t('tabs.whatsapp')}</h1>
          <p className="mt-1 text-sm text-on-muted">{t('whatsapp.description')}</p>
        </div>
        <Card>
          <h3 className="text-sm font-semibold text-on mb-4">{t('whatsapp.scanQR')}</h3>
          <div className="flex flex-col items-center gap-4">
            <img src={`data:image/png;base64,${qrBase64}`} alt="QR" className="h-64 w-64" />
            <div className="flex items-center gap-2 text-sm text-on-muted">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t('whatsapp.waitingScan')}
            </div>
            <Button variant="ghost" size="sm" onClick={() => { setQrBase64(null); setActionLoading(false); }}>
              {t('cancel', { ns: 'common' })}
            </Button>
          </div>
        </Card>
      </SettingsSection>
    );
  }

  return (
    <SettingsSection>
      <div>
        <h1 className="text-2xl font-bold text-on">{t('tabs.whatsapp')}</h1>
        <p className="mt-1 text-sm text-on-muted">{t('whatsapp.description')}</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left column */}
        <div className="space-y-6">
          {/* Session Status */}
          <Card>
            <h3 className="text-sm font-semibold text-on mb-4">{t('whatsapp.sessionStatus')}</h3>
            <div className="flex items-center justify-between mb-4">
              <div>
                <p className="text-sm font-medium text-on">
                  {phoneNumber || t('whatsapp.noNumber')}
                </p>
                {phoneNumber && (
                  <p className="text-[13px] text-on-muted">{t('whatsapp.businessApp')}</p>
                )}
              </div>
              <Badge variant={connected ? "success" : "danger"}>
                {connected ? t('whatsapp.connected') : t('whatsapp.disconnected')}
              </Badge>
            </div>

            {connected && (
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" className="gap-2" onClick={handleDisconnect} loading={actionLoading}>
                  <Unplug className="h-4 w-4" />
                  {t('whatsapp.disconnectBtn')}
                </Button>
                <Button variant="secondary" className="gap-2 text-red-600 hover:text-red-700" onClick={() => setShowDeleteConfirm(true)} disabled={actionLoading}>
                  <Trash2 className="h-4 w-4" />
                  {t('whatsapp.deleteSession')}
                </Button>
              </div>
            )}

            {!connected && hasSession && (
              <Button variant="primary" className="gap-2" onClick={handleReconnect} loading={reconnecting}>
                <RefreshCw className="h-4 w-4" />
                {reconnecting ? t('whatsapp.reconnecting') : t('whatsapp.reconnect')}
              </Button>
            )}

            {!connected && !hasSession && !showConnectOptions && (
              <Button variant="primary" className="gap-2" onClick={() => setShowConnectOptions(true)}>
                <Phone className="h-4 w-4" />
                {t('whatsapp.connectWhatsApp')}
              </Button>
            )}

            {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
          </Card>

          {/* Connection Method (QR only) */}
          {showConnectOptions && !connected && (
            <Card>
              <h3 className="text-sm font-semibold text-on mb-4">{t('whatsapp.connectionMethod')}</h3>
              <div className="flex flex-col items-center gap-4">
                <Button variant="primary" className="gap-2" onClick={connectQR} loading={actionLoading}>
                  {t('whatsapp.generateQR')}
                </Button>
                <p className="text-xs text-on-muted text-center">{t('whatsapp.qrHint')}</p>
              </div>
            </Card>
          )}
        </div>

        {/* Right column */}
        <div className="space-y-6">
          <Card>
            <h3 className="text-sm font-semibold text-on mb-4">{t('whatsapp.sessionDetails')}</h3>
            <div className="space-y-3">
              <div>
                <p className="text-[13px] text-on-muted">{t('whatsapp.phoneNumber')}</p>
                <p className="text-sm font-medium text-on">{phoneNumber || '—'}</p>
              </div>
              <div>
                <p className="text-[13px] text-on-muted">{t('whatsapp.status')}</p>
                <p className={`text-sm font-medium ${connected ? 'text-green-600' : 'text-on-muted'}`}>
                  {connected ? t('whatsapp.connected') : t('whatsapp.disconnected')}
                </p>
              </div>
            </div>
          </Card>
        </div>
      </div>

      {showDeleteConfirm && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center">
          <div className="fixed inset-0 bg-black/50" onClick={() => setShowDeleteConfirm(false)} />
          <div className="relative z-10 w-full max-w-md rounded-xl bg-surface p-6 shadow-xl">
            <div className="flex items-start gap-4">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-amber-100">
                <AlertTriangle className="h-5 w-5 text-amber-600" />
              </div>
              <div className="flex-1">
                <h2 className="text-lg font-semibold text-on">{t('whatsapp.deleteSessionTitle')}</h2>
                <p className="mt-2 text-sm text-on-muted">{t('whatsapp.deleteSessionDesc')}</p>
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-3">
              <Button variant="secondary" size="sm" onClick={() => setShowDeleteConfirm(false)} disabled={actionLoading}>
                {t('cancel', { ns: 'common' })}
              </Button>
              <Button size="sm" variant="danger" onClick={handleDeleteSession} loading={actionLoading}>
                {t('whatsapp.deleteSession')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </SettingsSection>
  );
}
