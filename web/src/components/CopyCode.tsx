import { formatCode } from '../lib/code'
import { useCopy } from '../lib/useCopy'
import { Check, Copy } from './Icon'

/** The join code, with a copy button that says "Copied" only after the browser confirmed the copy. */
export function CopyCode({ code }: { code: string }) {
  const { state, copy } = useCopy()
  return (
    <div className="flex flex-col items-center">
      <button type="button" onClick={() => void copy(formatCode(code))} aria-label={`Copy the meeting code ${formatCode(code)}`}
        className="flex items-center gap-3 rounded-2xl px-3 py-1 hover:bg-hover">
        <span className="tnum text-[28px] font-semibold tracking-[0.2em] text-ink">{formatCode(code)}</span>
        <span className="text-quiet">{state === 'copied' ? <Check /> : <Copy />}</span>
      </button>
      <p role="status" className="h-5 text-[13px] text-quiet">
        {state === 'copied' ? 'Copied' : state === 'failed' ? "Couldn't copy. Select the code and copy it." : ''}
      </p>
    </div>
  )
}
