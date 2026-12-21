import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { randomBytes } from 'node:crypto'
import { prisma } from '@/db/client'
import type { SignatureFetchLike } from '@/core/signature/connector'
import { readAuditSince, currentAuditSeq } from '@/services/audit'
import {
  PROVIDER_DOCUMENSO_WEBHOOK,
  enregistrerConnexion,
  enregistrerConnexionDocumenso,
  genererSecretWebhook,
  lireConfigurationDocumenso,
  lireSecretWebhook,
  origineCadreEnVigueur,
  origineDocumensoEnVigueur,
  retirerConnexionDocumenso,
  testerConfigurationSignature,
  vueReglagesSignature,
} from './reglages'
import { PROVIDER_DOCUMENSO } from './constants'

/** Aucune vraie clé, aucune vraie instance : ces chaînes n'ouvrent rien. */
const CLE_ECRAN = 'api_cle_ecran_0000000000'
const CLE_ENV = 'api_cle_env_00000000000'

const ENV = ['DOCUMENSO_URL', 'DOCUMENSO_API_KEY', 'SIGNATURE_WEBHOOK_SECRET', 'CREDENTIALS_KEY'] as const
const initial = Object.fromEntries(ENV.map((n) => [n, process.env[n]]))

let userId = ''

beforeAll(async () => {
  const u = await prisma.user.create({
    data: {
      email: 'reglages-signature@test.local',
      name: 'Admin Signature',
      passwordHash: 'x',
    },
  })
  userId = u.id
})

beforeEach(async () => {
  process.env.CREDENTIALS_KEY = randomBytes(32).toString('base64')
  delete process.env.DOCUMENSO_URL
  delete process.env.DOCUMENSO_API_KEY
  delete process.env.SIGNATURE_WEBHOOK_SECRET
  await prisma.providerCredential.deleteMany({})
})

afterAll(async () => {
  for (const n of ENV) {
    if (initial[n] === undefined) delete process.env[n]
    else process.env[n] = initial[n]
  }
  await prisma.providerCredential.deleteMany({})
  await prisma.user.deleteMany({
    where: { email: 'reglages-signature@test.local' },
  })
})

/** La configuration en vigueur, l'outil réduit à son identifiant. */
async function lire() {
  const c = await lireConfigurationDocumenso()
  return { ...c, prestataire: c.prestataire?.id ?? null }
}

describe('la configuration en vigueur : écran > environnement', () => {
  it('rien de posé : aucune configuration', async () => {
    expect(await lire()).toEqual({
      provenance: 'aucune',
      prestataire: null,
      baseUrl: '',
      apiKey: '',
    })
    expect(await origineDocumensoEnVigueur()).toBe('')
  })

  it('les variables d environnement restent un repli', async () => {
    process.env.DOCUMENSO_URL = 'https://env.documenso.test/'
    process.env.DOCUMENSO_API_KEY = CLE_ENV
    expect(await lire()).toEqual({
      provenance: 'env',
      prestataire: 'documenso',
      baseUrl: 'https://env.documenso.test/',
      apiKey: CLE_ENV,
    })
    expect(await origineDocumensoEnVigueur()).toBe('https://env.documenso.test')
  })

  it('une seule des deux variables ne configure rien', async () => {
    process.env.DOCUMENSO_URL = 'https://env.documenso.test'
    expect((await lireConfigurationDocumenso()).provenance).toBe('aucune')
  })

  it('le réglage de l écran l emporte sur l environnement', async () => {
    process.env.DOCUMENSO_URL = 'https://env.documenso.test'
    process.env.DOCUMENSO_API_KEY = CLE_ENV
    const r = await enregistrerConnexionDocumenso({
      userId,
      baseUrl: 'https://sign.exemple.test/',
      apiKey: CLE_ECRAN,
    })
    expect(r.ok).toBe(true)

    expect(await lire()).toEqual({
      provenance: 'ecran',
      prestataire: 'documenso',
      baseUrl: 'https://sign.exemple.test',
      apiKey: CLE_ECRAN,
    })
    expect(await origineDocumensoEnVigueur()).toBe('https://sign.exemple.test')
  })

  it('retirer le réglage de l écran rend la main à l environnement', async () => {
    process.env.DOCUMENSO_URL = 'https://env.documenso.test'
    process.env.DOCUMENSO_API_KEY = CLE_ENV
    await enregistrerConnexionDocumenso({
      userId,
      baseUrl: 'https://sign.exemple.test',
      apiKey: CLE_ECRAN,
    })
    await retirerConnexionDocumenso({ userId })

    expect((await lireConfigurationDocumenso()).provenance).toBe('env')
  })
})

describe('enregistrerConnexionDocumenso', () => {
  it('refuse une URL qui porte des identifiants', async () => {
    for (const baseUrl of ['https://admin:mdp@sign.exemple.test', 'https://jeton@sign.exemple.test']) {
      const r = await enregistrerConnexionDocumenso({
        userId,
        baseUrl,
        apiKey: CLE_ECRAN,
      })
      expect(r).toEqual({
        ok: false,
        erreurs: [
          "L'adresse ne doit pas contenir d'identifiants ; la clé d'API se saisit dans son propre champ.",
        ],
      })
    }
    expect(await prisma.providerCredential.count()).toBe(0)
  })

  it('chiffre la clé au repos', async () => {
    await enregistrerConnexionDocumenso({
      userId,
      baseUrl: 'https://sign.exemple.test',
      apiKey: CLE_ECRAN,
    })
    const row = await prisma.providerCredential.findFirstOrThrow({
      where: { provider: PROVIDER_DOCUMENSO },
    })
    expect(row.accessTokenEnc).not.toContain(CLE_ECRAN)
    expect(row.baseUrl).toBe('https://sign.exemple.test')
  })

  it('une clé laissée vide conserve la clé enregistrée', async () => {
    await enregistrerConnexionDocumenso({
      userId,
      baseUrl: 'https://sign.exemple.test',
      apiKey: CLE_ECRAN,
    })
    const r = await enregistrerConnexionDocumenso({
      userId,
      baseUrl: 'https://autre.exemple.test',
      apiKey: '',
    })
    expect(r.ok).toBe(true)
    expect(await lire()).toEqual({
      provenance: 'ecran',
      prestataire: 'documenso',
      baseUrl: 'https://autre.exemple.test',
      apiKey: CLE_ECRAN,
    })
  })

  it('refuse une clé vide quand aucune n est enregistrée', async () => {
    const r = await enregistrerConnexionDocumenso({
      userId,
      baseUrl: 'https://sign.exemple.test',
      apiKey: '',
    })
    expect(r).toEqual({ ok: false, erreurs: ["La clé d'API est requise."] })
    expect(await prisma.providerCredential.count()).toBe(0)
  })

  it('refuse une adresse illisible ou hors http(s)', async () => {
    for (const baseUrl of ['', 'pas une url', 'ftp://sign.exemple.test']) {
      const r = await enregistrerConnexionDocumenso({
        userId,
        baseUrl,
        apiKey: CLE_ECRAN,
      })
      expect(r.ok).toBe(false)
    }
    expect(await prisma.providerCredential.count()).toBe(0)
  })

  it('consigne le changement, sans la clé', async () => {
    const avant = await currentAuditSeq()
    await enregistrerConnexionDocumenso({
      userId,
      baseUrl: 'https://sign.exemple.test',
      apiKey: CLE_ECRAN,
    })
    await retirerConnexionDocumenso({ userId })

    const journal = await readAuditSince({ since: avant })
    expect(journal.map((e) => e.action)).toEqual(['reglage.modifie', 'reglage.modifie'])
    expect(journal[0]).toMatchObject({
      actorId: userId,
      entityType: 'Settings',
      entityId: 'signature',
    })
    expect(journal[0]!.payload).toMatchObject({
      prestataire: 'documenso',
      signatureUrl: 'https://sign.exemple.test',
    })
    expect(journal[1]!.payload).toMatchObject({ signatureUrl: '' })
    expect(JSON.stringify(journal)).not.toContain(CLE_ECRAN)
  })
})

describe('le secret du webhook', () => {
  it('généré par l outil : 32 octets en hexadécimal, rendu une fois, chiffré au repos', async () => {
    const secret = await genererSecretWebhook({ userId })
    expect(secret).toMatch(/^[0-9a-f]{64}$/)

    const row = await prisma.providerCredential.findFirstOrThrow({
      where: { provider: PROVIDER_DOCUMENSO_WEBHOOK },
    })
    expect(row.accessTokenEnc).not.toContain(secret)
    expect(await lireSecretWebhook()).toBe(secret)
  })

  it('régénérer remplace l ancien secret', async () => {
    const premier = await genererSecretWebhook({ userId })
    const second = await genererSecretWebhook({ userId })
    expect(second).not.toBe(premier)
    expect(await lireSecretWebhook()).toBe(second)
  })

  it('le secret de l écran l emporte sur SIGNATURE_WEBHOOK_SECRET, qui reste un repli', async () => {
    process.env.SIGNATURE_WEBHOOK_SECRET = 'secret-env-de-repli'
    expect(await lireSecretWebhook()).toBe('secret-env-de-repli')

    const secret = await genererSecretWebhook({ userId })
    expect(await lireSecretWebhook()).toBe(secret)
  })

  it('aucun secret nulle part : chaîne vide, le webhook refuse tout', async () => {
    expect(await lireSecretWebhook()).toBe('')
  })

  it('consigne la génération, sans le secret', async () => {
    const avant = await currentAuditSeq()
    const secret = await genererSecretWebhook({ userId })
    const journal = await readAuditSince({ since: avant })
    expect(journal).toHaveLength(1)
    expect(journal[0]).toMatchObject({
      action: 'reglage.modifie',
      entityId: 'signature',
    })
    expect(JSON.stringify(journal)).not.toContain(secret)
  })
})

describe('vueReglagesSignature', () => {
  it('dit d où vient la configuration, sans aucun secret', async () => {
    expect(await vueReglagesSignature()).toEqual({
      connexion: {
        provenance: 'aucune',
        prestataire: null,
        baseUrl: '',
        enregistreLe: null,
        ligne: false,
        illisible: false,
      },
      webhook: { provenance: 'aucune', genereLe: null, illisible: false },
    })

    process.env.DOCUMENSO_URL = 'https://env.documenso.test'
    process.env.DOCUMENSO_API_KEY = CLE_ENV
    process.env.SIGNATURE_WEBHOOK_SECRET = 'secret-env-de-repli'
    const env = await vueReglagesSignature()
    expect(env.connexion).toMatchObject({
      provenance: 'env',
      baseUrl: 'https://env.documenso.test',
    })
    expect(env.webhook.provenance).toBe('env')

    await enregistrerConnexionDocumenso({
      userId,
      baseUrl: 'https://sign.exemple.test',
      apiKey: CLE_ECRAN,
    })
    const secret = await genererSecretWebhook({ userId })
    const ecran = await vueReglagesSignature()
    expect(ecran.connexion.provenance).toBe('ecran')
    expect(ecran.connexion.enregistreLe).toBeInstanceOf(Date)
    expect(ecran.webhook.provenance).toBe('ecran')
    expect(ecran.webhook.genereLe).toBeInstanceOf(Date)

    const texte = JSON.stringify(ecran)
    for (const s of [CLE_ECRAN, CLE_ENV, secret, 'secret-env-de-repli']) expect(texte).not.toContain(s)
  })
})

describe('réglages devenus illisibles (CREDENTIALS_KEY changée)', () => {
  it('la vue le dit, garde la ligne, et l environnement reprend la main', async () => {
    await enregistrerConnexionDocumenso({
      userId,
      baseUrl: 'https://sign.exemple.test',
      apiKey: CLE_ECRAN,
    })
    await genererSecretWebhook({ userId })
    process.env.CREDENTIALS_KEY = randomBytes(32).toString('base64')

    const vue = await vueReglagesSignature()
    expect(vue.connexion).toMatchObject({
      provenance: 'aucune',
      ligne: true,
      illisible: true,
    })
    expect(vue.webhook).toMatchObject({
      provenance: 'aucune',
      illisible: true,
    })
  })

  it('une ligne lisible n est pas illisible', async () => {
    await enregistrerConnexionDocumenso({
      userId,
      baseUrl: 'https://sign.exemple.test',
      apiKey: CLE_ECRAN,
    })
    const vue = await vueReglagesSignature()
    expect(vue.connexion).toMatchObject({ ligne: true, illisible: false })
    expect(vue.webhook.illisible).toBe(false)
  })
})

describe('testerConfigurationSignature', () => {
  const repond: SignatureFetchLike = async () =>
    new Response('{"data":[]}', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })

  it('sans configuration, ne touche pas au réseau et le dit', async () => {
    let appels = 0
    const r = await testerConfigurationSignature({
      fetchFn: async (...a) => {
        appels += 1
        return repond(...a)
      },
      smtpConfigure: async () => true,
    })
    expect(appels).toBe(0)
    expect(r.ok).toBe(false)
    expect(r.verifications[0]!.texte).toMatch(/Aucune configuration/)
  })

  it('teste la configuration en vigueur, et lit SMTP', async () => {
    await enregistrerConnexionDocumenso({
      userId,
      baseUrl: 'https://sign.exemple.test',
      apiKey: CLE_ECRAN,
    })
    const urls: string[] = []
    const r = await testerConfigurationSignature({
      fetchFn: async (url, init) => {
        urls.push(url)
        expect(init.headers.Authorization).toBe(CLE_ECRAN)
        return repond(url, init)
      },
      smtpConfigure: async () => false,
    })
    expect(urls).toEqual(['https://sign.exemple.test/api/v2/document?page=1&perPage=1'])
    expect(r.ok).toBe(false)
    expect(r.verifications.find((v) => v.cle === 'smtp')?.etat).toBe('echec')
    expect(r.verifications.find((v) => v.cle === 'cle')?.etat).toBe('ok')
  })
})

describe('enregistrerConnexion', () => {
  it('refuse un outil hors catalogue, sans rien enregistrer', async () => {
    const r = await enregistrerConnexion({ userId, prestataire: 'inconnu', baseUrl: 'https://x.test', apiKey: 'k' })
    expect(r).toEqual({ ok: false, erreurs: ["Cet outil de signature n'est pas pris en charge."] })
    expect((await lire()).provenance).toBe('aucune')
  })
})

describe('changer d outil', () => {
  it('enregistrer DocuSeal retire Documenso : un seul outil par instance', async () => {
    await enregistrerConnexionDocumenso({ userId, baseUrl: 'https://sign.exemple.test', apiKey: CLE_ECRAN })
    const r = await enregistrerConnexion({ userId, prestataire: 'docuseal', baseUrl: 'https://docuseal.exemple.test/api', apiKey: 'cle-docuseal' })
    expect(r.ok).toBe(true)
    expect(await lire()).toEqual({ provenance: 'ecran', prestataire: 'docuseal', baseUrl: 'https://docuseal.exemple.test/api', apiKey: 'cle-docuseal' })
    // DocuSeal se signe dans un nouvel onglet : aucun cadre n'est permis.
    expect(await origineCadreEnVigueur()).toBe('')
    expect((await vueReglagesSignature()).connexion.prestataire).toBe('docuseal')
  })

  it('la clé d un autre outil ne se conserve pas', async () => {
    await enregistrerConnexionDocumenso({ userId, baseUrl: 'https://sign.exemple.test', apiKey: CLE_ECRAN })
    const r = await enregistrerConnexion({ userId, prestataire: 'docuseal', baseUrl: 'https://docuseal.exemple.test/api', apiKey: '' })
    expect(r).toEqual({ ok: false, erreurs: ["La clé d'API est requise."] })
  })
})

describe('changer d outil avec des envois en attente', () => {
  it('refuse tant qu un envoi attend chez l outil actuel ; accepte une fois clos', async () => {
    await enregistrerConnexionDocumenso({ userId, baseUrl: 'https://sign.exemple.test', apiKey: CLE_ECRAN })
    const client = await prisma.client.create({ data: { name: 'REGLAGES changement' } })
    const mission = await prisma.mission.create({ data: { clientId: client.id, label: 'M' } })
    const cra = await prisma.cra.create({ data: { missionId: mission.id, userId, month: new Date('2026-10-01T00:00:00Z'), status: 'ENVOYE' } })
    await prisma.signatureRequest.create({ data: { craId: cra.id, provider: 'documenso', status: 'EN_ATTENTE' } })
    try {
      const r = await enregistrerConnexion({ userId, prestataire: 'docuseal', baseUrl: 'https://docuseal.exemple.test/api', apiKey: 'k' })
      expect(r.ok).toBe(false)
      expect(!r.ok && r.erreurs[0]).toContain('1 envoi est en attente')
      expect((await lire()).prestataire).toBe('documenso')

      // Le même outil se règle toujours : corriger une URL ne doit pas être bloqué.
      expect((await enregistrerConnexionDocumenso({ userId, baseUrl: 'https://sign2.exemple.test', apiKey: '' })).ok).toBe(true)

      await prisma.signatureRequest.update({ where: { craId: cra.id }, data: { status: 'SIGNE' } })
      expect((await enregistrerConnexion({ userId, prestataire: 'docuseal', baseUrl: 'https://docuseal.exemple.test/api', apiKey: 'k' })).ok).toBe(true)
    } finally {
      await prisma.client.delete({ where: { id: client.id } })
    }
  })
})

describe('signature intégrée', () => {
  it('se choisit sans adresse ni clé, retire l outil précédent, et n autorise aucun cadre', async () => {
    await enregistrerConnexionDocumenso({ userId, baseUrl: 'https://sign.exemple.test', apiKey: CLE_ECRAN })
    const avant = await currentAuditSeq()
    const r = await enregistrerConnexion({ userId, prestataire: 'takta', baseUrl: '', apiKey: '' })
    expect(r).toEqual({ ok: true })
    expect(await lire()).toEqual({ provenance: 'ecran', prestataire: 'takta', baseUrl: '', apiKey: '' })
    expect(await origineCadreEnVigueur()).toBe('')
    expect(await prisma.providerCredential.count({ where: { provider: PROVIDER_DOCUMENSO } })).toBe(0)
    const vue = await vueReglagesSignature()
    expect(vue.connexion).toMatchObject({ provenance: 'ecran', prestataire: 'takta', ligne: true, illisible: false })
    const journal = await readAuditSince({ since: avant })
    expect(journal.find((e) => e.action === 'reglage.modifie')?.payload).toMatchObject({ prestataire: 'takta' })
  })

  it('le bouton Tester ne vérifie que SMTP', async () => {
    await enregistrerConnexion({ userId, prestataire: 'takta', baseUrl: '', apiKey: '' })
    const fetchFn: SignatureFetchLike = async () => {
      throw new Error('aucun appel réseau attendu')
    }
    const r = await testerConfigurationSignature({ fetchFn, smtpConfigure: async () => true })
    expect(r.ok).toBe(true)
    expect(r.verifications.map((v) => v.cle)).toEqual(['configuration', 'smtp'])
  })

  it('déconnecter rend Takta au mode manuel', async () => {
    await enregistrerConnexion({ userId, prestataire: 'takta', baseUrl: '', apiKey: '' })
    await retirerConnexionDocumenso({ userId })
    expect((await lire()).prestataire).toBeNull()
  })

  it('refusée tant qu un envoi attend chez un prestataire', async () => {
    await enregistrerConnexionDocumenso({ userId, baseUrl: 'https://sign.exemple.test', apiKey: CLE_ECRAN })
    const client = await prisma.client.create({ data: { name: 'REGLAGES intégrée' } })
    const mission = await prisma.mission.create({ data: { clientId: client.id, label: 'M' } })
    const cra = await prisma.cra.create({ data: { missionId: mission.id, userId, month: new Date('2026-10-01T00:00:00Z'), status: 'ENVOYE' } })
    await prisma.signatureRequest.create({ data: { craId: cra.id, provider: 'documenso', status: 'EN_ATTENTE' } })
    try {
      const r = await enregistrerConnexion({ userId, prestataire: 'takta', baseUrl: '', apiKey: '' })
      expect(r.ok).toBe(false)
      expect((await lire()).prestataire).toBe('documenso')
    } finally {
      await prisma.client.delete({ where: { id: client.id } })
    }
  })
})
