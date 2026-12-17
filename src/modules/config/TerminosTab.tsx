import { useState } from 'react'
import { useTerminos, useGuardarTerminos } from '@/lib/queries'
import { Spinner } from '@/components/shared/Spinner'
import { useRiesgosFrecuentes, useGuardarRiesgosFrecuentes } from '@/lib/firmasRiesgo'

export function TerminosTab() {
  const { data: terminos, isLoading } = useTerminos()
  const guardar = useGuardarTerminos()
  const [texto, setTexto] = useState('')
  const [guardado, setGuardado] = useState(false)

  // Ajuste de estado durante el render en vez de useEffect.
  const [terminosSynced, setTerminosSynced] = useState(false)
  if (!terminosSynced && terminos !== undefined) {
    setTerminosSynced(true)
    setTexto(terminos)
  }

  async function handleGuardar() {
    await guardar.mutateAsync(texto)
    setGuardado(true)
    setTimeout(() => setGuardado(false), 2500)
  }

  if (isLoading) return <div className="flex justify-center py-16"><Spinner className="w-8 h-8" /></div>

  return (
    <div className="max-w-2xl space-y-4">
      <div className="bg-white rounded-xl border border-gray-200 p-5">
        <h3 className="text-sm font-bold text-gray-700 mb-1">Términos y condiciones</h3>
        <p className="text-xs text-gray-400 mb-4">Este texto se incluye en los correos y reportes de ingreso enviados al cliente.</p>
        <textarea
          value={texto}
          onChange={e => setTexto(e.target.value)}
          rows={14}
          placeholder="Ej: El taller no se responsabiliza por daños previos no declarados al momento del ingreso..."
          className="w-full border border-gray-200 rounded-xl px-4 py-3 text-base md:text-sm bg-gray-50 focus:outline-none focus:border-blue-400 resize-none"
        />
        <div className="flex items-center gap-3 mt-4">
          <button onClick={handleGuardar} disabled={guardar.isPending}
            className="px-5 py-2.5 bg-blue-600 text-white text-sm font-semibold rounded-xl hover:bg-blue-700 disabled:opacity-60 transition">
            {guardar.isPending ? 'Guardando…' : 'Guardar términos'}
          </button>
          {guardado && <span className="text-sm text-green-600 font-medium">✓ Guardado</span>}
        </div>
      </div>
      <RiesgosFrecuentes />
    </div>
  )
}

function RiesgosFrecuentes() {
  const { data: riesgos, isLoading } = useRiesgosFrecuentes()
  const guardar = useGuardarRiesgosFrecuentes()
  const [lista, setLista] = useState<string[]>([])
  const [nuevo, setNuevo] = useState('')
  const [guardado, setGuardado] = useState(false)

  const [synced, setSynced] = useState(false)
  if (!synced && riesgos !== undefined) {
    setSynced(true)
    setLista(riesgos)
  }

  function agregar() {
    const t = nuevo.trim()
    if (!t) return
    setLista(l => [...l, t])
    setNuevo('')
  }

  async function handleGuardar() {
    await guardar.mutateAsync(lista.map(r => r.trim()).filter(Boolean))
    setGuardado(true)
    setTimeout(() => setGuardado(false), 2500)
  }

  if (isLoading) return null

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5">
      <h3 className="text-sm font-bold text-gray-700 mb-1">Riesgos frecuentes</h3>
      <p className="text-xs text-gray-400 mb-4">
        Aparecen para marcar en cada orden al pedir la firma de riesgos al cliente. Escríbelos tal como quieres que el cliente los lea.
      </p>
      <div className="space-y-2">
        {lista.map((r, i) => (
          <div key={i} className="flex items-start gap-2">
            <textarea
              value={r}
              onChange={e => setLista(l => l.map((x, j) => (j === i ? e.target.value : x)))}
              rows={2}
              className="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-base md:text-sm bg-gray-50 focus:outline-none focus:border-blue-400 resize-none"
            />
            <button onClick={() => setLista(l => l.filter((_, j) => j !== i))}
              className="text-xs text-red-500 hover:underline font-medium mt-2">Quitar</button>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2 mt-3">
        <input
          value={nuevo}
          onChange={e => setNuevo(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') agregar() }}
          placeholder="Ej: La batería puede inflarse durante el proceso."
          className="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-base md:text-sm bg-gray-50 focus:outline-none focus:border-blue-400"
        />
        <button onClick={agregar} className="px-3 py-2 text-sm font-semibold text-blue-600 hover:bg-blue-50 rounded-lg">Agregar</button>
      </div>
      <div className="flex items-center gap-3 mt-4">
        <button onClick={handleGuardar} disabled={guardar.isPending}
          className="px-5 py-2.5 bg-blue-600 text-white text-sm font-semibold rounded-xl hover:bg-blue-700 disabled:opacity-60 transition">
          {guardar.isPending ? 'Guardando…' : 'Guardar riesgos'}
        </button>
        {guardado && <span className="text-sm text-green-600 font-medium">✓ Guardado</span>}
      </div>
    </div>
  )
}
