import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import axios from 'axios'
import { MaystroProvider } from '../providers/MaystroProvider.js'
import { NoestProvider } from '../providers/NoestProvider.js'
import { ProcolisProvider } from '../providers/ProcolisProvider.js'
import { YalidineProvider } from '../providers/YalidineProvider.js'
import type { ParcelInput } from '../providers/types.js'

const sampleOrder: ParcelInput = {
  orderId: 'ord-1',
  platformOrderId: 'C-1',
  firstName: 'Test',
  familyName: 'Buyer',
  phone: '0550000000',
  address: 'Rue 1',
  wilaya: 'Aflou',
  commune: 'Aflou',
  productList: 'Shoes x1',
  price: 5000,
}

async function withMockAxios(
  handler: {
    get?: (url: string, config?: any) => Promise<{ data: any }>
    post?: (url: string, body?: any) => Promise<{ data: any }>
  },
  fn: () => Promise<void>,
) {
  const originalCreate = axios.create
  axios.create = (() => ({
    get: handler.get ?? (async () => ({ data: {} })),
    post: handler.post ?? (async () => ({ data: {} })),
  })) as any
  try {
    await fn()
  } finally {
    axios.create = originalCreate
  }
}

describe('delivery providers map 59–69 wilayas to their 1–58 parent', () => {
  it('Maystro sends parent wilaya code 3 for Aflou (59)', async () => {
    const calls: Array<{ method: string; url: string; data: any }> = []
    await withMockAxios(
      {
        get: async (url, config) => {
          calls.push({ method: 'GET', url, data: config?.params })
          return { data: [{ id: 82, wilaya: 3, name: 'Aflou' }] }
        },
        post: async (url, body) => {
          calls.push({ method: 'POST', url, data: body })
          return { data: { success: true, tracking: 'M-1' } }
        },
      },
      async () => {
        const provider = new MaystroProvider('m1', 'id', 'tok')
        const res = await provider.createParcel(sampleOrder)
        assert.equal(res.trackingNumber, 'M-1')
      },
    )
    assert.deepEqual(calls[0], { method: 'GET', url: '/shared/communes/', data: { wilaya: 3 } })
    assert.equal(calls[1].data.wilaya, 3)
    assert.equal(calls[1].data.commune, 82)
  })

  it('Noest sends parent wilaya_id 3 for Aflou (59)', async () => {
    const payloads: any[] = []
    await withMockAxios(
      {
        post: async (url, body) => {
          payloads.push({ url, body })
          return { data: { success: true, tracking: 'N-1' } }
        },
      },
      async () => {
        const provider = new NoestProvider('m1', 'guid', 'tok')
        const res = await provider.createParcel(sampleOrder)
        assert.equal(res.trackingNumber, 'N-1')
      },
    )
    assert.equal(payloads[0].body.wilaya_id, 3)
    assert.equal(payloads[0].body.commune, 'Aflou')
  })

  it('Procolis sends parent IDWilaya 3 for Aflou (59)', async () => {
    const payloads: any[] = []
    await withMockAxios(
      {
        post: async (url, body) => {
          payloads.push({ url, body })
          return { data: { Colis: [{ MessageRetour: 'Good', Tracking: 'P-1' }] } }
        },
      },
      async () => {
        const provider = new ProcolisProvider('m1', 'tok', 'key')
        const res = await provider.createParcel(sampleOrder)
        assert.equal(res.trackingNumber, 'P-1')
      },
    )
    assert.equal(payloads[0].body.Colis[0].IDWilaya, 3)
    assert.equal(payloads[0].body.Colis[0].Commune, 'Aflou')
  })

  it('Yalidine sends parent to_wilaya_name Laghouat for Aflou (59)', async () => {
    const payloads: any[] = []
    await withMockAxios(
      {
        post: async (url, body) => {
          payloads.push({ url, body })
          return { data: { id: '1', tracking: 'Y-1' } }
        },
      },
      async () => {
        const provider = new YalidineProvider('m1', 'id', 'tok')
        const res = await provider.createParcel(sampleOrder)
        assert.equal(res.trackingNumber, 'Y-1')
      },
    )
    assert.equal(payloads[0].body.to_wilaya_name, 'Laghouat')
    assert.equal(payloads[0].body.to_commune_name, 'Aflou')
  })
})
