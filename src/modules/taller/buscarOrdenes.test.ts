import { describe, expect, it } from 'vitest'
import { buscarOrdenes } from './buscarOrdenes'

const ordenes = [
  { num: '4496', nombre: 'Francisca', apellido: 'Ordenes', modelo: 'iPad 9 A2602 [Apple]', tel: '952335977', rut: '' },
  { num: '1890', nombre: 'Juan', apellido: 'Aranda', modelo: 'A51 [Samsung]', tel: '944960863', rut: '' },
  { num: '3182', nombre: 'Gaspar', apellido: 'Montalbetti', modelo: 'iPhone 13 [Apple]', tel: '954703678', rut: '14496221-K' },
  { num: '4487', nombre: 'Carolina', apellido: 'Gutiérrez', modelo: 'iPhone 15 [Apple]', tel: '+56 9 9679 4663', rut: '' },
]

const nums = (q: string) => buscarOrdenes(ordenes, q).map(o => o.num)

describe('buscarOrdenes', () => {
  it('encuentra la orden aunque se escriba con #', () => {
    expect(nums('#4496')).toEqual(['4496'])
  })

  it('un número de orden corto no trae teléfonos ni RUT que contienen esos dígitos', () => {
    expect(nums('4496')).toEqual(['4496'])
  })

  it('sigue encontrando por teléfono y RUT con números largos', () => {
    expect(nums('996794663')).toEqual(['4487'])
    expect(nums('14496221')).toEqual(['3182'])
    expect(nums('14.496.221-k')).toEqual(['3182'])
  })

  it('ignora tildes y mayúsculas', () => {
    expect(nums('gutierrez')).toEqual(['4487'])
    expect(nums('IPAD')).toEqual(['4496'])
  })

  it('pone primero la orden cuyo número coincide exacto', () => {
    const lista = [...ordenes, { num: '14496', nombre: 'Otro', apellido: '', modelo: '', tel: '', rut: '' }]
    expect(buscarOrdenes(lista, '4496').map(o => o.num)[0]).toBe('4496')
  })
})
