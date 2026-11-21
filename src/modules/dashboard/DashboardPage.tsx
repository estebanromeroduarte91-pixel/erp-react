import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { resumenProductos, nombresProductos } from '@/lib/venta'
import { useVentasEnRango, useUltimasVentas, useRentabilidadSucursales, useBodegas, useMetodosPago, useOCsEnRango, useCostosProductos, useGastosEnRango } from '@/lib/queries'
import { cascada, resultadoPorSucursal } from '@/lib/rentabilidad'
import { calcularResumenVentas, costoPorProducto, gastosPorCategoria, fechaEfectivaOC, filtrarVentasPagadas, periodoAnteriorEquivalente, restarDias, MARGEN_OC_DIAS } from '@/lib/metricas'
import type { CostoProducto, GastoCategoria } from '@/lib/metricas'
import { descripcionPagoVenta, nombreMetodoPago, pagosDeVenta } from '@/lib/metodoPago'
import { Spinner } from '@/components/shared/Spinner'
import { useIsMobile } from '@/lib/useIsMobile'
import { fechaLocal } from '@/lib/fecha'
import type { Bodega, Venta } from '@/types'

type Rango = 'hoy' | 'mes' | 'año' | 'rango'

const fmt = (n: number) => '$' + Math.round(n).toLocaleString('es-CL')
const SUC_COLORS = ['#378ADD', '#1D9E75', '#7F77DD', '#D85A30', '#BA7517', '#64748b']
const MP_COLORS  = ['#378ADD', '#7F77DD', '#1D9E75', '#D85A30', '#BA7517', '#64748b']

// ── Date helpers (local time, not UTC) ────────────────────────
// localDateStr vivía duplicado acá; ahora es el helper compartido de
// src/lib/fecha.ts, que usan también Ventas, Estadísticas, POS y Caja.
const localDateStr = fechaLocal
function hoyStr()  { return localDateStr() }
function mesStr()  { return localDateStr().slice(0, 7) }
function añoStr()  { return String(new Date().getFullYear()) }

function periodoDesdeHasta(rango: Rango, customDesde: string, customHasta: string) {
  if (rango === 'hoy') return { desde: hoyStr(), hasta: hoyStr() }
  if (rango === 'mes') return { desde: `${mesStr()}-01`, hasta: hoyStr() }
  if (rango === 'año') return { desde: `${añoStr()}-01-01`, hasta: hoyStr() }
  return { desde: customDesde || hoyStr(), hasta: customHasta || hoyStr() }
}

function inPeriod(fecha: string | undefined, desde: string, hasta: string) {
  if (!fecha) return false
  return fecha >= desde && fecha <= hasta
}

function labelRango(rango: Rango) {
  if (rango === 'hoy') return 'Hoy'
  if (rango === 'mes') {
    const s = new Date().toLocaleDateString('es-CL', { month: 'long', year: 'numeric' })
    return s.charAt(0).toUpperCase() + s.slice(1)
  }
  if (rango === 'año') return añoStr()
  return 'Rango'
}

function DeltaBadge({ curr, prev }: { curr: number; prev: number }) {
  if (!prev) return null
  const pct = Math.round(Math.abs((curr - prev) / prev) * 100)
  const up = curr >= prev
  return (
    <span style={{ fontSize: 11, fontWeight: 600, color: up ? '#15803d' : '#dc2626' }}>
      {up ? '↑' : '↓'} {pct}%
    </span>
  )
}

// ── Colores del sistema (igual que el resto de la app) ────────
const C = {
  bg: '#f2f2f7',
  card: '#fff',
  border: '#e5e7eb',
  borderLight: '#f2f2f7',
  textPrimary: '#1c1c1e',
  textSecondary: '#3c3c43',
  textMuted: '#8e8e93',
  green: '#15803d',
  red: '#dc2626',
  greenBg: '#dcfce7',
  redBg: '#fee2e2',
}

type DashboardStats = {
  ventasBrutas: number
  ventasBrutasPrev: number
  ventasNetas: number
  totalOC: number
  // null = la cuenta no puede ver estadísticas (fn_rentabilidad_sucursales lo
  // rechaza): se muestra "—" en vez de un $0 que parecería real.
  totalGastos: number | null
  totalCosto: number
  costoProductos: CostoProducto[]
  gastosCategorias: GastoCategoria[]
  totalSalida: number | null
  utilidad: number | null
  fueraOperacion: number | null
  margen: number
  txCount: number
  ticketProm: number
  sucursales: { id: string; nombre: string; total: number; totalPrev: number; neto: number; count: number; part: number; utilidad: number | null; color: string }[]
  mpPorSuc: { totalSuc: number; sorted: [string, number][] }[]
  mpGlobalSorted: [string, number][]
}

// ── Componentes compartidos entre mobile y desktop ────────────────────────
// A nivel de módulo (no dentro de DashboardPage) — definirlos dentro del render
// hacía que React los tratara como un tipo de componente nuevo en cada render,
// forzando un remount completo de su subárbol (react-hooks/static-components).

function RangoSelector({ rango, setRango }: { rango: Rango; setRango: (r: Rango) => void }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
      {(['hoy', 'mes', 'año', 'rango'] as Rango[]).map(r => (
        <button key={r} onClick={() => setRango(r)} style={{
          padding: '7px 0', fontSize: 13, fontWeight: 500, textAlign: 'center',
          borderRadius: 20, border: `0.5px solid ${rango === r ? '#3656e6' : C.border}`,
          cursor: 'pointer', transition: 'all .15s', fontFamily: 'inherit',
          background: rango === r ? '#3656e6' : C.card,
          color: rango === r ? '#fff' : C.textSecondary,
          WebkitAppearance: 'none', appearance: 'none',
        }}>
          {r === 'hoy' ? 'Hoy' : r === 'mes' ? 'Mes' : r === 'año' ? 'Año' : 'Rango'}
        </button>
      ))}
    </div>
  )
}

function DateField({ value, onChange, label, isMobile }: { value: string; onChange: (v: string) => void; label: string; isMobile: boolean }) {
  return (
    <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
      <input
        type="date"
        className="fecha-icono-propio"
        value={value}
        onChange={e => onChange(e.target.value)}
        onClick={e => { if (!isMobile) { try { (e.target as HTMLInputElement).showPicker() } catch { /* showPicker no soportado en este navegador — ignorar */ } } }}
        style={{
          width: '100%', fontSize: 16, padding: '8px 32px 8px 10px',
          border: `0.5px solid ${C.border}`, borderRadius: 10,
          background: C.card, fontFamily: 'inherit', outline: 'none',
          WebkitAppearance: 'none', appearance: 'none',
          color: value ? C.textPrimary : 'transparent',
          boxSizing: 'border-box',
        }}
      />
      <div style={{
        position: 'absolute', inset: 0, display: 'flex', alignItems: 'center',
        padding: '0 10px', pointerEvents: 'none', gap: 4,
      }}>
        <span style={{ fontSize: 13, color: C.textMuted, flex: 1 }}>{value ? '' : label}</span>
        <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
          <rect x="1" y="2.5" width="13" height="11.5" rx="2" stroke={C.textMuted} strokeWidth="1.1"/>
          <path d="M1 6h13M5 1v3M10 1v3" stroke={C.textMuted} strokeWidth="1.1" strokeLinecap="round"/>
        </svg>
      </div>
    </div>
  )
}

function RangoCustom({ rango, customDesde, setCustomDesde, customHasta, setCustomHasta, isMobile }: {
  rango: Rango; customDesde: string; setCustomDesde: (v: string) => void; customHasta: string; setCustomHasta: (v: string) => void; isMobile: boolean
}) {
  if (rango !== 'rango') return null
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
      <DateField value={customDesde} onChange={setCustomDesde} label="Desde" isMobile={isMobile} />
      <span style={{ fontSize: 12, color: C.textMuted, flexShrink: 0 }}>—</span>
      <DateField value={customHasta} onChange={setCustomHasta} label="Hasta" isMobile={isMobile} />
    </div>
  )
}

function SectionLabel({ text }: { text: string }) {
  return <p style={{ fontSize: 12, fontWeight: 700, color: C.textMuted, textTransform: 'uppercase', letterSpacing: '.5px', margin: '0 0 8px' }}>{text}</p>
}

function KpiGrid({ cols, stats }: { cols: number; stats: DashboardStats }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))`, gap: 8 }}>
      {[
        { label: 'Ventas con IVA', value: fmt(stats.ventasBrutas), sub: `${stats.txCount} transacciones`, curr: stats.ventasBrutas, prev: stats.ventasBrutasPrev },
        { label: 'Ventas netas', value: fmt(stats.ventasNetas), sub: 'sin IVA' },
        { label: 'Resultado operacional', value: stats.utilidad == null ? '—' : fmt(stats.utilidad), sub: stats.utilidad == null ? 'sin acceso a estadísticas' : `margen ${stats.margen}%`, green: stats.utilidad != null && stats.utilidad >= 0 },
        { label: 'Transacciones', value: String(stats.txCount), sub: stats.ticketProm > 0 ? `${fmt(stats.ticketProm)} prom. con IVA` : '—' },
      ].map(k => (
        <div key={k.label} style={{ background: C.card, borderRadius: 12, padding: '12px 14px', border: `0.5px solid ${C.border}` }}>
          <p style={{ fontSize: 11, fontWeight: 600, color: C.textMuted, textTransform: 'uppercase', letterSpacing: '.4px', margin: '0 0 4px' }}>{k.label}</p>
          <p style={{ fontSize: 18, fontWeight: 700, color: k.green ? C.green : C.textPrimary, margin: 0, lineHeight: 1 }}>{k.value}</p>
          <div style={{ marginTop: 4 }}>
            {k.curr !== undefined && k.prev !== undefined && k.prev > 0
              ? <DeltaBadge curr={k.curr} prev={k.prev} />
              : <span style={{ fontSize: 11, color: C.textMuted }}>{k.sub}</span>
            }
          </div>
        </div>
      ))}
    </div>
  )
}

function SucursalCards({ stack = false, stats, setSucDetalle }: { stack?: boolean; stats: DashboardStats; setSucDetalle: (v: { id: string; nombre: string } | null) => void }) {
  return (
    <div>
      <SectionLabel text="Ventas por sucursal" />
      <div style={{ display: 'grid', gridTemplateColumns: stack ? '1fr' : 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 }}>
        {stats.sucursales.length === 0 && (
          <p style={{ color: C.textMuted, fontSize: 13, textAlign: 'center', padding: '20px 0' }}>Sin ventas en este período</p>
        )}
        {stats.sucursales.map(s => (
          <div key={s.id} onClick={() => setSucDetalle({ id: s.id, nombre: s.nombre })} style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: 12, overflow: 'hidden', cursor: 'pointer' }}>
            <div style={{ height: 3, background: s.color }} />
            <div style={{ padding: '12px 14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontSize: 14, fontWeight: 600, color: C.textPrimary }}>{s.nombre}</span>
                <DeltaBadge curr={s.total} prev={s.totalPrev} />
              </div>
              <p style={{ fontSize: 22, fontWeight: 700, color: C.textPrimary, margin: '0 0 10px' }}>{fmt(s.total)}</p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, borderTop: `0.5px solid ${C.border}`, paddingTop: 10 }}>
                {[{ label: 'Neto', value: fmt(s.neto) }, { label: 'Ventas', value: String(s.count) }, { label: 'Participación', value: `${s.part}%` }].map(d => (
                  <div key={d.label}>
                    <p style={{ fontSize: 10, fontWeight: 600, color: C.textMuted, margin: '0 0 2px', textTransform: 'uppercase', letterSpacing: '.3px' }}>{d.label}</p>
                    <p style={{ fontSize: 12, color: C.textSecondary, margin: 0 }}>{d.value}</p>
                  </div>
                ))}
              </div>
              {s.utilidad != null && (
                <div style={{ marginTop: 8, padding: '6px 8px', background: s.utilidad >= 0 ? C.greenBg : C.redBg, borderRadius: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 11, color: C.textSecondary }}>Resultado</span>
                  <span style={{ fontSize: 13, fontWeight: 700, color: s.utilidad >= 0 ? C.green : C.red }}>
                    {s.utilidad >= 0 ? '+' : ''}{fmt(s.utilidad)}
                  </span>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

function MetodosPagoCard({ tienesSucs, bodegas, tabMp, setTabMp, expandedMp, setExpandedMp, mpActivos, getMpLabel, drillVentas, sucActiva }: {
  tienesSucs: boolean
  bodegas: Bodega[]
  tabMp: number
  setTabMp: (i: number) => void
  expandedMp: string | null
  setExpandedMp: (id: string | null) => void
  mpActivos: { totalSuc: number; sorted: [string, number][] }
  getMpLabel: (id: string) => string
  drillVentas: Venta[]
  sucActiva: { nombre: string } | null
}) {
  return (
    <div style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: 12, overflow: 'hidden' }}>
      <div style={{ padding: '12px 14px 0' }}>
        <SectionLabel text="Métodos de pago" />
        {tienesSucs && bodegas.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${bodegas.length + 1}, 1fr)`, borderBottom: `0.5px solid ${C.border}` }}>
            {bodegas.map((b, i) => (
              <button key={b.id} onClick={() => { setTabMp(i); setExpandedMp(null) }} style={{
                padding: '8px 4px', fontSize: 12,
                fontWeight: tabMp === i ? 700 : 400,
                color: tabMp === i ? C.textPrimary : C.textMuted,
                background: tabMp === i ? C.bg : 'transparent',
                border: 'none',
                borderRight: `0.5px solid ${C.border}`,
                cursor: 'pointer', fontFamily: 'inherit',
              }}>
                {b.nombre ?? b.name ?? 'Sucursal'}
              </button>
            ))}
            <button onClick={() => { setTabMp(bodegas.length); setExpandedMp(null) }} style={{
              padding: '8px 4px', fontSize: 12,
              fontWeight: tabMp === bodegas.length ? 700 : 400,
              color: tabMp === bodegas.length ? C.textPrimary : C.textMuted,
              background: tabMp === bodegas.length ? C.bg : 'transparent',
              border: 'none',
              cursor: 'pointer', fontFamily: 'inherit',
            }}>
              Total sucursales
            </button>
          </div>
        )}
      </div>
      <div style={{ padding: '10px 14px' }}>
        {mpActivos.sorted.length === 0 ? (
          <p style={{ textAlign: 'center', color: C.textMuted, fontSize: 13, padding: '16px 0', margin: 0 }}>Sin ventas</p>
        ) : (
          <>
            {mpActivos.sorted.map(([id, total], i) => {
              const pct = mpActivos.totalSuc > 0 ? Math.round(total / mpActivos.totalSuc * 100) : 0
              const isOpen = expandedMp === id
              return (
                <div key={id}>
                  <button
                    onClick={() => setExpandedMp(isOpen ? null : id)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 10, width: '100%',
                      padding: '9px 0', background: 'transparent', border: 'none',
                      borderBottom: (!isOpen && i < mpActivos.sorted.length - 1) ? `0.5px solid ${C.border}` : 'none',
                      cursor: 'pointer', fontFamily: 'inherit',
                    }}
                  >
                    <div style={{ width: 7, height: 7, borderRadius: '50%', background: MP_COLORS[i] ?? '#64748b', flexShrink: 0 }} />
                    <span style={{ fontSize: 13, color: isOpen ? '#2563eb' : C.textSecondary, flex: 1, textAlign: 'left', fontWeight: isOpen ? 600 : 400 }}>{getMpLabel(id)}</span>
                    <span style={{ fontSize: 11, color: C.textMuted, marginRight: 4 }}>{pct}%</span>
                    <span style={{ fontSize: 13, fontWeight: 600, color: C.textPrimary, marginRight: 6 }}>{fmt(total)}</span>
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" style={{ flexShrink: 0, transition: 'transform .2s', transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}>
                      <path d="M2 4l4 4 4-4" stroke={isOpen ? '#2563eb' : C.textMuted} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                    </svg>
                  </button>

                  {isOpen && (
                    <div style={{ background: C.bg, borderRadius: 8, margin: '4px 0 8px', padding: '0 10px', border: `0.5px solid ${C.border}` }}>
                      <div style={{ padding: '8px 0 6px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: `0.5px solid ${C.border}` }}>
                        <span style={{ fontSize: 11, fontWeight: 700, color: C.textMuted, textTransform: 'uppercase', letterSpacing: '.4px' }}>{drillVentas.length} ventas</span>
                        <span style={{ fontSize: 11, fontWeight: 700, color: C.textMuted, textTransform: 'uppercase', letterSpacing: '.4px' }}>{fmt(total)} total</span>
                      </div>
                      {drillVentas.length === 0
                        ? <p style={{ textAlign: 'center', color: C.textMuted, fontSize: 12, padding: '12px 0', margin: 0 }}>Sin ventas</p>
                        : drillVentas.map((v, vi) => (
                          <div key={v.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '8px 0', borderBottom: vi < drillVentas.length - 1 ? `0.5px solid ${C.border}` : 'none' }}>
                            <div>
                              <p style={{ fontSize: 12, fontWeight: 600, color: '#2563eb', margin: 0 }}>{v.numero}</p>
                              <p style={{ fontSize: 11, color: C.textMuted, margin: 0 }}>{v.cliente || '—'}</p>
                            </div>
                            <span style={{ fontSize: 13, fontWeight: 600, color: C.textPrimary }}>{fmt(+v.total_iva)}</span>
                          </div>
                        ))
                      }
                    </div>
                  )}
                </div>
              )
            })}
            {tienesSucs && sucActiva && (
              <div style={{ marginTop: 10, paddingTop: 10, borderTop: `0.5px solid ${C.border}`, display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 12, color: C.textMuted }}>Total {sucActiva.nombre}</span>
                <span style={{ fontSize: 13, fontWeight: 600, color: C.textPrimary }}>{fmt(mpActivos.totalSuc)}</span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function GastosCard({ stats, bodegas }: { stats: DashboardStats; bodegas: Bodega[] }) {
  const [verCosto, setVerCosto] = useState(false)
  const [verGastos, setVerGastos] = useState(false)
  const nombreSucursal = (id: string | null) => {
    if (!id) return null
    const b = bodegas.find(b => b.id === id)
    return b ? (b.nombre ?? b.name ?? 'Sucursal') : null
  }
  return (
    <div style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: 12, padding: '12px 14px' }}>
      <SectionLabel text="Costos y gastos" />
      <button onClick={() => setVerCosto(v => !v)} style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%',
        padding: '8px 0', borderTop: 'none', borderLeft: 'none', borderRight: 'none',
        borderBottom: verCosto ? 'none' : `0.5px solid ${C.border}`,
        background: 'transparent', cursor: 'pointer', fontFamily: 'inherit',
      }}>
        <span style={{ fontSize: 13, color: '#2563eb', display: 'flex', alignItems: 'center', gap: 6 }}>
          Costo de productos vendidos
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" style={{ transition: 'transform .2s', transform: verCosto ? 'rotate(180deg)' : 'rotate(0deg)' }}>
            <path d="M2 4l4 4 4-4" stroke="#2563eb" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
        </span>
        <span style={{ fontSize: 13, fontWeight: 600, color: C.textPrimary }}>{stats.totalCosto == null ? '—' : fmt(stats.totalCosto)}</span>
      </button>
      {verCosto && (
        <div style={{ background: C.bg, borderRadius: 8, margin: '4px 0 8px', padding: '0 10px', border: `0.5px solid ${C.border}` }}>
          {stats.costoProductos.length === 0
            ? <p style={{ textAlign: 'center', color: C.textMuted, fontSize: 12, padding: '12px 0', margin: 0 }}>Sin ventas con costo en este período</p>
            : stats.costoProductos.map((p, i) => {
              const suc = nombreSucursal(p.sucursalId)
              return (
                <div key={`${p.sucursalId ?? 'sin-sucursal'}::${p.productoId ?? p.nombre}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '8px 0', borderBottom: i < stats.costoProductos.length - 1 ? `0.5px solid ${C.border}` : 'none' }}>
                  <div style={{ minWidth: 0 }}>
                    <p style={{ fontSize: 12, fontWeight: 600, color: C.textPrimary, margin: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.nombre}</p>
                    <p style={{ fontSize: 11, color: C.textMuted, margin: 0 }}>
                      {p.cantidad} unidad{p.cantidad === 1 ? '' : 'es'}
                      {suc && <> · <span style={{ fontWeight: 600 }}>{suc}</span></>}
                    </p>
                  </div>
                  <span style={{ fontSize: 13, fontWeight: 600, color: C.textPrimary, flexShrink: 0 }}>{fmt(p.costo)}</span>
                </div>
              )
            })
          }
        </div>
      )}
      <button onClick={() => stats.totalGastos != null && setVerGastos(v => !v)} style={{
        display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%',
        padding: '8px 0', border: 'none',
        background: 'transparent', cursor: stats.totalGastos != null ? 'pointer' : 'default', fontFamily: 'inherit',
      }}>
        <span style={{ fontSize: 13, color: '#2563eb', display: 'flex', alignItems: 'center', gap: 6 }}>
          Gastos operacionales
          {stats.totalGastos != null && (
            <svg width="10" height="10" viewBox="0 0 12 12" fill="none" style={{ transition: 'transform .2s', transform: verGastos ? 'rotate(180deg)' : 'rotate(0deg)' }}>
              <path d="M2 4l4 4 4-4" stroke="#2563eb" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          )}
        </span>
        <span style={{ fontSize: 13, fontWeight: 600, color: C.textPrimary }}>{stats.totalGastos == null ? '—' : fmt(stats.totalGastos)}</span>
      </button>
      {verGastos && (
        <div style={{ background: C.bg, borderRadius: 8, margin: '4px 0 8px', padding: '0 10px', border: `0.5px solid ${C.border}` }}>
          {stats.gastosCategorias.length === 0
            ? <p style={{ textAlign: 'center', color: C.textMuted, fontSize: 12, padding: '12px 0', margin: 0 }}>Sin gastos registrados en este período</p>
            : stats.gastosCategorias.map((g, i) => {
              const suc = nombreSucursal(g.sucursalId) ?? g.sucursalNombre
              return (
                <div key={`${g.sucursalId ?? 'general'}::${g.categoria}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '8px 0', borderBottom: i < stats.gastosCategorias.length - 1 ? `0.5px solid ${C.border}` : 'none' }}>
                  <div style={{ minWidth: 0 }}>
                    <p style={{ fontSize: 12, fontWeight: 600, color: C.textPrimary, margin: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{g.categoria}</p>
                    <p style={{ fontSize: 11, color: C.textMuted, margin: 0 }}>
                      {g.cantidad} gasto{g.cantidad === 1 ? '' : 's'}
                      {suc ? <> · <span style={{ fontWeight: 600 }}>{suc}</span></> : <> · <span>Todas las sucursales</span></>}
                    </p>
                  </div>
                  <span style={{ fontSize: 13, fontWeight: 600, color: C.textPrimary, flexShrink: 0 }}>{fmt(g.monto)}</span>
                </div>
              )
            })
          }
        </div>
      )}
      <div style={{ marginTop: 10, paddingTop: 10, borderTop: `0.5px solid ${C.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <span style={{ fontSize: 13, color: C.textSecondary }}>Costos + gastos</span>
        <span style={{ fontSize: 17, fontWeight: 700, color: C.red }}>{stats.totalSalida == null ? '—' : fmt(stats.totalSalida)}</span>
      </div>
      {stats.utilidad != null && (
        <div style={{ marginTop: 8, padding: '8px 10px', background: stats.utilidad >= 0 ? C.greenBg : C.redBg, borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 12, color: C.textSecondary }}>Resultado operacional estimado</span>
          <span style={{ fontSize: 14, fontWeight: 700, color: stats.utilidad >= 0 ? C.green : C.red }}>
            {stats.utilidad >= 0 ? '+' : ''}{fmt(stats.utilidad)}
          </span>
        </div>
      )}
      {stats.fueraOperacion != null && stats.fueraOperacion > 0 && (
        <div style={{ marginTop: 8, padding: '8px 10px', background: C.bg, borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 11, color: C.textMuted }}>Fuera de operación (crédito, banco, equipos)</span>
          <span style={{ fontSize: 12, fontWeight: 600, color: C.textSecondary }}>{fmt(stats.fueraOperacion)}</span>
        </div>
      )}
      <Link to="/compras" style={{ marginTop: 8, padding: '8px 10px', background: C.bg, borderRadius: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center', textDecoration: 'none' }}>
        <span style={{ fontSize: 11, color: C.textMuted }}>Compras del período (inversión en stock, no es gasto)</span>
        <span style={{ fontSize: 12, fontWeight: 600, color: C.textSecondary }}>{fmt(stats.totalOC)}</span>
      </Link>
    </div>
  )
}

export function DashboardPage() {
  const [rango, setRango]             = useState<Rango>('hoy')
  const [customDesde, setCustomDesde] = useState('')
  const [customHasta, setCustomHasta] = useState('')
  const [tabMp, setTabMp]             = useState(0)
  const [expandedMp, setExpandedMp]   = useState<string | null>(null)
  const [sucDetalle, setSucDetalle]   = useState<{ id: string; nombre: string } | null>(null)

  const isMobile = useIsMobile()

  const { desde, hasta } = periodoDesdeHasta(rango, customDesde, customHasta)
  const { desde: pDesde, hasta: pHasta } = periodoAnteriorEquivalente(rango, desde, hasta)
  // Cubre período actual + anterior (comparación) en una sola consulta acotada,
  // en vez de traer todo el historial y filtrar en el navegador — el Dashboard
  // es la primera pantalla tras el login, no necesita años de datos para pintar.
  const rangoDesde = pDesde < desde ? pDesde : desde
  const rangoHasta = pHasta > hasta ? pHasta : hasta

  const { data: ventas,  isLoading: loadV } = useVentasEnRango(rangoDesde, rangoHasta)
  const { data: ultimasVentasData = [] } = useUltimasVentas(5)
  // Resultado, gastos y corporativo por sucursal: fuente única en SQL.
  const { data: rentabilidad, isLoading: loadG } = useRentabilidadSucursales({ desde, hasta })
  // Las OC se piden con margen hacia atrás porque se cuentan por la fecha en
  // que se recibieron, no por la de creación: una creada en junio y recibida
  // en agosto tiene que aparecer en agosto, y el servidor filtra por creación.
  const { data: ocs,     isLoading: loadOC } = useOCsEnRango(restarDias(rangoDesde, MARGEN_OC_DIAS), rangoHasta)
  const { data: gastosPeriodo = [] } = useGastosEnRango(desde, hasta)
  const { data: bodegasRaw = [] } = useBodegas()
  const bodegas = useMemo(() => [...bodegasRaw].sort((a, b) => (b.nombre ?? b.name ?? '').localeCompare(a.nombre ?? a.name ?? '', 'es')), [bodegasRaw])
  const { data: metodos  = [] } = useMetodosPago()
  const productosSinCosto = useMemo(() => [...new Set((ventas ?? []).flatMap(v => (v.items ?? [])
    .filter(item => item.costo_total == null && item.producto_id)
    .map(item => item.producto_id!)))], [ventas])
  const { data: costosProductos = [], isLoading: loadCostos } = useCostosProductos(productosSinCosto)

  // Ventas de la sucursal seleccionada (para el detalle al tocar una tarjeta)
  const ventasSuc = useMemo(() => {
    if (!sucDetalle) return []
    const idsBodegas = new Set(bodegas.map(b => b.id))
    return (ventas ?? [])
      .filter(v => v.estado === 'pagada'
        && (sucDetalle.id === 'sin-sucursal' ? (!v.branchId || !idsBodegas.has(v.branchId)) : v.branchId === sucDetalle.id)
        && inPeriod(v.fecha, desde, hasta))
      .sort((a, b) => (b.fecha ?? '').localeCompare(a.fecha ?? ''))
  }, [ventas, sucDetalle, desde, hasta, bodegas])

  // Mismo criterio que Ventas y Estadísticas: si el método de pago de una
  // venta ya no existe (se borró desde Configuración), no se expone el id
  // interno crudo.
  const getMpLabel = (id: string) => nombreMetodoPago(id, metodos)

  const drillVentas = useMemo(() => {
    if (!expandedMp) return []
    const vArr = (ventas ?? []).filter(v => v.estado === 'pagada' && inPeriod(v.fecha, desde, hasta))
    const bId = bodegas[tabMp]?.id
    const byBranch = bodegas.length > 0 && bId ? vArr.filter(v => v.branchId === bId) : vArr
    return byBranch
      .filter(v => pagosDeVenta(v).some(p => p.metodo_pago === expandedMp))
      .sort((a, b) => b.fecha.localeCompare(a.fecha))
  }, [ventas, desde, hasta, tabMp, expandedMp, bodegas])

  const stats = useMemo(() => {
    const vArr  = filtrarVentasPagadas(ventas ?? [])
    const ocArr = ocs     ?? []

    const vPer  = vArr.filter(v => inPeriod(v.fecha, desde, hasta))
    const vPrev = vArr.filter(v => inPeriod(v.fecha, pDesde, pHasta))
    const ocPer = ocArr.filter(o => ['recibida', 'confirmada'].includes(o.estado) && inPeriod(fechaEfectivaOC(o), desde, hasta))

    const prodCostoMap = new Map(costosProductos.map(p => [p.id, p.precio_compra]))
    const resumen = calcularResumenVentas(vPer, prodCostoMap)
    const resultado = rentabilidad ? cascada(rentabilidad, null) : null
    const ventasBrutas     = resumen.ventasBrutas
    const ventasBrutasPrev = vPrev.reduce((s, v) => s + (+v.total_iva || 0), 0)
    const ventasNetas      = resumen.ventasNetas
    const totalOC          = ocPer.reduce((s, o) => s + (+o.total || 0), 0)
    const totalGastos      = resultado ? resultado.gastosTienda + resultado.corporativo : null
    const totalCosto       = resumen.costoVentas
    const costoProductos   = costoPorProducto(vPer, prodCostoMap)
    const gastosCategorias = gastosPorCategoria(gastosPeriodo)
    const totalSalida      = totalGastos == null ? null : totalCosto + totalGastos
    const utilidad         = resultado ? resultado.resultado : null
    const fueraOperacion   = resultado?.fueraDeOperacion ?? null
    const margen           = utilidad != null && ventasNetas > 0 ? Math.round(utilidad / ventasNetas * 100) : 0
    const txCount          = resumen.cantidadVentas
    const ticketProm       = resumen.ticketPromedio

    // Resultado completo de cada sucursal (con su parte del corporativo).
    const resultadoSuc = rentabilidad ? resultadoPorSucursal(rentabilidad) : null

    const totalGeneral = ventasBrutas || 1
    const sucursales = bodegas.map((b, i) => {
      const bVPer  = vPer.filter(v => v.branchId === b.id)
      const bVPrev = vPrev.filter(v => v.branchId === b.id)
      const bNeta  = bVPer.reduce((s, v) => s + (+v.total || 0), 0)
      return {
        id: b.id,
        nombre: b.nombre ?? b.name ?? 'Sucursal',
        total:  bVPer.reduce((s, v) => s + (+v.total_iva || 0), 0),
        totalPrev: bVPrev.reduce((s, v) => s + (+v.total_iva || 0), 0),
        neto:   bNeta,
        count:  bVPer.length,
        part:   Math.round(bVPer.reduce((s, v) => s + (+v.total_iva || 0), 0) / totalGeneral * 100),
        utilidad: resultadoSuc ? (resultadoSuc.get(b.id) ?? 0) : null,
        color:  SUC_COLORS[i] ?? '#64748b',
      }
    })
    // Los gastos generales o registros históricos sin sucursal siguen incluidos
    // en el resultado global. No se muestran como una sucursal ficticia: esta
    // vista compara solamente los locales que existen en el catálogo.

    const mpPorSuc = bodegas.map(b => {
      const bV = vPer.filter(v => v.branchId === b.id)
      const totales: Record<string, number> = {}
      const totalSuc = bV.reduce((s, v) => s + (+v.total_iva || 0), 0)
      bV.forEach(v => pagosDeVenta(v).forEach(p => {
        const mp = p.metodo_pago || 'otro'
        totales[mp] = (totales[mp] ?? 0) + p.monto
      }))
      return { totalSuc, sorted: Object.entries(totales).sort((a, b) => b[1] - a[1]) }
    })

    const mpGlobal: Record<string, number> = {}
    vPer.forEach(v => pagosDeVenta(v).forEach(p => {
      const mp = p.metodo_pago || 'otro'
      mpGlobal[mp] = (mpGlobal[mp] ?? 0) + p.monto
    }))
    const mpGlobalSorted = Object.entries(mpGlobal).sort((a, b) => b[1] - a[1])

    return { ventasBrutas, ventasBrutasPrev, ventasNetas, totalOC, totalGastos, totalCosto, costoProductos, gastosCategorias, totalSalida, utilidad, fueraOperacion, margen, txCount, ticketProm, sucursales, mpPorSuc, mpGlobalSorted }
  }, [ventas, rentabilidad, ocs, costosProductos, gastosPeriodo, bodegas, desde, hasta, pDesde, pHasta])
  // Actividad reciente: siempre las últimas ventas reales, sin importar el
  // período seleccionado (consulta chica aparte, no depende del rango visible).
  const ultimasVentas = useMemo(
    () => [...ultimasVentasData].sort((a, b) => (b.fecha ?? '').localeCompare(a.fecha ?? '')),
    [ultimasVentasData],
  )

  if (loadV || loadG || loadOC || loadCostos) {
    return <div className="flex justify-center py-16"><Spinner className="w-8 h-8" /></div>
  }

  const tienesSucs  = bodegas.length > 0
  const esTotalSucs = tienesSucs && tabMp === bodegas.length
  const sucActiva   = esTotalSucs ? { nombre: 'sucursales' } : (stats.sucursales[tabMp] ?? null)
  const mpActivos   = !tienesSucs || esTotalSucs
    ? { totalSuc: stats.ventasBrutas, sorted: stats.mpGlobalSorted }
    : (stats.mpPorSuc[tabMp] ?? { totalSuc: 0, sorted: [] })

  // ── Mobile ────────────────────────────────────────────────────
  const totalSuc = ventasSuc.reduce((s, v) => s + (+v.total_iva || 0), 0)
  const sucModal = sucDetalle ? (
    <div onClick={() => setSucDetalle(null)}
      style={{ position: 'fixed', inset: 0, zIndex: 400, background: 'rgba(0,0,0,0.4)', display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? 0 : 20 }}>
      <div onClick={e => e.stopPropagation()}
        style={{ background: '#fff', width: '100%', maxWidth: 480, maxHeight: isMobile ? '85vh' : '80vh', borderRadius: isMobile ? '18px 18px 0 0' : 18, display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '16px 18px', borderBottom: '0.5px solid #eee' }}>
          <div style={{ flex: 1 }}>
            <p style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#111827' }}>{sucDetalle.nombre}</p>
            <p style={{ margin: 0, fontSize: 12, color: '#9ca3af' }}>{ventasSuc.length} venta{ventasSuc.length !== 1 ? 's' : ''}</p>
          </div>
          <p style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#059669' }}>{fmt(totalSuc)}</p>
          <button onClick={() => setSucDetalle(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#9ca3af', padding: 4, fontSize: 20, lineHeight: 1 }}>✕</button>
        </div>
        <div style={{ overflowY: 'auto', paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}>
          {ventasSuc.length === 0 ? (
            <p style={{ textAlign: 'center', color: '#9ca3af', fontSize: 13, padding: '28px 0', margin: 0 }}>Sin ventas en este período</p>
          ) : ventasSuc.map((v, i) => {
            const prods = (v.items ?? []).map(it => it.producto_nombre).filter(Boolean).join(', ') || '—'
            const doc = (v.tipo_doc ?? 'boleta')
            return (
              <div key={v.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '11px 18px', borderBottom: i < ventasSuc.length - 1 ? '0.5px solid #f0f0f0' : 'none' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: '#111827', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{v.cliente || 'Sin cliente'}</p>
                  <p style={{ margin: 0, fontSize: 12, color: '#6b7280', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{prods} · <span style={{ color: '#9ca3af', textTransform: 'capitalize' }}>{doc} {v.numero}</span></p>
                </div>
                <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: '#059669', whiteSpace: 'nowrap' }}>{fmt(+v.total_iva || 0)}</p>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  ) : null

  if (isMobile) {
    return (
      <div style={{ background: C.bg, minHeight: '100dvh', padding: '0 16px 32px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {sucModal}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 14 }}>
          <h1 style={{ fontSize: 22, fontWeight: 700, color: C.textPrimary, margin: 0 }}>Dashboard</h1>
          <span style={{ fontSize: 12, color: C.textMuted }}>{labelRango(rango)}</span>
        </div>

        <RangoSelector rango={rango} setRango={setRango} />
        {rango === 'rango' && <RangoCustom rango={rango} customDesde={customDesde} setCustomDesde={setCustomDesde} customHasta={customHasta} setCustomHasta={setCustomHasta} isMobile={isMobile} />}

        <KpiGrid cols={2} stats={stats} />

        {tienesSucs && (
          <div>
            <SectionLabel text="Ventas por sucursal" />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {stats.sucursales.map(s => (
                <div key={s.id} onClick={() => setSucDetalle({ id: s.id, nombre: s.nombre })} style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: 12, overflow: 'hidden', cursor: 'pointer' }}>
                  <div style={{ height: 3, background: s.color }} />
                  <div style={{ padding: '12px 14px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                      <span style={{ fontSize: 14, fontWeight: 600, color: C.textPrimary }}>{s.nombre}</span>
                      <DeltaBadge curr={s.total} prev={s.totalPrev} />
                    </div>
                    <p style={{ fontSize: 22, fontWeight: 700, color: C.textPrimary, margin: '0 0 10px' }}>{fmt(s.total)}</p>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, borderTop: `0.5px solid ${C.border}`, paddingTop: 10 }}>
                      {[{ label: 'Neto', value: fmt(s.neto) }, { label: 'Ventas', value: String(s.count) }, { label: 'Participación', value: `${s.part}%` }].map(d => (
                        <div key={d.label}>
                          <p style={{ fontSize: 10, fontWeight: 600, color: C.textMuted, margin: '0 0 2px', textTransform: 'uppercase', letterSpacing: '.3px' }}>{d.label}</p>
                          <p style={{ fontSize: 12, color: C.textSecondary, margin: 0 }}>{d.value}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <MetodosPagoCard tienesSucs={tienesSucs} bodegas={bodegas} tabMp={tabMp} setTabMp={setTabMp} expandedMp={expandedMp} setExpandedMp={setExpandedMp} mpActivos={mpActivos} getMpLabel={getMpLabel} drillVentas={drillVentas} sucActiva={sucActiva} />
        <GastosCard stats={stats} bodegas={bodegas} />

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <SectionLabel text="Últimas ventas" />
            <Link to="/ventas" style={{ fontSize: 12, color: '#2563eb', textDecoration: 'none', fontWeight: 500 }}>Ver todas</Link>
          </div>
          <div style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: 12, overflow: 'hidden' }}>
            {ultimasVentas.length === 0
              ? <p style={{ textAlign: 'center', color: C.textMuted, fontSize: 13, padding: '20px 0', margin: 0 }}>Sin ventas</p>
              : ultimasVentas.map((v, i) => (
                <div key={v.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: i < ultimasVentas.length - 1 ? `0.5px solid ${C.border}` : 'none' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <p style={{ fontSize: 13, fontWeight: 600, color: C.textPrimary, margin: 0 }}>{v.numero}</p>
                    <p style={{ fontSize: 11, color: C.textMuted, margin: 0 }}>{v.cliente || '—'}</p>
                    {(() => {
                      const r = resumenProductos(v.items)
                      if (!r) return null
                      return (
                        <p style={{ fontSize: 11, color: C.textSecondary, margin: '2px 0 0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {r.primero}
                          {r.extra > 0 && <span style={{ color: '#2563eb', fontWeight: 600 }}> +{r.extra} más</span>}
                        </p>
                      )
                    })()}
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <p style={{ fontSize: 13, fontWeight: 600, color: C.textPrimary, margin: 0 }}>{fmt(+v.total_iva)}</p>
                    <p style={{ fontSize: 11, color: C.textMuted, margin: 0 }}>{descripcionPagoVenta(v, metodos)}</p>
                  </div>
                </div>
              ))
            }
          </div>
        </div>
      </div>
    )
  }

  // ── Desktop ───────────────────────────────────────────────────
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {sucModal}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <h2 style={{ fontSize: 20, fontWeight: 800, color: C.textPrimary, margin: 0 }}>Dashboard</h2>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <div style={{ width: 300 }}><RangoSelector rango={rango} setRango={setRango} /></div>
        </div>
      </div>

      {rango === 'rango' && <div style={{ maxWidth: 420 }}><RangoCustom rango={rango} customDesde={customDesde} setCustomDesde={setCustomDesde} customHasta={customHasta} setCustomHasta={setCustomHasta} isMobile={isMobile} /></div>}

      <KpiGrid cols={4} stats={stats} />

      {tienesSucs
        ? <SucursalCards stats={stats} setSucDetalle={setSucDetalle} />
        : <div style={{ background: C.card, borderRadius: 12, border: `0.5px solid ${C.border}`, padding: '20px', textAlign: 'center', color: C.textMuted, fontSize: 13 }}>
            Configura bodegas en Inventario para ver ventas por sucursal.
          </div>
      }

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <MetodosPagoCard tienesSucs={tienesSucs} bodegas={bodegas} tabMp={tabMp} setTabMp={setTabMp} expandedMp={expandedMp} setExpandedMp={setExpandedMp} mpActivos={mpActivos} getMpLabel={getMpLabel} drillVentas={drillVentas} sucActiva={sucActiva} />
        <GastosCard stats={stats} bodegas={bodegas} />
      </div>

      <div style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: 12, overflow: 'hidden' }}>
        <div style={{ padding: '12px 16px', borderBottom: `0.5px solid ${C.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 14, fontWeight: 700, color: C.textPrimary }}>Últimas ventas</span>
          <Link to="/ventas" style={{ fontSize: 12, color: '#2563eb', textDecoration: 'none', fontWeight: 500 }}>Ver todas</Link>
        </div>
        {ultimasVentas.length === 0
          ? <p style={{ textAlign: 'center', color: C.textMuted, fontSize: 13, padding: '24px 0', margin: 0 }}>Sin ventas aún</p>
          : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: C.bg }}>
                  {['Folio', 'Cliente', 'Producto', 'Fecha', 'Método', 'Total'].map(h => (
                    // Se alinea por nombre y no por índice: agregar una columna
                    // antes de Total no debe descolocar la alineación derecha.
                    <th key={h} style={{ padding: '7px 14px', fontSize: 10, fontWeight: 700, color: C.textMuted, textTransform: 'uppercase', letterSpacing: '.4px', textAlign: h === 'Total' ? 'right' : 'left', borderBottom: `0.5px solid ${C.border}` }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ultimasVentas.map((v, i) => (
                  <tr key={v.id} style={{ borderBottom: i < ultimasVentas.length - 1 ? `0.5px solid ${C.borderLight}` : 'none' }}>
                    <td style={{ padding: '9px 14px', fontSize: 12, fontWeight: 600, color: '#2563eb' }}>{v.numero}</td>
                    <td style={{ padding: '9px 14px', fontSize: 13, color: C.textPrimary, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{v.cliente || '—'}</td>
                    <td style={{ padding: '9px 14px', fontSize: 12, color: C.textSecondary, maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={nombresProductos(v.items)}>
                      {(() => {
                        const r = resumenProductos(v.items)
                        if (!r) return <span style={{ color: C.textMuted }}>—</span>
                        return <>{r.primero}{r.extra > 0 && <span style={{ color: '#2563eb', fontWeight: 600 }}> +{r.extra} más</span>}</>
                      })()}
                    </td>
                    <td style={{ padding: '9px 14px', fontSize: 12, color: C.textMuted }}>{v.fecha}</td>
                    <td style={{ padding: '9px 14px', fontSize: 12, color: C.textSecondary }}>{descripcionPagoVenta(v, metodos)}</td>
                    <td style={{ padding: '9px 14px', fontSize: 13, fontWeight: 600, color: C.textPrimary, textAlign: 'right' }}>{fmt(+v.total_iva)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        }
      </div>
    </div>
  )
}
