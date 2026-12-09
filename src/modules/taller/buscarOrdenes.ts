import { soloRutDigits } from '@/lib/rut'

type OrdenBuscable = {
  num: string
  nombre?: string
  apellido?: string
  modelo?: string
  tel?: string
  rut?: string
}

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

// Con menos dígitos, un número de orden ("4496") coincide con teléfonos y RUT
// que contienen esa secuencia y entierra la orden que se buscaba.
const MIN_DIGITOS_TEL_RUT = 5

export function buscarOrdenes<T extends OrdenBuscable>(ordenes: T[], busqueda: string): T[] {
  const q = sinTildes(busqueda.trim().replace(/^#/, ''))
  if (!q) return ordenes
  const digitos = q.replace(/\D/g, '')
  const qRut = soloRutDigits(q)

  const coincide = (o: T) =>
    sinTildes(`${o.nombre ?? ''} ${o.apellido ?? ''}`).includes(q) ||
    String(o.num).includes(q) ||
    sinTildes(o.modelo ?? '').includes(q) ||
    (digitos.length >= MIN_DIGITOS_TEL_RUT && (o.tel ?? '').replace(/\D/g, '').includes(digitos)) ||
    (qRut.length >= MIN_DIGITOS_TEL_RUT && soloRutDigits(o.rut ?? '').includes(qRut))

  const exacta = (o: T) => String(o.num).replace(/^0+/, '') === q.replace(/^0+/, '')
  return ordenes.filter(coincide).sort((a, b) => Number(exacta(b)) - Number(exacta(a)))
}
