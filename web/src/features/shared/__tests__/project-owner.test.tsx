import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { LocalDb, LocalProjectRepository } from '@/data/repositories/scraptron-repositories.local'
import { projectOwnerLabel } from '@/domain/services'
import { ProjectScreen } from '@/features/projects/components/project-screen'
import { ProjectsScreen } from '@/features/projects/components/projects-screen'
import { TasksScreen } from '@/features/tasks/components/tasks-screen'
import { renderApp } from '@/test/render-app'

/** Two projects: one of the signed-in person (u1), one of a workspace they were let into (Bob's). */
async function twoProjects() {
  const db = new LocalDb()
  const repo = new LocalProjectRepository(db)
  await repo.create({ name: 'Mine' })
  await repo.create({ name: 'Shop' })
  Object.assign(db.projects.find((p) => p.name === 'Mine')!, { owner_id: 'u1', owner_name: 'Me' })
  Object.assign(db.projects.find((p) => p.name === 'Shop')!, { owner_id: 'u2', owner_name: 'Bob' })
  return db
}

describe('Whose project it is', () => {
  it("marks projects that belong to someone else's workspace", async () => {
    renderApp(<ProjectsScreen />, { db: await twoProjects() })
    const shop = (await screen.findByRole('heading', { name: 'Shop' })).closest('a')!
    expect(within(shop).getByText("Bob's project")).toBeInTheDocument()
    const mine = screen.getByRole('heading', { name: 'Mine' }).closest('a')!
    expect(within(mine).queryByText(/'s project/)).not.toBeInTheDocument()
  })

  it("says so on the project's own page, and not on yours", async () => {
    const db = await twoProjects()
    const at = (name: string) => `/projects/${db.projects.find((p) => p.name === name)!.id}`
    const page = (route: string) => renderApp(<Routes><Route path="/projects/:id" element={<ProjectScreen />} /></Routes>, { db, route })
    const shop = page(at('Shop'))
    expect(await screen.findByRole('heading', { name: 'Shop', level: 1 })).toBeInTheDocument()
    expect(screen.getByText("Bob's project")).toBeInTheDocument()
    shop.unmount()
    page(at('Mine'))
    expect(await screen.findByRole('heading', { name: 'Mine', level: 1 })).toBeInTheDocument()
    expect(screen.queryByText(/'s project/)).not.toBeInTheDocument()
  })

  it('tells the owner apart in project pickers, and finds a project by its owner', async () => {
    const user = userEvent.setup()
    renderApp(<TasksScreen />, { db: await twoProjects() })
    await user.click(await screen.findByRole('combobox', { name: 'Project' }))
    const list = screen.getByRole('listbox')
    expect(within(list).getByRole('option', { name: /Shop/ })).toHaveTextContent("Bob's project")
    expect(within(list).getByRole('option', { name: /Mine/ })).not.toHaveTextContent("'s project")
    await user.keyboard('bob')
    expect(within(list).getAllByRole('option').map((o) => o.textContent)).toEqual(["ShopBob's project"])
  })

  it('says nothing when the owner is you or unknown', () => {
    expect(projectOwnerLabel({ owner_id: 'u1', owner_name: 'Me' }, 'u1')).toBeNull()
    expect(projectOwnerLabel({ owner_id: null }, 'u1')).toBeNull()
    expect(projectOwnerLabel({ owner_id: 'u2', owner_name: 'Bob' }, null)).toBeNull()
    expect(projectOwnerLabel({ owner_id: 'u2', owner_name: ' ' }, 'u1')).toBe('?')
  })
})
