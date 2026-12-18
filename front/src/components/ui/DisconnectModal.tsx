import { useNavigate } from "react-router-dom";
import { useTranslation } from 'react-i18next';
import { Dialog, DialogContent } from "../primitives/Dialog.js";
import { Button } from "../primitives/Button.js";
import { useNotifications } from "../../lib/notifications.js";

export function DisconnectModal() {
  const { t } = useTranslation('common');
  const { showDisconnectModal, dismissDisconnectModal } = useNotifications();
  const navigate = useNavigate();

  const handleReconnect = () => {
    dismissDisconnectModal();
    navigate("/dashboard/settings/whatsapp");
  };

  return (
    <Dialog
      open={showDisconnectModal}
      onOpenChange={(open) => {
        if (!open) dismissDisconnectModal();
      }}
    >
      <DialogContent
        title={t('disconnectModal.title')}
        description={t('disconnectModal.description')}
      >
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={dismissDisconnectModal}>
            {t('ignore')}
          </Button>
          <Button onClick={handleReconnect}>{t('reconnect')}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
