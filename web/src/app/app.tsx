// Routes: thin pages that render one feature screen inside the shell.
import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AgentScreen } from '@/features/agents/components/agent-screen'
import { AgentsScreen } from '@/features/agents/components/agents-screen'
import { DashboardScreen } from '@/features/dashboard/components/dashboard-screen'
import { ProjectScreen } from '@/features/projects/components/project-screen'
import { ProjectsScreen } from '@/features/projects/components/projects-screen'
import { AppShell } from '@/features/shell/app-shell'
import { ManagerScreen } from '@/features/manager/components/manager-screen'
import { WorkersScreen } from '@/features/workers/workers-screen'
import { TasksScreen } from '@/features/tasks/components/tasks-screen'
import { TeamsScreen } from '@/features/teams/components/teams-screen'
import { routes } from '@/lib/routes'
import { AuthGate } from '@/features/auth/auth-gate'
import { ForgotScreen, InviteScreen, ResetScreen, SignupScreen } from '@/features/auth/auth-screens'
import { AccountScreen } from '@/features/people/account-screen'
import { NotificationsScreen } from '@/features/notifications/components/notifications-screen'
import { ToolsScreen } from '@/features/tools/tools-screen'
import { PeopleScreen } from '@/features/people/people-screen'
import { DemoRequestsScreen } from '@/features/people/demo-requests-screen'
import { SecurityScreen } from '@/features/people/security-screen'
import { Spinner } from '@/ui/atoms'
import { UsageScreen } from '@/features/usage/components/usage-screen'
import { useUsageAvailable } from '@/features/usage/use-usage-view-model'

// The 3D office (three.js) is most of the bundle: load it only when someone opens it.
const OfficeScreen = lazy(() => import('@/features/office/components/office-screen').then((m) => ({ default: m.OfficeScreen })))

export function AppRoutes() {
  // The Usage page runs only on the demo data for now.
  const usage = useUsageAvailable()
  return (
    <AppShell>
      <Routes>
        <Route path={routes.dashboard} element={<DashboardScreen />} />
        <Route path={routes.projects} element={<ProjectsScreen />} />
        <Route path="/projects/:id" element={<ProjectScreen />} />
        <Route path={routes.teams} element={<TeamsScreen />} />
        <Route path={routes.agents} element={<AgentsScreen />} />
        <Route path="/agents/:id" element={<AgentScreen />} />
        <Route path={routes.tasks} element={<TasksScreen />} />
        <Route path={routes.ceo} element={<ManagerScreen />} />
        <Route
          path={routes.office}
          element={
            <Suspense fallback={<div className="grid h-full place-items-center"><Spinner label="Loading the office" /></div>}>
              <OfficeScreen />
            </Suspense>
          }
        />
        <Route path={routes.workers} element={<WorkersScreen />} />
        <Route path={routes.tools} element={<ToolsScreen />} />
        {usage && <Route path={routes.usage} element={<UsageScreen />} />}
        <Route path={routes.people} element={<PeopleScreen />} />
        <Route path={routes.demoRequests} element={<DemoRequestsScreen />} />
        <Route path={routes.notifications} element={<NotificationsScreen />} />
        <Route path={routes.account} element={<AccountScreen />} />
        <Route path={routes.security} element={<SecurityScreen />} />
        <Route path="*" element={<Navigate to={routes.dashboard} replace />} />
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
      <Route path={routes.signup} element={<SignupScreen />} />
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
