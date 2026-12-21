import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { prisma } from '@/db/client'
import { createClient } from '@/services/clients'
import { createMission, createLine } from '@/services/missions'
import { saveEntry } from '@/services/time-entries'
import { getOrCreateCra, transitionCra } from '@/services/cra'
import { updateSettings } from '@/services/settings'
import { currentAuditSeq, readAuditSince } from '@/services/audit'
import type { Mailer } from '@/services/notify'
import { extraireTextes } from '@/core/pdf/writer'
import { empreinteOctets, lirePreuve } from '@/core/signature/preuve'
import { createFakeSignatureConnector } from './fake-connector'
import { sendCraForSignature } from './send'
import { refreshSignatureStatus } from './refresh'
import { annulerEnvoi } from './annuler'
import { lireVueClient } from './lien-client'
import { approuverDepuisPage, createIntegreConnector, refuserDepuisPage } from './integre'

process.env.AUTH_SECRET ??= 'secret-de-test-signature-integree'

const EMAIL = 'integre@test.local'
const CLIENT = 'INTEGRE client'
const ORIGINE = 'https://takta.exemple.test'
const REQUETE = { ip: '203.0.113.7', navigateur: 'Mozilla/5.0 (Test)' }
let userId = ''
let missionId = ''
let lineId = ''
let craId = ''
let courriels: Parameters<Mailer>[0][] = []
const mailer: Mailer = async (m) => {
  courriels.push(m)
}

beforeAll(async () => {
  userId = (await prisma.user.create({ data: { email: EMAIL, name: 'T', passwordHash: 'x' } })).id
  const c = await createClient(CLIENT)
  missionId = (await createMission({ clientId: c.id, label: 'ITSM', signataireNom: 'Jeanne Martin', signataireEmail: 'jeanne@client.test' })).id
  lineId = (await createLine({ missionId, userId, label: 'Jour', soldCentiemes: 3000, tjmCents: 80000 })).id
})

beforeEach(async () => {
  courriels = []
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
  await prisma.user.deleteMany({ where: { email: EMAIL } })
  await prisma.client.deleteMany({ where: { name: CLIENT } })
  await prisma.settings.deleteMany({})
  await prisma.$disconnect()
})

/** Envoie le CRA en signature intégrée et rend le lien du client et l'empreinte du contenu. */
async function envoyer(): Promise<{ lienId: string; empreinte: string }> {
  const r = await sendCraForSignature(userId, craId, { connector: createIntegreConnector(), origine: ORIGINE, mailer })
  expect(r.ok).toBe(true)
  const lien = await prisma.lienClient.findFirstOrThrow({ where: { craId }, orderBy: { createdAt: 'desc' } })
  const demande = await prisma.signatureRequest.findUniqueOrThrow({ where: { craId } })
  return { lienId: lien.id, empreinte: demande.empreinte }
}

async function statutCra(): Promise<string> {
  return (await prisma.cra.findUniqueOrThrow({ where: { id: craId } })).status
}

const SIGNATURE = [
  [[100, 800], [300, 200], [500, 800]],
  [[700, 500]],
]

describe('signature intégrée : approbation', () => {
  it('valide le CRA, archive un PDF scellé avec page de preuve, journalise son empreinte et l envoie au client', async () => {
    const { lienId, empreinte } = await envoyer()
    expect(await statutCra()).toBe('ENVOYE')
    const avant = await currentAuditSeq()

    const r = await approuverDepuisPage(
      lienId,
      { accepte: true, nom: '  Jeanne   Martin ', traits: SIGNATURE, empreinte },
      REQUETE,
      { mailer, maintenant: new Date('2026-10-02T08:15:30Z') },
    )
    expect(r).toEqual({ ok: true, effet: 'VALIDE' })
    expect(await statutCra()).toBe('VALIDE')

    const demande = await prisma.signatureRequest.findUniqueOrThrow({ where: { craId } })
    expect(demande.status).toBe('SIGNE')
    expect(demande.provider).toBe('takta')
    const preuve = lirePreuve(demande.preuve)!
    expect(preuve).toMatchObject({
      decision: 'APPROUVE',
      nom: 'Jeanne Martin',
      ip: '203.0.113.7',
      navigateur: 'Mozilla/5.0 (Test)',
      email: 'jeanne@client.test',
      empreinteContenu: empreinte,
      le: '2026-10-02T08:15:30.000Z',
      externalId: demande.externalId,
    })
    expect(preuve.traits).toEqual(SIGNATURE)

    const pdf = new Uint8Array(demande.signedPdf!)
    const textes = extraireTextes(pdf).join(' ')
    expect(textes).toContain('Certificat d’approbation électronique')
    expect(textes).toContain('Jeanne Martin')
    expect(textes).toContain('203.0.113.7')
    expect(textes).toContain(empreinte)
    // La date d'approbation, à l'heure de Paris, dans le pavé du CRA.
    expect(textes).toContain('02/10/2026')
    expect(textes).toContain('02/10/2026 10:15:30')

    const recue = (await readAuditSince({ since: avant })).find((e) => e.action === 'signature.recue')
    expect(recue?.payload).toMatchObject({ statut: 'SIGNE', outil: 'takta', empreintePdf: empreinteOctets(pdf) })

    const auClient = courriels.find((c) => c.to === 'jeanne@client.test' && (c.pieces?.length ?? 0) > 0)
    expect(auClient?.pieces?.[0]?.octets).toEqual(pdf)
  })

  it('sans dessin, le nom tient lieu de signature', async () => {
    const { lienId, empreinte } = await envoyer()
    const r = await approuverDepuisPage(lienId, { accepte: true, nom: 'J. Martin', traits: [], empreinte }, REQUETE, { mailer })
    expect(r.ok).toBe(true)
    const demande = await prisma.signatureRequest.findUniqueOrThrow({ where: { craId } })
    const textes = extraireTextes(new Uint8Array(demande.signedPdf!)).join(' ')
    expect(textes).toContain('Non. Le nom saisi tient lieu de signature.')
  })

  it('refuse sans la case, sans nom, avec des traits forgés, ou sur un autre document', async () => {
    const { lienId, empreinte } = await envoyer()
    const base = { accepte: true, nom: 'Jeanne', traits: [], empreinte }
    expect(await approuverDepuisPage(lienId, { ...base, accepte: false }, REQUETE, { mailer })).toEqual({ ok: false, raison: 'CASE' })
    expect(await approuverDepuisPage(lienId, { ...base, nom: '   ' }, REQUETE, { mailer })).toEqual({ ok: false, raison: 'NOM' })
    expect(await approuverDepuisPage(lienId, { ...base, traits: [[[2000, 1]]] }, REQUETE, { mailer })).toEqual({ ok: false, raison: 'TRAITS' })
    expect(await approuverDepuisPage(lienId, { ...base, traits: 'x' }, REQUETE, { mailer })).toEqual({ ok: false, raison: 'TRAITS' })
    expect(await approuverDepuisPage(lienId, { ...base, empreinte: 'f'.repeat(64) }, REQUETE, { mailer })).toEqual({ ok: false, raison: 'DOCUMENT' })
    expect(await statutCra()).toBe('ENVOYE')
    expect((await prisma.signatureRequest.findUniqueOrThrow({ where: { craId } })).preuve).toBe('')
  })

  it('deux approbations simultanées n en produisent qu une', async () => {
    const { lienId, empreinte } = await envoyer()
    const saisie = { accepte: true, nom: 'Jeanne', traits: [], empreinte }
    const [a, b] = await Promise.all([
      approuverDepuisPage(lienId, saisie, REQUETE, { mailer }),
      approuverDepuisPage(lienId, saisie, REQUETE, { mailer }),
    ])
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1)
    expect([a, b]).toContainEqual({ ok: false, raison: 'ETAT' })
    const recues = (await readAuditSince({ action: 'signature.recue' })).filter((e) => e.entityId === craId)
    expect(recues).toHaveLength(1)
  })

  it('un lien remplacé par un renvoi ne décide plus rien', async () => {
    const premier = await envoyer()
    await refuserDepuisPage(premier.lienId, { motif: 'Le 1er est faux', empreinte: premier.empreinte }, REQUETE, { mailer })
    expect(await statutCra()).toBe('REFUSE')
    const second = await envoyer()
    expect((await prisma.signatureRequest.findUniqueOrThrow({ where: { craId } })).preuve).toBe('')
    expect(await approuverDepuisPage(premier.lienId, { accepte: true, nom: 'X', traits: [], empreinte: premier.empreinte }, REQUETE, { mailer })).toEqual({ ok: false, raison: 'LIEN' })
    expect((await approuverDepuisPage(second.lienId, { accepte: true, nom: 'X', traits: [], empreinte: second.empreinte }, REQUETE, { mailer })).ok).toBe(true)
    // L'envoi refusé garde sa preuve dans l'historique.
    const clos = await prisma.signatureEnvoiClos.findFirstOrThrow({ where: { craId, numero: 1 } })
    expect(lirePreuve(clos.preuve)?.decision).toBe('REFUSE')
  })

  it('un envoi annulé ne s approuve plus', async () => {
    const { lienId, empreinte } = await envoyer()
    await annulerEnvoi(userId, craId, { connector: createIntegreConnector() })
    const r = await approuverDepuisPage(lienId, { accepte: true, nom: 'X', traits: [], empreinte }, REQUETE, { mailer })
    expect(r.ok).toBe(false)
  })

  it('un envoi d un autre outil n est pas décidé par ce bloc', async () => {
    await sendCraForSignature(userId, craId, { connector: createFakeSignatureConnector(), origine: ORIGINE, mailer })
    const lien = await prisma.lienClient.findFirstOrThrow({ where: { craId } })
    const demande = await prisma.signatureRequest.findUniqueOrThrow({ where: { craId } })
    const r = await approuverDepuisPage(lien.id, { accepte: true, nom: 'X', traits: [], empreinte: demande.empreinte }, REQUETE, { mailer })
    expect(r).toEqual({ ok: false, raison: 'LIEN' })
  })

  it('une preuve posée dont l application a échoué est reprise par le rafraîchissement', async () => {
    const { empreinte } = await envoyer()
    const demande = await prisma.signatureRequest.findUniqueOrThrow({ where: { craId } })
    // La preuve est en base, l'applicateur n'est pas passé (panne simulée).
    await prisma.signatureRequest.update({
      where: { craId },
      data: {
        preuve: JSON.stringify({
          version: 1, decision: 'APPROUVE', externalId: demande.externalId, numero: demande.numero,
          nom: 'Jeanne', traits: [], email: 'jeanne@client.test', le: '2026-10-02T08:00:00.000Z',
          ip: null, navigateur: '', empreinteContenu: empreinte, lienId: 'l',
        }),
      },
    })
    const r = await refreshSignatureStatus(userId, craId, { connector: createIntegreConnector(), mailer })
    expect(r).toMatchObject({ ok: true, statut: 'SIGNE', effet: 'VALIDE' })
    expect(await statutCra()).toBe('VALIDE')
    expect((await prisma.signatureRequest.findUniqueOrThrow({ where: { craId } })).signedPdf).not.toBeNull()
  })
})

describe('signature intégrée : refus', () => {
  it('exige un motif, le transmet, et rouvre le mois', async () => {
    const { lienId, empreinte } = await envoyer()
    expect(await refuserDepuisPage(lienId, { motif: '  ', empreinte }, REQUETE, { mailer })).toEqual({ ok: false, raison: 'MOTIF' })

    const r = await refuserDepuisPage(lienId, { motif: 'Il manque le 2 septembre', empreinte }, REQUETE, { mailer })
    expect(r).toEqual({ ok: true, effet: 'REFUSE' })
    expect(await statutCra()).toBe('REFUSE')
    const demande = await prisma.signatureRequest.findUniqueOrThrow({ where: { craId } })
    expect(demande.motifRefus).toBe('Il manque le 2 septembre')
    expect(demande.signedPdf).toBeNull()
    // Le motif ne va jamais dans la preuve.
    expect(demande.preuve).not.toContain('2 septembre')
    expect(courriels.some((c) => c.corps.includes('Il manque le 2 septembre'))).toBe(true)
  })
})

describe('signature intégrée : page du client', () => {
  it('montre le bloc d approbation, puis le masque une fois la décision enregistrée', async () => {
    const { lienId, empreinte } = await envoyer()
    const avant = await lireVueClient(lienId, { connector: createIntegreConnector() })
    expect(avant).toMatchObject({ statut: 'A_SIGNER', affichage: 'INTEGRE', signataireNom: 'Jeanne Martin', decisionEnregistree: false })

    await approuverDepuisPage(lienId, { accepte: true, nom: 'Jeanne', traits: [], empreinte }, REQUETE, { mailer })
    const apres = await lireVueClient(lienId, { connector: createIntegreConnector() })
    expect(apres).toMatchObject({ statut: 'SIGNE', pdfSigneDisponible: true })
  })
})

describe('signature intégrée : avant la transition', () => {
  it('un CRA validé à la main entre-temps garde son état, la preuve reste', async () => {
    const { lienId, empreinte } = await envoyer()
    await transitionCra(userId, craId, 'VALIDER')
    const r = await approuverDepuisPage(lienId, { accepte: true, nom: 'Jeanne', traits: [], empreinte }, REQUETE, { mailer })
    expect(r).toEqual({ ok: true, effet: 'AUCUN' })
    expect(await statutCra()).toBe('VALIDE')
  })
})
