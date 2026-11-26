import { useState, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { useGastos, useCrearGasto, useActualizarGasto, useEliminarGasto, useGastoCats, useGuardarGastoCats, useBodegas, useUserProfiles, useGastoCategoriaConfig, useGastoComportamientoConfig } from '@/lib/queries'
import { separarIva } from '@/lib/metricas'
import { GASTO_GENERAL_ID } from '@/lib/gastos'
import {
  NATURALEZAS, bodegaAlCambiarNaturaleza, errorDeClasificacion, naturalezaEfectiva, naturalezaSugerida,
  type ConfigNaturaleza,
} from '@/lib/naturalezaGasto'
import {
  COMPORTAMIENTOS, comportamientoEfectivo, comportamientoSugerido,
  type ConfigComportamiento,
} from '@/lib/comportamientoGasto'
import { Spinner } from '@/components/shared/Spinner'
import { capFirst } from '@/lib/formatters'
import { describirError } from '@/lib/errorUtils'
import { coincideAsignacion, esVarianteAsignacion, normalizarAsignacion, SIN_ASIGNACION } from '@/lib/gastoFiltros'
import type { Gasto, GastoCat, Bodega, NaturalezaGasto, ComportamientoGasto } from '@/types'

function uid() { return Math.random().toString(36).slice(2) + Date.now().toString(36) }
function today() { return new Date().toISOString().split('T')[0] }
function fmt(n: number) { return '$' + Math.round(n).toLocaleString('es-CL') }
function mesActual() { return today().slice(0, 7) }
// Normaliza para comparar subcategorías: sin tildes, minúsculas, espacios colapsados.
const normalizar = normalizarAsignacion

// ¿"a" y "b" (ya normalizados) son la misma variante? Igual, o una es prefijo
// de la otra respetando límite de palabra — así "enrique" unifica con
// "enrique caramaro" pero "ana" no unifica con "anastasia".
function esVariante(a: string, b: string) {
  return esVarianteAsignacion(a, b)
}

// Agrupa subcategorías crudas tratando variantes (mayúsculas/tildes/nombre
// incompleto) como una sola — se muestra la forma más larga/completa vista
// como nombre canónico. Devuelve un Map(forma normalizada más larga -> display).
function unificarSubcategorias(raws: string[]): Map<string, string> {
  const grupos: { norm: string; display: string }[] = []
  for (const raw of raws) {
    const n = normalizar(raw)
    if (!n) continue
    const grupo = grupos.find(g => esVariante(g.norm, n))
    if (!grupo) grupos.push({ norm: n, display: raw })
    else if (n.length > grupo.norm.length) { grupo.norm = n; grupo.display = raw }
  }
  const map = new Map<string, string>()
  grupos.forEach(g => map.set(g.norm, g.display))
  return map
}

// Busca a qué grupo canónico corresponde un texto escrito (aunque sea una
// variante parcial no vista exactamente antes, ej. "Enrique C" con el grupo
// canónico ya siendo "Enrique Caramaro").
function buscarCanonico(grupos: Map<string, string> | undefined, texto: string): string | undefined {
  if (!grupos) return undefined
  const n = normalizar(texto)
  if (!n) return undefined
  for (const [gn, display] of grupos) {
    if (esVariante(gn, n)) return n.length > gn.length ? texto.trim() : display
  }
  return undefined
}

function fmtFecha(f: string) {
  if (!f) return '—'
  const [y, m, d] = f.split('-')
  const meses = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic']
  return `${+d} ${meses[+m - 1]} ${y}`
}

// Sin sugerencias (tabla no disponible o aún cargando): el formulario parte en 'tienda'.
const SIN_CONFIG: ConfigNaturaleza = new Map()
const SIN_CONFIG_COMPORTAMIENTO: ConfigComportamiento = new Map()
const METODOS = ['Efectivo', 'Transferencia', 'Tarjeta', 'Crédito', 'Cheque']
type PeriodoGasto = 'hoy' | 'mes' | 'año' | 'rango' | 'todo'

function inicioAno() { return `${today().slice(0, 4)}-01-01` }

const PERIODO_GASTO_LABEL: Record<PeriodoGasto, string> = {
  hoy: 'Hoy',
  mes: 'Este mes',
  año: 'Este año',
  rango: 'Rango de fechas',
  todo: 'Todo el histórico',
}

export function GastosTab() {
  const { data: gastos, isLoading } = useGastos()
  const { data: bodegas } = useBodegas()
  const { data: usuarios = [] } = useUserProfiles()
  const { data: cats } = useGastoCats()
  const { data: configNaturaleza } = useGastoCategoriaConfig()
  const { data: configComportamiento } = useGastoComportamientoConfig()
  const crearGasto = useCrearGasto()
  const actualizarGasto = useActualizarGasto()
  const eliminarGasto = useEliminarGasto()

  const guardarCats = useGuardarGastoCats()
  const [busqueda, setBusqueda] = useState('')
  const [filtroCat, setFiltroCat] = useState<string | null>(null)
  const [filtroAsignado, setFiltroAsignado] = useState<{ categoria: string; clave: string; nombre: string } | null>(null)
  const [periodo, setPeriodo] = useState<PeriodoGasto>('mes')
  const [desdePersonalizado, setDesdePersonalizado] = useState(`${mesActual()}-01`)
  const [hastaPersonalizado, setHastaPersonalizado] = useState(today())
  const [modalOpen, setModalOpen] = useState(false)
  const [editando, setEditando] = useState<Gasto | null>(null)
  const listaRef = useRef<HTMLDivElement>(null)

  // Deep-link desde Estadísticas → Cierres: ?abrir=<id de gasto> abre su
  // edición (para completar la categoría o la sucursal que faltan).
  const [searchParams, setSearchParams] = useSearchParams()
  const [abrirSynced, setAbrirSynced] = useState(false)
  const abrirParam = searchParams.get('abrir')
  if (!abrirSynced && abrirParam && gastos) {
    setAbrirSynced(true)
    const g = gastos.find(x => x.id === abrirParam)
    if (g) { setEditando(g); setModalOpen(true) }
    const next = new URLSearchParams(searchParams)
    next.delete('abrir')
    setSearchParams(next, { replace: true })
  }

  // Drag & drop de pills. `dragIdx` afecta el render (resalta el destino), así
  // que es estado real, no un ref — leerlo durante el render no está permitido para refs.
  const [dragIdx, setDragIdx] = useState<number | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)

  function onDragStart(i: number) { setDragIdx(i) }
  function onDragEnter(i: number) { setDragOver(i) }
  function onDragEnd() {
    const from = dragIdx
    if (from === null || dragOver === null || from === dragOver) {
      setDragIdx(null); setDragOver(null); return
    }
    const next = [...(cats ?? [])]
    const [moved] = next.splice(from, 1)
    next.splice(dragOver, 0, moved)
    guardarCats.mutateAsync(next)
    setDragIdx(null); setDragOver(null)
  }

  const catMap = useMemo(() => {
    const m: Record<string, GastoCat> = {}
    ;(cats ?? []).forEach(c => { m[c.nombre] = c })
    return m
  }, [cats])

  // Subcategorías canónicas por categoría (forma normalizada -> nombre a mostrar),
  // derivadas de los gastos existentes. Sirve para autocompletar y unificar duplicados
  // (incluyendo variantes por nombre incompleto, ej. "Enrique" / "Enrique Caramaro").
  const subcatsPorCat = useMemo(() => {
    const crudasPorCat: Record<string, string[]> = {}
    ;(gastos ?? []).forEach(g => {
      const sub = (g.subcategoria ?? '').trim()
      if (!sub) return
      const cat = g.categoria ?? ''
      ;(crudasPorCat[cat] ??= []).push(sub)
    })
    const m: Record<string, Map<string, string>> = {}
    for (const cat in crudasPorCat) m[cat] = unificarSubcategorias(crudasPorCat[cat])
    return m
  }, [gastos])

  const rango = useMemo(() => {
    if (periodo === 'hoy') return { desde: today(), hasta: today() }
    if (periodo === 'mes') return { desde: `${mesActual()}-01`, hasta: today() }
    if (periodo === 'año') return { desde: inicioAno(), hasta: today() }
    if (periodo === 'todo') return { desde: '', hasta: '' }
    return desdePersonalizado <= hastaPersonalizado
      ? { desde: desdePersonalizado, hasta: hastaPersonalizado }
      : { desde: hastaPersonalizado, hasta: desdePersonalizado }
  }, [periodo, desdePersonalizado, hastaPersonalizado])

  // Una sola fuente para los KPIs, el resumen y la lista: ningún total puede
  // incorporar gastos fuera de las fechas visibles en pantalla.
  const gastosDelPeriodo = useMemo(() => (gastos ?? []).filter(g =>
    (!rango.desde || g.fecha >= rango.desde) && (!rango.hasta || g.fecha <= rango.hasta)
  ), [gastos, rango])

  const lista = useMemo(() => {
    let arr = [...gastosDelPeriodo].sort((a, b) => (b.fecha ?? '').localeCompare(a.fecha ?? ''))
    if (filtroCat) arr = arr.filter(g => g.categoria === filtroCat)
    if (filtroAsignado) {
      arr = arr.filter(g =>
        g.categoria === filtroAsignado.categoria && coincideAsignacion(g.subcategoria, filtroAsignado),
      )
    }
    if (busqueda.trim()) {
      const q = busqueda.toLowerCase()
      arr = arr.filter(g =>
        g.descripcion.toLowerCase().includes(q) ||
        (g.categoria ?? '').toLowerCase().includes(q) ||
        (g.subcategoria ?? '').toLowerCase().includes(q),
      )
    }
    return arr
  }, [gastosDelPeriodo, filtroCat, filtroAsignado, busqueda])

  const totalPeriodo = useMemo(() => gastosDelPeriodo.reduce((s, g) => s + (+g.monto || 0), 0), [gastosDelPeriodo])
  const totalMostrado = lista.reduce((s, g) => s + (+g.monto || 0), 0)

  // Agrupar por fecha
  const grupos = useMemo(() => {
    const m: Record<string, Gasto[]> = {}
    lista.forEach(g => {
      const f = g.fecha || 'sin-fecha'
      if (!m[f]) m[f] = []
      m[f].push(g)
    })
    return Object.entries(m)
  }, [lista])

  // Resumen por categoría → subcategoría (unificando variantes por normalización).
  // Respeta la búsqueda pero muestra todas las categorías (independiente del pill).
  const [expandidas, setExpandidas] = useState<Set<string>>(new Set())
  const resumen = useMemo(() => {
    const q = busqueda.trim().toLowerCase()
    const base = gastosDelPeriodo.filter(g => !q ||
      g.descripcion.toLowerCase().includes(q) ||
      (g.categoria ?? '').toLowerCase().includes(q) ||
      (g.subcategoria ?? '').toLowerCase().includes(q))
    const byCat: Record<string, { total: number; subs: Record<string, { clave: string; nombre: string; monto: number }> }> = {}
    base.forEach(g => {
      const cat = g.categoria || 'Sin categoría'
      const monto = +g.monto || 0
      ;(byCat[cat] ??= { total: 0, subs: {} })
      byCat[cat].total += monto
      const raw = (g.subcategoria ?? '').trim()
      const canon = raw ? (buscarCanonico(subcatsPorCat[g.categoria ?? ''], raw) ?? raw) : undefined
      const key = canon ? normalizar(canon) : SIN_ASIGNACION
      const nombre = canon || 'Sin subcategoría'
      ;(byCat[cat].subs[key] ??= { clave: key, nombre, monto: 0 }).monto += monto
    })
    return Object.entries(byCat)
      .map(([cat, d]) => ({ cat, total: d.total, subs: Object.values(d.subs).sort((a, b) => b.monto - a.monto) }))
      .sort((a, b) => b.total - a.total)
  }, [gastosDelPeriodo, busqueda, subcatsPorCat])

  async function eliminar(g: Gasto) {
    if (!confirm(`¿Eliminar "${g.descripcion}"?`)) return
    await eliminarGasto.mutateAsync(g.id)
  }

  function abrirNuevo() { setEditando(null); setModalOpen(true) }
  function abrirEditar(g: Gasto) { setEditando(g); setModalOpen(true) }

  if (isLoading) return <div className="flex justify-center py-16"><Spinner className="w-8 h-8" /></div>

  return (
    <div>
      {/* KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-5">
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-semibold text-gray-400 uppercase mb-1">Gasto del período</p>
          <p className="text-2xl font-extrabold text-gray-900">{fmt(totalPeriodo)}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-semibold text-gray-400 uppercase mb-1">Total registros</p>
          <p className="text-2xl font-extrabold text-gray-900">{gastosDelPeriodo.length}</p>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 p-4">
          <p className="text-xs font-semibold text-gray-400 uppercase mb-1">Mostrando</p>
          <p className="text-2xl font-extrabold text-gray-900">{fmt(totalMostrado)}</p>
        </div>
      </div>

      {/* Filtros */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 mb-4 flex flex-wrap gap-3 items-center">
        <div className="flex flex-wrap gap-2 items-center">
          <select value={periodo} onChange={e => setPeriodo(e.target.value as PeriodoGasto)}
            className="text-sm border border-gray-200 rounded-lg bg-gray-50 px-3 py-2 focus:outline-none focus:border-blue-400">
            {(Object.keys(PERIODO_GASTO_LABEL) as PeriodoGasto[]).map(p => <option key={p} value={p}>{PERIODO_GASTO_LABEL[p]}</option>)}
          </select>
          {periodo === 'rango' && <>
            <input type="date" value={desdePersonalizado} max={hastaPersonalizado} onChange={e => setDesdePersonalizado(e.target.value)}
              aria-label="Fecha inicial" className="text-sm border border-gray-200 rounded-lg bg-gray-50 px-3 py-2 focus:outline-none focus:border-blue-400" />
            <input type="date" value={hastaPersonalizado} min={desdePersonalizado} onChange={e => setHastaPersonalizado(e.target.value)}
              aria-label="Fecha final" className="text-sm border border-gray-200 rounded-lg bg-gray-50 px-3 py-2 focus:outline-none focus:border-blue-400" />
          </>}
        </div>
        <div className="relative flex-1 min-w-48">
          <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400"
            fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input value={busqueda} onChange={e => setBusqueda(e.target.value)}
            placeholder="Buscar gasto..."
            className="w-full pl-9 pr-3 py-2 text-base md:text-sm border border-gray-200 rounded-lg bg-gray-50 focus:outline-none focus:border-blue-400" />
        </div>
        <button onClick={abrirNuevo}
          className="flex items-center gap-2 bg-blue-600 text-white text-sm font-semibold px-4 py-2 rounded-lg hover:bg-blue-700 transition">
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
          </svg>
          Nuevo gasto
        </button>
        {filtroAsignado && (
          <button
            type="button"
            onClick={() => setFiltroAsignado(null)}
            className="flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
            title="Quitar filtro por persona"
          >
            Asignado a: {filtroAsignado.nombre}
            <span aria-hidden="true" className="text-base leading-none">×</span>
          </button>
        )}
      </div>

      {/* Resumen por categoría (expandible) */}
      {resumen.length > 0 && (
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden mb-4">
          <div className="px-4 py-2.5 border-b border-gray-100">
            <h3 className="text-sm font-bold text-gray-800">Resumen por categoría</h3>
            <p className="text-xs text-gray-400">{rango.desde && rango.hasta ? `${fmtFecha(rango.desde)} al ${fmtFecha(rango.hasta)} · ` : ''}Abre una categoría y pulsa una persona para ver sus gastos</p>
          </div>
          {resumen.map(r => {
            const abierta = expandidas.has(r.cat)
            const color = catMap[r.cat]?.color ?? '#9ca3af'
            return (
              <div key={r.cat} className="border-b border-gray-50 last:border-b-0">
                <button
                  onClick={() => setExpandidas(prev => {
                    const n = new Set(prev)
                    if (n.has(r.cat)) n.delete(r.cat); else n.add(r.cat)
                    return n
                  })}
                  className="w-full flex items-center gap-2.5 px-4 py-3 hover:bg-gray-50 transition text-left">
                  <svg className={`w-4 h-4 text-gray-400 transition-transform ${abierta ? 'rotate-90' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" /></svg>
                  <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ background: color }} />
                  <span className="text-sm font-bold text-gray-800">{r.cat}</span>
                  <span className="ml-auto text-sm font-extrabold text-gray-900">{fmt(r.total)}</span>
                </button>
                {abierta && (
                  <div className="bg-gray-50 border-t border-gray-100 px-4 py-3 pl-11 space-y-3">
                    {r.subs.map((s, i) => {
                      const pct = r.total > 0 ? Math.round((s.monto / r.total) * 100) : 0
                      return (
                        <button
                          type="button"
                          key={s.clave || i}
                          onClick={() => {
                            setFiltroCat(r.cat)
                            setFiltroAsignado({ categoria: r.cat, clave: s.clave, nombre: s.nombre })
                            requestAnimationFrame(() => listaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
                          }}
                          className={`block w-full rounded-lg p-1.5 text-left transition hover:bg-white ${filtroAsignado?.categoria === r.cat && filtroAsignado.clave === s.clave ? 'bg-white ring-1 ring-blue-200' : ''}`}
                          aria-label={`Ver gastos asignados a ${s.nombre}`}
                        >
                          <div className="flex items-center gap-2 mb-1">
                            <span className="text-sm font-semibold text-gray-700">{s.nombre}</span>
                            <span className="text-xs text-gray-400">{pct}%</span>
                            <span className="ml-auto text-sm font-bold text-gray-800">{fmt(s.monto)}</span>
                          </div>
                          <div className="h-1.5 bg-gray-200 rounded overflow-hidden">
                            <div className="h-1.5 rounded" style={{ width: `${pct}%`, background: color }} />
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Pills de categorías (arrastrables) */}
      {(cats ?? []).length > 0 && (
        <div className="flex flex-wrap gap-2 mb-4">
          <button
            onClick={() => { setFiltroCat(null); setFiltroAsignado(null) }}
            className={['px-3 py-1 rounded-full text-xs font-semibold border transition',
              filtroCat === null ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-gray-500 border-gray-200 hover:border-gray-400'].join(' ')}>
            Todas
          </button>
          {(cats ?? []).map((c, i) => (
            <button
              key={c.id}
              draggable
              onDragStart={() => onDragStart(i)}
              onDragEnter={() => onDragEnter(i)}
              onDragOver={e => e.preventDefault()}
              onDragEnd={onDragEnd}
              onClick={() => { setFiltroCat(filtroCat === c.nombre ? null : c.nombre); setFiltroAsignado(null) }}
              className={['px-3 py-1 rounded-full text-xs font-semibold border transition flex items-center gap-1.5 cursor-grab active:cursor-grabbing select-none',
                filtroCat === c.nombre ? 'text-white border-transparent' : 'bg-white text-gray-600 border-gray-200 hover:border-gray-400',
                dragOver === i && dragIdx !== i ? 'ring-2 ring-offset-1 ring-blue-400 scale-105' : '',
              ].join(' ')}
              style={filtroCat === c.nombre ? { background: c.color, borderColor: c.color } : {}}>
              <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: c.color }} />
              {c.nombre}
            </button>
          ))}
        </div>
      )}

      {/* Lista agrupada por fecha */}
      <div ref={listaRef} className="bg-white rounded-xl border border-gray-200 overflow-hidden scroll-mt-4">
        {grupos.length === 0 ? (
          <p className="text-center text-sm text-gray-400 py-16">
            {busqueda || filtroCat || filtroAsignado ? 'Sin resultados' : 'No hay gastos registrados'}
          </p>
        ) : (
          <>
            {grupos.map(([fecha, rows]) => (
              <div key={fecha}>
                <div className="flex justify-between items-center px-4 py-2 bg-gray-50 border-b border-gray-100">
                  <span className="text-xs font-bold text-gray-400 uppercase tracking-wide">{fmtFecha(fecha)}</span>
                  <span className="text-xs font-bold text-gray-700">{fmt(rows.reduce((s, g) => s + (+g.monto || 0), 0))}</span>
                </div>
                {rows.map(g => {
                  const cat = catMap[g.categoria ?? '']
                  return (
                    <div key={g.id}
                      className="flex items-center gap-3 px-4 py-3 border-b border-gray-50 hover:bg-gray-50 transition-colors group">
                      <div className="w-8 h-8 rounded-lg flex-shrink-0 flex items-center justify-center"
                        style={{ background: cat ? cat.color + '22' : '#f3f4f6' }}>
                        <span className="text-sm" style={{ color: cat?.color ?? '#9ca3af' }}>●</span>
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold truncate" style={{ color: cat?.color ?? '#6b7280' }}>{g.categoria ?? 'Sin categoría'}</p>
                        <p className="text-xs text-gray-400 truncate">
                          {g.descripcion && <span>{g.descripcion}</span>}
                          {g.subcategoria && <span className="ml-1 text-gray-300">· {g.subcategoria}</span>}
                          {g.metodo && <span className="ml-1 text-gray-300">· {g.metodo}</span>}
                        </p>
                        {['tienda', 'corporativo'].includes(naturalezaEfectiva(g, configNaturaleza ?? SIN_CONFIG)) && (
                          <span className={`mt-1 inline-flex rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                            comportamientoEfectivo(g, configComportamiento ?? SIN_CONFIG_COMPORTAMIENTO) === 'variable'
                              ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600'
                          }`}>
                            {comportamientoEfectivo(g, configComportamiento ?? SIN_CONFIG_COMPORTAMIENTO) === 'variable' ? 'Variable' : 'Fijo'}
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-bold text-gray-900 flex-shrink-0">{fmt(+g.monto || 0)}</p>
                      <div className="flex gap-1 md:opacity-0 md:group-hover:opacity-100 transition-opacity">
                        <button onClick={() => abrirEditar(g)} className="text-xs text-blue-600 hover:underline font-medium px-1">Editar</button>
                        <button onClick={() => eliminar(g)} className="text-xs text-red-500 hover:underline font-medium px-1">Eliminar</button>
                      </div>
                    </div>
                  )
                })}
              </div>
            ))}
            <div className="flex justify-end items-center gap-2 px-4 py-3 border-t border-gray-100">
              <span className="text-xs font-bold text-gray-400 uppercase">Total mostrado</span>
              <span className="text-base font-extrabold text-gray-900">{fmt(totalMostrado)}</span>
            </div>
          </>
        )}
      </div>

      {modalOpen && (
        <GastoModal
          cats={cats ?? []}
          bodegas={bodegas ?? []}
          config={configNaturaleza ?? SIN_CONFIG}
          configComportamiento={configComportamiento ?? SIN_CONFIG_COMPORTAMIENTO}
          personasComisionables={usuarios.filter(u => u.activo && ['tecnico', 'vendedor', 'encargado'].includes(u.role))}
          gasto={editando}
          subcatsPorCat={subcatsPorCat}
          onClose={() => setModalOpen(false)}
          onGuardar={async (g) => {
            const guardado = g.id ? g : { ...g, id: uid() }
            if (g.id) {
              await actualizarGasto.mutateAsync(guardado)
            } else {
              await crearGasto.mutateAsync(guardado)
            }
          }}
        />
      )}
    </div>
  )
}

function GastoModal({ cats, bodegas, config, configComportamiento, personasComisionables, gasto, subcatsPorCat, onClose, onGuardar }: {
  cats: GastoCat[]
  config: ConfigNaturaleza
  configComportamiento: ConfigComportamiento
  bodegas: Bodega[]
  personasComisionables: { id: string; nombre: string; role: string }[]
  gasto: Gasto | null
  subcatsPorCat: Record<string, Map<string, string>>
  onClose: () => void
  onGuardar: (g: Gasto) => Promise<void>
}) {
  const [monto, setMonto] = useState(gasto?.monto?.toString() ?? '')
  const [descripcion, setDescripcion] = useState(gasto?.descripcion ?? '')
  const [categoria, setCategoria] = useState(gasto?.categoria ?? (cats[0]?.nombre ?? ''))
  const [subcategoria, setSubcategoria] = useState(gasto?.subcategoria ?? '')
  const [subOpen, setSubOpen] = useState(false)
  const subInputRef = useRef<HTMLInputElement>(null)
  const [metodo, setMetodo] = useState(gasto?.metodo ?? 'Efectivo')
  // Lo que el gasto es para la rentabilidad. Al crear, la categoría propone el
  // valor inicial; mientras el usuario no lo toque, cambiar de categoría lo
  // actualiza. Al editar un gasto viejo vale su categoría o, a falta de ella, su sucursal.
  const naturalezaInicial: NaturalezaGasto = gasto
    ? naturalezaEfectiva(gasto, config)
    : (naturalezaSugerida(cats[0]?.nombre, config) ?? 'tienda')
  const [naturaleza, setNaturaleza] = useState<NaturalezaGasto>(naturalezaInicial)
  const [naturalezaTocada, setNaturalezaTocada] = useState(!!gasto?.naturaleza)
  const [bodegaId, setBodegaId] = useState(
    bodegaAlCambiarNaturaleza(naturalezaInicial, gasto?.bodega_id ?? ''),
  )
  const comportamientoInicial = gasto
    ? comportamientoEfectivo(gasto, configComportamiento)
    : (comportamientoSugerido(cats[0]?.nombre, configComportamiento) ?? 'fijo')
  const [comportamiento, setComportamiento] = useState<ComportamientoGasto>(comportamientoInicial)
  const [comportamientoTocado, setComportamientoTocado] = useState(!!gasto?.comportamiento)
  const [fecha, setFecha] = useState(gasto?.fecha ?? today())
  // Por defecto NO: si no se marca, el gasto se descuenta completo, que es el
  // comportamiento de siempre. Marcar de más sería inflar la utilidad.
  const [conFactura, setConFactura] = useState(gasto?.con_credito_fiscal ?? false)
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')
  const esComisiones = categoria === 'Comisiones'

  // Nombre canónico si coincide con una subcategoría existente (unifica variantes,
  // incluyendo nombre incompleto: "Enrique" se unifica con "Enrique Caramaro").
  const canonMap = subcatsPorCat[categoria]
  const subCanonica = subcategoria.trim() ? (buscarCanonico(canonMap, subcategoria) ?? subcategoria.trim()) : undefined
  const seUnifica = !!subcategoria.trim() && !!subCanonica && subCanonica !== subcategoria.trim()
  const subSugerencias = useMemo(() => {
    const todas = canonMap ? [...canonMap.values()] : []
    const q = normalizar(subcategoria)
    return (q ? todas.filter(s => normalizar(s).includes(q)) : todas).slice(0, 8)
  }, [canonMap, subcategoria])

  function elegirNaturaleza(n: NaturalezaGasto) {
    setNaturaleza(n)
    setNaturalezaTocada(true)
    setBodegaId(b => bodegaAlCambiarNaturaleza(n, b))
  }

  // Mientras el usuario no elija el tipo a mano, lo propone la categoría y,
  // si hay regla, la persona (ej. el sueldo del administrador es corporativo).
  function sugerirNaturaleza(cat: string, sub: string) {
    if (naturalezaTocada) return
    const canon = sub.trim() ? (buscarCanonico(subcatsPorCat[cat], sub) ?? sub) : ''
    const sugerida = naturalezaSugerida(cat, config, canon)
    if (!sugerida) return
    setNaturaleza(sugerida)
    setBodegaId(b => bodegaAlCambiarNaturaleza(sugerida, b))
  }

  function sugerirComportamiento(cat: string, sub: string) {
    if (comportamientoTocado) return
    const canon = sub.trim() ? (buscarCanonico(subcatsPorCat[cat], sub) ?? sub) : ''
    const sugerido = comportamientoSugerido(cat, configComportamiento, canon)
    if (sugerido) setComportamiento(sugerido)
  }

  function elegirCategoria(nombre: string) {
    setCategoria(nombre)
    sugerirNaturaleza(nombre, subcategoria)
    sugerirComportamiento(nombre, subcategoria)
  }

  function elegirSubcategoria(sub: string) {
    setSubcategoria(sub)
    sugerirNaturaleza(categoria, sub)
    sugerirComportamiento(categoria, sub)
  }

  async function handleGuardar() {
    if (guardando) return
    if (!monto || +monto <= 0) { setError('Ingresa un monto válido'); return }
    if (!descripcion.trim()) { setError('Agrega una descripción'); return }
    const errClasificacion = errorDeClasificacion(naturaleza, bodegaId)
    if (errClasificacion) { setError(errClasificacion); return }
    setError(''); setGuardando(true)
    try {
      const bodega = bodegas.find(b => b.id === bodegaId)
      await onGuardar({
        id: gasto?.id ?? '',
        fecha,
        descripcion: descripcion.trim(),
        monto: +monto,
        // Con factura el IVA es crédito fiscal y no costo, así que se guarda
        // separado y el resultado descuenta solo el neto.
        con_credito_fiscal: conFactura,
        monto_neto: conFactura ? separarIva(+monto).neto : undefined,
        iva: conFactura ? separarIva(+monto).iva : undefined,
        categoria,
        naturaleza,
        comportamiento: ['tienda', 'corporativo'].includes(naturaleza) ? comportamiento : undefined,
        subcategoria: subCanonica,
        metodo,
        bodega_id: bodegaId,
        bodega_nombre: bodegaId === GASTO_GENERAL_ID ? 'General / Compartido' : (bodega?.nombre ?? bodega?.name),
      })
      setGuardando(false)
      onClose()
    } catch (e) {
      setError(describirError(e, 'No se pudo guardar el gasto.').mensaje)
      setGuardando(false)
    }
  }

  const montoFmt = monto ? `$${(+monto || 0).toLocaleString('es-CL')}` : '$0'

  return createPortal(
    <div translate="no" className="notranslate fixed inset-0 z-[110] flex items-center justify-center bg-black/40 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[calc(100dvh-2rem)] flex flex-col overflow-hidden">

        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-6 pt-5 pb-4 border-b border-gray-100">
          <div>
            <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-1">
              {gasto ? 'Editar gasto' : 'Nuevo gasto'}
            </p>
            <p className="text-2xl font-semibold text-gray-900 leading-none">{montoFmt}</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center transition text-gray-500">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="min-h-0 flex-1 px-6 py-5 overflow-y-auto space-y-4">

          {/* Fila 1: Monto + A quién se paga (subcategoría) */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block mb-1.5">Monto</label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 pointer-events-none">$</span>
                <input
                  type="number" value={monto} onChange={e => setMonto(e.target.value)}
                  autoFocus placeholder="0"
                  className="w-full pl-7 pr-12 py-2 border border-gray-200 rounded-lg text-base md:text-sm bg-gray-50 focus:outline-none focus:border-blue-400 transition [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  onKeyDown={e => e.key === 'Enter' && handleGuardar()}
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-gray-300 pointer-events-none">CLP</span>
              </div>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block mb-1.5">
                A quién se paga <span className="normal-case font-normal text-gray-300">(opcional)</span>
              </label>
              {esComisiones ? (
                <select value={subcategoria} onChange={e => elegirSubcategoria(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-200 rounded-lg text-base md:text-sm bg-gray-50 focus:outline-none focus:border-blue-400 transition">
                  <option value="">-- Elegir persona --</option>
                  {personasComisionables.map(p => <option key={p.id} value={p.nombre}>{p.nombre}</option>)}
                </select>
              ) : <>
                <div className="relative">
                  <input ref={subInputRef} type="text" value={subcategoria}
                    onChange={e => { const v = e.target.value; elegirSubcategoria(v.charAt(0).toUpperCase() + v.slice(1)); setSubOpen(true) }}
                    onFocus={() => {
                      setSubOpen(true)
                      // El teclado mobile tarda en animarse; sin el delay, scrollIntoView
                      // calcula el espacio disponible ANTES de que el viewport visual se
                      // achique, y el desplegable de sugerencias queda tapado por el teclado.
                      setTimeout(() => subInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 300)
                    }}
                    onBlur={() => setTimeout(() => setSubOpen(false), 180)}
                    placeholder="Ej: Candela, Sucursal Centro…"
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-base md:text-sm bg-gray-50 focus:outline-none focus:border-blue-400 transition" />
                  {subOpen && subSugerencias.length > 0 && (
                    <div className="absolute z-10 left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden">
                      {subSugerencias.map((s, i) => (
                        <button key={s} type="button" onMouseDown={() => { elegirSubcategoria(s); setSubOpen(false) }}
                          className={['w-full text-left px-4 py-2.5 text-sm flex items-center gap-2 transition',
                            s === subCanonica ? 'bg-blue-50 text-blue-700 font-medium' : 'text-gray-700 hover:bg-gray-50',
                            i > 0 ? 'border-t border-gray-50' : ''].join(' ')}>
                          {s === subCanonica && (
                            <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                            </svg>
                          )}
                          {s}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </>}
              {!esComisiones && seUnifica && (
                <p className="text-[11px] text-amber-600 mt-1 flex items-center gap-1">
                  <svg className="w-3 h-3 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                  Se unificará con "{subCanonica}"
                </p>
              )}
            </div>
          </div>

          {/* Categorías */}
          <div>
            <label className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block mb-2">Categoría</label>
            <div className="flex flex-wrap gap-1.5">
              {cats.map(c => {
                const sel = categoria === c.nombre
                return (
                  <button key={c.id} type="button" onClick={() => elegirCategoria(c.nombre)}
                    className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-medium transition border"
                    style={sel
                      ? { borderColor: c.color, background: c.color, color: '#fff' }
                      : { borderColor: '#e5e7eb', background: '#f9fafb', color: '#6b7280' }}>
                    <span className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                      style={{ background: sel ? 'rgba(255,255,255,0.7)' : c.color }} />
                    {c.nombre}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Tipo de gasto: define si cuenta en el resultado de una tienda, se
              reparte entre todas, o queda fuera de la operación. */}
          <div>
            <label className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block mb-1.5">Tipo de gasto</label>
            <div role="radiogroup" aria-label="Tipo de gasto" className="grid grid-cols-4 gap-1 p-1 rounded-lg bg-gray-100">
              {NATURALEZAS.map(n => {
                const sel = naturaleza === n.id
                return (
                  <button key={n.id} type="button" role="radio" aria-checked={sel}
                    onClick={() => elegirNaturaleza(n.id)}
                    className={['py-1.5 rounded-md text-xs font-medium transition',
                      sel ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'].join(' ')}>
                    {n.etiqueta}
                  </button>
                )
              })}
            </div>
            <p className="text-[11px] text-gray-400 mt-1.5">{NATURALEZAS.find(n => n.id === naturaleza)?.ayuda}</p>

            {naturaleza !== 'corporativo' && (
              <div className="mt-3">
                <label className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block mb-1.5">Sucursal</label>
                <select value={bodegaId} onChange={e => setBodegaId(e.target.value)}
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-base md:text-sm bg-gray-50 focus:outline-none focus:border-blue-400 transition">
                  {naturaleza === 'tienda' && <option value="">-- Elegir sucursal --</option>}
                  {bodegas.map(b => <option key={b.id} value={b.id}>{b.nombre ?? b.name}</option>)}
                  {naturaleza !== 'tienda' && <option value={GASTO_GENERAL_ID}>General / Compartido</option>}
                </select>
              </div>
            )}

            {['tienda', 'corporativo'].includes(naturaleza) && (
              <div className="mt-3">
                <label className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block mb-1.5">
                  Comportamiento del costo
                </label>
                <div role="radiogroup" aria-label="Comportamiento del costo" className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-gray-100">
                  {COMPORTAMIENTOS.map(c => {
                    const sel = comportamiento === c.id
                    return (
                      <button key={c.id} type="button" role="radio" aria-checked={sel}
                        onClick={() => { setComportamiento(c.id); setComportamientoTocado(true) }}
                        className={['py-1.5 rounded-md text-xs font-medium transition',
                          sel ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'].join(' ')}>
                        {c.etiqueta}
                      </button>
                    )
                  })}
                </div>
                <p className="text-[11px] text-gray-400 mt-1.5">{COMPORTAMIENTOS.find(c => c.id === comportamiento)?.ayuda}</p>
              </div>
            )}
          </div>

          {/* Con factura, el IVA no es costo sino crédito fiscal. Va acá, al
              lado del monto y de la sucursal, porque es parte de "qué gasto es"
              y no un detalle contable aparte. */}
          <label className="flex items-start gap-2.5 cursor-pointer rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5">
            <input type="checkbox" checked={conFactura}
              onChange={e => setConFactura(e.target.checked)}
              className="mt-0.5 rounded border-gray-300 text-blue-600" />
            <span className="text-sm text-gray-700 leading-snug">
              Con factura <span className="text-gray-400">(IVA recuperable)</span>
              {conFactura && +monto > 0 && (
                <span className="block text-[11px] text-gray-500 mt-0.5">
                  Neto {fmt(separarIva(+monto).neto)} · IVA {fmt(separarIva(+monto).iva)} — al resultado
                  del mes le afecta solo el neto.
                </span>
              )}
            </span>
          </label>

          {/* Fila 2: Descripción + Método + Fecha */}
          {/* En mobile se apila (Descripción en su fila, Método+Fecha en la
              suya) — con grid-cols-2 fijo, Método+Fecha quedaban anidados
              dentro de una columna ya angosta y se cortaban (ej. "Efect..."). */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block mb-1.5">Descripción</label>
              <input type="text" value={descripcion}
                onChange={e => setDescripcion(e.target.value)}
                onBlur={e => setDescripcion(capFirst(e.target.value))}
                placeholder="Ej: Agua y luz de octubre"
                className="w-full px-3 py-2 border border-gray-200 rounded-lg text-base md:text-sm bg-gray-50 focus:outline-none focus:border-blue-400 transition" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block mb-1.5">Método</label>
                <select value={metodo} onChange={e => setMetodo(e.target.value)}
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-base md:text-sm bg-gray-50 focus:outline-none focus:border-blue-400 transition">
                  {METODOS.map(m => <option key={m}>{m}</option>)}
                </select>
              </div>
              <div>
                <label className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider block mb-1.5">Fecha</label>
                <input type="date" value={fecha} onChange={e => setFecha(e.target.value)}
                  onClick={e => (e.currentTarget as HTMLInputElement).showPicker?.()}
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-base md:text-sm bg-gray-50 focus:outline-none focus:border-blue-400 transition cursor-pointer" />
              </div>
            </div>
          </div>

          {error && (
            <p className="text-xs text-red-600 font-medium bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</p>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 flex justify-end gap-2 px-6 py-4 border-t border-gray-100 bg-gray-50">
          <button onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-100 transition">
            Cancelar
          </button>
          <button onClick={handleGuardar} disabled={guardando}
            className="px-5 py-2 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-60 transition flex items-center gap-1.5">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
            <span>{guardando ? 'Guardando…' : gasto ? 'Guardar cambios' : 'Registrar gasto'}</span>
          </button>
        </div>

      </div>
    </div>,
    document.body,
  )
}
