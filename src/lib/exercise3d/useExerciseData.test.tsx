import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { canShowForm } from './catalogMap'
import { resetDataSource } from './dataSource'
import { useExerciseData } from './useExerciseData'

function Probe({ name }: { name: string }) {
  useExerciseData()
  return <span>{canShowForm(name) ? 'form available' : 'no form'}</span>
}

const index = (ids: string[]) => ({ ok: true, status: 200, json: async () => ({ base: 'aaaaaaaaaaaa', ids }) })

beforeEach(() => resetDataSource())
afterEach(() => vi.unstubAllGlobals())

describe('useExerciseData', () => {
  it('re-renders with the hosted answer once the index and catalog arrive', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(index(['barbell-curl'])))
    render(<Probe name="Barbell Curl" />)
    expect(screen.getByText('no form')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByText('form available')).toBeInTheDocument())
  })

  it('leaves the baked lifts working and everything else hidden without a hosted set', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) })
    vi.stubGlobal('fetch', fetchMock)
    render(
      <>
        <Probe name="Bench Press" />
        <Probe name="Barbell Curl" />
      </>,
    )
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.getByText('form available')).toBeInTheDocument()
    expect(screen.getByText('no form')).toBeInTheDocument()
  })
})
