// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { buildMonthDays } from '@/core/month/build'
import { DEFAULT_SLOTS } from '@/services/settings'
import type { LineForGrid } from '@/services/missions'
import type { MonthEntry } from '@/services/time-entries'

const {
  saveCell,
  appliquerCase,
  remplirMois,
  viderMois,
  compterPrevisionnelDeLaLigne,
  genererCraAction,
  verifierAgenda,
} = vi.hoisted(() => ({
  saveCell: vi.fn(),
  appliquerCase: vi.fn(),
  remplirMois: vi.fn(),
  viderMois: vi.fn(),
  compterPrevisionnelDeLaLigne: vi.fn(),
  genererCraAction: vi.fn(),
  verifierAgenda: vi.fn(),
}))
vi.mock('./actions', () => ({
  saveCell,
  appliquerCase,
  remplirMois,
  viderMois,
  compterPrevisionnelDeLaLigne,
  genererCraAction,
  verifierAgenda,
}))

// `vi.mock` est hissé au-dessus des imports : les server actions ne sont
// jamais chargées, seul le composant l'est.
import { SaisieClient, doitEffacerOccupations } from './SaisieClient'

const lines: LineForGrid[] = [
  {
    id: 'l1',
    label: 'Consultant ITSM',
    missionLabel: 'ITSM',
    clientName: 'ACME',
    displayUnit: 'JOUR',
    minutesParJour: 480,
    soldCentiemes: 3000,
    allowedSlotIds: [],
    lieuDefaut: 'DISTANCE',
    modeCra: 'MISSION',
  },
  {
    id: 'l2',
    label: 'Consultant ITSM Nuit',
    missionLabel: 'ITSM',
    clientName: 'ACME',
    displayUnit: 'JOUR',
    minutesParJour: 480,
    soldCentiemes: 1000,
    allowedSlotIds: [],
    lieuDefaut: 'DISTANCE',
    modeCra: 'MISSION',
  },
]

/**
 * Deux missions au libellé distinct, pour prouver que le panneau de
 * génération fige la prestation à l'ouverture : `lines` ci-dessus porte deux
 * lignes de la même mission ACME · ITSM, ce qui masquerait un mélange entre
 * elles.
 */
const lignesDistinctes: LineForGrid[] = [
  {
    id: 'lA',
    label: 'Consultant A',
    missionLabel: 'Mission A',
    clientName: 'ACME',
    displayUnit: 'JOUR',
    minutesParJour: 480,
    soldCentiemes: 3000,
    allowedSlotIds: [],
    lieuDefaut: 'DISTANCE',
    modeCra: 'MISSION',
  },
  {
    id: 'lB',
    label: 'Consultant B',
    missionLabel: 'Mission B',
    clientName: 'BETA',
    displayUnit: 'JOUR',
    minutesParJour: 480,
    soldCentiemes: 3000,
    allowedSlotIds: [],
    lieuDefaut: 'DISTANCE',
    modeCra: 'MISSION',
  },
]

/** Les trois mois par défaut des tests : mars, avril, mai 2026. */
const MOIS_PAR_DEFAUT = ['2026-03', '2026-04', '2026-05']

function renderClient(
  overrides: Partial<React.ComponentProps<typeof SaisieClient>> = {},
): void {
  render(
    <SaisieClient
      month="2026-03"
      days={buildMonthDays('2026-03', [1, 2, 3, 4, 5], [])}
      mois={MOIS_PAR_DEFAUT}
      joursParMois={MOIS_PAR_DEFAUT.map((m) => buildMonthDays(m, [1, 2, 3, 4, 5], []))}
      lines={lines}
      entries={[]}
      engagementTotals={{ l1: [], l2: [] }}
      capacityCentiemes={100}
      capacityMode="AVERTISSEMENT"
      slots={DEFAULT_SLOTS}
      journeeDebutMinute={540}
      journeeFinMinute={1080}
      {...overrides}
    />,
  )
}

/** Deux journées pleines le 12 : de quoi dépasser une capacité d'une journée. */
const deuxJournees: MonthEntry[] = [
  { id: 'e1', lineId: 'l1', date: '2026-03-12', minutes: 480, kind: 'REALISE', slotId: '', startMinute: 540, endMinute: 1020, minutesParJour: 480, lieu: 'DISTANCE' },
  { id: 'e2', lineId: 'l2', date: '2026-03-12', minutes: 480, kind: 'REALISE', slotId: '', startMinute: 540, endMinute: 1020, minutesParJour: 480, lieu: 'DISTANCE' },
]

/** Les trois boutons de vue ont fusionné en un seul champ liste de choix. */
function choisirVueDansLeSelect(valeur: string): void {
  fireEvent.change(screen.getByLabelText('Vue'), { target: { value: valeur } })
}

/** La vue tableau n'est plus la vue par défaut : ces tests l'ouvrent d'abord. */
function ouvrirTableau(): void {
  choisirVueDansLeSelect('TABLEAU')
}

/** Idem pour la vue 3 mois. */
function ouvrirTroisMois(): void {
  choisirVueDansLeSelect('TROIS_MOIS')
}

/**
 * Un écran de largeur donnée, vu par `matchMedia` — même mécanique que
 * `NavRail.test.tsx` : la requête est interprétée, pas ignorée, pour que le
 * seuil testé reste celui que le composant écrit.
 */
function ecranDe(largeur: number): void {
  vi.spyOn(window, 'matchMedia').mockImplementation((requete: string) => {
    const trouve = /min-width:\s*([\d.]+)(rem|px)/.exec(requete)
    if (trouve === null) throw new Error(`requête média inattendue : ${requete}`)
    const seuil = trouve[2] === 'rem' ? Number(trouve[1]) * 16 : Number(trouve[1])
    return {
      matches: largeur >= seuil,
      media: requete,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    } as MediaQueryList
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

/**
 * La règle de portée du résultat d'agenda (tâche 11), extraite en fonction
 * pure : testable seule, sans passer par `choisirVue` ni par un bouton « 3
 * mois » qui n'existe pas encore (il arrive à la tâche 14).
 */
describe('doitEffacerOccupations', () => {
  it('efface en passant à trois mois depuis une plage d un seul mois', () => {
    expect(doitEffacerOccupations('TROIS_MOIS', '1MOIS')).toBe(true)
  })

  it('efface en passant à trois mois sans vérification préalable', () => {
    expect(doitEffacerOccupations('TROIS_MOIS', null)).toBe(true)
  })

  it('conserve en passant à trois mois quand la plage vérifiée est déjà de trois mois', () => {
    expect(doitEffacerOccupations('TROIS_MOIS', '3MOIS')).toBe(false)
  })

  it('conserve en quittant trois mois vers le calendrier', () => {
    expect(doitEffacerOccupations('CALENDRIER', '3MOIS')).toBe(false)
  })

  it('conserve en quittant trois mois vers le tableau', () => {
    expect(doitEffacerOccupations('TABLEAU', '3MOIS')).toBe(false)
  })

  // Le tableau 3 mois montre la même plage que la vue 3 mois : un verdict
  // d'agenda tiré d'un seul mois y laisserait deux mois sans marqueur.
  it('efface en passant au tableau 3 mois depuis une plage d un seul mois', () => {
    expect(doitEffacerOccupations('TABLEAU_TROIS_MOIS', '1MOIS')).toBe(true)
    expect(doitEffacerOccupations('TABLEAU_TROIS_MOIS', null)).toBe(true)
  })

  it('conserve en passant au tableau 3 mois depuis une plage de trois mois', () => {
    expect(doitEffacerOccupations('TABLEAU_TROIS_MOIS', '3MOIS')).toBe(false)
  })

  it('conserve entre calendrier et tableau, quelle que soit la plage vérifiée', () => {
    expect(doitEffacerOccupations('TABLEAU', '1MOIS')).toBe(false)
    expect(doitEffacerOccupations('CALENDRIER', null)).toBe(false)
  })
})

function saisir(valeur: string): HTMLInputElement {
  const input = screen.getByLabelText('Consultant ITSM 2026-03-12') as HTMLInputElement
  fireEvent.change(input, { target: { value: valeur } })
  fireEvent.blur(input)
  return input
}

describe('SaisieClient', () => {
  beforeEach(() => {
    saveCell.mockReset()
    appliquerCase.mockReset()
    remplirMois.mockReset()
    viderMois.mockReset()
    window.localStorage.clear()
  })
  afterEach(cleanup)

  // I1 — en mode AVERTISSEMENT, le dépassement est signalé sans être bloqué.
  it('affiche le dépassement signalé sans effacer la saisie', async () => {
    saveCell.mockResolvedValue({
      ok: true,
      minutes: 240,
      warning: { totalCentiemes: 150, capacityCentiemes: 100 },
    })
    renderClient()
    ouvrirTableau()
    const input = saisir('0,5')

    // Le message parle de jours, l'unité dans laquelle le contrôle raisonne
    // désormais — et celle qu'emploient déjà l'engagement et la charge.
    const message = await screen.findByText(/Capacité dépassée/)
    expect(message.textContent).toContain('1,5 j saisis pour une capacité de 1 j')
    expect(message.textContent).toContain('conservée')
    expect(input.value).toBe('0,5')
  })

  it("n'affiche aucun message quand la saisie passe sans avertissement", async () => {
    saveCell.mockResolvedValue({ ok: true, minutes: 240 })
    renderClient()
    ouvrirTableau()
    saisir('0,5')

    await waitFor(() => expect(saveCell).toHaveBeenCalled())
    expect(screen.queryByText(/Capacité dépassée/)).toBeNull()
  })

  it('affiche le refus de capacité et vide la cellule refusée', async () => {
    saveCell.mockResolvedValue({
      ok: false,
      reason: 'CAPACITE',
      totalCentiemes: 114,
      capacityCentiemes: 100,
    })
    renderClient()
    ouvrirTableau()
    const input = saisir('0,5')

    const message = await screen.findByText(/Capacité dépassée/)
    expect(message.textContent).toContain('1,14 j saisis pour une capacité de 1 j')
    expect(message.textContent).toContain('refusée')
    await waitFor(() => expect(input.value).toBe(''))
  })

  it('affiche le verrouillage du mois et vide la cellule refusée', async () => {
    saveCell.mockResolvedValue({ ok: false, reason: 'VERROUILLE' })
    renderClient()
    ouvrirTableau()
    const input = saisir('0,5')

    await waitFor(() => expect(screen.getByText(/CRA de ce mois est validé/)).toBeDefined())
    await waitFor(() => expect(input.value).toBe(''))
  })

  // Une saisie est identifiée par son heure de début : deux blocs partis à la
  // même minute se superposeraient dans l'agenda. Le refus dit laquelle, et à
  // quelle heure — « saisie invalide » n'apprendrait rien.
  it('dit à quelle heure une autre saisie occupe déjà la place', async () => {
    saveCell.mockResolvedValue({ ok: false, reason: 'CHEVAUCHEMENT', startMinute: 540 })
    renderClient()
    ouvrirTableau()
    const input = saisir('0,5')

    await waitFor(() => expect(screen.getByText(/commence déjà à 9 h 00/)).toBeDefined())
    await waitFor(() => expect(input.value).toBe(''))
  })

  it("affiche l'absence d'affectation sur la ligne", async () => {
    saveCell.mockResolvedValue({ ok: false, reason: 'NON_AFFECTE' })
    renderClient()
    ouvrirTableau()
    saisir('0,5')

    await waitFor(() => expect(screen.getByText(/affecté/)).toBeDefined())
  })

  it('affiche la saisie invalide et vide la cellule', async () => {
    saveCell.mockResolvedValue({ ok: false, reason: 'SAISIE_INVALIDE' })
    renderClient()
    ouvrirTableau()
    const input = saisir('abc')

    await waitFor(() => expect(screen.getByText(/Saisie invalide/)).toBeDefined())
    await waitFor(() => expect(input.value).toBe(''))
  })

  // C3 — le réalisé est ce qui est attesté au client et facturé : c'est
  // l'horloge du serveur qui le départage du prévisionnel, jamais celle du
  // navigateur. Le `toHaveBeenCalledWith` compare l'objet entier : un `kind`
  // recalculé côté client le ferait échouer.
  it("n'envoie aucun kind au serveur : la vue tableau ne décide pas du réalisé", async () => {
    saveCell.mockResolvedValue({ ok: true, minutes: 480 })
    renderClient()
    ouvrirTableau()
    saisir('1')

    await waitFor(() =>
      expect(saveCell).toHaveBeenCalledWith({
        lineId: 'l1',
        date: '2026-03-12',
        raw: '1',
        month: '2026-03',
        // Le créneau, lui, vient bien du client : c'est un choix de saisie, pas
        // une décision sur la nature du temps. Vide = journée entière.
        slotId: '',
      }),
    )
  })

  // I2 — le dépassement se juge au millicentième, l'affichage montre des
  // centièmes : à 481 minutes contre 480, le refus s'écrivait « 1 j saisis
  // pour une capacité de 1 j », c'est-à-dire une contradiction. Le nombre ne
  // bouge pas — l'arrondir vers le haut le désaccorderait du bandeau et de la
  // ligne de totaux — c'est la phrase qui cesse de prétendre à l'égalité.
  it('ne prétend pas à l égalité quand le dépassement se perd dans l arrondi', async () => {
    saveCell.mockResolvedValue({
      ok: false,
      reason: 'CAPACITE',
      totalCentiemes: 100,
      capacityCentiemes: 100,
    })
    renderClient()
    ouvrirTableau()
    saisir('1')

    const message = await screen.findByText(/Capacité dépassée/)
    expect(message.textContent).not.toContain('1 j saisis pour une capacité de 1 j')
    expect(message.textContent).toContain('capacité de 1 j')
    expect(message.textContent).toContain('trop petite pour')
    expect(message.textContent).toContain('refusée')
  })

  it('garde les deux nombres quand le dépassement se voit à l affichage', async () => {
    saveCell.mockResolvedValue({
      ok: false,
      reason: 'CAPACITE',
      totalCentiemes: 114,
      capacityCentiemes: 100,
    })
    renderClient()
    ouvrirTableau()
    saisir('1')

    const message = await screen.findByText(/Capacité dépassée/)
    expect(message.textContent).toContain('1,14 j saisis pour une capacité de 1 j')
  })

  // Tâche 12 — un créneau que la prestation ne prévoit pas est signalé, jamais
  // refusé : la saisie reste à l'écran et le message dit qu'elle est conservée.
  describe('créneau non prévu, vue tableau', () => {
    // Le bug corrigé : le tableau affichait l'identifiant brut du créneau
    // (« nuit ») là où le calendrier affiche le libellé réglé en
    // administration (« Nuit (20 h – 4 h) »). Comparaison exacte de la phrase
    // entière : un `toContain` sur un fragment court laisserait passer
    // n'importe quel texte qui le contiendrait, y compris l'ancien.
    it('signale le créneau avec le libellé réglé en administration, pas l’identifiant', async () => {
      saveCell.mockResolvedValue({
        ok: true,
        minutes: 240,
        slotWarning: { slotId: 'matin', allowedSlotIds: ['nuit'] },
      })
      renderClient({
        slots: [
          { id: 'matin', label: 'Matin', startMinute: 540, endMinute: 780, centiemes: 50 },
          {
            id: 'nuit',
            label: 'Nuit (20 h – 4 h)',
            startMinute: 1200,
            endMinute: 240,
            centiemes: 50,
          },
        ],
      })
      ouvrirTableau()
      const input = saisir('0,5')

      const message = await screen.findByText(
        'Ce créneau n’est pas prévu pour cette ligne (créneaux prévus : Nuit (20 h – 4 h)). La saisie est conservée.',
      )
      expect(input.value).toBe('0,5')

      // Signalement et non refus : la tonalité n'est pas celle d'un rejet.
      const bandeau = message.closest('[role="alert"]')
      expect(bandeau).not.toBeNull()
      expect(bandeau!.className).toContain('bg-warning')
      expect(bandeau!.className).not.toContain('bg-danger')
    })

    // Un créneau peut avoir été retiré des réglages après la saisie : son
    // libellé n'existe plus nulle part côté client non plus. Le message doit
    // retomber sur l'identifiant, jamais s'effacer ni afficher « undefined ».
    it('retombe sur l’identifiant quand le créneau a été supprimé des réglages', async () => {
      saveCell.mockResolvedValue({
        ok: true,
        minutes: 240,
        slotWarning: { slotId: 'matin', allowedSlotIds: ['soiree-disparue'] },
      })
      renderClient({ slots: DEFAULT_SLOTS })
      ouvrirTableau()
      saisir('0,5')

      const message = await screen.findByText(
        'Ce créneau n’est pas prévu pour cette ligne (créneaux prévus : soiree-disparue). La saisie est conservée.',
      )
      expect(message.textContent).not.toMatch(/undefined/)
    })

    it('transmet au serveur le créneau choisi dans la grille', async () => {
      saveCell.mockResolvedValue({ ok: true, minutes: 240 })
      renderClient()
      ouvrirTableau()
      fireEvent.change(screen.getByLabelText('Créneau — Consultant ITSM'), {
        target: { value: 'matin' },
      })
      saisir('0,5')

      await waitFor(() =>
        expect(saveCell).toHaveBeenCalledWith({
          lineId: 'l1',
          date: '2026-03-12',
          raw: '0,5',
          month: '2026-03',
          slotId: 'matin',
        }),
      )
    })
  })

  // M5 — un refus et un avertissement ne se ressemblent pas.
  it('annonce un refus en tonalité danger', async () => {
    saveCell.mockResolvedValue({ ok: false, reason: 'VERROUILLE' })
    renderClient()
    ouvrirTableau()
    saisir('0,5')

    const bandeau = (await screen.findByText(/CRA de ce mois est validé/)).closest(
      '[role="alert"]',
    )
    expect(bandeau).not.toBeNull()
    expect(bandeau!.className).toContain('bg-danger')
    expect(bandeau!.className).not.toContain('bg-warning')
  })

  it('garde la tonalité avertissement pour une saisie conservée', async () => {
    saveCell.mockResolvedValue({
      ok: true,
      minutes: 240,
      warning: { totalCentiemes: 150, capacityCentiemes: 100 },
    })
    renderClient()
    ouvrirTableau()
    saisir('0,5')

    const bandeau = (await screen.findByText(/Capacité dépassée/)).closest('[role="alert"]')
    expect(bandeau).not.toBeNull()
    expect(bandeau!.className).toContain('bg-warning')
    expect(bandeau!.className).not.toContain('bg-danger')
  })
})

describe('SaisieClient — calendrier', () => {
  beforeEach(() => {
    appliquerCase.mockReset()
    remplirMois.mockReset()
    viderMois.mockReset()
    compterPrevisionnelDeLaLigne.mockReset()
    genererCraAction.mockReset()
    window.localStorage.clear()
  })
  afterEach(cleanup)

  it('ouvre la vue calendrier par défaut', () => {
    renderClient()
    expect(screen.getByTestId('grille-calendrier')).toBeDefined()
    expect(screen.queryByLabelText('Consultant ITSM 2026-03-12')).toBeNull()
  })

  it('bascule vers la vue tableau et la ramène', () => {
    renderClient()
    ouvrirTableau()
    expect(screen.getByLabelText('Consultant ITSM 2026-03-12')).toBeDefined()
    expect(screen.queryByTestId('grille-calendrier')).toBeNull()

    choisirVueDansLeSelect('CALENDRIER')
    expect(screen.getByTestId('grille-calendrier')).toBeDefined()
    expect(screen.queryByLabelText('Consultant ITSM 2026-03-12')).toBeNull()
  })

  it('réserve les vues 3 mois et tableau au poste', () => {
    // Sept colonnes tiennent sur un téléphone ; trente et une, non — et le
    // tableau montre toutes les missions et prestations à la fois.
    ecranDe(375)
    renderClient()
    expect(screen.queryByRole('option', { name: 'Tableau multi-CRA' })).toBeNull()
    expect(screen.queryByRole('option', { name: '3 mois' })).toBeNull()
    // La vue calendrier, elle, reste offerte partout : la reléguer aussi au
    // poste ne laisserait aucune vue au téléphone.
    expect(screen.getByRole('option', { name: 'Calendrier' })).toBeDefined()
  })

  it('propose les trois vues au poste', () => {
    ecranDe(1280)
    renderClient()
    expect(screen.getByRole('option', { name: 'Tableau multi-CRA' })).toBeDefined()
    expect(screen.getByRole('option', { name: '3 mois' })).toBeDefined()
  })

  // Le mode et le seuil traversent la page, le client et la grille avant
  // d'atteindre la ligne de totaux : les figer quelque part en chemin remet
  // l'écran en désaccord avec le service.
  it('fait descendre le mode de capacité jusqu à la vue tableau', () => {
    renderClient({ entries: deuxJournees, capacityMode: 'DESACTIVE' })
    ouvrirTableau()
    expect(screen.getByTestId('total-2026-03-12').getAttribute('data-depassement')).toBe('false')
  })

  it('marque le dépassement en vue tableau quand le mode le demande', () => {
    renderClient({ entries: deuxJournees, capacityMode: 'BLOCAGE' })
    ouvrirTableau()
    expect(screen.getByTestId('total-2026-03-12').getAttribute('data-depassement')).toBe('true')
  })

  it('applique la cinématique par le server action', async () => {
    appliquerCase.mockResolvedValue({ ok: true, state: { kind: 'JOURNEE' } })
    renderClient()

    fireEvent.click(screen.getByTestId('case-2026-03-12'))
    await waitFor(() =>
      expect(appliquerCase).toHaveBeenCalledWith({
        lineId: 'l1',
        date: '2026-03-12',
        state: { kind: 'JOURNEE' },
        month: '2026-03',
      }),
    )
  })

  // Le deuxième cran est une demi-journée sur le premier créneau réglé : sans
  // les créneaux, la cinématique retomberait directement sur « vide ». C'est
  // la preuve que `slots` traverse bien jusqu'au calendrier.
  it('propose la demi-journée du premier créneau au deuxième clic', async () => {
    appliquerCase.mockResolvedValue({ ok: true, state: { kind: 'JOURNEE' } })
    renderClient()

    fireEvent.click(screen.getByTestId('case-2026-03-12'))
    await waitFor(() => expect(appliquerCase).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByTestId('case-2026-03-12'))

    await waitFor(() =>
      expect(appliquerCase).toHaveBeenLastCalledWith({
        lineId: 'l1',
        date: '2026-03-12',
        state: { kind: 'DEMI', slotId: 'matin' },
        month: '2026-03',
      }),
    )
  })

  it('affiche le signalement d un créneau non autorisé sans effacer la saisie', async () => {
    appliquerCase.mockResolvedValue({
      ok: true,
      state: { kind: 'JOURNEE' },
      signalement:
        'Créneau hors des créneaux autorisés pour cette prestation : Nuit. La saisie est conservée.',
    })
    renderClient()

    fireEvent.click(screen.getByTestId('case-2026-03-12'))
    await waitFor(() => expect(screen.getByText(/hors des créneaux autorisés/)).toBeDefined())
    // `toBe` et non `toContain` : « 1 » est contenu dans « 0,1 » comme dans
    // « 12 », et la case porte son numéro de jour juste au-dessus.
    expect(screen.getByTestId('valeur-2026-03-12').textContent).toBe('1')
  })

  it('affiche le refus d un mois verrouillé', async () => {
    appliquerCase.mockResolvedValue({ ok: false, reason: 'VERROUILLE' })
    renderClient()

    fireEvent.click(screen.getByTestId('case-2026-03-12'))
    await waitFor(() => expect(screen.getByText(/CRA de ce mois est validé/)).toBeDefined())
    // Le refus retire l'affichage optimiste : laisser le « 1 » ferait croire
    // à une saisie enregistrée.
    await waitFor(() => expect(screen.getByTestId('valeur-2026-03-12').textContent).toBe(''))
  })

  // « Tout le mois » annonçait une portée de temps ; la bascule porte une
  // portée de prestations — afficher, ou non, les autres à côté de celle
  // qu'on saisit. Le libellé dit désormais la chose.
  it('bascule entre « Cette prestation » et « Toutes les prestations »', () => {
    renderClient()
    expect(screen.getByRole('button', { name: 'Cette prestation' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Toutes les prestations' }))
    expect(
      screen.getByRole('button', { name: 'Toutes les prestations' }).getAttribute('aria-pressed'),
    ).toBe('true')
    expect(screen.getByRole('button', { name: 'Cette prestation' }).getAttribute('aria-pressed')).toBe(
      'false',
    )
  })

  it('n annonce plus une portée de temps', () => {
    renderClient()
    expect(screen.queryByRole('button', { name: 'Tout le mois' })).toBeNull()
  })

  // La bascule n'est transmise qu'au calendrier : en mode tableau, elle
  // n'avait aucun effet. Un réglage sans effet visible apprend à
  // l'utilisateur que l'interface ment.
  it('retire la bascule de portée en mode tableau', () => {
    renderClient()
    expect(screen.getByRole('button', { name: 'Cette prestation' })).toBeDefined()

    ouvrirTableau()
    expect(screen.queryByRole('button', { name: 'Cette prestation' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Toutes les prestations' })).toBeNull()

    choisirVueDansLeSelect('CALENDRIER')
    expect(screen.getByRole('button', { name: 'Cette prestation' })).toBeDefined()
  })

  // Le tableau montre toutes les missions et prestations auxquelles on est
  // affecté : c'est sa nature, et son nom doit le dire.
  it('nomme le tableau comme la vue multi-CRA', () => {
    renderClient()
    expect(screen.getByRole('option', { name: /multi-CRA/ })).toBeDefined()

    ouvrirTableau()
    expect(screen.getByTestId('nature-tableau').textContent).toContain(
      'toutes les missions et prestations',
    )
  })

  // Le jour courant vient de la page, jamais de l'horloge du navigateur : le
  // rendu serveur et le rendu client doivent tomber d'accord.
  it('marque la case du jour courant dans le calendrier', () => {
    renderClient({ aujourdhui: '2026-03-12' })
    expect(screen.getByTestId('case-2026-03-12').getAttribute('data-aujourdhui')).toBe('true')
    expect(screen.getByTestId('case-2026-03-13').getAttribute('data-aujourdhui')).toBeNull()
  })

  it('change de prestation par le sélecteur', () => {
    renderClient()
    fireEvent.change(screen.getByLabelText('Prestation'), { target: { value: 'l2' } })
    expect((screen.getByLabelText('Prestation') as HTMLSelectElement).value).toBe('l2')
  })

  it('adresse la cinématique à la prestation sélectionnée', async () => {
    appliquerCase.mockResolvedValue({ ok: true, state: { kind: 'JOURNEE' } })
    renderClient()
    fireEvent.change(screen.getByLabelText('Prestation'), { target: { value: 'l2' } })

    fireEvent.click(screen.getByTestId('case-2026-03-12'))
    await waitFor(() =>
      expect(appliquerCase).toHaveBeenCalledWith({
        lineId: 'l2',
        date: '2026-03-12',
        state: { kind: 'JOURNEE' },
        month: '2026-03',
      }),
    )
  })

  describe('Remplir le CRA', () => {
    it('rend compte de ce qui a été posé et sauté', async () => {
      remplirMois.mockResolvedValue({ poses: 18, sautesCapacite: 2, dejaSaisis: 0, verrouille: false })
      renderClient()

      fireEvent.click(screen.getByRole('button', { name: 'Remplir le CRA' }))
      await waitFor(() =>
        expect(screen.getByText('18 jours posés, 2 sautés faute de capacité.')).toBeDefined(),
      )
      expect(remplirMois).toHaveBeenCalledWith({ lineId: 'l1', month: '2026-03' })
    })

    it('dit le verrou plutôt que de laisser croire à un remplissage', async () => {
      remplirMois.mockResolvedValue({ poses: 0, sautesCapacite: 0, dejaSaisis: 0, verrouille: true })
      renderClient()

      fireEvent.click(screen.getByRole('button', { name: 'Remplir le CRA' }))
      const message = await screen.findByText(
        "Le CRA de ce mois est validé : aucun jour n'a été posé.",
      )
      // M5 — rien n'a été posé : c'est un refus, pas un avertissement.
      expect(message.closest('[role="alert"]')!.className).toContain('bg-danger')
    })
  })

  describe("l'en-tête de la saisie", () => {
    it("ne garde qu'une action principale : générer le CRA", () => {
      renderClient()
      const generer = screen.getByRole('button', { name: 'Générer le CRA' })
      const remplir = screen.getByRole('button', { name: 'Remplir le CRA' })
      expect(generer.className).toContain('bg-accent')
      expect(remplir.className).not.toContain('bg-accent')
    })

    it("range vider et exporter derrière « Plus d'actions »", () => {
      renderClient()
      const menu = screen.getByRole('button', { name: "Plus d'actions" })
      expect(menu.getAttribute('aria-expanded')).toBe('false')
      expect(screen.queryByRole('button', { name: 'Vider le CRA' })).toBeNull()

      fireEvent.click(menu)
      expect(menu.getAttribute('aria-expanded')).toBe('true')
      expect(screen.getByRole('button', { name: 'Exporter le planning' })).toBeDefined()

      fireEvent.keyDown(document, { key: 'Escape' })
      expect(menu.getAttribute('aria-expanded')).toBe('false')
    })

    it('dit la portée par un groupe à deux choix, le choix actif par aria-pressed', () => {
      renderClient()
      const groupe = screen.getByRole('group', { name: 'Prestations affichées' })
      const cette = within(groupe).getByRole('button', { name: 'Cette prestation' })
      const toutes = within(groupe).getByRole('button', { name: 'Toutes les prestations' })
      expect(cette.getAttribute('aria-pressed')).toBe('true')
      fireEvent.click(toutes)
      expect(toutes.getAttribute('aria-pressed')).toBe('true')
      expect(cette.getAttribute('aria-pressed')).toBe('false')
    })

    it('affiche les chiffres de la prestation au-dessus du calendrier', () => {
      renderClient()
      const chiffres = screen.getByTestId('chiffres-l1')
      expect(within(chiffres).getByTestId('chiffre-vendus').textContent).toContain('30')
      expect(within(chiffres).getByTestId('chiffre-reste').textContent).toContain('Reste')
    })
  })

  describe('Vider le CRA', () => {
    it('demande confirmation avant de rien retirer', () => {
      renderClient()
      fireEvent.click(screen.getByRole('button', { name: "Plus d'actions" }))
      fireEvent.click(screen.getByRole('button', { name: 'Vider le CRA' }))

      expect(screen.getByRole('button', { name: 'Confirmer le vidage' })).toBeDefined()
      expect(viderMois).not.toHaveBeenCalled()
    })

    it('renonce sans rien retirer', () => {
      renderClient()
      fireEvent.click(screen.getByRole('button', { name: "Plus d'actions" }))
      fireEvent.click(screen.getByRole('button', { name: 'Vider le CRA' }))
      fireEvent.click(screen.getByRole('button', { name: 'Annuler le vidage' }))

      expect(screen.queryByRole('button', { name: 'Confirmer le vidage' })).toBeNull()
      expect(viderMois).not.toHaveBeenCalled()
    })

    it('vide et rend compte après confirmation', async () => {
      viderMois.mockResolvedValue({ supprimees: 22, verrouille: false })
      renderClient()

      fireEvent.click(screen.getByRole('button', { name: "Plus d'actions" }))
      fireEvent.click(screen.getByRole('button', { name: 'Vider le CRA' }))
      fireEvent.click(screen.getByRole('button', { name: 'Confirmer le vidage' }))

      await waitFor(() => expect(screen.getByText('22 saisies retirées.')).toBeDefined())
      expect(viderMois).toHaveBeenCalledWith({ lineId: 'l1', month: '2026-03' })
      // Le panneau se referme : le laisser ouvert invite à vider deux fois.
      expect(screen.queryByRole('button', { name: 'Confirmer le vidage' })).toBeNull()
    })

    it('dit le verrou', async () => {
      viderMois.mockResolvedValue({ supprimees: 0, verrouille: true })
      renderClient()

      fireEvent.click(screen.getByRole('button', { name: "Plus d'actions" }))
      fireEvent.click(screen.getByRole('button', { name: 'Vider le CRA' }))
      fireEvent.click(screen.getByRole('button', { name: 'Confirmer le vidage' }))

      await waitFor(() =>
        expect(
          screen.getByText("Le CRA de ce mois est validé : aucune saisie n'a été retirée."),
        ).toBeDefined(),
      )
    })
  })

  /**
   * Tâche 9 — le bouton qui remplace le formulaire d'ouverture du suivi. Le
   * porteur : « ça ne doit pas disparaître, mais ça doit être un choix
   * humain et pas auto. » Ces tests couvrent ce choix, pas la génération
   * elle-même — déjà éprouvée par les tests de `genererCra`.
   */
  describe('Générer le CRA', () => {
    it('lit le prévisionnel au clic et pose la question, sans choix par défaut', async () => {
      compterPrevisionnelDeLaLigne.mockResolvedValue(7)
      renderClient()

      fireEvent.click(screen.getByRole('button', { name: 'Générer le CRA' }))

      // Lu au clic, pas au rendu : un chiffre qui bouge à chaque saisie.
      expect(compterPrevisionnelDeLaLigne).toHaveBeenCalledWith({ lineId: 'l1', month: '2026-03' })
      await screen.findByText(/7 jours en prévisionnel/)
      expect(genererCraAction).not.toHaveBeenCalled()
    })

    // Une boîte de dialogue qui demande quoi faire de zéro jour apprend à
    // cliquer sans lire : ce mois génère directement, sans peindre le panneau.
    it("génère sans poser de question quand il n'y a rien en prévisionnel", async () => {
      compterPrevisionnelDeLaLigne.mockResolvedValue(0)
      genererCraAction.mockResolvedValue({ ok: true, craId: 'c1', previsionnelTraite: 0 })
      renderClient()

      fireEvent.click(screen.getByRole('button', { name: 'Générer le CRA' }))

      await waitFor(() =>
        expect(genererCraAction).toHaveBeenCalledWith({
          lineId: 'l1',
          month: '2026-03',
          previsionnel: 'SUPPRIMER',
        }),
      )
      expect(screen.queryByText(/prévisionnel/)).toBeNull()
      await waitFor(() =>
        expect(screen.getByText('CRA généré. Retrouvez-le dans le suivi.')).toBeDefined(),
      )
    })

    // Finding final 2 — la spec (§4) exige un lien vers le CRA produit, pas
    // seulement une phrase qui promet de le retrouver « dans le suivi ».
    // `ResultatGeneration.craId` était produit et jamais consommé.
    it('porte le lien vers le CRA genere apres succes', async () => {
      compterPrevisionnelDeLaLigne.mockResolvedValue(0)
      genererCraAction.mockResolvedValue({ ok: true, craId: 'cra-77', previsionnelTraite: 0 })
      renderClient()

      fireEvent.click(screen.getByRole('button', { name: 'Générer le CRA' }))

      const lien = await screen.findByRole('link', { name: /Ouvrir le CRA/ })
      expect(lien.getAttribute('href')).toBe('/cra/cra-77')
      // Le texte existant reste : le lien s'ajoute, il ne le remplace pas.
      expect(screen.getByText(/CRA généré. Retrouvez-le dans le suivi./)).toBeDefined()
    })

    // Finding final 2, refus MOIS_FERME (spec §5) — « Le panneau le dit et
    // propose le lien vers le CRA existant. »
    it('porte le lien vers le CRA existant quand le mois est deja valide', async () => {
      compterPrevisionnelDeLaLigne.mockResolvedValue(0)
      genererCraAction.mockResolvedValue({ ok: false, raison: 'MOIS_FERME', craId: 'cra-existant', statut: 'VALIDE' })
      renderClient()

      fireEvent.click(screen.getByRole('button', { name: 'Générer le CRA' }))

      const lien = await screen.findByRole('link', { name: /Ouvrir le CRA/ })
      expect(lien.getAttribute('href')).toBe('/cra/cra-existant')
      expect(screen.getByText(/CRA de ce mois est déjà validé/)).toBeDefined()
    })

    it("nomme l'annulation de l'envoi quand le mois est envoyé au client", async () => {
      compterPrevisionnelDeLaLigne.mockResolvedValue(0)
      genererCraAction.mockResolvedValue({ ok: false, raison: 'MOIS_FERME', craId: 'cra-envoye', statut: 'ENVOYE' })
      renderClient()

      fireEvent.click(screen.getByRole('button', { name: 'Générer le CRA' }))

      const lien = await screen.findByRole('link', { name: /Ouvrir le CRA/ })
      expect(lien.getAttribute('href')).toBe('/cra/cra-envoye')
      expect(screen.getByText(/envoyé au client\. Annulez l’envoi/)).toBeDefined()
    })

    it('nomme la prestation quand la mission fait un CRA par prestation', async () => {
      compterPrevisionnelDeLaLigne.mockResolvedValue(2)
      renderClient({ lines: lines.map((l) => ({ ...l, modeCra: 'PRESTATION' as const })) })

      fireEvent.click(screen.getByRole('button', { name: 'Générer le CRA' }))

      expect(
        await screen.findByText(/2 jours en prévisionnel sur la prestation « ACME · ITSM · Consultant ITSM »/),
      ).toBeDefined()
    })

    it('refuse de doubler un CRA de l’autre forme, et y renvoie', async () => {
      compterPrevisionnelDeLaLigne.mockResolvedValue(0)
      genererCraAction.mockResolvedValue({
        ok: false,
        raison: 'AUTRE_PERIMETRE',
        craId: 'cra-commande',
        statut: 'ENVOYE',
        prestationLabel: 'Renouvellement',
      })
      renderClient()

      fireEvent.click(screen.getByRole('button', { name: 'Générer le CRA' }))

      const lien = await screen.findByRole('link', { name: /Ouvrir le CRA/ })
      expect(lien.getAttribute('href')).toBe('/cra/cra-commande')
      expect(screen.getByText(/« Renouvellement » a déjà son propre CRA/)).toBeDefined()
    })

    it('renonce sans générer', async () => {
      compterPrevisionnelDeLaLigne.mockResolvedValue(7)
      renderClient()

      fireEvent.click(screen.getByRole('button', { name: 'Générer le CRA' }))
      await screen.findByText(/7 jours en prévisionnel/)
      fireEvent.click(screen.getByRole('button', { name: 'Annuler' }))

      expect(screen.queryByText(/prévisionnel/)).toBeNull()
      expect(genererCraAction).not.toHaveBeenCalled()
    })

    it('valide le prévisionnel choisi, referme le panneau et rend compte du succès', async () => {
      compterPrevisionnelDeLaLigne.mockResolvedValue(7)
      genererCraAction.mockResolvedValue({ ok: true, craId: 'c1', previsionnelTraite: 7 })
      renderClient()

      fireEvent.click(screen.getByRole('button', { name: 'Générer le CRA' }))
      await screen.findByText(/7 jours en prévisionnel/)
      fireEvent.click(screen.getByRole('button', { name: /Valider ces jours/ }))

      await waitFor(() =>
        expect(genererCraAction).toHaveBeenCalledWith({
          lineId: 'l1',
          month: '2026-03',
          previsionnel: 'VALIDER',
        }),
      )
      await waitFor(() =>
        expect(screen.getByText('CRA généré. Retrouvez-le dans le suivi.')).toBeDefined(),
      )
      // L'écran reste sur la Saisie : pas de redirection, et le panneau se referme.
      expect(screen.queryByText(/prévisionnel/)).toBeNull()
    })

    it('supprime le prévisionnel choisi', async () => {
      compterPrevisionnelDeLaLigne.mockResolvedValue(7)
      genererCraAction.mockResolvedValue({ ok: true, craId: 'c1', previsionnelTraite: 7 })
      renderClient()

      fireEvent.click(screen.getByRole('button', { name: 'Générer le CRA' }))
      await screen.findByText(/7 jours en prévisionnel/)
      fireEvent.click(screen.getByRole('button', { name: /Les supprimer/ }))

      await waitFor(() =>
        expect(genererCraAction).toHaveBeenCalledWith({
          lineId: 'l1',
          month: '2026-03',
          previsionnel: 'SUPPRIMER',
        }),
      )
    })

    // M5 — un refus n'est pas un avertissement, ici comme partout ailleurs.
    it('refuse en tonalité danger un mois déjà validé, pas en avertissement', async () => {
      compterPrevisionnelDeLaLigne.mockResolvedValue(0)
      genererCraAction.mockResolvedValue({ ok: false, raison: 'MOIS_FERME', craId: 'c1', statut: 'VALIDE' })
      renderClient()

      fireEvent.click(screen.getByRole('button', { name: 'Générer le CRA' }))

      const message = await screen.findByText(/CRA de ce mois est déjà validé/)
      const bandeau = message.closest('[role="alert"]')
      expect(bandeau).not.toBeNull()
      expect(bandeau!.className).toContain('bg-danger')
      expect(bandeau!.className).not.toContain('bg-warning')
    })

    // Défaut trouvé en revue : `LineSelector` reste actif tant que le panneau
    // est ouvert. Sans gel de la ligne visée, changer de prestation pendant
    // que le panneau affiche encore le compte de l'ancienne ferait générer
    // pour la nouvelle — un choix pris sur un nombre que l'utilisateur n'a
    // jamais vu, exactement ce que ce panneau existe pour empêcher.
    it('fige la prestation visée : changer de sélection pendant que le panneau est ouvert ne dévie pas la génération', async () => {
      compterPrevisionnelDeLaLigne.mockResolvedValue(7)
      genererCraAction.mockResolvedValue({ ok: true, craId: 'c1', previsionnelTraite: 7 })
      renderClient({ lines: lignesDistinctes })

      // Ouvre le panneau pour la ligne A.
      fireEvent.change(screen.getByLabelText('Prestation'), { target: { value: 'lA' } })
      fireEvent.click(screen.getByRole('button', { name: 'Générer le CRA' }))
      await screen.findByText(/ACME · Mission A/)
      expect(compterPrevisionnelDeLaLigne).toHaveBeenCalledWith({ lineId: 'lA', month: '2026-03' })

      // Le sélecteur reste utilisable pendant que le panneau est ouvert : on
      // bascule sur la ligne B sans jamais fermer le panneau.
      fireEvent.change(screen.getByLabelText('Prestation'), { target: { value: 'lB' } })

      // Le panneau continue de nommer la mission pour laquelle la question a
      // été posée, jamais celle que le sélecteur affiche maintenant.
      expect(screen.getByText(/ACME · Mission A/)).toBeTruthy()
      expect(screen.queryByText(/BETA · Mission B/)).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: /Valider ces jours/ }))

      // Généré pour A — celle affichée et comptée —, jamais pour B, devenue
      // courante entre-temps mais jamais montrée à l'utilisateur.
      await waitFor(() =>
        expect(genererCraAction).toHaveBeenCalledWith({
          lineId: 'lA',
          month: '2026-03',
          previsionnel: 'VALIDER',
        }),
      )
      expect(genererCraAction).not.toHaveBeenCalledWith(
        expect.objectContaining({ lineId: 'lB' }),
      )
    })
  })

  it('restaure la prestation mémorisée au montage', async () => {
    window.localStorage.setItem('cra.saisie.prestation', 'l2')
    renderClient()
    await waitFor(() =>
      expect((screen.getByLabelText('Prestation') as HTMLSelectElement).value).toBe('l2'),
    )
  })

  /**
   * C2 — le raccourci et la boîte qu'il ouvre sont une seule fonctionnalité.
   * Maj+Entrée sur une case ouvre le formulaire d'heures, le seul moyen de
   * placer un bloc dans la journée : le focus doit y entrer, et en revenir.
   */
  it('ouvre le formulaire au clavier, y porte le focus, et le rend à la case sur Échap', () => {
    renderClient()
    const caseDu12 = screen.getByTestId('case-2026-03-12')
    caseDu12.focus()
    expect(document.activeElement).toBe(caseDu12)

    fireEvent.keyDown(caseDu12, { key: 'Enter', shiftKey: true })

    // Zéro tabulation : le champ est atteint par le raccourci lui-même.
    const debut = screen.getByLabelText('Heure de début')
    expect(document.activeElement).toBe(debut)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByLabelText('Heure de début')).toBeNull()
    expect(document.activeElement).toBe(caseDu12)
  })

  it('ouvre le formulaire au clic droit et l applique', async () => {
    appliquerCase.mockResolvedValue({
      ok: true,
      state: { kind: 'LIBRE', minutes: 180, slotId: '', startMinute: 540, endMinute: 720, eclatee: false },
    })
    renderClient()

    fireEvent.contextMenu(screen.getByTestId('case-2026-03-12'))
    // Le formulaire reçoit les créneaux réglés, pas une liste vide.
    expect(screen.getByRole('option', { name: 'Matin (AM)' })).toBeDefined()
    fireEvent.change(screen.getByLabelText('Heure de début'), { target: { value: '09:00' } })
    fireEvent.change(screen.getByLabelText('Heure de fin'), { target: { value: '12:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))

    await waitFor(() =>
      expect(appliquerCase).toHaveBeenCalledWith({
        lineId: 'l1',
        date: '2026-03-12',
        state: {
          kind: 'LIBRE',
          minutes: 180,
          slotId: '',
          startMinute: 540,
          endMinute: 720,
          eclatee: false,
          lieu: 'DISTANCE',
        },
        month: '2026-03',
      }),
    )
  })
})

/**
 * Tâche 14 — le mois choisi et les deux suivants, en trois grilles compactes.
 * C'est une surface de saisie, pas un aperçu : même cinématique que le
 * calendrier, une seule réglette d'engagement sous l'ensemble.
 */
describe('SaisieClient — vue 3 mois', () => {
  beforeEach(() => {
    appliquerCase.mockReset()
    window.localStorage.clear()
  })
  afterEach(cleanup)

  it('montre trois grilles compactes plutôt qu une seule', () => {
    renderClient()
    ouvrirTroisMois()

    expect(screen.getAllByTestId('grille-calendrier')).toHaveLength(3)
  })

  it('nomme chaque grille par son mois', () => {
    renderClient()
    ouvrirTroisMois()

    expect(screen.getByText('mars 2026')).toBeTruthy()
    expect(screen.getByText('avril 2026')).toBeTruthy()
    expect(screen.getByText('mai 2026')).toBeTruthy()
  })

  it('applique la cinématique du calendrier dans la troisième grille', async () => {
    appliquerCase.mockResolvedValue({ ok: true, state: { kind: 'JOURNEE' } })
    renderClient()
    ouvrirTroisMois()

    fireEvent.click(screen.getByTestId('case-2026-05-12'))

    await waitFor(() =>
      expect(appliquerCase).toHaveBeenCalledWith({
        lineId: 'l1',
        date: '2026-05-12',
        state: { kind: 'JOURNEE' },
        month: '2026-03',
      }),
    )
  })

  // L'engagement se lit sur toute la durée de la ligne, pas sur un mois
  // affiché : une seule barre au-dessus des trois grilles, jamais une par mois.
  it('pose une seule réglette d engagement, pas une par mois', () => {
    renderClient({
      engagementTotals: {
        l1: [{ kind: 'REALISE', minutes: 480 * 18, minutesParJour: 480 }],
        l2: [],
      },
    })
    ouvrirTroisMois()

    expect(screen.getAllByTestId('engagement-l1')).toHaveLength(1)
    // Comme dans les tableaux : barre compacte, nommée, au-dessus des grilles.
    expect(screen.getByTestId('libelle-engagement-l1').textContent).toBe('Consultant ITSM')
  })

  // Comme au calendrier : la bascule de portée détaille chaque journée des
  // trois grilles avec les autres prestations et leur quantité.
  it('montre toutes les prestations dans les trois grilles', () => {
    renderClient({ entries: deuxJournees })
    ouvrirTroisMois()

    expect(screen.queryByTestId('autre-l2-2026-03-12')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Toutes les prestations' }))
    expect(screen.getByTestId('autre-valeur-l2-2026-03-12').textContent).toBe('1')
  })

  // Vingt et une colonnes ne tiennent pas sur un téléphone. Le calendrier
  // reste la surface de saisie mobile.
  it('reste inatteignable sous md', () => {
    ecranDe(375)
    renderClient()

    expect(screen.queryByRole('option', { name: '3 mois' })).toBeNull()
  })

  // Le formulaire d'heures est le même geste qu'au calendrier : Maj+Entrée
  // sur une case de n'importe laquelle des trois grilles doit l'ouvrir.
  it('ouvre le formulaire de case depuis la troisième grille', () => {
    renderClient()
    ouvrirTroisMois()

    fireEvent.contextMenu(screen.getByTestId('case-2026-05-12'))
    expect(screen.getByLabelText('Heure de début')).toBeTruthy()
  })
})

/**
 * L'occupation de l'agenda est un repère, jamais un verrou : elle se marque
 * dans les deux vues et s'annonce sans rien refuser.
 */
describe('SaisieClient — occupation de l agenda', () => {
  beforeEach(() => {
    saveCell.mockReset()
    appliquerCase.mockReset()
    window.localStorage.clear()
  })
  afterEach(cleanup)

  it('marque le jour occupé dans la vue calendrier', () => {
    // Sous `md`, la vue tableau est masquée : si le marquage n'existait que
    // là, il n'existerait pas au téléphone.
    renderClient({ busyDates: ['2026-03-12'] })
    expect(screen.getByTestId('case-2026-03-12').getAttribute('data-busy')).toBe('true')
    expect(screen.getByTestId('case-2026-03-13').getAttribute('data-busy')).toBeNull()
  })

  it('marque le jour occupé dans la vue tableau', () => {
    renderClient({ busyDates: ['2026-03-12'] })
    ouvrirTableau()
    expect(screen.getByTestId('day-header-2026-03-12').getAttribute('data-busy')).toBe('true')
    expect(screen.getByTestId('day-header-2026-03-13').getAttribute('data-busy')).toBeNull()
  })

  it('ne marque rien quand la lecture d occupation a échoué', () => {
    // Une liste vide est ce que `BoutonAgenda` retient d'une lecture qui a
    // échoué (tâche 11) : la page s'affiche exactement comme si l'agenda
    // n'était pas connecté.
    renderClient({ busyDates: [] })
    expect(screen.getByTestId('case-2026-03-12').getAttribute('data-busy')).toBeNull()
    ouvrirTableau()
    expect(screen.getByTestId('day-header-2026-03-12').getAttribute('data-busy')).toBeNull()
  })

  it('avertit sans bloquer quand on saisit sur un jour occupé — vue tableau', async () => {
    saveCell.mockResolvedValue({ ok: true, minutes: 480 })
    renderClient({ busyDates: ['2026-03-12'] })
    ouvrirTableau()

    const input = saisir('1')

    const message = await screen.findByText(
      'Votre agenda est déjà occupé le 2026-03-12. La saisie est conservée.',
    )
    // Une information, pas une alerte : `status` attend le moment opportun.
    expect(message.closest('[role="status"]')).not.toBeNull()
    // Non bloquant : la valeur reste à l'écran et l'action a bien été appelée.
    expect(input.value).toBe('1')
    expect(saveCell).toHaveBeenCalledTimes(1)
  })

  it('avertit sans bloquer quand on saisit sur un jour occupé — vue calendrier', async () => {
    appliquerCase.mockResolvedValue({ ok: true, state: { kind: 'JOURNEE' } })
    renderClient({ busyDates: ['2026-03-12'] })

    fireEvent.click(screen.getByTestId('case-2026-03-12'))

    await waitFor(() =>
      expect(
        screen.getByText('Votre agenda est déjà occupé le 2026-03-12. La saisie est conservée.'),
      ).toBeDefined(),
    )
    // La saisie tient : le « 1 » optimiste n'est pas retiré.
    expect(screen.getByTestId('valeur-2026-03-12').textContent).toBe('1')
    expect(appliquerCase).toHaveBeenCalledTimes(1)
  })

  it('n avertit pas sur un jour libre', async () => {
    saveCell.mockResolvedValue({ ok: true, minutes: 480 })
    renderClient({ busyDates: ['2026-03-13'] })
    ouvrirTableau()

    saisir('1')

    await waitFor(() => expect(saveCell).toHaveBeenCalledTimes(1))
    expect(screen.queryByText(/agenda est déjà occupé/)).toBeNull()
  })

  it('laisse le message de capacité l emporter', async () => {
    // Un dépassement de capacité est plus important qu'une simple occupation.
    saveCell.mockResolvedValue({
      ok: true,
      minutes: 480,
      warning: { totalCentiemes: 150, capacityCentiemes: 100 },
    })
    renderClient({ busyDates: ['2026-03-12'] })
    ouvrirTableau()

    saisir('1')

    const message = await screen.findByText(/Capacité dépassée/)
    expect(message.textContent).toContain('conservée')
    expect(screen.queryByText(/agenda est déjà occupé/)).toBeNull()
  })

  it('laisse le signalement de créneau l emporter — vue calendrier', async () => {
    appliquerCase.mockResolvedValue({
      ok: true,
      state: { kind: 'JOURNEE' },
      signalement:
        'Créneau hors des créneaux autorisés pour cette prestation : Nuit. La saisie est conservée.',
    })
    renderClient({ busyDates: ['2026-03-12'] })

    fireEvent.click(screen.getByTestId('case-2026-03-12'))

    await waitFor(() => expect(screen.getByText(/hors des créneaux autorisés/)).toBeDefined())
    expect(screen.queryByText(/agenda est déjà occupé/)).toBeNull()
  })

  it('ne transforme pas un refus en simple occupation', async () => {
    // Le refus dit que rien n'a été enregistré : le recouvrir d'un message
    // d'occupation ferait croire à une saisie conservée.
    saveCell.mockResolvedValue({ ok: false, reason: 'VERROUILLE' })
    renderClient({ busyDates: ['2026-03-12'] })
    ouvrirTableau()

    saisir('1')

    await waitFor(() => expect(screen.getByText(/CRA de ce mois est validé/)).toBeDefined())
    expect(screen.queryByText(/agenda est déjà occupé/)).toBeNull()
  })
})

/**
 * La réglette du mois, sous le calendrier.
 *
 * Le calendrier n'affichait aucun total : on saisissait douze jours sans jamais
 * voir combien. Et l'engagement — la seule chose que cet outil fait et que
 * Timizer ne fait pas — ne remontait jamais jusqu'à l'écran où l'on travaille.
 */
describe('SaisieClient — la réglette du mois', () => {
  beforeEach(() => {
    saveCell.mockReset()
    appliquerCase.mockReset()
    window.localStorage.clear()
  })
  afterEach(cleanup)

  it('pose la réglette sous le calendrier, en pleine largeur', () => {
    renderClient({
      engagementTotals: {
        l1: [{ kind: 'REALISE', minutes: 480 * 18, minutesParJour: 480 }],
        l2: [],
      },
    })

    const reglette = screen.getByTestId('engagement-l1')
    expect(reglette).toBeTruthy()
    expect(screen.getByTestId('piste-engagement-l1').className).toContain('w-full')
    expect(reglette.textContent).toContain('18 réalisés')
  })

  it('ne montre la réglette que pour la prestation affichée', () => {
    // Le calendrier n'affiche qu'une ligne à la fois : y empiler l'engagement
    // des autres dirait des chiffres qui ne concernent pas ce qu'on regarde.
    renderClient()
    expect(screen.queryByTestId('engagement-l2')).toBeNull()
  })

  it('laisse au tableau sa barre compacte', () => {
    // La vue tableau ne bouge pas : `pleineLargeur` y reste à `false`.
    renderClient()
    choisirVueDansLeSelect('TABLEAU')

    expect(screen.getByTestId('piste-engagement-l1').className).toContain('w-40')
    expect(screen.getByTestId('piste-engagement-l1').className).not.toContain('w-full')
  })
})

/**
 * **Ce qu'on regarde doit survivre au changement de mois.**
 *
 * Chaque mois se sert par une route à part : l'état d'un composant ne survit
 * pas à la navigation. Le porteur travaillait en tableau multi-CRA et
 * retombait en calendrier au mois suivant, sans un mot. La vue vit donc dans
 * l'adresse — que `MonthNav` reporte, et que la page relit au rendu.
 */
describe('la vue choisie vit dans l adresse', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/saisie/2026-03')
  })

  // Le nettoyage vit dans les `describe` voisins, pas au niveau du fichier :
  // sans lui, deux rendus se superposent et chaque bouton existe en double.
  afterEach(cleanup)

  it("s'ouvre sur le tableau quand l'adresse le demande", () => {
    renderClient({ vueInitiale: 'TABLEAU' })

    // La grille du tableau porte les cases par prestation et par jour.
    expect(screen.getByLabelText('Consultant ITSM 2026-03-12')).toBeTruthy()
  })

  it("inscrit le choix dans l'adresse sans recharger la page", () => {
    renderClient()

    choisirVueDansLeSelect('TABLEAU')
    expect(window.location.search).toBe('?vue=tableau')
  })

  // Le calendrier est le défaut : le laisser dans l'adresse ferait porter à
  // tous les liens un paramètre qui ne dit rien de plus que leur absence.
  it("retire le paramètre en revenant au calendrier", () => {
    renderClient({ vueInitiale: 'TABLEAU' })

    choisirVueDansLeSelect('CALENDRIER')
    expect(window.location.search).toBe('')
  })

  // Tâche 14 — même mécanisme que `?vue=tableau`, avec sa propre valeur.
  it("s'ouvre sur la vue 3 mois quand l'adresse le demande", () => {
    renderClient({ vueInitiale: 'TROIS_MOIS' })

    expect((screen.getByLabelText('Vue') as HTMLSelectElement).value).toBe('TROIS_MOIS')
  })

  it("inscrit le choix 3 mois dans l'adresse sans recharger la page", () => {
    renderClient()

    choisirVueDansLeSelect('TROIS_MOIS')
    expect(window.location.search).toBe('?vue=3mois')
  })

  // La vue 3 mois montre le même bloc d'information que les tableaux.
  it('affiche les légendes et une seule barre nommée en vue 3 mois', () => {
    renderClient({ vueInitiale: 'TROIS_MOIS' })

    const segments = screen.getByTestId('legende-segments').textContent
    expect(segments).toContain('Réalisé')
    expect(segments).toContain('Prévisionnel')
    expect(screen.getByTestId('legende-jours').textContent).toContain('Jour férié')
    expect(screen.getAllByTestId(/^engagement-/)).toHaveLength(1)
    expect(screen.getByTestId('libelle-engagement-l1').textContent).toBe('Consultant ITSM')
  })

  it('affiche une barre nommée par prestation en vue 3 mois, toutes prestations', () => {
    renderClient({ vueInitiale: 'TROIS_MOIS' })
    fireEvent.click(screen.getByRole('button', { name: 'Toutes les prestations' }))

    const noms = screen.getAllByTestId(/^libelle-engagement-/).map((n) => n.textContent)
    expect(noms).toEqual(['Consultant ITSM', 'Consultant ITSM Nuit'])
  })

  it('retire le paramètre en revenant au calendrier depuis la vue 3 mois', () => {
    renderClient({ vueInitiale: 'TROIS_MOIS' })

    choisirVueDansLeSelect('CALENDRIER')
    expect(window.location.search).toBe('')
  })
})

/**
 * Finding final 3 — `occupations` est bien effacé par `doitEffacerOccupations`
 * quand on bascule CALENDRIER -> TROIS_MOIS, mais `BoutonAgenda` reste monté
 * au même endroit de l'arbre à travers cette bascule : son verdict interne
 * (« n jours occupés… ») survivait, lui, au changement de plage — describant
 * une vérification qui ne portait plus sur ce qui s'affiche.
 */
describe('le bouton agenda se reinitialise quand la plage verifiee change', () => {
  beforeEach(() => {
    verifierAgenda.mockReset()
    window.history.replaceState(null, '', '/saisie/2026-03')
  })
  afterEach(cleanup)

  it('efface le verdict du bouton en passant du calendrier a la vue 3 mois', async () => {
    verifierAgenda.mockResolvedValue({ ok: true, jours: ['2026-03-04', '2026-03-12'] })
    renderClient({ agendaConnecte: true })

    fireEvent.click(screen.getByRole('button', { name: /Vérifier l’agenda/ }))
    await screen.findByText(/2 jours occupés/)

    ouvrirTroisMois()

    // Pas de compte perime, pas de « aucune occupation » perime : le bouton
    // fraichement remonte est de nouveau INACTIF, sans aucun `role="status"`.
    expect(screen.queryByText(/jours occupés/)).toBeNull()
    expect(screen.queryByText(/Aucune occupation/)).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('efface aussi un verdict « aucune occupation » perime au changement de vue', async () => {
    verifierAgenda.mockResolvedValue({ ok: true, jours: [] })
    renderClient({ agendaConnecte: true })

    fireEvent.click(screen.getByRole('button', { name: /Vérifier l’agenda/ }))
    await screen.findByText(/Aucune occupation/)

    ouvrirTroisMois()

    expect(screen.queryByText(/Aucune occupation/)).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })
})

/**
 * Le tableau 3 mois : toutes les prestations en lignes, les jours des trois
 * mois bout à bout — le planning de tous les clients d'un seul coup d'œil.
 */
describe('SaisieClient — tableau 3 mois', () => {
  beforeEach(() => {
    saveCell.mockReset()
    window.history.replaceState(null, '', '/saisie/2026-03')
    window.localStorage.clear()
  })
  afterEach(cleanup)

  it('ne le propose qu au poste', () => {
    ecranDe(375)
    renderClient()
    expect(screen.queryByRole('option', { name: 'Tableau 3 mois' })).toBeNull()
    cleanup()

    ecranDe(1280)
    renderClient()
    expect(screen.getByRole('option', { name: 'Tableau 3 mois' })).toBeDefined()
  })

  it('montre les trois mois, dans l ordre, et toutes les prestations', () => {
    renderClient()
    choisirVueDansLeSelect('TABLEAU_TROIS_MOIS')

    expect(screen.getAllByTestId(/^entete-mois-/).map((e) => e.textContent)).toEqual([
      'mars 2026',
      'avril 2026',
      'mai 2026',
    ])
    expect(screen.getByLabelText('Consultant ITSM 2026-03-12')).toBeDefined()
    expect(screen.getByLabelText('Consultant ITSM Nuit 2026-05-29')).toBeDefined()
    // Une seule table, pas trois grilles : le calendrier n'y est pas.
    expect(screen.getAllByRole('table')).toHaveLength(1)
    expect(screen.queryByTestId('grille-calendrier')).toBeNull()
  })

  it("inscrit le choix dans l'adresse", () => {
    renderClient()
    choisirVueDansLeSelect('TABLEAU_TROIS_MOIS')
    expect(window.location.search).toBe('?vue=tableau3mois')
  })

  it("s'ouvre dessus quand l'adresse le demande", () => {
    renderClient({ vueInitiale: 'TABLEAU_TROIS_MOIS' })
    expect((screen.getByLabelText('Vue') as HTMLSelectElement).value).toBe('TABLEAU_TROIS_MOIS')
    expect(screen.getAllByTestId(/^entete-mois-/)).toHaveLength(3)
  })

  it('écrit à la date du troisième mois, en rafraîchissant le mois affiché', async () => {
    saveCell.mockResolvedValue({ ok: true })
    renderClient({ vueInitiale: 'TABLEAU_TROIS_MOIS' })

    const input = screen.getByLabelText('Consultant ITSM 2026-05-12') as HTMLInputElement
    fireEvent.change(input, { target: { value: '1' } })
    fireEvent.blur(input)

    await waitFor(() =>
      expect(saveCell).toHaveBeenCalledWith(
        expect.objectContaining({ lineId: 'l1', date: '2026-05-12', month: '2026-03' }),
      ),
    )
  })

  it('laisse en lecture seule le mois fermé, et saisissable les autres', () => {
    renderClient({ vueInitiale: 'TABLEAU_TROIS_MOIS', verrous: ['l1|2026-04'] })

    expect((screen.getByLabelText('Consultant ITSM 2026-04-14') as HTMLInputElement).readOnly).toBe(true)
    expect((screen.getByLabelText('Consultant ITSM 2026-05-14') as HTMLInputElement).readOnly).toBe(false)
  })

  it('ne propose pas la bascule de portée, comme le tableau', () => {
    renderClient({ vueInitiale: 'TABLEAU_TROIS_MOIS' })
    expect(screen.queryByRole('button', { name: 'Cette prestation' })).toBeNull()
  })
})
