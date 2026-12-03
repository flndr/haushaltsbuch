// API-Kosten: Aufklapper im Bon-Detail und Zeile in der Auswertung. Beträge kommen vom Server in
// Millionstel US-$ (ganze Zahl) und werden nur hier in Dollar umgerechnet. Sie gehen in keine
// Ausgabensumme ein.
import { useState, type ReactNode } from 'react'
import type { ApiCall, ReceiptApiCost as ReceiptApiCostData, ReceiptDetail } from '../../shared/types.ts'
import { api, useLoad } from './api.ts'
import { dateLong, pad2, plural } from './format.ts'
import { Badge, Icon, InfoList } from './ui.tsx'

const fmt = (digits: number) => new Intl.NumberFormat('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })
const FMT2 = fmt(2)
const FMT4 = fmt(4)
const FMT5 = fmt(5)
const INT = new Intl.NumberFormat('de-DE')

/**
 * 13 100 → „0,0131 $“. Unter 1 $ mit vier Nachkommastellen (hundertstel Cent sichtbar), ab 1 $ mit
 * zwei; Beträge unter 0,0001 $ als „< 0,0001 $“.
 */
export function usd(micro: number): string {
  if (micro > 0 && micro < 50) return '< 0,0001 $'
  return (micro >= 1_000_000 ? FMT2 : FMT4).format(micro / 1e6) + ' $'
}

/** Kosten eines einzelnen Aufrufs: fünf Nachkommastellen, damit kleine Aufrufe nicht als 0 erscheinen. */
function usdFine(micro: number): string {
  return FMT5.format(micro / 1e6) + ' $'
}

const tokens = (n: number | null) => (n === null ? '–' : INT.format(n))
const noTokens = (c: ApiCall) => c.inputTokens === null && c.outputTokens === null

function callLabel(c: ApiCall): string {
  if (c.kind === 'read') return 'Lesen'
  if (c.kind === 'reread') return 'Nachlesen'
  if (c.kind === 'locate') return 'Zeilen suchen'
  const what = c.photoId === null ? 'Sonstiges neu prüfen' : 'Einordnen'
  return c.kind === 'decide' ? `${what} (Decisions)` : what
}

/** „28.11.2026 14:05“ in Ortszeit des Browsers */
function when(iso: string): string {
  const d = new Date(iso)
  return `${pad2(d.getDate())}.${pad2(d.getMonth() + 1)}.${d.getFullYear()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

/**
 * Kosten eines Bons, eine Anfrage je geladenem Bon: `r` ist nach jeder Änderung am Bon (Trennen,
 * Zusammenführen …) ein neues Objekt, dann wird neu geladen. Angabe im Kopf des Aufklappers und sein
 * Inhalt teilen sich die Anfrage.
 */
const costRequests = new WeakMap<ReceiptDetail, Promise<ReceiptApiCostData>>()
function costOf(r: ReceiptDetail): Promise<ReceiptApiCostData> {
  let request = costRequests.get(r)
  if (!request) {
    request = api.receiptApiCost(r.id)
    request.catch(() => costRequests.delete(r))
    costRequests.set(r, request)
  }
  return request
}

/** Kosten eines Bons (eine Anfrage je geladenem Bon), z. B. für die Angabe rechts im Aufklapper „API-Kosten“. */
export function useReceiptCost(r: ReceiptDetail) {
  return useLoad(() => costOf(r), [r])
}

/**
 * Inhalt des Aufklappers „API-Kosten“ im Bon-Detail: Aufteilung, Hinweis und aufklappbar die Tokens je
 * Aufruf (am Handy als Zeilen statt Tabelle). Die Summe steht rechts im Aufklapper (`useReceiptCost`).
 */
export function ReceiptApiCost({ r }: { r: ReceiptDetail }) {
  const load = useReceiptCost(r)
  const [open, setOpen] = useState(false)
  const cost = load.data
  const photoNo = new Map([...r.photos].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map((p, i) => [p.id, i + 1]))
  const recorded = cost !== undefined && cost.calls.length > 0

  return (
    <div className="api-cost">
      {load.error && <p className="api-cost-note">{load.error}</p>}
      {!cost && !load.error && <p className="api-cost-note">Lädt …</p>}
      {cost && !recorded && (
        <p className="api-cost-none">
          {cost.unrecordedPhotos > 0 ? 'Kosten nicht erfasst (vor der Kostenerfassung gelesen)' : 'Keine API-Aufrufe aufgezeichnet (ohne Modell gelesen)'}
        </p>
      )}
      {recorded && (
        <>
          <InfoList
            items={[
              ['Lesen', <span className="num">{usd(cost.readMicroUsd)}</span>],
              ...(cost.calls.some((c) => c.kind === 'reread') ? [['Nachlesen', <span className="num">{usd(cost.rereadMicroUsd)}</span>] as [ReactNode, ReactNode]] : []),
              ['Einordnen', <span className="num">{usd(cost.classifyMicroUsd)}</span>],
              ...(cost.calls.some((c) => c.kind === 'locate') ? [['Zeilen suchen', <span className="num">{usd(cost.locateMicroUsd)}</span>] as [ReactNode, ReactNode]] : []),
              ['Zusammen', <span className="num">{usd(cost.totalMicroUsd)}</span>],
            ]}
          />
          <p className="api-cost-note">
            US-$ nach den gemeldeten Tokens und der Preisliste zum Zeitpunkt des Aufrufs; zählt nicht als Ausgabe.
            {cost.unknownCount > 0 && ` ${plural(cost.unknownCount, 'Aufruf hat', 'Aufrufe haben')} keinen bekannten Preis und ${cost.unknownCount === 1 ? 'fehlt' : 'fehlen'} in der Summe.`}
            {cost.unrecordedPhotos > 0 &&
              ` ${plural(cost.unrecordedPhotos, 'Foto wurde', 'Fotos wurden')} vor der Kostenerfassung gelesen und ${cost.unrecordedPhotos === 1 ? 'fehlt' : 'fehlen'}.`}
          </p>
          <button
            type="button"
            className="btn btn-small api-cost-toggle"
            aria-expanded={open}
            aria-controls="api-cost-calls"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? 'Tokens ausblenden' : `Tokens je Aufruf (${cost.calls.length})`}
            <Icon name="chevDown" size={14} strokeWidth={2.6} />
          </button>
          {open && (
            <div className="api-cost-scroll">
              <table id="api-cost-calls" className="data-table api-cost-table">
                <thead>
                  <tr>
                    <th>Aufruf</th>
                    <th className="num">Eingabe</th>
                    <th className="num">Cache gelesen / geschrieben</th>
                    <th className="num">Ausgabe (Denken)</th>
                    <th className="num">Kosten</th>
                  </tr>
                </thead>
                <tbody>
                  {cost.calls.map((c) => (
                    <tr key={c.id}>
                      <td className="dt-main">
                        <span className="api-cost-call">
                          {callLabel(c)}
                          {c.photoId !== null && photoNo.size > 1 && photoNo.has(c.photoId) && ` · Foto ${photoNo.get(c.photoId)}`}
                          {c.failed && <Badge tone="hint">gescheitert</Badge>}
                        </span>
                        <span className="api-cost-model">
                          {c.model} · {when(c.at)}
                        </span>
                      </td>
                      {/* Am Handy werden die Zellen zu Zeilen mit eigener Beschriftung (der Tabellenkopf ist dort versteckt). */}
                      <td className={'num' + (noTokens(c) ? ' hide-narrow' : '')}>
                        <span className="only-narrow">Eingabe </span>
                        {tokens(c.inputTokens)}
                      </td>
                      <td className={'num' + (noTokens(c) ? ' hide-narrow' : '')}>
                        <span className="hide-narrow">
                          {tokens(c.cacheReadTokens)} / {tokens(c.cacheWriteTokens)}
                        </span>
                        <span className="only-narrow">
                          Cache: {tokens(c.cacheReadTokens)} gelesen, {tokens(c.cacheWriteTokens)} geschrieben
                        </span>
                      </td>
                      <td className={'num' + (noTokens(c) ? ' hide-narrow' : '')}>
                        <span className="only-narrow">Ausgabe </span>
                        {tokens(c.outputTokens)}
                        {c.reasoningTokens ? (
                          <>
                            <span className="hide-narrow"> ({tokens(c.reasoningTokens)})</span>
                            <span className="only-narrow">, davon Denken {tokens(c.reasoningTokens)}</span>
                          </>
                        ) : null}
                      </td>
                      {noTokens(c) && <td className="only-narrow api-cost-empty">keine Tokens gemeldet</td>}
                      <td className="dt-amount">{c.costMicroUsd === null ? <span className="api-cost-unknown">Preis unbekannt</span> : usdFine(c.costMicroUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/**
 * „API-Kosten“ der Auswertung als Wert einer Angaben-Liste (`InfoList` im Info-Sheet der Übersicht):
 * Summe im Zeitraum (nach Tag des Aufrufs), Ø pro Bon mit Aufzeichnung und die Summe seit Beginn der
 * Erfassung. Lädt selbst, sobald das Sheet offen ist.
 */
export function ApiCostLine({ from, to, phrase }: { from: string; to: string; phrase: string }) {
  const { data: s, error } = useLoad(() => api.apiCost(from, to), [from, to])
  if (error) return <span className="ov-info-sub">{error}</span>
  if (!s) return <span className="ov-info-sub">Lädt …</span>
  const extra = [
    s.perReceiptMicroUsd !== null && `Ø ${usd(s.perReceiptMicroUsd)} pro Bon`,
    s.since !== null && `insgesamt ${usd(s.totalMicroUsd)} seit ${dateLong(s.since)}`,
    s.periodUnknown > 0 && `${plural(s.periodUnknown, 'Aufruf', 'Aufrufe')} ohne Preis`,
  ].filter(Boolean)
  return (
    <>
      {s.since === null ? (
        'noch keine erfasst'
      ) : (
        <>
          <span className="num">{usd(s.periodMicroUsd)}</span> {phrase}
        </>
      )}
      {extra.length > 0 && <span className="ov-info-sub">{extra.join(' · ')}</span>}
      <span className="ov-info-sub">In US-$, ohne Mess- und Testläufe; zählt nicht als Ausgabe.</span>
    </>
  )
}
