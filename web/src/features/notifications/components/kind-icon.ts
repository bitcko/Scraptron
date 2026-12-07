import { AlertTriangle, ArrowLeftRight, Bell, CheckCircle2, ClipboardList, FolderPlus, Megaphone, MessageCircleQuestion, MessageSquareText, UserPlus, Wrench, XCircle } from 'lucide-react'
import type { Notification } from '@/domain/models'

/** The icon and colour of each kind of notification. */
export const KIND_ICON: Record<Notification['kind'], { icon: typeof Bell; tone: string }> = {
  reply: { icon: MessageSquareText, tone: 'text-accent' },
  question: { icon: MessageCircleQuestion, tone: 'text-warn' },
  task_done: { icon: CheckCircle2, tone: 'text-ok' },
  task_failed: { icon: XCircle, tone: 'text-danger' },
  agent_message: { icon: ArrowLeftRight, tone: 'text-teal-600 dark:text-teal-300' },
  plan: { icon: ClipboardList, tone: 'text-accent' },
  project: { icon: FolderPlus, tone: 'text-accent' },
  worker_tools: { icon: Wrench, tone: 'text-warn' },
  invite_accepted: { icon: UserPlus, tone: 'text-ok' },
  error: { icon: AlertTriangle, tone: 'text-danger' },
  manager_note: { icon: Megaphone, tone: 'text-accent' },
}
