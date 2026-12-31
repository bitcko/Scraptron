// Routes: thin pages that render one feature screen inside the shell.
import { lazy, Suspense, type ComponentType } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router-dom'
import { useTranslations } from 'use-intl'
import { ChatHomeScreen } from '@/features/chat-home/components/chat-home-screen'
import { AppShell } from '@/features/shell/app-shell'
import { MOVED_TO_SETTINGS, movedTo, routes } from '@/lib/routes'
import { AuthGate } from '@/features/auth/auth-gate'
import { ForgotScreen, InviteScreen, ResetScreen } from '@/features/auth/auth-screens'
import { useHoldFirstLoad } from '@/features/shared/first-load-context'
import { useUsageAvailable } from '@/features/usage/use-usage-view-model'
import { LoadingSkeleton, type SkeletonVariant } from '@/ui/molecules'

/**
 * A screen loaded only when someone opens it, so the first page needs only the new chat's code. Each screen is
 * its own chunk; the 3D office (three.js) is the biggest.
 */
const screen = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => lazy(() => load().then((m) => ({ default: m[name] })))

const ChatScreen = screen(() => import('@/features/chat-home/components/chat-screen'), 'ChatScreen')
const DashboardScreen = screen(() => import('@/features/dashboard/components/dashboard-screen'), 'DashboardScreen')
const ProjectsScreen = screen(() => import('@/features/projects/components/projects-screen'), 'ProjectsScreen')
const ProjectScreen = screen(() => import('@/features/projects/components/project-screen'), 'ProjectScreen')
const TeamsScreen = screen(() => import('@/features/teams/components/teams-screen'), 'TeamsScreen')
const AgentsScreen = screen(() => import('@/features/agents/components/agents-screen'), 'AgentsScreen')
const PermissionsScreen = screen(() => import('@/features/permissions/permissions-screen'), 'PermissionsScreen')
const AgentScreen = screen(() => import('@/features/agents/components/agent-screen'), 'AgentScreen')
const TasksScreen = screen(() => import('@/features/tasks/components/tasks-screen'), 'TasksScreen')
const ManagerScreen = screen(() => import('@/features/manager/components/manager-screen'), 'ManagerScreen')
const OfficeScreen = screen(() => import('@/features/office/components/office-screen'), 'OfficeScreen')
const WorkersScreen = screen(() => import('@/features/workers/workers-screen'), 'WorkersScreen')
const ToolsScreen = screen(() => import('@/features/tools/tools-screen'), 'ToolsScreen')
const UsageScreen = screen(() => import('@/features/usage/components/usage-screen'), 'UsageScreen')
const PeopleScreen = screen(() => import('@/features/people/people-screen'), 'PeopleScreen')
const DemoRequestsScreen = screen(() => import('@/features/people/demo-requests-screen'), 'DemoRequestsScreen')
const NotificationsScreen = screen(() => import('@/features/notifications/components/notifications-screen'), 'NotificationsScreen')
const AccountScreen = screen(() => import('@/features/people/account-screen'), 'AccountScreen')
const AppearanceScreen = screen(() => import('@/features/settings/appearance-screen'), 'AppearanceScreen')
const SecurityScreen = screen(() => import('@/features/people/security-screen'), 'SecurityScreen')

/** The shape of a page while its code loads (the app's loading screen covers it on the first page). */
function ScreenSkeleton({ skeleton }: { skeleton: SkeletonVariant }) {
  const t = useTranslations('Common')
  useHoldFirstLoad(true)
  return <LoadingSkeleton variant={skeleton} label={t('loading')} className={skeleton === 'block' ? 'h-full p-4' : undefined} />
}

/** A lazy screen, with the shape of its page while its code loads. */
function Lazy({ screen: Screen, skeleton }: { screen: ComponentType; skeleton: SkeletonVariant }) {
  return (
    <Suspense fallback={<ScreenSkeleton skeleton={skeleton} />}>
      <Screen />
    </Suspense>
  )
}

/** Links to a chat on its agent's page (`?chat=`), from before chats had their own, open the chat. */
function OldAgentLink() {
  const chat = useSearchParams()[0].get('chat')
  return chat ? <Navigate to={routes.chat(chat)} replace /> : <Moved />
}

/** An address from before the page moved under Settings, with the rest of its link. */
function Moved() {
  const { pathname, search, hash } = useLocation()
  return <Navigate to={`${movedTo(pathname)}${search}${hash}`} replace />
}

export function AppRoutes() {
  // The Usage page runs only on the demo data for now.
  const usage = useUsageAvailable()
  return (
    <AppShell>
      <Routes>
        <Route path={routes.home} element={<ChatHomeScreen />} />
        <Route path="/chat/:id" element={<Lazy screen={ChatScreen} skeleton="chat" />} />
        <Route path={routes.overview} element={<Lazy screen={DashboardScreen} skeleton="dashboard" />} />
        <Route path={routes.projects} element={<Lazy screen={ProjectsScreen} skeleton="cards" />} />
        <Route path="/projects/:id" element={<Lazy screen={ProjectScreen} skeleton="detail" />} />
        <Route path={routes.teams} element={<Lazy screen={TeamsScreen} skeleton="cards" />} />
        <Route path={routes.agents} element={<Lazy screen={AgentsScreen} skeleton="cards" />} />
        <Route path={routes.permissions} element={<Lazy screen={PermissionsScreen} skeleton="list" />} />
        <Route path="/settings/agents/:id" element={<Lazy screen={AgentScreen} skeleton="detail" />} />
        <Route path={routes.tasks} element={<Lazy screen={TasksScreen} skeleton="board" />} />
        <Route path={routes.ceo} element={<Lazy screen={ManagerScreen} skeleton="chat" />} />
        <Route path={routes.office} element={<Lazy screen={OfficeScreen} skeleton="block" />} />
        <Route path={routes.workers} element={<Lazy screen={WorkersScreen} skeleton="cards" />} />
        <Route path={routes.tools} element={<Lazy screen={ToolsScreen} skeleton="cards" />} />
        {usage && <Route path={routes.usage} element={<Lazy screen={UsageScreen} skeleton="dashboard" />} />}
        <Route path={routes.people} element={<Lazy screen={PeopleScreen} skeleton="list" />} />
        <Route path={routes.demoRequests} element={<Lazy screen={DemoRequestsScreen} skeleton="list" />} />
        <Route path={routes.notifications} element={<Lazy screen={NotificationsScreen} skeleton="list" />} />
        <Route path={routes.account} element={<Lazy screen={AccountScreen} skeleton="detail" />} />
        <Route path={routes.security} element={<Lazy screen={SecurityScreen} skeleton="list" />} />
        <Route path={routes.appearance} element={<Lazy screen={AppearanceScreen} skeleton="form" />} />
        <Route path="/settings/*" element={<Navigate to={routes.account} replace />} />
        <Route path="/agents/:id" element={<OldAgentLink />} />
        {MOVED_TO_SETTINGS.map((page) => <Route key={page} path={`/${page}/*`} element={<Moved />} />)}
        <Route path="*" element={<Navigate to={routes.home} replace />} />
      </Routes>
    </AppShell>
  )
}

/** Invite links work signed in or not; everything else needs a signed-in person. */
export function GatedApp() {
  return (
    <Routes>
      <Route path="/invite/:token" element={<InviteScreen />} />
      <Route path="/reset/:token" element={<ResetScreen />} />
      <Route path={routes.forgot} element={<ForgotScreen />} />
      <Route
        path="*"
        element={
          <AuthGate>
            <AppRoutes />
          </AuthGate>
        }
      />
    </Routes>
  )
}

export function App() {
  return (
    <BrowserRouter>
      <GatedApp />
    </BrowserRouter>
  )
}
