import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CopyCode } from '../src/components/CopyCode'
import { Dialog } from '../src/components/Dialog'

function Harness({ onClose = () => {} }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      {open && <Dialog label="Test dialog" onClose={() => { onClose(); setOpen(false) }}><div><button>First</button><input aria-label="Middle" /><button>Last</button></div></Dialog>}
    </>
  )
}

describe('dialogs', () => {
  it('moves focus in, keeps Tab inside, closes on Escape, and returns focus to the opener', () => {
    const onClose = vi.fn()
    render(<Harness onClose={onClose} />)
    const opener = screen.getByRole('button', { name: 'Open' })
    opener.focus(); fireEvent.click(opener)
    expect(screen.getByRole('dialog', { name: 'Test dialog' }).getAttribute('aria-modal')).toBe('true')
    const first = screen.getByRole('button', { name: 'First' }), last = screen.getByRole('button', { name: 'Last' })
    expect(document.activeElement).toBe(first)
    last.focus(); fireEvent.keyDown(document.activeElement!, { key: 'Tab' })
    expect(document.activeElement).toBe(first)                                                      // wraps forward
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)                                                       // and backward
    opener.focus(); fireEvent.keyDown(document.activeElement!, { key: 'Tab' })                     // focus that escaped is pulled back
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
  it('closes when the backdrop is clicked', () => {
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    fireEvent.click(document.querySelector('[aria-hidden="true"].bg-scrim')!)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('copying the meeting code', () => {
  const orig = { ...navigator }
  afterEach(() => { Object.defineProperty(navigator, 'clipboard', { value: (orig as any).clipboard, configurable: true }); vi.restoreAllMocks() })
  const clipboard = (writeText: () => Promise<void>) => Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

  it('says "Copied" only after the browser confirmed the copy', async () => {
    let finish!: () => void
    clipboard(() => new Promise<void>((r) => { finish = r }))
    render(<CopyCode code="K7PX42" />)
    fireEvent.click(screen.getByRole('button', { name: /copy the meeting code/i }))
    expect(screen.queryByText('Copied')).toBeNull()                                                 // not yet: the browser has not said so
    finish()
    await waitFor(() => expect(screen.getByText('Copied')).toBeTruthy())
  })
  it('never says "Copied" when copying fails, and tells them what to do instead', async () => {
    clipboard(() => Promise.reject(new Error('denied')))
    ;(document as any).execCommand = vi.fn(() => false)
    render(<CopyCode code="K7PX42" />)
    fireEvent.click(screen.getByRole('button', { name: /copy the meeting code/i }))
    await waitFor(() => expect(screen.getByText(/couldn't copy/i)).toBeTruthy())
    expect(screen.queryByText('Copied')).toBeNull()
  })
})
