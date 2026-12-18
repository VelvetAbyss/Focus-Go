import { useSearchParams, useLocation } from 'react-router-dom'
import { useI18n } from '../i18n/useI18n'
import { LEGAL_DOCUMENTS, POLICY_VERSION, POLICY_PREVIOUS_VERSION, policyUrl, type LegalDocumentKey } from './policies'
import { LEGACY_LEGAL_DOCUMENTS } from './legacyPolicies'
import { POLICY_CONTACT } from '../../../focus-go-api/legal/policyManifest.js'

const firstSentence = (text: string, zh: boolean) => {
  const end = text.indexOf(zh ? '。' : '. ') + 1
  return [text.slice(0, end), text.slice(end).trimStart()]
}

function TermsAccess({ paragraphs, zh }: { paragraphs: string[], zh: boolean }) {
  const [signIn, offline] = firstSentence(paragraphs[0], zh)
  const [local, sync] = firstSentence(paragraphs[1], zh)
  return <dl className="policy-access">
    <dt>{zh ? '登录' : 'Sign-in'}</dt><dd>{signIn}</dd>
    <dt>{zh ? '本地使用' : 'Local use'}</dt><dd>{offline}{zh ? '' : ' '}{local}</dd>
    <dt>{zh ? '云同步' : 'Cloud sync'}</dt><dd>{sync}</dd>
  </dl>
}

function PolicyParagraph({ text }: { text: string }) {
  if (text.includes(POLICY_CONTACT)) {
    const [lead, tail] = text.split(POLICY_CONTACT)
    return <p>{lead}<span className="policy-contact"><a href={`mailto:${POLICY_CONTACT}`}>{POLICY_CONTACT}</a>{tail}</span></p>
  }
  if (text.includes('250 MiB')) {
    const [before, after] = text.split('250 MiB')
    return <p className="policy-allowance">{before}<strong>250 MiB</strong>{after}</p>
  }
  return <p>{text}</p>
}

const PublicLegalPage = () => {
  const [params, setParams] = useSearchParams(), { language: preferred } = useI18n()
  const language = params.get('lang') === 'en' ? 'en' : params.get('lang') === 'zh' ? 'zh' : preferred
  const zh = language === 'zh'
  const { pathname } = useLocation()
  const name = pathname.slice('/legal/'.length)
  const validKey = name === 'terms-of-service' || name === 'privacy-policy'
  const key: LegalDocumentKey = name === 'privacy-policy' ? name : 'terms-of-service'
  const version = params.get('version') ?? POLICY_VERSION
  const archive = version === POLICY_PREVIOUS_VERSION
  const validVersion = version === POLICY_VERSION || archive
  const document = (archive ? LEGACY_LEGAL_DOCUMENTS : LEGAL_DOCUMENTS)[language][key]
  return <main className="public-policy" data-auth-preview-allowed="true">
    <header><a href="/">Focus&Go</a><nav aria-label={zh ? '政策语言' : 'Policy language'}>{(['zh', 'en'] as const).map(lang => <button key={lang} type="button" aria-pressed={language === lang} onClick={() => { const next = new URLSearchParams(params); next.set('lang', lang); setParams(next) }}>{lang === 'zh' ? '中文' : 'English'}</button>)}</nav></header>
    {!validKey || !validVersion ? <section><h1>{zh ? '找不到这个政策版本' : 'Policy edition not found'}</h1><a href={policyUrl('terms-of-service', language)}>{zh ? '查看当前版本' : 'View current edition'}</a></section> : <>
      <h1>{document.title}</h1><p>{document.summary}</p><p className="policy-version">{zh ? '版本' : 'Version'} {version}</p>
      {archive && <aside role="note">{zh ? '历史文本，已停用；不代表当前功能或规则。' : 'Archived text, no longer current. It does not describe current features or rules.'} <a href={policyUrl(key, language)}>{zh ? '查看当前版本' : 'View current edition'}</a></aside>}
      <nav className="policy-document-nav" aria-label={zh ? '政策文档' : 'Policy documents'}>
        {(['terms-of-service', 'privacy-policy'] as const).map(id => {
          const label = LEGAL_DOCUMENTS[language][id].title
          return key === id ? <strong key={id} aria-current="page">{label}</strong>
            : <a key={id} href={policyUrl(id, language, version)}>{label}</a>
        })}
      </nav>
      {document.sections.map((section, index) => <section key={section.heading}>
        <h2>{index + 1}. {section.heading}</h2>
        {!archive && key === 'terms-of-service' && index === 1 && section.paragraphs.length === 2
          ? <TermsAccess paragraphs={section.paragraphs} zh={zh} />
          : section.paragraphs.map(text => archive ? <p key={text}>{text}</p> : <PolicyParagraph key={text} text={text} />)}
      </section>)}
      <footer><h2>{zh ? '版本记录' : 'Edition history'}</h2><a href={policyUrl(key, language)}>{POLICY_VERSION} · {zh ? '当前：统一中英文、内容归属与注册确认' : 'Current: unified languages, content rights and registration confirmation'}</a><a href={policyUrl(key, language, POLICY_PREVIOUS_VERSION)}>{POLICY_PREVIOUS_VERSION} · {zh ? '历史版本' : 'Archived edition'}</a></footer>
    </>}
  </main>
}
export default PublicLegalPage
