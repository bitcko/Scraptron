import { Folder, FolderGit2, FolderPlus } from 'lucide-react'
import { useTranslations } from 'use-intl'
import type { Project } from '@/domain/models'

/** Where a project's agents work: its repository, its folder, or a folder Scraptron made. */
export function WorkspaceLine({ project: p }: { project: Pick<Project, 'workspace_kind' | 'repo_url' | 'folder'> }) {
  const t = useTranslations('Projects')
  if (p.workspace_kind === 'folder') {
    return <span className="flex min-w-0 items-center gap-1.5" title={t('noGit')}><Folder size={13} className="shrink-0" /> <span className="truncate">{p.folder}</span></span>
  }
  if (p.workspace_kind === 'scratch') {
    return <span className="flex min-w-0 items-center gap-1.5"><FolderPlus size={13} className="shrink-0" /> <span className="truncate font-sans">{t('newFolder')}</span></span>
  }
  return <span className="flex min-w-0 items-center gap-1.5"><FolderGit2 size={13} className="shrink-0" /> <span className="truncate">{p.repo_url || t('noRepo')}</span></span>
}
