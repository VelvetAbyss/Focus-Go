import { ArrowLeft } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { ROUTES } from './routes'
import { useI18n } from '../../shared/i18n/useI18n'
import Doodle from '../../shared/ui/Doodle'

/**
 * Catch-all 404. Renders inside the AppShell, so the sidebar/nav stays available
 * and the user is never at a true dead end.
 */
const NotFoundPage = () => {
  const navigate = useNavigate()
  const { t } = useI18n()

  return (
    <main className="module-page-shell module-placeholder-shell">
      {/* Centred, like every empty state (DESIGN.md › Empty states). */}
      <section className="flex w-full max-w-md flex-col items-center px-6 text-center">
        <Doodle name="unboxing" className="mb-4" />
        <p className="text-label font-semibold tracking-[var(--tracking-caps)]" style={{ color: 'var(--text-tertiary)' }}>
          404
        </p>

        <h1 className="type-page-title mt-1">
          {t('notFound.title')}
        </h1>
        <p className="mt-3 max-w-sm text-balance text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          {t('notFound.body')}
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            to={ROUTES.DASHBOARD}
            className="inline-flex h-11 items-center rounded-full px-5 text-sm font-medium transition-colors"
            style={{ background: 'var(--accent)', color: 'var(--bg-elevated)' }}
          >
            {t('notFound.home')}
          </Link>
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="inline-flex h-11 items-center gap-2 rounded-full border border-[var(--border)] px-4 hover:bg-[var(--bg-muted)] text-sm font-medium transition-colors"
            style={{ color: 'var(--text-secondary)' }}
          >
            <ArrowLeft size={16} aria-hidden="true" />{t('notFound.back')}
          </button>
        </div>
      </section>
    </main>
  )
}

export default NotFoundPage
