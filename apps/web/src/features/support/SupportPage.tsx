import { Link } from 'react-router-dom'
import { ROUTES } from '../../app/routes/routes'
import { Heart, ExternalLink, Clock3, ArrowLeft } from 'lucide-react'
import { useI18n } from '../../shared/i18n/useI18n'

type SupportLink = { label: string; href: string }

const links = (): SupportLink[] => [
  ['GitHub Sponsors', import.meta.env.VITE_SUPPORT_GITHUB_URL],
  ['PayPal', import.meta.env.VITE_SUPPORT_PAYPAL_URL],
  ['Z-Pay', import.meta.env.VITE_SUPPORT_ZPAY_URL],
].flatMap(([label, href]) => typeof href === 'string' && href.trim() ? [{ label, href }] : [])

const SupportPage = () => {
  const { t } = useI18n()
  const destinations = links()
  return (
    <div className="support-page mx-auto w-full max-w-xl space-y-6 px-6 py-12 sm:py-20 text-[var(--text-primary)]">
      <div className="space-y-2">
        <div className="flex items-center gap-2 text-sm font-medium text-[var(--text-secondary)]"><Heart size={16} /> {t('support.eyebrow')}</div>
        <h1 className="page-title whitespace-pre-line">{t('support.title').replace('Focus&go ', 'Focus&go\n')}</h1>
        <p className="max-w-md text-base leading-7 text-pretty text-[var(--text-secondary)]">{t('support.body')}</p>
      </div>
      {destinations.length ? (
        <div className="grid gap-3 sm:grid-cols-3">
          {destinations.map(({ label, href }) => (
            <a key={label} href={href} target="_blank" rel="noreferrer" className="flex items-center justify-between rounded-xl border border-[color-mix(in_srgb,var(--text-primary)_12%,transparent)] px-4 py-3 text-sm font-medium hover:bg-[color-mix(in_srgb,var(--text-primary)_6%,transparent)]">
              {label}<ExternalLink size={15} />
            </a>
          ))}
        </div>
      ) : <div className="space-y-5">
        <p className="flex items-center gap-2 text-sm text-[var(--text-secondary)]"><Clock3 size={16} aria-hidden="true" />{t('support.comingSoon')}</p>
        <Link to={ROUTES.DASHBOARD} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-[var(--accent-wash)] px-4 font-medium text-[var(--accent)]">
          <ArrowLeft size={16} aria-hidden="true" />{t('notFound.home')}
        </Link>
      </div>}
    </div>
  )
}

export default SupportPage
