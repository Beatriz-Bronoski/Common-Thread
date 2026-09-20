import QRCode from 'qrcode'
import { useEffect, useState } from 'react'

export function QRCodeSvg({ value, size = 168, label }: { value: string; size?: number; label: string }) {
  const [svg, setSvg] = useState('')
  useEffect(() => {
    let live = true
    QRCode.toString(value, { type: 'svg', margin: 0, color: { dark: '#212121', light: '#0000' }, errorCorrectionLevel: 'M' })
      .then((s) => { if (live) setSvg(s) })
      .catch(() => { if (live) setSvg('') })
    return () => { live = false }
  }, [value])
  return (
    <div role="img" aria-label={label} className="rounded-3xl bg-white p-4 shadow-[0_10px_30px_-12px_rgba(18,58,92,.25)]"
      style={{ width: size, height: size }}>
      <div className="h-full w-full [&>svg]:h-full [&>svg]:w-full" dangerouslySetInnerHTML={{ __html: svg }} />
    </div>
  )
}
