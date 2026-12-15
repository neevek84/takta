import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { prisma } from '@/db/client'
import { createClient } from '@/services/clients'
import { createMission, createLine } from '@/services/missions'
import { saveEntry } from '@/services/time-entries'
import { getOrCreateCra, transitionCra } from '@/services/cra'
import { updateSettings } from '@/services/settings'
import { currentAuditSeq, readAuditSince } from '@/services/audit'
import { getCraPdfForDownload } from '@/services/cra-pdf'
import type { Mailer } from '@/services/notify'
import { createFakeSignatureConnector } from './fake-connector'
import { sendCraForSignature } from './send'
import { annulerEnvoi } from './annuler'
import { deposerPdfSigne, ressembleAUnPdf, TAILLE_MAX_PDF_SIGNE } from './depot-manuel'

process.env.AUTH_SECRET ??= 'secret-de-test-depot-manuel'

const EMAIL = 'depot-manuel@test.local'
const CLIENT = 'DEPOT-MANUEL client'
let userId = ''
let autreId = ''
let missionId = ''
let lineId = ''
let craId = ''
const mailer: Mailer = async () => {}

const PDF = new TextEncoder().encode('%PDF-1.7\n% signé à la main\n%%EOF\n')

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { email: EMAIL, name: 'T', passwordHash: 'x' } })).id
  autreId = (await prisma.user.create({ data: { email: `autre-${EMAIL}`, name: 'A', passwordHash: 'x' } })).id
  const c = await createClient(CLIENT)
  missionId = (await createMission({ clientId: c.id, label: 'ITSM', signataireNom: 'Jeanne Martin', signataireEmail: 'jeanne@client.test' })).id
  lineId = (await createLine({ missionId, userId, label: 'Jour', soldCentiemes: 3000, tjmCents: 80000 })).id
})

beforeEach(async () => {
  await prisma.lienClient.deleteMany({})
  await prisma.signatureEnvoiClos.deleteMany({})
  await prisma.externalLink.deleteMany({ where: { userId } })
  await prisma.signatureRequest.deleteMany({})
  await prisma.cra.deleteMany({ where: { userId } })
  await prisma.timeEntry.deleteMany({ where: { userId } })
  await updateSettings({ minutesParJour: 480, capacityMode: 'DESACTIVE' })
  craId = (await getOrCreateCra(userId, missionId, '2026-09')).id
  await saveEntry({ userId, lineId, date: '2026-09-01', minutes: 480, kind: 'REALISE' })
})

afterAll(async () => {
  await prisma.lienClient.deleteMany({})
  await prisma.signatureEnvoiClos.deleteMany({})
  await prisma.externalLink.deleteMany({ where: { userId } })
  await prisma.signatureRequest.deleteMany({})
  await prisma.timeEntry.deleteMany({ where: { userId } })
  await prisma.cra.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { email: { in: [EMAIL, `autre-${EMAIL}`] } } })
  await prisma.client.deleteMany({ where: { name: CLIENT } })
  await prisma.settings.deleteMany({})
  await prisma.$disconnect()
})

async function statut(): Promise<string> {
  return (await prisma.cra.findUniqueOrThrow({ where: { id: craId } })).status
}

describe('ressembleAUnPdf', () => {
  it('reconnaît l en-tête %PDF-, rien d autre', () => {
    expect(ressembleAUnPdf(PDF)).toBe(true)
    expect(ressembleAUnPdf(new TextEncoder().encode('<html>'))).toBe(false)
    expect(ressembleAUnPdf(new Uint8Array())).toBe(false)
  })
})

describe('deposerPdfSigne', () => {
  it('CRA envoyé à la main : valide le CRA, archive le PDF tel quel, et le journal le dit', async () => {
    await transitionCra(userId, craId, 'ENVOYER')
    const avant = await currentAuditSeq()

    expect(await deposerPdfSigne(userId, craId, PDF)).toEqual({ ok: true, valide: true })

    expect(await statut()).toBe('VALIDE')
    const demande = await prisma.signatureRequest.findUniqueOrThrow({ where: { craId } })
    expect(demande).toMatchObject({ provider: 'manuel', status: 'SIGNE' })
    expect(new Uint8Array(demande.signedPdf!)).toEqual(PDF)
    // Le téléchargement sert désormais l'archive, pas une regénération.
    expect((await getCraPdfForDownload(userId, craId)).bytes).toEqual(PDF)

    const journal = await readAuditSince({ since: avant })
    expect(journal.find((e) => e.action === 'signature.recue')).toMatchObject({
      actorId: userId,
      entityId: craId,
      payload: { mode: 'manuel', statutAvant: 'ENVOYE' },
    })
  })

  it('CRA validé à la main sans archive : archive seulement', async () => {
    await transitionCra(userId, craId, 'ENVOYER')
    await transitionCra(userId, craId, 'VALIDER')
    expect(await deposerPdfSigne(userId, craId, PDF)).toEqual({ ok: true, valide: false })
    expect(await statut()).toBe('VALIDE')
  })

  it('une archive existante n est jamais remplacée', async () => {
    await transitionCra(userId, craId, 'ENVOYER')
    await deposerPdfSigne(userId, craId, PDF)
    const autre = new TextEncoder().encode('%PDF-1.7\nautre\n')
    expect(await deposerPdfSigne(userId, craId, autre)).toEqual({ ok: false, raison: 'DEJA_ARCHIVE' })
    const demande = await prisma.signatureRequest.findUniqueOrThrow({ where: { craId } })
    expect(new Uint8Array(demande.signedPdf!)).toEqual(PDF)
  })

  it('refuse tant qu une signature est en cours chez un outil ; accepte après annulation, envoi gardé à l historique', async () => {
    const connector = createFakeSignatureConnector()
    await sendCraForSignature(userId, craId, { connector, origine: 'https://cra.test', mailer })
    expect(await deposerPdfSigne(userId, craId, PDF)).toEqual({ ok: false, raison: 'SIGNATURE_EN_COURS' })
    expect(await statut()).toBe('ENVOYE')

    await annulerEnvoi(userId, craId, { connector, mailer })
    await transitionCra(userId, craId, 'ENVOYER')
    expect(await deposerPdfSigne(userId, craId, PDF)).toEqual({ ok: true, valide: true })
    expect(await prisma.signatureEnvoiClos.count({ where: { craId } })).toBe(1)
    expect((await prisma.signatureRequest.findUniqueOrThrow({ where: { craId } })).numero).toBe(2)
  })

  it('refuse un CRA en brouillon, sans rien écrire', async () => {
    expect(await deposerPdfSigne(userId, craId, PDF)).toEqual({ ok: false, raison: 'ETAT_INCOMPATIBLE' })
    expect(await prisma.signatureRequest.count({ where: { craId } })).toBe(0)
  })

  it('refuse le CRA d un autre comme un CRA inexistant', async () => {
    await transitionCra(userId, craId, 'ENVOYER')
    expect(await deposerPdfSigne(autreId, craId, PDF)).toEqual({ ok: false, raison: 'CRA_INTROUVABLE' })
    expect(await statut()).toBe('ENVOYE')
  })

  it('refuse un fichier vide, trop gros ou qui n est pas un PDF, avant de lire le CRA', async () => {
    expect(await deposerPdfSigne(userId, craId, new Uint8Array())).toEqual({ ok: false, raison: 'FICHIER_VIDE' })
    const gros = new Uint8Array(TAILLE_MAX_PDF_SIGNE + 1)
    gros.set(PDF)
    expect(await deposerPdfSigne(userId, craId, gros)).toEqual({ ok: false, raison: 'FICHIER_TROP_GROS' })
    expect(await deposerPdfSigne(userId, craId, new TextEncoder().encode('bonjour'))).toEqual({ ok: false, raison: 'PAS_UN_PDF' })
  })
})
