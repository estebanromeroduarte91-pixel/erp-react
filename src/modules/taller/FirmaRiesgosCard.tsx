import { useState } from 'react'
import QRCode from 'qrcode'
import { useAuth } from '@/context/AuthContext'
import { useBodegas, useSeguimientoConfig } from '@/lib/queries'
import {
  useFirmaRiesgoDeOrden, useCrearFirmaRiesgo, useAnularFirmaRiesgo, useRiesgosFrecuentes,
  urlFirmaRiesgo, dispositivoLegible,
} from '@/lib/firmasRiesgo'
import type { Orden } from '@/types'

function fechaHora(iso: string) {
  return new Date(iso).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
}

export function FirmaRiesgosCard({ orden }: { orden: Orden }) {
  const { empresaNombre } = useAuth()
  const { data: segCfg } = useSeguimientoConfig()
  const { data: bodegas = [] } = useBodegas()
  const { data: firma, isLoading } = useFirmaRiesgoDeOrden(orden.id)
  const { data: frecuentes = [] } = useRiesgosFrecuentes()
  const crear = useCrearFirmaRiesgo()
  const anular = useAnularFirmaRiesgo()

  const [editando, setEditando] = useState(false)
  const [marcados, setMarcados] = useState<string[]>([])
  const [extra, setExtra] = useState('')
  const [error, setError] = useState('')
  const [qr, setQr] = useState<string | null>(null)
  const [copiado, setCopiado] = useState(false)

  const cliente = `${orden.nombre ?? ''} ${orden.apellido ?? ''}`.trim()

  function abrirEditor(previos?: string[]) {
    // Si el equipo llegó mojado, ese riesgo viene marcado de entrada.
    const sugeridos = previos ?? (orden.checkMojado ? frecuentes.filter(r => /mojad/i.test(r)) : [])
    setMarcados(sugeridos.filter(r => frecuentes.includes(r)))
    setExtra((previos ?? []).filter(r => !frecuentes.includes(r)).join('\n'))
    setError('')
    setEditando(true)
  }

  async function crearLink() {
    const riesgos = [...marcados, ...extra.split('\n').map(s => s.trim()).filter(Boolean)]
    if (riesgos.length === 0) { setError('Marca o escribe al menos un riesgo.'); return }
    const branch = bodegas.find(b => b.id === orden.branchId)
    try {
      await crear.mutateAsync({
        ordenId: orden.id,
        ordenNum: String(orden.num ?? ''),
        cliente,
        rut: orden.rut ?? '',
        equipo: orden.modelo ?? '',
        trabajo: orden.trabajo ?? '',
        taller: empresaNombre || 'el taller',
        sucursal: branch?.nombre ?? branch?.name ?? '',
        logoUrl: segCfg?.logoUrl ?? '',
        riesgos,
      })
      setEditando(false)
      setQr(null)
    } catch (e) {
      setError('No se pudo crear el link: ' + (e as Error).message)
    }
  }

  async function mostrarQr(link: string) {
    if (qr) { setQr(null); return }
    setQr(await QRCode.toDataURL(link, { width: 220, margin: 1 }))
  }

  function whatsapp(link: string) {
    const tel = (orden.tel ?? '').replace(/\D/g, '')
    const telWa = tel.startsWith('56') ? tel : '56' + tel
    const msg = `Hola ${orden.nombre ?? ''}, antes de reparar tu ${orden.modelo ?? 'equipo'} necesitamos que revises y aceptes los riesgos de la reparación. Puedes firmar aquí: ${link}`
    window.open(`https://wa.me/${telWa}?text=${encodeURIComponent(msg)}`, '_blank')
  }

  async function copiar(link: string) {
    await navigator.clipboard.writeText(link)
    setCopiado(true)
    setTimeout(() => setCopiado(false), 2000)
  }

  if (isLoading) return null

  const titulo = <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Firma de riesgos</p>

  if (editando) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm space-y-3">
        {titulo}
        <div className="space-y-1.5">
          {frecuentes.map(r => (
            <label key={r} className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
              <input type="checkbox" className="mt-0.5" checked={marcados.includes(r)}
                onChange={e => setMarcados(m => (e.target.checked ? [...m, r] : m.filter(x => x !== r)))} />
              <span>{r}</span>
            </label>
          ))}
        </div>
        <textarea value={extra} onChange={e => setExtra(e.target.value)} rows={2}
          placeholder="Otro riesgo para este caso (uno por línea)"
          className="w-full border border-gray-200 rounded-lg px-3 py-2 text-base md:text-sm bg-gray-50 focus:outline-none focus:border-blue-400 resize-none" />
        {!orden.rut && (
          <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
            La orden no tiene RUT del cliente. La firma igual sirve, pero tiene más respaldo con el RUT: agrégalo editando la orden.
          </p>
        )}
        {error && <p className="text-xs text-red-600">{error}</p>}
        <div className="flex gap-2">
          <button onClick={() => setEditando(false)}
            className="flex-1 py-2 text-sm text-gray-600 border border-gray-200 rounded-xl hover:bg-gray-50">Cancelar</button>
          <button onClick={() => void crearLink()} disabled={crear.isPending}
            className="flex-1 py-2 text-sm font-semibold text-white bg-blue-600 rounded-xl hover:bg-blue-700 disabled:opacity-60">
            {crear.isPending ? 'Creando…' : 'Crear link de firma'}
          </button>
        </div>
      </div>
    )
  }

  if (!firma) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm space-y-2">
        {titulo}
        <button onClick={() => abrirEditor()}
          className="w-full py-2.5 text-sm font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl hover:bg-amber-100 transition">
          Pedir firma de riesgos
        </button>
      </div>
    )
  }

  if (firma.estado === 'firmado') {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm space-y-2">
        {titulo}
        <div className="px-3 py-2.5 rounded-xl bg-green-50 border border-green-200">
          <p className="text-xs font-semibold text-green-800">✓ Riesgos aceptados</p>
          <p className="text-[11px] text-green-700 mt-0.5">
            {firma.cliente}{firma.rut ? ` · RUT ${firma.rut}` : ''}
          </p>
          {firma.firmado_en && (
            <p className="text-[10px] text-green-600 mt-0.5">
              {fechaHora(firma.firmado_en)}{firma.firma_user_agent ? ` · ${dispositivoLegible(firma.firma_user_agent)}` : ''}
            </p>
          )}
        </div>
        <ul className="list-disc pl-4 text-xs text-gray-600 space-y-0.5">
          {firma.riesgos.map(r => <li key={r}>{r}</li>)}
        </ul>
        {firma.firma && (
          <img src={firma.firma} alt="Firma del cliente" className="w-full max-h-24 object-contain border border-gray-100 rounded-lg bg-white" />
        )}
        <p className="text-[10px] text-gray-400">
          {firma.correo_enviado_en ? 'Copia enviada al cliente por correo.' : 'La copia por correo se envía en unos minutos.'}
        </p>
      </div>
    )
  }

  const link = urlFirmaRiesgo(firma.token)
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm space-y-2">
      {titulo}
      <div className="px-3 py-2.5 rounded-xl bg-amber-50 border border-amber-200">
        <p className="text-xs font-semibold text-amber-800">Firma pendiente</p>
        <p className="text-[10px] text-amber-600 mt-0.5">
          {firma.riesgos.length} riesgo{firma.riesgos.length === 1 ? '' : 's'} · creado {fechaHora(firma.creado_en)}
        </p>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        <button onClick={() => whatsapp(link)} disabled={!orden.tel} title={orden.tel ? '' : 'La orden no tiene teléfono'}
          className="py-2 text-xs font-medium text-green-800 bg-green-50 border border-green-200 rounded-lg hover:bg-green-100 disabled:opacity-50">WhatsApp</button>
        <button onClick={() => void mostrarQr(link)}
          className="py-2 text-xs font-medium text-gray-700 bg-gray-50 border border-gray-200 rounded-lg hover:bg-gray-100">{qr ? 'Ocultar QR' : 'QR'}</button>
        <button onClick={() => void copiar(link)}
          className="py-2 text-xs font-medium text-gray-700 bg-gray-50 border border-gray-200 rounded-lg hover:bg-gray-100">{copiado ? 'Copiado ✓' : 'Copiar link'}</button>
      </div>
      {qr && (
        <div className="text-center">
          <img src={qr} alt="QR para firmar" className="mx-auto w-44 h-44" />
          <p className="text-[11px] text-gray-500">El cliente lo escanea con su celular y firma.</p>
        </div>
      )}
      <button
        onClick={async () => { await anular.mutateAsync({ token: firma.token, ordenId: orden.id }); abrirEditor(firma.riesgos) }}
        disabled={anular.isPending}
        className="w-full text-[11px] text-gray-500 hover:text-gray-700 underline">
        Cambiar riesgos (anula este link)
      </button>
    </div>
  )
}
