import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/context/AuthContext'
import { supabase, SUPABASE_URL } from './supabase'
import { dbGet, dbSet } from './db'
import { fetchOrdenCompletaPorId } from './queries'
import { buildEmailIngreso, sendEmail } from './email'
import { MSG_DEFAULTS } from './msgTemplatesDefaults'
import { formatHorario } from '@/modules/taller/utils'
import type { Bodega, MsgTemplates, SeguimientoConfig } from '@/types'

// Ver supabase/migrations/20261217120000_firmas_riesgo.sql
export interface FirmaRiesgo {
  token: string
  orden_id: string
  orden_num: string | null
  cliente: string | null
  rut: string | null
  riesgos: string[]
  declaracion: string
  estado: 'pendiente' | 'firmado' | 'anulado'
  firmado_en: string | null
  firma: string | null
  firma_ip: string | null
  firma_user_agent: string | null
  correo_enviado_en: string | null
  creado_en: string
  // Pedida al crear la orden: el correo de ingreso sale recién con la firma.
  con_ingreso: boolean
}

export const RIESGOS_PREDETERMINADOS = [
  'Puede perder los datos del equipo (fotos, contactos, aplicaciones).',
  'El equipo llegó mojado: puede no volver a encender.',
  'La pantalla puede romperse al desarmar el equipo.',
  'El equipo puede perder su resistencia al agua.',
  'Si el equipo fue reparado antes por otro servicio técnico, puede presentar fallas nuevas.',
]

// Los marcados de la lista más los escritos a mano, uno por línea.
export function riesgosElegidos(marcados: string[], extra: string): string[] {
  return [...marcados, ...extra.split('\n').map(s => s.trim()).filter(Boolean)]
}

export function declaracionRiesgos(taller: string): string {
  return `Fui informado de estos riesgos y autorizo la reparación. Entiendo que ${taller || 'el taller'} no se hace responsable si alguno de ellos ocurre.`
}

export function urlFirmaRiesgo(token: string): string {
  return `${window.location.origin}/firmar-riesgos.html?t=${token}`
}

export function urlImagenFirma(token: string): string {
  return `${SUPABASE_URL}/functions/v1/firma-riesgo-imagen?t=${token}`
}

export function dispositivoLegible(ua: string | null): string {
  if (!ua) return ''
  const so = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'otro dispositivo'
  const nav = /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox'
    : /Safari\//.test(ua) ? 'Safari' : ''
  return nav ? `${so} (${nav})` : so
}

const COLS = 'token, orden_id, orden_num, cliente, rut, riesgos, declaracion, estado, firmado_en, firma, firma_ip, firma_user_agent, correo_enviado_en, creado_en, con_ingreso'

// La firma vigente de una orden (la última que no está anulada). Mientras
// esté pendiente se revisa cada 15 s para mostrar la firma apenas el cliente
// la haga, igual que la aprobación de presupuesto.
export function useFirmaRiesgoDeOrden(ordenId: string | undefined) {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['firma-riesgo', empresaId, ordenId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('firmas_riesgo')
        .select(COLS)
        .eq('empresa_id', empresaId!)
        .eq('orden_id', ordenId!)
        .neq('estado', 'anulado')
        .order('creado_en', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (error) throw error
      return data as FirmaRiesgo | null
    },
    enabled: !!empresaId && !!ordenId,
    refetchInterval: (q) => (q.state.data?.estado === 'pendiente' ? 15000 : false),
  })
}

export interface NuevaFirmaRiesgo {
  ordenId: string
  ordenNum: string
  cliente: string
  rut: string
  equipo: string
  trabajo: string
  taller: string
  sucursal: string
  logoUrl: string
  riesgos: string[]
  conIngreso?: boolean
}

export function useCrearFirmaRiesgo() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (d: NuevaFirmaRiesgo) => {
      // Un solo link vigente por orden: el anterior queda anulado.
      const { error: errAnular } = await supabase
        .from('firmas_riesgo')
        .update({ estado: 'anulado' })
        .eq('empresa_id', empresaId!)
        .eq('orden_id', d.ordenId)
        .eq('estado', 'pendiente')
      if (errAnular) throw errAnular

      const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '')
      const { error } = await supabase.from('firmas_riesgo').insert({
        token,
        empresa_id: empresaId,
        orden_id: d.ordenId,
        orden_num: d.ordenNum,
        cliente: d.cliente,
        rut: d.rut,
        equipo: d.equipo,
        trabajo: d.trabajo,
        taller: d.taller,
        sucursal: d.sucursal,
        logo_url: d.logoUrl || null,
        riesgos: d.riesgos,
        declaracion: declaracionRiesgos(d.taller),
        con_ingreso: !!d.conIngreso,
      })
      if (error) throw error
      return token
    },
    onSuccess: (_t, d) => void qc.invalidateQueries({ queryKey: ['firma-riesgo', empresaId, d.ordenId] }),
  })
}

export function useAnularFirmaRiesgo() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ token }: { token: string; ordenId: string }) => {
      const { error } = await supabase
        .from('firmas_riesgo')
        .update({ estado: 'anulado' })
        .eq('empresa_id', empresaId!)
        .eq('token', token)
        .eq('estado', 'pendiente')
      if (error) throw error
    },
    onSuccess: (_r, v) => void qc.invalidateQueries({ queryKey: ['firma-riesgo', empresaId, v.ordenId] }),
  })
}

type FirmaParaCorreo = Pick<FirmaRiesgo, 'token' | 'orden_id' | 'cliente' | 'rut' | 'riesgos' | 'declaracion' | 'firmado_en' | 'firma_user_agent' | 'con_ingreso'>
const COLS_CORREO = 'token, orden_id, cliente, rut, riesgos, declaracion, firmado_en, firma_user_agent, con_ingreso'

async function enviarCorreoFirma(empresaId: string, empresaNombre: string, f: FirmaParaCorreo): Promise<boolean> {
  const orden = await fetchOrdenCompletaPorId(empresaId, f.orden_id)
  // Sin correo del cliente no hay a quién mandarla: la firma igual queda en la orden.
  if (!orden?.email) return true

  const [segRaw, terminos, bodegasRaw, tplsRaw] = await Promise.all([
    dbGet<SeguimientoConfig | string>(empresaId, 'tp_seg_config'),
    dbGet<string>(empresaId, 'tp_terminos'),
    dbGet<Bodega[] | string>(empresaId, 'bodegas'),
    dbGet<Partial<MsgTemplates>>(empresaId, 'tp_msg_templates'),
  ])
  const seg = (typeof segRaw === 'string' ? JSON.parse(segRaw) : segRaw) as SeguimientoConfig | null
  const bodegas = (typeof bodegasRaw === 'string' ? JSON.parse(bodegasRaw) : bodegasRaw) as Bodega[] | null
  const branch = bodegas?.find(b => b.id === orden.branchId)
  const num = String(orden.num ?? '')
  const taller = empresaNombre || 'tu taller'
  const sucursal = branch?.nombre ?? branch?.name ?? taller

  // Firma pedida en el ingreso: este ES el correo de ingreso (no salió al
  // crear la orden), con el mismo mensaje configurado en Notificaciones.
  const tplIngreso = ({ ...MSG_DEFAULTS, ...(tplsRaw ?? {}) } as MsgTemplates).ingreso_email
  const vars: Record<string, string> = {
    nombre: orden.nombre ?? '', modelo: orden.modelo ?? '', orden: num, sucursal,
    horario: formatHorario(branch?.horario) || seg?.horario || '', fecha_estimada: orden.fechaEstimada ?? '',
  }
  const msgTexto = f.con_ingreso
    ? tplIngreso.replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '')
    : `Hola *${orden.nombre ?? ''}*,\n\nTe enviamos la copia de tu orden *#${num}* con la aceptación de riesgos que firmaste.\n\nGuarda este correo como respaldo.`

  const html = buildEmailIngreso({
    tallerNombre: taller,
    logoUrl: seg?.logoUrl,
    msgTexto,
    fotos: f.con_ingreso ? orden.photosIngreso : undefined,
    orden: {
      num, modelo: orden.modelo ?? '', color: orden.color, serie: orden.serie, estadoFisico: orden.estadoFisico,
      trabajo: orden.trabajo, nombre: `${orden.nombre ?? ''} ${orden.apellido ?? ''}`.trim(), rut: orden.rut,
      tel: orden.tel, email: orden.email,
    },
    branchNombre: sucursal,
    branchDir: branch?.direccion,
    branchTel: branch?.tel,
    branchEmail: branch?.email,
    terminos: typeof terminos === 'string' ? terminos : undefined,
    firmaRiesgos: {
      riesgos: f.riesgos,
      declaracion: f.declaracion,
      cliente: f.cliente ?? '',
      rut: f.rut ?? undefined,
      firmadoEn: f.firmado_en
        ? new Date(f.firmado_en).toLocaleString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
        : '',
      dispositivo: dispositivoLegible(f.firma_user_agent),
      imagenUrl: urlImagenFirma(f.token),
    },
  })
  const asunto = f.con_ingreso
    ? `Orden de trabajo #OT-${num.padStart(4, '0')}`
    : `Aceptación de riesgos — Orden #OT-${num.padStart(4, '0')}`
  const res = await sendEmail(empresaId, orden.email, asunto, html, { notifyError: false })
  return res.ok
}

// Cualquier computador con Pixit abierto manda el correo apenas el cliente
// firma: se entera por Realtime y, por si el aviso se pierde, revisa además
// cada 30 s. reclamar_correo_firma_riesgo() deja que solo uno lo mande; si el
// envío falla, se libera para que otro reintente.
export function useEnvioCorreosFirmaRiesgo() {
  const { empresaId, empresaNombre } = useAuth()
  const qc = useQueryClient()
  useEffect(() => {
    if (!empresaId) return
    let cancelado = false
    let revisando = false
    const revisar = async () => {
      if (revisando) return
      revisando = true
      try { await revisarUnaVez() } finally { revisando = false }
    }
    const revisarUnaVez = async () => {
      const { data, error } = await supabase
        .from('firmas_riesgo')
        .select(COLS_CORREO)
        .eq('empresa_id', empresaId)
        .eq('estado', 'firmado')
        .is('correo_enviado_en', null)
        .limit(5)
      if (error) return
      for (const f of (data ?? []) as FirmaParaCorreo[]) {
        if (cancelado) return
        const { data: esMia } = await supabase.rpc('reclamar_correo_firma_riesgo', { p_token: f.token })
        if (!esMia) continue
        const ok = await enviarCorreoFirma(empresaId, empresaNombre ?? '', f).catch(() => false)
        if (!ok) {
          await supabase.from('firmas_riesgo').update({ correo_enviado_en: null }).eq('token', f.token).eq('empresa_id', empresaId)
        }
        void qc.invalidateQueries({ queryKey: ['firma-riesgo', empresaId, f.orden_id] })
      }
    }
    const canal = supabase
      .channel(`rt-firmas-riesgo-${empresaId}-${Math.random().toString(36).slice(2, 8)}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'firmas_riesgo', filter: `empresa_id=eq.${empresaId}` },
        (payload) => {
          const fila = payload.new as { orden_id?: string; estado?: string }
          if (fila.orden_id) void qc.invalidateQueries({ queryKey: ['firma-riesgo', empresaId, fila.orden_id] })
          if (fila.estado === 'firmado') void revisar()
        },
      )
      .subscribe()

    void revisar()
    const id = setInterval(() => void revisar(), 30_000)
    return () => { cancelado = true; clearInterval(id); void supabase.removeChannel(canal) }
  }, [empresaId, empresaNombre, qc])
}

export function useRiesgosFrecuentes() {
  const { empresaId } = useAuth()
  return useQuery({
    queryKey: ['tp_riesgos', empresaId],
    queryFn: () => dbGet<string[]>(empresaId!, 'tp_riesgos'),
    enabled: !!empresaId,
    select: (data) => (Array.isArray(data) ? data : RIESGOS_PREDETERMINADOS),
  })
}

export function useGuardarRiesgosFrecuentes() {
  const { empresaId } = useAuth()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (riesgos: string[]) => dbSet(empresaId!, 'tp_riesgos', riesgos),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['tp_riesgos', empresaId] }),
  })
}
