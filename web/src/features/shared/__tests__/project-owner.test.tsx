import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LocalDb, LocalProjectRepository } from '@/data/repositories/scraptron-repositories.local'
import { projectOwnerLabel } from '@/domain/services'
import { ProjectsScreen } from '@/features/projects/components/projects-screen'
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

  it('says nothing when the owner is you or unknown', () => {
    expect(projectOwnerLabel({ owner_id: 'u1', owner_name: 'Me' }, 'u1')).toBeNull()
    expect(projectOwnerLabel({ owner_id: null }, 'u1')).toBeNull()
    expect(projectOwnerLabel({ owner_id: 'u2', owner_name: 'Bob' }, null)).toBeNull()
    expect(projectOwnerLabel({ owner_id: 'u2', owner_name: ' ' }, 'u1')).toBe('?')
  })
})
