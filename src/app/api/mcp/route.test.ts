import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest'
import { prisma } from '@/db/client'
import { createClient } from '@/services/clients'
import { createMission, createLine } from '@/services/missions'
import { POST, GET } from './route'

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))

const JETON = 'jeton-de-test-mcp-0123456789abcdef0123456789'
const ORIGINAUX = {
  token: process.env.CRA_MCP_TOKEN,
  utilisateur: process.env.CRA_MCP_UTILISATEUR,
}

let userId = ''
let lineId = ''

/** Un jour ouvré passé, et un mois qui n'est pas celui d'aujourd'hui. */
const JOUR_PASSE = '2026-03-10'
const MOIS_PASSE = '2026-03'

beforeAll(async () => {
  process.env.CRA_MCP_TOKEN = JETON
  process.env.CRA_MCP_UTILISATEUR = 'mcp@test.local'
  const u = await prisma.user.create({ data: { email: 'mcp@test.local', name: 'M', passwordHash: 'x' } })
  userId = u.id
  await prisma.user.create({ data: { email: 'mcp2@test.local', name: 'M2', passwordHash: 'x' } })
})

beforeEach(async () => {
  await prisma.client.deleteMany({ where: { name: { startsWith: 'MCP' } } })
  const client = await createClient('MCP Client')
  const mission = await createMission({ clientId: client.id, label: 'MCP Mission' })
  const ligne = await createLine({
    missionId: mission.id,
    label: 'Conseil',
    userId,
    soldCentiemes: 1000,
    tjmCents: 0,
  })
  lineId = ligne.id
})

afterAll(async () => {
  await prisma.syncOutbox.deleteMany({})
  await prisma.client.deleteMany({ where: { name: { startsWith: 'MCP' } } })
  await prisma.user.deleteMany({ where: { email: { in: ['mcp@test.local', 'mcp2@test.local'] } } })
  for (const [nom, valeur] of [
    ['CRA_MCP_TOKEN', ORIGINAUX.token],
    ['CRA_MCP_UTILISATEUR', ORIGINAUX.utilisateur],
  ] as const) {
    if (valeur === undefined) delete process.env[nom]
    else process.env[nom] = valeur
  }
  await prisma.$disconnect()
})

let prochainId = 1

function poster(corps: unknown, jeton: string | null = JETON): Promise<Response> {
  return POST(
    new Request('https://exemple.test/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(jeton === null ? {} : { authorization: `Bearer ${jeton}` }),
      },
      body: JSON.stringify(corps),
    }),
  )
}

async function rpc(method: string, params?: unknown) {
  const r = await poster({ jsonrpc: '2.0', id: prochainId++, method, ...(params !== undefined && { params }) })
  expect(r.status).toBe(200)
  return (await r.json()) as { result?: any; error?: { code: number; message: string } }
}

async function outil(name: string, args: Record<string, unknown> = {}) {
  const r = await rpc('tools/call', { name, arguments: args })
  const contenu = r.result.content[0].text as string
  return {
    isError: r.result.isError === true,
    texte: contenu,
    donnees: r.result.isError === true ? null : JSON.parse(contenu),
  }
}

describe('accès au serveur MCP', () => {
  it('refuse sans jeton, ou avec un mauvais', async () => {
    expect((await poster({ jsonrpc: '2.0', id: 1, method: 'ping' }, null)).status).toBe(401)
    expect((await poster({ jsonrpc: '2.0', id: 1, method: 'ping' }, 'faux')).status).toBe(401)
  })

  it('reste fermé tant que CRA_MCP_TOKEN est vide, et désigne la porte OAuth', async () => {
    process.env.CRA_MCP_TOKEN = ''
    try {
      const r = await poster({ jsonrpc: '2.0', id: 1, method: 'ping' }, '')
      expect(r.status).toBe(401)
      expect(r.headers.get('www-authenticate')).toContain(
        'resource_metadata="https://exemple.test/.well-known/oauth-protected-resource/api/mcp"',
      )
    } finally {
      process.env.CRA_MCP_TOKEN = JETON
    }
  })

  it('tient un jeton fixe trop court pour absent', async () => {
    process.env.CRA_MCP_TOKEN = 'court'
    try {
      expect((await poster({ jsonrpc: '2.0', id: 1, method: 'ping' }, 'court')).status).toBe(401)
    } finally {
      process.env.CRA_MCP_TOKEN = JETON
    }
  })

  it('ne devine pas le compte quand plusieurs sont actifs', async () => {
    process.env.CRA_MCP_UTILISATEUR = ''
    try {
      expect((await poster({ jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(503)
    } finally {
      process.env.CRA_MCP_UTILISATEUR = 'mcp@test.local'
    }
  })

  it('refuse un compte désactivé', async () => {
    await prisma.user.update({ where: { id: userId }, data: { disabled: true } })
    try {
      expect((await poster({ jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(503)
    } finally {
      await prisma.user.update({ where: { id: userId }, data: { disabled: false } })
    }
  })

  it("n'ouvre aucun flux en GET", () => {
    expect(GET().status).toBe(405)
  })
})

describe('protocole', () => {
  it('négocie la version demandée et annonce les outils', async () => {
    const r = await rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '0' },
    })
    expect(r.result.protocolVersion).toBe('2025-06-18')
    expect(r.result.capabilities.tools).toBeDefined()
    expect(r.result.serverInfo.name).toBe('takta')
  })

  it('répond 202 à une notification', async () => {
    const r = await poster({ jsonrpc: '2.0', method: 'notifications/initialized' })
    expect(r.status).toBe(202)
  })

  it('liste les outils avec un schéma d’entrée objet', async () => {
    const r = await rpc('tools/list')
    const noms = r.result.tools.map((t: { name: string }) => t.name)
    expect(noms).toEqual(
      expect.arrayContaining(['lister_prestations', 'saisir_temps', 'generer_cra', 'lister_cra']),
    )
    for (const t of r.result.tools) {
      expect(t.inputSchema.type).toBe('object')
      expect(t.inputSchema.$schema).toBeUndefined()
    }
  })

  it('n’expose aucun geste qui engage auprès du client', async () => {
    const r = await rpc('tools/list')
    const noms: string[] = r.result.tools.map((t: { name: string }) => t.name)
    expect(noms.some((n) => /envoy|valid|factur|transition/.test(n))).toBe(false)
  })

  it('rend une erreur JSON-RPC pour une méthode ou un outil inconnus', async () => {
    expect((await rpc('n_existe/pas')).error?.code).toBe(-32601)
    expect((await rpc('tools/call', { name: 'nope', arguments: {} })).error?.code).toBe(-32602)
  })

  it('rend une erreur d’outil, lisible, pour des arguments invalides', async () => {
    const r = await outil('saisir_temps', { lineId, date: '10/03/2026', quantite: '1' })
    expect(r.isError).toBe(true)
    expect(r.texte).toContain('date')
  })
})

describe('outils', () => {
  it('liste mes prestations avec leur engagement', async () => {
    const r = await outil('lister_prestations')
    const p = r.donnees.prestations.find((x: { lineId: string }) => x.lineId === lineId)
    expect(p).toMatchObject({ prestation: 'Conseil', mission: 'MCP Mission', client: 'MCP Client' })
    expect(p.engagement.joursVendus).toBe(10)
    expect(r.donnees.creneaux.length).toBeGreaterThan(0)
  })

  it('saisit un jour passé en réalisé, le relit, puis le supprime', async () => {
    const pose = await outil('saisir_temps', { lineId, date: JOUR_PASSE, quantite: '1' })
    expect(pose.isError).toBe(false)
    expect(pose.donnees).toMatchObject({ nature: 'REALISE', jours: 1 })

    const lu = await outil('lire_saisies', { du: `${MOIS_PASSE}-01`, au: `${MOIS_PASSE}-31` })
    expect(lu.donnees.saisies).toHaveLength(1)
    expect(lu.donnees.saisies[0]).toMatchObject({ date: JOUR_PASSE, prestation: 'Conseil', jours: 1 })

    expect((await outil('saisir_temps', { lineId, date: JOUR_PASSE, quantite: '0' })).isError).toBe(false)
    const relu = await outil('lire_saisies', { du: `${MOIS_PASSE}-01`, au: `${MOIS_PASSE}-31` })
    expect(relu.donnees.saisies).toHaveLength(0)
  })

  it('saisit un jour à venir en prévisionnel, quoi qu’on demande', async () => {
    const demain = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
    const r = await outil('saisir_temps', { lineId, date: demain, quantite: '0,5' })
    expect(r.donnees).toMatchObject({ nature: 'PREVISIONNEL', jours: 0.5 })
  })

  it('refuse une prestation qui n’est pas la mienne', async () => {
    const r = await outil('saisir_temps', { lineId: 'inconnue', date: JOUR_PASSE, quantite: '1' })
    expect(r.isError).toBe(true)
  })

  it('génère le CRA du mois, puis refuse de saisir dans un mois envoyé', async () => {
    await outil('saisir_temps', { lineId, date: JOUR_PASSE, quantite: '1' })

    const avant = await outil('cra_a_generer', { mois: MOIS_PASSE })
    expect(avant.donnees.cra).toEqual([
      expect.objectContaining({ mission: 'MCP Mission', statut: 'ABSENT' }),
    ])

    const g = await outil('generer_cra', { lineId, mois: MOIS_PASSE, previsionnel: 'SUPPRIMER' })
    expect(g.isError).toBe(false)
    expect(g.donnees).toMatchObject({ mois: MOIS_PASSE, statut: 'BROUILLON', joursRealises: 1 })

    const liste = await outil('lister_cra', { mois: MOIS_PASSE })
    expect(liste.donnees.cra.map((c: { craId: string }) => c.craId)).toContain(g.donnees.craId)
    expect((await outil('lire_cra', { craId: g.donnees.craId })).donnees.joursRealises).toBe(1)

    await prisma.cra.update({ where: { id: g.donnees.craId }, data: { status: 'ENVOYE' } })
    const ferme = await outil('saisir_temps', { lineId, date: '2026-03-11', quantite: '1' })
    expect(ferme.isError).toBe(true)
    expect(ferme.texte).toContain('fermé')
  })

  it('exige un choix explicite sur le prévisionnel', async () => {
    const r = await outil('generer_cra', { lineId, mois: MOIS_PASSE })
    expect(r.isError).toBe(true)
  })

  it('ne lit pas le CRA d’un autre', async () => {
    expect((await outil('lire_cra', { craId: 'pas-a-moi' })).isError).toBe(true)
  })
})
