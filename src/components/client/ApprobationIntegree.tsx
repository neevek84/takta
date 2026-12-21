'use client'

import { useActionState, useEffect, useId, useRef, useState, type PointerEvent } from 'react'
import { Banner } from '@/components/ui/Banner'
import { Button } from '@/components/ui/Button'
import { POINTS_MAX, TRAITS_MAX, ZONE_DESSIN, type Traits } from '@/core/signature/traits'

export type DecisionState = { erreur: string } | null

type Action = (prev: DecisionState, formData: FormData) => Promise<DecisionState>

/**
 * Le bloc de décision de la signature intégrée : approuver (case, nom,
 * signature dessinée facultative) ou refuser avec un motif.
 *
 * **Le dessin n'est jamais obligatoire** : il ne se fait qu'à la souris, au
 * doigt ou au stylet, et un client au clavier signe par son nom. Le serveur
 * revérifie tout : la case, le nom, la forme des traits, et l'empreinte du
 * document affiché.
 */
export function ApprobationIntegree({
  empreinte,
  signataireNom,
  approuver,
  refuser,
}: {
  empreinte: string
  signataireNom: string
  approuver: Action
  refuser: Action
}) {
  const [etatApprobation, actionApprobation, approbationEnCours] = useActionState<DecisionState, FormData>(approuver, null)
  const [etatRefus, actionRefus, refusEnCours] = useActionState<DecisionState, FormData>(refuser, null)
  const [traits, setTraits] = useState<Traits>([])
  const id = useId()

  return (
    <section aria-labelledby={`${id}-titre`} className="flex flex-col gap-4 rounded-md border border-rule bg-surface p-4">
      <h2 id={`${id}-titre`} className="text-lg text-ink">
        Votre décision
      </h2>

      <form action={actionApprobation} className="flex flex-col gap-4">
        <input type="hidden" name="empreinte" value={empreinte} />
        <input type="hidden" name="traits" value={JSON.stringify(traits)} />

        <label className="flex items-start gap-2 text-ink">
          <input type="checkbox" name="accepte" value="oui" required className="mt-1 h-5 w-5" />
          <span>J’ai vérifié ce compte-rendu d’activité et je l’approuve.</span>
        </label>

        <div className="flex max-w-sm flex-col gap-1 text-sm">
          <label htmlFor={`${id}-nom`} className="text-ink">
            Votre nom
          </label>
          <input
            id={`${id}-nom`}
            name="nom"
            required
            maxLength={120}
            autoComplete="name"
            defaultValue={signataireNom}
            className="touch-target rounded-md border border-rule bg-surface px-3 text-ink"
          />
        </div>

        <ZoneSignature traits={traits} onChange={setTraits} />

        {etatApprobation !== null && <Banner tone="danger">{etatApprobation.erreur}</Banner>}

        <div>
          <Button type="submit" variant="primary" loading={approbationEnCours}>
            Approuver et signer
          </Button>
        </div>
        <p className="text-xs text-muted">
          En approuvant, vous signez électroniquement ce document. Vous recevrez par courriel le document signé, avec
          sa page de preuve (date, heure, adresse IP et empreinte du document).
        </p>
      </form>

      <details className="rounded-md border border-rule p-3">
        <summary className="cursor-pointer text-ink">Refuser ce compte-rendu</summary>
        <form action={actionRefus} className="mt-3 flex flex-col gap-3">
          <input type="hidden" name="empreinte" value={empreinte} />
          <div className="flex flex-col gap-1 text-sm">
            <label htmlFor={`${id}-motif`} className="text-ink">
              Motif du refus, transmis à l’émetteur
            </label>
            <textarea
              id={`${id}-motif`}
              name="motif"
              required
              maxLength={1000}
              rows={3}
              className="rounded-md border border-rule bg-surface px-3 py-2 text-ink"
            />
          </div>
          {etatRefus !== null && <Banner tone="danger">{etatRefus.erreur}</Banner>}
          <div>
            <Button type="submit" variant="danger" loading={refusEnCours}>
              Envoyer le refus
            </Button>
          </div>
        </form>
      </details>
    </section>
  )
}

/**
 * La zone de dessin. Les points sont rangés en millièmes de la zone : la
 * forme survit au changement de taille entre l'écran et le PDF.
 */
function ZoneSignature({ traits, onChange }: { traits: Traits; onChange: (t: Traits) => void }) {
  const toile = useRef<HTMLCanvasElement>(null)
  const enCours = useRef<number[][] | null>(null)
  const aideId = useId()

  useEffect(() => {
    dessiner(toile.current, traits)
  }, [traits])

  function point(e: PointerEvent<HTMLCanvasElement>): number[] {
    const r = e.currentTarget.getBoundingClientRect()
    const borne = (v: number) => Math.min(1000, Math.max(0, Math.round(v)))
    return [
      borne(((e.clientX - r.left) / (r.width || 1)) * 1000),
      borne(((e.clientY - r.top) / (r.height || 1)) * 1000),
    ]
  }

  const total = traits.reduce((n, t) => n + t.length, 0)

  function debut(e: PointerEvent<HTMLCanvasElement>) {
    if (traits.length >= TRAITS_MAX || total >= POINTS_MAX) return
    e.currentTarget.setPointerCapture(e.pointerId)
    enCours.current = [point(e)]
    onChange([...traits, enCours.current])
  }

  function suite(e: PointerEvent<HTMLCanvasElement>) {
    if (enCours.current === null || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    if (total >= POINTS_MAX) return
    enCours.current = [...enCours.current, point(e)]
    onChange([...traits.slice(0, -1), enCours.current])
  }

  function fin(e: PointerEvent<HTMLCanvasElement>) {
    enCours.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  return (
    <div className="flex flex-col gap-1 text-sm">
      <span className="text-ink">Signature dessinée (facultative)</span>
      <span id={aideId} className="text-muted">
        Dessinez à la souris, au doigt ou au stylet. Sans dessin, votre nom tient lieu de signature.
      </span>
      <canvas
        ref={toile}
        width={ZONE_DESSIN.largeur}
        height={ZONE_DESSIN.hauteur}
        role="img"
        aria-label={traits.length > 0 ? 'Signature dessinée' : 'Zone de signature, vide'}
        aria-describedby={aideId}
        onPointerDown={debut}
        onPointerMove={suite}
        onPointerUp={fin}
        onPointerCancel={fin}
        className="w-full max-w-md rounded-md border border-rule bg-surface text-ink"
        style={{ touchAction: 'none', aspectRatio: `${ZONE_DESSIN.largeur} / ${ZONE_DESSIN.hauteur}` }}
      />
      <div>
        <Button type="button" variant="quiet" onClick={() => onChange([])} disabled={traits.length === 0}>
          Effacer le dessin
        </Button>
      </div>
    </div>
  )
}

function dessiner(toile: HTMLCanvasElement | null, traits: Traits): void {
  const ctx = toile?.getContext?.('2d')
  if (toile == null || ctx == null) return
  ctx.clearRect(0, 0, toile.width, toile.height)
  // L'encre de la page, lue sur la toile elle-même : aucune couleur en dur.
  ctx.strokeStyle = getComputedStyle(toile).color
  ctx.fillStyle = ctx.strokeStyle
  ctx.lineWidth = 2
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const x = (v: number) => (v / 1000) * toile.width
  const y = (v: number) => (v / 1000) * toile.height
  for (const trait of traits) {
    if (trait.length === 1) {
      ctx.beginPath()
      ctx.arc(x(trait[0]![0]!), y(trait[0]![1]!), 1.5, 0, Math.PI * 2)
      ctx.fill()
      continue
    }
    ctx.beginPath()
    trait.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(x(px!), y(py!)) : ctx.lineTo(x(px!), y(py!))))
    ctx.stroke()
  }
}
