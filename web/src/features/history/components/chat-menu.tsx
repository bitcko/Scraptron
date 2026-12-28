import { Archive, ArchiveRestore, Ellipsis, Pencil, Pin, PinOff } from 'lucide-react'
import { useTranslations } from 'use-intl'
import { Menu } from '@/ui/molecules'
import { useChatActions } from '../use-history'

/** What you can do with a chat: pin it, rename it, put it away. `onRename` is missing where you can't. */
export function ChatMenu({ id, title, pinned, archived, onRename, className }: { id: string; title: string; pinned: boolean; archived: boolean; onRename?: () => void; className?: string }) {
  const t = useTranslations('Chat')
  const { mark } = useChatActions()
  const look = { size: 14, 'aria-hidden': true, className: 'text-muted' } as const
  return (
    <Menu
      label={t('actionsFor', { title })}
      icon={<Ellipsis size={15} aria-hidden />}
      className={className}
      items={[
        { label: pinned ? t('unpin') : t('pin'), icon: pinned ? <PinOff {...look} /> : <Pin {...look} />, onSelect: () => void mark.execute(id, { pinned: !pinned }) },
        ...(onRename ? [{ label: t('rename'), icon: <Pencil {...look} />, onSelect: onRename }] : []),
        { label: archived ? t('unarchive') : t('archive'), icon: archived ? <ArchiveRestore {...look} /> : <Archive {...look} />, onSelect: () => void mark.execute(id, { archived: !archived }) },
      ]}
    />
  )
}
