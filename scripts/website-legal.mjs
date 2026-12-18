import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { LEGAL_DOCUMENTS } from '../apps/web/src/shared/legal/policies.ts'
import { POLICY_VERSION, POLICY_PREVIOUS_VERSION, POLICY_OPERATOR, POLICY_CONTACT } from '../apps/web/focus-go-api/legal/policyManifest.js'
import { origin, homeFor, escape, languageLinks, structuredData, breadcrumbs } from './website-schema.mjs'

export const legalRoutes = ['privacy', 'terms'].flatMap(name => [`/${name}/`, `/zh/${name}/`])
// Keep each policy heading and paragraph intact. Navigation and reading aids
// surround the signed edition and use the same anchors in both languages.
function renderPolicy(doc, privacy, lang) {
  const zh = lang === 'zh'
  const heading = zh ? '本页目录' : 'On this page'
  const num = i => String(i + 1).padStart(2, '0')
  const toc = `<nav class="policy-toc" aria-label="${heading}"><strong>${heading}</strong>${doc.sections.map((section, i) => `<a href="#section-${i + 1}"><span>${num(i)}</span>${escape(section.heading)}</a>`).join('')}</nav>`
  const labels = zh ? ['账号与安全记录', '自选资料', '版本确认'] : ['Account and security records', 'Optional profile details', 'Edition confirmation']
  const permissions = zh ? ['位置','通知','第三方集成'] : ['Location','Notifications','Third-party integrations']
  const sections = doc.sections.map((section, i) => {
    const body = section.paragraphs.map((p, j) => {
      const paragraph = `<p>${escape(p)}</p>`
      if (privacy && i === 0 && j === 1) return `<h3>${zh ? '可选权限' : 'Optional permissions'}</h3><ul class="permission-list">${permissions.map(label => `<li>${label}</li>`).join('')}</ul>${paragraph}`
      if (privacy && i === 1 && labels[j]) return `<h3>${labels[j]}</h3>${paragraph}`
      if (i === 0 && j === 0) return `<a class="provider-email" href="mailto:${escape(POLICY_CONTACT)}">${paragraph}</a>`
      return paragraph
    }).join('')
    return `<section id="section-${i + 1}"><div class="policy-heading"><a href="#section-${i + 1}" aria-label="${zh ? '链接到' : 'Link to '}${escape(section.heading)}">${num(i)}</a><h2>${escape(section.heading)}</h2></div>${body}</section>`
  }).join('')
  return `<div class="policy-layout">${toc}<div class="policy-text">${sections}</div></div>`
}

export async function buildLegalPages(output, release) {
  for (const [name, key] of [['privacy', 'privacy-policy'], ['terms', 'terms-of-service']]) {
    for (const lang of ['en', 'zh']) {
      const zh = lang === 'zh', route = `${zh ? '/zh' : ''}/${name}/`, d = LEGAL_DOCUMENTS[lang][key]
      const title = `${d.title} | Focus&go`, description = zh ? `Focus&go ${d.title}，版本 ${POLICY_VERSION}。${d.summary}` : `Focus&go ${d.title}, version ${POLICY_VERSION}. ${d.summary}`
      const privacy = name === 'privacy'
      const version = `<span>${zh ? '版本' : 'Version'} ${POLICY_VERSION}</span>`
      const history = `<a href="https://app.nestflow.art/legal/${key}?lang=${lang}&amp;version=${POLICY_PREVIOUS_VERSION}">${zh ? '查看历史版本' : 'Previous edition'} · ${POLICY_PREVIOUS_VERSION}</a>`
      const intro = `<div class="policy-title"><h1>${escape(d.title)}</h1>${privacy ? '' : version}</div><p class="summary">${escape(d.summary)}</p>${privacy ? `<div class="policy-history">${version}${history}</div>` : ''}`
      const sections = renderPolicy(d, privacy, lang)
      const html = `<!doctype html><html lang="${zh ? 'zh-CN' : 'en'}"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title)}</title><meta name="description" content="${escape(description)}"><link rel="canonical" href="${origin}${route}">${languageLinks(`/${name}/`, `/zh/${name}/`)}<meta property="og:title" content="${escape(title)}"><meta property="og:description" content="${escape(description)}"><meta property="og:type" content="website"><meta property="og:url" content="${origin}${route}"><meta name="focusgo-site-release" content="${release}"><link rel="icon" href="/favicon.ico"><link rel="stylesheet" href="/assets/content.css?v=${release}">${structuredData({ route, lang, title, description, breadcrumb: d.title })}</head><body><a class="skip" href="#content">${zh ? '跳至正文' : 'Skip to content'}</a><header><nav aria-label="${zh ? '主导航' : 'Main navigation'}"><a class="brand" href="${homeFor(lang)}">Focus&amp;go</a><div><a href="${homeFor(lang)}">${zh ? '首页' : 'Home'}</a><a lang="${zh ? 'en' : 'zh-CN'}" href="${zh ? `/${name}/` : `/zh/${name}/`}">${zh ? 'English' : '中文'}</a><a class="button" href="https://app.nestflow.art/">${zh ? '打开应用' : 'Open the app'}</a></div></nav></header><main id="content">${breadcrumbs(lang, route, d.title)}<!--email_off--><article data-policy-document="${key}" data-policy-version="${POLICY_VERSION}">${intro}${sections}</article><!--/email_off--><section class="related"><h2>${zh ? '相关政策与历史版本' : 'Related policies and previous edition'}</h2><div><a href="${zh ? '/zh' : ''}/privacy/">${zh ? '隐私政策' : 'Privacy Policy'}</a><a href="${zh ? '/zh' : ''}/terms/">${zh ? '服务条款' : 'Terms of Service'}</a><a href="https://app.nestflow.art/legal/${key}?lang=${lang}&amp;version=${POLICY_PREVIOUS_VERSION}">${zh ? '查看历史版本' : 'Previous edition'} · ${POLICY_PREVIOUS_VERSION}</a></div></section></main><footer><p>Focus&amp;go · ${zh ? '个人运营者' : 'Operated personally by'} ${escape(POLICY_OPERATOR)}<br><a href="mailto:${escape(POLICY_CONTACT)}">${escape(POLICY_CONTACT)}</a> · <a href="https://github.com/VelvetAbyss/Focus-Go">GitHub</a></p></footer></body></html>`
      const dir = path.join(output, route); await mkdir(dir, { recursive: true }); await writeFile(path.join(dir, 'index.html'), html)
    }
  }
  return legalRoutes
}
