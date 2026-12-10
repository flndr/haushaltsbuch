// Einkauf ohne Bon von Hand eintragen (PLAN.md Abschnitt 27): das Formular im Sheet (`ManualEntrySheet`) und der
// Hinweis danach (`ManualSavedNote`). Erreichbar vom Hochladen-Helden und aus der Bon-Liste. Kein Modellaufruf:
// Die Kategorie wählt man hier, sonst gilt eine gemerkte Regel zum Namen oder die Position liegt in „Prüfen“.
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import type { Category, ManualItemCreate, ReceiptDetail } from '../../shared/types.ts'
import { api, errorText, useLoad } from './api.ts'
import { categoryLookup, dateLong, eur, isoDate, parseCents, plural } from './format.ts'
import { loadMonths } from './period.ts'
import { CategorySelect, Icon, Mark, Sheet } from './ui.tsx'

interface Line {
  key: number
  amount: string
  name: string
  categoryId: number | null
}

/** Was an einer Zeile fehlt; null = in Ordnung. */
type LineProblem = 'amount' | 'what' | null

let nextKey = 1
const emptyLine = (): Line => ({ key: nextKey++, amount: '', name: '', categoryId: null })

function lineProblem(l: Line): LineProblem {
  const cents = parseCents(l.amount)
  if (cents == null || cents === 0) return 'amount'
  return l.name.trim() === '' && l.categoryId === null ? 'what' : null
}

const PROBLEM_TEXT: Record<Exclude<LineProblem, null>, string> = {
  amount: 'Betrag wie 4,00 eingeben',
  what: 'Sag, was es war, oder wähle eine Kategorie',
}

function ManualForm({ onSaved }: { onSaved: (r: ReceiptDetail) => void }) {
  const lists = useLoad(() => Promise.all([api.categories(), api.merchants()]), [])
  const categories: Category[] = lists.data?.[0] ?? []
  const merchants = lists.data?.[1] ?? []
  const cat = categoryLookup(lists.data?.[0])
  const [lines, setLines] = useState<Line[]>(() => [emptyLine()])
  const [merchant, setMerchant] = useState('')
  const today = isoDate(new Date())
  const [date, setDate] = useState(today)
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const amountRef = useRef<HTMLInputElement>(null)
  // Fokus ins Betragsfeld, nachdem das Sheet geöffnet ist (wie „Summe laut Bon ändern“ am Bon)
  useEffect(() => {
    const t = window.setTimeout(() => amountRef.current?.focus(), 60)
    return () => window.clearTimeout(t)
  }, [])

  const set = (key: number, patch: Partial<Line>) => setLines((list) => list.map((l) => (l.key === key ? { ...l, ...patch } : l)))
  const many = lines.length > 1
  const total = lines.reduce((sum, l) => sum + (parseCents(l.amount) ?? 0), 0)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setChecked(true)
    if (!date || lines.some((l) => lineProblem(l) !== null)) return
    const items: ManualItemCreate[] = lines.map((l) => ({ name: l.name.trim() || null, priceCents: parseCents(l.amount)!, categoryId: l.categoryId }))
    setBusy(true)
    setError(null)
    try {
      const created = await api.createReceipt({ merchant: merchant.trim() || null, date, items })
      // Der Eintrag kann der erste seines Monats sein: Zeitraum-Panel und „Alles“ kennen ihn sonst nicht.
      void loadMonths()
      onSaved(created)
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  return (
    <form className="me-form" onSubmit={submit} noValidate>
      {lines.map((l, i) => {
        const problem = checked ? lineProblem(l) : null
        const fields = (
          <>
            <label className="field">
              <span className="field-label">Betrag (€)</span>
              <input
                ref={i === 0 ? amountRef : undefined}
                className="input input-num me-amount"
                inputMode="decimal"
                placeholder="0,00"
                autoComplete="off"
                aria-invalid={problem === 'amount' || undefined}
                value={l.amount}
                onChange={(e) => set(l.key, { amount: e.target.value })}
              />
              {problem === 'amount' && (
                <span className="field-error">
                  <Icon name="bang" size={12} strokeWidth={2.8} /> {PROBLEM_TEXT.amount}
                </span>
              )}
            </label>
            <div className="field">
              <span className="field-label">Kategorie</span>
              <CategorySelect value={l.categoryId} categories={categories} cat={cat} onChange={(id) => set(l.key, { categoryId: id })} label="Kategorie" variant="field" />
            </div>
            <label className="field">
              <span className="field-label">Was? (freiwillig)</span>
              <input
                className="input"
                placeholder="z. B. Brötchen"
                autoComplete="off"
                aria-invalid={problem === 'what' || undefined}
                value={l.name}
                onChange={(e) => set(l.key, { name: e.target.value })}
              />
              {problem === 'what' && (
                <span className="field-error">
                  <Icon name="bang" size={12} strokeWidth={2.8} /> {PROBLEM_TEXT.what}
                </span>
              )}
            </label>
          </>
        )
        if (!many) return <div key={l.key} className="me-line">{fields}</div>
        return (
          <fieldset key={l.key} className="me-line me-line-many">
            <legend className="me-legend">Position {i + 1}</legend>
            <button type="button" className="icon-btn me-remove" aria-label={`Position ${i + 1} entfernen`} onClick={() => setLines((list) => list.filter((x) => x.key !== l.key))}>
              <Icon name="close" size={18} strokeWidth={2.4} />
            </button>
            {fields}
          </fieldset>
        )
      })}
      <div className="me-more">
        <button type="button" className="btn btn-small" onClick={() => setLines((list) => [...list, emptyLine()])}>
          <Icon name="plus" size={16} strokeWidth={2.4} />
          Weitere Position
        </button>
        {many && (
          <span className="me-total" aria-live="polite">
            Zusammen <b className="num">{eur(total)}</b>
          </span>
        )}
      </div>

      <label className="field">
        <span className="field-label">Händler (freiwillig)</span>
        <input className="input" list="me-merchants" placeholder="z. B. Bäckerei" autoComplete="off" maxLength={100} value={merchant} onChange={(e) => setMerchant(e.target.value)} />
        <datalist id="me-merchants">
          {merchants.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </label>
      <label className="field">
        <span className="field-label">Datum</span>
        <input className="input" type="date" required aria-invalid={(checked && !date) || undefined} value={date} onChange={(e) => setDate(e.target.value)} />
        {checked && !date && (
          <span className="field-error">
            <Icon name="bang" size={12} strokeWidth={2.8} /> Bitte ein Datum wählen
          </span>
        )}
      </label>
      {(error ?? lists.error) && (
        <p className="field-error" role="alert">
          <Icon name="bang" size={12} strokeWidth={2.8} /> {error ?? lists.error}
        </p>
      )}
      <button type="submit" className="btn btn-primary btn-big" disabled={busy}>
        <Icon name="check" size={18} strokeWidth={2.6} />
        Eintragen
      </button>
      <p className="sh-p me-hint">Zählt sofort in der Auswertung. Ohne Kategorie liegt die Position in „Prüfen“.</p>
    </form>
  )
}

/**
 * Sheet „Ohne Bon eintragen“: Betrag, Kategorie, was es war, Händler, Datum; „Weitere Position“ teilt einen Einkauf
 * auf mehrere Kategorien auf. Nach dem Speichern meldet `onSaved` den neuen Bon (der Aufrufer schließt das Sheet).
 */
export function ManualEntrySheet({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: (r: ReceiptDetail) => void }) {
  return (
    <Sheet open={open} onClose={onClose} title="Ohne Bon eintragen" doneLabel="Abbrechen">
      <ManualForm onSaved={onSaved} />
    </Sheet>
  )
}

/**
 * Hinweis nach dem Eintragen (wie „N Fotos hochgeladen“): was eingetragen wurde, mit Weg zum Bon. Gibt es den
 * Einkauf schon als fotografierten Bon, sagt er das – der Eintrag zählt dann nicht mit, bis man entscheidet.
 */
export function ManualSavedNote({ receipt }: { receipt: ReceiptDetail | null }) {
  if (!receipt) return null
  const duplicate = receipt.duplicateOf !== null
  const bits = [dateLong(receipt.date), plural(receipt.items.length, 'Position', 'Positionen')]
  if (!duplicate && receipt.openCount > 0) bits.push(`${receipt.openCount} offen`)
  return (
    <Link className="up-note up-note-link" to={`/bons/${receipt.id}`} role="status">
      <Mark tone={duplicate ? 'hint' : 'ok'} />
      <span className="up-note-text">
        <b>
          Eingetragen: {receipt.merchant ?? 'Einkauf'} · {eur(receipt.itemsTotalCents)}
        </b>
        <span>{duplicate ? 'Gibt es vielleicht schon als Bon – zählt nicht mit, bis du entscheidest' : bits.join(' · ')}</span>
      </span>
      <span className="up-note-go">
        {duplicate ? 'Ansehen' : 'Zum Eintrag'}
        <Icon name="chevRight" size={17} />
      </span>
    </Link>
  )
}
