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

export function WilayaSettings() {
  const { t } = useTranslation('settings');
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-on">{t('tabs.wilaya')}</h1>
        <p className="mt-1 text-sm text-on-muted">{t('wilaya.description')}</p>
      </div>
      <p className="text-sm text-on-muted">
        {t('wilaya.title')}
      </p>
    </div>
  );
}
