import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

export function SelectorRiesgos({ frecuentes, marcados, onMarcados, extra, onExtra }: {
  frecuentes: string[]
  marcados: string[]
  onMarcados: (m: string[]) => void
  extra: string
  onExtra: (v: string) => void
}) {
  return (
    <div className="space-y-2">
      <div className="space-y-1.5">
        {frecuentes.map(r => (
          <label key={r} className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
            <input type="checkbox" className="mt-0.5" checked={marcados.includes(r)}
              onChange={e => onMarcados(e.target.checked ? [...marcados, r] : marcados.filter(x => x !== r))} />
            <span>{r}</span>
          </label>
        ))}
      </div>
      <textarea value={extra} onChange={e => onExtra(e.target.value)} rows={2}
        placeholder="Otro riesgo para este caso (uno por línea)"
        className="w-full border border-gray-200 rounded-lg px-3 py-2 text-base md:text-sm bg-gray-50 focus:outline-none focus:border-blue-400 resize-none" />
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
