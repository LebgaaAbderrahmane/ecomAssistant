import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { KeyRound, LogOut } from 'lucide-react'
import { api } from '../../../../lib/api.js'
import { useAuth } from '../../../../lib/auth.js'
import {
  Banner,
  Button,
  Card,
  Dialog,
  DialogContent,
} from '../../../../components/primitives/index.js'

export function AccountSecurityCard() {
  const { t } = useTranslation('settings')
  const { t: tc } = useTranslation('common')
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState(false)
  const [resetError, setResetError] = useState(false)
  const [logoutOpen, setLogoutOpen] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)

  const handlePasswordReset = async () => {
    if (!user?.email) return
    setSending(true)
    setSent(false)
    setResetError(false)
    try {
      await api.post('/auth/forgot-password', { email: user.email })
      setSent(true)
    } catch {
      setResetError(true)
    } finally {
      setSending(false)
    }
  }

  const handleLogoutAll = async () => {
    setLoggingOut(true)
    try {
      await api.post('/auth/logout-all', {})
      setLogoutOpen(false)
      toast.success(t('account.loggedOutAll'))
      logout()
      navigate('/login', { replace: true })
    } catch {
      toast.error(t('account.logoutAllError'))
    } finally {
      setLoggingOut(false)
    }
  }

  const resetLink = user?.email
    ? `/reset-password?email=${encodeURIComponent(user.email)}`
    : '/forgot-password'

  return (
    <Card className="space-y-6">
      <h2 className="text-base font-semibold text-ink">{t('account.securityTitle')}</h2>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-ink">{t('account.passwordTitle')}</h3>
        <p className="text-[13px] text-ink-muted">{t('account.passwordHint')}</p>
        {sent && (
          <Banner
            tone="success"
            action={
              <Button asChild variant="secondary" size="sm">
                <Link to={resetLink}>{t('account.enterResetCode')}</Link>
              </Button>
            }
          >
            {t('account.passwordSent', { email: user?.email })}
          </Banner>
        )}
        {resetError && <Banner tone="danger" title={t('account.passwordError')} />}
        <Button
          variant="secondary"
          onClick={() => void handlePasswordReset()}
          loading={sending}
          disabled={!user?.email}
        >
          <KeyRound className="size-4" aria-hidden />
          {t('account.changePassword')}
        </Button>
      </section>

      <div className="h-px bg-line" />

      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-ink">{t('account.sessionsTitle')}</h3>
        <p className="text-[13px] text-ink-muted">{t('account.sessionsHint')}</p>
        <Button
          variant="outline"
          className="text-danger hover:bg-danger-soft"
          onClick={() => setLogoutOpen(true)}
        >
          <LogOut className="size-4" aria-hidden />
          {t('account.logoutAll')}
        </Button>
      </section>

      <Dialog open={logoutOpen} onOpenChange={setLogoutOpen}>
        <DialogContent
          title={t('account.logoutAllTitle')}
          description={t('account.logoutAllDesc')}
        >
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => setLogoutOpen(false)}
              disabled={loggingOut}
            >
              {tc('cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => void handleLogoutAll()}
              loading={loggingOut}
            >
              {t('account.logoutAll')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
