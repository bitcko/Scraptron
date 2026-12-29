import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { nameWithRole, roleOf } from '@/domain/services'
import { AgentName } from '../agent-name'
import { agentOption } from '../options'

const sara = { name: 'web-1', display_name: 'Sara', role: 'Frontend dev' }

describe('an agent’s role beside its name', () => {
  it('follows the name', () => {
    expect(nameWithRole(sara)).toBe('Sara · Frontend dev')
    expect(nameWithRole({ ...sara, display_name: '' })).toBe('web-1 · Frontend dev')
  })

  it('is left out when there is none, or it only repeats the name', () => {
    expect(nameWithRole({ ...sara, role: ' ' })).toBe('Sara')
    expect(roleOf({ name: 'ceo-manager', display_name: 'CEO Manager', role: 'CEO manager' })).toBe('')
    expect(nameWithRole({ name: 'ceo-manager', display_name: 'Manager', role: 'CEO Manager · plans and assigns work' })).toBe('Manager · CEO Manager')
  })

  it('shows on screen, and another role when one is given', () => {
    const { container, rerender } = render(<AgentName agent={sara} />)
    expect(container).toHaveTextContent('Sara · Frontend dev')
    expect(screen.getByTitle('Sara · Frontend dev')).toBeInTheDocument()
    rerender(<AgentName agent={sara} role="Team lead" />)
    expect(container).toHaveTextContent('Sara · Team lead')
  })

  it('shows in the lists you pick an agent from', () => {
    const option = agentOption({ ...sara, id: 'a', avatar: '', color: '#000000' } as Parameters<typeof agentOption>[0])
    expect(option.label).toBe('Sara · Frontend dev')
  })
})
