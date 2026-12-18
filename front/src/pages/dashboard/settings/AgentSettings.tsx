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

function SegmentControl({
  options,
  value,
  onChange,
}: {
  options: string[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="inline-flex flex-wrap rounded-md border border-on">
      {options.map((opt) => (
        <button
          key={opt}
          onClick={() => onChange(opt)}
          className={`px-4 sm:px-5 py-2 text-sm font-medium transition-colors ${
            value === opt
              ? "border-2 border-brand-600 bg-surface text-brand-600 -m-[1px] z-10"
              : "bg-surface text-on-secondary hover:bg-surface-secondary"
          }`}
        >
          {opt}
        </button>
      ))}
    </div>
  );
}

const DEFAULT_TEMPLATES: Record<string, string> = {
  orderConfirmation: [
    "Bonjour {clientName},",
    "",
    "Votre commande #{orderId} pour \"{productName}\" a bien été reçue.",
    "",
    "Montant: {totalAmount} DA",
    "Wilaya: {wilaya}",
    "",
    "Merci pour votre confiance !",
    "",
    "Confirmez-vous cette commande, avec paiement à la livraison ? Répondez OUI ou NON.",
  ].join("\n"),
  cartFollowUp: [
    "Bonjour {clientName},",
    "",
    "J'ai remarqué que vous étiez intéressé par \"{productName}\". Avez-vous des questions ?",
  ].join("\n"),
};

export function AgentSettings() {
  const { t } = useTranslation('settings');
  const { user, updateShopName } = useAuth();
  // null until the merchant types, so a late profile load still shows.
  const [typedShopName, setTypedShopName] = useState<string | null>(null);
  const shopNameTooShort = typedShopName !== null && typedShopName.trim().length < 2;
  const [isActive, setIsActive] = useState(false);
  const [language, setLanguage] = useState("auto");
  const [tone, setTone] = useState("friendly");
  const [followUpsEnabled, setFollowUpsEnabled] = useState(true);
  const [delays, setDelays] = useState<string[]>(["2", "24", "48"]);
  const [templates, setTemplates] = useState<Record<string, string>>(DEFAULT_TEMPLATES);
  const [activeTemplate, setActiveTemplate] = useState<string>("orderConfirmation");
  const [escalationThreshold, setEscalationThreshold] = useState("3");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    api
      .get<{
        isActive?: boolean;
        defaultLanguage?: string;
        tone?: string;
        followUpDelays?: number[];
        followUpsEnabled?: boolean;
        templates?: Record<string, string>;
        escalationThreshold?: number;
      }>("/agent-config")
      .then((cfg) => {
        if (cfg.isActive !== undefined) setIsActive(cfg.isActive);
        if (cfg.defaultLanguage) setLanguage(cfg.defaultLanguage);
        if (cfg.tone) setTone(cfg.tone);
        if (cfg.followUpDelays?.length) setDelays(cfg.followUpDelays.map(String));
        if (cfg.followUpsEnabled !== undefined) setFollowUpsEnabled(cfg.followUpsEnabled);
        if (cfg.templates) setTemplates({ ...DEFAULT_TEMPLATES, ...cfg.templates });
        if (cfg.escalationThreshold !== undefined) setEscalationThreshold(String(cfg.escalationThreshold));
      })
      .catch(() => setLoadFailed(true))
      .finally(() => setLoading(false));
  }, []);

  const delaysInvalid = followUpsEnabled && delays.some((d) => !Number.isInteger(Number(d)) || Number(d) < 1 || Number(d) > 168);

  const handleSave = async () => {
    if (shopNameTooShort || delaysInvalid) return;
    setSaving(true);
    try {
      if (typedShopName !== null) {
        await updateShopName(typedShopName);
        setTypedShopName(null);
      }
      await api.put("/agent-config", {
        isActive,
        defaultLanguage: language,
        tone,
        // Stored times may be bad while the switch is off; the server would refuse them.
        ...(followUpsEnabled && { followUpDelays: delays.map((d) => Number(d)) }),
        followUpsEnabled,
        templates,
        escalationThreshold: parseInt(escalationThreshold, 10),
      });
      toast.success(t('agent.saved'));
    } catch {
      toast.error(t('agent.saveError'));
    }
    setSaving(false);
  };

  const languageOpts = [t('agent.autoDetect'), "Derja", t('agent.french'), "Arabe"];
  const toneOpts = [t('agent.friendly'), t('agent.formal')];
  const languageToValue: Record<string, string> = {
    [t('agent.autoDetect')]: "auto",
    Derja: "derdja",
    [t('agent.french')]: "french",
    Arabe: "arabic",
  };
  const toneToValue: Record<string, string> = {
    [t('agent.friendly')]: "friendly",
    [t('agent.formal')]: "formal",
  };
  const valueToLanguage: Record<string, string> = Object.fromEntries(
    Object.entries(languageToValue).map(([k, v]) => [v, k]),
  );
  const valueToTone: Record<string, string> = Object.fromEntries(
    Object.entries(toneToValue).map(([k, v]) => [v, k]),
  );

  const placeholderButtons = [
    { key: "clientName", label: t('agent.placeholderClientName'), token: "{clientName}" },
    { key: "productName", label: t('agent.placeholderProductName'), token: "{productName}" },
    { key: "totalAmount", label: t('agent.placeholderTotalAmount'), token: "{totalAmount}" },
    { key: "wilaya", label: t('agent.placeholderWilaya'), token: "{wilaya}" },
    { key: "orderId", label: t('agent.placeholderOrderId'), token: "{orderId}" },
  ];

  const templateKeys = [
    { key: "orderConfirmation", label: t('agent.templateOrderConfirmation') },
    { key: "cartFollowUp", label: t('agent.templateCartFollowUp') },
  ];

  const insertPlaceholder = (token: string) => {
    setTemplates((prev) => ({
      ...prev,
      [activeTemplate]: prev[activeTemplate] + token,
    }));
  };

  const previewTemplate = (templateKey: string) => {
    const template = templates[templateKey] || "";
    return template
      .replace(/\{clientName\}/g, "Ahmed Benali")
      .replace(/\{productName\}/g, "T-shirt Premium")
      .replace(/\{totalAmount\}/g, "4,500")
      .replace(/\{wilaya\}/g, "Alger")
      .replace(/\{orderId\}/g, "ORD-1234");
  };

  if (loading)
    return <div className="text-sm text-on-muted py-4">{t('loading', { ns: 'common' })}</div>;

  // No form without the saved values: saving the defaults would turn the agent off.
  if (loadFailed)
    return <div className="text-sm text-red-600 py-4">{t('agent.loadError')}</div>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-on">{t('tabs.agent')}</h1>
        <p className="mt-1 text-sm text-on-muted">{t('agent.description')}</p>
      </div>

      {/* Section 1: Agent Status */}
      <Card>
        <h3 className="text-sm font-semibold text-on mb-3">{t('agent.status')}</h3>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Badge variant={isActive ? "success" : "neutral"}>
              {isActive ? t('agent.enabled') : t('agent.disabled')}
            </Badge>
          </div>
          <button
            onClick={() => setIsActive(!isActive)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-brand-600 focus:ring-offset-2 ${
              isActive ? "bg-brand-600" : "bg-gray-300"
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                isActive ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      </Card>

      <Card>
        <Input
          label={t('agent.shopName')}
          value={typedShopName ?? user?.shopName ?? ""}
          onChange={(e) => setTypedShopName(e.target.value)}
          maxLength={64}
          error={shopNameTooShort ? t('agent.shopNameTooShort') : undefined}
        />
        <p className="mt-1.5 text-xs text-on-muted">{t('agent.shopNameHint')}</p>
      </Card>

      {/* Section 2: Language & Tone */}
      <Card>
        <h3 className="text-sm font-semibold text-on mb-3">{t('agent.language')}</h3>
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-on-secondary mb-2">
              {t('agent.language')}
            </label>
            <SegmentControl
              options={languageOpts}
              value={valueToLanguage[language] || languageOpts[0]}
              onChange={(v) => setLanguage(languageToValue[v])}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-on-secondary mb-2">
              {t('agent.tone')}
            </label>
            <SegmentControl
              options={toneOpts}
              value={valueToTone[tone] || toneOpts[0]}
              onChange={(v) => setTone(toneToValue[v])}
            />
          </div>
        </div>
      </Card>

      {/* Section 3: Message Templates */}
      <Card>
        <h3 className="text-sm font-semibold text-on mb-3">{t('agent.messageTemplates')}</h3>

        {/* Template selector tabs */}
        <div className="flex gap-1 mb-4 overflow-x-auto">
          {templateKeys.map((tk) => (
            <button
              key={tk.key}
              onClick={() => setActiveTemplate(tk.key)}
              className={`px-3 py-1.5 text-sm font-medium rounded-md whitespace-nowrap transition-colors ${
                activeTemplate === tk.key
                  ? "bg-brand-600 text-white"
                  : "bg-surface-secondary text-on-muted hover:text-on"
              }`}
            >
              {tk.label}
            </button>
          ))}
        </div>

        {/* Placeholder buttons */}
        <div className="flex flex-wrap gap-1.5 mb-3">
          {placeholderButtons.map((ph) => (
            <button
              key={ph.key}
              onClick={() => insertPlaceholder(ph.token)}
              className="px-2 py-1 text-xs font-medium rounded border border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100 transition-colors"
              title={ph.token}
            >
              {ph.label}
            </button>
          ))}
        </div>

        {/* Template textarea */}
        <textarea
          value={templates[activeTemplate] || ""}
          onChange={(e) =>
            setTemplates((prev) => ({ ...prev, [activeTemplate]: e.target.value }))
          }
          rows={6}
          className="w-full rounded-md border border-on bg-surface text-on px-3 py-2 text-sm font-mono placeholder:text-on-faint focus:outline-none focus:ring-2 focus:ring-brand-600 resize-none"
        />

        {/* Preview */}
        <div className="mt-3">
          <p className="text-xs font-medium text-on-muted mb-1.5">{t('agent.preview')}</p>
          <div className="rounded-md border border-on bg-surface-secondary p-3">
            <p className="text-sm text-on whitespace-pre-wrap">
              {previewTemplate(activeTemplate)}
            </p>
          </div>
        </div>

        {/* Reset to default */}
        <button
          onClick={() =>
            setTemplates((prev) => ({ ...prev, ...DEFAULT_TEMPLATES }))
          }
          className="mt-3 text-sm text-brand-600 hover:text-brand-700 font-medium"
        >
          {t('agent.resetDefault')}
        </button>
      </Card>

      {/* Section 4: Follow-up Settings */}
      <Card>
        <h3 className="text-sm font-semibold text-on mb-3">{t('agent.followUpSettings')}</h3>
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-on-secondary">{t('agent.followUpsEnabled')}</span>
            <button
              onClick={() => setFollowUpsEnabled(!followUpsEnabled)}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none focus:ring-2 focus:ring-brand-600 focus:ring-offset-2 ${
                followUpsEnabled ? "bg-brand-600" : "bg-gray-300"
              }`}
              role="switch"
              aria-checked={followUpsEnabled}
              aria-label={t('agent.followUpsEnabled')}
            >
              <span
                className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                  followUpsEnabled ? "translate-x-5" : "translate-x-0"
                }`}
              />
            </button>
          </div>
          {followUpsEnabled && (
            <div>
              <label className="block text-sm font-medium text-on-secondary mb-2">
                {t('agent.followUpDelays')}
              </label>
              <div className="space-y-2">
                {delays.map((d, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <input
                      type="number"
                      min="1"
                      max="168"
                      value={d}
                      onChange={(e) => setDelays(delays.map((x, j) => (j === i ? e.target.value : x)))}
                      className="w-20 h-10 rounded-md border border-on bg-surface text-on px-3 text-sm text-center focus:outline-none focus:ring-2 focus:ring-brand-600"
                    />
                    <span className="text-sm text-on-muted">{t('agent.hours')}</span>
                    {delays.length > 1 && (
                      <button
                        onClick={() => setDelays(delays.filter((_, j) => j !== i))}
                        className="text-sm text-on-muted hover:text-on"
                      >
                        {t('agent.removeDelay')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {delays.length < 5 && (
                <button
                  onClick={() => setDelays([...delays, "24"])}
                  className="mt-2 text-sm text-brand-600 hover:text-brand-700 font-medium"
                >
                  {t('agent.addDelay')}
                </button>
              )}
              <p className={`mt-2 text-xs ${delaysInvalid ? "text-red-600" : "text-on-muted"}`}>
                {t('agent.delaysHint')}
              </p>
            </div>
          )}
        </div>
      </Card>

      {/* Section 5: Escalation */}
      <Card>
        <h3 className="text-sm font-semibold text-on mb-3">{t('agent.escalation')}</h3>
        <div>
          <label className="block text-sm font-medium text-on-secondary mb-1.5">
            {t('agent.escalationThreshold')}
          </label>
          <input
            type="number"
            min="1"
            max="10"
            value={escalationThreshold}
            onChange={(e) => setEscalationThreshold(e.target.value)}
            className="w-20 h-10 rounded-md border border-on bg-surface text-on px-3 text-sm text-center focus:outline-none focus:ring-2 focus:ring-brand-600"
          />
          <p className="mt-1 text-[13px] text-on-muted">{t('agent.escalationThresholdHint')}</p>
        </div>
      </Card>

      {/* Save button */}
      <div className="flex gap-3 pt-2">
        <Button
          variant="primary"
          className="gap-2"
          onClick={handleSave}
          loading={saving}
        >
          <Save className="h-4 w-4" />
          {t('save', { ns: 'common' })}
        </Button>
      </div>
    </div>
  );
}
