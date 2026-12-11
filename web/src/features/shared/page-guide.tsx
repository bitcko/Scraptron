import { useTranslations } from 'use-intl'
import { QuickGuide } from '@/ui/molecules'
import { DOCS, GUIDE_DOCS, type GuidePage } from './guides'

/** The ? beside a page's title: a tip on hover, the page's quick guide (from `Guides.pages.<page>`) on press. */
export function PageGuide({ page }: { page: GuidePage }) {
  const t = useTranslations('Guides')
  const title = t(`pages.${page}.title`)
  const slug = GUIDE_DOCS[page]
  return (
    <QuickGuide
      title={t('label', { page: title })}
      label={t('label', { page: title })}
      tip={t(`pages.${page}.tip`)}
      steps={t.raw(`pages.${page}.steps`) as string[]}
      docs={slug ? `${DOCS}${slug}` : undefined}
      docsLabel={t('docs')}
      closeLabel={t('close')}
    />
  )
}
