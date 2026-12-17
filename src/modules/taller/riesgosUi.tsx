import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'

export function SelectorRiesgos({ frecuentes, marcados, onMarcados, extra, onExtra }: {
  frecuentes: string[]
  marcados: string[]
  onMarcados: (m: string[]) => void
  extra: string
  onExtra: (v: string) => void
}) {
  // El "otro riesgo" crece con el texto: una línea por riesgo, sin caja aparte.
  const extraRef = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const t = extraRef.current
    if (!t) return
    t.style.height = 'auto'
    t.style.height = `${t.scrollHeight}px`
  }, [extra])

  return (
    <div className="border border-gray-200 rounded-xl overflow-hidden divide-y divide-gray-100 bg-white">
      {frecuentes.map(r => {
        const on = marcados.includes(r)
        return (
          <label key={r}
            className={`flex items-start gap-3 px-3.5 py-2.5 text-sm cursor-pointer transition-colors ${on ? 'bg-amber-50 text-gray-800' : 'text-gray-700 hover:bg-gray-50'}`}>
            <input type="checkbox" className="sr-only peer" checked={on}
              onChange={e => onMarcados(e.target.checked ? [...marcados, r] : marcados.filter(x => x !== r))} />
            <span aria-hidden="true"
              className={`mt-px flex-none w-[18px] h-[18px] rounded-full border-[1.5px] flex items-center justify-center transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-amber-300 ${on ? 'bg-amber-500 border-amber-500' : 'border-gray-300 bg-white'}`}>
              {on && (
                <svg className="w-2.5 h-2.5 text-white" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2.5 6.2l2.3 2.3 4.7-5" />
                </svg>
              )}
            </span>
            <span className="leading-snug">{r}</span>
          </label>
        )
      })}
      <div className="flex items-start gap-3 px-3.5 py-2.5">
        <svg aria-hidden="true" className="mt-0.5 flex-none w-[18px] h-[18px] text-gray-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
          <path d="M12 6v12M6 12h12" />
        </svg>
        <textarea ref={extraRef} value={extra} onChange={e => onExtra(e.target.value)} rows={1}
          placeholder="Otro riesgo para este caso…"
          aria-label="Otro riesgo para este caso (uno por línea)"
          className="flex-1 min-w-0 p-0 border-0 bg-transparent text-base md:text-sm leading-snug text-gray-800 placeholder:text-gray-400 focus:outline-none focus:ring-0 resize-none overflow-hidden" />
      </div>
    </div>
  )
}

// Las formas de llegar al link de firma. "Firmar aquí" abre la página en este
// mismo equipo, para cuando el cliente está en el mesón y firma en la tablet o
// el celular del local.
export function AccionesLinkFirma({ link, tel, nombre, modelo, qrVisible = false }: {
  link: string
  tel?: string
  nombre?: string
  modelo?: string
  qrVisible?: boolean
}) {
  const [qr, setQr] = useState<string | null>(null)
  const [mostrarQr, setMostrarQr] = useState(qrVisible)
  const [copiado, setCopiado] = useState(false)

  useEffect(() => {
    let vivo = true
    void QRCode.toDataURL(link, { width: 240, margin: 1 }).then(url => { if (vivo) setQr(url) })
    return () => { vivo = false }
  }, [link])

  function whatsapp() {
    const digitos = (tel ?? '').replace(/\D/g, '')
    const telWa = digitos.startsWith('56') ? digitos : '56' + digitos
    const msg = `Hola ${nombre ?? ''}, antes de reparar tu ${modelo || 'equipo'} necesitamos que revises y aceptes los riesgos de la reparación. Puedes firmar aquí: ${link}`
    window.open(`https://wa.me/${telWa}?text=${encodeURIComponent(msg)}`, '_blank')
  }

  async function copiar() {
    await navigator.clipboard.writeText(link)
    setCopiado(true)
    setTimeout(() => setCopiado(false), 2000)
  }

  const boton = 'py-2 text-xs font-medium rounded-lg border transition'
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-1.5">
        <button onClick={() => window.open(link, '_blank')}
          className={`${boton} text-blue-800 bg-blue-50 border-blue-200 hover:bg-blue-100`}>Firmar aquí</button>
        <button onClick={whatsapp} disabled={!tel} title={tel ? '' : 'La orden no tiene teléfono'}
          className={`${boton} text-green-800 bg-green-50 border-green-200 hover:bg-green-100 disabled:opacity-50`}>WhatsApp</button>
        <button onClick={() => setMostrarQr(v => !v)}
          className={`${boton} text-gray-700 bg-gray-50 border-gray-200 hover:bg-gray-100`}>{mostrarQr ? 'Ocultar QR' : 'QR'}</button>
        <button onClick={() => void copiar()}
          className={`${boton} text-gray-700 bg-gray-50 border-gray-200 hover:bg-gray-100`}>{copiado ? 'Copiado ✓' : 'Copiar link'}</button>
      </div>
      {mostrarQr && qr && (
        <div className="text-center">
          <img src={qr} alt="QR para firmar" className="mx-auto w-48 h-48" />
          <p className="text-[11px] text-gray-500">El cliente lo escanea con su celular y firma.</p>
        </div>
      )}
    </div>
  )
}
