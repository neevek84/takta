import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

// La transition échoue **dans** la transaction d'envoi : c'est ce qui s'est
// produit en prod le 19/12/2026 (transaction expirée sur le NAS). Rien ne doit
// rester écrit, et l'enveloppe déposée doit être retirée.
vi.mock('@/services/cra', async (importOriginal) => {
  const reel = await importOriginal<typeof import('@/services/cra')>()
  return {
    ...reel,
    ecrireTransition: vi.fn(async () => {
      throw new Error('transaction expirée')
    }),
  }
})

import { prisma } from '@/db/client'
import { createClient } from '@/services/clients'
import { createMission, createLine } from '@/services/missions'
import { saveEntry } from '@/services/time-entries'
import { getOrCreateCra } from '@/services/cra'
import { updateSettings } from '@/services/settings'
import { createFakeSignatureConnector } from './fake-connector'
import { ENTITY_CRA } from './constants'
import { sendCraForSignature } from './send'
import type { Mailer } from '@/services/notify'

const courriels: string[] = []
const mailer: Mailer = async (m) => {
  courriels.push(m.to)
}
let userId = ''
let craId = ''

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { email: 'send-atomique@test.local', name: 'T', passwordHash: 'x' } })).id
  const c = await createClient('SEND-ATOMIQUE client')
  const m = await createMission({
    clientId: c.id,
    label: 'Mission',
    signataireNom: 'Claire Martin',
    signataireEmail: 'claire@atomique.test',
  })
  const lineId = (await createLine({ missionId: m.id, userId, label: 'Jour', soldCentiemes: 3000, tjmCents: 80000 })).id
  await updateSettings({ minutesParJour: 480, capacityMode: 'DESACTIVE' })
  craId = (await getOrCreateCra(userId, m.id, '2026-06')).id
  await saveEntry({ userId, lineId, date: '2026-06-01', minutes: 480, kind: 'REALISE' })
})

afterAll(async () => {
  await prisma.lienClient.deleteMany({ where: { craId } })
  await prisma.signatureEnvoiClos.deleteMany({ where: { craId } })
  await prisma.externalLink.deleteMany({ where: { entityType: ENTITY_CRA, entityId: craId } })
  await prisma.signatureRequest.deleteMany({ where: { craId } })
  await prisma.timeEntry.deleteMany({ where: { userId } })
  await prisma.cra.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { email: 'send-atomique@test.local' } })
  await prisma.client.deleteMany({ where: { name: 'SEND-ATOMIQUE client' } })
  await prisma.settings.deleteMany({})
  await prisma.$disconnect()
})

describe('sendCraForSignature, tout ou rien', () => {
  it('UNE TRANSITION EN ÉCHEC N’ÉCRIT RIEN : ni demande, ni lien, CRA en brouillon, enveloppe retirée', async () => {
    const connector = createFakeSignatureConnector()
    await expect(
      sendCraForSignature(userId, craId, { connector, origine: 'https://cra.test', mailer }),
    ).rejects.toThrow('transaction expirée')

    expect(await prisma.signatureRequest.findUnique({ where: { craId } })).toBeNull()
    expect(await prisma.lienClient.count({ where: { craId } })).toBe(0)
    expect(await prisma.externalLink.count({ where: { entityType: ENTITY_CRA, entityId: craId } })).toBe(0)
    expect((await prisma.cra.findUniqueOrThrow({ where: { id: craId } })).status).toBe('BROUILLON')
    expect(connector.annulations).toEqual(['ext-1'])
    expect(courriels).toHaveLength(0)
  })
})
