import { validarDuplicadosEquipos } from './equiposCatalogo'
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query'
import { deltasDeStock, stockPorBodega, type StockPorBodega } from '@/lib/stock'
import { useEffect, useId } from 'react'
import { supabase } from './supabase'
import { dbGet, dbSet } from './db'
import { MSG_DEFAULTS } from './msgTemplatesDefaults'
import { reconciliarLotes } from './lotes'
import { soloRutDigits } from './rut'
import { claveCategoria, type ConfigNaturaleza } from './naturalezaGasto'
import type { ConfigComportamiento } from './comportamientoGasto'
import type { MetaVentasConfig } from './metaVentas'
import type { RentabilidadSucursales } from './rentabilidad'
import type { Reposicion } from './reposicion'
import { extraerMensajeError } from './edgeError'
import { errorEnResultadosDte, type ResultadoProcesoDte } from './dteProceso'
import { DEFAULT_PLAN_LIMITS, type PlanTier } from './queries/usePlanLimits'
import { useAuth } from '@/context/AuthContext'
import type { Orden, Repuesto, Cliente, Producto, Bodega, Movimiento, Proveedor, Venta, VentaItem, MetodoPago, Caja, CajaSesion, Gasto, GastoCat, NaturalezaGasto, ComportamientoGasto, CuentaContable, Asiento, SeguimientoConfig, SmtpConfig, MsgTemplates, Cargo, UserProfile, UserConfig, PendingInvite, EmailDomain, OC, OCLogEntry, OCRecepcion, Categoria, Kit, Traslado, TrasladoInternoOrden, TecnicoExterno, Equipo, FichaUsuario, LoteInventario, ConteoInventario, Cotizacion } from '@/types'
import { palabrasBusquedaProducto, puntuarBusqueda } from './texto'
import { sendEmail } from './email'

// ── Órdenes de Taller ─────────────────────────────────────────
// Tabla relacional `ordenes` (migrada desde el blob erp_data/tp_orders).
// Repuestos/checklists/fotos quedan como columnas JSONB en la misma fila —a
// diferencia de Ventas, nada en el código de hoy agrega esos datos entre
// órdenes distintas, así que una tabla hija sería sobre-ingeniería.

const ORDEN_FIELD_MAP: Record<string, string> = {
  num: 'num', fecha: 'fecha', status: 'status', nombre: 'nombre', apellido: 'apellido', tel: 'tel', email: 'email', rut: 'rut',
  modelo: 'modelo', serie: 'serie', color: 'color', pin: 'pin', pinType: 'pin_type',
  estadoFisico: 'estado_fisico', trabajo: 'trabajo', tecnico: 'tecnico', tecnicoId: 'tecnico_id',
  comisionTecnicaActiva: 'comision_tecnica_activa', comisionTecnicaPorcentaje: 'comision_tecnica_porcentaje',
  comisionTecnicaBruto: 'comision_tecnica_bruto',
  comisionTecnicaBase: 'comision_tecnica_base', comisionTecnicaMonto: 'comision_tecnica_monto',
  comisionTecnicaPagada: 'comision_tecnica_pagada', comisionTecnicaPagadaAt: 'comision_tecnica_pagada_at',
  comisionTecnicaGastoId: 'comision_tecnica_gasto_id',
  presup: 'presup', costo: 'costo', fechaEstimada: 'fecha_estimada',
  repuestos: 'repuestos', checkIngreso: 'check_ingreso', checkApagado: 'check_apagado', checkMojado: 'check_mojado',
  photosIngreso: 'photos_ingreso', branchId: 'branch_id', subestado: 'subestado',
  _draft: 'is_draft', inspeccion: 'inspeccion', photosSalida: 'photos_salida', checkSalida: 'check_salida', observSalida: 'observ_salida',
  obs: 'obs', photosTraslado: 'photos_traslado', aprobacion_estado: 'aprobacion_estado', aprobacion_token: 'aprobacion_token',
  aprobacion_enviado: 'aprobacion_enviado', aprobacion_fecha: 'aprobacion_fecha', deliveredAt: 'delivered_at', updatedAt: 'updated_at',
  createdAt: 'created_at', venta_id: 'venta_id', numero_boleta: 'numero_boleta',
}

function hidratarOrden(row: Record<string, unknown>): Orden {
  return {
    id: row.id as string,
    num: row.num as string,
    fecha: row.fecha as string,
    status: row.status as Orden['status'],
    nombre: (row.nombre as string) ?? '',
    apellido: row.apellido as string | undefined,
    tel: row.tel as string | undefined,
    email: row.email as string | undefined,
    rut: row.rut as string | undefined,
    modelo: row.modelo as string | undefined,
    serie: row.serie as string | undefined,
    color: row.color as string | undefined,
    pin: row.pin as string | undefined,
    pinType: row.pin_type as Orden['pinType'],
    estadoFisico: row.estado_fisico as string | undefined,
    trabajo: row.trabajo as string | undefined,
    tecnico: row.tecnico as string | undefined,
    tecnicoId: row.tecnico_id as string | undefined,
    comisionTecnicaActiva: (row.comision_tecnica_activa as boolean | undefined) ?? false,
    comisionTecnicaPorcentaje: Number(row.comision_tecnica_porcentaje ?? 0),
    comisionTecnicaBruto: row.comision_tecnica_bruto == null ? undefined : Number(row.comision_tecnica_bruto),
    comisionTecnicaBase: row.comision_tecnica_base == null ? undefined : Number(row.comision_tecnica_base),
    comisionTecnicaMonto: row.comision_tecnica_monto == null ? undefined : Number(row.comision_tecnica_monto),
    comisionTecnicaPagada: (row.comision_tecnica_pagada as boolean | undefined) ?? false,
    comisionTecnicaPagadaAt: row.comision_tecnica_pagada_at as string | undefined,
    comisionTecnicaGastoId: row.comision_tecnica_gasto_id as string | undefined,
    presup: row.presup as string | undefined,
    costo: row.costo as string | undefined,
    fechaEstimada: row.fecha_estimada as string | undefined,
    repuestos: (row.repuestos as Orden['repuestos']) ?? [],
    checkIngreso: (row.check_ingreso as Orden['checkIngreso']) ?? [],
    checkApagado: (row.check_apagado as boolean | undefined) ?? false,
    checkMojado: (row.check_mojado as boolean | undefined) ?? false,
    photosIngreso: (row.photos_ingreso as string[]) ?? [],
    branchId: row.branch_id as string | undefined,
    subestado: row.subestado as string | undefined,
    _draft: (row.is_draft as boolean) ?? false,
    inspeccion: row.inspeccion as Orden['inspeccion'],
    photosSalida: (row.photos_salida as string[]) ?? [],
    checkSalida: (row.check_salida as Orden['checkSalida']) ?? [],
    observSalida: row.observ_salida as string | undefined,
    obs: row.obs as string | undefined,
    photosTraslado: (row.photos_traslado as string[]) ?? [],
    aprobacion_estado: row.aprobacion_estado as Orden['aprobacion_estado'],
    aprobacion_token: row.aprobacion_token as string | undefined,
    aprobacion_enviado: row.aprobacion_enviado as string | undefined,
    aprobacion_fecha: row.aprobacion_fecha as string | undefined,
    deliveredAt: row.delivered_at as string | undefined,
    updatedAt: row.updated_at as string | undefined,
    createdAt: row.created_at as string | undefined,
    venta_id: row.venta_id as string | undefined,
    numero_boleta: row.numero_boleta as string | undefined,
  }
}

// Convierte los campos presentes de una Orden parcial a columnas snake_case.
// Solo incluye claves que vengan en `o` (para updates parciales sin pisar el resto).
// Un valor `undefined` explícito se convierte a `null` — si no, Postgres simplemente
// no incluiría esa columna en el UPDATE y el valor viejo quedaría sin limpiar.
function filaOrdenParcial(o: Partial<Orden>): Record<string, unknown> {
  const row: Record<string, unknown> = {}
  for (const [k, col] of Object.entries(ORDEN_FIELD_MAP)) {
    if (k in o) {
      const v = (o as Record<string, unknown>)[k]
      row[col] = v === undefined ? null : v
    }
  }
  if ('presup' in o) row.presup = o.presup != null ? String(o.presup) : null
  if ('costo' in o) row.costo = o.costo != null ? String(o.costo) : null
  return row
}

// Columnas livianas para renderizar la LISTA de Taller (búsqueda, filtros,
// contadores) — sin fotos/checklists/inspección. Importante: el objeto que
// devuelve NO tiene esas claves como propiedades (ni siquiera `undefined`),
// para que si alguna vez se usa como base de un guardado parcial (spread),
// `filaOrdenParcial` no las detecte con `in` y no pise/borre esas columnas.
const ORDEN_LITE_COLS = 'id, num, fecha, status, nombre, apellido, tel, email, rut, modelo, trabajo, branch_id, subestado, venta_id, numero_boleta, costo, presup, repuestos, delivered_at'

export interface OrdenLista {
  id: string
  num: string
  fecha: string
  status: Orden['status']
  nombre: string
  apellido?: string
  tel?: string
  email?: string
  rut?: string
  modelo?: string
  trabajo?: string
  branchId?: string
  subestado?: string
  venta_id?: string
  numero_boleta?: string
  costo?: string
  presup?: string
  repuestos: Repuesto[]
  deliveredAt?: string
}

function hidratarOrdenLite(row: Record<string, unknown>): OrdenLista {
  return {
    id: row.id as string,
    num: row.num as string,
    fecha: row.fecha as string,
    status: row.status as Orden['status'],
    nombre: (row.nombre as string) ?? '',
    apellido: row.apellido as string | undefined,
    tel: row.tel as string | undefined,
    email: row.email as string | undefined,
    rut: row.rut as string | undefined,
    modelo: row.modelo as string | undefined,
    trabajo: row.trabajo as string | undefined,
    branchId: row.branch_id as string | undefined,
    subestado: row.subestado as string | undefined,
    venta_id: row.venta_id as string | undefined,
    numero_boleta: row.numero_boleta as string | undefined,
    costo: row.costo as string | undefined,
    presup: row.presup as string | undefined,
    repuestos: (row.repuestos as Repuesto[]) ?? [],
    deliveredAt: row.delivered_at as string | undefined,
  }
}

// Recorta una Orden (o una parcial con los campos mínimos) a la forma liviana,
// para los updates optimistas de las mutaciones sobre ['ordenes-lite', ...].
function aOrdenLista(o: Partial<Orden> & { id: string; num: string; fecha: string; status: Orden['status']; nombre: string }): OrdenLista {
  return {
    ...o,
    repuestos: o.repuestos ?? [],
    costo: o.costo != null ? String(o.costo) : undefined,
    presup: o.presup != null ? String(o.presup) : undefined,
  }
}

// Trae las órdenes para pantallas que solo listan/filtran (Taller, POS,
// Traslados, Clientes, Estadísticas, Buscar...). Antes esas pantallas cargaban
// fotos base64 + checklists + inspección de las ~2800 órdenes de la empresa
// solo para pintar una lista — esto pide 13
// columnas en vez de todas. Para ver/editar UNA orden completa, usar useOrdenPorNum().
export function useOrdenesLite() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  const instanceId = useId()

  useEffect(() => {
    if (!empresaId) return
    const channel = supabase
      .channel(`rt-ordenes-lite-${empresaId}-${instanceId}-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'ordenes', filter: `empresa_id=eq.${empresaId}` },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const oldId = (payload.old as { id?: string }).id
            if (!oldId) return
            qc.setQueryData<OrdenLista[]>(['ordenes-lite', empresaId], (old = []) => old.filter((o) => o.id !== oldId))
            return
          }
          const row = payload.new as Record<string, unknown>
          if (row.is_draft) {
            qc.setQueryData<OrdenLista[]>(['ordenes-lite', empresaId], (old = []) => old.filter((o) => o.id !== row.id))
            return
          }
          const orden = hidratarOrdenLite(row)
          qc.setQueryData<OrdenLista[]>(['ordenes-lite', empresaId], (old = []) => {
            const idx = old.findIndex((o) => o.id === orden.id)
            if (idx >= 0) {
              const copy = [...old]
              copy[idx] = orden
              return copy
            }
            return [orden, ...old]
          })
        },
      )
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [empresaId, qc, instanceId])

  return useQuery({
    queryKey: ['ordenes-lite', empresaId],
    queryFn: async () => {
      const PAGE = 1000
      const filas: Record<string, unknown>[] = []
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('ordenes')
          .select(ORDEN_LITE_COLS)
          .eq('empresa_id', empresaId!)
          .eq('is_draft', false)
          // Orden fijo obligatorio al paginar: sin ORDER BY, Postgres puede
          // devolver una fila en dos páginas y saltarse otra (filas repetidas
          // y otras que no aparecen hasta recargar).
          .order('id')
          .range(from, from + PAGE - 1)
        if (error) throw error
        filas.push(...(data ?? []))
        if (!data || data.length < PAGE) break
      }
      return filas.map(hidratarOrdenLite)
    },
    enabled: !!empresaId,
  })
}

// Variante acotada para reportes. Evita descargar toda la historia de OT sólo
// para contar las entregadas de un período.
export function useOrdenesEntregadasEnRango(desde: string, hasta: string) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['ordenes-lite', empresaId, 'entregadas-rango', desde, hasta],
    queryFn: async () => {
      const PAGE = 1000
      const filas: Record<string, unknown>[] = []
      // Registros nuevos: la estadística pertenece al día real de entrega.
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('ordenes')
          .select(ORDEN_LITE_COLS)
          .eq('empresa_id', empresaId!)
          .eq('is_draft', false)
          .eq('status', 'Entregado')
          .gte('delivered_at', `${desde}T00:00:00`)
          .lte('delivered_at', `${hasta}T23:59:59.999`)
          .order('delivered_at', { ascending: false })
          .range(from, from + PAGE - 1)
        if (error) throw error
        filas.push(...(data ?? []))
        if (!data || data.length < PAGE) break
      }

      // Compatibilidad: órdenes antiguas no guardaban delivered_at; para ellas
      // se conserva fecha como aproximación, sin descargar toda la historia.
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('ordenes')
          .select(ORDEN_LITE_COLS)
          .eq('empresa_id', empresaId!)
          .eq('is_draft', false)
          .eq('status', 'Entregado')
          .is('delivered_at', null)
          .gte('fecha', desde)
          .lte('fecha', hasta)
          .order('fecha', { ascending: false })
          .range(from, from + PAGE - 1)
        if (error) throw error
        filas.push(...(data ?? []))
        if (!data || data.length < PAGE) break
      }
      return filas.map(hidratarOrdenLite)
    },
    enabled: !!empresaId && !!desde && !!hasta,
  })
}

// Una orden COMPLETA por número (para abrir el detalle o editar) — reemplaza
// el patrón de descargar las ~2800 órdenes de la empresa solo para encontrar
// una por num. Sin Realtime propio: se abre puntualmente al ver/editar.
export function useOrdenPorNum(num: string | undefined) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['orden-por-num', empresaId, num],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('ordenes')
        .select('*')
        .eq('empresa_id', empresaId!)
        .eq('num', num!)
        .maybeSingle()
      if (error) throw error
      return data ? hidratarOrden(data) : null
    },
    enabled: !!empresaId && !!num,
  })
}

// Igual que arriba, pero imperativa (para usar desde un onClick, ej. el botón
// "Editar" de una fila en la lista liviana de Taller) en vez de un hook.
export async function fetchOrdenCompletaPorId(empresaId: string, id: string): Promise<Orden | null> {
  const { data, error } = await supabase
    .from('ordenes')
    .select('*')
    .eq('empresa_id', empresaId)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  return data ? hidratarOrden(data) : null
}

// Crea UNA orden nueva (insert de una fila). Reemplaza el patrón anterior de
// reescribir el array `tp_orders` completo en cada creación.
export function useCrearOrden() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (o: Orden) => {
      const row = { id: o.id, empresa_id: empresaId!, ...filaOrdenParcial(o) }
      const { error } = await supabase.from('ordenes').insert(row).select()
      if (error) throw error
    },
    // Update optimista: la orden aparece al instante en la lista liviana (la
    // que de verdad se renderiza) sin esperar la vuelta del Realtime. Los
    // borradores del QR no van a la lista, así que no se agregan a la caché.
    onMutate: async (o: Orden) => {
      if (o._draft) return { prev: undefined }
      await qc.cancelQueries({ queryKey: ['ordenes-lite', empresaId] })
      const prev = qc.getQueryData<OrdenLista[]>(['ordenes-lite', empresaId])
      qc.setQueryData<OrdenLista[]>(['ordenes-lite', empresaId], (old = []) => [aOrdenLista(o), ...old])
      return { prev }
    },
    // Sin onSettled para la lista: el insert real dispara el evento Realtime
    // (arriba), que ya actualiza la caché con la fila confirmada del servidor.
    // La caché de "una orden" (useOrdenPorNum) sí se invalida — es liviana (una fila).
    onSettled: () => void qc.invalidateQueries({ queryKey: ['orden-por-num', empresaId] }),
    onError: (_e, _o, ctx) => { if (ctx?.prev) qc.setQueryData(['ordenes-lite', empresaId], ctx.prev) },
  })
}

// Actualiza una orden existente (update de una fila, solo los campos que cambian).
export function useActualizarOrden() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (o: Partial<Orden> & { id: string }) => {
      const { id, ...rest } = o
      const { error } = await supabase.from('ordenes').update(filaOrdenParcial(rest)).eq('id', id).eq('empresa_id', empresaId!).select()
      if (error) throw error
    },
    // Update optimista: refleja el cambio al instante en la lista liviana. Si la
    // orden no está en la caché pero deja de ser borrador (se finalizó desde el
    // QR), se agrega.
    onMutate: async (o: Partial<Orden> & { id: string }) => {
      await qc.cancelQueries({ queryKey: ['ordenes-lite', empresaId] })
      const prev = qc.getQueryData<OrdenLista[]>(['ordenes-lite', empresaId])
      qc.setQueryData<OrdenLista[]>(['ordenes-lite', empresaId], (old = []) => {
        const idx = old.findIndex((x) => x.id === o.id)
        if (idx >= 0) {
          const copy = [...old]
          copy[idx] = {
            ...copy[idx], ...o,
            costo: o.costo != null ? String(o.costo) : copy[idx].costo,
            presup: o.presup != null ? String(o.presup) : copy[idx].presup,
          }
          return copy
        }
        if (o._draft === false) return [aOrdenLista(o as Orden), ...old]
        return old
      })
      return { prev }
    },
    // Sin invalidate para la lista: el update real dispara el evento Realtime
    // (arriba), que ya reconcilia la caché con la fila confirmada del servidor.
    // La caché de "una orden" (useOrdenPorNum, sin Realtime propio) sí se
    // invalida acá para que el detalle abierto muestre lo recién guardado.
    onSettled: () => void qc.invalidateQueries({ queryKey: ['orden-por-num', empresaId] }),
    onError: (_e, _o, ctx) => { if (ctx?.prev) qc.setQueryData(['ordenes-lite', empresaId], ctx.prev) },
  })
}

// Registra el pago de una comisión como una única operación atómica: actualiza
// la OT y crea su gasto vinculado. La función SQL rechaza pagos repetidos.
export function usePagarComisionTecnica() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ ordenId, fecha, metodo }: { ordenId: string; fecha: string; metodo: string }) => {
      const { data, error } = await supabase.rpc('pagar_comision_tecnica', {
        p_orden_id: ordenId,
        p_fecha: fecha,
        p_metodo: metodo,
      })
      if (error) throw error
      return data
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['orden-por-num', empresaId] })
      void qc.invalidateQueries({ queryKey: ['ordenes-lite', empresaId] })
      void qc.invalidateQueries({ queryKey: ['gastos', empresaId] })
      // Faltaba: sin esto, pagar desde el listado de Comisiones dejaba la fila
      // como pendiente hasta recargar la página.
      void qc.invalidateQueries({ queryKey: ['comisiones-tecnicas', empresaId] })
    },
  })
}

export function useEliminarOrden() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('ordenes').delete().eq('id', id).eq('empresa_id', empresaId!)
      if (error) throw error
    },
    onMutate: async (id: string) => {
      await qc.cancelQueries({ queryKey: ['ordenes-lite', empresaId] })
      const prev = qc.getQueryData<OrdenLista[]>(['ordenes-lite', empresaId])
      qc.setQueryData<OrdenLista[]>(['ordenes-lite', empresaId], (old = []) => old.filter((o) => o.id !== id))
      return { prev }
    },
    onError: (_e, _id, ctx) => { if (ctx?.prev) qc.setQueryData(['ordenes-lite', empresaId], ctx.prev) },
    // Sin invalidate en éxito: el DELETE real dispara el evento Realtime
    // (arriba), que ya confirma/mantiene la fila fuera de la caché.
  })
}

// Importación masiva (historial) — upsert por lotes, igual patrón que useImportarProductos.
export function useImportarOrdenes() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ordenes: Orden[]) => {
      const rows = ordenes.map(o => ({ id: o.id, empresa_id: empresaId!, ...filaOrdenParcial(o) }))
      for (let i = 0; i < rows.length; i += 200) {
        const { error } = await supabase.from('ordenes').upsert(rows.slice(i, i + 200), { onConflict: 'id' })
        if (error) throw error
      }
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['ordenes-lite', empresaId] }),
  })
}

// ── Checklist de ingreso (ítems configurables, por categoría de equipo) ──
// Un iPhone y un MacBook no comparten componentes (cámara trasera vs. teclado),
// así que el checklist es un mapa categoría -> ítems, no una sola lista global.

const DEFAULT_CHECKS_TELEFONO = [
  'Pantalla (táctil y visual)', 'Cámara trasera', 'Cámara frontal',
  'Face ID / Touch ID', 'Conector de carga', 'Altavoz',
  'Auricular (llamadas)', 'Micrófono', 'Botones (volumen, encendido)', 'WiFi / Bluetooth',
]

export const DEFAULT_CHECKLISTS: Record<string, string[]> = {
  'Teléfono':      DEFAULT_CHECKS_TELEFONO,
  'Tablet':        DEFAULT_CHECKS_TELEFONO,
  'Notebook':      ['Encendido', 'Batería (ciclos y salud)', 'Teclado', 'Trackpad', 'Pantalla (manchas, líneas)', 'Bisagra', 'Cámara frontal', 'Altavoces', 'Micrófono', 'Puertos USB / HDMI', 'WiFi / Bluetooth', 'Carcasa (golpes, abolladuras)'],
  'Smartwatch':    ['Encendido', 'Batería', 'Pantalla táctil', 'Corona / botones', 'Correa', 'Sensor cardíaco', 'WiFi / Bluetooth'],
  'PC escritorio': ['Encendido', 'Pantalla', 'Teclado', 'Mouse', 'Puertos USB / HDMI', 'WiFi / Bluetooth'],
  'Consola':       ['Encendido', 'Lector de disco', 'Mandos', 'Puertos HDMI / USB', 'WiFi / Bluetooth', 'Ventilación'],
  'Audífonos':     ['Encendido', 'Batería', 'Sonido izquierdo', 'Sonido derecho', 'Micrófono', 'Estuche de carga', 'Bluetooth'],
  'Otro':          DEFAULT_CHECKS_TELEFONO,
}

export function useChecklist() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['tp_cl_ingreso', empresaId],
    queryFn: () => dbGet<Record<string, string[]> | string[] | string>(empresaId!, 'tp_cl_ingreso'),
    enabled: !!empresaId,
    select: (data) => {
      let parsed = data
      if (typeof parsed === 'string') {
        try { parsed = JSON.parse(parsed) as Record<string, string[]> | string[] } catch { parsed = null }
      }
      if (!parsed) return DEFAULT_CHECKLISTS
      // Formato anterior a la versión por categoría: una sola lista global —
      // se aplica como punto de partida a todas las categorías, para no perder
      // lo que ya tenía configurado; queda editable por categoría desde ahora.
      if (Array.isArray(parsed)) {
        if (!parsed.length) return DEFAULT_CHECKLISTS
        return Object.fromEntries(Object.keys(DEFAULT_CHECKLISTS).map(cat => [cat, parsed as string[]]))
      }
      return { ...DEFAULT_CHECKLISTS, ...parsed }
    },
  })
}

// ── Productos (tabla relacional `productos` + `producto_stock`) ───────────────
// El catálogo vive en Postgres, no en el blob JSON de `erp_data`. `stock_sucursales`
// se rehidrata desde `producto_stock` para que los consumidores mantengan la misma forma.
// Todas las claves de caché cuelgan de ['productos', empresaId] para que una sola
// invalidación cubra tanto la lista como las búsquedas.
const PRODUCTO_COLS = 'id,nombre,sku,unidad,precio_compra,precio_venta,stock_min,categoria,subcategoria,enlace,modelos_compatibles,descripcion,tipo,vender_online, producto_stock(bodega_id,cantidad)'

function hidratarProducto(row: Record<string, unknown>): Producto {
  const stock_sucursales: Record<string, number> = {}
  const stockRows = (row.producto_stock as { bodega_id: string; cantidad: number }[] | undefined) ?? []
  for (const s of stockRows) stock_sucursales[s.bodega_id] = s.cantidad
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- se destructura solo para omitirlo de `rest`
  const { producto_stock: _omit, ...rest } = row
  const categoria = String(row.categoria ?? '').trim().toLocaleLowerCase('es')
  const esServicio = row.tipo === 'servicio' || categoria === 'servicio' || categoria === 'servicios'
  return {
    ...(rest as unknown as Producto),
    tipo: esServicio ? 'servicio' : 'producto',
    stock_sucursales: esServicio ? undefined : stock_sucursales,
  }
}

function filaProducto(p: Producto, empresaId: string) {
  return {
    id: p.id,
    empresa_id: empresaId,
    nombre: p.nombre,
    sku: p.sku ?? null,
    unidad: p.unidad ?? null,
    precio_compra: p.precio_compra ?? 0,
    precio_venta: p.precio_venta ?? 0,
    stock_min: p.stock_min ?? 0,
    categoria: p.categoria ?? null,
    subcategoria: p.subcategoria ?? null,
    enlace: p.enlace ?? null,
    // Solo si el producto lo trae: la importación desde Excel no tiene esta
    // columna y no debe borrar los modelos que ya estaban cargados.
    ...(p.modelos_compatibles !== undefined && { modelos_compatibles: p.modelos_compatibles || null }),
    descripcion: p.descripcion ?? null,
    tipo: p.tipo === 'servicio' ? 'servicio' : 'producto',
    vender_online: p.vender_online === true,
  }
}

export function useProductos() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  const instanceId = useId()

  // Realtime: `producto_stock` no tiene columna empresa_id (se filtra por RLS),
  // y ni esa tabla ni el payload de `productos` traen el join completo — así
  // que, igual que Ventas, ante cualquier cambio se busca solo esa fila puntual
  // (con su stock por sucursal) en vez de invalidar y redescargar el catálogo
  // completo. Esto también cubre los ajustes de stock que hace fn_ajustar_stock
  // directo sobre `producto_stock` (ventas, OCs, conteos, etc).
  useEffect(() => {
    if (!empresaId) return
    const refetchProducto = (id: string) => {
      void supabase
        .from('productos')
        .select(PRODUCTO_COLS)
        .eq('id', id)
        .single()
        .then(({ data, error }) => {
          if (error || !data) return
          const producto = hidratarProducto(data)
          qc.setQueryData<Producto[]>(['productos', empresaId], (old = []) => {
            const idx = old.findIndex((p) => p.id === producto.id)
            if (idx >= 0) {
              const copy = [...old]
              copy[idx] = producto
              return copy
            }
            return [producto, ...old]
          })
        })
    }
    const channel = supabase
      .channel(`rt-productos-${empresaId}-${instanceId}-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'productos', filter: `empresa_id=eq.${empresaId}` },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const oldId = (payload.old as { id?: string }).id
            if (!oldId) return
            qc.setQueryData<Producto[]>(['productos', empresaId], (old = []) => old.filter((p) => p.id !== oldId))
            return
          }
          refetchProducto((payload.new as { id: string }).id)
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'producto_stock' },
        (payload) => {
          const row = (payload.eventType === 'DELETE' ? payload.old : payload.new) as { producto_id?: string }
          if (row.producto_id) refetchProducto(row.producto_id)
        },
      )
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [empresaId, qc, instanceId])

  return useQuery({
    queryKey: ['productos', empresaId],
    queryFn: async () => {
      // PostgREST devuelve máximo 1000 filas por página — hay que paginar
      // explícitamente con .range() para traer catálogos más grandes que eso.
      const PAGE = 1000
      const filas: Record<string, unknown>[] = []
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('productos')
          .select(PRODUCTO_COLS)
          .eq('empresa_id', empresaId!)
          // Orden fijo obligatorio al paginar: sin ORDER BY, Postgres puede
          // devolver una fila en dos páginas y saltarse otra (filas repetidas
          // y otras que no aparecen hasta recargar).
          // Por fecha de creación (como se veían antes) y el id para desempatar.
          .order('created_at')
          .order('id')
          .range(from, from + PAGE - 1)
        if (error) throw error
        filas.push(...(data ?? []))
        if (!data || data.length < PAGE) break
      }
      return filas.map(hidratarProducto)
    },
    enabled: !!empresaId,
  })
}

// Costos actuales únicamente de los productos referenciados por ventas
// históricas sin costo FIFO. Estadísticas no necesita descargar catálogo,
// stock, descripciones ni datos de WooCommerce para resolver ese fallback.
export function useCostosProductos(productoIds: string[]) {
  const { empresaId } = useAuth()
  const ids = [...new Set(productoIds.filter(Boolean))].sort()
  return useQuery({
    queryKey: ['productos', empresaId, 'costos', ids],
    queryFn: async () => {
      const resultado: { id: string; precio_compra: number }[] = []
      const CHUNK = 200
      for (let i = 0; i < ids.length; i += CHUNK) {
        const { data, error } = await supabase
          .from('productos')
          .select('id,precio_compra')
          .eq('empresa_id', empresaId!)
          .in('id', ids.slice(i, i + CHUNK))
        if (error) throw error
        resultado.push(...(data ?? []).map(p => ({ id: p.id, precio_compra: +p.precio_compra || 0 })))
      }
      return resultado
    },
    enabled: !!empresaId && ids.length > 0,
  })
}

// Búsqueda del lado del servidor, limitada. Reemplaza el patrón
// `productos.filter(...).slice(0, N)` que corría en el navegador.
//
// Busca en `texto_busqueda`, una columna generada en Postgres que junta
// nombre, SKU, categoría, subcategoría y modelos compatibles sin tildes y en
// minúsculas (supabase/71). Lo escrito pasa por el mismo filtro, así que
// "bateria 12 pro" encuentra la "Batería iPhone 12" que sirve para el 12 Pro.
// Cada palabra debe aparecer (en cualquier orden): encadenar filtros los
// combina con AND.
export function ordenarPorRelevancia(consulta: string, productos: Producto[]): Producto[] {
  return productos
    .map((producto, posicion) => ({
      producto,
      posicion,
      puntaje: puntuarBusqueda(consulta, {
        principal: producto.nombre,
        codigo: producto.sku,
        secundarios: [producto.categoria, producto.subcategoria, producto.modelos_compatibles],
      }) ?? -1,
    }))
    // En un empate gana el nombre más corto: es el más específico ("iPhone
    // 12/12 Pro Batería" antes que "iPad Pro 12,9“ 2G A1584 Batería").
    .sort((a, b) => b.puntaje - a.puntaje || a.producto.nombre.length - b.producto.nombre.length || a.posicion - b.posicion)
    .map(item => item.producto)
}

export function useBuscarProductos(query: string) {
  const { empresaId } = useAuth()
  const palabras = palabrasBusquedaProducto(query)
  const clave = palabras.join(' ')
  return useQuery({
    queryKey: ['productos', empresaId, 'buscar', clave],
    queryFn: async () => {
      let q = supabase.from('productos').select(PRODUCTO_COLS).eq('empresa_id', empresaId!)
      for (const p of palabras) q = q.ilike('texto_busqueda', `%${p}%`)
      // El ilike no sabe de relevancia: "12" también calza dentro de A3112.
      // Se traen más candidatos y se ordenan como en Inventario (número como
      // palabra completa, nombre antes que categoría). Los que no puntúan no
      // se descartan, van al final: así un SKU a medio escribir sigue saliendo.
      const { data, error } = await q.limit(100)
      if (error) throw error
      return ordenarPorRelevancia(clave, (data ?? []).map(hidratarProducto)).slice(0, 20)
    },
    enabled: !!empresaId && palabras.length > 0,
  })
}

// Crear o editar UN producto. El stock NO se escribe en valor absoluto: solo
// se aplican las bodegas que el usuario tocó, y como diferencia contra lo que
// hay en la base en ese momento. Antes se hacía un upsert con el stock que
// traía la pantalla en memoria, así que guardar un producto (aunque fuera solo
// para cambiarle el precio) devolvía el stock al valor con que se había
// cargado la pantalla y borraba en silencio los descuentos de las ventas
// hechas mientras tanto desde otro computador.
export interface GuardarProductoPayload {
  producto: Producto
  /** Solo las bodegas que el usuario editó: { bodega_id: cantidad final }. */
  stockDeseado?: StockPorBodega
}

export function useGuardarProducto() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ producto: p, stockDeseado }: GuardarProductoPayload) => {
      const { error } = await supabase.from('productos').upsert(filaProducto(p, empresaId!), { onConflict: 'id' })
      if (error) throw error

      const pedido = p.tipo === 'servicio' ? {} : (stockDeseado ?? {})
      if (Object.keys(pedido).length) {
        const { data: filas, error: eStock } = await supabase
          .from('producto_stock')
          .select('bodega_id,cantidad')
          .eq('producto_id', p.id)
        if (eStock) throw eStock

        const ajustes = deltasDeStock(p.id, pedido, stockPorBodega(filas))
        if (ajustes.length) {
          const { error: eAjuste } = await supabase.rpc('fn_fijar_stock_manual', {
            ajustes, p_empresa_id: empresaId,
          })
          if (eAjuste) throw eAjuste
        }
      }
    },
    // Sin invalidate: el eco de Realtime (arriba) refresca esa fila puntual.
    onMutate: async ({ producto: p }: GuardarProductoPayload) => {
      await qc.cancelQueries({ queryKey: ['productos', empresaId] })
      const prev = qc.getQueryData<Producto[]>(['productos', empresaId])
      qc.setQueryData<Producto[]>(['productos', empresaId], (old = []) => {
        const idx = old.findIndex((x) => x.id === p.id)
        if (idx >= 0) {
          const copy = [...old]
          copy[idx] = p
          return copy
        }
        return [p, ...old]
      })
      return { prev }
    },
    onError: (_e, _p, ctx) => { if (ctx?.prev) qc.setQueryData(['productos', empresaId], ctx.prev) },
  })
}

export function useEliminarProducto() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('productos').delete().eq('id', id).eq('empresa_id', empresaId!)
      if (error) throw error
    },
    onMutate: async (id: string) => {
      await qc.cancelQueries({ queryKey: ['productos', empresaId] })
      const prev = qc.getQueryData<Producto[]>(['productos', empresaId])
      qc.setQueryData<Producto[]>(['productos', empresaId], (old = []) => old.filter((p) => p.id !== id))
      return { prev }
    },
    onError: (_e, _id, ctx) => { if (ctx?.prev) qc.setQueryData(['productos', empresaId], ctx.prev) },
  })
}

export function useEliminarTodosProductos() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from('productos').delete().eq('empresa_id', empresaId!)
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['productos', empresaId] }),
  })
}

// Importación masiva (Excel). 'reemplazar' borra el catálogo antes de insertar.
export function useImportarProductos() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ productos, modo }: { productos: Producto[]; modo: 'reemplazar' | 'agregar' }) => {
      if (modo === 'reemplazar') {
        const { error } = await supabase.from('productos').delete().eq('empresa_id', empresaId!)
        if (error) throw error
      }
      const rows = productos.map(p => filaProducto(p, empresaId!))
      for (let i = 0; i < rows.length; i += 200) {
        const { error } = await supabase.from('productos').upsert(rows.slice(i, i + 200), { onConflict: 'id' })
        if (error) throw error
      }
      // El stock de la planilla también entra como diferencia contra la base:
      // una importación de precios no puede revivir el stock de ayer. En modo
      // 'reemplazar' el catálogo se acaba de borrar, así que la diferencia es
      // el valor completo de la planilla.
      const conStock = productos.filter(p => p.tipo !== 'servicio' && Object.keys(p.stock_sucursales ?? {}).length > 0)
      for (let i = 0; i < conStock.length; i += 200) {
        const lote = conStock.slice(i, i + 200)
        const { data: filas, error: eStock } = await supabase
          .from('producto_stock')
          .select('producto_id,bodega_id,cantidad')
          .in('producto_id', lote.map(p => p.id))
        if (eStock) throw eStock

        const porProducto = new Map<string, { bodega_id: string; cantidad: number }[]>()
        for (const f of filas ?? []) {
          const lista = porProducto.get(f.producto_id) ?? []
          lista.push({ bodega_id: f.bodega_id, cantidad: f.cantidad })
          porProducto.set(f.producto_id, lista)
        }

        const ajustes = lote.flatMap(p =>
          deltasDeStock(p.id, p.stock_sucursales ?? {}, stockPorBodega(porProducto.get(p.id))))
        if (ajustes.length) {
          const { error } = await supabase.rpc('fn_fijar_stock_manual', { ajustes, p_empresa_id: empresaId })
          if (error) throw error
        }
      }
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['productos', empresaId] }),
  })
}

// Fija el stock de una sucursal a un valor ABSOLUTO (corrección manual: "acá hay 5").
// Distinto de useAjustarStock, que suma/resta un delta.
// Además reconcilia los lotes FIFO para que las capas de costo no se separen del stock
// (si baja, consume los más antiguos; si sube, crea una capa con el costo actual).
// No genera asiento contable: la diferencia no afecta la utilidad.
export function useFijarStock() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ producto_id, bodega_id, cantidad }: { producto_id: string; bodega_id: string; cantidad: number }) => {
      const cant = Math.max(0, Math.round(cantidad))
      const productos = qc.getQueryData<Producto[]>(['productos', empresaId]) ?? []
      // El "antes" se lee de la base, no de la caché: si entremedio hubo una
      // venta, la caché está vieja y el delta calculado sobre ella devolvía el
      // stock al valor anterior al descuento.
      const { data: filaActual, error: eActual } = await supabase
        .from('producto_stock')
        .select('cantidad')
        .eq('producto_id', producto_id)
        .eq('bodega_id', bodega_id)
        .maybeSingle()
      if (eActual) throw eActual
      const antes = Number(filaActual?.cantidad) || 0
      // Aplica solo la diferencia observada (delta), vía la misma función
      // atómica que usan venta/OC/traslados — nunca un SET absoluto. Antes
      // esto escribía el valor final directo (upsert de `cantidad`), así que
      // si una venta descontaba stock entre que se abría el conteo y se
      // guardaba, el conteo pisaba ese descuento y lo borraba en silencio.
      const delta = cant - antes
      if (delta !== 0) {
        // `fn_fijar_stock_manual` y no `fn_ajustar_stock`: esta última está
        // revocada para el navegador (solo la usan las funciones de venta y
        // compra por dentro). El envoltorio agrega el control de rol.
        const { error } = await supabase.rpc('fn_fijar_stock_manual', { ajustes: [{ producto_id, bodega_id, delta }], p_empresa_id: empresaId })
        if (error) throw error
      }

      const costo = productos.find(p => p.id === producto_id)?.precio_compra ?? 0
      const lotes = (qc.getQueryData<LoteInventario[]>(['lotes_inventario', empresaId]) ?? [])
      const reconciliados = reconciliarLotes(lotes, producto_id, bodega_id, cant, costo)
      if (reconciliados !== lotes) {
        // Persistir de verdad en la tabla relacional. Antes esto se "fingía"
        // escribiendo a una clave de erp_data que ya nadie lee y pisando
        // directo la caché de React Query — la fila real en lotes_inventario
        // nunca se tocaba, dejando lotes fantasma (existían en pantalla pero
        // no en la base de datos) que después reventaban al venderlos.
        const idsOriginales = new Set(lotes.map(l => l.id))
        const nuevos = reconciliados.filter(l => !idsOriginales.has(l.id))
        const modificados = reconciliados.filter(l => {
          const original = lotes.find(o => o.id === l.id)
          return original && original.cantidad_restante !== l.cantidad_restante
        })

        if (nuevos.length) {
          const rows = nuevos.map(l => ({ id: l.id, empresa_id: empresaId!, ...filaLoteParcial(l) }))
          const { error: insErr } = await supabase.from('lotes_inventario').insert(rows)
          if (insErr) throw insErr
        }
        for (const l of modificados) {
          const { error: updErr } = await supabase
            .from('lotes_inventario')
            .update({ cantidad_restante: l.cantidad_restante })
            .eq('id', l.id)
            .eq('empresa_id', empresaId!)
          if (updErr) throw updErr
        }
        qc.setQueryData(['lotes_inventario', empresaId], reconciliados)
      }
    },
    onSuccess: (_data, v) => {
      const cant = Math.max(0, Math.round(v.cantidad))
      qc.setQueryData(['productos', empresaId], (old: Producto[] | undefined) =>
        (old ?? []).map(p => p.id === v.producto_id
          ? { ...p, stock_sucursales: { ...(p.stock_sucursales ?? {}), [v.bodega_id]: cant } }
          : p),
      )
    },
  })
}

// Ajuste de stock por delta (venta = negativo, recepción = positivo).
// Va por la función `fn_ajustar_stock` de Postgres: es atómica, así que dos
// ventas simultáneas del mismo producto no se pisan (no se pierde ningún descuento).
export type AjusteStock = { producto_id: string; bodega_id: string; delta: number }

export function useAjustarStock() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (ajustes: AjusteStock[]) => {
      const validos = ajustes.filter(a => a.producto_id && a.bodega_id && a.delta !== 0)
      if (!validos.length) return
      const { error } = await supabase.rpc('fn_fijar_stock_manual', { ajustes: validos, p_empresa_id: empresaId })
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['productos', empresaId] }),
  })
}

export interface RegistrarTrasladoPayload {
  origenId: string
  destinoId: string
  lineas: { producto_id: string; cantidad: number }[]
  movimiento: Movimiento
}

/** Traslada stock y registra el movimiento como una única operación SQL. */
export function useRegistrarTraslado() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (payload: RegistrarTrasladoPayload) => {
      const { error } = await supabase.rpc('fn_registrar_traslado', {
        p_origen_id: payload.origenId,
        p_destino_id: payload.destinoId,
        p_lineas: payload.lineas,
        p_movimiento: payload.movimiento,
        p_empresa_id: empresaId,
      })
      if (error) throw error
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['productos', empresaId] })
      void qc.invalidateQueries({ queryKey: ['movimientos_inventario', empresaId] })
    },
  })
}

// ── Tomas de inventario (conteo físico) ───────────────────────

export function useConteos() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['conteos_inventario', empresaId],
    queryFn: () => dbGet<ConteoInventario[] | string>(empresaId!, 'conteos_inventario'),
    enabled: !!empresaId,
    select: (data) => {
      if (typeof data === 'string') {
        try { return JSON.parse(data) as ConteoInventario[] } catch { return [] }
      }
      return (data as ConteoInventario[]) ?? []
    },
  })
}

export function useGuardarConteos() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (conteos: ConteoInventario[]) => dbSet(empresaId!, 'conteos_inventario', conteos),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['conteos_inventario', empresaId] }),
  })
}

/**
 * Guarda la toma y todos sus ajustes de stock/FIFO en una sola transacción.
 * El servidor vuelve a leer el stock bajo lock y devuelve la versión realmente
 * persistida, con sistema y diferencia calculados allí.
 */
export function useRegistrarConteo() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (conteo: ConteoInventario) => {
      const { data, error } = await supabase.rpc('fn_registrar_conteo', {
        p_conteo: conteo,
        p_empresa_id: empresaId,
      })
      if (error) throw error
      return data as ConteoInventario
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['conteos_inventario', empresaId] })
      void qc.invalidateQueries({ queryKey: ['productos', empresaId] })
      void qc.invalidateQueries({ queryKey: ['lotes_inventario', empresaId] })
    },
  })
}

// ── Lotes de inventario (costeo FIFO) ─────────────────────────

// Tabla relacional `lotes_inventario` (migrada desde el blob erp_data/lotes_inventario).
// A diferencia de ventas/órdenes, una sola acción de negocio (vender, recibir una OC)
// puede tocar VARIOS lotes a la vez (consumo FIFO de capas de costo) — por eso acá los
// hooks reciben arrays, pero siguen siendo escrituras acotadas a los lotes involucrados,
// nunca una reescritura de los ~1400 lotes de la empresa.
const LOTE_COLS = [
  'producto_id', 'bodega_id', 'cantidad_inicial', 'cantidad_restante', 'costo_unitario',
  'origen', 'oc_id', 'oc_item_id', 'fecha', 'creado_en',
] as const

function hidratarLote(row: Record<string, unknown>): LoteInventario {
  return {
    id: row.id as string,
    producto_id: row.producto_id as string,
    bodega_id: row.bodega_id as string,
    cantidad_inicial: Number(row.cantidad_inicial ?? 0),
    cantidad_restante: Number(row.cantidad_restante ?? 0),
    costo_unitario: Number(row.costo_unitario ?? 0),
    origen: (row.origen as LoteInventario['origen']) ?? 'apertura',
    oc_id: row.oc_id as string | undefined,
    oc_item_id: row.oc_item_id as string | undefined,
    fecha: (row.fecha as string) ?? '',
    creado_en: (row.creado_en as string) ?? '',
  }
}

function filaLoteParcial(l: Partial<LoteInventario>): Record<string, unknown> {
  const row: Record<string, unknown> = {}
  for (const k of LOTE_COLS) {
    if (k in l) {
      const v = (l as Record<string, unknown>)[k]
      row[k] = v === undefined ? null : v
    }
  }
  return row
}

export function useLotes() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['lotes_inventario', empresaId],
    queryFn: async () => {
      const PAGE = 1000
      const filas: Record<string, unknown>[] = []
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('lotes_inventario')
          .select('*')
          .eq('empresa_id', empresaId!)
          // Orden fijo obligatorio al paginar: sin ORDER BY, Postgres puede
          // devolver una fila en dos páginas y saltarse otra (filas repetidas
          // y otras que no aparecen hasta recargar).
          .order('id')
          .range(from, from + PAGE - 1)
        if (error) throw error
        filas.push(...(data ?? []))
        if (!data || data.length < PAGE) break
      }
      return filas.map(hidratarLote)
    },
    enabled: !!empresaId,
  })
}

// Trae solo los lotes activos (cantidad_restante > 0) de un set puntual de
// productos en una bodega — para el costeo FIFO al confirmar una venta. A
// diferencia de useLotes() (que precarga TODA la tabla, hoy 1400+ filas, cada
// vez que se abre el POS), esto se llama una vez al momento de cobrar y solo
// trae los productos que están en ese carrito puntual.
export async function fetchLotesActivosParaVenta(
  empresaId: string,
  productoIds: string[],
  bodegaId: string,
): Promise<LoteInventario[]> {
  if (!productoIds.length || !bodegaId) return []
  const { data, error } = await supabase
    .from('lotes_inventario')
    .select('id, producto_id, bodega_id, cantidad_inicial, cantidad_restante, costo_unitario, origen, oc_id, oc_item_id, fecha, creado_en')
    .eq('empresa_id', empresaId)
    .eq('bodega_id', bodegaId)
    .in('producto_id', productoIds)
    .gt('cantidad_restante', 0)
    .order('creado_en', { ascending: true })
  if (error) throw error
  return (data ?? []).map(hidratarLote)
}

// Crea uno o varios lotes nuevos (recepción de OC, apertura de stock). Batch de 200.
export function useCrearLotes() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (nuevos: LoteInventario[]) => {
      const rows = nuevos.map(l => ({ id: l.id, empresa_id: empresaId!, ...filaLoteParcial(l) }))
      for (let i = 0; i < rows.length; i += 200) {
        const { error } = await supabase.from('lotes_inventario').insert(rows.slice(i, i + 200))
        if (error) throw error
      }
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['lotes_inventario', empresaId] }),
  })
}

// Actualiza solo `cantidad_restante` de los lotes consumidos por FIFO en una venta.
// UPDATE (no upsert): si el lote de ese id no existiera, un upsert intentaría
// INSERTAR una fila nueva con solo estos 2 campos y reventaría por NOT NULL en
// producto_id/bodega_id/etc. — esta función solo debe tocar lotes que ya
// existen, nunca crear uno a medias.
export function useActualizarLotes() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (cambios: { id: string; cantidad_restante: number }[]) => {
      if (!cambios.length) return
      for (const c of cambios) {
        const { error } = await supabase
          .from('lotes_inventario')
          .update({ cantidad_restante: c.cantidad_restante })
          .eq('id', c.id)
          .eq('empresa_id', empresaId!)
        if (error) throw error
      }
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['lotes_inventario', empresaId] }),
  })
}

// ── Bodegas ───────────────────────────────────────────────────

export function useBodegas() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['bodegas', empresaId],
    queryFn: () => dbGet<Bodega[] | string>(empresaId!, 'bodegas'),
    enabled: !!empresaId,
    select: (data) => {
      if (typeof data === 'string') { try { return JSON.parse(data) as Bodega[] } catch { return [] } }
      return (data as Bodega[]) ?? []
    },
  })
}

export function useGuardarBodegas() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (bodegas: Bodega[]) => dbSet(empresaId!, 'bodegas', bodegas),
    // Optimista: al reordenar arrastrando, la lista no vuelve a su orden viejo mientras guarda.
    onMutate: async (bodegas: Bodega[]) => {
      await qc.cancelQueries({ queryKey: ['bodegas', empresaId] })
      const prev = qc.getQueryData(['bodegas', empresaId])
      qc.setQueryData(['bodegas', empresaId], bodegas)
      return { prev }
    },
    onError: (_e, _b, ctx) => { if (ctx) qc.setQueryData(['bodegas', empresaId], ctx.prev) },
    onSettled: () => void qc.invalidateQueries({ queryKey: ['bodegas', empresaId] }),
  })
}

// ── Movimientos de inventario ─────────────────────────────────

// movimientos_inventario es tabla real (una fila por movimiento) — antes
// mov_inventario era un array JSON completo en erp_data que se reemplazaba
// entero en cada guardado, así que dos ventas/recepciones simultáneas podían
// perder por completo el movimiento de la otra.
// Antes no tenía límite alguno — dependía del tope silencioso de 1000 filas
// de PostgREST, así que en una empresa con mucho historial los movimientos
// más viejos simplemente desaparecían de la vista sin aviso. Con un límite
// explícito, al menos queda claro (MOVIMIENTOS_LIMITE, usado por la UI para
// avisar si hay más historial del que se muestra).
export const MOVIMIENTOS_LIMITE = 500

export function useMovimientos() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['movimientos_inventario', empresaId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('movimientos_inventario')
        .select('*')
        .eq('empresa_id', empresaId!)
        .order('creado_en', { ascending: false })
        .limit(MOVIMIENTOS_LIMITE)
      if (error) throw error
      return (data ?? []).map((r) => ({
        id: r.id as string,
        fecha: r.fecha as string,
        hora: r.hora as string | undefined,
        tipo: r.tipo as Movimiento['tipo'],
        productos: r.productos as Movimiento['productos'],
        bodega_origen: r.bodega_origen as string | undefined,
        bodega_destino: r.bodega_destino as string | undefined,
        referencia: r.referencia as string | undefined,
        referencia_id: r.referencia_id as string | undefined,
        notas: r.notas as string | undefined,
        usuario: r.usuario as string | undefined,
      })) as Movimiento[]
    },
    enabled: !!empresaId,
  })
}

export function useCrearMovimiento() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (mov: Movimiento) => {
      const { error } = await supabase.from('movimientos_inventario').insert({
        id: mov.id,
        empresa_id: empresaId!,
        fecha: mov.fecha,
        hora: mov.hora,
        tipo: mov.tipo,
        productos: mov.productos,
        bodega_origen: mov.bodega_origen,
        bodega_destino: mov.bodega_destino,
        referencia: mov.referencia,
        referencia_id: mov.referencia_id,
        notas: mov.notas,
        usuario: mov.usuario,
      })
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['movimientos_inventario', empresaId] }),
  })
}

// ── Clientes ──────────────────────────────────────────────────

function parseArr<T>(data: T[] | string | null): T[] {
  if (!data) return []
  if (typeof data === 'string') { try { return JSON.parse(data) } catch { return [] } }
  return data as T[]
}

// Tabla relacional `clientes` (migrada desde el blob erp_data/clientes).
const CLIENTE_COLS = ['nombre', 'apellido', 'rut', 'email', 'tel', 'direccion', 'fecha_creacion'] as const

function hidratarCliente(row: Record<string, unknown>): Cliente {
  return {
    id: row.id as string,
    nombre: (row.nombre as string) ?? '',
    apellido: row.apellido as string | undefined,
    rut: row.rut as string | undefined,
    email: row.email as string | undefined,
    tel: row.tel as string | undefined,
    direccion: row.direccion as string | undefined,
    fecha_creacion: row.fecha_creacion as string | undefined,
  }
}

function filaClienteParcial(c: Partial<Cliente>): Record<string, unknown> {
  const row: Record<string, unknown> = {}
  for (const k of CLIENTE_COLS) {
    if (k in c) {
      const v = (c as Record<string, unknown>)[k]
      row[k] = v === undefined ? null : v
    }
  }
  return row
}

export function useClientes() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  const instanceId = useId()

  // Realtime: inyecta el cambio directo en la caché (mismo patrón que Órdenes).
  useEffect(() => {
    if (!empresaId) return
    const channel = supabase
      .channel(`rt-clientes-${empresaId}-${instanceId}-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'clientes', filter: `empresa_id=eq.${empresaId}` },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const oldId = (payload.old as { id?: string }).id
            if (!oldId) return
            qc.setQueryData<Cliente[]>(['clientes', empresaId], (old = []) => old.filter((c) => c.id !== oldId))
            return
          }
          const cliente = hidratarCliente(payload.new as Record<string, unknown>)
          qc.setQueryData<Cliente[]>(['clientes', empresaId], (old = []) => {
            const idx = old.findIndex((c) => c.id === cliente.id)
            if (idx >= 0) {
              const copy = [...old]
              copy[idx] = cliente
              return copy
            }
            return [cliente, ...old]
          })
        },
      )
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [empresaId, qc, instanceId])

  return useQuery({
    queryKey: ['clientes', empresaId],
    queryFn: async () => {
      const PAGE = 1000
      const filas: Record<string, unknown>[] = []
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('clientes')
          .select('*')
          .eq('empresa_id', empresaId!)
          // Orden fijo obligatorio al paginar: sin ORDER BY, Postgres puede
          // devolver una fila en dos páginas y saltarse otra (filas repetidas
          // y otras que no aparecen hasta recargar).
          // Por fecha de creación (como se veían antes) y el id para desempatar.
          .order('created_at')
          .order('id')
          .range(from, from + PAGE - 1)
        if (error) throw error
        filas.push(...(data ?? []))
        if (!data || data.length < PAGE) break
      }
      return filas.map(hidratarCliente)
    },
    enabled: !!empresaId,
  })
}

// Búsqueda server-side (ilike + índice) por nombre, apellido, RUT o teléfono.
// Para selectores dentro de un modal (ej. elegir cliente en una orden o venta)
// que no necesitan el directorio completo, solo encontrar 1-2 coincidencias.
export function useBuscarClientes(query: string) {
  const { empresaId } = useAuth()
  const safe = query.replace(/[%,()]/g, ' ').trim()
  // El RUT se guarda formateado con puntos ("19.078.135-K"): un ilike literal
  // de lo tipeado ("1907813", sin puntos) nunca calza porque los puntos cortan
  // la secuencia de dígitos. Se arma además un patrón "suelto" (un % entre cada
  // carácter) que matchea los mismos dígitos sin importar dónde caigan los puntos.
  const rutDigits = soloRutDigits(safe)
  const rutClause = rutDigits ? `,rut.ilike.%${rutDigits.split('').join('%')}%` : ''
  return useQuery({
    queryKey: ['clientes', empresaId, 'buscar', safe],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('clientes')
        .select('*')
        .eq('empresa_id', empresaId!)
        .or(`nombre.ilike.%${safe}%,apellido.ilike.%${safe}%,rut.ilike.%${safe}%${rutClause},tel.ilike.%${safe}%`)
        .limit(8)
      if (error) throw error
      return (data ?? []).map(hidratarCliente)
    },
    enabled: !!empresaId && safe.length > 0,
  })
}

export function useCrearCliente() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (c: Cliente) => {
      const row = { id: c.id, empresa_id: empresaId!, ...filaClienteParcial(c) }
      const { error } = await supabase.from('clientes').insert(row)
      if (error) throw error
    },
    // Sin invalidate: el eco de Realtime (arriba) ya trae la fila confirmada.
    onMutate: async (c: Cliente) => {
      await qc.cancelQueries({ queryKey: ['clientes', empresaId] })
      const prev = qc.getQueryData<Cliente[]>(['clientes', empresaId])
      qc.setQueryData<Cliente[]>(['clientes', empresaId], (old = []) => [c, ...old])
      return { prev }
    },
    onError: (_e, _c, ctx) => { if (ctx?.prev) qc.setQueryData(['clientes', empresaId], ctx.prev) },
  })
}

export function useActualizarCliente() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (c: Partial<Cliente> & { id: string }) => {
      const { id, ...rest } = c
      const { error } = await supabase.from('clientes').update(filaClienteParcial(rest)).eq('id', id).eq('empresa_id', empresaId!)
      if (error) throw error
    },
    onMutate: async (c: Partial<Cliente> & { id: string }) => {
      await qc.cancelQueries({ queryKey: ['clientes', empresaId] })
      const prev = qc.getQueryData<Cliente[]>(['clientes', empresaId])
      qc.setQueryData<Cliente[]>(['clientes', empresaId], (old = []) =>
        old.map((x) => (x.id === c.id ? { ...x, ...c } : x)))
      return { prev }
    },
    onError: (_e, _c, ctx) => { if (ctx?.prev) qc.setQueryData(['clientes', empresaId], ctx.prev) },
  })
}

export function useEliminarCliente() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('clientes').delete().eq('id', id).eq('empresa_id', empresaId!)
      if (error) throw error
    },
    onMutate: async (id: string) => {
      await qc.cancelQueries({ queryKey: ['clientes', empresaId] })
      const prev = qc.getQueryData<Cliente[]>(['clientes', empresaId])
      qc.setQueryData<Cliente[]>(['clientes', empresaId], (old = []) => old.filter((c) => c.id !== id))
      return { prev }
    },
    onError: (_e, _id, ctx) => { if (ctx?.prev) qc.setQueryData(['clientes', empresaId], ctx.prev) },
  })
}

// Importación masiva (historial gestioo) — upsert por lotes, igual patrón que useImportarOrdenes.
export function useImportarClientes() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (clientes: Cliente[]) => {
      const rows = clientes.map(c => ({ id: c.id, empresa_id: empresaId!, ...filaClienteParcial(c) }))
      for (let i = 0; i < rows.length; i += 200) {
        const { error } = await supabase.from('clientes').upsert(rows.slice(i, i + 200), { onConflict: 'id' })
        if (error) throw error
      }
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['clientes', empresaId] }),
  })
}

// ── Proveedores ───────────────────────────────────────────────

export function useProveedores() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['proveedores', empresaId],
    queryFn: () => dbGet<Proveedor[] | string>(empresaId!, 'proveedores'),
    enabled: !!empresaId,
    select: (data) => parseArr<Proveedor>(data as Proveedor[] | string | null),
  })
}

export function useGuardarProveedores() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (provs: Proveedor[]) => dbSet(empresaId!, 'proveedores', provs),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['proveedores', empresaId] }),
  })
}

// ── Ventas ────────────────────────────────────────────────────

const METODOS_PAGO_DEFAULT: MetodoPago[] = [
  { id: 'efectivo', icon: 'cash', label: 'Efectivo', desc: 'Billetes y monedas' },
  { id: 'tarjeta',  icon: 'card', label: 'Tarjeta',  desc: 'Débito / Crédito' },
  { id: 'transfer', icon: 'bank', label: 'Transferencia', desc: 'Banco / Wallet' },
]

export function useMetodosPago() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['metodos_pago', empresaId],
    queryFn: () => dbGet<MetodoPago[] | string>(empresaId!, 'metodos_pago'),
    enabled: !!empresaId,
    select: (data) => {
      const arr = parseArr<MetodoPago>(data as MetodoPago[] | string | null)
      return arr.length ? arr : METODOS_PAGO_DEFAULT
    },
  })
}

// Antes de borrar un método de pago desde Configuración, hay que saber si
// alguna venta ya lo usa: si se borra igual, esa venta queda apuntando a un id
// que no existe en ningún lado, y cada pantalla que traduce el id a un nombre
// termina mostrando el id crudo — es justo lo que le pasó a un id borrado hace
// tiempo. Se usa `count: 'exact', head: true` para no traer ninguna fila,
// solo el número.
export async function contarVentasConMetodo(empresaId: string, metodoId: string): Promise<number> {
  const { data, error } = await supabase.rpc('fn_contar_ventas_metodo_pago', {
    p_metodo_pago: metodoId,
    p_empresa_id: empresaId,
  })
  if (error) throw error
  return Number(data) || 0
}

export interface VentasConfig {
  permitirVentasSinStock: boolean
}

const VENTAS_CONFIG_DEFAULT: VentasConfig = { permitirVentasSinStock: true }

export function useVentasConfig() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['ventas_config', empresaId],
    queryFn: () => dbGet<Partial<VentasConfig>>(empresaId!, 'ventas_config'),
    enabled: !!empresaId,
    select: (data): VentasConfig => ({ ...VENTAS_CONFIG_DEFAULT, ...(data ?? {}) }),
  })
}

export function useGuardarVentasConfig() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (config: VentasConfig) => dbSet(empresaId!, 'ventas_config', config),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['ventas_config', empresaId] }),
  })
}

// Ventas: tabla relacional `ventas` + `venta_items` (migradas desde el blob erp_data).
// Mismo patrón que Productos: id TEXT (preserva los ids generados por uid()), paginación
// server-side con .range(), y una fila por venta en vez de reescribir un array completo.
const VENTA_COLS = 'id,numero,fecha,estado,cliente,metodo_pago,pagos,branch_id,branch_nombre,bodega_id,caja_id,ot_id,ot_num,tipo_doc,total,total_iva,fecha_creacion,venta_items(id,producto_id,producto_nombre,cantidad,precio_neto,precio_iva,descuento,subtotal,costo_unitario,costo_total)'

function hidratarVenta(row: Record<string, unknown>): Venta {
  const items = (row.venta_items as VentaItem[] | undefined) ?? []
  return {
    id: row.id as string,
    numero: row.numero as string,
    fecha: row.fecha as string,
    estado: row.estado as Venta['estado'],
    cliente: (row.cliente as string) ?? '',
    metodo_pago: (row.metodo_pago as string) ?? '',
    pagos: Array.isArray(row.pagos)
      ? (row.pagos as { metodo_pago?: unknown; monto?: unknown }[]).map(p => ({
          metodo_pago: String(p.metodo_pago ?? ''),
          monto: Number(p.monto) || 0,
        }))
      : undefined,
    branchId: (row.branch_id as string) ?? '',
    branchNombre: (row.branch_nombre as string) ?? '',
    bodega_id: (row.bodega_id as string) ?? '',
    cajaId: (row.caja_id as string) ?? '',
    otId: (row.ot_id as string | null) ?? null,
    otNum: (row.ot_num as string | null) ?? null,
    tipo_doc: row.tipo_doc as Venta['tipo_doc'],
    total: Number(row.total) || 0,
    total_iva: Number(row.total_iva) || 0,
    fecha_creacion: row.fecha_creacion as string,
    items,
  }
}

function filaVenta(v: Venta, empresaId: string) {
  return {
    id: v.id,
    empresa_id: empresaId,
    numero: v.numero,
    fecha: v.fecha,
    estado: v.estado,
    cliente: v.cliente,
    metodo_pago: v.metodo_pago,
    pagos: v.pagos ?? null,
    branch_id: v.branchId,
    branch_nombre: v.branchNombre,
    bodega_id: v.bodega_id,
    caja_id: v.cajaId,
    ot_id: v.otId,
    ot_num: v.otNum,
    tipo_doc: v.tipo_doc ?? null,
    total: v.total,
    total_iva: v.total_iva,
    fecha_creacion: v.fecha_creacion,
  }
}

function filasVentaItems(v: Venta, empresaId: string) {
  return v.items.map(i => ({
    id: i.id,
    venta_id: v.id,
    empresa_id: empresaId,
    producto_id: i.producto_id,
    producto_nombre: i.producto_nombre,
    cantidad: i.cantidad,
    precio_neto: i.precio_neto,
    precio_iva: i.precio_iva,
    descuento: i.descuento,
    subtotal: i.subtotal,
    costo_unitario: i.costo_unitario ?? null,
    costo_total: i.costo_total ?? null,
  }))
}

// Suscripción Realtime a `ventas`. Antes vivía dentro de useVentas() (la
// descarga de la tabla completa), lo que tenía dos problemas: la lista de
// Ventas —que es la que se mira en vivo— NO usaba ese hook, así que el
// Realtime de esa pantalla solo se activaba de casualidad si había otra
// montada al mismo tiempo; y para tenerlo había que pagar la descarga entera.
// Ahora es un hook aparte, sin datos, que monta directamente VentasListTab.
export function useVentasRealtime() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  const instanceId = useId()

  useEffect(() => {
    if (!empresaId) return
    const channel = supabase
      .channel(`rt-ventas-${empresaId}-${instanceId}-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'ventas', filter: `empresa_id=eq.${empresaId}` },
        () => {
          // Se invalida en vez de inyectar la fila a mano: ya no existe una
          // única lista de ventas en caché, sino varias vistas acotadas
          // (paginada, resumen, por rango, por cliente, búsqueda). El prefijo
          // ['ventas', empresaId] cubre todas las variantes de una sola vez.
          void qc.invalidateQueries({ queryKey: ['ventas-paginadas', empresaId] })
          void qc.invalidateQueries({ queryKey: ['ventas-resumen', empresaId] })
          void qc.invalidateQueries({ queryKey: ['ventas', empresaId] })
        },
      )
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [empresaId, qc, instanceId])
}

// Ventas acotadas a un rango de fechas. La usan el Dashboard (período visible
// + anterior, para comparar), Estadísticas (el rango elegido) y el POS/Caja
// (solo el día de hoy, para los totales de la caja abierta).
// No mantiene Realtime propio: las mutaciones de venta invalidan el prefijo
// ['ventas', empresaId], que alcanza a todas estas variantes.
export function useVentasEnRango(desde: string, hasta: string, activo = true) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['ventas', empresaId, 'rango', desde, hasta],
    queryFn: async () => {
      // Supabase limita cada respuesta a 1.000 filas. El Dashboard pide el
      // período visible más el comparable anterior y una empresa con muchas
      // ventas puede superar ese límite: antes se recibía solo una parte del
      // rango y el mes actual podía aparecer en $0 aunque sí tuviera ventas.
      // Se pagina con un orden estable para no omitir ni repetir registros.
      const PAGE = 500
      const filas: Record<string, unknown>[] = []
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('ventas')
          .select(VENTA_COLS)
          .eq('empresa_id', empresaId!)
          .gte('fecha', desde)
          .lte('fecha', hasta)
          .order('fecha', { ascending: true })
          .order('id', { ascending: true })
          .range(from, from + PAGE - 1)
        if (error) throw error
        filas.push(...(data ?? []))
        if (!data || data.length < PAGE) break
      }
      return filas.map(hidratarVenta)
    },
    enabled: !!empresaId && !!desde && !!hasta && activo,
  })
}

// Últimas N ventas pagadas sin importar el período seleccionado — para el
// widget de actividad reciente del Dashboard.
export function useUltimasVentas(limite = 5) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['ventas', empresaId, 'ultimas', limite],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('ventas')
        .select(VENTA_COLS)
        .eq('empresa_id', empresaId!)
        .eq('estado', 'pagada')
        .order('fecha', { ascending: false })
        .order('numero', { ascending: false })
        .limit(limite)
      if (error) throw error
      return (data ?? []).map(hidratarVenta)
    },
    enabled: !!empresaId,
  })
}

// Trae UNA venta puntual por id, ya hidratada — para el deep-link ?abrir=<id>
// desde Buscar, que puede apuntar a una venta que no está en la página
// actual del listado paginado.
export function useVentaPorId(id: string | null) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['venta-por-id', empresaId, id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('ventas')
        .select(VENTA_COLS)
        .eq('id', id!)
        .eq('empresa_id', empresaId!)
        .maybeSingle()
      if (error) throw error
      return data ? hidratarVenta(data) : null
    },
    enabled: !!empresaId && !!id,
  })
}

// Ventas de UN cliente puntual — para la ficha de Clientes, que antes bajaba
// la tabla completa de ventas solo para quedarse con las de la persona
// seleccionada. `ilike` sin comodines = igualdad sin distinguir mayúsculas,
// que es la misma comparación que hacía el filtro en JS.
export function useVentasDeCliente(nombreCompleto: string | null) {
  const { empresaId } = useAuth()
  const nombre = (nombreCompleto ?? '').trim()
  return useQuery({
    queryKey: ['ventas', empresaId, 'cliente', nombre],
    queryFn: async () => {
      // `%` y `_` son comodines de ilike: se escapan para que un nombre que
      // los contenga no termine matcheando de más.
      const patron = nombre.replace(/[\\%_]/g, m => '\\' + m)
      const { data, error } = await supabase
        .from('ventas')
        .select(VENTA_COLS)
        .eq('empresa_id', empresaId!)
        .ilike('cliente', patron)
      if (error) throw error
      return (data ?? []).map(hidratarVenta)
    },
    enabled: !!empresaId && !!nombre,
  })
}

// Búsqueda de ventas por número o cliente (pantalla Buscar) — antes se bajaba
// la tabla entera y se filtraba en el navegador con includes().
export function useBuscarVentas(termino: string) {
  const { empresaId } = useAuth()
  const q = termino.trim()
  return useQuery({
    queryKey: ['ventas', empresaId, 'buscar', q],
    queryFn: async () => {
      const term = q.replace(/[%,()]/g, '')
      const { data, error } = await supabase
        .from('ventas')
        .select(VENTA_COLS)
        .eq('empresa_id', empresaId!)
        .or(`numero.ilike.%${term}%,cliente.ilike.%${term}%`)
        .order('fecha', { ascending: false })
        .order('numero', { ascending: false })
        .limit(5)
      if (error) throw error
      return (data ?? []).map(hidratarVenta)
    },
    enabled: !!empresaId && q.length >= 2,
  })
}

// Totales agregados (histórico + período + métodos de pago) calculados en el
// servidor (fn_ventas_resumen) — antes VentasListTab traía la tabla ENTERA de
// ventas al navegador (miles de filas) solo para sumar estos números en JS.
export interface VentasResumen {
  historico: { count: number; total: number; utilidad: number }
  periodo: { count: number; total_iva: number; total_neto: number; utilidad: number }
  metodos: { metodo: string; total: number; count: number }[]
  // Desglose por sucursal del período (migración 53). `branch_id` puede venir
  // null: son las ventas que quedaron sin sucursal asignada. El nombre se
  // resuelve en el cliente contra `bodegas`, porque `ventas.branch_nombre`
  // está vacío en buena parte de los datos reales.
  sucursales?: { branch_id: string | null; total_iva: number; total_neto: number; count: number; utilidad: number }[]
}

export function useVentasResumen(desde: string | null, hasta: string | null, branchId: string | null) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['ventas-resumen', empresaId, desde, hasta, branchId],
    queryFn: async () => {
      // `empresaId` ya es `impersonatedEmpresaId || empresaId` (AuthContext).
      // Sin mandarlo, la función resolvía la empresa por auth.uid() y un
      // platform admin impersonando veía SU PROPIA empresa en vez de la
      // impersonada. El servidor solo honra este valor si quien llama es
      // platform admin; para cualquier otro usuario se ignora.
      const args = { p_desde: desde, p_hasta: hasta, p_branch_id: branchId, p_empresa_id: empresaId }
      const [resumen, metodos] = await Promise.all([
        supabase.rpc('fn_ventas_resumen', args),
        supabase.rpc('fn_ventas_pagos_resumen', args),
      ])
      if (resumen.error) throw resumen.error
      if (metodos.error) throw metodos.error
      return { ...(resumen.data as VentasResumen), metodos: (metodos.data ?? []) as VentasResumen['metodos'] }
    },
    enabled: !!empresaId,
  })
}

// Lista de ventas paginada de verdad (range + count del lado del servidor) —
// antes useVentas() traía TODA la tabla para poder filtrar/paginar en el cliente.
export interface VentasPaginadasParams {
  page: number
  pageSize: number
  estado?: 'pagada' | 'anulada' | 'pendiente' | null
  desde?: string | null
  hasta?: string | null
  busqueda?: string
  branchId?: string | null
}

export function useVentasPaginadas(p: VentasPaginadasParams) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['ventas-paginadas', empresaId, p.page, p.pageSize, p.estado, p.desde, p.hasta, p.busqueda, p.branchId],
    queryFn: async () => {
      const from = p.page * p.pageSize
      const to = from + p.pageSize - 1
      let q = supabase
        .from('ventas')
        .select(VENTA_COLS, { count: 'exact' })
        .eq('empresa_id', empresaId!)
        .order('fecha', { ascending: false })
        .order('numero', { ascending: false })
        .range(from, to)
      if (p.estado) q = q.eq('estado', p.estado)
      if (p.desde) q = q.gte('fecha', p.desde)
      if (p.hasta) q = q.lte('fecha', p.hasta)
      if (p.branchId) q = q.eq('branch_id', p.branchId)
      if (p.busqueda?.trim()) {
        const term = p.busqueda.trim().replace(/[%,()]/g, '')
        q = q.or(`numero.ilike.%${term}%,cliente.ilike.%${term}%`)
      }
      const { data, error, count } = await q
      if (error) throw error
      return { ventas: (data ?? []).map(hidratarVenta), total: count ?? 0 }
    },
    enabled: !!empresaId,
    // Mantiene los datos de la página/filtro anterior visibles mientras llega
    // la nueva consulta, en vez de mostrar un spinner en cada cambio de filtro.
    placeholderData: keepPreviousData,
  })
}

// Confirma una venta completa (venta + items + movimiento de inventario +
// ajuste de stock + consumo de lotes FIFO + entrega de la OT vinculada) en
// UNA sola transacción atómica del lado del servidor (fn_confirmar_venta).
// Antes esto era 5 escrituras de red independientes y seguidas: si la
// conexión se cortaba a mitad de camino, podía quedar la venta registrada
// sin descontar stock (o viceversa). Ahora o se aplica todo, o no se aplica
// nada — igual que ya hacíamos con fn_ajustar_stock para el stock solo.
export interface ConfirmarVentaPayload {
  venta: Venta
  movimiento?: Movimiento | null
  ajustesStock?: AjusteStock[] | null
  lotes?: { id: string; cantidad_restante: number }[] | null
  orden?: {
    id: string; status: string; venta_id: string; numero_boleta?: string; delivered_at?: string
    comision_tecnica_activa?: boolean; comision_tecnica_porcentaje?: number; comision_tecnica_bruto?: number
  } | null
}

export function useConfirmarVenta() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (p: ConfirmarVentaPayload) => {
      const { error } = await supabase.rpc('fn_confirmar_venta', {
        p_venta: filaVenta(p.venta, empresaId!),
        p_items: filasVentaItems(p.venta, empresaId!),
        p_movimiento: p.movimiento ?? null,
        p_ajustes_stock: p.ajustesStock?.length ? p.ajustesStock : null,
        p_lotes: p.lotes?.length ? p.lotes : null,
        p_orden: p.orden ?? null,
        p_pagos: p.venta.pagos?.length ? p.venta.pagos : null,
        p_empresa_id: empresaId,
      })
      if (error) throw error
    },
    // Update optimista: la venta aparece al instante sin esperar el refetch
    // paginado. El eco de Realtime (arriba) reconcilia con el servidor después.
    onMutate: async (p: ConfirmarVentaPayload) => {
      await qc.cancelQueries({ queryKey: ['ventas', empresaId] })
      const prev = qc.getQueryData<Venta[]>(['ventas', empresaId])
      qc.setQueryData<Venta[]>(['ventas', empresaId], (old = []) => [p.venta, ...old])
      return { prev }
    },
    onError: (_e, _p, ctx) => { if (ctx?.prev) qc.setQueryData(['ventas', empresaId], ctx.prev) },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['movimientos_inventario', empresaId] })
      void qc.invalidateQueries({ queryKey: ['productos', empresaId] })
      void qc.invalidateQueries({ queryKey: ['lotes_inventario', empresaId] })
      void qc.invalidateQueries({ queryKey: ['ordenes-lite', empresaId] })
      // Directo, sin depender del canal Realtime (que solo corre si
      // VentasListTab está montado) — quien cobra en el POS no lo tiene abierto.
      void qc.invalidateQueries({ queryKey: ['ventas-paginadas', empresaId] })
      void qc.invalidateQueries({ queryKey: ['ventas-resumen', empresaId] })
      // Prefijo: cubre TODAS las vistas acotadas de ventas — por rango
      // ['ventas', id, 'rango', ...], por cliente y búsqueda. De la de rango
      // dependen los totales del día del POS y de Caja.
      void qc.invalidateQueries({ queryKey: ['ventas', empresaId] })
    },
  })
}

// Anula una venta existente vía RPC: cambia el estado y devuelve al stock
// disponible la cantidad vendida de cada línea (no revierte lotes_inventario
// FIFO — ver comentario en supabase/25_fn_anular_venta.sql).
export function useAnularVenta() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc('fn_anular_venta', { p_venta_id: id, p_empresa_id: empresaId })
      if (error) throw error
    },
    onMutate: async (id: string) => {
      await qc.cancelQueries({ queryKey: ['ventas', empresaId] })
      const prev = qc.getQueryData<Venta[]>(['ventas', empresaId])
      qc.setQueryData<Venta[]>(['ventas', empresaId], (old = []) =>
        old.map((v) => (v.id === id ? { ...v, estado: 'anulada' } : v)))
      return { prev }
    },
    onError: (_e, _id, ctx) => { if (ctx?.prev) qc.setQueryData(['ventas', empresaId], ctx.prev) },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['productos', empresaId] })
      void qc.invalidateQueries({ queryKey: ['movimientos_inventario', empresaId] })
      void qc.invalidateQueries({ queryKey: ['ventas-paginadas', empresaId] })
      void qc.invalidateQueries({ queryKey: ['ventas-resumen', empresaId] })
      void qc.invalidateQueries({ queryKey: ['ventas', empresaId] })
    },
  })
}

// Corregir el método de pago de una venta ya confirmada (RPC, migración 52).
// No toca montos ni stock: es el único campo de una venta cerrada que se
// puede arreglar sin anularla y rehacerla.
export function useActualizarMetodoPago() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, metodoPago }: { id: string; metodoPago: string }) => {
      const { error } = await supabase.rpc('fn_actualizar_metodo_pago', {
        p_venta_id: id, p_metodo_pago: metodoPago, p_empresa_id: empresaId,
      })
      if (error) throw error
    },
    onMutate: async ({ id, metodoPago }) => {
      await qc.cancelQueries({ queryKey: ['ventas', empresaId] })
      const prev = qc.getQueryData<Venta[]>(['ventas', empresaId])
      qc.setQueryData<Venta[]>(['ventas', empresaId], (old = []) =>
        old.map((v) => (v.id === id
          ? { ...v, metodo_pago: metodoPago, pagos: [{ metodo_pago: metodoPago, monto: v.total_iva }] }
          : v)))
      return { prev }
    },
    onError: (_e, _vars, ctx) => { if (ctx?.prev) qc.setQueryData(['ventas', empresaId], ctx.prev) },
    onSuccess: () => {
      // El resumen agrupa por método de pago, así que hay que rehacerlo.
      void qc.invalidateQueries({ queryKey: ['ventas-resumen', empresaId] })
      void qc.invalidateQueries({ queryKey: ['ventas-paginadas', empresaId] })
      void qc.invalidateQueries({ queryKey: ['ventas', empresaId] })
    },
  })
}

// ── Reportes (Estadísticas → Reportes, migración 54) ─────────────
// El servidor agrega y devuelve las TRES métricas por serie, así cambiar de
// métrica en pantalla no vuelve a consultar. `empresaId` va siempre porque ya
// es la empresa impersonada; el servidor solo lo honra si quien llama es
// platform admin de verdad.

export interface ReporteSerie {
  meses: string[]
  series: { clave: string; nombre: string; total_u: number; unidades: number[]; neto: number[]; margen: number[] }[]
  totales: { unidades: number; neto: number; margen: number }
}

export function useReporteSerie(p: {
  desde: string; hasta: string; agrupacion: 'producto' | 'categoria'
  productoIds: string[]; branchId: string | null
}) {
  const { empresaId } = useAuth()
  // Sin productos elegidos no hay nada que graficar: se evita la consulta.
  const habilitado = !!empresaId && (p.agrupacion === 'categoria' || p.productoIds.length > 0)
  return useQuery({
    queryKey: ['reporte-serie', empresaId, p.desde, p.hasta, p.agrupacion, p.productoIds.join(','), p.branchId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('fn_reporte_serie', {
        p_desde: p.desde, p_hasta: p.hasta, p_agrupacion: p.agrupacion,
        p_producto_ids: p.productoIds.length ? p.productoIds : null,
        p_branch_id: p.branchId, p_empresa_id: empresaId,
      })
      if (error) throw error
      return data as ReporteSerie
    },
    enabled: habilitado,
    placeholderData: keepPreviousData,
  })
}

export interface ReporteMatriz {
  meses: string[]
  filas: { producto_id: string; nombre: string; sku: string; total: number; meses: number[] }[]
  total_por_mes: number[]
  productos_total: number
}

export function useReporteMatriz(p: { desde: string; hasta: string; branchId: string | null; limite: number }) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['reporte-matriz', empresaId, p.desde, p.hasta, p.branchId, p.limite],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('fn_reporte_matriz', {
        p_desde: p.desde, p_hasta: p.hasta, p_branch_id: p.branchId,
        p_limite: p.limite, p_offset: 0, p_empresa_id: empresaId,
      })
      if (error) throw error
      return data as ReporteMatriz
    },
    enabled: !!empresaId,
    placeholderData: keepPreviousData,
  })
}

export interface ProductoBuscado { id: string; nombre: string; sku: string; categoria: string; unidades: number }

export function useBuscarProductosReporte(p: {
  q: string; categoria: string; desde: string; hasta: string; branchId: string | null; activo: boolean
}) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['reporte-productos', empresaId, p.q, p.categoria, p.desde, p.hasta, p.branchId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('fn_reporte_buscar_productos', {
        p_q: p.q || null, p_categoria: p.categoria || null,
        p_desde: p.desde, p_hasta: p.hasta, p_branch_id: p.branchId,
        p_limite: 40, p_empresa_id: empresaId,
      })
      if (error) throw error
      return data as { productos: ProductoBuscado[]; coinciden: number }
    },
    // Solo consulta con el selector abierto: no tiene sentido traer el catálogo
    // mientras nadie lo está mirando.
    enabled: !!empresaId && p.activo,
    placeholderData: keepPreviousData,
  })
}

export interface ReporteRentabilidadFila {
  producto_id: string
  nombre: string
  sku: string
  unidades: number
  neto: number
  costo: number
  margen: number
}

export function useReporteRentabilidad(p: {
  desde: string; hasta: string; branchId: string | null; activo: boolean
}) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['reporte-rentabilidad', empresaId, p.desde, p.hasta, p.branchId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('fn_reporte_rentabilidad', {
        p_desde: p.desde, p_hasta: p.hasta, p_branch_id: p.branchId,
        // El agrupamiento por reparación se calcula desde los nombres; usamos
        // el máximo del RPC para no truncar los totales en períodos extensos.
        p_limite: 2000, p_empresa_id: empresaId,
      })
      if (error) throw error
      return data as { filas: ReporteRentabilidadFila[] }
    },
    enabled: !!empresaId && p.activo,
    placeholderData: keepPreviousData,
  })
}

export interface ReporteSucursalFila {
  branch_id: string | null
  total_iva: number
  total_neto: number
  transacciones: number
  costo: number
  margen_bruto: number
}

export function useReporteSucursales(p: {
  desde: string; hasta: string; branchId: string | null
}) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['reporte-sucursales', empresaId, p.desde, p.hasta, p.branchId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('fn_reporte_sucursales', {
        p_desde: p.desde, p_hasta: p.hasta, p_branch_id: p.branchId, p_empresa_id: empresaId,
      })
      if (error) throw error
      return data as { filas: ReporteSucursalFila[] }
    },
    enabled: !!empresaId,
    placeholderData: keepPreviousData,
  })
}

// Única fuente del resultado por sucursal y consolidado (gastos de tienda,
// corporativo repartido por ventas, fuera de operación). Ver src/lib/rentabilidad.ts.
export function useRentabilidadSucursales(p: { desde: string; hasta: string }) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['rentabilidad-sucursales', empresaId, p.desde, p.hasta],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('fn_rentabilidad_sucursales', {
        p_desde: p.desde, p_hasta: p.hasta, p_empresa_id: empresaId,
      })
      if (error) throw error
      return data as RentabilidadSucursales
    },
    enabled: !!empresaId && !!p.desde && !!p.hasta,
    // "Sin permiso" no se arregla reintentando, y el Dashboard esperaría los
    // reintentos antes de pintar para quien no ve estadísticas.
    retry: (intentos, error) => intentos < 2 && !/permiso/i.test((error as Error)?.message ?? ''),
    placeholderData: keepPreviousData,
  })
}

// Reposición sugerida por sucursal (solo lectura). Ver src/lib/reposicion.ts.
export function useReposicionSugerida(diasHistoria = 30) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['reposicion', empresaId, diasHistoria],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('fn_reposicion_sugerida', {
        p_dias_historia: diasHistoria, p_empresa_id: empresaId,
      })
      if (error) throw error
      return data as Reposicion
    },
    enabled: !!empresaId,
    retry: (intentos, error) => intentos < 2 && !/permiso|encargados/i.test((error as Error)?.message ?? ''),
    placeholderData: keepPreviousData,
  })
}

export function useCajas() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['cajas_perifericas', empresaId],
    queryFn: () => dbGet<Caja[] | string>(empresaId!, 'cajas_perifericas'),
    enabled: !!empresaId,
    select: (data) => parseArr<Caja>(data as Caja[] | string | null),
  })
}

export function useCajaSesiones() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['caja_sesiones', empresaId],
    queryFn: () => dbGet<CajaSesion[] | string>(empresaId!, 'caja_sesiones'),
    enabled: !!empresaId,
    select: (data) => parseArr<CajaSesion>(data as CajaSesion[] | string | null),
  })
}

export function useGuardarCajaSesiones() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (sesiones: CajaSesion[]) => dbSet(empresaId!, 'caja_sesiones', sesiones),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['caja_sesiones', empresaId] }),
  })
}

export function useGuardarCajas() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (cajas: Caja[]) => dbSet(empresaId!, 'cajas_perifericas', cajas),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['cajas_perifericas', empresaId] }),
  })
}

export function useGuardarMetodosPago() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (metodos: MetodoPago[]) => dbSet(empresaId!, 'metodos_pago', metodos),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['metodos_pago', empresaId] }),
  })
}

export function useNextVentaNum() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['cfg', empresaId],
    queryFn: () => dbGet<Record<string, unknown>>(empresaId!, 'cfg'),
    enabled: !!empresaId,
    select: (data) => {
      const cfg = (data ?? {}) as Record<string, unknown>
      return (cfg.ventaCounter as number | undefined) ?? 0
    },
  })
}

export function useIncrementarContadorVenta() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    // siguiente_folio() es atómico en la base (lock de fila): dos ventas
    // confirmadas al mismo tiempo ya no pueden sacar el mismo número VTA-.
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('siguiente_folio', { p_tipo: 'venta', p_empresa_id: empresaId })
      if (error) throw error
      return data as number
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['cfg', empresaId] }),
  })
}

// ── Gastos ────────────────────────────────────────────────────

const DEFAULT_GASTO_CATS: GastoCat[] = [
  { id: 'cat-1',  nombre: 'Servicios',     color: '#3b82f6', icono: 'zap' },
  { id: 'cat-2',  nombre: 'RRHH',          color: '#8b5cf6', icono: 'user' },
  { id: 'cat-3',  nombre: 'Arriendo',      color: '#f59e0b', icono: 'home' },
  { id: 'cat-4',  nombre: 'Limpieza',      color: '#10b981', icono: 'sparkle' },
  { id: 'cat-5',  nombre: 'Logística',     color: '#f97316', icono: 'truck' },
  { id: 'cat-6',  nombre: 'Alimentación',  color: '#ec4899', icono: 'utensils' },
  { id: 'cat-7',  nombre: 'Mantenimiento', color: '#6b7280', icono: 'wrench' },
  { id: 'cat-8',  nombre: 'Materiales',    color: '#14b8a6', icono: 'box' },
  { id: 'cat-9',  nombre: 'Administrativo',color: '#64748b', icono: 'folder' },
  { id: 'cat-10', nombre: 'Otros',         color: '#94a3b8', icono: 'grid' },
  { id: 'cat-11', nombre: 'Servicios Tercerizados', color: '#0ea5e9', icono: 'wrench' },
]

// ── Gastos ────────────────────────────────────────────────────
// Tabla relacional `gastos` (migrada desde el blob erp_data/gastos).
// El asiento contable de cada gasto se sigue manejando aparte (blob asientos),
// vinculado por id determinístico (asientoIdDeGasto), sin cambios acá.
function hidratarGasto(row: Record<string, unknown>): Gasto {
  return {
    id: row.id as string,
    fecha: row.fecha as string,
    descripcion: (row.descripcion as string) ?? '',
    monto: Number(row.monto ?? 0),
    categoria: (row.categoria as string) ?? '',
    subcategoria: row.subcategoria as string | undefined,
    metodo: row.metodo as string | undefined,
    bodega_id: row.bodega_id as string | undefined,
    bodega_nombre: row.bodega_nombre as string | undefined,
    // Null en los gastos históricos: sin clasificar, se descuentan completos.
    con_credito_fiscal: row.con_credito_fiscal == null ? undefined : Boolean(row.con_credito_fiscal),
    monto_neto: row.monto_neto == null ? undefined : Number(row.monto_neto),
    iva: row.iva == null ? undefined : Number(row.iva),
    naturaleza: (row.naturaleza as NaturalezaGasto | null) ?? undefined,
    comportamiento: (row.comportamiento as ComportamientoGasto | null) ?? undefined,
  }
}

// Lista blanca: un campo que no esté acá se descarta en silencio al guardar.
const GASTO_FIELD_MAP: Record<string, string> = {
  fecha: 'fecha', descripcion: 'descripcion', monto: 'monto', categoria: 'categoria',
  subcategoria: 'subcategoria', metodo: 'metodo', bodega_id: 'bodega_id', bodega_nombre: 'bodega_nombre',
  con_credito_fiscal: 'con_credito_fiscal', monto_neto: 'monto_neto', iva: 'iva',
  naturaleza: 'naturaleza', comportamiento: 'comportamiento',
}

function filaGastoParcial(g: Partial<Gasto>): Record<string, unknown> {
  const row: Record<string, unknown> = {}
  for (const [k, col] of Object.entries(GASTO_FIELD_MAP)) {
    if (k in g) {
      const v = (g as Record<string, unknown>)[k]
      row[col] = v === undefined ? null : v
    }
  }
  return row
}

function ordenarPorFechaDesc(lista: Gasto[]): Gasto[] {
  return [...lista].sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0))
}

export function useGastos() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  const instanceId = useId()

  // Realtime: inyecta el cambio directo en la caché (mismo patrón que Órdenes),
  // reordenando por fecha para mantener el mismo orden que trae la query inicial.
  useEffect(() => {
    if (!empresaId) return
    const channel = supabase
      .channel(`rt-gastos-${empresaId}-${instanceId}-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'gastos', filter: `empresa_id=eq.${empresaId}` },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const oldId = (payload.old as { id?: string }).id
            if (!oldId) return
            qc.setQueryData<Gasto[]>(['gastos', empresaId], (old = []) => old.filter((g) => g.id !== oldId))
            return
          }
          const gasto = hidratarGasto(payload.new as Record<string, unknown>)
          qc.setQueryData<Gasto[]>(['gastos', empresaId], (old = []) => {
            const idx = old.findIndex((g) => g.id === gasto.id)
            const next = idx >= 0 ? old.map((g, i) => (i === idx ? gasto : g)) : [gasto, ...old]
            return ordenarPorFechaDesc(next)
          })
        },
      )
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [empresaId, qc, instanceId])

  return useQuery({
    queryKey: ['gastos', empresaId],
    queryFn: async () => {
      const PAGE = 1000
      const filas: Record<string, unknown>[] = []
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('gastos')
          .select('*')
          .eq('empresa_id', empresaId!)
          .order('fecha', { ascending: false })
          .range(from, from + PAGE - 1)
        if (error) throw error
        filas.push(...(data ?? []))
        if (!data || data.length < PAGE) break
      }
      return filas.map(hidratarGasto)
    },
    enabled: !!empresaId,
  })
}

// Gastos acotados a un rango de fechas — mismo motivo que useVentasEnRango.
export function useGastosEnRango(desde: string, hasta: string) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['gastos', empresaId, 'rango', desde, hasta],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('gastos')
        .select('*')
        .eq('empresa_id', empresaId!)
        .gte('fecha', desde)
        .lte('fecha', hasta)
        .order('fecha', { ascending: false })
      if (error) throw error
      return (data ?? []).map(hidratarGasto)
    },
    enabled: !!empresaId && !!desde && !!hasta,
  })
}

// Crea UN gasto (insert de una fila). Reemplaza el reescribir todo el array.
export function useCrearGasto() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (g: Gasto) => {
      const row = { id: g.id, empresa_id: empresaId!, ...filaGastoParcial(g) }
      const { error } = await supabase.from('gastos').insert(row)
      if (error) throw error
    },
    onMutate: async (g: Gasto) => {
      await qc.cancelQueries({ queryKey: ['gastos', empresaId] })
      const prev = qc.getQueryData<Gasto[]>(['gastos', empresaId])
      qc.setQueryData<Gasto[]>(['gastos', empresaId], (old = []) => ordenarPorFechaDesc([g, ...old]))
      return { prev }
    },
    onError: (_e, _g, ctx) => { if (ctx?.prev) qc.setQueryData(['gastos', empresaId], ctx.prev) },
  })
}

// Actualiza un gasto existente (solo los campos que cambian).
export function useActualizarGasto() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (g: Partial<Gasto> & { id: string }) => {
      const { id, ...rest } = g
      const { error } = await supabase.from('gastos').update(filaGastoParcial(rest)).eq('id', id).eq('empresa_id', empresaId!)
      if (error) throw error
    },
    onMutate: async (g: Partial<Gasto> & { id: string }) => {
      await qc.cancelQueries({ queryKey: ['gastos', empresaId] })
      const prev = qc.getQueryData<Gasto[]>(['gastos', empresaId])
      qc.setQueryData<Gasto[]>(['gastos', empresaId], (old = []) =>
        ordenarPorFechaDesc(old.map((x) => (x.id === g.id ? { ...x, ...g } : x))))
      return { prev }
    },
    onError: (_e, _g, ctx) => { if (ctx?.prev) qc.setQueryData(['gastos', empresaId], ctx.prev) },
  })
}

export function useEliminarGasto() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('gastos').delete().eq('id', id).eq('empresa_id', empresaId!)
      if (error) throw error
    },
    onMutate: async (id: string) => {
      await qc.cancelQueries({ queryKey: ['gastos', empresaId] })
      const prev = qc.getQueryData<Gasto[]>(['gastos', empresaId])
      qc.setQueryData<Gasto[]>(['gastos', empresaId], (old = []) => old.filter((g) => g.id !== id))
      return { prev }
    },
    onError: (_e, _id, ctx) => { if (ctx?.prev) qc.setQueryData(['gastos', empresaId], ctx.prev) },
  })
}

// Sugerencia de naturaleza por categoría (tabla gasto_categoria_config). Si la
// tabla aún no existe o falla la lectura, el formulario simplemente no sugiere.
export function useGastoCategoriaConfig() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['gasto_categoria_config', empresaId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('gasto_categoria_config')
        .select('categoria,subcategoria,naturaleza')
        .eq('empresa_id', empresaId!)
      if (error) throw error
      return (data ?? []) as { categoria: string; subcategoria: string; naturaleza: NaturalezaGasto }[]
    },
    enabled: !!empresaId,
    retry: false,
    select: (rows): ConfigNaturaleza =>
      new Map(rows.map(r => [claveCategoria(r.categoria, r.subcategoria), r.naturaleza])),
  })
}

// Misma tabla de reglas que la naturaleza, pero para el comportamiento frente
// a las ventas. Se mantiene como hook separado para no cambiar el contrato de
// las pantallas de rentabilidad existentes.
export function useGastoComportamientoConfig() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['gasto_comportamiento_config', empresaId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('gasto_categoria_config')
        .select('categoria,subcategoria,comportamiento')
        .eq('empresa_id', empresaId!)
      if (error) throw error
      return (data ?? []) as { categoria: string; subcategoria: string; comportamiento: ComportamientoGasto | null }[]
    },
    enabled: !!empresaId,
    retry: false,
    select: (rows): ConfigComportamiento => new Map(
      rows.filter(r => !!r.comportamiento).map(r => [claveCategoria(r.categoria, r.subcategoria), r.comportamiento!]),
    ),
  })
}

export function useGuardarClasificacionCategoria() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (p: {
      categoria: string
      subcategoria?: string
      naturaleza: NaturalezaGasto
      comportamiento: ComportamientoGasto
    }) => {
      const { error } = await supabase.from('gasto_categoria_config').upsert({
        empresa_id: empresaId!,
        categoria: p.categoria,
        subcategoria: p.subcategoria ?? '',
        naturaleza: p.naturaleza,
        comportamiento: p.comportamiento,
        origen: 'confirmada',
        actualizado_en: new Date().toISOString(),
      }, { onConflict: 'empresa_id,categoria,subcategoria' })
      if (error) throw error
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['gasto_categoria_config', empresaId] })
      void qc.invalidateQueries({ queryKey: ['gasto_comportamiento_config', empresaId] })
    },
  })
}

// ── Metas comerciales ─────────────────────────────────────────
export function useMetaVentasConfig(periodo: string, branchId: string) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['meta-ventas-config', empresaId, periodo, branchId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('metas_ventas_config')
        .select('periodo,branch_id,meta_mensual,costos_fijos_presupuestados,dias_operacion')
        .eq('empresa_id', empresaId!)
        .eq('periodo', `${periodo.slice(0, 7)}-01`)
        .eq('branch_id', branchId)
        .maybeSingle()
      if (error) throw error
      if (!data) return null
      return {
        ...data,
        meta_mensual: Number(data.meta_mensual ?? 0),
        costos_fijos_presupuestados: data.costos_fijos_presupuestados == null
          ? null : Number(data.costos_fijos_presupuestados),
        dias_operacion: (data.dias_operacion as number[] | null) ?? [1, 2, 3, 4, 5, 6],
      } as MetaVentasConfig
    },
    enabled: !!empresaId && !!periodo && !!branchId,
    retry: false,
  })
}

export function useGuardarMetaVentasConfig() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (p: Omit<MetaVentasConfig, 'periodo'> & { periodo: string }) => {
      const { error } = await supabase.from('metas_ventas_config').upsert({
        empresa_id: empresaId!,
        periodo: `${p.periodo.slice(0, 7)}-01`,
        branch_id: p.branch_id,
        meta_mensual: p.meta_mensual,
        costos_fijos_presupuestados: p.costos_fijos_presupuestados,
        dias_operacion: p.dias_operacion,
        actualizado_en: new Date().toISOString(),
      }, { onConflict: 'empresa_id,periodo,branch_id' })
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['meta-ventas-config', empresaId] }),
  })
}

export function useGastoCats() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['gasto_cats', empresaId],
    queryFn: () => dbGet<GastoCat[] | string>(empresaId!, 'gasto_cats'),
    enabled: !!empresaId,
    select: (data) => {
      const arr = parseArr<GastoCat>(data as GastoCat[] | string | null)
      return arr.length ? arr : DEFAULT_GASTO_CATS
    },
  })
}

export function useGuardarGastoCats() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (cats: GastoCat[]) => dbSet(empresaId!, 'gasto_cats', cats),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['gasto_cats', empresaId] }),
  })
}

// ── Contabilidad ──────────────────────────────────────────────

const DEFAULT_PLAN_CUENTAS: CuentaContable[] = [
  { id: 'pc-110', codigo: '110', nombre: 'Caja',                          tipo: 'activo',     grupo: 'Activo Circulante' },
  { id: 'pc-120', codigo: '120', nombre: 'Banco',                         tipo: 'activo',     grupo: 'Activo Circulante' },
  { id: 'pc-130', codigo: '130', nombre: 'Cuentas por Cobrar',            tipo: 'activo',     grupo: 'Activo Circulante' },
  { id: 'pc-140', codigo: '140', nombre: 'Inventario / Mercaderías',      tipo: 'activo',     grupo: 'Activo Circulante' },
  { id: 'pc-150', codigo: '150', nombre: 'IVA Crédito Fiscal',            tipo: 'activo',     grupo: 'Activo Circulante' },
  { id: 'pc-190', codigo: '190', nombre: 'Otros Activos',                 tipo: 'activo',     grupo: 'Activo Circulante' },
  { id: 'pc-210', codigo: '210', nombre: 'Cuentas por Pagar (Proveedores)',tipo: 'pasivo',    grupo: 'Pasivo Circulante' },
  { id: 'pc-220', codigo: '220', nombre: 'IVA Débito Fiscal',             tipo: 'pasivo',     grupo: 'Pasivo Circulante' },
  { id: 'pc-230', codigo: '230', nombre: 'Remuneraciones por Pagar',      tipo: 'pasivo',     grupo: 'Pasivo Circulante' },
  { id: 'pc-290', codigo: '290', nombre: 'Otros Pasivos',                 tipo: 'pasivo',     grupo: 'Pasivo Circulante' },
  { id: 'pc-310', codigo: '310', nombre: 'Capital',                       tipo: 'patrimonio', grupo: 'Patrimonio' },
  { id: 'pc-320', codigo: '320', nombre: 'Utilidades Retenidas',          tipo: 'patrimonio', grupo: 'Patrimonio' },
  { id: 'pc-330', codigo: '330', nombre: 'Resultado del Ejercicio',       tipo: 'patrimonio', grupo: 'Patrimonio' },
  { id: 'pc-410', codigo: '410', nombre: 'Ventas',                        tipo: 'ingreso',    grupo: 'Ingresos' },
  { id: 'pc-490', codigo: '490', nombre: 'Otros Ingresos',                tipo: 'ingreso',    grupo: 'Ingresos' },
  { id: 'pc-510', codigo: '510', nombre: 'Servicios Básicos',             tipo: 'gasto',      grupo: 'Gastos Operacionales' },
  { id: 'pc-520', codigo: '520', nombre: 'Remuneraciones',                tipo: 'gasto',      grupo: 'Gastos Operacionales' },
  // El costo de personal se separa en dos: lo que recibe el trabajador y las
  // leyes sociales. Faltaba la segunda, y sin ella las cotizaciones terminaban
  // cargadas a "Otros Gastos" o —peor— a un pasivo, donde desaparecen del
  // resultado porque Pixit no registra el devengo del sueldo.
  { id: 'pc-521', codigo: '521', nombre: 'Leyes Sociales (Cotizaciones)',  tipo: 'gasto',      grupo: 'Gastos Operacionales' },
  { id: 'pc-530', codigo: '530', nombre: 'Arriendo',                      tipo: 'gasto',      grupo: 'Gastos Operacionales' },
  { id: 'pc-540', codigo: '540', nombre: 'Artículos de Limpieza',         tipo: 'gasto',      grupo: 'Gastos Operacionales' },
  { id: 'pc-550', codigo: '550', nombre: 'Transporte y Logística',        tipo: 'gasto',      grupo: 'Gastos Operacionales' },
  { id: 'pc-560', codigo: '560', nombre: 'Alimentación',                  tipo: 'gasto',      grupo: 'Gastos Operacionales' },
  { id: 'pc-570', codigo: '570', nombre: 'Mantenimiento',                 tipo: 'gasto',      grupo: 'Gastos Operacionales' },
  { id: 'pc-575', codigo: '575', nombre: 'Servicios Tercerizados',        tipo: 'gasto',      grupo: 'Gastos Operacionales' },
  { id: 'pc-580', codigo: '580', nombre: 'Materiales y Suministros',      tipo: 'gasto',      grupo: 'Gastos Operacionales' },
  { id: 'pc-590', codigo: '590', nombre: 'Gastos Administrativos',        tipo: 'gasto',      grupo: 'Gastos Operacionales' },
  { id: 'pc-595', codigo: '595', nombre: 'Otros Gastos',                  tipo: 'gasto',      grupo: 'Gastos Operacionales' },
]

export { DEFAULT_PLAN_CUENTAS }

export function usePlanCuentas() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['plan_cuentas', empresaId],
    queryFn: () => dbGet<CuentaContable[] | string>(empresaId!, 'plan_cuentas'),
    enabled: !!empresaId,
    select: (data) => {
      const arr = parseArr<CuentaContable>(data as CuentaContable[] | string | null)
      return arr.length ? arr : DEFAULT_PLAN_CUENTAS
    },
  })
}

export function useGuardarPlanCuentas() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (cuentas: CuentaContable[]) => dbSet(empresaId!, 'plan_cuentas', cuentas),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['plan_cuentas', empresaId] }),
  })
}

export function useAsientos() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  const instanceId = useId()

  useEffect(() => {
    if (!empresaId) return
    const channel = supabase
      .channel(`rt-asientos-${empresaId}-${instanceId}-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'asientos_contables', filter: `empresa_id=eq.${empresaId}` },
        () => { void qc.invalidateQueries({ queryKey: ['asientos', empresaId] }) },
      )
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [empresaId, qc, instanceId])

  return useQuery({
    queryKey: ['asientos', empresaId],
    queryFn: async () => {
      const PAGE = 1000
      const lista: Asiento[] = []
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('asientos_contables')
          .select('datos')
          .eq('empresa_id', empresaId!)
          // Orden fijo obligatorio al paginar: sin ORDER BY, Postgres puede
          // devolver una fila en dos páginas y saltarse otra (filas repetidas
          // y otras que no aparecen hasta recargar).
          .order('id')
          .range(from, from + PAGE - 1)
        if (error) throw error
        lista.push(...(data ?? []).map((row) => row.datos as Asiento))
        if (!data || data.length < PAGE) break
      }
      return lista
    },
    enabled: !!empresaId,
  })
}

export function useGuardarAsientos() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    // Upsert por id: nunca reemplaza ni elimina los asientos creados por otro
    // usuario entre la lectura y esta escritura.
    mutationFn: async (asientos: Asiento[]) => {
      const { error } = await supabase.rpc('fn_upsert_asientos', {
        p_asientos: asientos,
        p_empresa_id: empresaId,
      })
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['asientos', empresaId] }),
  })
}

export function useCatCuentaMap() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['cat_cuenta', empresaId],
    queryFn: () => dbGet<Record<string, string>>(empresaId!, 'cat_cuenta'),
    enabled: !!empresaId,
    select: (data) => {
      const DEFAULT: Record<string, string> = {
        'Servicios': 'pc-510', 'RRHH': 'pc-520', 'Arriendo': 'pc-530',
        'Limpieza': 'pc-540', 'Logística': 'pc-550', 'Alimentación': 'pc-560',
        'Mantenimiento': 'pc-570', 'Servicios Tercerizados': 'pc-575',
        'Materiales': 'pc-580', 'Administrativo': 'pc-590', 'Otros': 'pc-595',
      }
      return { ...DEFAULT, ...((data as Record<string, string> | null) ?? {}) }
    },
  })
}

export function useGuardarCatCuentaMap() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (map: Record<string, string>) => dbSet(empresaId!, 'cat_cuenta', map),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['cat_cuenta', empresaId] }),
  })
}

// ── Configuración ─────────────────────────────────────────────

export function useSeguimientoConfig() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['tp_seg_config', empresaId],
    queryFn: () => dbGet<SeguimientoConfig | string>(empresaId!, 'tp_seg_config'),
    enabled: !!empresaId,
    select: (data): SeguimientoConfig => {
      if (!data) return {}
      if (typeof data === 'string') { try { return JSON.parse(data) } catch { return {} } }
      return data as SeguimientoConfig
    },
  })
}

export function useGuardarSeguimientoConfig() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (cfg: SeguimientoConfig) => dbSet(empresaId!, 'tp_seg_config', cfg),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['tp_seg_config', empresaId] }),
  })
}

export function useSmtpConfig() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['tp_smtp_config', empresaId],
    // get_smtp_status() nunca devuelve la contraseña real, solo hasPassword.
    // Se manda la empresa impersonada: sin esto, un platform admin viendo
    // Configuración → SMTP de otra empresa veía el estado de SU PROPIO correo.
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_smtp_status', { p_empresa_id: empresaId })
      if (error) throw error
      return (data ?? {}) as SmtpConfig
    },
    enabled: !!empresaId,
    select: (data) => (data ?? {}) as SmtpConfig,
  })
}

export function useGuardarSmtpConfig() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    // guardar_smtp_config conserva la contraseña guardada si no se manda una
    // nueva (password vacío/ausente), así el cliente nunca necesita conocerla.
    mutationFn: async (cfg: SmtpConfig) => {
      const { error } = await supabase.rpc('guardar_smtp_config', { p_datos: cfg, p_empresa_id: empresaId })
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['tp_smtp_config', empresaId] }),
  })
}

export function useMsgTemplates() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['tp_msg_templates', empresaId],
    queryFn: () => dbGet<MsgTemplates>(empresaId!, 'tp_msg_templates'),
    enabled: !!empresaId,
    // Se mezclan con los mensajes por defecto para que el envío de correos/WA
    // funcione desde el primer día, sin depender de que alguien entre a
    // Configuración > Mensajes y guarde manualmente al menos una vez.
    select: (data) => ({ ...MSG_DEFAULTS, ...(data ?? {}) }) as MsgTemplates,
  })
}

export function useGuardarMsgTemplates() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (tpls: MsgTemplates) => dbSet(empresaId!, 'tp_msg_templates', tpls),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['tp_msg_templates', empresaId] }),
  })
}

export function useTerminos() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['tp_terminos', empresaId],
    queryFn: () => dbGet<string>(empresaId!, 'tp_terminos'),
    enabled: !!empresaId,
    select: (data) => (typeof data === 'string' ? data : '') as string,
  })
}

export function useGuardarTerminos() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (texto: string) => dbSet(empresaId!, 'tp_terminos', texto),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['tp_terminos', empresaId] }),
  })
}

export function useGuardarChecklistIngreso() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (items: Record<string, string[]>) => dbSet(empresaId!, 'tp_cl_ingreso', items),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['tp_cl_ingreso', empresaId] }),
  })
}


// ── Cargos ────────────────────────────────────────────────────

export const CARGOS_DEFAULT: Cargo[] = [
  { id: 'tecnico',   nombre: 'Técnico',   sistema: true, rol: 'tecnico',   permisos: { dashboard: false, ventas: false, taller: true,  clientes: true,  inventario: false, compras: false, estadisticas: false, configuracion: false } },
  { id: 'vendedor',  nombre: 'Vendedor',  sistema: true, rol: 'vendedor',  permisos: { dashboard: false, ventas: true,  taller: false, clientes: true,  inventario: false, compras: false, estadisticas: false, configuracion: false } },
  { id: 'encargado', nombre: 'Encargado', sistema: true, rol: 'encargado', permisos: { dashboard: true,  ventas: true,  taller: true,  clientes: true,  inventario: true,  compras: true,  estadisticas: true,  configuracion: true  } },
]

export function useCargos() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['cargos', empresaId],
    queryFn: () => dbGet<Cargo[]>(empresaId!, 'cargos'),
    enabled: !!empresaId,
    select: (data) => {
      const arr = parseArr<Cargo>(data as Cargo[] | string | null)
      return arr.length ? arr : [...CARGOS_DEFAULT]
    },
  })
}

export function useGuardarCargos() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (cargos: Cargo[]) => dbSet(empresaId!, 'cargos', cargos),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['cargos', empresaId] }),
  })
}

// ── Dominio de email (Resend) ─────────────────────────────────

export function useEmailDomain() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['tp_email_domain', empresaId],
    queryFn: () => dbGet<EmailDomain>(empresaId!, 'tp_email_domain'),
    enabled: !!empresaId,
    select: (data) => (data ?? {}) as EmailDomain,
  })
}

export function useGuardarEmailDomain() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (domain: EmailDomain | null) => dbSet(empresaId!, 'tp_email_domain', domain),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['tp_email_domain', empresaId] }),
  })
}

// Autoservicio: el dueño de la empresa corrige el nombre que puso al registrarse
// (antes solo se podía cambiar a mano desde el Panel Pixit). Requiere la policy
// de supabase/09_owner_update_empresa_nombre.sql. El nombre queda cacheado en el
// AuthContext (no en React Query) — hay que recargar para que se refleje en el
// sidebar/topbar tras guardar.
// ── Datos tributarios de la empresa (para emitir DTE) ─────────
// Viven en columnas de `empresas` y no en `erp_data` porque el servidor los
// necesita para armar el documento: un JSON opaco no se puede validar ni
// proteger con un trigger.
export type DatosTributarios = {
  rut?: string
  razon_social?: string
  giro?: string
  direccion_origen?: string
  comuna_origen?: string
  acteco?: string
  dte_ambiente?: 'certificacion' | 'produccion'
  /** Resolución del SII que autoriza a emitir. Va en la carátula del sobre de envío. */
  numero_resolucion?: number
  fecha_resolucion?: string
}

export function useDatosTributarios() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['datos_tributarios', empresaId],
    queryFn: async (): Promise<DatosTributarios> => {
      const { data, error } = await supabase
        .from('empresas')
        .select('rut, razon_social, giro, direccion_origen, comuna_origen, acteco, dte_ambiente, numero_resolucion, fecha_resolucion')
        .eq('id', empresaId!)
        .single()
      if (error) throw error
      return data as DatosTributarios
    },
    enabled: !!empresaId,
  })
}

export function useGuardarDatosTributarios() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (datos: DatosTributarios) => {
      const { error } = await supabase.from('empresas').update(datos).eq('id', empresaId!)
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['datos_tributarios', empresaId] }),
  })
}

// ── Certificado digital para DTE ──────────────────────────────
export type CertificadoDte = {
  rut_firmante: string
  vence_el: string
  subido_en: string
  /** Se calcula acá y no en el render: `Date.now()` durante el render es impuro. */
  dias_restantes: number
}

export function useCertificadoDte() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['dte_certificado', empresaId],
    queryFn: async (): Promise<CertificadoDte | null> => {
      const { data, error } = await supabase
        .from('dte_certificados')
        .select('rut_firmante, vence_el, subido_en')
        .eq('empresa_id', empresaId!)
        .maybeSingle()
      if (error) throw error
      if (!data) return null
      const fila = data as Omit<CertificadoDte, 'dias_restantes'>
      return {
        ...fila,
        dias_restantes: Math.ceil((new Date(fila.vence_el).getTime() - Date.now()) / 86_400_000),
      }
    },
    enabled: !!empresaId,
  })
}

// La subida NO va directo al bucket: `dte-privado` no tiene policies, así que
// el navegador no puede escribir ahí. Pasa por una Edge Function que además
// valida el .pfx y su clave antes de guardar nada.
export function useSubirCertificadoDte() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ archivo, clave }: { archivo: File; clave: string }) => {
      const form = new FormData()
      form.append('certificado', archivo)
      form.append('clave', clave)
      // Empresa impersonada (Panel Pixit). La Edge Function la ignora salvo
      // que quien llama sea realmente platform admin.
      if (empresaId) form.append('empresa_id', empresaId)
      const { data, error } = await supabase.functions.invoke('dte-certificado', { body: form })
      if (error) throw new Error(await extraerMensajeError(error, 'No se pudo cargar el certificado'))
      return data as { rut_firmante: string; vence_el: string; emitido_para: string }
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['dte_certificado', empresaId] }),
  })
}

// ── CAF: rangos de folios autorizados por el SII ──────────────
export type CafDte = {
  id: string
  tipo_dte: number
  ambiente: string
  folio_desde: number
  folio_hasta: number
  ultimo_folio: number
  activo: boolean
}

export function useCafDte() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['dte_caf', empresaId],
    queryFn: async (): Promise<CafDte[]> => {
      const { data, error } = await supabase
        .from('dte_caf')
        .select('id, tipo_dte, ambiente, folio_desde, folio_hasta, ultimo_folio, activo')
        .eq('empresa_id', empresaId!)
        .order('tipo_dte')
        .order('folio_desde')
      if (error) throw error
      return (data ?? []) as CafDte[]
    },
    enabled: !!empresaId,
  })
}

export function useSubirCafDte() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (archivo: File) => {
      const form = new FormData()
      form.append('caf', archivo)
      if (empresaId) form.append('empresa_id', empresaId)
      const { data, error } = await supabase.functions.invoke('dte-caf', { body: form })
      if (error) throw new Error(await extraerMensajeError(error, 'No se pudo cargar el CAF'))
      return data as { documento: string; ambiente: string; folio_desde: number; folio_hasta: number; cantidad: number }
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['dte_caf', empresaId] }),
  })
}

// ── Emisión e impresión de documentos tributarios ─────────────
export type ItemDte = {
  nombre: string
  descripcion?: string
  cantidad: number
  precio: number
  descuento?: number
  exento?: boolean
}

export type ReceptorDte = {
  rut?: string
  razon_social?: string
  direccion?: string
  comuna?: string
}

export type DteDeVenta = {
  folio: number
  tipo_dte: number
  estado: string
}

// Una venta contable no implica necesariamente que exista un documento
// tributario electrónico. Las ventas históricas (anteriores a la integración
// DTE) no tienen fila en dte_documentos, por lo que la interfaz debe comprobar
// este vínculo antes de ofrecer imprimir una boleta.
export function useDteDeVenta(ventaId?: string) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['dte_de_venta', empresaId, ventaId],
    queryFn: async (): Promise<DteDeVenta | null> => {
      const { data, error } = await supabase
        .from('dte_documentos')
        .select('folio, tipo_dte, estado')
        .eq('empresa_id', empresaId!)
        .eq('venta_id', ventaId!)
        .maybeSingle()
      if (error) throw error
      return data as DteDeVenta | null
    },
    enabled: !!empresaId && !!ventaId,
  })
}

export function useEmitirDte() {
  const { empresaId } = useAuth()
  return useMutation({
    mutationFn: async (datos: {
      tipo_dte: number
      venta_id?: string
      receptor?: ReceptorDte
      items: ItemDte[]
    }) => {
      // empresa_id: empresa impersonada (Panel Pixit). La Edge Function la
      // ignora salvo que quien llama sea realmente platform admin — sin esto,
      // un platform admin impersonando emitía boletas con los datos
      // tributarios de SU PROPIA empresa en vez de la del cliente.
      const { data, error } = await supabase.functions.invoke('dte-emitir', { body: { ...datos, empresa_id: empresaId } })
      if (error) throw new Error(await extraerMensajeError(error, 'No se pudo emitir el documento'))
      return data as { folio: number; tipo_dte: number; neto: number; iva: number; total: number }
    },
  })
}

export function useImprimirDte() {
  const { empresaId } = useAuth()
  return useMutation({
    mutationFn: async (
      datos:
        | { folio: number; tipo_dte: number; forma_pago?: string }
        // Venta con "Sin doc.": arma el mismo PDF desde la venta ya guardada,
        // sin folio ni SimpleAPI — ver comentario en dte-imprimir/index.ts.
        | { comprobante: true; venta_id: string; forma_pago?: string },
    ) => {
      const { data, error } = await supabase.functions.invoke('dte-imprimir', { body: { ...datos, empresa_id: empresaId } })
      if (error) throw new Error(await extraerMensajeError(error, 'No se pudo imprimir el documento'))
      return data as { pdf_base64: string }
    },
  })
}

export type DteDocumentoResumen = {
  id: string
  folio: number
  tipo_dte: number
  ambiente: 'certificacion' | 'produccion'
  estado: 'generado' | 'en_sobre' | 'enviado' | 'aceptado' | 'rechazado' | 'error'
  track_id?: string | null
  ultimo_error?: string | null
  creado_en: string
}

export function useDteDocumentos(limite = 20) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['dte_documentos', empresaId, limite],
    queryFn: async (): Promise<DteDocumentoResumen[]> => {
      const { data, error } = await supabase
        .from('dte_documentos')
        .select('id, folio, tipo_dte, ambiente, estado, track_id, ultimo_error, creado_en')
        .eq('empresa_id', empresaId!)
        .order('creado_en', { ascending: false })
        .limit(limite)
      if (error) throw error
      return (data ?? []) as DteDocumentoResumen[]
    },
    enabled: !!empresaId,
  })
}

// Disparo manual del mismo proceso que ejecuta el cron. La Edge Function
// limita la operación a la empresa de la sesión (o a la impersonada, si quien
// llama es platform admin); el navegador nunca puede enviar documentos de un
// contribuyente que no sea ese.
export function useEnviarDte() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.functions.invoke('dte-enviar', { body: { empresa_id: empresaId } })
      if (error) throw new Error(await extraerMensajeError(error, 'No se pudo enviar la boleta al SII'))
      const fallo = errorEnResultadosDte(data)
      if (fallo) throw new Error(fallo)
      return data as { ok: boolean; enviados?: number; resultados?: ResultadoProcesoDte[] }
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['dte_documentos', empresaId] }),
  })
}

export function useConsultarDte() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.functions.invoke('dte-consultar', { body: { empresa_id: empresaId } })
      if (error) throw new Error(await extraerMensajeError(error, 'No se pudo consultar la respuesta del SII'))
      const fallo = errorEnResultadosDte(data)
      if (fallo) throw new Error(fallo)
      return data as { ok: boolean; consultados?: number; resultados?: ResultadoProcesoDte[] }
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['dte_documentos', empresaId] }),
  })
}

export function useActualizarNombreEmpresa() {
  const { empresaId } = useAuth()
  return useMutation({
    mutationFn: async (nombre: string) => {
      const { error } = await supabase.from('empresas').update({ nombre }).eq('id', empresaId!)
      if (error) throw error
    },
  })
}

// ── Kits de Equipos ───────────────────────────────────────────

export function useKits() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['kits', empresaId],
    queryFn: () => dbGet<Kit[] | string>(empresaId!, 'kits'),
    enabled: !!empresaId,
    select: (data) => parseArr<Kit>(data as Kit[] | string | null),
  })
}

export function useGuardarKits() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (kits: Kit[]) => dbSet(empresaId!, 'kits', kits),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['kits', empresaId] }),
  })
}

// ── Categorías de productos ───────────────────────────────────

export function useCategorias() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['cats_db', empresaId],
    queryFn: () => dbGet<Categoria[] | string>(empresaId!, 'cats_db'),
    enabled: !!empresaId,
    select: (data) => parseArr<Categoria>(data as Categoria[] | string | null),
  })
}

export function useGuardarCategorias() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (cats: Categoria[]) => dbSet(empresaId!, 'cats_db', cats),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['cats_db', empresaId] }),
  })
}

// ── Compras / Órdenes de Compra ───────────────────────────────

// ── Órdenes de Compra (OCs) ───────────────────────────────────
// Tabla relacional `ocs` (migrada desde el blob erp_data/ocs). items/recepciones
// quedan como columnas JSONB (no se agregan entre OCs en ningún reporte). El log
// de OCs eliminadas (oc_log) y los asientos siguen como blob, sin cambios.
const OC_COLS = [
  'numero', 'estado', 'proveedor_id', 'proveedor_nombre', 'fecha', 'fecha_entrega',
  'bodega_id', 'bodega_nombre', 'notas', 'items', 'total', 'recepciones',
  'folio_factura', 'metodo_pago', 'fecha_recepcion', 'fecha_primera_recepcion',
  'fecha_confirmacion', 'fecha_creacion',
] as const

function hidratarOC(row: Record<string, unknown>): OC {
  return {
    id: row.id as string,
    numero: (row.numero as string) ?? '',
    estado: (row.estado as OC['estado']) ?? 'borrador',
    proveedor_id: (row.proveedor_id as string) ?? '',
    proveedor_nombre: (row.proveedor_nombre as string) ?? '',
    fecha: (row.fecha as string) ?? '',
    fecha_entrega: row.fecha_entrega as string | undefined,
    bodega_id: row.bodega_id as string | undefined,
    bodega_nombre: row.bodega_nombre as string | undefined,
    notas: row.notas as string | undefined,
    items: (row.items as OC['items']) ?? [],
    total: Number(row.total ?? 0),
    fecha_creacion: (row.fecha_creacion as string) ?? '',
    recepciones: (row.recepciones as OC['recepciones']) ?? [],
    folio_factura: row.folio_factura as string | undefined,
    metodo_pago: row.metodo_pago as string | undefined,
    fecha_recepcion: row.fecha_recepcion as string | undefined,
    fecha_primera_recepcion: row.fecha_primera_recepcion as string | undefined,
    fecha_confirmacion: row.fecha_confirmacion as string | undefined,
  }
}

function filaOCParcial(o: Partial<OC>): Record<string, unknown> {
  const row: Record<string, unknown> = {}
  for (const k of OC_COLS) {
    if (k in o) {
      const v = (o as Record<string, unknown>)[k]
      row[k] = v === undefined ? null : v
    }
  }
  return row
}

export function useOCs() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  const instanceId = useId()

  // Realtime: inyecta el cambio directo en la caché (mismo patrón que Órdenes).
  useEffect(() => {
    if (!empresaId) return
    const channel = supabase
      .channel(`rt-ocs-${empresaId}-${instanceId}-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'ocs', filter: `empresa_id=eq.${empresaId}` },
        (payload) => {
          if (payload.eventType === 'DELETE') {
            const oldId = (payload.old as { id?: string }).id
            if (!oldId) return
            qc.setQueryData<OC[]>(['ocs', empresaId], (old = []) => old.filter((o) => o.id !== oldId))
            return
          }
          const oc = hidratarOC(payload.new as Record<string, unknown>)
          qc.setQueryData<OC[]>(['ocs', empresaId], (old = []) => {
            const idx = old.findIndex((o) => o.id === oc.id)
            if (idx >= 0) {
              const copy = [...old]
              copy[idx] = oc
              return copy
            }
            return [oc, ...old]
          })
        },
      )
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [empresaId, qc, instanceId])

  return useQuery({
    queryKey: ['ocs', empresaId],
    queryFn: async () => {
      const PAGE = 1000
      const filas: Record<string, unknown>[] = []
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase
          .from('ocs')
          .select('*')
          .eq('empresa_id', empresaId!)
          .order('numero', { ascending: true })
          .range(from, from + PAGE - 1)
        if (error) throw error
        filas.push(...(data ?? []))
        if (!data || data.length < PAGE) break
      }
      return filas.map(hidratarOC)
    },
    enabled: !!empresaId,
  })
}

// OCs acotadas a un rango de fechas — mismo motivo que useVentasEnRango.
export function useOCsEnRango(desde: string, hasta: string) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['ocs', empresaId, 'rango', desde, hasta],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('ocs')
        .select('*')
        .eq('empresa_id', empresaId!)
        .gte('fecha', desde)
        .lte('fecha', hasta)
      if (error) throw error
      return (data ?? []).map(hidratarOC)
    },
    enabled: !!empresaId && !!desde && !!hasta,
  })
}

// Crea UNA orden de compra (insert de una fila).
export function useCrearOC() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (o: OC) => {
      const row = { id: o.id, empresa_id: empresaId!, ...filaOCParcial(o) }
      const { error } = await supabase.from('ocs').insert(row)
      if (error) throw error
    },
    // Sin invalidate: el eco de Realtime (arriba) ya trae la fila confirmada.
    onMutate: async (o: OC) => {
      await qc.cancelQueries({ queryKey: ['ocs', empresaId] })
      const prev = qc.getQueryData<OC[]>(['ocs', empresaId])
      qc.setQueryData<OC[]>(['ocs', empresaId], (old = []) => [o, ...old])
      return { prev }
    },
    onError: (_e, _o, ctx) => { if (ctx?.prev) qc.setQueryData(['ocs', empresaId], ctx.prev) },
  })
}

// Actualiza una OC existente (solo los campos que cambian).
export function useActualizarOC() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (o: Partial<OC> & { id: string }) => {
      const { id, ...rest } = o
      const { error } = await supabase.from('ocs').update(filaOCParcial(rest)).eq('id', id).eq('empresa_id', empresaId!)
      if (error) throw error
    },
    onMutate: async (o: Partial<OC> & { id: string }) => {
      await qc.cancelQueries({ queryKey: ['ocs', empresaId] })
      const prev = qc.getQueryData<OC[]>(['ocs', empresaId])
      qc.setQueryData<OC[]>(['ocs', empresaId], (old = []) =>
        old.map((x) => (x.id === o.id ? { ...x, ...o } : x)))
      return { prev }
    },
    onError: (_e, _o, ctx) => { if (ctx?.prev) qc.setQueryData(['ocs', empresaId], ctx.prev) },
  })
}

// Edición atómica de la OC, sus capas FIFO y el stock ya recibido.
export function useEditarOC() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ original, cambios }: { original: OC; cambios: Partial<OC> }) => {
      const { error } = await supabase.rpc('fn_editar_oc', {
        p_oc_id: original.id,
        p_original: filaOCParcial(original),
        p_cambios: filaOCParcial(cambios),
        p_empresa_id: empresaId,
      })
      if (error) throw error
    },
    onSuccess: () => {
      for (const clave of ['ocs', 'productos', 'lotes_inventario', 'movimientos_inventario', 'asientos']) {
        void qc.invalidateQueries({ queryKey: [clave, empresaId] })
      }
    },
  })
}

// Registra una recepción (total o parcial) de una OC: une la recepción al
// array existente + recalcula el estado + inserta lotes/movimiento + ajusta
// stock, todo en una transacción atómica del servidor (fn_recibir_oc, con
// lock de fila sobre la OC). Antes esto era un read-modify-write del array
// completo de recepciones desde el cliente — dos recepciones parciales
// casi simultáneas de la misma OC podían pisarse y perder una de las dos.
export interface RecibirOCPayload {
  ocId: string
  recepciones: OCRecepcion[]
  lotes?: LoteInventario[] | null
  movimientos?: Movimiento[] | null
  ajustesStock?: AjusteStock[] | null
}

export function useRecibirOC() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (p: RecibirOCPayload) => {
      const { error } = await supabase.rpc('fn_recibir_oc', {
        p_oc_id: p.ocId,
        p_recepciones: p.recepciones,
        p_lotes: p.lotes?.length ? p.lotes : null,
        p_movimientos: p.movimientos?.length ? p.movimientos : null,
        p_ajustes_stock: p.ajustesStock?.length ? p.ajustesStock : null,
        p_empresa_id: empresaId,
      })
      if (error) throw error
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['ocs', empresaId] })
      void qc.invalidateQueries({ queryKey: ['productos', empresaId] })
      void qc.invalidateQueries({ queryKey: ['lotes_inventario', empresaId] })
      void qc.invalidateQueries({ queryKey: ['movimientos_inventario', empresaId] })
    },
  })
}

export function useEliminarOC() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('ocs').delete().eq('id', id).eq('empresa_id', empresaId!)
      if (error) throw error
    },
    onMutate: async (id: string) => {
      await qc.cancelQueries({ queryKey: ['ocs', empresaId] })
      const prev = qc.getQueryData<OC[]>(['ocs', empresaId])
      qc.setQueryData<OC[]>(['ocs', empresaId], (old = []) => old.filter((o) => o.id !== id))
      return { prev }
    },
    onError: (_e, _id, ctx) => { if (ctx?.prev) qc.setQueryData(['ocs', empresaId], ctx.prev) },
  })
}

export function useOCLog() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['oc_log', empresaId],
    queryFn: () => dbGet<OCLogEntry[] | string>(empresaId!, 'oc_log'),
    enabled: !!empresaId,
    select: (data) => parseArr<OCLogEntry>(data as OCLogEntry[] | string | null),
  })
}

export function useGuardarOCLog() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (log: OCLogEntry[]) => dbSet(empresaId!, 'oc_log', log),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['oc_log', empresaId] }),
  })
}

export function useIncrementarContadorOC() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    // siguiente_folio() es atómico en la base: dos OCs creadas al mismo
    // tiempo ya no pueden sacar el mismo número, y ya no comparten fila
    // con el contador de ventas (antes ambos vivían en el mismo blob `cfg`).
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('siguiente_folio', { p_tipo: 'oc', p_empresa_id: empresaId })
      if (error) throw error
      return data as number
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['cfg', empresaId] }),
  })
}

// ── Usuarios del sistema (user_profiles) ─────────────────────

export function useUserProfiles() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['user_profiles', empresaId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('user_profiles')
        .select('id,nombre,role,activo')
        .eq('empresa_id', empresaId!)
      if (error) throw error
      return (data ?? []) as UserProfile[]
    },
    enabled: !!empresaId,
  })
}

export function useToggleUsuarioActivo() {
  const qc = useQueryClient()
  const { empresaId } = useAuth()
  return useMutation({
    mutationFn: async ({ userId, activo }: { userId: string; activo: boolean }) => {
      const { error } = await supabase.from('user_profiles').update({ activo }).eq('id', userId)
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['user_profiles', empresaId] }),
  })
}

// Elimina el perfil de un usuario (no la cuenta de Supabase Auth en sí, para eso
// hace falta la Admin API con service_role). Sin fila en user_profiles, esa
// cuenta ya no tiene empresa asociada al iniciar sesión — queda efectivamente
// sin poder operar en el ERP, a diferencia de "activo" que hoy no bloquea nada.
export function useEliminarUsuario() {
  const qc = useQueryClient()
  const { empresaId } = useAuth()
  return useMutation({
    mutationFn: async (userId: string) => {
      const { error } = await supabase.from('user_profiles').delete().eq('id', userId)
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['user_profiles', empresaId] }),
  })
}

export function useActualizarNombreUsuario() {
  const qc = useQueryClient()
  const { empresaId } = useAuth()
  return useMutation({
    mutationFn: async ({ userId, nombre }: { userId: string; nombre: string }) => {
      const { error } = await supabase.from('user_profiles').update({ nombre }).eq('id', userId)
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['user_profiles', empresaId] }),
  })
}

export function useFichaUsuario(userId: string) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['ficha_usuario', empresaId, userId],
    queryFn: () => dbGet<FichaUsuario>(empresaId!, `ficha_${userId}`),
    enabled: !!empresaId && !!userId,
    select: data => (data ?? {}) as FichaUsuario,
  })
}

export function useGuardarFichaUsuario() {
  const qc = useQueryClient()
  const { empresaId } = useAuth()
  return useMutation({
    mutationFn: async ({ userId, ficha }: { userId: string; ficha: FichaUsuario }) => {
      await dbSet(empresaId!, `ficha_${userId}`, ficha)
    },
    onSuccess: (_, { userId }) => void qc.invalidateQueries({ queryKey: ['ficha_usuario', empresaId, userId] }),
  })
}

// user_cargo_map en erp_data
export function useUserCargoMap() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['user_cargo_map', empresaId],
    queryFn: () => dbGet<Record<string, UserConfig>>(empresaId!, 'user_cargo_map'),
    enabled: !!empresaId,
    select: (data) => (data ?? {}) as Record<string, UserConfig>,
  })
}

export function useGuardarUserConfig() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ userId, cfg }: { userId: string; cfg: UserConfig }) => {
      // Una sola transacción en el servidor: ucfg_, user_cargo_map y el rol
      // quedan guardados juntos o no queda nada. Solo la acepta un administrador.
      const { error } = await supabase.rpc('fn_guardar_usuario_config', {
        p_user_id: userId,
        p_cfg: cfg,
        p_empresa_id: empresaId!,
      })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['user_profiles', empresaId] })
      void qc.invalidateQueries({ queryKey: ['user_cargo_map', empresaId] })
    },
  })
}

// ── Invitaciones pendientes ───────────────────────────────────

export function usePendingInvites() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['pending_invites', empresaId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('pending_invites')
        .select('id,email,nombre,role,token,created_at')
        .eq('empresa_id', empresaId!)
        .eq('used', false)
        .order('created_at', { ascending: false })
      if (error) throw error
      return (data ?? []) as PendingInvite[]
    },
    enabled: !!empresaId,
  })
}

export function useCrearInvitacion() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ nombre, email, role, cargoId, branchId }: { nombre: string; email: string; role: string; cargoId: string; branchId: string }) => {
      const token = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
      const { error } = await supabase
        .from('pending_invites')
        .insert({ empresa_id: empresaId!, email, nombre, role, token, used: false })
      if (error) throw error
      // Guardar cfg pendiente para cuando el usuario acepte
      await dbSet(empresaId!, `pending_cargo_${token}`, JSON.stringify({ cargoId, branchId }))
      return token
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['pending_invites', empresaId] }),
  })
}

export function useCancelarInvitacion() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('pending_invites').delete().eq('id', id)
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['pending_invites', empresaId] }),
  })
}

// ── Traslados internos de órdenes entre sucursales ────────────

export function useTrasladosInternos(enabled = true) {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  const instanceId = useId()

  useEffect(() => {
    if (!empresaId || !enabled) return
    const channel = supabase
      .channel(`rt-traslados-internos-${empresaId}-${instanceId}-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'orden_traslados_internos', filter: `empresa_id=eq.${empresaId}` },
        () => {
          void qc.invalidateQueries({ queryKey: ['traslados-internos', empresaId] })
          void qc.invalidateQueries({ queryKey: ['ordenes-lite', empresaId] })
        },
      )
      .subscribe()
    return () => { void supabase.removeChannel(channel) }
  }, [empresaId, qc, instanceId, enabled])

  return useQuery({
    queryKey: ['traslados-internos', empresaId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('orden_traslados_internos')
        .select('*')
        .eq('empresa_id', empresaId!)
        .order('creado_en', { ascending: false })
        .limit(500)
      if (error) throw error
      return (data ?? []) as TrasladoInternoOrden[]
    },
    enabled: !!empresaId && enabled,
  })
}

export function useCrearTrasladoInterno() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ ordenId, destinoId, nota }: { ordenId: string; destinoId: string; nota?: string }) => {
      const { data, error } = await supabase.rpc('fn_crear_traslado_interno', {
        p_orden_id: ordenId,
        p_destino_id: destinoId,
        p_nota: nota?.trim() || null,
        p_empresa_id: empresaId,
      })
      if (error) throw new Error(error.message)
      return data as TrasladoInternoOrden
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['traslados-internos', empresaId] })
      void qc.invalidateQueries({ queryKey: ['ordenes-lite', empresaId] })
    },
  })
}

export function useRecibirTrasladoInterno() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (trasladoId: string) => {
      const { data, error } = await supabase.rpc('fn_recibir_traslado_interno', {
        p_traslado_id: trasladoId,
        p_empresa_id: empresaId,
      })
      if (error) throw new Error(error.message)
      return data as TrasladoInternoOrden
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['traslados-internos', empresaId] })
      void qc.invalidateQueries({ queryKey: ['ordenes-lite', empresaId] })
    },
  })
}

export function useCancelarTrasladoInterno() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (trasladoId: string) => {
      const { data, error } = await supabase.rpc('fn_cancelar_traslado_interno', {
        p_traslado_id: trasladoId,
        p_empresa_id: empresaId,
      })
      if (error) throw new Error(error.message)
      return data as TrasladoInternoOrden
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['traslados-internos', empresaId] })
      void qc.invalidateQueries({ queryKey: ['ordenes-lite', empresaId] })
    },
  })
}

// ── Traslados (derivaciones a técnicos externos) ──────────────

export function useTraslados() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['traslados', empresaId],
    queryFn: () => dbGet<Traslado[] | string>(empresaId!, 'traslados'),
    enabled: !!empresaId,
    select: (data) => parseArr<Traslado>(data as Traslado[] | string | null),
  })
}

export function useGuardarTraslados() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (traslados: Traslado[]) => dbSet(empresaId!, 'traslados', traslados),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['traslados', empresaId] }),
  })
}

export function useTecnicosExternos() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['tp_tecnicos', empresaId],
    queryFn: () => dbGet<TecnicoExterno[] | string>(empresaId!, 'tp_tecnicos'),
    enabled: !!empresaId,
    select: (data) => parseArr<TecnicoExterno>(data as TecnicoExterno[] | string | null),
  })
}

export function useGuardarTecnicosExternos() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (tecnicos: TecnicoExterno[]) => dbSet(empresaId!, 'tp_tecnicos', tecnicos),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['tp_tecnicos', empresaId] }),
  })
}

// ── Catálogo de equipos del taller (tp_equipos) ───────────────

export function useEquipos() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['tp_equipos', empresaId],
    queryFn: () => dbGet<Equipo[] | string>(empresaId!, 'tp_equipos'),
    enabled: !!empresaId,
    select: (data) => parseArr<Equipo>(data as Equipo[] | string | null),
  })
}

export function useGuardarEquipos() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (equipos: Equipo[]) => {
      const anteriores = parseArr<Equipo>(await dbGet<Equipo[] | string>(empresaId!, 'tp_equipos'))
      validarDuplicadosEquipos(equipos, anteriores)
      await dbSet(empresaId!, 'tp_equipos', equipos)
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['tp_equipos', empresaId] }),
  })
}

const DEFAULT_CATEGORIAS = ['Teléfono', 'Tablet', 'Notebook', 'Smartwatch', 'PC escritorio', 'Consola', 'Audífonos', 'Otro']
const DEFAULT_MARCAS = ['Apple', 'Samsung', 'Lenovo', 'HP', 'Dell', 'Huawei', 'Xiaomi', 'Sony', 'LG', 'Asus']

export function useCatEquipo() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['tp_cat_equipo', empresaId],
    queryFn: () => dbGet<string[]>(empresaId!, 'tp_cat_equipo'),
    enabled: !!empresaId,
    select: (data) => (Array.isArray(data) && data.length ? data as string[] : DEFAULT_CATEGORIAS),
  })
}

export function useGuardarCatEquipo() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (cats: string[]) => dbSet(empresaId!, 'tp_cat_equipo', cats),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['tp_cat_equipo', empresaId] }),
  })
}

export function useMarcasEquipo() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['tp_marcas_equipo', empresaId],
    queryFn: () => dbGet<string[]>(empresaId!, 'tp_marcas_equipo'),
    enabled: !!empresaId,
    select: (data) => (Array.isArray(data) && data.length ? data as string[] : DEFAULT_MARCAS),
  })
}

export function useGuardarMarcasEquipo() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (marcas: string[]) => dbSet(empresaId!, 'tp_marcas_equipo', marcas),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['tp_marcas_equipo', empresaId] }),
  })
}

// ── Panel Pixit Admin (super-admin de la plataforma) ─────────────
// Solo funciona para quien esté en la tabla `platform_admins` — las políticas
// RLS de `empresas`/`user_profiles` le dan acceso cross-tenant explícito.
export interface EmpresaAdmin {
  id: string
  nombre: string
  owner_id: string | null
  plan_estado: string | null
  trial_termina: string | null
  suscripcion_termina: string | null
  creado_en: string | null
  usuarios: number
  tier: PlanTier
  delivery_activo: boolean
}

export function usePlatformEmpresas() {
  const { esPlatformAdmin } = useAuth()
  return useQuery({
    queryKey: ['pixit_admin_empresas'],
    queryFn: async () => {
      const [{ data: empresas, error: e1 }, { data: perfiles, error: e2 }, { data: limitsRows, error: e3 }, { data: modulos, error: e4 }] = await Promise.all([
        supabase.from('empresas').select('id,nombre,owner_id,plan_estado,trial_termina,suscripcion_termina,creado_en').order('creado_en', { ascending: false }),
        supabase.from('user_profiles').select('empresa_id,activo'),
        // El tier activo/pagado vive en erp_data (misma clave que usePlanLimits) — sin esto
        // el selector de plan del panel no tiene forma de saber qué está realmente activado
        // hoy y siempre "olvida" la selección al recargar (quedaba en Starter por defecto).
        supabase.from('erp_data').select('empresa_id,datos').eq('clave', 'plan_limits'),
        supabase.from('empresa_modulos').select('empresa_id,activo').eq('modulo', 'delivery'),
      ])
      if (e1) throw e1
      if (e2) throw e2
      if (e3) throw e3
      if (e4) throw e4
      const conteo = new Map<string, number>()
      for (const p of perfiles ?? []) {
        if (!p.activo) continue
        conteo.set(p.empresa_id, (conteo.get(p.empresa_id) ?? 0) + 1)
      }
      const tiers = new Map<string, PlanTier>()
      for (const r of limitsRows ?? []) {
        const tier = (r.datos as { tier?: PlanTier } | null)?.tier
        if (tier) tiers.set(r.empresa_id, tier)
      }
      const delivery = new Map<string, boolean>()
      for (const modulo of modulos ?? []) delivery.set(modulo.empresa_id, modulo.activo === true)
      return (empresas ?? []).map((e): EmpresaAdmin => ({
        ...e,
        usuarios: conteo.get(e.id) ?? 0,
        tier: tiers.get(e.id) ?? DEFAULT_PLAN_LIMITS.tier,
        delivery_activo: delivery.get(e.id) ?? false,
      }))
    },
    enabled: esPlatformAdmin,
  })
}

export function useActualizarModuloEmpresa() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ empresaId, activo }: { empresaId: string; activo: boolean }) => {
      const { error } = await supabase.from('empresa_modulos').upsert({
        empresa_id: empresaId,
        modulo: 'delivery',
        activo,
        actualizado_en: new Date().toISOString(),
      }, { onConflict: 'empresa_id,modulo' })
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['pixit_admin_empresas'] }),
  })
}

export function useActualizarEmpresaAdmin() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (cambio: { id: string; plan_estado?: string; trial_termina?: string | null; suscripcion_termina?: string | null }) => {
      const { id, ...rest } = cambio
      const { error } = await supabase.from('empresas').update(rest).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['pixit_admin_empresas'] }),
  })
}

// ── Leads / prospectos de registro (panel Pixit Admin) ────────────
// Toda persona que se registra queda acá para seguimiento, aunque no confirme
// el correo ni contrate. RLS: solo platform_admins leen/gestionan.
export interface Lead {
  id: string
  nombre: string | null
  celular: string | null
  email: string | null
  empresa_nombre: string | null
  estado: string
  empresa_id: string | null
  creado_en: string | null
  confirmado_en: string | null
}

export function useLeads() {
  const { esPlatformAdmin } = useAuth()
  return useQuery({
    queryKey: ['pixit_admin_leads'],
    queryFn: async () => {
      const { data, error } = await supabase.from('leads')
        .select('id,nombre,celular,email,empresa_nombre,estado,empresa_id,creado_en,confirmado_en')
        .order('creado_en', { ascending: false })
      if (error) throw error
      return (data ?? []) as Lead[]
    },
    enabled: esPlatformAdmin,
  })
}

export function useActualizarLead() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, estado }: { id: string; estado: string }) => {
      const { error } = await supabase.from('leads').update({ estado }).eq('id', id)
      if (error) throw error
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['pixit_admin_leads'] }),
  })
}

// ── Tienda online (WooCommerce) ───────────────────────────────────
// Empuja a la tienda los productos marcados "vender online" cuyo precio o
// stock cambió. Los triggers de la base van llenando la cola sola; esto solo
// dispara el procesamiento sin esperar al cron.
export interface ResultadoSync {
  ok: boolean
  procesados?: number
  detalle?: string
  resultados?: { sku: string; ok: boolean; woo_id?: number; creado?: boolean; error?: string }[]
  error?: string
}

export function useSincronizarTienda() {
  const qc = useQueryClient()
  const { empresaId } = useAuth()
  return useMutation({
    mutationFn: async (): Promise<ResultadoSync> => {
      const { data, error } = await supabase.functions.invoke('woo-push', {
        body: { empresa_id: empresaId },
      })
      // El motivo real viaja en el cuerpo de la respuesta, no en error.message
      // (ver src/lib/edgeError.ts).
      if (error) throw new Error(await extraerMensajeError(error, 'No se pudo sincronizar'))
      return data as ResultadoSync
    },
    // El push escribe `woo_product_id` en los productos que crea por primera vez.
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['productos', empresaId] }),
  })
}

// ── Historial de correos enviados ─────────────────────────────────
// `email_log` lo escribe la Edge Function send-email en cada intento, con el
// error real del servidor cuando falla. Existía desde la Fase 2 pero nadie lo
// miraba nunca: un correo que no llegaba se descubría cuando el cliente
// reclamaba. RLS: cada empresa ve solo el suyo.
export interface CorreoEnviado {
  id: string
  canal: string
  destinatario: string
  asunto: string
  ok: boolean
  error: string | null
  creado_en: string
  /** Guardó el contenido del correo, así que se puede reenviar (supabase/73). */
  tiene_html: boolean
}

export function useEmailLog(limite = 20) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['email_log', empresaId, limite],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('email_log')
        .select('id,canal,destinatario,asunto,ok,error,creado_en,tiene_html')
        .eq('empresa_id', empresaId!)
        .order('creado_en', { ascending: false })
        .limit(limite)
      if (error) throw error
      return (data ?? []) as CorreoEnviado[]
    },
    enabled: !!empresaId,
    // Los envíos automáticos ocurren desde otras pantallas. Al volver a
    // Configuración, el historial debe reflejarlos sin recargar toda la app.
    refetchInterval: 15_000,
  })
}

// Reenvía un correo del historial tal cual salió: mismo destinatario, asunto
// y contenido. El reenvío queda como un intento nuevo en el historial.
export function useReenviarCorreo() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase
        .from('email_log')
        .select('destinatario,asunto,html')
        .eq('id', id)
        .eq('empresa_id', empresaId!)
        .maybeSingle()
      if (error) throw error
      if (!data?.html) throw new Error('Este correo se envió antes de que Pixit guardara su contenido; no se puede reenviar.')
      const res = await sendEmail(empresaId!, data.destinatario, data.asunto, data.html, { notifyError: false })
      if (!res.ok) throw new Error(res.error ?? 'No se pudo reenviar')
      return res
    },
    onSettled: () => void qc.invalidateQueries({ queryKey: ['email_log', empresaId] }),
  })
}

// ── Errores de runtime (panel Pixit Admin) ────────────────────────
// Los que registra src/lib/errorLog.ts desde el navegador de los clientes.
// RLS: solo platform_admins leen (ver supabase/30_error_log.sql).
export interface ErrorRegistrado {
  id: string
  empresa_id: string | null
  mensaje: string
  stack: string | null
  componente: string | null
  ruta: string | null
  user_agent: string | null
  creado_en: string
}

export function useErrorLog(limite = 50) {
  const { esPlatformAdmin } = useAuth()
  return useQuery({
    queryKey: ['pixit_admin_errores', limite],
    queryFn: async () => {
      const { data, error } = await supabase.from('error_log')
        .select('id,empresa_id,mensaje,stack,componente,ruta,user_agent,creado_en')
        .order('creado_en', { ascending: false })
        .limit(limite)
      if (error) throw error
      return (data ?? []) as ErrorRegistrado[]
    },
    enabled: esPlatformAdmin,
  })
}
// ── Cotizaciones (solo lectura para el cliente, sin flujo de aprobación) ──

// Órdenes ABIERTAS en versión liviana, solo para el selector "Vincular a orden"
// de Cotizaciones. A diferencia de traer la orden completa (select('*'), con
// fotos base64/checklists/inspección), acá se piden solo las columnas
// necesarias para autocompletar y solo las órdenes no entregadas / no
// borrador. Sin Realtime — es una lectura puntual al abrir el modal.
export interface OrdenLite {
  id: string
  num: string
  nombre: string
  apellido?: string
  tel?: string
  email?: string
  rut?: string
  modelo?: string
  repuestos: Repuesto[]
}

export function useOrdenesAbiertasLite() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['ordenes-abiertas-lite', empresaId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('ordenes')
        .select('id, num, nombre, apellido, tel, email, rut, modelo, repuestos')
        .eq('empresa_id', empresaId!)
        .eq('is_draft', false)
        .neq('status', 'Entregado')
        .order('fecha', { ascending: false })
      if (error) throw error
      return (data ?? []).map((r) => ({
        id: r.id as string,
        num: r.num as string,
        nombre: (r.nombre as string) ?? '',
        apellido: r.apellido as string | undefined,
        tel: r.tel as string | undefined,
        email: r.email as string | undefined,
        rut: r.rut as string | undefined,
        modelo: r.modelo as string | undefined,
        repuestos: (r.repuestos as Repuesto[]) ?? [],
      })) as OrdenLite[]
    },
    enabled: !!empresaId,
  })
}

export function useCotizaciones() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['cotizaciones', empresaId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('cotizaciones')
        .select('*')
        .eq('empresa_id', empresaId!)
        .order('creado_en', { ascending: false })
      if (error) throw error
      return (data ?? []) as Cotizacion[]
    },
    enabled: !!empresaId,
  })
}

// Payload de creación: todo excepto lo que genera la base de datos (id, token, numero, creado_en).
export type NuevaCotizacion = Omit<Cotizacion, 'id' | 'token' | 'numero' | 'creado_en'>

export function useCrearCotizacion() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (c: NuevaCotizacion) => {
      // siguiente_folio() es atómico en la base — antes esto calculaba
      // máx+1 sobre la caché de React Query (ni siquiera un fetch fresco),
      // el caso más fácil de duplicar de los 5 folios de la app.
      const { data: numero, error: errNumero } = await supabase.rpc('siguiente_folio', { p_tipo: 'cotizacion', p_empresa_id: empresaId })
      if (errNumero) throw errNumero
      const { data, error } = await supabase
        .from('cotizaciones')
        .insert({ empresa_id: empresaId!, numero, ...c })
        .select('*')
        .single()
      if (error) throw error
      return data as Cotizacion
    },
    onSuccess: (nueva) => {
      qc.setQueryData<Cotizacion[]>(['cotizaciones', empresaId], (old = []) => [nueva, ...old])
    },
  })
}

export function useEliminarCotizacion() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from('cotizaciones').delete().eq('id', id).eq('empresa_id', empresaId!)
      if (error) throw error
    },
    onSuccess: (_d, id) => {
      qc.setQueryData<Cotizacion[]>(['cotizaciones', empresaId], (old = []) => old.filter(c => c.id !== id))
    },
  })
}

export * from './queries/usePlanLimits'
