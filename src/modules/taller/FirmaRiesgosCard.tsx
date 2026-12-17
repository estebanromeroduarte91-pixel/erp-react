import { useState } from 'react'
import { useAuth } from '@/context/AuthContext'
import { useBodegas, useSeguimientoConfig } from '@/lib/queries'
import {
  useFirmaRiesgoDeOrden, useCrearFirmaRiesgo, useAnularFirmaRiesgo, useRiesgosFrecuentes,
  urlFirmaRiesgo, dispositivoLegible, riesgosElegidos,
} from '@/lib/firmasRiesgo'
import { SelectorRiesgos, AccionesLinkFirma } from './riesgosUi'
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
  // Si se reemplaza un link pedido en el ingreso, el nuevo también lo es: si
  // no, el correo de ingreso (que espera la firma) nunca saldría.
  const [conIngreso, setConIngreso] = useState(false)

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
    const riesgos = riesgosElegidos(marcados, extra)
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
        conIngreso,
      })
      setEditando(false)
    } catch (e) {
      setError('No se pudo crear el link: ' + (e as Error).message)
    }
  }

  if (isLoading) return null

  const titulo = <p className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Firma de riesgos</p>

  if (editando) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm space-y-3">
        {titulo}
        <SelectorRiesgos frecuentes={frecuentes} marcados={marcados} onMarcados={setMarcados} extra={extra} onExtra={setExtra} />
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
        <button onClick={() => { setConIngreso(false); abrirEditor() }}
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
          {firma.correo_enviado_en ? 'Copia enviada al cliente por correo.' : 'Enviando la copia por correo…'}
        </p>
      </div>
    )
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm space-y-2">
      {titulo}
      <div className="px-3 py-2.5 rounded-xl bg-amber-50 border border-amber-200">
        <p className="text-xs font-semibold text-amber-800">Firma pendiente</p>
        <p className="text-[10px] text-amber-600 mt-0.5">
          {firma.riesgos.length} riesgo{firma.riesgos.length === 1 ? '' : 's'} · creado {fechaHora(firma.creado_en)}
        </p>
        {firma.con_ingreso && (
          <p className="text-[10px] text-amber-700 mt-1">El correo de ingreso se envía cuando el cliente firme.</p>
        )}
      </div>
      <AccionesLinkFirma link={urlFirmaRiesgo(firma.token)} tel={orden.tel} nombre={orden.nombre} modelo={orden.modelo} />
      <button
        onClick={async () => {
          await anular.mutateAsync({ token: firma.token, ordenId: orden.id })
          setConIngreso(firma.con_ingreso)
          abrirEditor(firma.riesgos)
        }}
        disabled={anular.isPending}
        className="w-full text-[11px] text-gray-500 hover:text-gray-700 underline">
        Cambiar riesgos (anula este link)
      </button>
    </div>
  )
}
